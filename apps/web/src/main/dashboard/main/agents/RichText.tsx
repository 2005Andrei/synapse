import { Fragment, type ReactNode } from "react";
import type { Source } from "../../providers/investigation/types";
import { Citation } from "../graph/cards/links";

/**
 * A model's text, readable: paragraphs, "- " / "1. " lists, **bold**, and
 * [n] / [1, 3] citations linked to their sources (`cited`: n -> source id).
 */
export function RichText({
    text,
    cited,
    sources,
}: {
    text: string;
    cited?: Record<string, string>;
    sources: Record<string, Source>;
}) {
    const blocks: ReactNode[] = [];
    let list: { ordered: boolean; items: string[] } | null = null;
    const flush = () => {
        if (!list) return;
        const Tag = list.ordered ? "ol" : "ul";
        blocks.push(
            <Tag
                key={blocks.length}
                className={list.ordered ? "ml-4 list-decimal space-y-0.5" : "ml-4 list-disc space-y-0.5"}
            >
                {list.items.map((item, i) => (
                    <li key={i}>{inline(item, cited, sources)}</li>
                ))}
            </Tag>,
        );
        list = null;
    };

    for (const raw of text.split("\n")) {
        const line = raw.trim();
        const bullet = line.match(/^[-*•]\s+(.*)$/);
        const numbered = line.match(/^\d+[.)]\s+(.*)$/);
        if (bullet || numbered) {
            const ordered = !!numbered;
            if (list && list.ordered !== ordered) flush();
            list ??= { ordered, items: [] };
            list.items.push((bullet ?? numbered)![1]);
            continue;
        }
        flush();
        if (!line) continue;
        const heading = line.match(/^#{1,4}\s+(.*)$/);
        blocks.push(
            heading ? (
                <div key={blocks.length} className="font-semibold">
                    {inline(heading[1], cited, sources)}
                </div>
            ) : (
                <p key={blocks.length} className="m-0">
                    {inline(line, cited, sources)}
                </p>
            ),
        );
    }
    flush();
    return <div className="flex flex-col gap-1.5 break-words">{blocks}</div>;
}

const TOKEN = /(\*\*[^*]+\*\*|\[\d+(?:\s*,\s*\d+)*\])/g;

function inline(text: string, cited: Record<string, string> | undefined, sources: Record<string, Source>) {
    return text.split(TOKEN).map((part, i) => {
        if (part.startsWith("**") && part.endsWith("**"))
            return <strong key={i}>{part.slice(2, -2)}</strong>;
        const refs = part.match(/^\[(.+)\]$/);
        if (refs && cited)
            return (
                <Fragment key={i}>
                    {refs[1].split(",").map((n) => {
                        const id = cited[n.trim()];
                        return <Citation key={n} n={n.trim()} source={id ? sources[id] : null} />;
                    })}
                </Fragment>
            );
        return <Fragment key={i}>{part}</Fragment>;
    });
}
