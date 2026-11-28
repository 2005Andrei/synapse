import type {
    Claim,
    Entity,
    Insight,
    LlmChoice,
    Run,
    RunEvent,
    Source,
} from "./types";

export const API_URL: string =
    import.meta.env.VITE_API_URL ?? "http://localhost:8000";

const LLM_KEY = "synapse:llm";

/** The user's own model and key, if they set one in Settings. It lives in
 *  this browser only and is sent along with each search they start. */
export function loadLlmChoice(): LlmChoice | null {
    try {
        const stored = JSON.parse(localStorage.getItem(LLM_KEY) ?? "null");
        return stored && typeof stored.model === "string" && stored.model
            ? stored
            : null;
    } catch {
        return null;
    }
}

export function saveLlmChoice(choice: LlmChoice | null): void {
    try {
        if (choice?.model) localStorage.setItem(LLM_KEY, JSON.stringify(choice));
        else localStorage.removeItem(LLM_KEY);
    } catch {
        // Storage unavailable: the server's default model is used.
    }
}

export async function createInvestigation(
    query: string,
    /** Search an entity of an existing run's graph further. */
    further?: { parentId: string; seed: Entity },
): Promise<Run> {
    const response = await fetch(`${API_URL}/api/investigations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            query,
            parent_id: further?.parentId,
            seed: further?.seed,
            llm: loadLlmChoice() ?? undefined,
        }),
    });
    if (!response.ok) {
        const body = await response.json().catch(() => null);
        const detail = body?.detail;
        throw new Error(
            typeof detail === "string"
                ? detail
                : `could not start investigation (HTTP ${response.status})`,
        );
    }
    return response.json();
}

export async function listInvestigations(limit = 24): Promise<Run[]> {
    const response = await fetch(
        `${API_URL}/api/investigations?limit=${limit}`,
    );
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
}

export function forgetInvestigation(runId: string): void {
    void fetch(`${API_URL}/api/investigations/${runId}`, {
        method: "DELETE",
    }).catch(() => {});
}

export function followInvestigation(
    runId: string,
    onEvent: (event: RunEvent) => void,
    onLost: () => void,
): () => void {
    const stream = new EventSource(
        `${API_URL}/api/investigations/${runId}/events`,
    );

    stream.onmessage = (message) => {
        const event = JSON.parse(message.data) as RunEvent;
        onEvent(event);
        if (event.type === "run.completed" || event.type === "run.failed") {
            stream.close();
        }
    };

    stream.onerror = () => {
        if (stream.readyState === EventSource.CLOSED) onLost();
    };

    return () => stream.close();
}

// --- agents on request ----------------------------------------------------------

/** The graph an agent is asked about, as this browser holds it. */
export type GraphContext = {
    entities: Entity[];
    claims: Claim[];
    sources: Source[];
    seed_id: string | null;
};

async function post<T>(path: string, body: unknown, what: string): Promise<T> {
    const response = await fetch(`${API_URL}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
    if (!response.ok) {
        const detail = (await response.json().catch(() => null))?.detail;
        throw new Error(
            typeof detail === "string"
                ? detail
                : Array.isArray(detail)
                  ? `${what}: ${detail[0]?.msg ?? "invalid request"}`
                  : `${what} (HTTP ${response.status})`,
        );
    }
    return response.json();
}

export type ReviewMode = "node" | "tree" | "selection";

export function requestReview(request: {
    runId: string;
    mode: ReviewMode;
    entityIds: string[];
    depth?: number;
    prompt?: string;
    graph: GraphContext;
}): Promise<Run> {
    return post<Run>(
        "/api/reviews",
        {
            run_id: request.runId,
            mode: request.mode,
            entity_ids: request.entityIds,
            depth: request.depth ?? 1,
            prompt: request.prompt || undefined,
            graph: request.graph,
            llm: loadLlmChoice() ?? undefined,
        },
        "could not start the review",
    );
}

export type ChatTurn = { role: "user" | "assistant"; content: string };

export function requestChat(request: {
    runId: string | null;
    messages: ChatTurn[];
    selection: string[];
    graph: GraphContext | null;
}): Promise<Run> {
    return post<Run>(
        "/api/chat",
        {
            run_id: request.runId ?? undefined,
            messages: request.messages,
            selection: request.selection,
            graph: request.graph ?? undefined,
            llm: loadLlmChoice() ?? undefined,
        },
        "could not ask the assistant",
    );
}

export async function listInsights(runId: string): Promise<Insight[]> {
    const response = await fetch(`${API_URL}/api/investigations/${runId}/insights`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
}

export function forgetInsight(runId: string, insightId: string): void {
    void fetch(`${API_URL}/api/investigations/${runId}/insights/${insightId}`, {
        method: "DELETE",
    }).catch(() => {});
}

/** A source with its whole text, while the server still keeps it (a day). */
export async function fetchSource(sourceId: string): Promise<Source | null> {
    const response = await fetch(`${API_URL}/api/sources/${sourceId}`);
    return response.ok ? response.json() : null;
}

export type LlmTestResult = {
    model: string;
    ok: boolean;
    results: { key: string; ok: boolean; reply?: string; error?: string; ms?: number }[];
};

/** Ask the model for one word, once per key. */
export function testLlm(choice: LlmChoice): Promise<LlmTestResult> {
    return post<LlmTestResult>("/api/llm/test", { llm: choice }, "could not test the model");
}
