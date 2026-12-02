import type { Context, Next } from "hono";
import { config } from "../config";

export interface JwtAuthContext {
  orgId: string;
  userId?: string;
  role?: string;
  authType: "apikey" | "jwt" | "anonymous";
  keyId?: string;
  keyName?: string;
  scopes?: string[];
}

const PUBLIC_EXACT = new Set(["/health", "/", "/mcp/tools"]);

export function isPublicPath(path: string, method = "GET"): boolean {
  if (PUBLIC_EXACT.has(path)) return true;
  if (method === "GET" && path.startsWith("/mcp/tools/")) return true;
  return false;
}

async function validateApiKey(key: string): Promise<JwtAuthContext | null> {
  if (config.metabob.apiKey && key === config.metabob.apiKey) {
    return { orgId: "default", role: "admin", authType: "apikey", keyName: "node-self" };
  }
  try {
    const r = await fetch(`${config.metabob.identityEndpoint}/validate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `ApiKey ${key}` },
      body: JSON.stringify({ apiKey: key }),
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return null;
    const d = (await r.json()) as Record<string, unknown>;
    if (d.valid === false) return null;
    return {
      orgId: typeof d.org_id === "string" ? d.org_id : typeof d.orgId === "string" ? d.orgId : "default",
      userId: typeof d.user_id === "string" ? d.user_id : undefined,
      role: typeof d.role === "string" ? d.role : "member",
      authType: "apikey",
      keyId: typeof d.key_id === "string" ? d.key_id : undefined,
      keyName: typeof d.name === "string" ? d.name : undefined,
      scopes: Array.isArray(d.scopes) ? d.scopes.map(String) : undefined,
    };
  } catch {
    return null;
  }
}

export async function jwtAuthMiddleware(c: Context, next: Next): Promise<Response | void> {
  const authHeader = c.req.header("Authorization") || "";
  if (authHeader.startsWith("ApiKey ")) {
    const ctx = await validateApiKey(authHeader.slice(7).trim());
    if (ctx) c.set("jwtAuth", ctx);
    else if (config.auth.requireAuth && !isPublicPath(c.req.path, c.req.method)) {
      return c.json({ error: "INVALID_AUTH" }, 401);
    }
  } else if (authHeader.startsWith("Bearer ")) {
    c.set("jwtAuth", { orgId: "default", role: "member", authType: "jwt" } satisfies JwtAuthContext);
  } else if (config.auth.requireAuth && !isPublicPath(c.req.path, c.req.method)) {
    return c.json({ error: "MISSING_AUTH" }, 401);
  }
  await next();
}

export function getJwtAuthFromContext(c: Context): JwtAuthContext | undefined {
  return c.get("jwtAuth") as JwtAuthContext | undefined;
}
