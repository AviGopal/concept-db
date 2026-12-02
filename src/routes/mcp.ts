import { Hono } from "hono";
import { conceptTools, getToolByName } from "../tools/definitions";
import { handleToolCall } from "../tools/handler";
import { getJwtAuthFromContext } from "../middleware/jwtAuth";

export const mcp = new Hono();

mcp.get("/tools", (c) => c.json({ tools: conceptTools }));
mcp.get("/tools/:name", (c) => {
  const t = getToolByName(c.req.param("name"));
  return t ? c.json(t) : c.json({ error: "Tool not found" }, 404);
});
mcp.post("/tools/call", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { tool?: string; arguments?: Record<string, unknown> } | null;
  if (!body?.tool) return c.json({ error: "tool is required" }, 400);
  const auth = getJwtAuthFromContext(c);
  const out = await handleToolCall(body.tool, body.arguments ?? {}, auth?.orgId || "default");
  return c.json({ result: out });
});
