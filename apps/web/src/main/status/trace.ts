import { useEffect, useMemo, useRef, useState } from "react";
import { API_URL } from "../dashboard/providers/investigation/api";
import type { Run } from "../dashboard/providers/investigation/types";

/** One step of a run, as the worker records it (apps/api/src/core/trace.py). */
export type Span = {
    id: string;
    parent: string | null;
    kind: "run" | "stage" | "scraper" | "http" | "llm" | "extract" | "agent" | string;
    name: string;
    status: "running" | "ok" | "error" | "cancelled" | "unfinished";
    started_at: string;
    ended_at: string | null;
    ms: number | null;
    data: Record<string, any>;
    error: string | null;
    /** Payloads kept for this step: name -> characters in all. */
    bodies: Record<string, number>;
};

export type RawEvent = {
    id?: string;
    type: string;
    run_id: string;
    ts: string;
    data: Record<string, any>;
};

export type RunStatus = Run & {
    started_at?: string | null;
    finished_at?: string | null;
    llm?: string | null;
    stats?: Record<string, any>;
};

export async function listRuns(limit = 80): Promise<RunStatus[]> {
    const response = await fetch(`${API_URL}/api/runs?limit=${limit}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
}

export async function fetchBodies(runId: string, spanId: string): Promise<Record<string, string>> {
    const response = await fetch(`${API_URL}/api/investigations/${runId}/trace/${spanId}`);
    if (!response.ok) {
        const detail = (await response.json().catch(() => null))?.detail;
        throw new Error(typeof detail === "string" ? detail : `HTTP ${response.status}`);
    }
    return response.json();
}

const MAX_EVENTS = 3000;

export type Trace = {
    spans: Record<string, Span>;
    events: RawEvent[];
    /** The run's stream ended (completed or failed). */
    done: boolean;
    /** The stream could not be read (run expired, API down). */
    lost: boolean;
};

const EMPTY: Trace = { spans: {}, events: [], done: false, lost: false };

/** Replay a run's event stream from the start and keep following it. */
export function useTrace(runId: string | null): Trace {
    const [trace, setTrace] = useState<Trace>(EMPTY);
    const pending = useRef<RawEvent[]>([]);

    useEffect(() => {
        setTrace(EMPTY);
        pending.current = [];
        if (!runId) return;
        let frame = 0;
        let finished = false;
        // A replay brings hundreds of events at once: apply them per frame.
        const apply = () => {
            frame = 0;
            const batch = pending.current;
            pending.current = [];
            setTrace((t) => {
                const spans = { ...t.spans };
                for (const event of batch)
                    if (event.type === "trace")
                        for (const span of event.data.spans as Span[]) spans[span.id] = span;
                const events = [...t.events, ...batch];
                return {
                    spans,
                    events: events.length > MAX_EVENTS ? events.slice(-MAX_EVENTS) : events,
                    done: t.done || finished,
                    lost: false,
                };
            });
        };
        const stream = new EventSource(`${API_URL}/api/investigations/${runId}/events`);
        stream.onmessage = (message) => {
            const event = JSON.parse(message.data) as RawEvent;
            pending.current.push(event);
            if (event.type === "run.completed" || event.type === "run.failed") {
                finished = true;
                stream.close();
            }
            frame ||= requestAnimationFrame(apply);
        };
        stream.onerror = () => {
            if (stream.readyState === EventSource.CLOSED && !finished)
                setTrace((t) => ({ ...t, lost: true }));
        };
        return () => {
            stream.close();
            cancelAnimationFrame(frame);
        };
    }, [runId]);

    return trace;
}

export type Tree = {
    root: Span | null;
    children: (id: string | null) => Span[];
    /** Every span in the order the tree reads, with its depth. */
    flat: { span: Span; depth: number }[];
};

export function useTree(spans: Record<string, Span>): Tree {
    return useMemo(() => {
        const kids = new Map<string | null, Span[]>();
        for (const span of Object.values(spans)) {
            // A parent that never arrived (cut stream): show the span at the top.
            const parent = span.parent && spans[span.parent] ? span.parent : null;
            kids.set(parent, [...(kids.get(parent) ?? []), span]);
        }
        for (const list of kids.values()) list.sort((a, b) => a.started_at.localeCompare(b.started_at));
        const tops = kids.get(null) ?? [];
        const root = tops.find((s) => s.kind === "run") ?? tops[0] ?? null;
        const flat: Tree["flat"] = [];
        const walk = (id: string | null, depth: number) => {
            for (const span of kids.get(id) ?? []) {
                flat.push({ span, depth });
                walk(span.id, depth + 1);
            }
        };
        walk(null, 0);
        return { root, children: (id) => kids.get(id) ?? [], flat };
    }, [spans]);
}

/** Re-render every `ms` while `on`: running steps show their time so far. */
export function useNow(on: boolean, ms = 500): number {
    const [now, setNow] = useState(Date.now());
    useEffect(() => {
        if (!on) return;
        const t = window.setInterval(() => setNow(Date.now()), ms);
        return () => window.clearInterval(t);
    }, [on, ms]);
    return now;
}

export const elapsed = (span: Span, now: number) =>
    span.ms ?? Math.max(0, now - Date.parse(span.started_at));

export function duration(ms: number | null | undefined): string {
    if (ms == null) return "";
    if (ms < 1000) return `${ms} ms`;
    if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
    return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
}

export function size(chars: number | null | undefined): string {
    if (chars == null) return "";
    if (chars < 1000) return `${chars} B`;
    if (chars < 1_000_000) return `${(chars / 1000).toFixed(chars < 10_000 ? 1 : 0)} kB`;
    return `${(chars / 1_000_000).toFixed(1)} MB`;
}

export function ago(iso: string | null | undefined): string {
    if (!iso) return "";
    const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return new Date(iso).toLocaleDateString();
}

/** The one-line gist of a step, by kind. */
export function gist(span: Span): string {
    const d = span.data;
    switch (span.kind) {
        case "http":
            return [d.code, size(d.bytes), d.content_type].filter(Boolean).join(" · ");
        case "scraper":
            return d.counts ? `${d.counts.sources} sources · ${d.counts.entities} entities · ${d.counts.claims} claims` : (d.query ?? "");
        case "stage":
            return counts(d.produced);
        case "llm":
            return [
                d.tokens_in != null ? `${d.tokens_in} → ${d.tokens_out ?? "?"} tokens` : d.prompt_chars ? `${size(d.prompt_chars)} prompt` : "",
                d.structured ? "structured" : "",
            ]
                .filter(Boolean)
                .join(" · ");
        case "extract":
            return `${size(d.chars)} read${d.cut ? " (cut)" : ""}`;
        default:
            return "";
    }
}

/** "62 entities · 51 claims · 15 sources" from what a stage produced. */
export function counts(produced: Record<string, any> | undefined): string {
    if (!produced) return "";
    return ["entities", "claims", "sources", "leads"]
        .filter((k) => typeof produced[k] === "number" && produced[k] > 0)
        .map((k) => `${produced[k]} ${produced[k] === 1 ? k.replace(/ies$/, "y").replace(/s$/, "") : k}`)
        .join(" · ");
}
