"use dough";

/** The bits from here on stand for the promises from 1 on. */
const FIXED = 26;
const SEVERAL = 1 << (FIXED - 1);
const REST = (1 << FIXED) - 1;

/** Sets of promises. The lower bits are the number of a promise, or of a list. */
export class Pledges {
  private readonly lists: Gc<int[]>[] = [];
  private readonly byText = new Map<string, int>();

  private listOf(rest: int): int[] {
    return rest === 0 ? [] : rest < SEVERAL ? [rest] : this.lists[rest - SEVERAL].slice();
  }

  unite(a: int, b: int): int {
    const fixed = (a | b) & ~REST;
    if ((a & REST) === (b & REST) || (b & REST) === 0) return fixed | (a & REST);
    if ((a & REST) === 0) return fixed | (b & REST);
    return fixed | this.numberOf([a & REST, b & REST]);
  }

  uniteAll(sets: int[]): int {
    const rests = [...new Set<int>(sets.map(set => set & REST))].filter(rest => rest !== 0);
    return (sets.reduce<int>((all, set) => all | set, 0) & ~REST) | (rests.length < 2 ? (rests.at(0) ?? 0) : this.numberOf(rests));
  }

  private numberOf(rests: int[]): int {
    const all: Gc<int[]> = [...new Set<int>(rests.flatMap(rest => this.listOf(rest)))];
    all.sort((x, y) => x - y);
    const text = all.join();
    if (!this.byText.has(text)) this.byText.set(text, this.lists.push(all) - 1);
    return SEVERAL + this.byText.get(text)!;
  }

  each(set: int, visit: (promise: int) => void): void {
    for (let bit = FIXED; bit < 32; bit++) if (((set >> bit) & 1) !== 0) visit(bit - FIXED + 1);
    for (const n of this.listOf(set & REST)) visit(n);
  }
}
