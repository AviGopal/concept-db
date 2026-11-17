/**
 * The heartbeat bound: one discovery call fits inside one heartbeat interval
 *
 * The heartbeat loop runs one tick at a time (a tick in flight makes the next
 * return at once), so a call that can outlast the interval silently skips
 * ticks. With the default config, the worst case of one call (every attempt
 * hitting the request timeout, plus every backoff between attempts) must stay
 * under the default heartbeat interval.
 *
 * Read from loadConfig() with the discovery env names removed, so the test
 * holds the defaults whatever the shell carries.
 */

import { describe, test, expect } from 'bun:test';
import { loadConfig } from '../src/config';

const DISCOVERY_ENV = ['DISCOVERY_HEARTBEAT_INTERVAL_MS', 'DISCOVERY_RETRY_ATTEMPTS', 'DISCOVERY_RETRY_BACKOFF_MS'];

function defaultDiscoveryConfig() {
  const saved = DISCOVERY_ENV.map((k) => [k, process.env[k]] as const);
  for (const k of DISCOVERY_ENV) delete process.env[k];
  try {
    return loadConfig().discovery;
  } finally {
    for (const [k, v] of saved) if (v !== undefined) process.env[k] = v;
  }
}

describe('discovery heartbeat bound (defaults)', () => {
  test('(retryAttempts + 1) x requestTimeoutMs + total backoff < heartbeatIntervalMs', () => {
    const d = defaultDiscoveryConfig();

    // Backoff formula, not exported: src/services/discovery-client.ts:411 (retryRequest),
    // `config.discovery.retryBackoffMs * Math.pow(2, attempt)`, slept after each
    // failed attempt except the last (attempt = 0 .. retryAttempts - 1).
    let backoff = 0;
    for (let attempt = 0; attempt < d.retryAttempts; attempt++) backoff += d.retryBackoffMs * Math.pow(2, attempt);

    const worstCall = (d.retryAttempts + 1) * d.requestTimeoutMs + backoff;
    expect(worstCall).toBeLessThan(d.heartbeatIntervalMs);
  });
});
