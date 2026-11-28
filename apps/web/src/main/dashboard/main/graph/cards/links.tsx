import { useState } from "react";
import { ExternalLink, FileText, Gavel, Workflow } from "lucide-react";
import { HoverCard } from "../../../utils/HoverCard";
import { cn, copyText, shorten } from "../../../utils/util";
import { useInvestigation } from "../../../providers/investigation/store";
import { fetchSource } from "../../../providers/investigation/api";
import type { Entity, Source } from "../../../providers/investigation/types";
import { nameOf, openNodeWindow } from "../open";

const ENTITY_TEXT: Record<string, string> = {
    Person: "text-[var(--e-person)]",
    Organization: "text-[var(--e-org)]",
    Document: "text-[var(--e-doc)]",
    GeographicTies: "text-[var(--e-geo)]",
    DigitalTrail: "text-[var(--e-digital)]",
};
export const entityText = (type?: string) => ENTITY_TEXT[type ?? ""] ?? "text-foreground";

const str = (v: unknown) => (typeof v === "string" && v !== "N/A" ? v : "");
export const day = (v: unknown) => str(v).slice(0, 10);
/** "TribunalulBRASOV" -> "Tribunalul BRASOV": the portal's court codes. */
export const courtName = (v: unknown) =>
    str(v).replace(/([a-zăâîșț])([A-ZĂÂÎȘȚ])/g, "$1 $2");

export type CaseParty = { name: string; role: string; raw?: string };
export type Hearing = { date: string; time?: string | null; panel?: string | null; ruling?: string | null };

export const partiesOf = (entity?: Entity | null): CaseParty[] =>
    Array.isArray(entity?.attributes?.party_list)
        ? (entity!.attributes.party_list as CaseParty[])
        : [];
export const hearingsOf = (entity?: Entity | null): Hearing[] =>
    Array.isArray(entity?.attributes?.hearing_list)
        ? (entity!.attributes.hearing_list as Hearing[])
        : [];
export const isCase = (entity?: Entity | null) =>
    entity?.type === "Document" && !!entity.attributes?.case_number;

/** A name in the graph: click to open its window. */
export function EntityLink({
    runKey,
    entity,
    className,
    max = 48,
}: {
    runKey: string | null;
    entity?: Entity | null;
    className?: string;
    max?: number;
}) {
    if (!entity) return <span className="text-muted-foreground">?</span>;
    if (isCase(entity)) return <DosarLink runKey={runKey} entity={entity} className={className} />;
    return (
        <button
            type="button"
            onClick={() => openNodeWindow(runKey, entity)}
            title={`${nameOf(entity)} — open`}
            className={cn(
                "no-drag cursor-pointer text-left underline-offset-2 hover:underline",
                entityText(entity.type),
                className,
            )}
        >
            {shorten(nameOf(entity), max)}
        </button>
    );
}

/** "Dosar 1597/119/2020" with a preview of the case on hover. */
export function DosarLink({
    runKey,
    entity,
    className,
}: {
    runKey: string | null;
    entity: Entity;
    className?: string;
}) {
    const number = str(entity.attributes.case_number) || nameOf(entity);
    return (
        <HoverCard
            width={340}
            trigger={
                <button
                    type="button"
                    onClick={() => openNodeWindow(runKey, entity)}
                    className={cn(
                        "no-drag inline-flex cursor-pointer items-center gap-1 rounded border border-gold/30 bg-gold/10 px-1.5 py-px align-baseline text-gold hover:border-gold/60",
                        className,
                    )}
                >
                    <Gavel size={11} className="shrink-0" />
                    Dosar {number}
                </button>
            }
        >
            <CasePreview entity={entity} />
        </HoverCard>
    );
}

export function CasePreview({ entity }: { entity: Entity }) {
    const a = entity.attributes;
    const parties = partiesOf(entity);
    const latest = hearingsOf(entity).find((h) => h.ruling);
    const rows: [string, string][] = [
        ["Court", [courtName(a.court), str(a.section)].filter(Boolean).join(", ")],
        ["Subject", str(a.subject_matter)],
        ["Stage", str(a.stage)],
        ["Hearings", [day(a.first_hearing), day(a.last_hearing)].filter(Boolean).join(" → ")],
    ];
    return (
        <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1.5 text-gold">
                <Gavel size={12} />
                <span className="font-semibold">Dosar {str(a.case_number)}</span>
            </div>
            <dl className="grid grid-cols-[4.5rem_1fr] gap-x-2 gap-y-0.5">
                {rows
                    .filter(([, v]) => v)
                    .map(([k, v]) => (
                        <div key={k} className="contents">
                            <dt className="text-muted-foreground">{k}</dt>
                            <dd className="m-0 break-words">{v}</dd>
                        </div>
                    ))}
            </dl>
            {parties.length > 0 && (
                <div>
                    <div className="text-muted-foreground">
                        Parties ({Number(a.parties) || parties.length})
                    </div>
                    {parties.slice(0, 5).map((p, i) => (
                        <div key={i} className="truncate">
                            {p.name} <span className="text-muted-foreground">· {p.role}</span>
                        </div>
                    ))}
                    {parties.length > 5 && (
                        <div className="text-muted-foreground">+{parties.length - 5} more</div>
                    )}
                </div>
            )}
            {latest?.ruling && (
                <div className="border-t border-ink/10 pt-2">
                    <div className="text-muted-foreground">Latest ruling · {day(latest.date)}</div>
                    <div className="line-clamp-4">{latest.ruling}</div>
                </div>
            )}
            <div className="text-[10px] text-foreground/45">Click to open the case.</div>
        </div>
    );
}

