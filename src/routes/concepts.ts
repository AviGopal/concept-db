import { Hono } from "hono";
import { getJwtAuthFromContext } from "../middleware/jwtAuth";
import { getConceptById, getNeighbors, searchConcepts } from "../resolvers/concept-read";
import { deleteConcept, retireConcept, updateConcept, writeConcept } from "../resolvers/concept-write";
import { linkConcepts } from "../resolvers/edge";

export const concepts = new Hono();

concepts.get("/", async (c) => {
  const limitRaw = c.req.query("limit");
  const offsetRaw = c.req.query("offset");
  const limit = limitRaw ? Number.parseInt(limitRaw, 10) : 20;
  const offset = offsetRaw ? Number.parseInt(offsetRaw, 10) : 0;
  const out = await searchConcepts({
    query: c.req.query("q") || c.req.query("query") || undefined,
    shape: c.req.query("shape") || undefined,
    limit: Number.isFinite(limit) ? limit : 20,
    offset: Number.isFinite(offset) ? offset : 0,
  });
  return c.json(out);
});

concepts.get("/:id", async (c) => {
  const rec = await getConceptById(c.req.param("id"));
  if (!rec) return c.json({ error: "Not found" }, 404);
  return c.json(rec);
});

concepts.get("/:id/neighbors", async (c) => {
  const depth = Number.parseInt(c.req.query("depth") || "1", 10);
  const out = await getNeighbors(c.req.param("id"), Number.isFinite(depth) ? depth : 1, c.req.query("edge_type") || undefined);
  return c.json(out);
});

concepts.post("/", async (c) => {
  const body = (await c.req.json()) as Record<string, unknown>;
  const content = typeof body.content === "string" ? body.content.trim() : "";
  if (!content) return c.json({ error: "content is required" }, 400);
  const auth = getJwtAuthFromContext(c);
  const out = await writeConcept({
    content,
    summary: typeof body.summary === "string" ? body.summary : undefined,
    shape: typeof body.shape === "string" ? body.shape : undefined,
    source_type: typeof body.source_type === "string" ? body.source_type : undefined,
    org_id: auth?.orgId || "default",
    written_by: auth?.keyName,
    written_by_key: auth?.keyId,
  });
  return c.json(out, 201);
});

concepts.patch("/:id", async (c) => {
  const body = (await c.req.json()) as Record<string, unknown>;
  const out = await updateConcept(c.req.param("id"), {
    content: typeof body.content === "string" ? body.content : undefined,
    summary: typeof body.summary === "string" ? body.summary : undefined,
    shape: typeof body.shape === "string" ? body.shape : undefined,
  });
  if (!out) return c.json({ error: "Not found" }, 404);
  return c.json(out);
});

concepts.post("/:id/retire", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const out = await retireConcept(c.req.param("id"), typeof body.reason === "string" ? body.reason : undefined);
  return c.json(out);
});

concepts.post("/link", async (c) => {
  const body = (await c.req.json()) as Record<string, unknown>;
  const src = typeof body.source_id === "string" ? body.source_id : typeof body.from_concept === "string" ? body.from_concept : "";
  const dst = typeof body.target_id === "string" ? body.target_id : typeof body.to_concept === "string" ? body.to_concept : "";
  if (!src || !dst) return c.json({ error: "source_id and target_id are required" }, 400);
  const auth = getJwtAuthFromContext(c);
  const out = await linkConcepts({
    source_id: src,
    target_id: dst,
    edge_type: typeof body.edge_type === "string" ? body.edge_type : "related_to",
    reason: typeof body.reason === "string" ? body.reason : undefined,
    org_id: auth?.orgId || "default",
  });
  return c.json(out, 201);
});

concepts.delete("/:id", async (c) => {
  await deleteConcept(c.req.param("id"));
  return c.json({ deleted: true });
});
