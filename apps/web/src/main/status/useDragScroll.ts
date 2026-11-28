import { useEffect, useState } from "react";

const THRESHOLD = 4;

export function useDragScroll<T extends HTMLElement>() {
    const [el, ref] = useState<T | null>(null);
    const [dragging, setDragging] = useState(false);

    useEffect(() => {
        if (!el) return;

        let startX = 0;
        let startScroll = 0;
        let pointer: number | null = null;
        let moved = false;

        const onDown = (e: PointerEvent) => {
            if (e.pointerType !== "mouse" || e.button !== 0) return;
            if (el.scrollWidth <= el.clientWidth) return;
            pointer = e.pointerId;
            startX = e.clientX;
            startScroll = el.scrollLeft;
            moved = false;
        };

        const onMove = (e: PointerEvent) => {
            if (pointer !== e.pointerId) return;
            const dx = e.clientX - startX;
            if (!moved) {
                if (Math.abs(dx) < THRESHOLD) return;
                moved = true;
                setDragging(true);
                el.setPointerCapture(e.pointerId);
            }
            el.scrollLeft = startScroll - dx;
        };

        const onUp = (e: PointerEvent) => {
            if (pointer !== e.pointerId) return;
            pointer = null;
            if (el.hasPointerCapture(e.pointerId))
                el.releasePointerCapture(e.pointerId);
            setDragging(false);
            if (moved) setTimeout(() => (moved = false), 0);
        };

        const onClick = (e: MouseEvent) => {
            if (!moved) return;
            moved = false;
            e.preventDefault();
            e.stopPropagation();
        };

        el.addEventListener("pointerdown", onDown);
        el.addEventListener("pointermove", onMove);
        el.addEventListener("pointerup", onUp);
        el.addEventListener("pointercancel", onUp);
        el.addEventListener("click", onClick, true);
        return () => {
            el.removeEventListener("pointerdown", onDown);
            el.removeEventListener("pointermove", onMove);
            el.removeEventListener("pointerup", onUp);
            el.removeEventListener("pointercancel", onUp);
            el.removeEventListener("click", onClick, true);
        };
    }, [el]);

    return { ref, dragging };
}
