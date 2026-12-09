"use dough";
// Other threads skim a long text from its end while it is parsed from the beginning.
import { alsoShared, atomicAdd, atomicExchange, fillRandomly, getenv, isolate, isPreserved, load64, processorsAtHand } from "dough";
import { sharedBytes, u64 } from "dough";
import type { Port } from "dough";
import { hashOf, Offer, optionsOf, syntaxToGuess } from "../compiler/guesses.ts";
import type { Part } from "../compiler/guesses.ts";
import { Ctx } from "../compiler/parser-base.ts";
import { Offers, Syntax, Text } from "../compiler/text.ts";
import { claimAmongThreads } from "../bun/net/processors.ts";
import { Assistant, assistants, helping, shadowing } from "./index.ts";
import reader from "./skimming-ahead.ts" with { type: "file" };
import type { Ahead, Hint } from "./skimming-ahead.ts";
import skimmer from "./skimming-thread.ts" with { type: "file" };
import type { Job } from "./skimming-thread.ts";

const MOST_THREADS = 3;
/** For tests: the size of a part. All texts that have three are skimmed, and the parser waits. */
let tried: number = NaN;
let threads = -1;

class Skimmer {
  private end: Port<Job, Part> | null = isolate(skimmer);

  constructor(job: Own<Job>) {
    this.end!.send(job);
  }

  next(waits: boolean): Part | null {
    return waits ? this.end!.receive() : this.end!.hasNews ? this.end!.poll() : null;
  }

  dismiss(): void {
    const end = this.end;
    this.end = null;
    end?.close();
  }
}

class Skimming extends Offers {
  private readonly skimmers: Skimmer[] = [];
  private readonly board = sharedBytes(8);
  private readonly offers: (Offer | null)[];
  private reached = 0;
  private asked = 0;

  constructor(
    private readonly text: Text,
    private readonly size: int,
    top: i32,
    count: int,
  ) {
    super();
    this.offers = new Array<Offer | null>(Math.trunc(text.length / size) + 2).fill(null);
    const syntax = syntaxToGuess(text.syntax), { flat, length } = text.units;
    claimAmongThreads();
    for (let i = 0; i < count; i++) {
      const above = new Uint16Array(text.units.above);
      this.skimmers.push(new Skimmer({ flat: flat.text, length, above, board: alsoShared(this.board), syntax, top, size }));
    }
    if (tried > 0) this.collect(true);
  }

  private collect(waits: boolean): void {
    for (const it of this.skimmers) {
      for (;;) {
        const part = it.next(waits);
        if (part === null) break;
        const number = part.number | 0;
        this.offers[number + 1] = new Offer(part, this.text);
      }
    }
  }

  accept(start: i32, context: i32, flags: i32, ownName: i32): boolean {
    const number = Math.trunc(start / this.size);
    const isNew = number !== this.reached;
    if (isNew) atomicExchange(this.board, 4, 2, u64((this.reached = number)));
    if (isNew || (++this.asked & 15) === 0) this.collect(false);
    if (this.offers[number + 1]?.accept(start, context, flags, ownName) === true) return true;
    return this.offers[number]?.accept(start, context, flags, ownName) === true;
  }

  close(): void {
    atomicExchange(this.board, 4, 2, 0x7fffffn);
    for (const it of this.skimmers) it.dismiss();
    this.offers.length = 0;
  }
}

class Skimmed {
  readonly place: int;
  /** 0 when it has been counted */
  work: int;
  private it: Ahead | null;

  constructor(it: Own<Ahead>) {
    this.place = it.place | 0;
    this.work = it.work | 0;
    this.it = it;
  }

  offerTo(text: Text, key: u64, other: u64): Offer | null {
    if (this.it === null) return null;
    const isPlain = this.it.jsx === "" && (text.syntax & Syntax.TypeScript) === 0;
    if (this.it.syntax !== (isPlain ? syntaxToGuess(text.syntax) : text.syntax)) return null;
    if ((this.it.jsx !== "" && this.it.jsx !== optionsOf(text.jsx)) || this.it.hash !== hashOf(text, key, other)) return null;
    const it = this.it;
    this.it = null;
    text.jsx.used = it.used & 255;
    return it.part === null ? null : new Offer(it.part, text);
  }
}

const WORTH_TELLING = 1 << 17;

