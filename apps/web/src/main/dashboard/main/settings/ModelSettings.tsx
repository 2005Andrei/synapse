import { useState } from "react";
import {
    Check,
    Cloud,
    HardDrive,
    Loader2,
    Plus,
    Server,
    Sparkles,
    Trash2,
    Zap,
    type LucideIcon,
} from "lucide-react";
import { cn } from "cn";
import {
    loadLlmChoice,
    saveLlmChoice,
    testLlm,
    type LlmTestResult,
} from "../../providers/investigation/api";
import type { LlmChoice } from "../../providers/investigation/types";
import { Group, Row } from "./controls";

type Provider = {
    id: string;
    label: string;
    hint: string;
    model: string;
    /** Suggested models, one click each. */
    models?: string[];
    keys: "none" | "one" | "many";
    placeholder?: string;
    icon: LucideIcon;
};

const PROVIDERS: Provider[] = [
    {
        id: "",
        label: "Server default",
        hint: "Whatever the API is configured with.",
        model: "",
        keys: "none",
        icon: Server,
    },
    {
        id: "ollama",
        label: "Local (Ollama)",
        hint: "Runs on the worker machine. No key, nothing leaves it.",
        model: "qwen2.5:1.5b",
        models: ["qwen2.5:1.5b", "qwen2.5:3b", "qwen2.5", "llama3.2:3b"],
        keys: "none",
        icon: HardDrive,
    },
    {
        id: "groq",
        label: "Groq",
        hint: "Fast hosted open models. Several keys share the load.",
        model: "qwen/qwen3.8-27b",
        models: [
            "qwen/qwen3.8-27b",
            "openai/gpt-oss-safeguard-20b",
            "openai/gpt-oss-120b",
            "meta-llama/llama-prompt-guard-2-22m",
        ],
        keys: "many",
        placeholder: "gsk_…",
        icon: Zap,
    },
    {
        id: "anthropic",
        label: "Anthropic",
        hint: "Claude models, with your own API key.",
        model: "claude-opus-5-5",
        models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
        keys: "one",
        placeholder: "sk-ant-…",
        icon: Sparkles,
    },
    {
        id: "openai",
        label: "OpenAI",
        hint: "GPT models, with your own API key.",
        model: "",
        keys: "one",
        placeholder: "sk-…",
        icon: Cloud,
    },
];

const MAX_KEYS = 10;
const field =
    "w-full rounded-md border border-ink/15 bg-background/50 px-3 py-2 font-mono text-sm text-foreground outline-none transition-colors placeholder:text-foreground/30 focus:border-ink/40 focus:bg-ink/5";
const small =
    "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-ink/15 px-2.5 py-1.5 text-xs text-foreground/75 transition-colors hover:border-ink/35 hover:bg-ink/5 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40";

