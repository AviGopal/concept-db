export interface MCPTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const conceptTools: MCPTool[] = [
  { name: "concept_search", description: "Search concepts", inputSchema: { type: "object", properties: { query: { type: "string" }, shape: { type: "string" }, concept_id: { type: "string" }, limit: { type: "number" }, offset: { type: "number" } } } },
  { name: "concept_resolve", description: "Resolve a concept by id", inputSchema: { type: "object", required: ["concept_id"], properties: { concept_id: { type: "string" } } } },
  { name: "concept_neighbors", description: "Get concept neighbors", inputSchema: { type: "object", required: ["concept_id"], properties: { concept_id: { type: "string" }, depth: { type: "number" }, edge_type: { type: "string" } } } },
  { name: "concept_create", description: "Create a concept", inputSchema: { type: "object", required: ["content"], properties: { content: { type: "string" }, summary: { type: "string" }, shape: { type: "string" }, source_type: { type: "string" } } } },
  { name: "concept_link", description: "Link two concepts", inputSchema: { type: "object", required: ["from_id", "to_id"], properties: { from_id: { type: "string" }, to_id: { type: "string" }, edge_type: { type: "string" }, description: { type: "string" } } } },
  { name: "concept_retire", description: "Retire a concept", inputSchema: { type: "object", required: ["concept_id"], properties: { concept_id: { type: "string" }, reason: { type: "string" } } } },
];

export function getToolByName(name: string): MCPTool | undefined {
  return conceptTools.find((t) => t.name === name);
}
