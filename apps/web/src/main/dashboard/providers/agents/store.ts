import { create } from "zustand";
import {
    followInvestigation,
    forgetInsight,
    listInsights,
    requestChat,
    requestReview,
    type ChatTurn,
    type GraphContext,
    type ReviewMode,
} from "../investigation/api";
import { useInvestigation, type RunState } from "../investigation/store";
import type { Insight, RunEvent } from "../investigation/types";

export type JobPhase = "starting" | "queued" | "running" | "completed" | "failed";

/** An agent working on request: a review of some nodes, or a chat answer. */
export type Job = {
    key: string;
    runId: string | null;
    kind: "review" | "chat";
    mode?: ReviewMode;
    title: string;
    /** The graph (investigation run key) it is about. */
    runKey: string | null;
    entityIds: string[];
    phase: JobPhase;
    error: string | null;
    notes: string[];
    model: string | null;
    startedAt: number;
    found: number;
};

export type ChatMessage = {
    id: string;
    role: "user" | "assistant";
    content: string;
    /** Still being written by the model. */
    pending?: boolean;
    error?: string;
    model?: string | null;
    /** [n] in the answer -> source id. */
    sources?: Record<string, string>;
    runKey: string | null;
    selection: string[];
};

type State = {
    /** Nodes the user picked, per graph (investigation run key). */
    selection: Record<string, string[]>;
    /** What the agents found, per investigation (server run id). */
    insights: Record<string, Insight[]>;
    jobs: Record<string, Job>;
    chat: ChatMessage[];

    toggleSelected: (runKey: string, id: string) => void;
    setSelection: (runKey: string, ids: string[]) => void;
    clearSelection: (runKey: string) => void;

    loadInsights: (runId: string) => void;
    dismissInsight: (runId: string, insightId: string) => void;
    review: (
        runKey: string,
        mode: ReviewMode,
        entityIds: string[],
        options?: { depth?: number; prompt?: string },
    ) => string | null;

    sendChat: (text: string, runKey: string | null) => void;
    clearChat: () => void;
};

/** One empty selection for every selector: a new [] each call would make
 *  zustand see a change on every render. */
export const NONE: string[] = [];

const MAX = { entities: 800, claims: 4000, sources: 800 };
const loaded = new Set<string>();
const streams = new Map<string, () => void>();
let counter = 0;

/** The graph of a run, as an agent is sent it. Big graphs keep the nodes
 *  the request is about, then the best connected ones. */
export function graphContext(run: RunState, focus: string[] = []): GraphContext {
    let entities = Object.values(run.entities);
    let claims = Object.values(run.claims);
    if (entities.length > MAX.entities) {
        const degree = new Map<string, number>();
        for (const c of claims)
            for (const id of [...c.subject_ids, ...c.reference_ids])
                degree.set(id, (degree.get(id) ?? 0) + 1);
        const wanted = new Set(focus);
        entities = entities
            .sort(
                (a, b) =>
                    Number(wanted.has(b.id)) - Number(wanted.has(a.id)) ||
                    (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0),
            )
            .slice(0, MAX.entities);
        const kept = new Set(entities.map((e) => e.id));
        claims = claims.filter((c) =>
            [...c.subject_ids, ...c.reference_ids].every((id) => kept.has(id)),
        );
    }
    claims = claims.slice(0, MAX.claims);
    const cited = new Set(claims.flatMap((c) => c.source_ids));
    const sources = Object.values(run.sources)
        .filter((s) => cited.has(s.id) || Object.keys(run.sources).length <= MAX.sources)
        .slice(0, MAX.sources);
    return { entities, claims, sources, seed_id: run.seedId };
}

const failure = (error: unknown) =>
    error instanceof TypeError ? "API is not reachable" : (error as Error).message;

