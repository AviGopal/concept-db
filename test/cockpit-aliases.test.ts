import { describe, expect, test } from "bun:test";
import { CORE_SHAPES } from "../src/config";
import { extractEnvelope, impulses } from "../src/routes/impulses";
import { SHAPE_INPUTS } from "../src/services/discovery-client";

describe("concept-db cockpit aliases", () => {
  test("[MUST-FAIL] advertises concept_create_write and concept_link_write alongside Gen-2 shapes", () => {
    expect(CORE_SHAPES).toContain("concept_create_write");
    expect(CORE_SHAPES).toContain("concept_link_write");
    expect(extractEnvelope({ pointer: { type: "concept_create_write", content: "hi" } })?.shape).toBe("concept_create_write");
    expect(extractEnvelope({ pointer: { type: "concept_link_write", from_concept_id: "a", to_concept_id: "b" } })?.shape).toBe("concept_link_write");
  });

  test("[MUST-FAIL] accepts nested conceptData and linkData MCP envelopes without rejecting as missing content or source_id", async () => {
    expect(SHAPE_INPUTS.concept_create_write?.properties).toHaveProperty("conceptData");
    expect(SHAPE_INPUTS.conceptLink_write?.properties).toHaveProperty("linkData");
    expect("required" in (SHAPE_INPUTS.conceptLink_write ?? {})).toBe(false);
    // Calling /resolve with conceptData.content="" returns 400; with non-empty conceptData.content it passes validation (500 only because SurrealDB is unmocked)
    const emptyRes = await impulses.request("/resolve", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pointer: { type: "concept_create_write", conceptData: { content: "" } } }),
    });
    expect(emptyRes.status).toBe(400);
    const validRes = await impulses.request("/resolve", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pointer: { type: "concept_create_write", conceptData: { content: "hello" } } }),
    });
    expect(validRes.status).not.toBe(400);
    const linkRes = await impulses.request("/resolve", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pointer: { type: "conceptLink_write", linkData: { from_concept_id: "a", to_concept_id: "b", edge_type: "related_to" } } }),
    });
    expect(linkRes.status).not.toBe(400);
  });
});
