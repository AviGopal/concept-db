import { Surreal } from "surrealdb";
import { config } from "../config";
import { logger } from "../utils/logger";

const AUTH_ERRORS = ["token has expired", "IAM error", "Not enough permissions", "Authentication failed"];

export function isRetryableConflictError(err: unknown): boolean {
  const m = (err as Error)?.message ?? String(err ?? "");
  return /read or write conflict/i.test(m) || /transaction can be retried/i.test(m);
}

function isAuthExpiryError(err: unknown): boolean {
  const m = (err as Error)?.message ?? "";
  return AUTH_ERRORS.some((f) => m.includes(f));
}

class Semaphore {
  private slots: number;
  private waiters: Array<() => void> = [];
  constructor(max: number) { this.slots = Number.isFinite(max) && max > 0 ? max : 16; }
  async acquire(): Promise<void> {
    if (this.slots > 0) { this.slots--; return; }
    await new Promise<void>((r) => this.waiters.push(r));
  }
  release(): void {
    const next = this.waiters.shift();
    if (next) next(); else this.slots++;
  }
}

const sem = new Semaphore(Number(process.env.SURREAL_MAX_CONCURRENT_QUERIES ?? 16));

class SurrealDBClient {
  private db: Surreal | null = null;
  private connecting: Promise<void> | null = null;
  private hasCreds = false;

  async connect(): Promise<void> {
    if (this.db) return;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      const db = new Surreal();
      await db.connect(config.surrealdb.url);
      const u = config.surrealdb.username.trim();
      const p = config.surrealdb.password.trim();
      this.hasCreds = u !== "" && p !== "" && u.toUpperCase() !== "NONE" && p.toUpperCase() !== "NONE";
      if (this.hasCreds) await db.signin({ username: u, password: p });
      await db.use({ namespace: config.surrealdb.namespace, database: config.surrealdb.database });
      this.db = db;
      logger.info("Connected to SurrealDB", { url: config.surrealdb.url, ns: config.surrealdb.namespace, db: config.surrealdb.database });
    })();
    try { await this.connecting; } finally { this.connecting = null; }
  }

  private async reconnect(): Promise<void> {
    if (this.db) { try { await this.db.close(); } catch { /* ignore */ } this.db = null; }
    await this.connect();
  }

  async query<T = unknown>(sql: string, vars?: Record<string, unknown>): Promise<T[]> {
    await sem.acquire();
    try {
      await this.connect();
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          return (await this.db!.query(sql, vars)) as T[];
        } catch (err) {
          if (attempt === 0 && isAuthExpiryError(err)) { await this.reconnect(); continue; }
          if (attempt < 2 && isRetryableConflictError(err)) { await Bun.sleep(40 * (attempt + 1)); continue; }
          throw err;
        }
      }
      return [];
    } finally { sem.release(); }
  }

  async close(): Promise<void> {
    if (this.db) { try { await this.db.close(); } catch { /* ignore */ } this.db = null; }
  }
}

export const surrealDB = new SurrealDBClient();
