import { X } from "lucide-react";
import type { RunState } from "../../providers/investigation/store";
import { useAgents } from "../../providers/agents/store";
import { AgentActions } from "../agents/AgentActions";
import { EntityLink } from "./cards/links";

/** The nodes picked for the agents (Ctrl / Shift-click), and what to do with them. */
export default function SelectionBar({ run, ids }: { run: RunState; ids: string[] }) {
    const clear = useAgents((s) => s.clearSelection);
    const toggle = useAgents((s) => s.toggleSelected);
    const shown = ids.filter((id) => run.entities[id]);

    return (
        <div className="absolute top-24 left-1/2 z-20 flex w-[min(40rem,calc(100%-2rem))] -translate-x-1/2 flex-col gap-2 rounded-xl border border-[var(--e-digital)]/40 bg-popover/90 px-4 py-3 font-mono text-[12px] text-popover-foreground shadow-[0_8px_32px_rgba(0,0,0,0.35)] backdrop-blur-md">
            <div className="flex items-center justify-between gap-3">
                <span className="text-[10px] uppercase tracking-[1px] text-[var(--e-digital)]">
                    {shown.length} selected · Ctrl/Shift-click to add or remove
                </span>
                <button
                    type="button"
                    onClick={() => clear(run.key)}
                    className="cursor-pointer rounded px-1.5 text-[11px] text-muted-foreground hover:bg-ink/10 hover:text-foreground"
                >
                    Clear
                </button>
            </div>
            <div className="flex max-h-16 flex-wrap gap-1.5 overflow-y-auto">
                {shown.map((id) => (
                    <span key={id} className="inline-flex items-center gap-1 rounded-full border border-ink/15 py-px pr-1 pl-2">
                        <EntityLink runKey={run.key} entity={run.entities[id]} max={28} />
                        <button
                            type="button"
                            onClick={() => toggle(run.key, id)}
                            aria-label="Remove from the selection"
                            className="cursor-pointer rounded-full p-0.5 text-foreground/40 hover:text-foreground"
                        >
                            <X size={10} />
                        </button>
                    </span>
                ))}
            </div>
            <AgentActions run={run} entityIds={shown} showSelect={false} />
        </div>
    );
}