/** A source by title, with publisher, date and its text on hover. */
export function SourceLink({
    source,
    className,
    label,
}: {
    source?: Source | null;
    className?: string;
    label?: string;
}) {
    if (!source) return null;
    return (
        <HoverCard
            width={360}
            trigger={
                <a
                    href={source.url}
                    target="_blank"
                    rel="noreferrer"
                    className={cn(
                        "no-drag inline-flex min-w-0 items-baseline gap-1 text-aqua underline-offset-2 hover:underline",
                        className,
                    )}
                >
                    <span className="truncate">{label ?? source.title}</span>
                    <ExternalLink size={10} className="shrink-0 self-center" />
                </a>
            }
        >
            <SourcePreview source={source} />
        </HoverCard>
    );
}

/** /status at the step that fetched a source: the request and the reply. */
export const statusUrl = (runId: string, sourceId: string) =>
    `/status?run=${encodeURIComponent(runId)}&source=${encodeURIComponent(sourceId)}`;

export function SourcePreview({ source }: { source: Source }) {
    const runId = useInvestigation((s) => (s.activeKey ? (s.runs[s.activeKey]?.runId ?? null) : null));
    const [full, setFull] = useState<string | null>(null);
    const [state, setState] = useState<"idle" | "loading" | "missing">("idle");
    const structured = /^[[{]/.test(source.content ?? "");
    const more = (source.content_length ?? 0) > (source.content?.length ?? 0);

    const load = async () => {
        setState("loading");
        const found = await fetchSource(source.id).catch(() => null);
        if (found?.content) {
            setFull(found.content);
            setState("idle");
        } else setState("missing");
    };

    return (
        <div className="flex flex-col gap-1.5">
            <div className="flex items-start gap-1.5">
                <FileText size={12} className="mt-0.5 shrink-0 text-aqua" />
                <span className="font-semibold leading-snug">{source.title}</span>
            </div>
            <div className="text-muted-foreground">
                {[source.publisher, day(source.published_at)].filter(Boolean).join(" · ")}
                {source.content_length ? ` · ${source.content_length.toLocaleString()} chars` : ""}
            </div>
            {!structured && (full ?? source.content) && (
                <div
                    className={cn(
                        "whitespace-pre-line break-words text-foreground/80",
                        full ? "max-h-72 overflow-y-auto pr-1" : "line-clamp-6",
                    )}
                >
                    {full ?? source.content}
                </div>
            )}
            <div className="flex items-center gap-3 pt-0.5">
                <a href={source.url} target="_blank" rel="noreferrer" className="text-aqua hover:underline">
                    Open source ↗
                </a>
                {runId && (
                    <a
                        href={statusUrl(runId, source.id)}
                        target="_blank"
                        rel="noreferrer"
                        title="The request that fetched it and the reply, on the status page"
                        className="inline-flex items-center gap-1 text-foreground/60 hover:text-foreground"
                    >
                        <Workflow size={10} /> How it was fetched
                    </a>
                )}
                {more && !full && (
                    <button
                        type="button"
                        onClick={load}
                        disabled={state === "loading"}
                        className="cursor-pointer text-foreground/60 hover:text-foreground disabled:cursor-wait"
                    >
                        {state === "loading"
                            ? "Loading…"
                            : state === "missing"
                              ? "Full text not kept"
                              : "Read the full text"}
                    </button>
                )}
            </div>
        </div>
    );
}

/** [n] in an agent's text or a citation chip: the source on hover. */
export function Citation({ n, source }: { n: number | string; source?: Source | null }) {
    if (!source) return <span className="text-muted-foreground">[{n}]</span>;
    return (
        <HoverCard
            width={360}
            trigger={
                <a
                    href={source.url}
                    target="_blank"
                    rel="noreferrer"
                    className="no-drag mx-px inline-block rounded bg-aqua/15 px-1 align-baseline text-[0.85em] text-aqua hover:bg-aqua/25"
                >
                    {n}
                </a>
            }
        >
            <SourcePreview source={source} />
        </HoverCard>
    );
}

/** Copy the case number, then open the portal's search page: it has no
 *  stable link to a single case, and refuses scripted requests. */
export function PortalButton({ number, url }: { number: string; url: string }) {
    const [copied, setCopied] = useState(false);
    return (
        <button
            type="button"
            onClick={async () => {
                setCopied(await copyText(number));
                window.open(url, "_blank", "noreferrer");
                setTimeout(() => setCopied(false), 2500);
            }}
            title="Copies the case number, then opens portal.just.ro: paste it into the search there"
            className="no-drag inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-ink/15 px-2 py-1 text-[11px] hover:border-ink/35 hover:bg-ink/5"
        >
            <ExternalLink size={11} />
            {copied ? "Number copied · paste it in the search" : "Find on portal.just.ro"}
        </button>
    );
}

/** The run a window belongs to, live. */
export const useRunOf = (runKey: string | null) =>
    useInvestigation((s) => (runKey ? (s.runs[runKey] ?? null) : null));
