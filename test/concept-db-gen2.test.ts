import { describe, expect, test } from "bun:test";
import { CORE_SHAPES } from "../src/config";
import { SHAPE_ANSWERS, SHAPE_INPUTS } from "../src/services/discovery-client";
import { conceptSearchLimitRefusal, extractEnvelope } from "../src/routes/impulses";
import { stripConceptPrefix } from "../src/resolvers/concept-read";

describe("concept-db Gen-2 contract", () => {
  test("every advertised core shape declares shape_inputs (<= 8KB) and shape_answers", () => {
    expect(CORE_SHAPES.length).toBe(5);
    for (const s of CORE_SHAPES) {
      expect(typeof SHAPE_ANSWERS[s]).toBe("string");
      expect(SHAPE_INPUTS[s]).toBeDefined();
      expect(JSON.stringify(SHAPE_INPUTS[s]).length).toBeLessThanOrEqual(8192);
    }
  });

  test("extractEnvelope accepts discovery impulse, direct pointer, and legacy shape envelopes", () => {
    expect(extractEnvelope({ impulse: { pointer: { type: "conceptSearch", query: "test" } } })).toEqual({
      shape: "conceptSearch",
      pointer: { type: "conceptSearch", query: "test" },
    });
    expect(extractEnvelope({ pointer: { type: "concept_write", content: "hello" } })).toEqual({
      shape: "concept_write",
      pointer: { type: "concept_write", content: "hello" },
    });
    expect(extractEnvelope({ shape: "conceptNeighbors", pointer: { concept_id: "c1" } })).toEqual({
      shape: "conceptNeighbors",
      pointer: { concept_id: "c1" },
    });
    expect(extractEnvelope([])).toBeNull();
  });

  test("conceptSearchLimitRefusal rejects non-positive and non-integer limits", () => {
    expect(conceptSearchLimitRefusal(undefined)).toBeNull();
    expect(conceptSearchLimitRefusal(10)).toBeNull();
    expect(conceptSearchLimitRefusal(0)).not.toBeNull();
    expect(conceptSearchLimitRefusal(-2)).not.toBeNull();
    expect(conceptSearchLimitRefusal(1.5)).not.toBeNull();
    expect(conceptSearchLimitRefusal("5")).not.toBeNull();
  });

  test("stripConceptPrefix removes leading concept: prefix once", () => {
    expect(stripConceptPrefix("concept:abc")).toBe("abc");
    expect(stripConceptPrefix("abc")).toBe("abc");
  });
});
