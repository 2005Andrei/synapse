import { useMemo, useState } from "react";
import { Gavel, Sparkles, Workflow } from "lucide-react";
import { cn } from "../../../utils/util";
import type { RunState } from "../../../providers/investigation/store";
import type { Entity, Insight } from "../../../providers/investigation/types";
import {
    DosarLink,
    EntityLink,
    PortalButton,
    SourceLink,
    courtName,
    statusUrl,
    day,
    hearingsOf,
    isCase,
    partiesOf,
} from "./links";

/** Same words in any order, without diacritics or punctuation: how a party
 *  string of the court record is matched to a node of the graph. */
export const nameKey = (name: string) =>
    name
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9 ]+/g, " ")
        .split(/\s+/)
        .filter((w) => w.length > 1 && !["sc", "srl", "sa", "prin"].includes(w))
        .sort()
        .join(" ");

type Mentions = { cases: Entity[]; sources: string[] };

/** Where else an entity shows up in the graph: its other cases and the
 *  sources that name it. */
export function mentionsOf(run: RunState, entityId: string, except?: string): Mentions {
    const cases = new Map<string, Entity>();
    const sources = new Set<string>();
    for (const claim of Object.values(run.claims)) {
        const ids = [...claim.subject_ids, ...claim.reference_ids];
        if (!ids.includes(entityId)) continue;
        for (const s of claim.source_ids) sources.add(s);
        for (const id of ids) {
            const other = run.entities[id];
            if (id !== except && isCase(other)) cases.set(id, other);
        }
    }
    return { cases: [...cases.values()], sources: [...sources] };
}

