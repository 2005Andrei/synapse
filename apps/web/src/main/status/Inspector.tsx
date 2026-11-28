import { useEffect, useMemo, useState } from "react";
import { Copy, ExternalLink, Loader2 } from "lucide-react";
import { cn } from "cn";
import { duration, elapsed, fetchBodies, size, type Span, type Tree } from "./trace";
import { StatusDot, kindOf } from "./look";

/** What one step did: its facts, and the payloads it sent and received. */
export default function Inspector({
    runId,
    span,
    tree,
    onSelect,
    now,
}: {
    runId: string;
    span: Span | null;
    tree: Tree;
    onSelect: (id: string) => void;
    now: number;
}) {
    if (!span)
        return (
            <div className="p-5 text-[11px] leading-relaxed text-muted-foreground">
                Pick a step in the flow or the timeline to see what it was given, what it sent, and what came back.
            </div>
        );
    const look = kindOf(span);
    const Icon = look.icon;
    const path = ancestors(tree, span);

    return (
        <div className="flex min-h-full flex-col text-[11px]">
            <header className="border-b border-ink/10 px-4 py-3">
                {path.length > 0 && (
                    <div className="mb-1 flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                        {path.map((p) => (
                            <span key={p.id} className="flex items-center gap-1">
                                <button type="button" onClick={() => onSelect(p.id)} className="max-w-[9rem] cursor-pointer truncate hover:text-foreground hover:underline">
                                    {p.name}
                                </button>
                                ›
                            </span>
                        ))}
                    </div>
                )}
                <div className="flex items-start gap-2">
                    <Icon size={14} className={cn("mt-0.5 shrink-0", look.text)} />
                    <h2 className="m-0 min-w-0 flex-1 break-words text-[13px] font-semibold leading-snug">{span.name}</h2>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
                    <span className={cn("uppercase tracking-[1px]", look.text)}>{look.label}</span>
                    <span className="flex items-center gap-1.5">
                        <StatusDot status={span.status} /> {span.status}
                    </span>
                    <span className="tabular-nums">{duration(elapsed(span, now))}</span>
                    <span>{new Date(span.started_at).toLocaleTimeString()}</span>
                </div>
                {span.error && (
                    <div className="mt-2 rounded-md border border-coral/30 bg-coral/5 px-2 py-1.5 break-words text-coral">{span.error}</div>
                )}
            </header>

            <Facts span={span} />
            <Bodies runId={runId} span={span} />
        </div>
    );
}

function ancestors(tree: Tree, span: Span): Span[] {
    const byId = new Map(tree.flat.map(({ span }) => [span.id, span]));
    const out: Span[] = [];
    let at = span.parent ? byId.get(span.parent) : undefined;
    while (at && out.length < 8) {
        out.unshift(at);
        at = at.parent ? byId.get(at.parent) : undefined;
    }
    return out;
}

const URL_KEYS = new Set(["url", "final_url"]);

