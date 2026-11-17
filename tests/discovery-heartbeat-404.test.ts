/**
 * Discovery Client: heartbeat 404 re-registers in the same call
 *
 * Discovery keeps its vessel registry in memory. After a discovery restart a
 * heartbeat answers 404 ("must register first"). concept-db used to mark itself
 * unregistered and wait for the NEXT heartbeat tick to register again, so every
 * route to it 404'd for up to one heartbeat interval. A 404 now re-registers
 * within the heartbeat call. Any other failure (5xx, network error) keeps the
 * old behaviour: no register in this call, the next tick retries, so a discovery
 * that is down is not hit with a re-register per heartbeat.
 *
 * No register storm: a heartbeat-loop tick sends at most ONE /register (no retry
 * inside the tick) when discovery is down, and the register a 404 triggers is
 * sent once; if it fails, the next tick is the retry. Every vessel re-registering
 * with backoff retries at once after a discovery restart is what trips the
 * identity rate limit.
 *
 * A fake discovery stands in for `fetch`; backoff is set to 0 so no test sleeps.
 */

import { describe, test, expect, beforeEach, afterEach, spyOn } from 'bun:test';
import { DiscoveryClient } from '../src/services/discovery-client';
import { config } from '../src/config';

type Answer = { status: number; body?: unknown } | 'network-error' | 'hang';

/** A request discovery accepted and never answers: settles only when the caller aborts it. */
function hang(init?: RequestInit): Promise<Response> {
  return new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new Error('aborted')));
  });
}

interface Call {
  path: string;
  method: string;
}

/** A fake discovery: /register and /heartbeat answer from their queues, then succeed. */
function fakeDiscovery(calls: Call[], heartbeatAnswers: Answer[], registerAnswers: Answer[] = []) {
  return spyOn(globalThis, 'fetch').mockImplementation(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : (input as Request).url;
      const path = new URL(url).pathname;
      const method = (init?.method || 'GET').toUpperCase();
      calls.push({ path, method });
      if (path.endsWith('/register')) {
        const answer = registerAnswers.shift();
        if (answer === 'network-error') throw new TypeError('fetch failed');
        if (answer === 'hang') return hang(init);
        if (answer) return Response.json(answer.body ?? { error: 'unavailable' }, { status: answer.status });
        return Response.json({ success: true, vesselId: 'concept-db-test', expiresAt: Date.now() + 300_000 }, { status: 201 });
      }
      if (path.endsWith('/heartbeat')) {
        const answer = heartbeatAnswers.shift() ?? { status: 200, body: { success: true, nextHeartbeatMs: 120_000 } };
        if (answer === 'network-error') throw new TypeError('fetch failed');
        if (answer === 'hang') return hang(init);
        return Response.json(answer.body ?? { error: 'Vessel not found - must register first' }, { status: answer.status });
      }
      return Response.json({ error: 'not found' }, { status: 404 });
    },
  );
}

function resetSingleton() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (DiscoveryClient as any).instance = null;
}

