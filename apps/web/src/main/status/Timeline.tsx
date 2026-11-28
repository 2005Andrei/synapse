import { cn } from "cn";
import { duration, elapsed, type Tree } from "./trace";
import { StatusDot, kindOf } from "./look";

/** Every step on one time axis: what ran side by side, and what waited. */
export default function Timeline({
    tree,
    selected,
    onSelect,
    now,
}: {
    tree: Tree;
    selected: string | null;
    onSelect: (id: string) => void;
    now: number;
}) {
    const root = tree.root;
    if (!root) return null;
    const t0 = Date.parse(root.started_at);
    const end = Math.max(
        t0 + 1,
        ...tree.flat.map(({ span }) => Date.parse(span.started_at) + elapsed(span, now)),
    );
    const total = end - t0;
    const ticks = [0, 0.25, 0.5, 0.75, 1];

    return (
        <div className="min-w-[44rem] p-5 text-[11px]">
            <div className="relative mb-1 ml-[18rem] h-4 text-[9px] text-muted-foreground">
                {ticks.map((t) => (
                    <span key={t} className="absolute -translate-x-1/2" style={{ left: `${t * 100}%` }}>
                        {duration(Math.round(total * t))}
                    </span>
                ))}
            </div>
            <ul className="m-0 list-none p-0">
                {tree.flat.map(({ span, depth }) => {
                    const look = kindOf(span);
                    const Icon = look.icon;
                    const left = ((Date.parse(span.started_at) - t0) / total) * 100;
                    const width = Math.max(0.3, (elapsed(span, now) / total) * 100);
                    return (
                        <li key={span.id}>
                            <button
                                type="button"
                                onClick={() => onSelect(span.id)}
                                className={cn(
                                    "flex w-full cursor-pointer items-center rounded py-[3px] text-left hover:bg-ink/[0.05]",
                                    selected === span.id && "bg-ink/[0.09]",
                                )}
                            >
                                <span className="flex w-[18rem] shrink-0 items-center gap-1.5 pr-2" style={{ paddingLeft: depth * 12 }}>
                                    <Icon size={11} className={cn("shrink-0", look.text)} />
                                    <span className="truncate" title={span.name}>
                                        {span.name}
                                    </span>
                                    <StatusDot status={span.status} className="ml-auto" />
                                </span>
                                <span className="relative h-3 flex-1">
                                    {ticks.map((t) => (
                                        <span key={t} className="absolute inset-y-0 w-px bg-ink/[0.07]" style={{ left: `${t * 100}%` }} />
                                    ))}
                                    <span
                                        className={cn(
                                            "absolute inset-y-0.5 rounded-sm",
                                            span.status === "error"
                                                ? "bg-coral/70"
                                                : span.status === "running"
                                                  ? "animate-pulse bg-aqua/60"
                                                  : "bg-current opacity-55",
                                            look.text,
                                        )}
                                        style={{ left: `${left}%`, width: `${Math.min(width, 100 - left)}%` }}
                                    />
                                    <span
                                        className="absolute top-1/2 -translate-y-1/2 pl-1 text-[9px] whitespace-nowrap text-muted-foreground tabular-nums"
                                        style={{ left: `${Math.min(left + width, 92)}%` }}
                                    >
                                        {duration(elapsed(span, now))}
                                    </span>
                                </span>
                            </button>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}
