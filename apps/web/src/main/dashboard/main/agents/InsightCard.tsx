import { useEffect, useState } from "react";
import { ChevronDown, Loader2, Sparkles, X } from "lucide-react";
import { cn } from "../../utils/util";
import type { RunState } from "../../providers/investigation/store";
import type { Insight } from "../../providers/investigation/types";
import { isBusy, useAgents, type Job } from "../../providers/agents/store";
import { Citation, EntityLink } from "../graph/cards/links";
import { RichText } from "./RichText";

const AGENT_STYLE: Record<string, string> = {
    node: "text-aqua border-aqua/30 bg-aqua/10",
    case: "text-gold border-gold/30 bg-gold/10",
    tree: "text-mint border-mint/30 bg-mint/10",
    selection: "text-[var(--e-digital)] border-[var(--e-digital)]/30 bg-[var(--e-digital)]/10",
};

export function ago(iso: string): string {
    const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return new Date(iso).toLocaleDateString();
}

/** What one agent found, the same way whichever agent wrote it. */
export function InsightCard({
    insight,
    run,
    defaultOpen = true,
}: {
    insight: Insight;
    run: RunState | null;
    defaultOpen?: boolean;
}) {
    const [open, setOpen] = useState(defaultOpen);
    const dismiss = useAgents((s) => s.dismissInsight);
    const sources = run?.sources ?? {};
    // Number the citations of the sections as the summary does.
    const numberOf = Object.fromEntries(
        Object.entries(insight.sources ?? {}).map(([n, id]) => [id, n]),
    );

    return (
        <article className="rounded-lg border border-ink/10 bg-ink/[0.03]">
            <header className="flex items-start gap-2 px-3 pt-2.5 pb-2">
                <button
                    type="button"
                    onClick={() => setOpen(!open)}
                    className="no-drag flex min-w-0 flex-1 cursor-pointer items-start gap-2 text-left"
                    aria-expanded={open}
                >
                    <span
                        className={cn(
                            "mt-px inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-px text-[9px] uppercase tracking-[1px]",
                            AGENT_STYLE[insight.kind] ?? "border-ink/20 text-foreground/70",
                        )}
                    >
                        <Sparkles size={9} />
                        {insight.agent}
                    </span>
                    <span className="min-w-0 flex-1">
                        <span className="block break-words font-semibold leading-snug">
                            {insight.title}
                        </span>
                        <span className="block text-[10px] text-muted-foreground">
                            {[insight.model, ago(insight.created_at)].filter(Boolean).join(" · ")}
                        </span>
                    </span>
                    <ChevronDown
                        size={13}
                        className={cn("mt-0.5 shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")}
                    />
                </button>
                {run?.runId && (
                    <button
                        type="button"
                        onClick={() => dismiss(run.runId!, insight.id)}
                        title="Dismiss this finding"
                        aria-label="Dismiss this finding"
                        className="no-drag shrink-0 cursor-pointer rounded p-0.5 text-foreground/40 hover:bg-ink/10 hover:text-foreground"
                    >
                        <X size={12} />
                    </button>
                )}
            </header>

            {open && (
                <div className="flex flex-col gap-3 px-3 pb-3">
                    {insight.prompt && (
                        <div className="border-l-2 border-ink/20 pl-2 text-muted-foreground italic">
                            {insight.prompt}
                        </div>
                    )}
                    {insight.summary && (
                        <RichText text={insight.summary} cited={insight.sources} sources={sources} />
                    )}
                    {insight.sections.map((section) => (
                        <section key={section.title}>
                            <h5 className="m-0 mb-1 text-[10px] font-normal uppercase tracking-[1px] text-muted-foreground">
                                {section.title}
                            </h5>
                            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                                {section.items.map((item, i) => (
                                    <li key={i} className="flex gap-1.5 leading-snug">
                                        <span className="text-foreground/40">•</span>
                                        <span className="min-w-0">
                                            {item.label && (
                                                <>
                                                    {item.entity_id && run?.entities[item.entity_id] ? (
                                                        <EntityLink
                                                            runKey={run.key}
                                                            entity={run.entities[item.entity_id]}
                                                            className="font-semibold"
                                                        />
                                                    ) : (
                                                        <span className="font-semibold">{item.label}</span>
                                                    )}
                                                    {": "}
                                                </>
                                            )}
                                            {item.text}
                                            {item.source_ids.map((id, k) => (
                                                <Citation key={id} n={numberOf[id] ?? k + 1} source={sources[id]} />
                                            ))}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ))}
                    <div className="text-[10px] text-foreground/40">
                        Written by a model from the records and sources cited; check them before relying on it.
                    </div>
                </div>
            )}
        </article>
    );
}

function useTick(on: boolean) {
    const [, setNow] = useState(0);
    useEffect(() => {
        if (!on) return;
        const t = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(t);
    }, [on]);
}

/** An agent at work (or what became of it). */
export function JobLine({ job }: { job: Job }) {
    const busy = isBusy(job);
    useTick(busy);
    const seconds = Math.round((Date.now() - job.startedAt) / 1000);
    return (
        <div
            className={cn(
                "flex items-start gap-2 rounded-md border px-2.5 py-1.5 text-[11px]",
                job.phase === "failed" ? "border-coral/30 bg-coral/5" : "border-ink/10 bg-ink/[0.03]",
            )}
        >
            {busy ? (
                <Loader2 size={12} className="mt-0.5 shrink-0 animate-spin text-aqua" />
            ) : (
                <Sparkles size={12} className={cn("mt-0.5 shrink-0", job.phase === "failed" ? "text-coral" : "text-mint")} />
            )}
            <div className="min-w-0 flex-1">
                <div className="truncate">{job.title}</div>
                <div className="text-muted-foreground">
                    {job.phase === "failed"
                        ? <span className="text-coral">{job.error}</span>
                        : busy
                          ? `${job.phase === "running" ? "working" : "waiting for the worker"} · ${seconds}s${job.model ? ` · ${job.model}` : ""}${job.found ? ` · ${job.found} found` : ""}`
                          : `done · ${job.found} finding(s)`}
                </div>
                {busy && job.notes.length > 0 && (
                    <div className="truncate text-foreground/50">{job.notes[job.notes.length - 1]}</div>
                )}
            </div>
        </div>
    );
}
