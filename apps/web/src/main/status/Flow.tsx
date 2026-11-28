import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "cn";
import { counts, duration, elapsed, gist, type Span, type Tree } from "./trace";
import { StatusDot, kindOf } from "./look";
import { useDragScroll } from "./useDragScroll";

type Props = {
    tree: Tree;
    selected: string | null;
    onSelect: (id: string) => void;
    now: number;
};

export default function Flow({ tree, selected, onSelect, now }: Props) {
    const drag = useDragScroll<HTMLDivElement>();
    const root = tree.root;
    if (!root) return null;
    const steps = tree.children(root.id);

    return (
        <div
            ref={drag.ref}
            className={cn(
                "flex min-h-full items-start gap-0 overflow-x-auto p-5 [scrollbar-width:thin]",
                drag.dragging
                    ? "cursor-grabbing select-none [&_*]:cursor-grabbing"
                    : "cursor-grab",
            )}
        >
            <Column>
                <Card
                    span={root}
                    selected={selected === root.id}
                    onSelect={onSelect}
                    now={now}
                    big
                />
                <RunFacts span={root} />
            </Column>
            {steps.map((step, i) => {
                const before = i === 0 ? root : steps[i - 1];
                return (
                    <div key={step.id} className="flex items-start">
                        <Arrow
                            label={i === 0 ? "" : counts(before.data.produced)}
                            live={step.status === "running"}
                        />
                        <Column>
                            <Card
                                span={step}
                                selected={selected === step.id}
                                onSelect={onSelect}
                                now={now}
                                big
                            />
                            <Children
                                tree={tree}
                                parent={step}
                                selected={selected}
                                onSelect={onSelect}
                                now={now}
                            />
                        </Column>
                    </div>
                );
            })}
            {root.status !== "running" && steps.length > 0 && (
                <div className="flex items-start">
                    <Arrow
                        label={counts(steps[steps.length - 1].data.produced)}
                        live={false}
                    />
                    <div
                        className={cn(
                            "mt-1 rounded-lg border px-3 py-2 text-[11px]",
                            root.status === "ok"
                                ? "border-mint/40 text-mint"
                                : "border-coral/40 text-coral",
                        )}
                    >
                        {root.status === "ok" ? "done" : root.status}
                        <div className="text-foreground/50">
                            {duration(root.ms)}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

function Column({ children }: { children: React.ReactNode }) {
    return (
        <div className="flex w-[17rem] shrink-0 flex-col gap-2">{children}</div>
    );
}

function Arrow({ label, live }: { label: string; live: boolean }) {
    return (
        <div
            className="relative mt-4 flex w-24 shrink-0 flex-col items-center"
            aria-hidden
        >
            <div className="mb-1 min-h-[2.2em] px-1 text-center text-[9px] leading-tight text-muted-foreground">
                {label}
            </div>
            <div
                className={cn(
                    "relative h-px w-full bg-ink/25",
                    live && "overflow-hidden",
                )}
            >
                {live && (
                    <span className="absolute inset-y-0 left-0 w-6 animate-[flow_1.2s_linear_infinite] bg-aqua" />
                )}
                <span className="absolute -top-[3px] -right-px size-0 border-y-[3.5px] border-l-[6px] border-y-transparent border-l-ink/40" />
            </div>
        </div>
    );
}

function Card({
    span,
    selected,
    onSelect,
    now,
    big = false,
}: {
    span: Span;
    selected: boolean;
    onSelect: (id: string) => void;
    now: number;
    big?: boolean;
}) {
    const look = kindOf(span);
    const Icon = look.icon;
    const iteration =
        span.kind === "stage" && span.data.iteration
            ? ` #${span.data.iteration + 1}`
            : "";
    const line = gist(span);
    return (
        <button
            type="button"
            onClick={() => onSelect(span.id)}
            className={cn(
                "group w-full cursor-pointer rounded-lg border text-left transition-colors",
                big
                    ? "bg-ink/[0.04] px-3 py-2.5"
                    : "bg-transparent px-2 py-1.5",
                selected
                    ? "border-ink/60 bg-ink/[0.08]"
                    : cn(look.ring, "hover:bg-ink/[0.06]"),
                span.status === "error" && !selected && "border-coral/50",
            )}
        >
            <div className="flex items-center gap-1.5">
                <Icon
                    size={big ? 13 : 11}
                    className={cn("shrink-0", look.text)}
                />
                <span
                    className={cn(
                        "min-w-0 flex-1 truncate",
                        big ? "text-[12px] font-semibold" : "text-[11px]",
                    )}
                    title={span.name}
                >
                    {span.name}
                    {iteration}
                </span>
                <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">
                    {duration(elapsed(span, now))}
                </span>
                <StatusDot status={span.status} />
            </div>
            {(line || span.error) && (
                <div
                    className={cn(
                        "mt-0.5 truncate text-[10px]",
                        span.error ? "text-coral" : "text-muted-foreground",
                    )}
                    title={span.error ?? line}
                >
                    {span.error ?? line}
                </div>
            )}
        </button>
    );
}

function RunFacts({ span }: { span: Span }) {
    const d = span.data;
    const rows: [string, string][] = [
        ["job", String(d.job ?? "")],
        ["model", String(d.model ?? "server default / none")],
        ["scrapers", Array.isArray(d.scrapers) ? d.scrapers.join(", ") : ""],
        ["mode", String(d.mode ?? "")],
        ["prompt", String(d.prompt ?? "")],
    ];
    return (
        <dl className="m-0 grid grid-cols-[4.5rem_1fr] gap-x-2 gap-y-0.5 px-1 text-[10px]">
            {rows
                .filter(([, v]) => v && v !== "undefined" && v !== "null")
                .map(([k, v]) => (
                    <div key={k} className="contents">
                        <dt className="text-muted-foreground">{k}</dt>
                        <dd className="m-0 break-words">{v}</dd>
                    </div>
                ))}
        </dl>
    );
}

const SHOWN = 8;

function Children({
    tree,
    parent,
    selected,
    onSelect,
    now,
    depth = 0,
}: {
    tree: Tree;
    parent: Span;
    selected: string | null;
    onSelect: (id: string) => void;
    now: number;
    depth?: number;
}) {
    const kids = tree.children(parent.id);
    const [all, setAll] = useState(false);
    // Requests of a scraper fold away: there can be dozens
    const [open, setOpen] = useState<Record<string, boolean>>({});
    if (kids.length === 0) return null;
    const shown = all ? kids : kids.slice(0, SHOWN);
    const failed = kids.filter((k) => k.status === "error").length;

    return (
        <div
            className={cn(
                "flex flex-col gap-1",
                depth === 0 ? "pl-2" : "border-l border-ink/10 pl-2",
            )}
        >
            {shown.map((kid) => {
                const grand = tree.children(kid.id);
                const folds = grand.length > 0 && depth < 3;
                const isOpen =
                    open[kid.id] ??
                    (kid.kind !== "scraper" ||
                        grand.length <= 2 ||
                        grand.some((g) => g.status === "error"));
                return (
                    <div key={kid.id} className="flex flex-col gap-1">
                        <div className="flex items-start gap-0.5">
                            {folds ? (
                                <button
                                    type="button"
                                    onClick={() =>
                                        setOpen({ ...open, [kid.id]: !isOpen })
                                    }
                                    aria-label={isOpen ? "Fold" : "Unfold"}
                                    className="mt-1.5 shrink-0 cursor-pointer rounded text-foreground/40 hover:text-foreground"
                                >
                                    <ChevronRight
                                        size={11}
                                        className={cn(
                                            "transition-transform",
                                            isOpen && "rotate-90",
                                        )}
                                    />
                                </button>
                            ) : (
                                <span className="w-[11px] shrink-0" />
                            )}
                            <Card
                                span={kid}
                                selected={selected === kid.id}
                                onSelect={onSelect}
                                now={now}
                            />
                        </div>
                        {folds && isOpen && (
                            <div className="pl-3">
                                <Children
                                    tree={tree}
                                    parent={kid}
                                    selected={selected}
                                    onSelect={onSelect}
                                    now={now}
                                    depth={depth + 1}
                                />
                            </div>
                        )}
                        {folds && !isOpen && (
                            <div className="pl-5 text-[10px] text-muted-foreground">
                                {grand.length} step(s) inside
                            </div>
                        )}
                    </div>
                );
            })}
            {kids.length > SHOWN && (
                <button
                    type="button"
                    onClick={() => setAll(!all)}
                    className="cursor-pointer self-start pl-4 text-[10px] text-aqua hover:underline"
                >
                    {all
                        ? "show fewer"
                        : `+${kids.length - SHOWN} more${failed ? ` (${failed} failed)` : ""}`}
                </button>
            )}
        </div>
    );
}