export const useAgents = create<State>((set, get) => {
    const patchJob = (key: string, change: Partial<Job> | ((job: Job) => Partial<Job>)) =>
        set((s) => {
            const job = s.jobs[key];
            if (!job) return s;
            const next = typeof change === "function" ? change(job) : change;
            return { jobs: { ...s.jobs, [key]: { ...job, ...next } } };
        });

    const addInsight = (runId: string, insight: Insight) =>
        set((s) => {
            const known = s.insights[runId] ?? [];
            if (known.some((i) => i.id === insight.id)) return s;
            return { insights: { ...s.insights, [runId]: [...known, insight] } };
        });

    const patchMessage = (id: string, change: (m: ChatMessage) => Partial<ChatMessage>) =>
        set((s) => ({
            chat: s.chat.map((m) => (m.id === id ? { ...m, ...change(m) } : m)),
        }));

    /** Common to every agent job: follow its events until it ends. */
    const follow = (
        key: string,
        runId: string,
        on: (event: RunEvent) => void = () => {},
    ) => {
        streams.set(
            key,
            followInvestigation(
                runId,
                (event) => {
                    switch (event.type) {
                        case "run.queued":
                            patchJob(key, { phase: "queued" });
                            break;
                        case "run.started":
                            patchJob(key, {
                                phase: "running",
                                model: event.data.llm?.model ?? null,
                            });
                            break;
                        case "agent.message":
                            patchJob(key, (job) => ({
                                notes: [...job.notes, event.data.text],
                            }));
                            break;
                        case "run.completed":
                            patchJob(key, { phase: "completed" });
                            break;
                        case "run.failed":
                            patchJob(key, { phase: "failed", error: event.data.error });
                            break;
                    }
                    on(event);
                    if (event.type === "run.completed" || event.type === "run.failed")
                        streams.delete(key);
                },
                () =>
                    patchJob(key, (job) =>
                        job.phase === "completed" || job.phase === "failed"
                            ? {}
                            : { phase: "failed", error: "lost connection to the API" },
                    ),
            ),
        );
    };

    const newJob = (job: Omit<Job, "key" | "phase" | "error" | "notes" | "model" | "startedAt" | "found" | "runId">): Job => ({
        ...job,
        key: `job-${++counter}`,
        runId: null,
        phase: "starting",
        error: null,
        notes: [],
        model: null,
        startedAt: Date.now(),
        found: 0,
    });

    return {
        selection: {},
        insights: {},
        jobs: {},
        chat: [],

        toggleSelected: (runKey, id) =>
            set((s) => {
                const now = s.selection[runKey] ?? [];
                const next = now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
                return { selection: { ...s.selection, [runKey]: next } };
            }),
        setSelection: (runKey, ids) =>
            set((s) => ({ selection: { ...s.selection, [runKey]: [...new Set(ids)] } })),
        clearSelection: (runKey) =>
            set((s) => ({ selection: { ...s.selection, [runKey]: [] } })),

        loadInsights: (runId) => {
            if (loaded.has(runId)) return;
            loaded.add(runId);
            listInsights(runId)
                .then((found) => {
                    for (const insight of found) addInsight(runId, insight);
                })
                .catch(() => loaded.delete(runId));
        },

        dismissInsight: (runId, insightId) => {
            forgetInsight(runId, insightId);
            set((s) => ({
                insights: {
                    ...s.insights,
                    [runId]: (s.insights[runId] ?? []).filter((i) => i.id !== insightId),
                },
            }));
        },

        review: (runKey, mode, entityIds, options = {}) => {
            const run = useInvestigation.getState().runs[runKey];
            if (!run?.runId || entityIds.length === 0) return null;
            const names = entityIds.map(
                (id) => run.entities[id]?.aliases?.[0] ?? "?",
            );
            const title =
                mode === "tree"
                    ? `Tree around ${names[0]} (depth ${options.depth ?? 1})`
                    : mode === "selection"
                      ? options.prompt?.trim() || `What connects ${names.length} nodes`
                      : `Review of ${names[0]}${names.length > 1 ? ` +${names.length - 1}` : ""}`;
            const job = newJob({ kind: "review", mode, title, runKey, entityIds });
            set((s) => ({ jobs: { ...s.jobs, [job.key]: job } }));

            const investigation = run.runId;
            requestReview({
                runId: investigation,
                mode,
                entityIds,
                depth: options.depth,
                prompt: options.prompt,
                graph: graphContext(run, entityIds),
            })
                .then((started) => {
                    patchJob(job.key, { runId: started.id, phase: "queued" });
                    follow(job.key, started.id, (event) => {
                        if (event.type === "node.insight") {
                            addInsight(investigation, event.data.insight);
                            patchJob(job.key, (j) => ({ found: j.found + 1 }));
                        }
                    });
                })
                .catch((error) =>
                    patchJob(job.key, { phase: "failed", error: failure(error) }),
                );
            return job.key;
        },

        sendChat: (text, runKey) => {
            const content = text.trim();
            if (!content) return;
            const run = runKey ? useInvestigation.getState().runs[runKey] : null;
            const selection = runKey ? (get().selection[runKey] ?? []) : [];
            const history: ChatTurn[] = get()
                .chat.filter((m) => !m.error && !m.pending && m.content)
                .map((m) => ({ role: m.role, content: m.content }));

            const asked: ChatMessage = {
                id: `msg-${++counter}`,
                role: "user",
                content,
                runKey,
                selection,
            };
            const answer: ChatMessage = {
                id: `msg-${++counter}`,
                role: "assistant",
                content: "",
                pending: true,
                runKey,
                selection,
            };
            set((s) => ({ chat: [...s.chat, asked, answer] }));

            const job = newJob({ kind: "chat", title: content, runKey, entityIds: selection });
            set((s) => ({ jobs: { ...s.jobs, [job.key]: job } }));

            requestChat({
                runId: run?.runId ?? null,
                messages: [...history, { role: "user" as const, content }].slice(-30),
                selection,
                graph: run ? graphContext(run, selection) : null,
            })
                .then((started) => {
                    patchJob(job.key, { runId: started.id, phase: "queued" });
                    follow(job.key, started.id, (event) => {
                        if (event.type === "run.started")
                            patchMessage(answer.id, () => ({
                                model: event.data.llm?.model ?? null,
                            }));
                        else if (event.type === "chat.delta")
                            patchMessage(answer.id, (m) => ({
                                content: m.content + event.data.text,
                            }));
                        else if (event.type === "chat.message")
                            patchMessage(answer.id, () => ({
                                content: event.data.text,
                                sources: event.data.sources,
                                model: event.data.model,
                                pending: false,
                            }));
                        else if (event.type === "run.failed")
                            patchMessage(answer.id, () => ({
                                pending: false,
                                error: event.data.error,
                            }));
                        else if (event.type === "run.completed")
                            patchMessage(answer.id, () => ({ pending: false }));
                    });
                })
                .catch((error) =>
                    patchMessage(answer.id, () => ({ pending: false, error: failure(error) })),
                );
        },

        clearChat: () => {
            for (const m of get().chat) if (m.pending) streams.forEach((stop) => stop());
            set({ chat: [] });
        },
    };
});

/** Findings about one entity, newest first. */
export function insightsFor(insights: Insight[] | undefined, entityId: string): Insight[] {
    return (insights ?? [])
        .filter((i) => i.entity_ids.includes(entityId))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export const isBusy = (job: Job) =>
    job.phase !== "completed" && job.phase !== "failed";
