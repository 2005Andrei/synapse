import { useSidebar } from "../../providers/DashboardContext";
import { useEffect, useRef, useState } from "react";
import { Menu, X } from "lucide-react";
import { useInvestigation } from "../../providers/investigation/store";
import { VIEWS } from "../../providers/views";
import { openInvestigationWindow } from "../investigation/open";
import { openChatWindow } from "../agents/open";
import { useWM } from "../../utils/store";
import { useAgents, isBusy } from "../../providers/agents/store";

export default function DashboardNavbar() {
    const { activeView, setActiveView } = useSidebar();

    const [query, setQuery] = useState("");
    const [menuOpen, setMenuOpen] = useState(false);
    const menuRef = useRef<HTMLDivElement>(null);
    const chatOpen = useWM((s) => !!s.wins.chat);
    const answering = useAgents((s) => s.chat.some((m) => m.pending));
    const working = useAgents((s) =>
        Object.values(s.jobs).some((j) => j.kind === "review" && isBusy(j)),
    );

    const activeLabel = VIEWS.find((v) => v.id === activeView)?.label;

    // Close the compact menu on outside click or Escape.
    useEffect(() => {
        if (!menuOpen) return;
        const onPointer = (e: PointerEvent) => {
            if (menuRef.current && !menuRef.current.contains(e.target as Node))
                setMenuOpen(false);
        };
        const onKey = (e: KeyboardEvent) =>
            e.key === "Escape" && setMenuOpen(false);
        document.addEventListener("pointerdown", onPointer);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("pointerdown", onPointer);
            document.removeEventListener("keydown", onKey);
        };
    }, [menuOpen]);

    const handleSearch = () => {
        const text = query.trim();
        if (text.length < 2) return;

        useInvestigation.getState().start(text);
        setActiveView("about");
        openInvestigationWindow();
        setQuery("");
    };

    const handleNavClick = (id: string) => {
        setActiveView(id);
        openInvestigationWindow();
        setMenuOpen(false);
    };

    return (
        <nav className="absolute top-0 right-0 left-[clamp(260px,22%,400px)] h-20 text-primary font-mono px-4 sm:px-6 flex items-center gap-4 lg:gap-8 z-999">
            <div className="hidden md:flex flex-1 min-w-0 max-w-[500px] items-center border-b border-ink/25 pb-1.5">
                <span className="text-primary mr-3">/</span>
                <input
                    type="text"
                    placeholder="search entity, company, person.."
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleSearch()}
                    className="bg-transparent border-none outline-none w-full min-w-0 text-xs placeholder:text-foreground/40 focus:ring-0 capitalize"
                />
            </div>

            <div className="ml-auto flex-none flex items-center gap-4 lg:gap-6 text-[10px] sm:text-xs uppercase tracking-wider">
                {/* Full view links on wide screens */}
                <div className="hidden lg:flex items-center gap-6">
                    {VIEWS.map((link) => {
                        const isActive = activeView === link.id;

                        return (
                            <div
                                key={link.id}
                                className="flex items-center gap-1.5 cursor-pointer"
                                onClick={() => handleNavClick(link.id)}
                                title={link.hint}
                            >
                                {isActive && (
                                    <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse"></span>
                                )}

                                <span
                                    className={`transition-colors ${isActive ? "text-secondary-foreground" : "hover:text-secondary-foreground"}`}
                                >
                                    {link.label}
                                </span>
                            </div>
                        );
                    })}
                </div>

                {/* Compact menu below lg */}
                <div className="relative lg:hidden" ref={menuRef}>
                    <button
                        type="button"
                        onClick={() => setMenuOpen((o) => !o)}
                        aria-expanded={menuOpen}
                        aria-haspopup="menu"
                        aria-label="Views"
                        className={`flex items-center gap-2 uppercase tracking-wider cursor-pointer transition-colors ${menuOpen ? "text-secondary-foreground" : "hover:text-secondary-foreground"}`}
                    >
                        {menuOpen ? (
                            <X className="h-4 w-4" />
                        ) : (
                            <Menu className="h-4 w-4" />
                        )}
                        {activeLabel && <span>{activeLabel}</span>}
                    </button>

                    {menuOpen && (
                        <div
                            role="menu"
                            className="absolute right-0 top-full mt-3 min-w-[200px] border border-ink/15 bg-popover shadow-lg py-1.5"
                        >
                            {VIEWS.map((link) => {
                                const isActive = activeView === link.id;

                                return (
                                    <button
                                        key={link.id}
                                        type="button"
                                        role="menuitem"
                                        onClick={() => handleNavClick(link.id)}
                                        className={`w-full flex items-center gap-3 px-4 py-2 text-left uppercase tracking-wider cursor-pointer transition-colors hover:bg-ink/5 ${isActive ? "text-secondary-foreground" : "hover:text-secondary-foreground"}`}
                                    >
                                        <span
                                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${isActive ? "bg-primary animate-pulse" : "bg-transparent"}`}
                                        />
                                        <span className="flex-1">
                                            {link.label}
                                        </span>
                                        <span className="normal-case tracking-normal text-[10px] text-foreground/40">
                                            {link.hint}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>

                <span className="h-3 w-px bg-ink/20" aria-hidden />
                <div
                    className="flex cursor-pointer items-center gap-1.5"
                    onClick={() =>
                        chatOpen
                            ? useWM.getState().closeWindow("chat")
                            : openChatWindow()
                    }
                    title="The assistant: ask the model about the open search"
                >
                    {(chatOpen || answering || working) && (
                        <span
                            className={`h-1.5 w-1.5 rounded-full ${answering || working ? "animate-pulse bg-aqua" : "bg-primary"}`}
                        ></span>
                    )}
                    <span
                        className={`transition-colors ${chatOpen ? "text-secondary-foreground" : "hover:text-secondary-foreground"}`}
                    >
                        LLM
                    </span>
                </div>
                <a
                    href="/status"
                    target="_blank"
                    rel="noreferrer"
                    title="What each run did, live: scrapers, requests, model calls and their payloads"
                    className="hover:text-secondary-foreground transition-colors"
                >
                    Status
                </a>
            </div>
        </nav>
    );
}
