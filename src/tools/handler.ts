import { getConceptById, getNeighbors, searchConcepts } from "../resolvers/concept-read";
import { retireConcept, writeConcept } from "../resolvers/concept-write";
import { linkConcepts } from "../resolvers/edge";

export async function handleToolCall(
  tool: string,
  args: Record<string, unknown>,
  orgId = "default",
): Promise<unknown> {
  switch (tool) {
    case "concept_search":
      return searchConcepts({
        query: typeof args.query === "string" ? args.query : undefined,
        shape: typeof args.shape === "string" ? args.shape : undefined,
        concept_id: typeof args.concept_id === "string" ? args.concept_id : undefined,
        limit: typeof args.limit === "number" ? args.limit : 10,
        offset: typeof args.offset === "number" ? args.offset : 0,
        org_id: orgId,
      });
    case "concept_resolve":
      return getConceptById(String(args.concept_id ?? ""));
    case "concept_neighbors":
      return getNeighbors(String(args.concept_id ?? ""), typeof args.depth === "number" ? args.depth : 1, typeof args.edge_type === "string" ? args.edge_type : undefined);
    case "concept_create":
      return writeConcept({
        content: String(args.content ?? ""),
        summary: typeof args.summary === "string" ? args.summary : undefined,
        shape: typeof args.shape === "string" ? args.shape : undefined,
        source_type: typeof args.source_type === "string" ? args.source_type : undefined,
        org_id: orgId,
      });
    case "concept_link":
      return linkConcepts({
        source_id: String(args.from_id ?? args.source_id ?? ""),
        target_id: String(args.to_id ?? args.target_id ?? ""),
        edge_type: typeof args.edge_type === "string" ? args.edge_type : "related_to",
        reason: typeof args.description === "string" ? args.description : typeof args.reason === "string" ? args.reason : undefined,
        org_id: orgId,
      });
    case "concept_retire":
      return retireConcept(String(args.concept_id ?? ""), typeof args.reason === "string" ? args.reason : undefined);
    default:
      return { ok: true, noop: true, tool };
  }
}