function Facts({ span }: { span: Span }) {
    const { links, source_ids, ...rest } = span.data;
    const entries = Object.entries(rest).filter(([, v]) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0));

    return (
        <section className="border-b border-ink/10 px-4 py-3">
            {entries.length > 0 && (
                <dl className="m-0 grid grid-cols-[minmax(5rem,auto)_1fr] gap-x-3 gap-y-1">
                    {entries.map(([k, v]) => (
                        <div key={k} className="contents">
                            <dt className="text-muted-foreground">{k.replace(/_/g, " ")}</dt>
                            <dd className="m-0 min-w-0 break-words">
                                {URL_KEYS.has(k) && typeof v === "string" ? (
                                    <a href={v} target="_blank" rel="noreferrer" className="text-aqua hover:underline">
                                        {v}
                                    </a>
                                ) : (
                                    <Value value={v} />
                                )}
                            </dd>
                        </div>
                    ))}
                </dl>
            )}
            {Array.isArray(links) && links.length > 0 && (
                <div className="mt-3">
                    <div className="mb-1 text-[10px] uppercase tracking-[1px] text-muted-foreground">
                        Links it returned · {source_ids?.length ?? links.length}
                    </div>
                    <ul className="m-0 flex list-none flex-col gap-1 p-0">
                        {links.map((link: { title: string; url: string }, i: number) => (
                            <li key={i} className="min-w-0">
                                <a href={link.url} target="_blank" rel="noreferrer" className="group flex items-baseline gap-1.5 hover:underline">
                                    <span className="min-w-0 truncate text-aqua" title={link.title}>
                                        {link.title}
                                    </span>
                                    <ExternalLink size={9} className="shrink-0 self-center text-aqua" />
                                </a>
                                <div className="truncate text-[10px] text-foreground/40">{link.url}</div>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </section>
    );
}

function Value({ value }: { value: unknown }) {
    if (typeof value === "boolean") return <>{value ? "yes" : "no"}</>;
    if (typeof value !== "object" || value === null) return <>{String(value)}</>;
    if (Array.isArray(value) && value.every((v) => typeof v !== "object")) return <>{value.join(", ")}</>;
    return (
        <pre className="m-0 max-h-48 overflow-auto rounded bg-ink/[0.04] p-1.5 text-[10px] whitespace-pre-wrap break-words">
            {JSON.stringify(value, null, 2)}
        </pre>
    );
}

// The order payloads read in: what went out, then what came back.
const ORDER = ["request", "prompt", "schema", "response", "output", "reading", "result"];
const LABEL: Record<string, string> = {
    request: "Request sent",
    response: "Reply received",
    prompt: "Prompt sent",
    schema: "Answer format",
    output: "Output",
    reading: "What the model read",
    result: "Records it produced",
};

function Bodies({ runId, span }: { runId: string; span: Span }) {
    const names = Object.keys(span.bodies).sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99));
    const [tab, setTab] = useState<string | null>(null);
    const [bodies, setBodies] = useState<Record<string, string> | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [pretty, setPretty] = useState(true);
    const key = `${span.id}:${names.join(",")}`;

    useEffect(() => {
        setBodies(null);
        setError(null);
        setTab((current) => (current && names.includes(current) ? current : (names[0] ?? null)));
        if (names.length === 0 || span.status === "running") return;
        let live = true;
        fetchBodies(runId, span.id)
            .then((b) => live && setBodies(b))
            .catch((e) => live && setError((e as Error).message));
        return () => {
            live = false;
        };
    }, [runId, key, span.status]);

    const text = tab && bodies ? (bodies[tab] ?? "") : "";
    const shown = useMemo(() => (pretty ? format(text, tab) : text), [text, tab, pretty]);

    if (names.length === 0)
        return <div className="px-4 py-3 text-muted-foreground">No payload kept for this step.</div>;

    return (
        <section className="flex min-h-0 flex-1 flex-col px-4 py-3">
            <div className="mb-2 flex flex-wrap items-center gap-1">
                {names.map((name) => (
                    <button
                        key={name}
                        type="button"
                        onClick={() => setTab(name)}
                        className={cn(
                            "cursor-pointer rounded-md border px-2 py-0.5 text-[10px]",
                            tab === name ? "border-ink/40 bg-ink/10 text-foreground" : "border-ink/10 text-foreground/60 hover:text-foreground",
                        )}
                    >
                        {LABEL[name] ?? name} <span className="text-foreground/40">{size(span.bodies[name])}</span>
                    </button>
                ))}
            </div>
            {span.status === "running" && <div className="text-muted-foreground">Payloads can be opened once the step is done.</div>}
            {error && <div className="text-coral">{error}</div>}
            {!bodies && !error && span.status !== "running" && (
                <div className="flex items-center gap-2 text-muted-foreground">
                    <Loader2 size={12} className="animate-spin" /> Loading…
                </div>
            )}
            {bodies && tab && (
                <>
                    <div className="mb-1.5 flex items-center gap-3 text-[10px] text-muted-foreground">
                        <span>
                            {size(span.bodies[tab])} in all
                            {text.length < span.bodies[tab] ? `, ${size(text.length)} kept` : ""}
                        </span>
                        <label className="flex cursor-pointer items-center gap-1">
                            <input type="checkbox" checked={pretty} onChange={(e) => setPretty(e.target.checked)} /> readable
                        </label>
                        <button
                            type="button"
                            onClick={() => void navigator.clipboard?.writeText(text)}
                            className="ml-auto flex cursor-pointer items-center gap-1 hover:text-foreground"
                        >
                            <Copy size={10} /> copy
                        </button>
                        <button
                            type="button"
                            onClick={() => window.open(URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" })), "_blank")}
                            className="flex cursor-pointer items-center gap-1 hover:text-foreground"
                        >
                            <ExternalLink size={10} /> raw
                        </button>
                    </div>
                    {tab === "prompt" && pretty ? (
                        <Prompt text={text} />
                    ) : (
                        <pre className="m-0 min-h-0 flex-1 overflow-auto rounded-md bg-ink/[0.04] p-2.5 text-[10.5px] leading-relaxed whitespace-pre-wrap break-words [scrollbar-width:thin]">
                            {shown}
                        </pre>
                    )}
                </>
            )}
        </section>
    );
}

/** The messages of a prompt, one block each ("── SYSTEM ──" marks them). */
function Prompt({ text }: { text: string }) {
    const parts = text.split(/^── ([A-Z]+) ──$/m).slice(1);
    const messages: { role: string; content: string }[] = [];
    for (let i = 0; i < parts.length; i += 2) messages.push({ role: parts[i], content: parts[i + 1]?.trim() ?? "" });
    if (messages.length === 0) return <pre className="m-0 whitespace-pre-wrap">{text}</pre>;
    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto [scrollbar-width:thin]">
            {messages.map((m, i) => (
                <div key={i} className="rounded-md border border-ink/10">
                    <div
                        className={cn(
                            "border-b border-ink/10 px-2.5 py-1 text-[9px] uppercase tracking-[1px]",
                            m.role === "SYSTEM" ? "text-gold" : m.role === "AI" ? "text-mint" : "text-aqua",
                        )}
                    >
                        {m.role === "HUMAN" ? "user" : m.role.toLowerCase()} · {size(m.content.length)}
                    </div>
                    <pre className="m-0 max-h-[28rem] overflow-auto p-2.5 text-[10.5px] leading-relaxed whitespace-pre-wrap break-words">
                        {m.content}
                    </pre>
                </div>
            ))}
        </div>
    );
}

/** JSON indented; XML one element per line. Anything else as it is. */
function format(text: string, name: string | null): string {
    const trimmed = text.trimStart();
    if (/^[[{]/.test(trimmed)) {
        try {
            return JSON.stringify(JSON.parse(text), null, 2);
        } catch {
            return text; // cut short: not JSON any more
        }
    }
    if (name !== "prompt" && trimmed.startsWith("<") && /^<(\?xml|soap|[a-z]+:Envelope)/i.test(trimmed) && text.length < 400_000)
        return indentXml(text);
    return text;
}

function indentXml(xml: string): string {
    let depth = 0;
    return xml
        .replace(/>\s*</g, ">\n<")
        .split("\n")
        .map((line) => {
            if (/^<\/[^>]+>$/.test(line)) depth = Math.max(0, depth - 1);
            const out = "  ".repeat(depth) + line;
            if (/^<[^!?/][^>]*[^/]>$/.test(line) && !/<\/[^>]+>$/.test(line)) depth++;
            return out;
        })
        .join("\n");
}
