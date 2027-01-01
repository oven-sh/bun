const shortestCopy = 4;
const shortestStep = 2;
// These only tune the size of a patch.
const leastSaving = 2;
const longestBorrowed = 200;
const longestSkipped = 200;
const longestPutOff = 40;

/** Where a step takes its characters from. */
const [Inserted, BaseAndMove, Base, Earlier] = [0, 1, 2, 3];

function varint(value: number): number[] {
  return value < 0x80 ? [value] : [(value & 0x7f) | 0x80, ...varint(value >>> 7)];
}

/**
 * How to make `target` out of `base`, all ASCII. applyTextPatch() in InternalModuleRegistry.cpp reads it.
 * Each step starts with a varint of its length times four, plus its kind. What follows depends on that:
 *
 * - `Inserted`: the characters.
 * - `Base`: a zigzag varint of where they are in `base`, from a cursor that starts at 0. `BaseAndMove` then puts the cursor behind them.
 * - `Earlier`: a varint of how far back they are in what has been made, which `dictionary` precedes.
 */
export function encodeTextPatch(base: string, target: string, dictionary = ""): number[] {
  const text = dictionary + target;
  let cursor = 0;

  function bestCopy(position: number) {
    const prefix = text.slice(position, position + shortestCopy);
    let best = { saved: 0, length: 0, step: [] as number[], cursor };
    if (prefix.length < shortestCopy) return best;
    for (const isBase of [true, false]) {
      const source = isBase ? base : text.slice(0, position);
      for (let offset = source.indexOf(prefix); offset !== -1; offset = source.indexOf(prefix, offset + 1)) {
        let length = shortestCopy;
        while (offset + length < source.length && source[offset + length] === text[position + length]) length++;
        if (length - shortestStep <= best.saved) continue;
        const delta = offset - cursor;
        // Where the two texts go on alike, and not for a part that is only borrowed.
        const moves = isBase && (length > longestBorrowed || (delta >= 0 && delta < longestSkipped));
        const kind = moves ? BaseAndMove : isBase ? Base : Earlier;
        const step = [
          ...varint(length * 4 + kind),
          ...varint(isBase ? (delta << 1) ^ (delta >> 31) : position - offset),
        ];
        const saved = length - step.length;
        if (saved > best.saved) best = { saved, length, step, cursor: moves ? offset + length : cursor };
      }
    }
    return best;
  }

  const bytes: number[] = [];
  let inserted = "";
  const writeInserted = () => {
    bytes.push(...varint(inserted.length * 4 + Inserted), ...Buffer.from(inserted));
    inserted = "";
  };
  for (let position = dictionary.length; position < text.length;) {
    const copy = bestCopy(position);
    if (
      copy.saved < leastSaving ||
      (copy.length < longestPutOff && inserted && bestCopy(position + 1).saved > copy.saved + 1)
    ) {
      inserted += text[position++];
      continue;
    }
    if (inserted) writeInserted();
    bytes.push(...copy.step);
    cursor = copy.cursor;
    position += copy.length;
  }
  // An empty patch would mean no change.
  if (inserted || !bytes.length) writeInserted();
  return bytes;
}

/** The names, strings and loads of a module that at least three targets have and their bases don't. */
export function dictionaryOfTextPatches(pairs: [base: string, target: string][]): string {
  const word =
    /\(@getInternalField\(@internalModuleRegistry, \d+\) \|\| @createInternalModuleById\(\d+\)\)|"[^"\n]{6,}"|[@\w]{6,}/g;
  const counts = new Map<string, number>();
  for (const [base, target] of pairs) {
    if (base === target) continue;
    for (const it of new Set(target.match(word))) if (!base.includes(it)) counts.set(it, (counts.get(it) ?? 0) + 1);
  }
  return Array.from(counts, ([it, count]) => (count >= 3 ? it : "")).join("");
}
