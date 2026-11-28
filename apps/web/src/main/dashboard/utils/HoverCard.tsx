import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "./util";

/**
 * A preview that opens when the pointer rests on (or the keyboard focuses)
 * its trigger, and stays open while the pointer is over the card itself.
 * Portalled, so it is never clipped by a window's scroll area.
 */
export function HoverCard({
    trigger,
    children,
    className,
    width = 320,
}: {
    trigger: ReactNode;
    children: ReactNode | (() => ReactNode);
    className?: string;
    width?: number;
}) {
    const anchor = useRef<HTMLSpanElement>(null);
    const card = useRef<HTMLDivElement>(null);
    const timer = useRef<number | undefined>(undefined);
    const [open, setOpen] = useState(false);
    const [pos, setPos] = useState({ left: 0, top: 0, above: false });

    const show = useCallback(() => {
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setOpen(true), 280);
    }, []);
    const hide = useCallback(() => {
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setOpen(false), 160);
    }, []);
    useEffect(() => () => window.clearTimeout(timer.current), []);

    useLayoutEffect(() => {
        if (!open || !anchor.current) return;
        const r = anchor.current.getBoundingClientRect();
        const height = card.current?.offsetHeight ?? 200;
        const above = r.bottom + height + 12 > window.innerHeight && r.top > height + 12;
        setPos({
            left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)),
            top: above ? r.top - height - 6 : r.bottom + 6,
            above,
        });
    }, [open, width]);

    useEffect(() => {
        if (!open) return;
        const close = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
        window.addEventListener("keydown", close);
        return () => window.removeEventListener("keydown", close);
    }, [open]);

    return (
        <>
            <span
                ref={anchor}
                onMouseEnter={show}
                onMouseLeave={hide}
                onFocus={show}
                onBlur={hide}
                className="inline"
            >
                {trigger}
            </span>
            {open &&
                createPortal(
                    <div
                        ref={card}
                        role="tooltip"
                        onMouseEnter={show}
                        onMouseLeave={hide}
                        style={{ left: pos.left, top: pos.top, width }}
                        className={cn(
                            "no-drag fixed z-[100001] rounded-lg border border-ink/15 bg-popover/95 p-3 text-left font-mono text-[11px] text-popover-foreground shadow-[0_12px_32px_rgba(0,0,0,0.35)] backdrop-blur-md animate-in fade-in zoom-in-95 duration-150",
                            className,
                        )}
                    >
                        {typeof children === "function" ? children() : children}
                    </div>,
                    document.body,
                )}
        </>
    );
}
