import { useEffect, useState } from "react";
import { Bot, MessageSquare, Search } from "lucide-react";
import { cn } from "cn";
import { ago, listRuns, type RunStatus } from "./trace";
import { StatusDot } from "./look";

const STATUS: Record<string, string> = { queued: "running", running: "running", completed: "ok", failed: "error" };
const ICON = { investigation: Search, review: Bot, chat: MessageSquare } as const;

/** Every run the API knows, a search with what it started beneath it:
 *  its follow-up searches, and the reviews and chats about its graph. */
export default function RunList({ selected, onSelect }: { selected: string | null; onSelect: (id: string) => void }) {
    const [runs, setRuns] = useState<RunStatus[] | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let live = true;
        const load = () =>
            listRuns()
                .then((r) => {
                    if (!live) return;
                    setRuns(r);
                    setError(null);
                })
                .catch((e) => live && setError(e instanceof TypeError ? "API is not reachable" : (e as Error).message));
        load();
        const t = window.setInterval(() => document.visibilityState === "visible" && load(), 4000);
        return () => {
            live = false;
            window.clearInterval(t);
        };
    }, []);

    if (error) return <div className="p-4 text-[11px] text-coral">{error}</div>;
    if (!runs) return <div className="p-4 text-[11px] text-muted-foreground">Loading runs…</div>;
    if (runs.length === 0) return <div className="p-4 text-[11px] text-muted-foreground">No runs yet: start a search on the dashboard.</div>;

    const known = new Set(runs.map((r) => r.id));
    const above = (r: RunStatus) => {
        const up = r.parent_id ?? r.target_id ?? null;
        return up && known.has(up) ? up : null;
    };
    const below = new Map<string, RunStatus[]>();
    for (const r of runs) {
        const up = above(r);
        if (up) below.set(up, [...(below.get(up) ?? []), r]);
    }
    const tops = runs.filter((r) => !above(r));

    const row = (r: RunStatus, depth: number): React.ReactNode => {
        const Icon = ICON[(r.kind ?? "investigation") as keyof typeof ICON] ?? Search;
        return (
            <li key={r.id}>
                <button
                    type="button"
                    onClick={() => onSelect(r.id)}
                    className={cn(
                        "flex w-full cursor-pointer items-start gap-2 rounded-md py-1.5 pr-2 text-left hover:bg-ink/[0.06]",
                        selected === r.id && "bg-ink/10",
                    )}
                    style={{ paddingLeft: 8 + depth * 14 }}
                >
                    <Icon size={11} className={cn("mt-0.5 shrink-0", r.kind === "investigation" || !r.kind ? "text-gold" : "text-coral")} />
                    <span className="min-w-0 flex-1">
                        <span className="block truncate text-[11px]" title={r.query}>
                            {r.query}
                        </span>
                        <span className="block truncate text-[10px] text-muted-foreground">
                            {[r.kind && r.kind !== "investigation" ? r.kind : r.origin === "auto" ? "follow-up" : null, ago(r.created_at)]
                                .filter(Boolean)
                                .join(" · ")}
                        </span>
                    </span>
                    <StatusDot status={STATUS[r.status] ?? r.status} className="mt-1" />
                </button>
                {(below.get(r.id) ?? []).length > 0 && (
                    <ul className="m-0 list-none p-0">{below.get(r.id)!.map((c) => row(c, depth + 1))}</ul>
                )}
            </li>
        );
    };

    return <ul className="m-0 list-none p-2">{tops.map((r) => row(r, 0))}</ul>;
}
