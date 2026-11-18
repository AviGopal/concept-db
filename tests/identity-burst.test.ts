/**
 * A burst of requests carrying one key asks identity once (src/middleware/identity-ask.ts
 * through jwtAuth's validateApiKey): a yes is kept 30 s for reads, a write asks afresh (a key
 * revoked between two writes is refused on the second), a no is kept 5 s, a 429 or no answer at
 * all is shared only by the requests in flight, and two keys never share an answer. Identity answers slowly
 * here, so concurrent requests overlap. Every outbound call is captured; nothing leaves
 * the process.
 */

import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'bun:test';
import { Hono } from 'hono';

const PRIMARY = 'http://identity-burst.test:8080';
const SLOW_MS = 100;

type Mode = 'accept' | 'reject-body' | 'reject-401' | 'reject-403' | 'throttle' | 'down';
let mode: Mode = 'accept';
let asked: string[] = [];

const originalFetch = globalThis.fetch;
async function identity(url: string | URL | Request, init?: RequestInit): Promise<Response> {
  const u = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
  if (!u.startsWith(PRIMARY)) return new Response('not here', { status: 404 });
  const key = JSON.parse(String(init?.body ?? '{}'))?.impulse?.pointer?.apiKey;
  asked.push(String(key));
  await Bun.sleep(SLOW_MS);
  switch (mode) {
    case 'accept':
      return new Response(JSON.stringify({ success: true, data: { authenticated: true, orgId: 'org-burst', keyId: `kid-${key}` } }), { status: 200 });
    case 'reject-body':
      return new Response(JSON.stringify({ success: true, data: { authenticated: false, reason: 'unknown key' } }), { status: 200 });
    case 'reject-401':
      return new Response(JSON.stringify({ success: false }), { status: 401 });
    case 'reject-403':
      return new Response(JSON.stringify({ success: false }), { status: 403 });
    case 'throttle':
      return new Response('rate limited', { status: 429 });
    case 'down':
      throw new TypeError('fetch failed');
  }
}

let app: Hono;
let forget: () => void;
let config: { auth: { requireAuth: boolean }; metabob: { identityEndpoint: string } };
let savedEndpoint = '';
let savedRequire = true;

beforeAll(async () => {
  globalThis.fetch = identity as typeof fetch;
  const mw = await import('../src/middleware/jwtAuth');
  forget = mw.forgetIdentityAnswers ?? (() => {}); // the parent keeps nothing, so has nothing to forget
  config = (await import('../src/config')).config as unknown as typeof config;
  savedEndpoint = config.metabob.identityEndpoint;
  savedRequire = config.auth.requireAuth;
  config.metabob.identityEndpoint = PRIMARY;
  app = new Hono();
  app.use('*', mw.jwtAuthMiddleware);
  app.get('/probe', (c) => c.json({ keyId: mw.getJwtAuthFromContext(c)?.keyId ?? null }));
  app.post('/probe', (c) => c.json({ keyId: mw.getJwtAuthFromContext(c)?.keyId ?? null }));
  // the impulse route reads the body itself after auth: it must still get the body as sent
  // (impulses.ts's edge guard reads a clone of the raw request, as this does, so a middleware that consumed the body
  // would leave it nothing)
  app.post('/v2/impulses/resolve', async (c) => {
    const body = (await c.req.raw.clone().json().catch(() => null)) as { impulse?: { pointer?: { type?: string } } } | null;
    return c.json({ keyId: mw.getJwtAuthFromContext(c)?.keyId ?? null, type: body?.impulse?.pointer?.type ?? null });
  });
});

afterAll(() => {
  globalThis.fetch = originalFetch;
  config.metabob.identityEndpoint = savedEndpoint;
  config.auth.requireAuth = savedRequire;
  forget();
});

beforeEach(() => {
  forget();
  asked = [];
  mode = 'accept';
  config.auth.requireAuth = true;
});

const probe = async (key: string) => {
  const res = await app.request('/probe', { headers: { Authorization: `ApiKey ${key}` } });
  return { status: res.status, keyId: res.status === 200 ? ((await res.json()) as { keyId: string | null }).keyId : null };
};
const burst = (n: number, key: string) => Promise.all(Array.from({ length: n }, () => probe(key)));
const write = async (key: string) => (await app.request('/probe', { method: 'POST', headers: { Authorization: `ApiKey ${key}` } })).status;
const resolve = async (key: string, body: string) => {
  const res = await app.request('/v2/impulses/resolve', { method: 'POST', headers: { Authorization: `ApiKey ${key}`, 'Content-Type': 'application/json' }, body });
  return { status: res.status, ...(res.status === 200 ? ((await res.json()) as { keyId: string | null; type: string | null }) : {}) };
};
const shape = (type: string) => JSON.stringify({ impulse: { type: 'impulse', pointer: { type } } });

