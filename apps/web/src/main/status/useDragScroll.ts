import { useEffect, useState } from "react";

const THRESHOLD = 4;

export function useDragScroll<T extends HTMLElement>() {
    const [el, ref] = useState<T | null>(null);
    const [dragging, setDragging] = useState(false);

    useEffect(() => {
        if (!el) return;

        let startX = 0;
        let startY = 0;
        let startLeft = 0;
        let startTop = 0;
        let pointer: number | null = null;
        let moved = false;

        const onDown = (e: PointerEvent) => {
            if (e.pointerType !== "mouse" || e.button !== 0) return;
            if (
                el.scrollWidth <= el.clientWidth &&
                el.scrollHeight <= el.clientHeight
            )
                return;
            pointer = e.pointerId;
            startX = e.clientX;
            startY = e.clientY;
            startLeft = el.scrollLeft;
            startTop = el.scrollTop;
            moved = false;
        };

        const onMove = (e: PointerEvent) => {
            if (pointer !== e.pointerId) return;
            const dx = e.clientX - startX;
            const dy = e.clientY - startY;
            if (!moved) {
                if (Math.hypot(dx, dy) < THRESHOLD) return;
                moved = true;
                setDragging(true);
                el.setPointerCapture(e.pointerId);
            }
            el.scrollLeft = startLeft - dx;
            el.scrollTop = startTop - dy;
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

    return { ref, el, dragging };
}