export default function CaseDetails({
    run,
    entity,
    insights,
}: {
    run: RunState | null;
    entity: Entity;
    insights: Insight[];
}) {
    const a = entity.attributes;
    const parties = partiesOf(entity);
    const hearings = hearingsOf(entity);
    const [allHearings, setAllHearings] = useState(false);
    const reading = insights.find((i) => i.kind === "case");

    // Party string of the record -> the node it is in the graph, if any.
    const nodes = useMemo(() => {
        const byKey = new Map<string, Entity>();
        if (!run) return byKey;
        for (const claim of Object.values(run.claims)) {
            const ids = [...claim.subject_ids, ...claim.reference_ids];
            if (!ids.includes(entity.id)) continue;
            for (const id of ids) {
                const other = run.entities[id];
                if (!other || id === entity.id) continue;
                for (const alias of other.aliases ?? []) byKey.set(nameKey(alias), other);
            }
        }
        return byKey;
    }, [run, entity.id]);

    const involvement = (party: { name: string }, node?: Entity) =>
        reading?.sections
            .flatMap((s) => s.items)
            .find(
                (item) =>
                    (node && item.entity_id === node.id) ||
                    (item.label && nameKey(item.label) === nameKey(party.name)),
            );

    const facts: [string, string][] = [
        ["Court", courtName(a.court)],
        ["Section", typeof a.section === "string" && a.section !== "N/A" ? a.section : ""],
        ["Subject", String(a.subject_matter ?? "")],
        ["Stage", String(a.stage ?? "")],
        ["First hearing", day(a.first_hearing)],
        ["Last hearing", day(a.last_hearing)],
        ["Hearings", a.hearings ? String(a.hearings) : ""],
    ];
    const caseSource = run
        ? Object.values(run.sources).find((s) => s.title === `Dosar ${a.case_number}`)
        : undefined;

    return (
        <div className="flex flex-col gap-4">
            <div className="rounded-lg border border-gold/25 bg-gold/[0.06] p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-semibold text-gold">
                        <Gavel size={13} /> Dosar {String(a.case_number)}
                    </span>
                    <PortalButton
                        number={String(a.case_number)}
                        url={typeof a.portal_url === "string" ? a.portal_url : "https://portal.just.ro/SitePages/cautare.aspx"}
                    />
                </div>
                <dl className="m-0 grid grid-cols-[6.5rem_1fr] gap-x-2 gap-y-1">
                    {facts
                        .filter(([, v]) => v && v !== "undefined")
                        .map(([k, v]) => (
                            <div key={k} className="contents">
                                <dt className="text-muted-foreground">{k}</dt>
                                <dd className="m-0 break-words">{v}</dd>
                            </div>
                        ))}
                </dl>
                {caseSource && (
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                        <SourceLink source={caseSource} label="Court record (Portal Just)" />
                        {run?.runId && (
                            <a
                                href={statusUrl(run.runId, caseSource.id)}
                                target="_blank"
                                rel="noreferrer"
                                title="The SOAP request sent to portalquery.just.ro and the XML it answered, on the status page"
                                className="inline-flex items-center gap-1 text-foreground/60 hover:text-foreground"
                            >
                                <Workflow size={11} /> Show the API reply
                            </a>
                        )}
                    </div>
                )}
            </div>

            {reading && (
                <div className="rounded-lg border border-ink/10 bg-ink/[0.03] p-3">
                    <div className="mb-1 flex items-center gap-1.5 text-[10px] uppercase tracking-[1px] text-gold">
                        <Sparkles size={10} /> AI reading of the case
                    </div>
                    <p className="m-0 leading-relaxed">{reading.summary}</p>
                </div>
            )}

            <section>
                <h4 className="m-0 mb-2 text-[10px] font-normal uppercase tracking-[1px] text-muted-foreground">
                    Parties · {Number(a.parties) || parties.length}
                    {Number(a.parties) > parties.length && ` (first ${parties.length} listed)`}
                </h4>
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                    {parties.map((party, i) => {
                        const node = nodes.get(nameKey(party.name));
                        const seen = node && run ? mentionsOf(run, node.id, entity.id) : null;
                        const ai = involvement(party, node);
                        return (
                            <li key={i} className="rounded-md border border-ink/10 px-2.5 py-2">
                                <div className="flex items-baseline justify-between gap-2">
                                    {node ? (
                                        <EntityLink runKey={run?.key ?? null} entity={node} className="font-semibold" />
                                    ) : (
                                        <span className="font-semibold">{party.name}</span>
                                    )}
                                    <span className="shrink-0 rounded-full border border-ink/15 px-1.5 text-[10px] text-foreground/70">
                                        {party.role}
                                    </span>
                                </div>
                                {party.raw && party.raw !== party.name && (
                                    <div className="mt-0.5 text-[10px] text-foreground/45" title="As the clerk recorded it">
                                        {party.raw}
                                    </div>
                                )}
                                {ai && (
                                    <div className="mt-1 flex gap-1.5 text-foreground/80">
                                        <Sparkles size={10} className="mt-[3px] shrink-0 text-gold" />
                                        <span>{ai.text}</span>
                                    </div>
                                )}
                                {seen && (seen.cases.length > 0 || seen.sources.length > 0) && (
                                    <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                                        <span>Also in:</span>
                                        {seen.cases.slice(0, 3).map((c) => (
                                            <DosarLink key={c.id} runKey={run?.key ?? null} entity={c} className="text-[10px]" />
                                        ))}
                                        {seen.cases.length > 3 && <span>+{seen.cases.length - 3} cases</span>}
                                        {seen.sources.length > 0 && (
                                            <span>
                                                {seen.cases.length > 0 && "· "}
                                                {seen.sources.length} source{seen.sources.length === 1 ? "" : "s"}
                                            </span>
                                        )}
                                    </div>
                                )}
                            </li>
                        );
                    })}
                </ul>
            </section>

            {hearings.length > 0 && (
                <section>
                    <h4 className="m-0 mb-2 text-[10px] font-normal uppercase tracking-[1px] text-muted-foreground">
                        Hearings · latest first
                    </h4>
                    <ol className="m-0 flex list-none flex-col p-0">
                        {(allHearings ? hearings : hearings.slice(0, 4)).map((h, i) => (
                            <li key={i} className="relative border-l border-ink/15 pb-3 pl-4 last:pb-0">
                                <span
                                    className={cn(
                                        "absolute top-1 -left-[4.5px] size-2 rounded-full",
                                        i === 0 ? "bg-gold" : "bg-ink/30",
                                    )}
                                />
                                <div className="text-muted-foreground">
                                    {day(h.date)}
                                    {h.time && ` ${h.time}`}
                                    {h.panel && ` · ${h.panel}`}
                                </div>
                                <div className={cn("break-words", !h.ruling && "text-foreground/45")}>
                                    {h.ruling ?? "No ruling recorded."}
                                </div>
                            </li>
                        ))}
                    </ol>
                    {hearings.length > 4 && (
                        <button
                            type="button"
                            onClick={() => setAllHearings(!allHearings)}
                            className="no-drag mt-1 cursor-pointer text-[11px] text-aqua hover:underline"
                        >
                            {allHearings ? "Show fewer" : `Show all ${hearings.length} listed hearings`}
                        </button>
                    )}
                </section>
            )}
        </div>
    );
}
