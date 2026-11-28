import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { ChevronRight, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "../../utils/util";
import { isLive, useInvestigation } from "../../providers/investigation/store";
import { runProgress } from "../../providers/investigation/progress";
import { openInvestigationWindow } from "../investigation/open";
import { ProgressBar } from "../investigation/ui";

function useFurtherSearches(parentKey: string) {
    return useInvestigation(
        useShallow((s) =>
            Object.values(s.runs).filter((run) => run.parentKey === parentKey),
        ),
    );
}

function FurtherToggle({
    parentKey,
    open,
    onToggle,
}: {
    parentKey: string;
    open: boolean;
    onToggle: () => void;
}) {
    const children = useFurtherSearches(parentKey);
    if (children.length === 0) return null;
    const live = children.filter((c) => isLive(c.phase)).length;
    const failed = children.filter((c) => c.phase === "failed").length;

    return (
        <button
            type="button"
            onClick={(e) => {
                e.stopPropagation();
                onToggle();
            }}
            onKeyDown={(e) => e.stopPropagation()}
            aria-expanded={open}
            title={open ? "Hide further searches" : "Show further searches"}
            className="mt-2 -mx-1 flex w-[calc(100%+0.5rem)] cursor-pointer items-center gap-1.5 rounded-md px-1 py-0.5 text-[10px] text-foreground/55 transition-colors hover:bg-ink/5 hover:text-foreground"
        >
            <ChevronRight
                size={12}
                className={cn(
                    "shrink-0 transition-transform duration-200",
                    open && "rotate-90",
                )}
            />
            <span className="uppercase tracking-[1px]">
                {children.length} further{" "}
                {children.length === 1 ? "search" : "searches"}
            </span>
            <span className="ml-auto flex items-center gap-1.5">
                {failed > 0 && (
                    <span className="tabular-nums text-coral">
                        {failed} failed
                    </span>
                )}
                {live > 0 && (
                    <span
                        className="size-1.5 animate-pulse rounded-full bg-mint"
                        title={`${live} running`}
                    />
                )}
            </span>
        </button>
    );
}

function FurtherSearches({
    parentKey,
    open,
}: {
    parentKey: string;
    open: boolean;
}) {
    const children = useFurtherSearches(parentKey);

    return (
        <AnimatePresence initial={false}>
            {open && children.length > 0 && (
                <motion.ul
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.22, ease: [0.4, 0, 0.2, 1] }}
                    className="m-0 ml-2.5 list-none overflow-hidden p-0 pl-3.5"
                >
                    {children.map((child, i) => {
                        const { percent, text } = runProgress(child);
                        const last = i === children.length - 1;
                        return (
                            <motion.li
                                key={child.key}
                                layout="position"
                                initial={{ opacity: 0, x: -6 }}
                                animate={{ opacity: 1, x: 0 }}
                                transition={{ duration: 0.2, delay: i * 0.03 }}
                                className="relative pt-1.5"
                            >
                                {/* Rail continuing down to the next sibling. */}
                                {!last && (
                                    <span
                                        aria-hidden
                                        className="absolute top-0 -bottom-px -left-3.5 border-l border-ink/20"
                                    />
                                )}
                                {/* Curved elbow from the rail into this card, ending in an arrowhead. */}
                                <span
                                    aria-hidden
                                    className="absolute top-0 -left-3.5 h-[calc(50%+0.1875rem)] w-2 rounded-bl-md border-b border-l border-ink/20"
                                />
                                <ChevronRight
                                    aria-hidden
                                    size={8}
                                    strokeWidth={2.5}
                                    className="absolute top-[calc(50%+0.1875rem)] -left-[0.5rem] -translate-y-1/2 text-ink/35"
                                />
                                <div
                                    title={child.reason ?? text}
                                    className={cn(
                                        "rounded-md border px-2.5 py-1.5 transition-colors",
                                        child.phase === "failed"
                                            ? "border-coral/30 bg-coral/[0.03]"
                                            : "border-ink/10 bg-ink/[0.02] hover:border-ink/20",
                                    )}
                                >
                                    <div className="flex items-center gap-1.5 text-[11px] leading-tight">
                                        <span className="min-w-0 flex-1 truncate text-foreground/85">
                                            {child.query}
                                        </span>
                                        {child.origin === "auto" && (
                                            <span className="shrink-0 rounded-sm border border-ink/10 px-1 text-[8px] uppercase leading-[14px] tracking-[1px] text-foreground/45">
                                                auto
                                            </span>
                                        )}
                                        <span
                                            className={cn(
                                                "shrink-0 tabular-nums",
                                                child.phase === "failed"
                                                    ? "text-coral"
                                                    : "text-foreground/50",
                                            )}
                                        >
                                            {child.phase === "failed"
                                                ? "failed"
                                                : `${percent}%`}
                                        </span>
                                    </div>
                                    <ProgressBar
                                        run={child}
                                        className="mt-1"
                                        compact
                                    />
                                </div>
                            </motion.li>
                        );
                    })}
                </motion.ul>
            )}
        </AnimatePresence>
    );
}

