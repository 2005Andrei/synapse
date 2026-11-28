import { useEffect, useRef } from "react";
import { cn, copyText } from "../../utils/util";

export type NodeMenuState = {
    x: number;
    y: number;
    node: { id: string; label: string; type?: string };
};

export const SEARCHABLE = new Set(["Person", "Organization"]);

export type MenuAgents = {
    picked: boolean;
    review: () => void;
    tree: (depth: number) => void;
    toggle: () => void;
    neighbours: () => void;
    chat: () => void;
};

type Props = {
    menu: NodeMenuState;
    /** What agents can do with the node; null for sample data. */
    agents?: MenuAgents | null;
    blocked: string | null;
    status: string | null;
    onSearch: () => void;
    onDetails: () => void;
    onClose: () => void;
};

export default function NodeMenu({
    menu,
    blocked,
    status,
    onSearch,
    onDetails,
    onClose,
    agents,
}: Props) {
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const outside = (event: Event) => {
            if (!ref.current?.contains(event.target as Node)) onClose();
        };
        const escape = (event: KeyboardEvent) =>
            event.key === "Escape" && onClose();
        window.addEventListener("pointerdown", outside, true);
        window.addEventListener("wheel", onClose, { passive: true });
        window.addEventListener("keydown", escape);
        ref.current
            ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
            ?.focus();
        return () => {
            window.removeEventListener("pointerdown", outside, true);
            window.removeEventListener("wheel", onClose);
            window.removeEventListener("keydown", escape);
        };
    }, [onClose]);

    const item =
        "block w-full cursor-pointer px-3 py-1.5 text-left hover:bg-ink/10 focus:bg-ink/10 focus:outline-none disabled:cursor-default disabled:text-foreground/45 disabled:hover:bg-transparent";
    const run = (action: () => void) => () => {
        action();
        onClose();
    };

    return (
        <div
            ref={ref}
            role="menu"
            aria-label={`Actions for ${menu.node.label}`}
            // Kept on screen when the node is near the right or bottom edge.
            style={{
                left: Math.min(menu.x, window.innerWidth - 240),
                top: Math.min(menu.y, window.innerHeight - (agents ? 330 : 150)),
            }}
            className="fixed z-50 w-56 rounded-md border border-ink/20 bg-popover/95 py-1 font-mono text-[12px] text-foreground shadow-[0_8px_32px_rgba(0,0,0,0.6)]"
            onContextMenu={(event) => event.preventDefault()}
        >
            <div
                className="truncate border-b border-ink/10 px-3 pb-1.5 pt-1 text-[10px] uppercase tracking-[1px] text-muted-foreground"
                title={menu.node.label}
            >
                {menu.node.label}
            </div>
            <button
                type="button"
                role="menuitem"
                disabled={blocked !== null || status !== null}
                title={
                    blocked ??
                    "Look this up in every source; results join this graph"
                }
                onClick={run(onSearch)}
                className={cn(item, "text-gold")}
            >
                {status ?? "Search further"}
                {blocked && (
                    <span className="block text-[10px] text-foreground/45">
                        {blocked}
                    </span>
                )}
            </button>
            <button
                type="button"
                role="menuitem"
                onClick={run(onDetails)}
                className={item}
            >
                Open details
            </button>
            {agents && (
                <>
                    <div className="mt-1 border-t border-ink/10 px-3 pt-1.5 pb-0.5 text-[10px] uppercase tracking-[1px] text-muted-foreground">
                        AI agents
                    </div>
                    <button type="button" role="menuitem" onClick={run(agents.review)} className={cn(item, "text-aqua")}>
                        Review this node
                    </button>
                    <button type="button" role="menuitem" onClick={run(() => agents.tree(1))} className={cn(item, "text-mint")}>
                        Review its tree (1 link)
                    </button>
                    <button type="button" role="menuitem" onClick={run(() => agents.tree(2))} className={cn(item, "text-mint")}>
                        Review its tree (2 links)
                    </button>
                    <button type="button" role="menuitem" onClick={run(agents.chat)} className={item}>
                        Ask the assistant about it
                    </button>
                    <button type="button" role="menuitem" onClick={run(agents.toggle)} className={item}>
                        {agents.picked ? "Remove from selection" : "Add to selection"}
                    </button>
                    <button type="button" role="menuitem" onClick={run(agents.neighbours)} className={item}>
                        Select it and its neighbours
                    </button>
                </>
            )}
            <button
                type="button"
                role="menuitem"
                onClick={run(() => void copyText(menu.node.label))}
                className={item}
            >
                Copy name
            </button>
        </div>
    );
}
