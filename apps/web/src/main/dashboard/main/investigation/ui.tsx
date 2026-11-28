import type { ReactNode } from "react";
import { cn } from "../../utils/util";
import type { Phase, RunState } from "../../providers/investigation/store";
import { runProgress } from "../../providers/investigation/progress";

export const PHASE_STYLE: Record<Phase, string> = {
    starting: "text-gold",
    queued: "text-gold",
    running: "text-aqua",
    completed: "text-mint",
    failed: "text-coral",
};

const BAR_STYLE: Record<Phase, string> = {
    starting: "bg-gold",
    queued: "bg-gold",
    running: "bg-aqua",
    completed: "bg-mint",
    failed: "bg-coral",
};

export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

export const entityName = (entity?: {
    aliases: string[] | null;
    type: string;
}) => (entity ? (entity.aliases?.[0] ?? `Unnamed ${entity.type}`) : "?");

export function Section({
    title,
    children,
}: {
    title: string;
    children: ReactNode;
}) {
    return (
        <div className="border-t border-ink/15 pt-3">
            <div className="mb-2 uppercase tracking-[1px] text-muted-foreground">
                {title}
            </div>
            {children}
        </div>
    );
}

export function Empty({ children }: { children: ReactNode }) {
    return <div className="py-6 text-center text-muted-foreground">{children}</div>;
}

export function ProgressBar({
    run,
    className,
    compact = false,
}: {
    run: RunState;
    className?: string;
    /** Bar only: the caller shows the percentage itself. */
    compact?: boolean;
}) {
    const { percent } = runProgress(run);
    return (
        <div className={cn("flex items-center gap-3", className)}>
            <div
                className="h-1 flex-1 overflow-hidden rounded-full bg-ink/10"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
            >
                <div
                    className={cn(
                        "h-full rounded-full transition-[width] duration-500 ease-out",
                        BAR_STYLE[run.phase],
                    )}
                    style={{ width: `${percent}%` }}
                />
            </div>
            {!compact && (
                <span className="w-8 shrink-0 text-right text-[10px] tabular-nums text-foreground/70">
                    {percent}%
                </span>
            )}
        </div>
    );
}

const TYPE_VAR: Record<string, string> = {
    Person: "var(--e-person)",
    Organization: "var(--e-org)",
    Document: "var(--e-doc)",
    "Court case": "var(--e-doc)",
    GeographicTies: "var(--e-geo)",
    DigitalTrail: "var(--e-digital)",
};

export function TypeBadge({ type }: { type: string }) {
    const color =
        TYPE_VAR[type] ??
        (type === "Fact" || type === "Relation" ? "var(--muted-foreground)" : "var(--foreground)");
    return (
        <span
            className="inline-block whitespace-nowrap rounded-full border px-2 py-px text-[10px]"
            style={{
                color,
                borderColor: `color-mix(in oklab, ${color} 40%, transparent)`,
                backgroundColor: `color-mix(in oklab, ${color} 8%, transparent)`,
            }}
        >
            {type}
        </span>
    );
}
