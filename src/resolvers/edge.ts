import { nanoid } from "nanoid";
import { surrealDB } from "../db/surreal";
import { stripConceptPrefix } from "./concept-read";

const VALID_EDGE_TYPES = new Set([
  "related_to", "derived_from", "resolves_to", "sequence_next",
  "sequence_prev", "description_of", "example_of", "contradicts",
]);

export interface LinkInput {
  source_id: string;
  target_id: string;
  edge_type?: string;
  reason?: string;
  weight?: number;
  org_id?: string;
}

export async function linkConcepts(input: LinkInput): Promise<{ edge_id: string; source_id: string; target_id: string; edge_type: string }> {
  const fromRaw = stripConceptPrefix(input.source_id.trim());
  const toRaw = stripConceptPrefix(input.target_id.trim());
  if (!fromRaw || !toRaw) throw new Error("source_id and target_id are required");
  const edgeType = input.edge_type && VALID_EDGE_TYPES.has(input.edge_type) ? input.edge_type : "related_to";
  const weight = Number.isFinite(input.weight) ? Math.min(1, Math.max(0, input.weight!)) : 0.5;
  const orgId = input.org_id || "default";

  const existing = await surrealDB.query<Record<string, unknown>[]>(
    "SELECT id FROM concept_edge WHERE from_concept = type::thing(\x27concept\x27, $f) AND to_concept = type::thing(\x27concept\x27, $t) AND edge_type = $et LIMIT 1;",
    { f: fromRaw, t: toRaw, et: edgeType },
  );
  const rows = Array.isArray(existing[0]) ? existing[0] : [];
  if (rows.length > 0) {
    const eid = String(rows[0]!.id);
    if (input.reason) {
      await surrealDB.query(
        "UPDATE concept_edge SET description = $desc, weight = $w WHERE from_concept = type::thing(\x27concept\x27, $f) AND to_concept = type::thing(\x27concept\x27, $t) AND edge_type = $et;",
        { f: fromRaw, t: toRaw, et: edgeType, desc: input.reason, w: weight },
      );
    }
    return { edge_id: eid, source_id: fromRaw, target_id: toRaw, edge_type: edgeType };
  }

  const edgeId = `edge_${nanoid(12)}`;
  const doc: Record<string, unknown> = { id: edgeId, edge_type: edgeType, weight, org_id: orgId };
  if (input.reason) doc.description = input.reason;
  await surrealDB.query(
    "CREATE type::thing(\x27concept_edge\x27, $id) CONTENT { id: $id, from_concept: type::thing(\x27concept\x27, $f), to_concept: type::thing(\x27concept\x27, $t), edge_type: $et, weight: $w, org_id: $org_id };",
    { id: edgeId, f: fromRaw, t: toRaw, et: edgeType, w: weight, org_id: orgId },
  );
  if (input.reason) {
    await surrealDB.query("UPDATE type::thing(\x27concept_edge\x27, $id) SET description = $desc;", { id: edgeId, desc: input.reason });
  }
  return { edge_id: edgeId, source_id: fromRaw, target_id: toRaw, edge_type: edgeType };
}
