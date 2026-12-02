import { nanoid } from "nanoid";
import { surrealDB } from "../db/surreal";
import { getConceptById, stripConceptPrefix, type ConceptRecord } from "./concept-read";

const VALID_SOURCE_TYPES = new Set([
  "goal", "memo", "human_input", "search", "llm", "metabob_annotation",
  "write", "read", "cpg_embedding", "extracted", "impulse_signature",
]);

export interface WriteConceptInput {
  content: string;
  summary?: string;
  shape?: string;
  source_type?: string;
  scope?: "global" | "org" | "project";
  public?: boolean;
  org_id?: string;
  project_id?: string;
  written_by?: string;
  written_by_key?: string;
  metadata?: Record<string, unknown>;
}

export async function writeConcept(input: WriteConceptInput): Promise<{ concept_id: string; shape: string; summary: string; status: "active" }> {
  const id = `concept_${nanoid(12)}`;
  const shape = (input.shape ?? "concept").trim() || "concept";
  const summary = (input.summary ?? input.content.split(/\r?\n/)[0] ?? "").slice(0, 240);
  const sourceType = input.source_type && VALID_SOURCE_TYPES.has(input.source_type) ? input.source_type : "memo";
  const scope = input.scope === "global" || input.scope === "project" ? input.scope : "org";
  const orgId = input.org_id || "default";
  const pointer = input.metadata && typeof input.metadata === "object" && !Array.isArray(input.metadata)
    ? { type: shape, ...input.metadata }
    : { type: shape };

  await surrealDB.query(
    `CREATE type::thing(\x27concept\x27, $id) CONTENT {
      id: $id,
      pointer: $pointer,
      shape: $shape,
      summary: $summary,
      content: $content,
      token_estimate: $tokens,
      budget: 2000,
      source_type: $source_type,
      priority: 0.5,
      relevance: 0.5,
      scope: $scope,
      public: $pub,
      org_id: $org_id,
      project_id: $project_id,
      written_by: $written_by,
      written_by_key: $written_by_key,
      retired: false
    };`,
    {
      id,
      pointer,
      shape,
      summary,
      content: input.content,
      tokens: Math.max(1, Math.ceil(input.content.length / 4)),
      source_type: sourceType,
      scope,
      pub: input.public === true,
      org_id: orgId,
      project_id: input.project_id ?? null,
      written_by: input.written_by ?? null,
      written_by_key: input.written_by_key ?? null,
    },
  );
  return { concept_id: id, shape, summary, status: "active" };
}

export async function updateConcept(
  id: string,
  patch: { content?: string; summary?: string; shape?: string },
): Promise<ConceptRecord | null> {
  const raw = stripConceptPrefix(id.trim());
  if (!raw) return null;
  const sets: string[] = [];
  const params: Record<string, unknown> = Object.create(null);
  params.id = raw;
  if (typeof patch.content === "string") { sets.push("content = $content"); params.content = patch.content; }
  if (typeof patch.summary === "string") { sets.push("summary = $summary"); params.summary = patch.summary; }
  if (typeof patch.shape === "string") { sets.push("shape = $shape"); params.shape = patch.shape; }
  if (sets.length === 0) return getConceptById(raw);
  await surrealDB.query(`UPDATE type::thing(\x27concept\x27, $id) SET ${sets.join(", ")};`, params);
  return getConceptById(raw);
}

export async function retireConcept(id: string, reason?: string): Promise<{ concept_id: string; retired: boolean }> {
  const raw = stripConceptPrefix(id.trim());
  if (!raw) throw new Error("concept_id is required");
  await surrealDB.query(
    "UPDATE type::thing(\x27concept\x27, $id) SET retired = true, retired_reason = $reason;",
    { id: raw, reason: reason ?? "retired" },
  );
  return { concept_id: raw, retired: true };
}

export async function deleteConcept(id: string): Promise<boolean> {
  const raw = stripConceptPrefix(id.trim());
  if (!raw) return false;
  await surrealDB.query("DELETE type::thing(\x27concept\x27, $id);", { id: raw });
  return true;
}
