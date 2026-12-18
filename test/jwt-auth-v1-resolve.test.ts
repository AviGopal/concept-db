import { afterEach, describe, expect, test } from "bun:test";
import { config, loadConfig } from "../src/config";
import { app } from "../src/index";
import {
  __resetJwtAuthForTests,
  __setJwtAuthClockForTests,
  __setJwtAuthFetchForTests,
} from "../src/middleware/jwtAuth";

const BAD_LIMIT_BODY = JSON.stringify({ pointer: { type: "conceptSearch", limit: 0 } });

afterEach(() => {
  __setJwtAuthFetchForTests(null);
  __setJwtAuthClockForTests(null);
  __resetJwtAuthForTests();
  config.auth.requireAuth = true;
});

describe("concept-db config and /v1/auth/resolve middleware", () => {
  test("[MUST-FAIL] loadConfig defaults host to 0.0.0.0 and requireAuth to true when unset", () => {
    const prevHost = process.env.HOST;
    const prevAuth = process.env.REQUIRE_AUTH;
    try {
      delete process.env.HOST;
      delete process.env.REQUIRE_AUTH;
      const loaded = loadConfig();
      expect(loaded.host).toBe("0.0.0.0");
      expect(loaded.auth.requireAuth).toBe(true);
    } finally {
      if (prevHost === undefined) delete process.env.HOST;
      else process.env.HOST = prevHost;
      if (prevAuth === undefined) delete process.env.REQUIRE_AUTH;
      else process.env.REQUIRE_AUTH = prevAuth;
    }
  });

  test("[MUST-FAIL] validates ApiKey via POST /v1/auth/resolve and caches positive hits", async () => {
    let calls = 0;
    const seen: Array<{ url: string; auth: string | null }> = [];
    __setJwtAuthFetchForTests(async (url, init) => {
      calls += 1;
      const headers = new Headers(init.headers);
      seen.push({ url, auth: headers.get("Authorization") });
      return new Response(JSON.stringify({ valid: true, org_id: "organizations:substrate", key_id: "k1", name: "cockpit" }), { status: 200 });
    });

    const r1 = await app.request("/v2/impulses/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "ApiKey mb-cockpit-valid" },
      body: BAD_LIMIT_BODY,
    });
    const r2 = await app.request("/v2/impulses/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "ApiKey mb-cockpit-valid" },
      body: BAD_LIMIT_BODY,
    });

    expect(r1.status).toBe(400);
    expect(r2.status).toBe(400);
    expect(calls).toBe(1);
    expect(seen[0]?.url.endsWith("/v1/auth/resolve")).toBe(true);
    expect(seen[0]?.auth).toBe("ApiKey mb-cockpit-valid");
  });

  test("[MUST-FAIL] validates Bearer OBO tokens with X-Auth-Audience via /v1/auth/resolve and rejects unverified Bearer", async () => {
    const audiences: Array<string | null> = [];
    __setJwtAuthFetchForTests(async (url, init) => {
      const headers = new Headers(init.headers);
      audiences.push(headers.get("X-Auth-Audience"));
      if (headers.get("Authorization") === "Bearer valid-obo-token") {
        expect(url.endsWith("/v1/auth/resolve")).toBe(true);
        return new Response(JSON.stringify({ success: true, data: { authenticated: true, orgId: "organizations:substrate", keyId: "k2" } }), { status: 200 });
      }
      return new Response(JSON.stringify({ valid: false }), { status: 401 });
    });

    const okRes = await app.request("/v2/impulses/resolve", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer valid-obo-token",
        "X-Auth-Audience": "12D3KooWpeer/conceptSearch",
      },
      body: BAD_LIMIT_BODY,
    });
    expect(okRes.status).toBe(400);
    expect(audiences[0]).toBe("12D3KooWpeer/conceptSearch");

    const badRes = await app.request("/v2/impulses/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer forged-token" },
      body: BAD_LIMIT_BODY,
    });
    expect(badRes.status).toBe(401);
    expect(await badRes.json()).toEqual({ error: "INVALID_AUTH" });
  });

  test("[MUST-FAIL] returns 503 IDENTITY_UNAVAILABLE on 429 without cache and serves grace after TTL expiry", async () => {
    let now = 1_000_000;
    let statusToReturn = 429;
    __setJwtAuthClockForTests(() => now);
    __setJwtAuthFetchForTests(async () => {
      if (statusToReturn === 200) {
        return new Response(JSON.stringify({ valid: true, org_id: "organizations:substrate" }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "rate limited" }), { status: statusToReturn });
    });

    const cold429 = await app.request("/v2/impulses/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "ApiKey mb-cold-key" },
      body: BAD_LIMIT_BODY,
    });
    expect(cold429.status).toBe(503);
    expect(await cold429.json()).toEqual({ error: "IDENTITY_UNAVAILABLE" });

    statusToReturn = 200;
    const warmOk = await app.request("/v2/impulses/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "ApiKey mb-warm-key" },
      body: BAD_LIMIT_BODY,
    });
    expect(warmOk.status).toBe(400);

    // Advance past 60s TTL, still within 600s grace
    now += 120_000;
    statusToReturn = 429;
    const graceOk = await app.request("/v2/impulses/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "ApiKey mb-warm-key" },
      body: BAD_LIMIT_BODY,
    });
    expect(graceOk.status).toBe(400);
  });

  test("rejects missing auth and invalid ApiKey when requireAuth is true", async () => {
    __setJwtAuthFetchForTests(async () => new Response(JSON.stringify({ valid: false }), { status: 401 }));

    const missing = await app.request("/v2/impulses/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: BAD_LIMIT_BODY,
    });
    expect(missing.status).toBe(401);
    expect(await missing.json()).toEqual({ error: "MISSING_AUTH" });

    const invalid = await app.request("/v2/impulses/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "ApiKey mb-bad" },
      body: BAD_LIMIT_BODY,
    });
    expect(invalid.status).toBe(401);
    expect(await invalid.json()).toEqual({ error: "INVALID_AUTH" });
  });
});
