/**
 * JSON fixtures are intentionally open: these tests validate the heterogeneous
 * record tree and its schema at runtime rather than trusting a narrowed compile-time shape.
 */
export type UncheckedJsonObject = Record<string, any>;

export function parseJsonFixture(text: string): UncheckedJsonObject {
  return JSON.parse(text) as UncheckedJsonObject;
}
