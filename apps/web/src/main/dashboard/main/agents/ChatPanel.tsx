import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, Loader2, RotateCcw, Sparkles, Trash2, X } from "lucide-react";
import { cn, shorten } from "../../utils/util";
import { useActiveRun, type RunState } from "../../providers/investigation/store";
import { loadLlmChoice } from "../../providers/investigation/api";
import { NONE, useAgents, type ChatMessage } from "../../providers/agents/store";
import { EntityLink, isCase } from "../graph/cards/links";
import { nameOf } from "../graph/open";
import { RichText } from "./RichText";

/** Prompts worth one click, for the graph (and the selection) at hand. */
function suggestions(run: RunState | null, selected: string[]): string[] {
    if (!run || Object.keys(run.entities).length === 0)
        return [
            "What can you do with a search's graph?",
            "Which public sources does a search read?",
            "How should I check a claim before using it?",
        ];
    const seed = run.seedId ? nameOf(run.entities[run.seedId]) : run.query;
    const picked = selected.map((id) => run.entities[id]).filter(Boolean);
    const out: string[] = [];
    if (picked.length >= 2)
        out.push(
            `What connects ${picked.slice(0, 3).map((e) => nameOf(e)).join(", ")}${picked.length > 3 ? " and the others" : ""}?`,
            "Compare the roles of the selected nodes.",
        );
    if (picked.length === 1) {
        const one = picked[0];
        out.push(
            isCase(one)
                ? `Explain ${nameOf(one)} in plain words: who is involved and where it stands.`
                : `Summarize what the graph says about ${nameOf(one)}.`,
            `Which sources mention ${nameOf(one)}, and what do they say?`,
        );
    }
    const cases = Object.values(run.entities).filter(isCase).length;
    out.push(`Summarize the investigation into ${seed}.`);
    if (cases) out.push(`In which court cases does ${seed} appear, and in what role?`);
    out.push(
        "Who are the best connected people and companies here?",
        "Which claims are only alleged, and who alleges them?",
        "What should I look up next, and why?",
    );
    return out.slice(0, 6);
}

