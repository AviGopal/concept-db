import { Hono } from "hono";
import { getJwtAuthFromContext } from "../middleware/jwtAuth";
import { searchConcepts, getNeighbors } from "../resolvers/concept-read";
import { writeConcept, retireConcept } from "../resolvers/concept-write";
import { linkConcepts } from "../resolvers/edge";

export const impulses = new Hono();

export function conceptSearchLimitRefusal(limit: unknown): string | null {
  if (limit === undefined || limit === null) return null;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1) {
    return "pointer.limit must be a positive integer for shape \"conceptSearch\"";
  }
  return null;
}

export function extractEnvelope(body: unknown): { shape: string; pointer: Record<string, unknown> } | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const imp = b.impulse && typeof b.impulse === "object" && !Array.isArray(b.impulse)
    ? (b.impulse as Record<string, unknown>) : undefined;
  const rawPtr = imp?.pointer ?? b.pointer ?? b;
  if (typeof rawPtr !== "object" || rawPtr === null || Array.isArray(rawPtr)) return null;
  const pointer = rawPtr as Record<string, unknown>;
  const shape = typeof pointer.type === "string" && pointer.type
    ? pointer.type
    : typeof b.shape === "string" && b.shape ? b.shape : "";
  return shape ? { shape, pointer } : null;
}

impulses.post("/resolve", async (c) => {
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: "Invalid JSON body" }, 400); }
  const env = extractEnvelope(body);
  if (!env) return c.json({ error: "Missing pointer.type or shape" }, 400);
  const { shape, pointer } = env;
  const auth = getJwtAuthFromContext(c);
  const orgId = auth?.orgId || "default";

  try {
    switch (shape) {
      case "conceptSearch": {
        const refusal = conceptSearchLimitRefusal(pointer.limit);
        if (refusal) return c.json({ error: refusal }, 400);
        const offset = typeof pointer.offset === "number" && Number.isInteger(pointer.offset) && pointer.offset >= 0 ? pointer.offset : 0;
        const rawQuery = typeof pointer.query === "string"
          ? pointer.query
          : Array.isArray(pointer.query)
            ? pointer.query.filter((q): q is string => typeof q === "string" && q.trim().length > 0).join(" ")
            : undefined;
        const out = await searchConcepts({
          query: rawQuery && rawQuery.trim().length > 0 ? rawQuery : undefined,
          shape: typeof pointer.shape === "string" ? pointer.shape : undefined,
          concept_id: typeof pointer.concept_id === "string" ? pointer.concept_id : undefined,
          limit: typeof pointer.limit === "number" ? pointer.limit : 10,
          offset,
          org_id: orgId,
        });
        return c.json({ shape: "conceptMatches", ...out });
      }
      case "conceptNeighbors": {
        const cid = typeof pointer.concept_id === "string" ? pointer.concept_id.trim() : "";
        if (!cid) return c.json({ error: "concept_id is required" }, 400);
        const depth = typeof pointer.depth === "number" && Number.isFinite(pointer.depth) ? pointer.depth : 1;
        const et = typeof pointer.edge_type === "string" ? pointer.edge_type : undefined;
        const out = await getNeighbors(cid, depth, et);
        return c.json({ shape: "conceptSubgraph", ...out });
      }
      case "concept_create_write":
      case "concept_write": {
        const cp = pointer.conceptData && typeof pointer.conceptData === "object" && !Array.isArray(pointer.conceptData)
          ? { ...pointer, ...(pointer.conceptData as Record<string, unknown>) } : pointer;
        const content = typeof cp.content === "string" ? cp.content.trim() : "";
        if (!content) return c.json({ error: "content is required" }, 400);
        const baseMeta = typeof cp.metadata === "object" && cp.metadata !== null && !Array.isArray(cp.metadata)
          ? { ...(cp.metadata as Record<string, unknown>) } : {};
        for (const k of ["subject", "files", "priority", "pointer"] as const) if (cp[k] !== undefined) baseMeta[k] = cp[k];
        const out = await writeConcept({
          content,
          summary: typeof cp.summary === "string" ? cp.summary : undefined,
          shape: typeof cp.shape === "string" ? cp.shape : undefined,
          source_type: typeof cp.source_type === "string" ? cp.source_type : undefined,
          metadata: Object.keys(baseMeta).length > 0 ? baseMeta : undefined,
          org_id: orgId,
          written_by: auth?.keyName,
          written_by_key: auth?.keyId,
        });
        const base = { ...out, id: out.concept_id, concept_shape: out.shape, shape: "conceptStored" };
        return c.json(shape === "concept_create_write" ? { success: true, content: JSON.stringify(base), ...base } : base);
      }
      case "concept_link_write":
      case "conceptLink_write": {
        const lp = pointer.linkData && typeof pointer.linkData === "object" && !Array.isArray(pointer.linkData)
          ? { ...pointer, ...(pointer.linkData as Record<string, unknown>) } : pointer;
        const src = String(lp.source_id ?? lp.from_concept_id ?? "").trim();
        const dst = String(lp.target_id ?? lp.to_concept_id ?? "").trim();
        const et = typeof lp.edge_type === "string" && lp.edge_type.trim() ? lp.edge_type.trim() : "related_to";
        if (!src || !dst) return c.json({ error: "source_id and target_id are required" }, 400);
        const reason = typeof lp.reason === "string" ? lp.reason : typeof lp.description === "string" ? lp.description : undefined;
        const out = await linkConcepts({ source_id: src, target_id: dst, edge_type: et, reason, org_id: orgId });
        return c.json({ success: true, shape: "conceptEdgeStored", ...out });
      }
      case "concept_retire_write": {
        const cid = typeof pointer.concept_id === "string" ? pointer.concept_id.trim() : "";
        if (!cid) return c.json({ error: "concept_id is required" }, 400);
        const out = await retireConcept(cid, typeof pointer.reason === "string" ? pointer.reason : undefined);
        return c.json({ shape: "conceptRetired", ...out });
      }
      default:
        return c.json({ error: `Unsupported shape: ${shape}` }, 400);
    }
  } catch (err) {
    return c.json({ error: (err as Error)?.message ?? String(err) }, 500);
  }
});
