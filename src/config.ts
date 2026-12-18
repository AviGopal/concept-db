export interface Config {
  port: number;
  host: string;
  surrealdb: {
    url: string;
    namespace: string;
    database: string;
    username: string;
    password: string;
  };
  metabob: {
    apiKey: string;
    identityEndpoint: string;
  };
  discovery: {
    enabled: boolean;
    endpoint: string;
    vesselId: string;
    vesselName: string;
    heartbeatIntervalMs: number;
    retryAttempts: number;
    retryBackoffMs: number;
    shapes: string[];
  };
  auth: { requireAuth: boolean };
  logLevel: "debug" | "info" | "warn" | "error";
  logFormat: "json" | "text";
  cors: { origins: string[] };
  environment?: string;
}

function parseEnvInt(key: string, fallback: number): number {
  const v = process.env[key];
  if (!v) return fallback;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

function parseEnvBool(key: string, fallback: boolean): boolean {
  const v = process.env[key];
  if (!v) return fallback;
  return v.toLowerCase() === "true" || v === "1";
}

function resolveNamespace(ns: string | undefined): string {
  if (!ns) {
    if (process.env.NODE_ENV === "test" || process.env.BUN_ENV === "test") return "test-namespace";
    return "activity-system";
  }
  return ns;
}

export const CORE_SHAPES: readonly string[] = [
  "conceptSearch",
  "conceptNeighbors",
  "concept_write",
  "concept_create_write",
  "conceptLink_write",
  "concept_link_write",
  "concept_retire_write",
];

export function loadConfig(): Config {
  const vesselId = process.env.VESSEL_ID || `concept-db-${process.env.HOSTNAME || "local"}`;
  return {
    port: parseEnvInt("PORT", 8260),
    host: process.env.HOST || "127.0.0.1",
    surrealdb: {
      url: process.env.SURREALDB_URL || "http://127.0.0.1:8000",
      namespace: resolveNamespace(process.env.SURREALDB_NAMESPACE),
      database: process.env.SURREALDB_DATABASE || "learning_loop",
      username: process.env.SURREALDB_USERNAME || "",
      password: process.env.SURREALDB_PASSWORD || "",
    },
    metabob: {
      apiKey: process.env.METABOB_API_KEY || "",
      identityEndpoint: process.env.IDENTITY_VESSEL_URL || "http://127.0.0.1:8101",
    },
    discovery: {
      enabled: parseEnvBool("DISCOVERY_ENABLED", true),
      endpoint: process.env.DISCOVERY_VESSEL_ENDPOINT || "http://127.0.0.1:8100",
      vesselId,
      vesselName: process.env.VESSEL_NAME || "concept-db",
      heartbeatIntervalMs: parseEnvInt("DISCOVERY_HEARTBEAT_INTERVAL_MS", 30_000),
      retryAttempts: parseEnvInt("DISCOVERY_RETRY_ATTEMPTS", 3),
      retryBackoffMs: parseEnvInt("DISCOVERY_RETRY_BACKOFF_MS", 1000),
      shapes: [...CORE_SHAPES],
    },
    auth: { requireAuth: parseEnvBool("REQUIRE_AUTH", true) },
    logLevel: (process.env.LOG_LEVEL as Config["logLevel"]) || "info",
    logFormat: (process.env.LOG_FORMAT as Config["logFormat"]) || "text",
    cors: { origins: process.env.CORS_ORIGINS?.split(",") || ["*"] },
    environment: process.env.NODE_ENV || process.env.ENVIRONMENT,
  };
}

export const config = loadConfig();
