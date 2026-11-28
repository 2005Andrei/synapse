import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type RefObject,
} from "react";

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 2;

const clamp = (z: number) =>
    Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));

/** Zoom for a pannable scroller: Ctrl/⌘ + wheel (and trackpad pinch) zooms
 *  around the cursor, the buttons around the middle of the view. The content
 *  is scaled with CSS `zoom`, so the scroll area grows and shrinks with it. */
export function useZoom(
    el: HTMLElement | null,
    content: RefObject<HTMLElement | null>,
) {
    const [zoom, setZoom] = useState(1);
    const current = useRef(1);
    const anchor = useRef<{ x: number; y: number; px: number; py: number }>(
        null,
    );

    const zoomTo = useCallback(
        (target: number, at?: { x: number; y: number }) => {
            const box = content.current;
            const next = clamp(target);
            if (!el || !box || next === current.current) return;
            const view = el.getBoundingClientRect();
            const x = at?.x ?? view.left + view.width / 2;
            const y = at?.y ?? view.top + view.height / 2;
            const r = box.getBoundingClientRect();
            anchor.current = {
                x,
                y,
                px: (x - r.left) / current.current,
                py: (y - r.top) / current.current,
            };
            current.current = next;
            setZoom(next);
        },
        [el, content],
    );

    // Keep the point that was under the cursor (or the view's middle) in place.
    useLayoutEffect(() => {
        const a = anchor.current;
        const box = content.current;
        if (!a || !el || !box) return;
        anchor.current = null;
        const r = box.getBoundingClientRect();
        el.scrollLeft += r.left + a.px * zoom - a.x;
        el.scrollTop += r.top + a.py * zoom - a.y;
    }, [zoom, el, content]);

    useEffect(() => {
        if (!el) return;
        const onWheel = (e: WheelEvent) => {
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            const unit = e.deltaMode === 1 ? 16 : 1;
            const delta = Math.max(-25, Math.min(25, e.deltaY * unit));
            zoomTo(current.current * Math.exp(-delta * 0.01), {
                x: e.clientX,
                y: e.clientY,
            });
        };
        el.addEventListener("wheel", onWheel, { passive: false });
        return () => el.removeEventListener("wheel", onWheel);
    }, [el, zoomTo]);

    return {
        zoom,
        zoomIn: () => zoomTo(current.current * 1.2),
        zoomOut: () => zoomTo(current.current / 1.2),
        reset: () => zoomTo(1),
    };
}
