import { ArrowLeftRight, Bot, FileText, Globe, Layers, Play, Sparkles, type LucideIcon } from "lucide-react";
import { cn } from "cn";
import type { Span } from "./trace";

export const KIND: Record<string, { icon: LucideIcon; label: string; text: string; ring: string }> = {
    run: { icon: Play, label: "Run", text: "text-ink", ring: "border-ink/30" },
    stage: { icon: Layers, label: "Stage", text: "text-ink", ring: "border-ink/25" },
    scraper: { icon: Globe, label: "Scraper", text: "text-gold", ring: "border-gold/35" },
    http: { icon: ArrowLeftRight, label: "HTTP", text: "text-aqua", ring: "border-aqua/30" },
    llm: { icon: Sparkles, label: "Model call", text: "text-[var(--e-digital)]", ring: "border-[var(--e-digital)]/35" },
    extract: { icon: FileText, label: "Reading", text: "text-mint", ring: "border-mint/30" },
    agent: { icon: Bot, label: "Agent", text: "text-coral", ring: "border-coral/30" },
};
export const kindOf = (span: Span) => KIND[span.kind] ?? KIND.stage;

const STATUS: Record<string, string> = {
    running: "bg-aqua animate-pulse",
    ok: "bg-mint",
    error: "bg-coral",
    cancelled: "bg-foreground/30",
    unfinished: "bg-gold",
};

export function StatusDot({ status, className }: { status: string; className?: string }) {
    return (
        <span
            title={status}
            aria-label={status}
            className={cn("inline-block size-2 shrink-0 rounded-full", STATUS[status] ?? "bg-foreground/30", className)}
        />
    );
}
