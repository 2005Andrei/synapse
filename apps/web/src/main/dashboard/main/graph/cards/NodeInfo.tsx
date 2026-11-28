import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Crosshair, Search } from "lucide-react";
import { CopyLink } from "../../../utils/CopyLink";
import { cn, isUrl } from "../../../utils/util";
import { isLive, useInvestigation, type RunState } from "../../../providers/investigation/store";
import type { Claim, Entity, Source } from "../../../providers/investigation/types";
import { NAME_LINKS } from "../../../providers/investigation/identities";
import { insightsFor, isBusy, useAgents } from "../../../providers/agents/store";
import { AgentActions } from "../../agents/AgentActions";
import { InsightCard, JobLine } from "../../agents/InsightCard";
import { TypeBadge } from "../../investigation/ui";
import { SEARCHABLE } from "../NodeMenu";
import Financials, { parseFinancials } from "./Financials";
import CaseDetails from "./CaseDetails";
import { Citation, EntityLink, SourceLink, courtName, day, entityText, isCase } from "./links";

type Props = {
    runKey?: string | null;
    entityId?: string;
    // What the window was opened with; used for sample data, which is in no run.
    label: string;
    type?: string;
    color?: string;
    description?: string;
    attributes?: Record<string, unknown>;
};

const HIDDEN = new Set([
    "source_id", "financials", "party_list", "hearing_list", "portal_url", "extracted_by",
    "match", "match_note", "match_of", "url",
]);  // prettier-ignore
// Shown by the charts (latest year), so not repeated as rows below them.
const CHARTED = new Set(["revenue", "employees", "financial_year", "currency"]);
// Facts worth reading first, in this order, when an entity has them.
const KEY_FACTS = [
    "cui", "registration_number", "legal_form", "status", "incorporation_date", "address", "industry",
    "date_of_birth", "place_of_birth", "nationality", "public_roles", "occupations", "role",
    "publisher", "published_at", "document_type",
];  // prettier-ignore

const humanize = (key: string) => key.replace(/_/g, " ");
const display = (value: unknown): string => {
    if (Array.isArray(value)) return value.map(display).join(", ");
    if (typeof value === "boolean") return value ? "yes" : "no";
    if (value !== null && typeof value === "object") return JSON.stringify(value);
    return String(value);
};

type Tab = "overview" | "links" | "cases" | "sources" | "ai";

