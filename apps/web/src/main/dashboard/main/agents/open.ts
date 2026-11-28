import { useWM } from "../../utils/store";

export const CHAT_WINDOW = {
    id: "chat",
    kind: "chat",
    title: "Assistant",
    // Left of the graph, next to the sidebar; the investigation window is on the right.
    x: 0.205,
    y: 0.1,
    width: 0.34,
    height: 0.86,
};

export function openChatWindow() {
    useWM.getState().openWindow(CHAT_WINDOW);
}