class Reader extends Assistant {
  private end: Port<Hint, Ahead> | null = isolate(reader);
  private readonly board = sharedBytes(24);
  private readonly keys = new Uint8Array(16);
  private readonly skimmed = new Map<string, Skimmed>();
  private reached = 0;
  private untold = 0;

  constructor(earlier: Loaded[]) {
    super();
    assistants.push(this);
    claimAmongThreads();
    fillRandomly(this.keys);
    for (const at of [0, 8]) atomicExchange(this.board, 8 + at, 3, load64(this.keys, at));
    for (const [i, it] of earlier.entries()) this.tell(it.path, it.text, true, i === 0);
  }

  get usedAt(): number {
    return readAt;
  }

  get threads(): int {
    return this.end!.isLeft ? 0 : 1;
  }

  private tell(path: string, text: Text, isNews: boolean, isFirst: boolean): void {
    const board = isFirst ? alsoShared(this.board) : new Uint8Array(0);
    this.end!.send({ path, text: isNews ? text.units.flat.text : "", syntax: text.syntax, jsx: optionsOf(text.jsx), board });
    this.untold = 0;
  }

  offerTo(path: string, text: Text): Offer | null {
    while (this.end!.hasNews) {
      const it = this.end!.poll();
      if (it === null) break;
      const of = it.path;
      this.skimmed.set(of, new Skimmed(it));
    }
    const known = this.skimmed.get(path);
    if (known === undefined) {
      this.tell(path, text, true, false);
      return null;
    }
    atomicExchange(this.board, 0, 2, u64((this.reached = Math.max(this.reached, known.place))));
    atomicAdd(this.board, 4, 2, u64(known.work));
    if ((this.untold += known.work) > WORTH_TELLING) this.tell(path, text, false, false);
    known.work = 0;
    return known.offerTo(text, load64(this.keys, 0), load64(this.keys, 8));
  }

  dismiss(): void {
    const end = this.end;
    this.end = null;
    end?.terminate();
    end?.close();
    ahead = null;
  }
}

class Loaded {
  constructor(
    readonly path: string,
    readonly text: Text,
  ) {}
}

let ahead: Reader | null = null;
/** Until there is one */
const loaded: Loaded[] = [];
let characters = 0;
let readAt: number = 0;

export function withSkimmers<T>(path: string, text: Text, parse: () => T): T {
  if (tried !== tried) tried = Number(getenv("DOUGH_SKIM_BESIDE") ?? -1);
  const size = tried > 0 ? tried | 0 : 1 << 17;
  if (tried === 0 || !helping.isAllowed || shadowing.isOn || isPreserved()) return parse();
  if (text.isChecked || (text.syntax & Syntax.Metadata) !== 0) return parse();
  if (performance.now() - readAt > 1000) loaded.length = characters = 0;
  readAt = performance.now();
  const areMany = ahead !== null || loaded.length >= 16 || (loaded.length >= 6 && characters >= 96 << 10);
  if (!areMany && path.startsWith("/")) loaded.push(new Loaded(path, text));
  characters += text.length;
  if (!areMany && text.length < 3 * size) return parse();
  if (threads < 0) threads = Math.min(processorsAtHand() - 1, MOST_THREADS);
  if (threads < 1) tried = loaded.length = 0;
  if (threads < 1) return parse();
  if (areMany && path.startsWith("/")) text.offers = (ahead ??= new Reader(loaded.splice(0))).offerTo(path, text);
  if (text.offers !== null || text.length < 3 * size || (text.syntax & Syntax.TypeScript) !== 0) {
    try {
      return parse();
    } finally {
      text.offers = null;
    }
  }
  const head = text.units.slice(0, 4096), isStrict = head.includes('"use strict"') || head.includes("'use strict'");
  const inBody = Ctx.InFunction | Ctx.NewTarget | Ctx.NoAwait | (isStrict ? Ctx.Strict : 0);
  const top = (text.syntax & Syntax.Module) !== 0 ? Ctx.Strict | Ctx.Async | Ctx.TopLevel : inBody;
  const it = new Skimming(text, size, top, Math.min(threads, Math.trunc(text.length / (2 * size))));
  text.offers = it;
  try {
    return parse();
  } finally {
    text.offers = null;
    it.close();
  }
}