export default function NodeInfo(props: Props) {
    const { runKey = null, entityId } = props;
    const run = useInvestigation((s) => (runKey ? (s.runs[runKey] ?? null) : null));
    // A node merged into another one while its window was open lives on as that one.
    const liveId = entityId && run ? follow(run, entityId) : entityId;
    const entity: Entity = (liveId && run?.entities[liveId]) || {
        id: entityId ?? props.label,
        type: props.type ?? "Unknown",
        description: props.description ?? "",
        aliases: [props.label],
        attributes: props.attributes ?? {},
    };

    const loadInsights = useAgents((s) => s.loadInsights);
    const allInsights = useAgents((s) => (run?.runId ? s.insights[run.runId] : undefined));
    const jobs = useAgents((s) => s.jobs);
    useEffect(() => {
        if (run?.runId) loadInsights(run.runId);
    }, [run?.runId, loadInsights]);

    const insights = useMemo(() => insightsFor(allInsights, entity.id), [allInsights, entity.id]);
    const myJobs = Object.values(jobs)
        .filter((j) => j.kind === "review" && j.runKey === runKey && j.entityIds.includes(entity.id))
        .sort((a, b) => b.startedAt - a.startedAt)
        .slice(0, 3);
    const working = myJobs.some(isBusy);

    const claims = useMemo(
        () =>
            run
                ? Object.values(run.claims).filter(
                      (c) => c.subject_ids.includes(entity.id) || c.reference_ids.includes(entity.id),
                  )
                : [],
        [run, entity.id],
    );
    const cases = useMemo(
        () =>
            run && !isCase(entity)
                ? claims.flatMap((c) =>
                      [...c.subject_ids, ...c.reference_ids]
                          .filter((id) => id !== entity.id && isCase(run.entities[id]))
                          .map((id) => ({ claim: c, case: run.entities[id] })),
                  )
                : [],
        [run, claims, entity],
    );
    const sourceIds = useMemo(() => [...new Set(claims.flatMap((c) => c.source_ids))], [claims]);

    const [tab, setTab] = useState<Tab>("overview");
    const tabs: { id: Tab; label: string; count?: number }[] = [
        { id: "overview", label: "Overview" },
        { id: "links", label: "Links", count: claims.length },
        ...(cases.length ? [{ id: "cases" as Tab, label: "Cases", count: new Set(cases.map((c) => c.case.id)).size }] : []),
        { id: "sources", label: "Sources", count: sourceIds.length },
        { id: "ai", label: "AI", count: insights.length },
    ];

    const names = entity.aliases ?? [];
    const isSeed = run?.seedId === entity.id;
    const similar = entity.attributes.match === "similar";

    return (
        <div className="@container flex h-full min-w-[22rem] flex-col text-left font-mono text-[12px] text-foreground">
            <header className="shrink-0 border-b border-ink/10 px-5 pt-4 pb-3">
                <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <h3 className={cn("m-0 break-words text-[15px] leading-snug", entityText(entity.type))}>
                            {names[0] ?? props.label}
                        </h3>
                        {names.length > 1 && (
                            <div className="mt-0.5 truncate text-[11px] text-muted-foreground" title={names.slice(1).join(" · ")}>
                                also {names.slice(1, 4).join(" · ")}
                                {names.length > 4 && ` +${names.length - 4}`}
                            </div>
                        )}
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                        <TypeBadge type={isCase(entity) ? "Court case" : entity.type} />
                        {isSeed && <span className="text-[10px] uppercase tracking-[1px] text-gold">subject</span>}
                    </div>
                </div>
                {similar && (
                    <div className="mt-2 rounded-md border border-gold/25 bg-gold/5 px-2 py-1 text-[11px] text-gold">
                        Similar name, kept apart from the subject
                        {typeof entity.attributes.match_note === "string" && ` (${entity.attributes.match_note})`}
                    </div>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <AgentActions run={run} entityIds={[entity.id]} />
                    <SearchFurther run={run} entity={entity} />
                </div>
                {myJobs.length > 0 && (
                    <div className="mt-2 flex flex-col gap-1">
                        {myJobs.filter((j) => isBusy(j) || j.phase === "failed").map((j) => (
                            <JobLine key={j.key} job={j} />
                        ))}
                    </div>
                )}
            </header>

            <nav className="no-drag flex shrink-0 gap-4 border-b border-ink/10 px-5 text-[11px] tracking-[1px]" role="tablist">
                {tabs.map((t) => (
                    <button
                        key={t.id}
                        type="button"
                        role="tab"
                        aria-selected={tab === t.id}
                        onClick={() => setTab(t.id)}
                        className={cn(
                            "-mb-px cursor-pointer border-b py-2 uppercase",
                            tab === t.id ? "border-ink text-ink" : "border-transparent text-muted-foreground hover:text-foreground",
                        )}
                    >
                        {t.label}
                        {t.count ? <span className="ml-1 text-foreground/45">{t.count}</span> : null}
                        {t.id === "ai" && working && <span className="ml-1 inline-block size-1.5 animate-pulse rounded-full bg-aqua align-middle" />}
                    </button>
                ))}
            </nav>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 [scrollbar-color:var(--border)_transparent] [scrollbar-width:thin]">
                {tab === "overview" && (
                    <Overview run={run} entity={entity} insights={insights} onTab={setTab} links={claims.length} />
                )}
                {tab === "links" && <Links run={run} entity={entity} claims={claims} />}
                {tab === "cases" && <Cases run={run} rows={cases} />}
                {tab === "sources" && <Sources run={run} ids={sourceIds} claims={claims} />}
                {tab === "ai" && (
                    <div className="flex flex-col gap-2">
                        {insights.length === 0 && !working && (
                            <Empty>
                                No agent has looked at this yet. <b>Review</b> reads it with its links and sources;
                                <b> Review tree</b> does the same for everything around it.
                            </Empty>
                        )}
                        {myJobs.filter(isBusy).map((j) => <JobLine key={j.key} job={j} />)}
                        {insights.map((insight, i) => (
                            <InsightCard key={insight.id} insight={insight} run={run} defaultOpen={i < 2} />
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

function follow(run: RunState, id: string): string {
    for (let hops = 0; !run.entities[id] && run.redirects[id] && hops < 8; hops++) id = run.redirects[id];
    return id;
}

function Empty({ children }: { children: ReactNode }) {
    return <div className="py-4 text-center leading-relaxed text-muted-foreground">{children}</div>;
}

function Heading({ children }: { children: ReactNode }) {
    return <h4 className="m-0 mb-2 text-[10px] font-normal uppercase tracking-[1px] text-muted-foreground">{children}</h4>;
}

function SearchFurther({ run, entity }: { run: RunState | null; entity: Entity }) {
    const child = useInvestigation((s) =>
        run ? Object.values(s.runs).find((r) => r.parentKey === run.key && r.entityId === entity.id && r.phase !== "failed") : undefined,
    );
    if (!run?.runId || !SEARCHABLE.has(entity.type) || run.seedId === entity.id) return null;
    return (
        <button
            type="button"
            disabled={!!child}
            onClick={() => useInvestigation.getState().expand(run.key, entity)}
            title="Look this up in every source; results join this graph"
            className="no-drag inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-gold/30 px-2 py-1 text-[11px] text-gold hover:bg-gold/10 disabled:cursor-default disabled:opacity-60"
        >
            <Search size={12} />
            {child ? (isLive(child.phase) ? "Searching…" : "Searched further") : "Search further"}
        </button>
    );
}

function Overview({
    run,
    entity,
    insights,
    onTab,
    links,
}: {
    run: RunState | null;
    entity: Entity;
    insights: ReturnType<typeof insightsFor>;
    onTab: (t: Tab) => void;
    links: number;
}) {
    const attributes = entity.attributes;
    const financials = parseFinancials(attributes.financials);
    const url = isUrl(attributes.url) ? attributes.url : null;
    const latest = insights.find((i) => i.kind !== "case");

    const rows = Object.entries(attributes).filter(
        ([key, value]) =>
            !HIDDEN.has(key) &&
            !(financials.length > 0 && CHARTED.has(key)) &&
            value !== null &&
            value !== "" &&
            value !== "N/A" &&
            !(Array.isArray(value) && value.length === 0),
    );
    rows.sort(([a], [b]) => {
        const ia = KEY_FACTS.indexOf(a), ib = KEY_FACTS.indexOf(b);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });

    if (isCase(entity)) return <CaseDetails run={run} entity={entity} insights={insights} />;

    return (
        <div className="flex flex-col gap-4">
            {(entity.description || url) && (
                <div className="leading-relaxed text-foreground/80">
                    {entity.description}
                    {url && (
                        <div className="mt-1.5">
                            <CopyLink url={url} />
                        </div>
                    )}
                </div>
            )}

            {latest && (
                <button
                    type="button"
                    onClick={() => onTab("ai")}
                    className="no-drag cursor-pointer rounded-lg border border-aqua/20 bg-aqua/[0.05] p-3 text-left hover:border-aqua/40"
                >
                    <div className="mb-1 text-[10px] uppercase tracking-[1px] text-aqua">
                        AI summary · {latest.agent}
                    </div>
                    <p className="m-0 line-clamp-5 leading-relaxed">{latest.summary}</p>
                    {insights.length > 1 && (
                        <div className="mt-1 text-[10px] text-muted-foreground">+{insights.length - 1} more finding(s)</div>
                    )}
                </button>
            )}

            {financials.length > 0 && (
                <section>
                    <Heading>Financials</Heading>
                    <Financials
                        years={financials}
                        currency={typeof attributes.currency === "string" ? attributes.currency : undefined}
                    />
                </section>
            )}

            {rows.length > 0 && (
                <section>
                    <Heading>Record</Heading>
                    <dl className="m-0 grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-3 gap-y-1.5">
                        {rows.map(([key, value]) => (
                            <div key={key} className="contents">
                                <dt className="text-muted-foreground">{humanize(key)}</dt>
                                <dd className="m-0 min-w-0 break-words">
                                    {isUrl(value) ? <CopyLink url={value} /> : key === "court" ? courtName(value) : /date|_at$|hearing/.test(key) ? day(value) || display(value) : display(value)}
                                </dd>
                            </div>
                        ))}
                    </dl>
                </section>
            )}

            {run && (
                <section className="text-muted-foreground">
                    {links} link{links === 1 ? "" : "s"} in the graph ·{" "}
                    <button type="button" onClick={() => onTab("links")} className="no-drag cursor-pointer text-aqua hover:underline">
                        see them
                    </button>
                    {run.origins[entity.id]?.length ? ` · found by ${run.origins[entity.id].join(", ")}` : ""}
                </section>
            )}
        </div>
    );
}

const ORDER = ["Director_Of", "Owns", "Shareholder_In", "Controls", "Founded", "Represents",
    "Defendant_In", "Plaintiff_In", "Investigated_In", "Party_To", "Won_Contract", "Bidder_In",
    "Similar_Name", "Same_Name", "Mentions", "Published"];  // prettier-ignore

function Links({ run, entity, claims }: { run: RunState | null; entity: Entity; claims: Claim[] }) {
    const groups = useMemo(() => {
        const by = new Map<string, Claim[]>();
        for (const c of claims) by.set(c.predicate, [...(by.get(c.predicate) ?? []), c]);
        return [...by.entries()].sort(
            ([a], [b]) => (ORDER.indexOf(a) + 1 || 50) - (ORDER.indexOf(b) + 1 || 50),
        );
    }, [claims]);
    const [open, setOpen] = useState<Record<string, boolean>>({});
    if (!run || claims.length === 0) return <Empty>No links recorded.</Empty>;

    return (
        <div className="flex flex-col gap-4">
            {groups.map(([predicate, list]) => {
                const all = open[predicate] || list.length <= 6;
                return (
                    <section key={predicate}>
                        <Heading>
                            {humanize(predicate)} · {list.length}
                            {NAME_LINKS.has(predicate) && " (name looks alike)"}
                        </Heading>
                        <ul className="m-0 flex list-none flex-col gap-2 p-0">
                            {(all ? list : list.slice(0, 6)).map((c) => {
                                const outgoing = c.subject_ids.includes(entity.id);
                                const others = (outgoing ? c.reference_ids : c.subject_ids).filter((id) => id !== entity.id);
                                return (
                                    <li key={c.id} className="border-l-2 border-ink/10 pl-2.5">
                                        <div className="flex flex-wrap items-baseline gap-x-1.5">
                                            <span className="text-foreground/45">{outgoing ? "→" : "←"}</span>
                                            {others.length === 0 && <span className="text-muted-foreground">(fact)</span>}
                                            {others.map((id) => (
                                                <EntityLink key={id} runKey={run.key} entity={run.entities[id]} />
                                            ))}
                                        </div>
                                        <div className="mt-0.5 text-foreground/70">
                                            {c.claim_text}
                                            {c.source_ids.map((id, i) => (
                                                <Citation key={id} n={i + 1} source={run.sources[id]} />
                                            ))}
                                        </div>
                                        {c.quote && <div className="mt-0.5 text-foreground/50 italic">“{c.quote}”</div>}
                                        <div className="text-[10px] text-foreground/40">
                                            {c.claim_status.toLowerCase()}
                                            {c.confidence != null && ` · ${Math.round(c.confidence * 100)}%`}
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                        {!all && (
                            <button
                                type="button"
                                onClick={() => setOpen({ ...open, [predicate]: true })}
                                className="no-drag mt-1 cursor-pointer text-[11px] text-aqua hover:underline"
                            >
                                Show all {list.length}
                            </button>
                        )}
                    </section>
                );
            })}
        </div>
    );
}

function Cases({ run, rows }: { run: RunState | null; rows: { claim: Claim; case: Entity }[] }) {
    const byCase = useMemo(() => {
        const by = new Map<string, { case: Entity; roles: Claim[] }>();
        for (const row of rows) {
            const known = by.get(row.case.id) ?? { case: row.case, roles: [] };
            known.roles.push(row.claim);
            by.set(row.case.id, known);
        }
        return [...by.values()].sort((a, b) =>
            String(b.case.attributes.last_hearing ?? b.case.attributes.first_hearing ?? "").localeCompare(
                String(a.case.attributes.last_hearing ?? a.case.attributes.first_hearing ?? ""),
            ),
        );
    }, [rows]);
    if (!run) return null;
    return (
        <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
            {byCase.map(({ case: c, roles }) => (
                <li key={c.id} className="rounded-md border border-ink/10 p-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                        <EntityLink runKey={run.key} entity={c} />
                        <span className="shrink-0 text-[10px] text-muted-foreground">{String(c.attributes.stage ?? "")}</span>
                    </div>
                    <div className="mt-1 text-foreground/80">{String(c.attributes.subject_matter ?? c.description)}</div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                        {courtName(c.attributes.court)}
                        {c.attributes.last_hearing ? ` · last hearing ${day(c.attributes.last_hearing)}` : ""}
                    </div>
                    <div className="mt-1 flex flex-col gap-0.5">
                        {roles.map((r) => (
                            <div key={r.id} className="text-[11px]">
                                <span className="mr-1 rounded border border-ink/15 px-1 text-[10px] text-foreground/70">
                                    {humanize(r.predicate)}
                                </span>
                                {r.claim_text}
                            </div>
                        ))}
                    </div>
                </li>
            ))}
        </ul>
    );
}

function Sources({ run, ids, claims }: { run: RunState | null; ids: string[]; claims: Claim[] }) {
    const list = useMemo(
        () =>
            run
                ? ids
                      .map((id) => run.sources[id])
                      .filter((s): s is Source => !!s)
                      .sort((a, b) => (b.published_at ?? "").localeCompare(a.published_at ?? ""))
                : [],
        [run, ids],
    );
    if (list.length === 0) return <Empty>No source recorded.</Empty>;
    return (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {list.map((source) => {
                const quotes = claims.filter((c) => c.quote && c.source_ids.includes(source.id)).map((c) => c.quote!);
                return (
                    <li key={source.id} className="border-b border-ink/10 pb-2.5 last:border-0">
                        <SourceLink source={source} className="font-semibold" />
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {[source.publisher, day(source.published_at)].filter(Boolean).join(" · ")}
                        </div>
                        {!/^[[{]/.test(source.content) && (
                            <div className="mt-1 line-clamp-3 text-foreground/70">{source.content}</div>
                        )}
                        {quotes.slice(0, 2).map((q, i) => (
                            <div key={i} className="mt-1 flex gap-1 text-foreground/60 italic">
                                <Crosshair size={10} className="mt-[3px] shrink-0 not-italic" />“{q}”
                            </div>
                        ))}
                    </li>
                );
            })}
        </ul>
    );
}