export default function ModelSettings() {
    const saved = loadLlmChoice();
    const [provider, setProvider] = useState(saved?.model.split(":")[0] ?? "");
    const [model, setModel] = useState(
        saved?.model.split(":").slice(1).join(":") ?? "",
    );
    const [keys, setKeys] = useState<string[]>(() => {
        const all = [
            ...(saved?.api_keys ?? []),
            ...(saved?.api_key ? [saved.api_key] : []),
        ];
        return all.length ? [...new Set(all)] : [""];
    });
    const [note, setNote] = useState<{ text: string; error?: boolean }>();
    const [test, setTest] = useState<LlmTestResult | "running" | null>(null);
    const current = PROVIDERS.find((p) => p.id === provider) ?? PROVIDERS[0];
    const filled = keys.map((k) => k.trim()).filter(Boolean);

    const pick = (id: string) => {
        const next = PROVIDERS.find((p) => p.id === id)!;
        setProvider(next.id);
        setModel(next.model);
        setNote(undefined);
        setTest(null);
    };

    const choice = (): LlmChoice | null => {
        if (!provider) return null;
        const name = `${provider}:${model.trim()}`;
        if (current.keys === "many")
            return {
                model: name,
                api_keys: filled.length ? filled : undefined,
            };
        if (current.keys === "one")
            return { model: name, api_key: filled[0] || undefined };
        return { model: name };
    };

    const save = () => {
        if (!provider) {
            saveLlmChoice(null);
            setNote({ text: "Using the server's model." });
        } else if (!model.trim()) {
            setNote({ text: "Name the model.", error: true });
        } else {
            saveLlmChoice(choice());
            setNote({
                text: "Saved. Used by the searches, reviews and chats you start from now on.",
            });
        }
    };

    const runTest = async () => {
        const c = choice();
        if (!c || !model.trim())
            return setNote({
                text: "Pick a provider and a model first.",
                error: true,
            });
        setTest("running");
        setNote(undefined);
        try {
            setTest(await testLlm(c));
        } catch (error) {
            setTest(null);
            setNote({
                text:
                    error instanceof TypeError
                        ? "API is not reachable."
                        : (error as Error).message,
                error: true,
            });
        }
    };

    return (
        <form
            className="flex flex-1 flex-col gap-7"
            onSubmit={(e) => {
                e.preventDefault();
                save();
            }}
        >
            <section className="flex flex-col gap-2">
                <h4 className="px-1 text-[11px] font-semibold uppercase tracking-[1.2px] text-foreground/50">
                    Provider
                </h4>
                <div
                    role="radiogroup"
                    aria-label="Provider"
                    className="grid grid-cols-1 gap-2 @md:grid-cols-2 @3xl:grid-cols-3"
                >
                    {PROVIDERS.map((p) => {
                        const active = p.id === provider;
                        const Icon = p.icon;
                        return (
                            <button
                                key={p.id}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                onClick={() => pick(p.id)}
                                className={cn(
                                    "relative flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-left transition-all",
                                    active
                                        ? "border-ink/40 bg-ink/[0.07]"
                                        : "border-ink/10 bg-ink/[0.02] hover:border-ink/25 hover:bg-ink/[0.04]",
                                )}
                            >
                                <span
                                    className={cn(
                                        "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border",
                                        active
                                            ? "border-ink/30 bg-ink text-background"
                                            : "border-ink/10 bg-ink/5 text-foreground/60",
                                    )}
                                >
                                    <Icon className="h-4 w-4" />
                                </span>
                                <span className="min-w-0 pr-5">
                                    <span className="block text-sm font-medium text-foreground/90">
                                        {p.label}
                                    </span>
                                    <span className="mt-0.5 block text-xs leading-relaxed text-foreground/45">
                                        {p.hint}
                                    </span>
                                </span>
                                {active && (
                                    <Check className="absolute top-3 right-3 h-4 w-4 text-foreground/80" />
                                )}
                            </button>
                        );
                    })}
                </div>
            </section>

            {provider && (
                <Group title="Model">
                    <Row
                        stacked
                        label="Model name"
                        hint={
                            current.model
                                ? `Suggested: ${current.model}`
                                : "As the provider names it."
                        }
                        htmlFor="settings-model-name"
                    >
                        <input
                            id="settings-model-name"
                            value={model}
                            onChange={(e) => setModel(e.target.value)}
                            placeholder={current.model || "model"}
                            spellCheck={false}
                            className={field}
                        />
                        {current.models && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                                {current.models.map((m) => (
                                    <button
                                        key={m}
                                        type="button"
                                        onClick={() => setModel(m)}
                                        className={cn(
                                            "cursor-pointer rounded-full border px-2.5 py-0.5 font-mono text-[11px] transition-colors",
                                            m === model.trim()
                                                ? "border-ink/40 bg-ink/10 text-foreground"
                                                : "border-ink/10 text-foreground/55 hover:border-ink/30 hover:text-foreground",
                                        )}
                                    >
                                        {m}
                                    </button>
                                ))}
                            </div>
                        )}
                    </Row>

                    {current.keys !== "none" && (
                        <Row
                            stacked
                            label={
                                current.keys === "many"
                                    ? "Your API keys"
                                    : "Your API key"
                            }
                            hint={
                                current.keys === "many"
                                    ? "Kept in this browser only. Each job takes the next key in turn and moves on to another when one is rate limited or refused. Empty: the server's keys, if it has any."
                                    : "Kept in this browser only and sent with your jobs."
                            }
                        >
                            <div className="flex flex-col gap-2">
                                {(current.keys === "many"
                                    ? keys
                                    : keys.slice(0, 1)
                                ).map((key, i) => (
                                    <div
                                        key={i}
                                        className="flex items-center gap-2"
                                    >
                                        {current.keys === "many" && (
                                            <span className="w-5 shrink-0 text-right font-mono text-[11px] text-foreground/35">
                                                {i + 1}
                                            </span>
                                        )}
                                        <input
                                            type="password"
                                            value={key}
                                            onChange={(e) =>
                                                setKeys(
                                                    keys.map((k, j) =>
                                                        j === i
                                                            ? e.target.value
                                                            : k,
                                                    ),
                                                )
                                            }
                                            placeholder={current.placeholder}
                                            autoComplete="off"
                                            aria-label={`API key ${i + 1}`}
                                            className={field}
                                        />
                                        {current.keys === "many" &&
                                            keys.length > 1 && (
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        setKeys(
                                                            keys.filter(
                                                                (_, j) =>
                                                                    j !== i,
                                                            ),
                                                        )
                                                    }
                                                    aria-label={`Remove key ${i + 1}`}
                                                    title="Remove this key"
                                                    className="shrink-0 cursor-pointer rounded-md p-2 text-foreground/40 hover:bg-ink/10 hover:text-coral"
                                                >
                                                    <Trash2 className="h-3.5 w-3.5" />
                                                </button>
                                            )}
                                    </div>
                                ))}
                                {current.keys === "many" && (
                                    <div className="flex items-center justify-between gap-2">
                                        <button
                                            type="button"
                                            disabled={keys.length >= MAX_KEYS}
                                            onClick={() =>
                                                setKeys([...keys, ""])
                                            }
                                            className={small}
                                        >
                                            <Plus className="h-3.5 w-3.5" /> Add
                                            a key
                                        </button>
                                        <span className="text-[11px] text-foreground/40">
                                            {filled.length} of {MAX_KEYS}
                                        </span>
                                    </div>
                                )}
                            </div>
                        </Row>
                    )}
                </Group>
            )}

            {/* Pinned to the bottom of the scroll area so the test results and
                notes always show next to the buttons, without scrolling. */}
            <div className="sticky bottom-0 z-10 -mx-8 mt-auto flex flex-col gap-3 border-t border-ink/10 bg-background/95 px-8 py-4 backdrop-blur-md">
                {test === "running" && (
                    <p className="text-xs text-foreground/45">
                        Asking the model for one word, once per key. Local
                        models can take a minute to load.
                    </p>
                )}
                {test && test !== "running" && (
                    <ul className="m-0 flex max-h-40 list-none flex-col gap-1 overflow-y-auto p-0 font-mono text-[11px] [scrollbar-width:thin]">
                        {test.results.map((r, i) => (
                            <li
                                key={i}
                                className={cn(
                                    "flex items-start gap-2 rounded-md border px-2.5 py-1.5",
                                    r.ok
                                        ? "border-mint/30 bg-mint/5"
                                        : "border-coral/30 bg-coral/5",
                                )}
                            >
                                <span
                                    className={
                                        r.ok ? "text-mint" : "text-coral"
                                    }
                                >
                                    {r.ok ? "✓" : "✕"}
                                </span>
                                <span className="shrink-0 text-foreground/60">
                                    {r.key}
                                </span>
                                <span className="min-w-0 flex-1 break-words">
                                    {r.ok
                                        ? `replied “${r.reply}” in ${((r.ms ?? 0) / 1000).toFixed(1)} s`
                                        : r.error}
                                </span>
                            </li>
                        ))}
                    </ul>
                )}
                <div className="flex items-center gap-3">
                    {provider && (
                        <button
                            type="button"
                            onClick={runTest}
                            disabled={test === "running"}
                            title="Asks the model for one word, once per key."
                            className={small}
                        >
                            {test === "running" ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                                <Zap className="h-3.5 w-3.5" />
                            )}
                            {test === "running"
                                ? "Testing…"
                                : "Test connection"}
                        </button>
                    )}
                    <span
                        aria-live="polite"
                        className={cn(
                            "min-w-0 flex-1 text-right text-xs",
                            note?.error ? "text-coral" : "text-foreground/50",
                        )}
                    >
                        {note?.text}
                    </span>
                    <button
                        type="submit"
                        className="shrink-0 cursor-pointer rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
                    >
                        Save
                    </button>
                </div>
            </div>
        </form>
    );
}