export default function ChatPanel() {
    const run = useActiveRun();
    const chat = useAgents((s) => s.chat);
    const send = useAgents((s) => s.sendChat);
    const clearChat = useAgents((s) => s.clearChat);
    const selected = useAgents((s) => (run ? (s.selection[run.key] ?? NONE) : NONE));
    const toggle = useAgents((s) => s.toggleSelected);
    const clearSelection = useAgents((s) => s.clearSelection);
    const [draft, setDraft] = useState("");
    const bottom = useRef<HTMLDivElement>(null);
    const input = useRef<HTMLTextAreaElement>(null);
    const pending = chat.some((m) => m.pending);
    const model = loadLlmChoice()?.model ?? "the server's model";
    const ideas = useMemo(() => suggestions(run, selected), [run, selected]);

    useEffect(() => {
        bottom.current?.scrollIntoView({ block: "end" });
    }, [chat]);

    const submit = (text = draft) => {
        if (!text.trim() || pending) return;
        send(text, run?.key ?? null);
        setDraft("");
        input.current?.focus();
    };
    const last = chat[chat.length - 1];
    const retry = (m: ChatMessage) => {
        const question = [...chat].reverse().find((x) => x.role === "user" && chat.indexOf(x) < chat.indexOf(m));
        if (question) submit(question.content);
    };

    return (
        <div className="flex h-full flex-col text-left font-mono text-[12px] text-foreground">
            <header className="flex shrink-0 items-start justify-between gap-3 border-b border-ink/10 px-4 py-3">
                <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[13px]">
                        <Sparkles size={13} className="text-aqua" /> Assistant
                    </div>
                    <div className="truncate text-[11px] text-muted-foreground" title={model}>
                        {run ? `About: ${shorten(run.query, 40)}` : "No search open"} · {shorten(model, 32)}
                    </div>
                </div>
                {chat.length > 0 && (
                    <button
                        type="button"
                        onClick={clearChat}
                        title="Start over"
                        className="no-drag inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-ink/10 hover:text-foreground"
                    >
                        <Trash2 size={11} /> Clear
                    </button>
                )}
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 [scrollbar-color:var(--border)_transparent] [scrollbar-width:thin]">
                {chat.length === 0 && (
                    <div className="mb-4 leading-relaxed text-muted-foreground">
                        Ask about the graph of the open search: people, companies, court cases and what the sources say.
                        Answers cite the sources they rest on; hover a number to read it.
                        <div className="mt-2 text-[11px]">
                            Ctrl/Shift-click nodes in the graph to put them in the conversation.
                        </div>
                    </div>
                )}
                <div className="flex flex-col gap-3">
                    {chat.map((m) => (
                        <Message key={m.id} message={m} run={run} onRetry={() => retry(m)} />
                    ))}
                </div>
                {!pending && (chat.length === 0 || last?.role === "assistant") && (
                    <div className="mt-4 flex flex-col gap-1.5">
                        <div className="text-[10px] uppercase tracking-[1px] text-muted-foreground">
                            {chat.length ? "Follow up" : "Try"}
                        </div>
                        {ideas.map((idea) => (
                            <button
                                key={idea}
                                type="button"
                                onClick={() => submit(idea)}
                                className="no-drag cursor-pointer rounded-md border border-ink/10 px-2.5 py-1.5 text-left leading-snug text-foreground/80 transition-colors hover:border-aqua/40 hover:bg-aqua/5 hover:text-foreground"
                            >
                                {idea}
                            </button>
                        ))}
                    </div>
                )}
                <div ref={bottom} />
            </div>

            <footer className="shrink-0 border-t border-ink/10 px-3 pt-2 pb-3">
                {run && selected.length > 0 && (
                    <div className="mb-2 flex flex-wrap items-center gap-1">
                        <span className="text-[10px] uppercase tracking-[1px] text-[var(--e-digital)]">Context</span>
                        {selected.slice(0, 8).map((id) =>
                            run.entities[id] ? (
                                <span key={id} className="inline-flex items-center gap-0.5 rounded-full border border-ink/15 py-px pr-0.5 pl-1.5 text-[11px]">
                                    <EntityLink runKey={run.key} entity={run.entities[id]} max={22} />
                                    <button
                                        type="button"
                                        onClick={() => toggle(run.key, id)}
                                        aria-label="Remove from the context"
                                        className="no-drag cursor-pointer rounded-full p-0.5 text-foreground/40 hover:text-foreground"
                                    >
                                        <X size={9} />
                                    </button>
                                </span>
                            ) : null,
                        )}
                        {selected.length > 8 && <span className="text-[11px] text-muted-foreground">+{selected.length - 8}</span>}
                        <button
                            type="button"
                            onClick={() => clearSelection(run.key)}
                            className="no-drag cursor-pointer text-[11px] text-muted-foreground hover:text-foreground"
                        >
                            clear
                        </button>
                    </div>
                )}
                <form
                    className="flex items-end gap-2 rounded-lg border border-ink/15 bg-background/50 p-1.5 focus-within:border-ink/40"
                    onSubmit={(e) => {
                        e.preventDefault();
                        submit();
                    }}
                >
                    <textarea
                        ref={input}
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                                e.preventDefault();
                                submit();
                            }
                        }}
                        rows={Math.min(6, Math.max(1, draft.split("\n").length))}
                        placeholder={run ? "Ask about this investigation…" : "Ask anything…"}
                        className="no-drag max-h-40 min-h-[1.75rem] flex-1 resize-none bg-transparent px-1.5 py-1 text-[12px] outline-none placeholder:text-foreground/35"
                    />
                    <button
                        type="submit"
                        disabled={!draft.trim() || pending}
                        title="Send (Enter) · new line: Shift+Enter"
                        aria-label="Send"
                        className="no-drag flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-30"
                    >
                        {pending ? <Loader2 size={13} className="animate-spin" /> : <ArrowUp size={14} />}
                    </button>
                </form>
            </footer>
        </div>
    );
}

function Message({ message, run, onRetry }: { message: ChatMessage; run: RunState | null; onRetry: () => void }) {
    if (message.role === "user")
        return (
            <div className="ml-8 self-end rounded-lg rounded-br-sm bg-ink/10 px-3 py-2 whitespace-pre-wrap break-words">
                {message.content}
            </div>
        );
    return (
        <div className="mr-4 flex flex-col gap-1">
            {message.content ? (
                <div className="leading-relaxed">
                    <RichText text={message.content} cited={message.sources} sources={run?.sources ?? {}} />
                    {message.pending && <span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-aqua align-middle" />}
                </div>
            ) : message.pending ? (
                <div className="flex items-center gap-2 text-muted-foreground">
                    <Loader2 size={12} className="animate-spin" /> Reading the graph…
                </div>
            ) : null}
            {message.error && (
                <div className="flex items-start gap-2 rounded-md border border-coral/30 bg-coral/5 px-2.5 py-1.5 text-coral">
                    <span className="min-w-0 flex-1 break-words">{message.error}</span>
                    <button
                        type="button"
                        onClick={onRetry}
                        className={cn("no-drag inline-flex shrink-0 cursor-pointer items-center gap-1 hover:underline")}
                    >
                        <RotateCcw size={11} /> Retry
                    </button>
                </div>
            )}
            {!message.pending && message.model && !message.error && (
                <div className="text-[10px] text-foreground/40">{message.model}</div>
            )}
        </div>
    );
}
