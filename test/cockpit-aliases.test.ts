import { describe, expect, test } from "bun:test";
import { CORE_SHAPES } from "../src/config";
import { extractEnvelope } from "../src/routes/impulses";

describe("concept-db cockpit aliases", () => {
  test("[MUST-FAIL] advertises concept_create_write and concept_link_write alongside Gen-2 shapes", () => {
    expect(CORE_SHAPES).toContain("concept_create_write");
    expect(CORE_SHAPES).toContain("concept_link_write");
    expect(extractEnvelope({ pointer: { type: "concept_create_write", content: "hi" } })?.shape).toBe("concept_create_write");
    expect(extractEnvelope({ pointer: { type: "concept_link_write", from_concept_id: "a", to_concept_id: "b" } })?.shape).toBe("concept_link_write");
  });
});
