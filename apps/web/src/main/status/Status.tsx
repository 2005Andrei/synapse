import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, Info } from "lucide-react";
import { cn } from "cn";
import RunList from "./RunList";
import Flow from "./Flow";
import Timeline from "./Timeline";
import Events from "./Events";
import Inspector from "./Inspector";
import { duration, elapsed, useNow, useTrace, useTree, type Span } from "./trace";
import { KIND, StatusDot } from "./look";

type View = "flow" | "timeline" | "events";
const VIEWS: { id: View; label: string }[] = [
    { id: "flow", label: "Flow" },
    { id: "timeline", label: "Timeline" },
    { id: "events", label: "Events" },
];

/**
 * /status: what a run did, live. Its steps as a flow and on a timeline, and
 * for each step what it was given and what it sent and got back: the
 * requests the scrapers made and the replies, the prompts sent to the model
 * and its answers. ?run=ID picks the run, &span=ID a step, &source=ID the
 * step that fetched a source of the graph.
 */
export default function Status() {
    const [params, setParams] = useSearchParams();
    const runId = params.get("run");
    const spanId = params.get("span");
    const sourceId = params.get("source");
    const [view, setView] = useState<View>("flow");

    const trace = useTrace(runId);
    const tree = useTree(trace.spans);
    const running = Object.values(trace.spans).some((s) => s.status === "running");
    const now = useNow(running);

    const set = (change: Record<string, string | null>) => {
        const next = new URLSearchParams(params);
        for (const [k, v] of Object.entries(change)) {
            if (v === null) next.delete(k);
            else next.set(k, v);
        }
        setParams(next, { replace: true });
    };

    // ?source=: the step that fetched it (the scraper; a reading if the model read it).
    const fetchedBy = useMemo(() => {
        if (!sourceId) return null;
        const spans = Object.values(trace.spans);
        return (
            spans.find((s) => s.kind === "scraper" && (s.data.source_ids as string[] | undefined)?.includes(sourceId)) ??
            spans.find((s) => s.kind === "extract" && s.data.source_id === sourceId) ??
            null
        );
    }, [sourceId, trace.spans]);
    useEffect(() => {
        if (fetchedBy && !spanId) set({ span: fetchedBy.id });
        // eslint-disable-next-line
    }, [fetchedBy?.id]);

    const selected: Span | null = (spanId && trace.spans[spanId]) || null;
    const root = tree.root;

    return (
        <div className="flex h-screen flex-col bg-background font-mono text-foreground">
            <header className="flex shrink-0 items-center gap-4 border-b border-ink/10 px-4 py-2.5">
                <Link to="/dashboard" className="flex items-center gap-1.5 text-[11px] text-muted-foreground hover:text-foreground">
                    <ArrowLeft size={13} /> Dashboard
                </Link>
                <h1 className="m-0 text-[13px] font-semibold tracking-[1px] uppercase">Status</h1>
                {root && (
                    <div className="flex min-w-0 items-center gap-2 text-[11px]">
                        <StatusDot status={root.status} />
                        <span className="truncate" title={root.name}>
                            {root.name}
                        </span>
                        <span className="text-muted-foreground tabular-nums">{duration(elapsed(root, now))}</span>
                    </div>
                )}
                <Tally spans={trace.spans} />
                <nav className="ml-auto flex gap-1" role="tablist">
                    {VIEWS.map((v) => (
                        <button
                            key={v.id}
                            type="button"
                            role="tab"
                            aria-selected={view === v.id}
                            onClick={() => setView(v.id)}
                            className={cn(
                                "cursor-pointer rounded-md px-2.5 py-1 text-[11px]",
                                view === v.id ? "bg-ink text-background" : "text-foreground/60 hover:bg-ink/10 hover:text-foreground",
                            )}
                        >
                            {v.label}
                        </button>
                    ))}
                </nav>
            </header>

            <div className="flex min-h-0 flex-1">
                <aside className="w-64 shrink-0 overflow-y-auto border-r border-ink/10 [scrollbar-width:thin]">
                    <div className="px-4 pt-3 pb-1 text-[10px] tracking-[1px] text-muted-foreground uppercase">Runs</div>
                    <RunList selected={runId} onSelect={(id) => set({ run: id, span: null, source: null })} />
                </aside>

                <main className="min-w-0 flex-1 overflow-auto [scrollbar-width:thin]">
                    {!runId && <Notice>Pick a run on the left. Searches list the reviews and chats about them beneath them.</Notice>}
                    {runId && trace.lost && (
                        <Notice tone="error">This run's events could not be read: it expired (runs are kept a day) or the API is down.</Notice>
                    )}
                    {runId && !trace.lost && !root && (
                        <Notice>
                            {trace.events.length === 0
                                ? "Waiting for the run's events…"
                                : "This run has no trace: it ran before tracing was added, or TRACE_LEVEL is off on the worker. The Events view still has its event stream."}
                        </Notice>
                    )}
                    {sourceId && root && !fetchedBy && trace.done && (
                        <Notice>
                            This run did not fetch that source; it may come from one of the searches it started (they are listed beneath it on the left).
                        </Notice>
                    )}
                    {root && view === "flow" && (
                        <Flow tree={tree} selected={spanId} onSelect={(id) => set({ span: id })} now={now} />
                    )}
                    {root && view === "timeline" && (
                        <Timeline tree={tree} selected={spanId} onSelect={(id) => set({ span: id })} now={now} />
                    )}
                    {runId && view === "events" && <Events events={trace.events} />}
                </main>

                {runId && (
                    <aside className="flex w-[30rem] shrink-0 flex-col overflow-y-auto border-l border-ink/10 [scrollbar-width:thin]">
                        <Inspector runId={runId} span={selected} tree={tree} onSelect={(id) => set({ span: id })} now={now} />
                    </aside>
                )}
            </div>
        </div>
    );
}

function Notice({ children, tone }: { children: React.ReactNode; tone?: "error" }) {
    return (
        <div
            className={cn(
                "m-5 flex max-w-2xl items-start gap-2 rounded-lg border px-3 py-2.5 text-[11px] leading-relaxed",
                tone === "error" ? "border-coral/30 bg-coral/5 text-coral" : "border-ink/10 bg-ink/[0.03] text-foreground/70",
            )}
        >
            <Info size={13} className="mt-px shrink-0" />
            <div>{children}</div>
        </div>
    );
}

/** How many steps of each kind, and how many failed. */
function Tally({ spans }: { spans: Record<string, Span> }) {
    const all = Object.values(spans);
    if (all.length === 0) return null;
    const by = (kind: string) => all.filter((s) => s.kind === kind).length;
    const failed = all.filter((s) => s.status === "error").length;
    return (
        <div className="hidden items-center gap-3 text-[10px] text-muted-foreground lg:flex">
            {["scraper", "http", "llm", "agent"].map((kind) =>
                by(kind) ? (
                    <span key={kind} className={KIND[kind].text}>
                        {by(kind)} {KIND[kind].label.toLowerCase()}
                        {by(kind) > 1 && kind !== "http" ? "s" : ""}
                    </span>
                ) : null,
            )}
            {failed > 0 && <span className="text-coral">{failed} failed</span>}
        </div>
    );
}
