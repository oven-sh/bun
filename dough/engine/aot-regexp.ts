"use dough";
import { getenv } from "dough";
import { readFileSync } from "node:fs";
import { dump } from "../compiler/dump.ts";
import { Facts } from "../compiler/facts.ts";
import { Bytecode, Interpreter, Names } from "../compiler/futamura-parts.ts";
import { Futamura } from "../compiler/futamura.ts";
import { Inliner } from "../compiler/inline.ts";
import { Fn, Var, VK } from "../compiler/ir.ts";
import { Job } from "../compiler/pipeline.ts";
import { Program } from "../compiler/program.ts";
import { Reach } from "../compiler/reach.ts";
import { asValue, makeTable, passOn } from "../compiler/tables.ts";
import { Thing } from "../compiler/template.ts";
import { ClassInfo, TK } from "../compiler/types.ts";
import * as E from "./index.ts";

const LONGEST = 40000;
/** In instructions of the copy. */
const LARGEST = 60000;
/** What is used less is left to the interpreter, unless it is a literal. */
const OFTEN = 50;
/** What is used less is left to the interpreter. */
export const worthIt = { uses: 0.5, forOtherWidth: 0 as number };
const uses = new Map<string, number>();
const OPENED = "afterBackref isWord eitherByte bothBytes eitherHalf bothHalves";
const NAMES = [OPENED + " findApart", OPENED].map(opened => new Names("code", "pc", "registers", "stack", "sp", opened.split(" ")));
const LONG_SOURCE = 100;
/** For narrow subjects and for wide ones, and the same for long patterns. */
const matchers: Interpreter[] = [];

function named(reach: Reach, name: string): Fn {
  return reach.fns.find(fn => fn.name === name && reach.p.isEngine(fn.module))!;
}

export function openMatchers(reach: Reach, inliner: Inliner): Fn[] {
  for (const names of NAMES) {
    for (const name of ["interpretNarrow", "interpretWide"]) {
      matchers.push(Interpreter.open(reach.fns.find(fn => fn.name === name && fn.indirect && reach.p.isEngine(fn.module))!, names, reach, inliner));
    }
  }
  return matchers.map(each => each.fn);
}

class Compiled extends Bytecode {
  constructor(
    code: Fixed<u32>,
    private readonly pattern: E.Pattern,
  ) {
    super([...code], []);
  }

  isSeen(register: number, result: number): boolean {
    return register < (result === E.Outcome.Lost ? 0 : result === E.Outcome.NeedsRoom ? 1 : this.pattern.groups * 2);
  }

  isResumed(at: number): boolean {
    return at < this.words.length;
  }
}

/** Programs can make patterns without end. */
const MANY = 500;

/** What has been `Seen`, by what `nameOfPattern` says. */
function wanted(profiles: string[], isThorough: boolean): Map<string, int> {
  const literals = new Set<string>();
  for (const { code } of E.compiled) {
    for (const k of code.constants) if (k instanceof E.Pattern) literals.add(E.nameOfPattern(k.source, k.flagText));
  }
  const all = new Map<string, int>();
  if (profiles.length === 0) for (const name of literals) all.set(name, 3);
  for (const path of profiles) {
    const lines = readFileSync(path, "utf8").split("\n");
    for (const line of lines.slice(lines.lastIndexOf(E.PATTERNS_USED) + 1, -1)) {
      const [narrow, wide, needed, name] = line.split(";");
      const least = isThorough && all.size < MANY ? 1 : Math.max(literals.has(name) ? 1 : OFTEN, worthIt.uses);
      uses.set(name, (uses.get(name) ?? 0) + Number(narrow) + Number(wide));
      all.set(name, (all.get(name) ?? 0) | (Number(narrow) >= least ? 1 : 0) | (Number(wide) >= least ? 2 : 0) | (Number(needed) * 4));
    }
  }
  return all;
}

/** By the width and the name of the pattern. */
const copies = new Map<string, Var>();

const seen = new Map<string, int>();

class Literal extends Thing {
  constructor(private readonly pattern: E.Pattern) {
    super();
  }

  field(name: string): number {
    const p = this.pattern;
    if (name === "seen") return seen.get(E.nameOfPattern(p.source, p.flagText)) ?? p.seen;
    if (name === "text" || name === "least" || name === "spread") E.attempt(() => p.prepare(), () => {});
    if (name === "text") return p.text;
    if (name === "least" || name === "spread") return name === "least" ? p.least : p.spread;
    return name === "flags" ? p.flags : name === "groups" ? p.groups : name === "room" ? p.room : NaN;
  }

  closure(name: string): ClassInfo | null {
    const width = ["runNarrow", "runWide"].indexOf(name);
    return copies.get(width + E.nameOfPattern(this.pattern.source, this.pattern.flagText))?.cell ?? null;
  }

