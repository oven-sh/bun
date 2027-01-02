// What the generators of this directory have in common.

/** By name. The first one is the entry. */
export type Files = Record<string, string>;
export interface Subject {
  cases: Files[];
  /** Joins cases to a program, which prints a line "#<index> ..." for each, from the index in FROM on. Without it, the only case is the program. */
  join?(cases: Files[]): Files;
  /** Whether the reducer may try it. */
  isValid?(files: Files): boolean;
  /** The file that the program reads at run time. The executable is kept for other contents. */
  input?: string;
  modes?: string[];
  flags?: string[];
  /** Also run the text without Bun's transpiler, and leave out the cases that this changes. */
  runsRaw?: boolean;
  /** Only report it if this program, of which the case is a mutation, is right. */
  original?: Files;
  isIrreducible?: boolean;
  note?: string;
}

export class Random {
  constructor(private state: number) {}
  next() {
    let t = (this.state = (this.state + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  }
  below = (n: number) => Math.floor(this.next() * n);
  chance = (p: number) => this.next() < p;
  pick = <T>(list: readonly T[]) => list[this.below(list.length)];
  word = (words: string) => this.pick(words.split(" "));
  times = <T>(least: number, most: number, make: (n: number) => T) =>
    Array.from({ length: least + this.below(most - least + 1) }, (_, n) => make(n));
  shuffle = <T>(list: readonly T[]) =>
    list
      .map(item => [this.next(), item] as const)
      .sort((a, b) => a[0] - b[0])
      .map(pair => pair[1]);
  /** Runs one of them, by its weight. */
  choose<T>(...options: [weight: number | false | undefined, make: () => T][]): T {
    let at = this.next() * options.reduce((sum, [weight]) => sum + (weight || 0), 0);
    return options.find(([weight]) => (at -= weight || 0) < 0)![1]();
  }
  /** Each program has only some of the features, so that rare ones meet. WITH and WITHOUT in the environment override that. */
  features<K extends string>(chances: Record<K, number>) {
    const lists = (variable: string, name: string) => !!process.env[variable]?.split(",").includes(name);
    return Object.fromEntries(
      Object.entries<number>(chances).map(([name, p]) => [
        name,
        (this.chance(p) || lists("WITH", name)) && !lists("WITHOUT", name),
      ]),
    ) as Record<K, boolean>;
  }
}
