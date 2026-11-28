import { useWM } from "../../utils/store";
import { shorten } from "../../utils/util";
import { ENTITY_COLORS } from "./config";
import type { Entity } from "../../providers/investigation/types";

const colorOf = (type?: string) =>
    (ENTITY_COLORS as Record<string, string>)[type ?? ""] ?? ENTITY_COLORS.Default;

export const nameOf = (entity?: Pick<Entity, "aliases" | "type"> | null) =>
    entity?.aliases?.[0] ?? (entity ? `Unnamed ${entity.type}` : "?");

/** Open (or bring forward) the window of one entity of a run's graph. The
 *  window reads the entity from the store, so it stays current as agents
 *  and further searches add to it. */
export function openNodeWindow(runKey: string | null, entity: Entity) {
    const count = Object.keys(useWM.getState().wins).length;
    useWM.getState().openWindow({
        id: `node:${entity.id}`,
        kind: "nodeInfo",
        title: shorten(nameOf(entity), 38),
        // Cascade from the left of the graph, clear of the investigation window.
        x: 0.205 + (count % 5) * 0.02,
        y: 0.1 + (count % 5) * 0.03,
        width: 0.3,
        height: 0.78,
        props: {
            runKey,
            entityId: entity.id,
            // For sample data, which is not in any run.
            label: nameOf(entity),
            type: entity.type,
            color: colorOf(entity.type),
            description: entity.description,
            attributes: entity.attributes,
        },
    });
}
