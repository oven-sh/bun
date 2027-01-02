// Each constant is a section of its own. In the order in which they are found, tens of kilobytes of padding lie between them.

export interface Constant {
  output: string;
  // Of the features that keep it.
  set: number;
  // See clusters.ts.
  cluster?: number | undefined;
  size: number;
  alignment: number;
}

// No constant moves past more than these, so what is used together stays together.
export const batchSize = 64;
const commonAlignment = 16;

const belongTogether = (a: Constant, b: Constant | undefined) => a.set === b?.set && a.cluster === b.cluster;
const paddingAt = (offset: number, alignment: number) => -offset & (alignment - 1);

/** The least padding wins. Then what is hardest to place, and then what leaves the best start for the next. */
function costAt(offset: number, { size, alignment }: Constant): number {
  const ease = Math.max(commonAlignment - alignment, 0);
  return (paddingAt(offset, alignment) * 16 + ease) * 16 + paddingAt(offset + size, commonAlignment);
}

/** The lines of an order file, with neighboring constants of one set and cluster reordered for less padding. */
export function withConstantsPacked(lines: string[], constantOfName: Map<string, Constant>): string[] {
  const namesOf = Map.groupBy(new Set(lines), line => constantOfName.get(line));
  const outputs = Map.groupBy(
    [...namesOf.keys()].filter(it => it !== undefined),
    ({ output }) => output,
  );
  const packed: string[] = [];
  for (const constants of outputs.values()) {
    // If the real one differs, the first aligned constant brings them together.
    let offset = 0;
    for (let next = 0; next < constants.length;) {
      const batch = [constants[next++]!];
      while (batch.length < batchSize && belongTogether(batch[0]!, constants[next])) batch.push(constants[next++]!);
      while (batch.length > 0) {
        const best = batch.reduce((best, it) => (costAt(offset, it) < costAt(offset, best) ? it : best));
        batch.splice(batch.indexOf(best), 1);
        packed.push(...namesOf.get(best)!);
        offset += paddingAt(offset, best.alignment) + best.size;
      }
    }
  }
  // Only the order within an output section counts.
  return (namesOf.get(undefined) ?? []).concat(packed);
}
