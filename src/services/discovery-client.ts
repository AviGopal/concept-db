import { config, CORE_SHAPES } from "../config";
import { logger } from "../utils/logger";
import packageJson from "../../package.json";

export const SHAPE_ANSWERS: Record<string, string> = {
  conceptSearch: "conceptMatches",
  conceptNeighbors: "conceptSubgraph",
  concept_write: "conceptStored",
  concept_create_write: "conceptStored",
  conceptLink_write: "conceptEdgeStored",
  concept_link_write: "conceptEdgeStored",
  concept_retire_write: "conceptRetired",
};

export const SHAPE_INPUTS: Record<string, Record<string, unknown>> = {
  conceptSearch: {
    type: "object",
    description: "Search shared semantic and structural concept memory by query, shape, or concept_id.",
    properties: {
      query: { type: "string" },
      shape: { type: "string" },
      concept_id: { type: "string" },
      limit: { type: "integer", minimum: 1, maximum: 50 },
      offset: { type: "integer", minimum: 0 },
    },
  },
  conceptNeighbors: {
    type: "object",
    required: ["concept_id"],
    description: "Traverse typed edges from a concept_id up to depth hops.",
    properties: {
      concept_id: { type: "string", minLength: 1 },
      depth: { type: "integer", minimum: 1, maximum: 3 },
      edge_type: { type: "string" },
    },
  },
  concept_write: {
    type: "object",
    required: ["content"],
    description: "Store a reusable structural finding, target schema, or invariant in shared concept memory.",
    properties: {
      content: { type: "string", minLength: 1 },
      summary: { type: "string" },
      shape: { type: "string" },
      source_type: { type: "string" },
      metadata: { type: "object" },
    },
  },
  conceptLink_write: {
    type: "object",
    description: "Create a typed edge between two concepts.",
    properties: {
      source_id: { type: "string", minLength: 1 },
      target_id: { type: "string", minLength: 1 },
      from_concept_id: { type: "string", minLength: 1 },
      to_concept_id: { type: "string", minLength: 1 },
      edge_type: { type: "string", minLength: 1 },
      reason: { type: "string" },
      description: { type: "string" },
      weight: { type: "number" },
      linkData: { type: "object" },
    },
  },
  concept_retire_write: {
    type: "object",
    required: ["concept_id"],
    description: "Retire an outdated or unhelpful concept from active recall.",
    properties: {
      concept_id: { type: "string", minLength: 1 },
      reason: { type: "string" },
    },
  },
};

export class DiscoveryClient {
  private timer: ReturnType<typeof setInterval> | null = null;
  private registered = false;

  private headers(): Record<string, string> {
    const h: Record<string, string> = Object.create(null);
    h["Content-Type"] = "application/json";
    if (config.metabob.apiKey) h["Authorization"] = `ApiKey ${config.metabob.apiKey}`;
    return h;
  }

  private endpoint(): string {
    return process.env.VESSEL_ENDPOINT || `http://127.0.0.1:${config.port}`;
  }

  async register(): Promise<boolean> {
    if (!config.discovery.enabled) return false;
    const payload = {
      vesselId: config.discovery.vesselId,
      vesselName: config.discovery.vesselName,
      version: packageJson.version,
      endpoint: this.endpoint(),
      shapes: [...CORE_SHAPES],
      shape_inputs: SHAPE_INPUTS,
      shape_answers: SHAPE_ANSWERS,
      protocol: "http",
      resolve_endpoint: "/v2/impulses/resolve",
      resolve_request_format: "pointer",
      resolve_timeout_ms: 15_000,
      auth_scheme: "ApiKey",
      auth_token_source: "caller_identity",
      auth_delegation_mode: "forward",
      systemVessel: true,
    };
    try {
      const r = await fetch(`${config.discovery.endpoint}/register`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000),
      });
      this.registered = r.ok;
      if (!r.ok) logger.warn("Discovery registration failed", { status: r.status });
      else logger.info("Registered with discovery-vessel", { vesselId: payload.vesselId, shapes: payload.shapes });
      return r.ok;
    } catch (err) {
      logger.warn("Discovery registration error", { error: String(err) });
      return false;
    }
  }

  startHeartbeat(): void {
    if (this.timer || !config.discovery.enabled) return;
    this.timer = setInterval(async () => {
      try {
        const r = await fetch(`${config.discovery.endpoint}/heartbeat`, {
          method: "POST",
          headers: this.headers(),
          body: JSON.stringify({ vesselId: config.discovery.vesselId }),
          signal: AbortSignal.timeout(5000),
        });
        if (!r.ok) await this.register();
      } catch {
        await this.register();
      }
    }, config.discovery.heartbeatIntervalMs);
  }

  async deregister(): Promise<void> {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (!this.registered) return;
    try {
      await fetch(`${config.discovery.endpoint}/deregister`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ vesselId: config.discovery.vesselId }),
        signal: AbortSignal.timeout(3000),
      });
    } catch { /* best effort */ }
    this.registered = false;
  }
}

export const discoveryClient = new DiscoveryClient();

SHAPE_INPUTS.concept_create_write = { type: "object", properties: { content: { type: "string" }, summary: { type: "string" }, shape: { type: "string" }, source_type: { type: "string" }, metadata: { type: "object" }, conceptData: { type: "object" } } };
SHAPE_INPUTS.concept_link_write = SHAPE_INPUTS.conceptLink_write;