  part(name: string): Thing | null {
    return null;
  }
}

class Promised extends Thing {
  constructor(private readonly pattern: E.Pattern) {
    super();
  }

  field(name: string): number {
    return NaN;
  }

  closure(name: string): ClassInfo | null {
    return null;
  }

  part(name: string): Thing | null {
    return name === "pattern" ? literalOf(this.pattern) : null;
  }
}

const literals = new Map<E.Pattern, Thing>();
const promised = new Map<E.Pattern, Thing>();

export function literalOf(pattern: E.Pattern): Thing {
  if (!literals.has(pattern)) literals.set(pattern, new Literal(pattern));
  return literals.get(pattern)!;
}

export function promisedOf(pattern: E.Pattern): Thing {
  if (!promised.has(pattern)) promised.set(pattern, new Promised(pattern));
  return promised.get(pattern)!;
}

const byMark = new Map<number, E.Pattern>();

export function patternMarked(mark: number): E.Pattern | undefined {
  return byMark.get(mark);
}

function copyFor(p: Program, facts: Facts, width: int, pattern: E.Pattern, code: Fixed<u32>): Job {
  const like = matchers[width].original;
  const fn = new Fn(p.fns.length, "regexp " + pattern.source, like.module, like.pos);
  fn.ret = like.ret;
  fn.params = like.params.map(v => new Var(v.id, VK.Param, v.type));
  fn.directives.push("use repeatable");
  p.fns.push(fn);
  facts.adopt(fn, like);
  return new Job(fn, 100 + code.length, () => {
    let why = new Futamura(p, matchers[width + (pattern.source.length > LONG_SOURCE ? 2 : 0)], new Compiled(code, pattern), LARGEST).specialize(fn);
    if (why === "" && (why = facts.proveMade(fn)) !== "") console.error("REJECTED " + why);
    const size = `${fn.blocks.length} blocks, ${fn.vars.length} variables`;
    if (getenv("DOUGH_STATS") !== undefined) console.error(`/${pattern.source}/${pattern.flagText} ${width} ${why} ${size}`);
    if (fn.name.includes(getenv("DOUGH_DUMP") ?? "\0\0\0")) console.error(dump(fn));
    if (why !== "") passOn(p, fn, like);
  });
}

const done = new Map<string, int>();

/** An earlier addition has these. */
export function knowPatterns(profiles: string[]): void {
  for (const [name, bits] of wanted(profiles, false)) {
    seen.set(name, bits | 3);
    done.set(name, bits & 3);
    E.attempt(
      () => void byMark.set(E.patternNamed(name).mark(), E.patternNamed(name)),
      () => {},
    );
  }
}

export function specializePatterns(p: Program, reach: Reach, facts: Facts, profiles: string[], isThorough: boolean, jobs: Job[], isMore: boolean, isFinal: boolean = false): void {
  const all = wanted(profiles, isThorough);
  for (const [name, bits] of all) if ((bits & 3) !== 0) seen.set(name, isMore ? bits | 3 | (seen.get(name) ?? 0) : bits);
  for (const [name, bits] of all) if ((bits & 3) !== 0 && isFinal && (uses.get(name) ?? Infinity) >= worthIt.forOtherWidth) all.set(name, 3);
  for (const [name, bits] of all) all.set(name, bits & 3 & ~(done.get(name) ?? 0));
  for (const [name, widths] of all) done.set(name, widths | (done.get(name) ?? 0));
  if (isMore && [...all.values()].every(widths => widths === 0)) return;
  const texts = ["nativeNarrow", "nativeWide"].map((name, width) => {
    const table = named(reach, name);
    const places = new Map<string, Var>();
    const make = (name: string): void => {
      const pattern = E.patternNamed(name);
      const code = pattern.compile(width === 1);
      byMark.set(pattern.mark(), pattern);
      const place = E.fingerprintOf(pattern, code);
      if (code.length > LONGEST) return;
      if (!places.has(place)) {
        jobs.push(copyFor(p, facts, width, pattern, code));
        places.set(place, asValue(p, jobs[jobs.length - 1].fn, table.ret!.member(TK.Fn)!));
      }
      if (!isMore && code[E.At.Patience] === 0) copies.set(width + name, places.get(place)!);
    };
    const skip = (): void => {};
    for (const [name, widths] of all) if ((widths & (1 << width)) !== 0) E.attempt(() => make(name), skip);
    makeTable(p, table, [...places.values()]);
    return [...places.keys()].join();
  });
  makeTable(
    p,
    named(reach, "knownPatterns"),
    texts.map(text => p.constant(p.types.strLit(text), 0, text)),
  );
}
