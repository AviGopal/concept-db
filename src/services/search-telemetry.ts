class LexicalStats {
  searches = 0;
  hits = 0;
  empty = 0;
  errors = 0;
  record(count: number, err = false): void {
    this.searches++;
    if (err) { this.errors++; return; }
    if (count > 0) this.hits++; else this.empty++;
  }
  snapshot() {
    return {
      lexical_searches: this.searches,
      lexical_hits: this.hits,
      lexical_empty: this.empty,
      lexical_errors: this.errors,
      lexical_empty_rate: this.searches > 0 ? this.empty / this.searches : 0,
    };
  }
}

export const lexicalLegStats = new LexicalStats();
export const denseLegStats = {
  snapshot: () => ({ searches: 0, dense_hits: 0, dense_budget_misses: 0, dense_budget_miss_rate: 0 }),
};
export const eventLoopLag = {
  snapshot: () => ({ max_ms: 0 }),
};
