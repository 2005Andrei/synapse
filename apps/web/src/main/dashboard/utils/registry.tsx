import type { ComponentType } from "react";
import NodeInfo from "../main/graph/cards/NodeInfo";
import LinkInfo from "../main/graph/cards/LinkInfo";
import InvestigationPanel from "../main/investigation/InvestigationPanel";
import ChatPanel from "../main/agents/ChatPanel";

export const registry: Record<string, ComponentType<any>> = {
    nodeInfo: NodeInfo,
    linkInfo: LinkInfo,
    investigation: InvestigationPanel,
    chat: ChatPanel,
};
