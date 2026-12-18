import { createHash, timingSafeEqual } from "node:crypto";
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

export type AuthFetch = (url: string, init: RequestInit) => Promise<Response>;

type ValidationResult =
  | { status: "valid"; ctx: JwtAuthContext }
  | { status: "rejected" }
  | { status: "undecided" };

const PUBLIC_EXACT = new Set(["/health", "/", "/mcp/tools"]);
const TTL_MS = 60_000;
const GRACE_MS = 600_000;
const MAX_ENTRIES = 256;

const cache = new Map<string, { ctx: JwtAuthContext; at: number }>();
const inFlight = new Map<string, Promise<ValidationResult>>();

let authFetch: AuthFetch = (url, init) => fetch(url, init);
let nowFn: () => number = () => Date.now();

export function __resetJwtAuthForTests(): void {
  cache.clear();
  inFlight.clear();
}

export function __setJwtAuthFetchForTests(fn: AuthFetch | null): void {
  authFetch = fn ?? ((url, init) => fetch(url, init));
}

export function __setJwtAuthClockForTests(fn: (() => number) | null): void {
  nowFn = fn ?? (() => Date.now());
}

export function isPublicPath(path: string, method = "GET"): boolean {
  if (PUBLIC_EXACT.has(path)) return true;
  if (method === "GET" && path.startsWith("/mcp/tools/")) return true;
  return false;
}

function sha256Buf(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function isNodeSelfKey(key: string): boolean {
  const own = config.metabob.apiKey;
  if (!own || !key) return false;
  return timingSafeEqual(sha256Buf(key), sha256Buf(own));
}

function cacheKey(base: string, authHeader: string, audience: string | undefined): string {
  return createHash("sha256")
    .update(base)
    .update("\0")
    .update(authHeader)
    .update("\0")
    .update(audience ?? "")
    .digest("hex");
}

function remember(key: string, ctx: JwtAuthContext, now: number): void {
  for (const [k, entry] of cache) {
    if (now - entry.at >= GRACE_MS) cache.delete(k);
  }
  cache.delete(key);
  cache.set(key, { ctx, at: now });
  while (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function isUndecidedStatus(status: number): boolean {
  return status >= 500 || status === 429 || status === 408;
}

function parseIdentityResponse(raw: unknown, isBearer: boolean): JwtAuthContext | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Record<string, unknown>;
  const nested = d.data && typeof d.data === "object" ? (d.data as Record<string, unknown>) : null;
  if (nested) {
    if (d.success === false || nested.authenticated !== true) return null;
    return {
      orgId: typeof nested.org_id === "string" ? nested.org_id : typeof nested.orgId === "string" ? nested.orgId : "default",
      userId: typeof nested.user_id === "string" ? nested.user_id : typeof nested.userId === "string" ? nested.userId : undefined,
      role: typeof nested.role === "string" ? nested.role : "member",
      authType: isBearer ? "jwt" : "apikey",
      keyId: typeof nested.key_id === "string" ? nested.key_id : typeof nested.keyId === "string" ? nested.keyId : undefined,
      keyName: typeof nested.name === "string" ? nested.name : undefined,
      scopes: Array.isArray(nested.scopes) ? nested.scopes.map(String) : undefined,
    };
  }
  if (d.valid !== true) return null;
  return {
    orgId: typeof d.org_id === "string" ? d.org_id : typeof d.orgId === "string" ? d.orgId : "default",
    userId: typeof d.user_id === "string" ? d.user_id : typeof d.userId === "string" ? d.userId : undefined,
    role: typeof d.role === "string" ? d.role : "member",
    authType: isBearer ? "jwt" : "apikey",
    keyId: typeof d.key_id === "string" ? d.key_id : typeof d.keyId === "string" ? d.keyId : undefined,
    keyName: typeof d.name === "string" ? d.name : undefined,
    scopes: Array.isArray(d.scopes) ? d.scopes.map(String) : undefined,
  };
}

async function validateCredential(
  authHeader: string,
  isBearer: boolean,
  audience: string | undefined,
): Promise<ValidationResult> {
  const base = config.metabob.identityEndpoint.replace(/\/$/, "");
  if (!base) return { status: "undecided" };
  const now = nowFn();
  const key = cacheKey(base, authHeader, audience);
  let cached = cache.get(key);
  if (cached && now - cached.at >= GRACE_MS) {
    cache.delete(key);
    cached = undefined;
  }
  if (cached && now - cached.at < TTL_MS) {
    return { status: "valid", ctx: cached.ctx };
  }
  const existing = inFlight.get(key);
  if (existing) return existing;

  const graceCtx = cached?.ctx;
  const flight = (async (): Promise<ValidationResult> => {
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Authorization: authHeader,
        ...(audience ? { "X-Auth-Audience": audience } : {}),
      };
      const r = await authFetch(`${base}/v1/auth/resolve`, {
        method: "POST",
        headers,
        body: "{}",
        signal: AbortSignal.timeout(5000),
      });
      if (r.status === 401 || r.status === 403) {
        cache.delete(key);
        return { status: "rejected" };
      }
      if (isUndecidedStatus(r.status)) {
        return graceCtx ? { status: "valid", ctx: graceCtx } : { status: "undecided" };
      }
      if (!r.ok) {
        cache.delete(key);
        return { status: "rejected" };
      }
      const ctx = parseIdentityResponse(await r.json().catch(() => null), isBearer);
      if (!ctx) {
        cache.delete(key);
        return { status: "rejected" };
      }
      remember(key, ctx, nowFn());
      return { status: "valid", ctx };
    } catch {
      return graceCtx ? { status: "valid", ctx: graceCtx } : { status: "undecided" };
    }
  })().finally(() => {
    inFlight.delete(key);
  });

  inFlight.set(key, flight);
  return flight;
}

export async function jwtAuthMiddleware(c: Context, next: Next): Promise<Response | void> {
  const authHeader = (c.req.header("Authorization") || "").trim();
  const audience = c.req.header("X-Auth-Audience")?.trim() || undefined;
  const mustAuth = config.auth.requireAuth && !isPublicPath(c.req.path, c.req.method);

  if (authHeader.startsWith("ApiKey ")) {
    const key = authHeader.slice(7).trim();
    if (isNodeSelfKey(key)) {
      c.set("jwtAuth", { orgId: "default", role: "admin", authType: "apikey", keyName: "node-self" } satisfies JwtAuthContext);
    } else if (!key) {
      if (mustAuth) return c.json({ error: "INVALID_AUTH" }, 401);
    } else {
      const res = await validateCredential(authHeader, false, audience);
      if (res.status === "valid") c.set("jwtAuth", res.ctx);
      else if (mustAuth) {
        return res.status === "undecided"
          ? c.json({ error: "IDENTITY_UNAVAILABLE" }, 503)
          : c.json({ error: "INVALID_AUTH" }, 401);
      }
    }
  } else if (authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (!token) {
      if (mustAuth) return c.json({ error: "INVALID_AUTH" }, 401);
    } else {
      const res = await validateCredential(authHeader, true, audience);
      if (res.status === "valid") c.set("jwtAuth", res.ctx);
      else if (mustAuth) {
        return res.status === "undecided"
          ? c.json({ error: "IDENTITY_UNAVAILABLE" }, 503)
          : c.json({ error: "INVALID_AUTH" }, 401);
      }
    }
  } else if (mustAuth) {
    return c.json({ error: "MISSING_AUTH" }, 401);
  }
  await next();
}

export function getJwtAuthFromContext(c: Context): JwtAuthContext | undefined {
  return c.get("jwtAuth") as JwtAuthContext | undefined;
}
