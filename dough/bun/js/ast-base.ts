/**
 * In some parts of Bun, we have many different IDs pointing to different things.
 * It's easy for them to get mixed up, so we use this type to make sure we don't.
 */
export type SourceIndex = u32;

export const SOURCE_INDEX_INVALID: SourceIndex = 0xffffffff;

export function sourceIndexIsValid(sourceIndex: SourceIndex): boolean {
  "use inline";
  return sourceIndex !== SOURCE_INDEX_INVALID;
}

export function sourceIndexGet(sourceIndex: SourceIndex): u32 {
  "use inline";
  return sourceIndex;
}
