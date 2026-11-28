import { useMemo, useState } from "react";
import { cn } from "cn";
import type { RawEvent } from "./trace";

const QUIET = new Set(["trace"]);

/** The run's raw event stream, as the dashboard receives it. */
export default function Events({ events }: { events: RawEvent[] }) {
    const [showTrace, setShowTrace] = useState(false);
    const [open, setOpen] = useState<string | null>(null);
    const t0 = events[0] ? Date.parse(events[0].ts) : 0;
    const shown = useMemo(
        () => events.filter((e) => showTrace || !QUIET.has(e.type)),
        [events, showTrace],
    );

    return (
        <div className="p-5 text-[11px]">
            <label className="mb-3 flex cursor-pointer items-center gap-2 text-muted-foreground">
                <input type="checkbox" checked={showTrace} onChange={(e) => setShowTrace(e.target.checked)} />
                show the trace events too ({events.length - events.filter((e) => !QUIET.has(e.type)).length})
            </label>
            <ol className="m-0 flex list-none flex-col p-0">
                {shown.map((event, i) => {
                    const key = event.id ?? String(i);
                    const isOpen = open === key;
                    const text = JSON.stringify(event.data);
                    return (
                        <li key={key} className="border-b border-ink/[0.06]">
                            <button
                                type="button"
                                onClick={() => setOpen(isOpen ? null : key)}
                                className="flex w-full cursor-pointer items-baseline gap-3 py-1 text-left hover:bg-ink/[0.04]"
                            >
                                <span className="w-14 shrink-0 text-right text-muted-foreground tabular-nums">
                                    {((Date.parse(event.ts) - t0) / 1000).toFixed(1)}s
                                </span>
                                <span
                                    className={cn(
                                        "w-36 shrink-0 truncate",
                                        event.type.startsWith("run.failed") ? "text-coral" : event.type.startsWith("run.") ? "text-mint" : event.type.startsWith("agent") ? "text-gold" : "text-aqua",
                                    )}
                                >
                                    {event.type}
                                </span>
                                <span className="min-w-0 flex-1 truncate text-foreground/60">{text}</span>
                            </button>
                            {isOpen && (
                                <pre className="m-0 mb-2 max-h-96 overflow-auto rounded bg-ink/[0.04] p-2 text-[10px] whitespace-pre-wrap break-words">
                                    {JSON.stringify(event.data, null, 2)}
                                </pre>
                            )}
                        </li>
                    );
                })}
            </ol>
        </div>
    );
}
