import { Hono } from "hono";
import { cors } from "hono/cors";
import { config } from "./config";
import { surrealDB } from "./db/surreal";
import { jwtAuthMiddleware } from "./middleware/jwtAuth";
import { discoveryClient } from "./services/discovery-client";
import { denseLegStats, eventLoopLag, lexicalLegStats } from "./services/search-telemetry";
import { impulses } from "./routes/impulses";
import { concepts } from "./routes/concepts";
import { mcp } from "./routes/mcp";
import { logger } from "./utils/logger";
import packageJson from "../package.json";

export const app = new Hono();

app.use("*", cors({ origin: config.cors.origins, allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"], allowHeaders: ["Content-Type", "Authorization"] }));
app.use("*", jwtAuthMiddleware);

app.get("/health", async (c) => {
  try {
    await surrealDB.query("RETURN 1;");
    return c.json({
      status: "healthy",
      service: "concept-db",
      version: packageJson.version,
      database: "connected",
      search: denseLegStats.snapshot(),
      lexical: lexicalLegStats.snapshot(),
      event_loop_lag: eventLoopLag.snapshot(),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return c.json({ status: "unhealthy", service: "concept-db", error: String(err) }, 503);
  }
});

app.get("/", (c) => c.json({ service: "concept-db", version: packageJson.version, shapes: config.discovery.shapes }));
app.route("/v2/impulses", impulses);
app.route("/concepts", concepts);
app.route("/mcp", mcp);

async function start(): Promise<void> {
  await surrealDB.connect();
  await discoveryClient.register();
  discoveryClient.startHeartbeat();
  const server = Bun.serve({ port: config.port, hostname: config.host, fetch: app.fetch });
  logger.info("concept-db listening", { port: server.port, host: config.host });
  const stop = async () => {
    await discoveryClient.deregister();
    await surrealDB.close();
    server.stop(true);
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

if (import.meta.main) start();
