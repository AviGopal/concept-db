/**
 * Which shapes write. A shape ending in `_write` writes; so does each shape in
 * UNSUFFIXED_WRITE_SHAPES. impulses.ts refuses a write without the write grant by this
 * rule, and jwtAuth asks identity afresh for a write by it, so the two never disagree.
 */
export function isWriteShape(shape: string): boolean {
  return shape.endsWith('_write');
}

/**
 * Shapes that write without the `_write` suffix. impulseSignatureConcept
 * upserts a concept whose text is built from the caller's pointer_type and
 * shape, so it needs the write grant like any `_write` shape.
 */
export const UNSUFFIXED_WRITE_SHAPES: readonly string[] = ['impulseSignatureConcept'];

export function needsWriteScope(shape: string): boolean {
  return isWriteShape(shape) || UNSUFFIXED_WRITE_SHAPES.includes(shape);
}