describe('DiscoveryClient.heartbeat after discovery forgets the vessel', () => {
  let calls: Call[];
  let fetchSpy: ReturnType<typeof fakeDiscovery> | null = null;
  const saved = { ...config.discovery };

  beforeEach(() => {
    resetSingleton();
    calls = [];
    config.discovery.enabled = true;
    config.discovery.endpoint = 'http://discovery.test';
    config.discovery.retryAttempts = 3;
    config.discovery.retryBackoffMs = 0;
  });

  afterEach(() => {
    fetchSpy?.mockRestore();
    fetchSpy = null;
    Object.assign(config.discovery, saved);
    resetSingleton();
  });

  /** A client registered with the fake; `registerAnswers` then answer the registers that follow. */
  async function registeredClient(heartbeatAnswers: Answer[], registerAnswers: Answer[] = []): Promise<DiscoveryClient> {
    const later: Answer[] = [];
    fetchSpy = fakeDiscovery(calls, heartbeatAnswers, later);
    const client = DiscoveryClient.getInstance();
    expect(await client.register()).toBe(true);
    later.push(...registerAnswers);
    calls.length = 0;
    return client;
  }

  const registers = (): number => calls.filter((c) => c.path === '/register').length;

  test('a heartbeat 404 sends /register within the same heartbeat call', async () => {
    const client = await registeredClient([{ status: 404 }]);

    const ok = await client.heartbeat();

    // One heartbeat (a 404 is an answer, not retried), then the register, both inside this call.
    expect(calls.map((c) => c.path)).toEqual(['/heartbeat', '/register']);
    expect(ok).toBe(true);
    expect(client.isRegistered()).toBe(true);

    // The next heartbeat is an ordinary one: no further register.
    calls.length = 0;
    expect(await client.heartbeat()).toBe(true);
    expect(calls.map((c) => c.path)).toEqual(['/heartbeat']);
  });

  test('a heartbeat 5xx does not register in that call; the next tick does', async () => {
    const client = await registeredClient([{ status: 503 }, { status: 503 }, { status: 503 }, { status: 503 }]);

    const ok = await client.heartbeat();

    expect(ok).toBe(false);
    expect(calls.some((c) => c.path === '/register')).toBe(false);
    expect(calls.filter((c) => c.path === '/heartbeat').length).toBe(4); // retried as before
    expect(client.isRegistered()).toBe(false);
  });

  test('a heartbeat network error does not register in that call', async () => {
    const client = await registeredClient(['network-error', 'network-error', 'network-error', 'network-error']);

    const ok = await client.heartbeat();

    expect(ok).toBe(false);
    expect(calls.some((c) => c.path === '/register')).toBe(false);
    expect(client.isRegistered()).toBe(false);
  });

  test('a 404 whose register fails sends one /register in that call; the next tick sends one more', async () => {
    const client = await registeredClient([{ status: 404 }], [{ status: 503 }, { status: 503 }, { status: 503 }, { status: 503 }]);

    expect(await client.heartbeat()).toBe(false);
    expect(registers()).toBe(1);
    expect(client.isRegistered()).toBe(false);

    calls.length = 0;
    await client.tick();
    expect(registers()).toBe(1);
    expect(calls.some((c) => c.path === '/heartbeat')).toBe(false);
  });

  test('while discovery refuses connections, each tick sends at most one /register', async () => {
    const client = await registeredClient(['network-error', 'network-error', 'network-error', 'network-error'],
      ['network-error', 'network-error', 'network-error', 'network-error', 'network-error', 'network-error', 'network-error', 'network-error']);
    await client.heartbeat();
    expect(client.isRegistered()).toBe(false);

    for (let i = 0; i < 2; i++) {
      calls.length = 0;
      await client.tick();
      expect(registers()).toBe(1);
      expect(client.isRegistered()).toBe(false);
    }
  });

  test('while discovery answers 5xx, a tick sends one /register, and registers once it answers', async () => {
    const client = await registeredClient([{ status: 503 }, { status: 503 }, { status: 503 }, { status: 503 }],
      [{ status: 502 }]);
    await client.heartbeat();

    calls.length = 0;
    await client.tick();
    expect(registers()).toBe(1);
    expect(client.isRegistered()).toBe(false);

    // Discovery is back: the next tick registers.
    calls.length = 0;
    await client.tick();
    expect(registers()).toBe(1);
    expect(client.isRegistered()).toBe(true);
  });

  test('a 404 is not retried on the heartbeat only: the startup register still retries it', async () => {
    const later: Answer[] = [{ status: 404 }];
    fetchSpy = fakeDiscovery(calls, [], later);
    const client = DiscoveryClient.getInstance();

    expect(await client.register()).toBe(true);
    expect(registers()).toBe(2);
  });

  test('while a tick is in flight against a discovery that never answers, the next tick sends nothing', async () => {
    config.discovery.retryAttempts = 0;
    config.discovery.requestTimeoutMs = 300;
    fetchSpy = fakeDiscovery(calls, [], ['hang']);
    const client = DiscoveryClient.getInstance();

    const first = client.tick();
    while (calls.length === 0) await Bun.sleep(1);
    await client.tick();
    expect(calls.length).toBe(1);

    await first;
  });

  test('a hung request is aborted by the request timeout, and the next tick proceeds', async () => {
    config.discovery.retryAttempts = 0;
    config.discovery.requestTimeoutMs = 50;
    fetchSpy = fakeDiscovery(calls, [], ['hang']);
    const client = DiscoveryClient.getInstance();

    await client.tick();
    expect(client.isRegistered()).toBe(false);
    expect(registers()).toBe(1);

    await client.tick();
    expect(registers()).toBe(2);
    expect(client.isRegistered()).toBe(true);
  });
});
