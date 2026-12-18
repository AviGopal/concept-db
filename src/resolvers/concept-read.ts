import { surrealDB } from "../db/surreal";
import { lexicalLegStats } from "../services/search-telemetry";

export interface ConceptRecord {
  id: string;
  shape: string;
  summary?: string | null;
  content?: string | null;
  source_type?: string;
  scope?: string;
  org_id?: string;
  retired?: boolean;
  retired_reason?: string | null;
  created_at?: string;
  updated_at?: string;
  score?: number;
}

export interface SearchOptions {
  query?: string;
  shape?: string;
  concept_id?: string;
  limit?: number;
  offset?: number;
  include_retired?: boolean;
  org_id?: string;
}

export function stripConceptPrefix(id: string): string {
  return id.startsWith("concept:") ? id.slice("concept:".length) : id;
}

function asStr(v: unknown): string {
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && "toString" in v) return String(v);
  return "";
}

function normalizeRow(r: Record<string, unknown>): ConceptRecord {
  return {
    id: stripConceptPrefix(asStr(r.id)),
    shape: asStr(r.shape || "concept"),
    summary: typeof r.summary === "string" ? r.summary : null,
    content: typeof r.content === "string" ? r.content : null,
    source_type: typeof r.source_type === "string" ? r.source_type : undefined,
    scope: typeof r.scope === "string" ? r.scope : undefined,
    org_id: typeof r.org_id === "string" ? r.org_id : undefined,
    retired: r.retired === true,
    retired_reason: typeof r.retired_reason === "string" ? r.retired_reason : null,
    created_at: r.created_at ? String(r.created_at) : undefined,
    updated_at: r.updated_at ? String(r.updated_at) : undefined,
  };
}

function scoreMatch(c: ConceptRecord, tokens: string[]): number {
  if (tokens.length === 0) return 1;
  const hay = `${c.shape} ${c.summary ?? ""} ${c.content ?? ""}`.toLowerCase();
  let hits = 0;
  for (const t of tokens) if (hay.includes(t)) hits++;
  return hits / tokens.length;
}

export async function getConceptById(id: string): Promise<ConceptRecord | null> {
  const raw = stripConceptPrefix(id.trim());
  if (!raw) return null;
  const res = await surrealDB.query<Record<string, unknown>[]>(
    "SELECT * FROM type::thing(\x27concept\x27, $id) LIMIT 1;",
    { id: raw },
  );
  const rows = Array.isArray(res[0]) ? res[0] : [];
  return rows.length > 0 ? normalizeRow(rows[0]!) : null;
}

export async function searchConcepts(opts: SearchOptions): Promise<{ matches: ConceptRecord[]; count: number; has_more: boolean }> {
  const limit = Number.isFinite(opts.limit) ? Math.min(50, Math.max(1, Math.trunc(opts.limit!))) : 10;
  const offset = Number.isFinite(opts.offset) ? Math.max(0, Math.trunc(opts.offset!)) : 0;
  if (opts.concept_id) {
    const one = await getConceptById(opts.concept_id);
    const list = one && (opts.include_retired || !one.retired) ? [one] : [];
    lexicalLegStats.record(list.length);
    return { matches: list, count: list.length, has_more: false };
  }
  const where: string[] = [];
  const params: Record<string, unknown> = Object.create(null);
  if (!opts.include_retired) where.push("(retired IS NONE OR retired = false)");
  if (opts.shape) { where.push("shape = $shape"); params.shape = opts.shape; }
  if (opts.org_id && opts.org_id !== "default") { where.push("(org_id = $org_id OR org_id = 'default' OR org_id IS NONE)"); params.org_id = opts.org_id; }
  const tokens = (opts.query ?? "").toLowerCase().split(/[^a-z0-9_:-]+/).filter((t) => t.length >= 2).slice(0, 8);
  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  try {
    const res = await surrealDB.query<Record<string, unknown>[]>(
      `SELECT id, shape, summary, content, source_type, scope, org_id, retired, retired_reason, created_at, updated_at FROM concept ${whereSql} ORDER BY updated_at DESC LIMIT 400;`,
      params,
    );
    const rows = (Array.isArray(res[0]) ? res[0] : []).map(normalizeRow);
    const scored = tokens.length === 0
      ? rows
      : rows
          .map((r) => ({ r, s: scoreMatch(r, tokens) }))
          .filter((x) => x.s > 0)
          .sort((a, b) => b.s - a.s)
          .map((x) => ({ ...x.r, score: Number(x.s.toFixed(3)) }));
    const slice = scored.slice(offset, offset + limit);
    lexicalLegStats.record(slice.length);
    return { matches: slice, count: slice.length, has_more: offset + limit < scored.length };
  } catch (err) {
    lexicalLegStats.record(0, true);
    throw err;
  }
}

export async function getNeighbors(
  conceptId: string,
  depth = 1,
  edgeType?: string,
): Promise<{ root_id: string; concepts: ConceptRecord[]; edges: Array<Record<string, unknown>> }> {
  const rootRaw = stripConceptPrefix(conceptId.trim());
  const maxDepth = Number.isFinite(depth) ? Math.min(3, Math.max(1, Math.trunc(depth))) : 1;
  const visited = new Set<string>([rootRaw]);
  let frontier = [rootRaw];
  const edges: Array<Record<string, unknown>> = [];
  const edgeSeen = new Set<string>();

  for (let d = 0; d < maxDepth && frontier.length > 0; d++) {
    const next: string[] = [];
    for (const cur of frontier) {
      const sql = edgeType
        ? "SELECT * FROM concept_edge WHERE (from_concept = type::thing(\x27concept\x27, $id) OR to_concept = type::thing(\x27concept\x27, $id)) AND edge_type = $et LIMIT 50;"
        : "SELECT * FROM concept_edge WHERE from_concept = type::thing(\x27concept\x27, $id) OR to_concept = type::thing(\x27concept\x27, $id) LIMIT 50;";
      const res = await surrealDB.query<Record<string, unknown>[]>(sql, { id: cur, ...(edgeType ? { et: edgeType } : {}) });
      const rows = Array.isArray(res[0]) ? res[0] : [];
      for (const e of rows) {
        const eid = asStr(e.id);
        if (edgeSeen.has(eid)) continue;
        edgeSeen.add(eid);
        const fromId = stripConceptPrefix(asStr(e.from_concept));
        const toId = stripConceptPrefix(asStr(e.to_concept));
        edges.push({ id: eid, from_concept: fromId, to_concept: toId, edge_type: asStr(e.edge_type), description: e.description ?? null, weight: e.weight ?? 0.5 });
        for (const nb of [fromId, toId]) {
          if (nb && !visited.has(nb)) { visited.add(nb); next.push(nb); }
        }
      }
    }
    frontier = next;
  }

  const concepts: ConceptRecord[] = [];
  for (const id of visited) {
    const c = await getConceptById(id);
    if (c && !c.retired) concepts.push(c);
  }
  return { root_id: rootRaw, concepts, edges };
}