function RunCard({ runKey }: { runKey: string }) {
    const run = useInvestigation((s) => s.runs[runKey]);
    const active = useInvestigation((s) => s.activeKey === runKey);
    const { select, dismiss } = useInvestigation.getState();
    const [open, setOpen] = useState(true);
    if (!run) return null;

    const { text } = runProgress(run);
    const show = () => {
        select(runKey);
        openInvestigationWindow();
    };

    return (
        <div className="flex flex-col">
            <div
                role="button"
                tabIndex={0}
                onClick={show}
                onKeyDown={(e) => e.key === "Enter" && show()}
                title="Show this search in the graph"
                className={cn(
                    "group cursor-pointer rounded-lg border px-3 py-2.5 text-left transition-colors",
                    active
                        ? "border-ink/50 bg-ink/5"
                        : "border-ink/15 hover:border-ink/30",
                )}
            >
                <div className="flex items-start justify-between gap-2">
                    <span className="truncate text-sm font-semibold">
                        {run.query}
                    </span>
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            dismiss(runKey);
                        }}
                        title={
                            isLive(run.phase)
                                ? "Stop following this search"
                                : "Dismiss"
                        }
                        aria-label="Dismiss"
                        className="shrink-0 cursor-pointer rounded p-0.5 text-foreground/50 opacity-0 hover:text-ink group-hover:opacity-100 focus:opacity-100"
                    >
                        <X size={12} />
                    </button>
                </div>
                <div
                    className={cn(
                        "mt-1 truncate text-xs",
                        run.phase === "failed"
                            ? "text-coral"
                            : "text-muted-foreground",
                    )}
                    title={text}
                >
                    {text}
                </div>
                <ProgressBar run={run} className="mt-2" />
                <FurtherToggle
                    parentKey={runKey}
                    open={open}
                    onToggle={() => setOpen((o) => !o)}
                />
            </div>
            <FurtherSearches parentKey={runKey} open={open} />
        </div>
    );
}

export default function RunCards() {
    const order = useInvestigation((s) => s.order);
    const busy = useInvestigation((s) =>
        Object.values(s.runs).some((run) => isLive(run.phase)),
    );

    useEffect(() => void useInvestigation.getState().restore(), []);

    return (
        <div className="mt-4 flex min-h-0 min-w-0 flex-1 flex-col border-t border-ink/15 pt-4 [contain:inline-size]">
            <div className="mb-3 flex items-center gap-2 px-2 text-[11px] font-semibold uppercase tracking-[1px]">
                Searches
                <span
                    className={cn(
                        "size-2 rounded-full",
                        busy ? "animate-pulse bg-mint" : "bg-ink/30",
                    )}
                    title={busy ? "Workers are running" : "Idle"}
                />
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto pr-1 [scrollbar-color:var(--border)_transparent] [scrollbar-width:thin]">
                {order.length === 0 && (
                    <div className="px-2 text-xs text-foreground/50">
                        Searches you start show up here with their progress.
                    </div>
                )}
                {order.map((key) => (
                    <RunCard key={key} runKey={key} />
                ))}
            </div>
        </div>
    );
}
