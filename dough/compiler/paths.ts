"use dough";

const MOST = 4194304, SMALL = 134217728;

export const enum Step {
  Global,
  Variable,
  Field,
  Type,
  Number,
  Datum,
  Text,
  Tail,
}

/** The sequences that begin with these. */
export const VALUE = 0, SIZE = 1;

/** A number for each sequence of steps. */
export class Paths {
  private readonly longer = new Map<int, int>();
  private readonly odd = new Map<number, int>();
  private readonly texts = new Map<string, int>();

  private numberOf(n: number): int {
    let known = this.odd.get(n);
    if (known === undefined) this.odd.set(n, (known = this.odd.size));
    return known;
  }

  afterText(from: int, text: string): int {
    let known = this.texts.get(text);
    if (known === undefined) this.texts.set(text, (known = this.texts.size));
    return this.after(from, Step.Text, known);
  }

  /** Of the sequence `from` with one more step. */
  after(from: int, step: Step, n: number): int {
    const isSmall = n >= 0 && n < SMALL && Number.isInteger(n);
    const key = from * (SMALL * 16) + (isSmall ? (n as int) * 2 : this.numberOf(n) * 2 + 1) * 8 + step;
    let path = this.longer.get(key);
    if (path !== undefined) return path;
    if (this.longer.size >= MOST - 2) throw new Error("Too many places in one function");
    this.longer.set(key, (path = this.longer.size + 2));
    return path;
  }
}