describe('a burst of requests with one key asks identity once', () => {
  test('[MUST-FAIL] an accepted key: one ask for the burst, every request authenticated; a request just after asks nothing', async () => {
    const got = await burst(20, 'key-yes');
    expect(new Set(got.map((g) => `${g.status}:${g.keyId}`))).toEqual(new Set(['200:kid-key-yes']));
    expect((await probe('key-yes')).status).toBe(200);
    expect(asked).toEqual(['key-yes']);
  });

  for (const m of ['reject-body', 'reject-401', 'reject-403'] as const) {
    test(`[MUST-FAIL] a refused key (${m}): one ask for the burst, every request refused; a request just after asks nothing`, async () => {
      mode = m;
      const got = await burst(10, `key-${m}`);
      expect(new Set(got.map((g) => g.status))).toEqual(new Set([401]));
      expect((await probe(`key-${m}`)).status).toBe(401);
      expect(asked).toEqual([`key-${m}`]);
    });
  }

  test('[MUST-FAIL] a 429 is shared by the requests in flight only: the next request asks again', async () => {
    mode = 'throttle';
    const got = await burst(10, 'key-throttled');
    expect(new Set(got.map((g) => g.status))).toEqual(new Set([401]));
    expect(asked).toEqual(['key-throttled']);
    mode = 'accept';
    expect(await probe('key-throttled')).toEqual({ status: 200, keyId: 'kid-key-throttled' });
    expect(asked).toEqual(['key-throttled', 'key-throttled']);
  });

  test('[MUST-FAIL] no answer at all (the fetch throws) is shared by the requests in flight only: the next request asks again', async () => {
    mode = 'down';
    const got = await burst(10, 'key-down');
    expect(new Set(got.map((g) => g.status))).toEqual(new Set([401]));
    expect(asked).toEqual(['key-down']);
    mode = 'accept';
    expect(await probe('key-down')).toEqual({ status: 200, keyId: 'kid-key-down' });
    expect(asked).toEqual(['key-down', 'key-down']);
  });

  test('[MUST-FAIL] a key revoked between two writes 1 s apart is refused on the second; reads may still ride the kept yes', async () => {
    expect(await write('key-revoked')).toBe(200);
    expect((await probe('key-revoked')).status).toBe(200); // a read rides the yes the write just got
    expect(asked).toEqual(['key-revoked']);
    await Bun.sleep(1_000);
    mode = 'reject-401'; // identity revokes the key
    expect((await probe('key-revoked')).status).toBe(200); // a read within 30 s still rides the kept yes
    expect(await write('key-revoked')).toBe(401); // a write asks afresh, and is refused
    expect(asked).toEqual(['key-revoked', 'key-revoked']);
  });

  test('[MUST-FAIL] a burst of writes asks once, and a write after it asks afresh', async () => {
    expect(new Set(await Promise.all(Array.from({ length: 5 }, () => write('key-writes'))))).toEqual(new Set([200]));
    expect(asked).toEqual(['key-writes']);
    expect(await write('key-writes')).toBe(200);
    expect(asked).toEqual(['key-writes', 'key-writes']);
  });

  test('[MUST-FAIL] an impulse resolve of a read shape rides a kept yes; of a write shape, or an unreadable body, asks afresh; the route gets its body', async () => {
    expect(await resolve('key-imp', shape('conceptSearch'))).toEqual({ status: 200, keyId: 'kid-key-imp', type: 'conceptSearch' });
    expect(await resolve('key-imp', shape('conceptSearch'))).toEqual({ status: 200, keyId: 'kid-key-imp', type: 'conceptSearch' });
    expect(asked).toEqual(['key-imp']);
    expect(await resolve('key-imp', shape('concept_write'))).toEqual({ status: 200, keyId: 'kid-key-imp', type: 'concept_write' });
    expect(await resolve('key-imp', shape('impulseSignatureConcept'))).toEqual({ status: 200, keyId: 'kid-key-imp', type: 'impulseSignatureConcept' });
    expect(await resolve('key-imp', '{not json')).toMatchObject({ status: 200, keyId: 'kid-key-imp' });
    expect(asked).toEqual(['key-imp', 'key-imp', 'key-imp', 'key-imp']);
  });
  test('[MUST-FAIL] a resolve whose body is a bare pointer of a read shape rides a kept yes, as one wrapped in an impulse does', async () => {
    expect(await resolve('key-bare', shape('conceptSearch'))).toMatchObject({ status: 200, keyId: 'kid-key-bare' });
    expect((await resolve('key-bare', JSON.stringify({ pointer: { type: 'conceptSearch' } }))).status).toBe(200);
    expect(asked).toEqual(['key-bare']);
  });
  test('[MUST-FAIL] a HEAD reads, as a GET does: it rides a kept yes', async () => {
    expect((await probe('key-head')).status).toBe(200);
    expect((await app.request('/probe', { method: 'HEAD', headers: { Authorization: 'ApiKey key-head' } })).status).toBe(200);
    expect(asked).toEqual(['key-head']);
  });

  test('[MUST-FAIL] two keys never share an ask or an answer', async () => {
    const [a, b] = await Promise.all([burst(5, 'key-a'), burst(5, 'key-b')]);
    expect(new Set(a.map((g) => g.keyId))).toEqual(new Set(['kid-key-a']));
    expect(new Set(b.map((g) => g.keyId))).toEqual(new Set(['kid-key-b']));
    expect([...asked].sort()).toEqual(['key-a', 'key-b']);
  });
});
