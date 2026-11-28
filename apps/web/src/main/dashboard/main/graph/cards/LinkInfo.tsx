import { CopyLink } from "../../../utils/CopyLink";
import { AgentActions } from "../../agents/AgentActions";
import { EntityLink, SourceLink, useRunOf } from "./links";

type Props = {
    runKey?: string | null;
    sourceId?: string;
    targetId?: string;
    label: string;
    color?: string;
    sourceLabel: string;
    targetLabel: string;
    confidence?: number;
    status?: string;
    text?: string;
    /** The passage of the source the claim was read from, word for word. */
    quote?: string;
    sources?: { id?: string; title: string; url: string }[];
};

export default function LinkInfo({
    runKey = null,
    sourceId,
    targetId,
    label,
    sourceLabel,
    targetLabel,
    confidence,
    status,
    text,
    quote,
    sources = [],
}: Props) {
    const run = useRunOf(runKey);
    const from = sourceId ? run?.entities[sourceId] : undefined;
    const to = targetId ? run?.entities[targetId] : undefined;

    return (
        <div className="w-[22rem] max-h-[80vh] overflow-y-auto p-5 text-left font-mono text-[12px] text-foreground [scrollbar-color:var(--border)_transparent] [scrollbar-width:thin]">
            <div className="mb-4 border-b border-ink/15 pb-4">
                <div className="break-words">
                    {from ? <EntityLink runKey={runKey} entity={from} max={80} /> : sourceLabel}
                </div>
                <div className="my-1.5 text-[11px] uppercase tracking-[1px] text-gold">{label} →</div>
                <div className="break-words">
                    {to ? <EntityLink runKey={runKey} entity={to} max={80} /> : targetLabel}
                </div>
            </div>

            {text && <div className="mb-4 break-words leading-relaxed text-foreground/80">{text}</div>}

            {quote && (
                <blockquote className="mx-0 mb-4 border-l-2 border-ink/30 pl-3 text-foreground/70">
                    <div className="mb-1 text-[10px] uppercase tracking-[1px] text-muted-foreground">Read by AI from</div>
                    <span className="break-words italic">“{quote}”</span>
                </blockquote>
            )}

            <div className="mb-4 text-muted-foreground">
                {[status, confidence !== undefined && `confidence ${Math.round(confidence * 100)}%`]
                    .filter(Boolean)
                    .join(" · ")}
            </div>

            <div className="mb-2 text-[10px] uppercase tracking-[1px] text-muted-foreground">Sources</div>
            {sources.length === 0 && <div className="text-muted-foreground">No source recorded.</div>}
            {sources.map((source) => {
                const full = source.id ? run?.sources[source.id] : undefined;
                return (
                    <div key={source.id ?? source.url} className="mb-2">
                        {full ? (
                            <SourceLink source={full} className="max-w-full" />
                        ) : (
                            <>
                                <div className="line-clamp-2 break-words" title={source.title}>
                                    {source.title}
                                </div>
                                <CopyLink url={source.url} />
                            </>
                        )}
                        {full && (
                            <div className="text-[10px] text-muted-foreground">
                                {[full.publisher, full.published_at?.slice(0, 10)].filter(Boolean).join(" · ")}
                            </div>
                        )}
                    </div>
                );
            })}

            {run && from && to && (
                <div className="mt-4 border-t border-ink/15 pt-3">
                    <div className="mb-2 text-[10px] uppercase tracking-[1px] text-muted-foreground">Both ends</div>
                    <AgentActions run={run} entityIds={[from.id, to.id]} showSelect={false} />
                </div>
            )}
        </div>
    );
}
