import { useState } from "react";
import { MessageSquare, Network, ScanSearch, Send, SquareCheck, Square, Sparkles } from "lucide-react";
import { cn } from "../../utils/util";
import type { RunState } from "../../providers/investigation/store";
import { NONE, isBusy, useAgents } from "../../providers/agents/store";
import { openChatWindow } from "./open";

const button =
    "no-drag inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-ink/15 px-2 py-1 text-[11px] transition-colors hover:border-ink/35 hover:bg-ink/5 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent";

/** What the user can have agents do with some nodes of a graph. */
export function AgentActions({
    run,
    entityIds,
    className,
    showSelect = true,
}: {
    run: RunState | null;
    entityIds: string[];
    className?: string;
    showSelect?: boolean;
}) {
    const review = useAgents((s) => s.review);
    const toggle = useAgents((s) => s.toggleSelected);
    const setSelection = useAgents((s) => s.setSelection);
    const selected = useAgents((s) => (run ? (s.selection[run.key] ?? NONE) : NONE));
    const busy = useAgents((s) =>
        Object.values(s.jobs).some(
            (j) => j.kind === "review" && isBusy(j) && j.runKey === run?.key && j.entityIds.some((id) => entityIds.includes(id)),
        ),
    );
    const [asking, setAsking] = useState(false);
    const [prompt, setPrompt] = useState("");
    const [depth, setDepth] = useState(1);

    const blocked = run?.runId ? null : "Start a search first: agents read a search's graph";
    const single = entityIds.length === 1;
    const isSelected = single && selected.includes(entityIds[0]);

    const ask = () => {
        if (!run) return;
        review(run.key, "selection", entityIds, { prompt });
        setPrompt("");
        setAsking(false);
    };

    return (
        <div className={cn("flex flex-col gap-2", className)}>
            <div className="flex flex-wrap items-center gap-1.5">
                <button
                    type="button"
                    disabled={!!blocked || busy}
                    title={blocked ?? (single ? "An agent reads this node, its links and sources" : "Review each of these nodes")}
                    onClick={() => run && review(run.key, "node", entityIds)}
                    className={cn(button, "border-aqua/30 text-aqua")}
                >
                    <ScanSearch size={12} />
                    {busy ? "Reviewing…" : single ? "Review" : `Review ${entityIds.length}`}
                </button>
                {single && (
                    <span className="inline-flex items-stretch">
                        <button
                            type="button"
                            disabled={!!blocked || busy}
                            title={blocked ?? `Review every node up to ${depth} link(s) away, then write an overview`}
                            onClick={() => run && review(run.key, "tree", entityIds, { depth })}
                            className={cn(button, "rounded-r-none border-mint/30 text-mint")}
                        >
                            <Network size={12} />
                            Review tree
                        </button>
                        <select
                            value={depth}
                            onChange={(e) => setDepth(Number(e.target.value))}
                            title="How many links out"
                            aria-label="Tree depth"
                            className="no-drag cursor-pointer rounded-r-md border border-l-0 border-mint/30 bg-transparent px-1 text-[11px] text-mint"
                        >
                            {[1, 2, 3].map((d) => (
                                <option key={d} value={d} className="bg-popover text-popover-foreground">
                                    {d} link{d > 1 ? "s" : ""}
                                </option>
                            ))}
                        </select>
                    </span>
                )}
                <button
                    type="button"
                    disabled={!!blocked}
                    title={blocked ?? "Ask the model a question about these nodes"}
                    onClick={() => setAsking(!asking)}
                    className={cn(button, asking && "bg-ink/10")}
                >
                    <Sparkles size={12} />
                    Ask
                </button>
                <button
                    type="button"
                    disabled={!run}
                    title="Talk about these nodes in the assistant window"
                    onClick={() => {
                        if (!run) return;
                        setSelection(run.key, [...new Set([...selected, ...entityIds])]);
                        openChatWindow();
                    }}
                    className={button}
                >
                    <MessageSquare size={12} />
                    Chat
                </button>
                {showSelect && single && run && (
                    <button
                        type="button"
                        onClick={() => toggle(run.key, entityIds[0])}
                        title="Add to the selection (or Ctrl/Shift-click it in the graph)"
                        className={cn(button, isSelected && "border-[var(--e-digital)]/50 text-[var(--e-digital)]")}
                    >
                        {isSelected ? <SquareCheck size={12} /> : <Square size={12} />}
                        {isSelected ? "Selected" : "Select"}
                    </button>
                )}
            </div>
            {asking && (
                <form
                    className="flex items-end gap-1.5"
                    onSubmit={(e) => {
                        e.preventDefault();
                        ask();
                    }}
                >
                    <textarea
                        autoFocus
                        value={prompt}
                        onChange={(e) => setPrompt(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                                e.preventDefault();
                                ask();
                            }
                        }}
                        rows={2}
                        placeholder={single ? "What do you want to know about it?" : "What connects these? (empty: the model says)"}
                        className="no-drag min-h-[2.5rem] flex-1 resize-y rounded-md border border-ink/15 bg-background/50 px-2 py-1.5 text-[12px] outline-none placeholder:text-foreground/35 focus:border-ink/40"
                    />
                    <button type="submit" className={cn(button, "h-8")} title="Ask (Enter)">
                        <Send size={12} />
                    </button>
                </form>
            )}
        </div>
    );
}
