import { useSyncExternalStore } from "react";

export type Resolved = "dark" | "light";

const read = (): Resolved =>
    document.documentElement.classList.contains("light") ? "light" : "dark";

function subscribe(notify: () => void): () => void {
    const observer = new MutationObserver(notify);
    observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class"],
    });
    return () => observer.disconnect();
}

/** The theme in effect (the provider puts it on <html>), for code that
 *  draws with colours of its own: the 3D graph and its minimap. */
export function useResolvedTheme(): Resolved {
    return useSyncExternalStore(subscribe, read, () => "dark");
}

/** Signal colours as hex, for canvases (CSS has them as --gold, …). */
export const SIGNAL = {
    dark: { gold: "#ffd166", aqua: "#00d2ff", ink: "255, 255, 255", idle: "#777777", faint: "#444444" },
    light: { gold: "#a86f00", aqua: "#0a76a3", ink: "21, 23, 28", idle: "#8a8f99", faint: "#c3c6cc" },
} as const;
