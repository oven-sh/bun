"use dough";
// What the first look at the body of a function finds out, written down ahead of time
import { readdirSync, readFileSync, statSync } from "node:fs";
import { SyntaxErr } from "./ast.ts";
import { identityOf } from "./identity.ts";
import { parseBody } from "./parser.ts";
import { KNOWN_NAMES, mixed, S, Syntax, Text } from "./text.ts";

const SHORTEST = 512;
/** Outlines are only of use to a parser that makes the same of this. */
const PROBE =
  "function a(b, c) { 'use strict'; return async (...d) => [this, e, arguments, new.target, await d]; } async function* f({ g }) { eval(g); }" +
  "class h extends i { #j; static { () => this; } constructor() { super(); () => super.k; } get l() { return this.#j; } set l(m) {} *n() {} }";

function keyOf(src: string): string {
  let hash = 0;
  for (let i = 0; i < src.length; i += 1 + (src.length >> 6)) hash = mixed(hash, src.charCodeAt(i));
  return src.length + ":" + hash;
}

export function written(n: int): string {
  let digits = String.fromCharCode(48 + (n & 31));
  for (let rest = n >>> 5; rest > 0; rest >>>= 5) digits = String.fromCharCode(80 + (rest & 31)) + digits;
  return digits;
}

function placeIn<T>(places: Map<T, int>, what: T): int {
  if (!places.has(what)) places.set(what, places.size);
  return places.get(what)!;
}

function outlineOf(src: string): string | null {
  const text = new Text(src, Syntax.Lazy);
  try {
    parseBody(text, []);
  } catch (e) {
    if (e instanceof SyntaxErr) return null;
    throw e;
  }
  return outline(text);
}

/** Of what has been parsed. With a `depth` it is about the functions in fewer others than that, if they use no name that the text spells otherwise. */
export function outline(text: Text, depth: number = Infinity): string | null {
  const places = text.names.places();
  const placeOf = (id: u32): int => (places[id] >= 0 ? places[id] : text.units.indexOf(text.names.texts[id]));
  const names = new Map<u32, int>(),
    kinds = new Map<string, int>(),
    functions: string[] = [],
    ends: i32[] = [];
  let last = 0;
  for (const start of [...text.summaryAt.keys()].sort((a, b) => a - b)) {
    const part = (s: S): i32 => text.summaries[text.summaryAt.get(start)! + s];
    while (ends.length > 0 && ends[ends.length - 1] <= start) ends.pop();
    if (ends.push(part(S.End)) > depth) continue;
    const used = text.free.slice(part(S.FirstFree), part(S.EndOfFree));
    const isSpelled = used.every(id => id < KNOWN_NAMES || names.has(id) || placeOf(id) >= 0);
    if (!isSpelled && depth === Infinity) return null;
    if (!isSpelled) continue;
    const free = used.map(id => (id < KNOWN_NAMES ? id : KNOWN_NAMES + placeIn(names, id)));
    const kind = placeIn(kinds, [part(S.Context), part(S.Flags), part(S.Uses)].map(written).join(""));
    functions.push([start - last, part(S.End) - start, kind, part(S.Arity), free.length, ...free].map(written).join(""));
    last = start;
  }
  const spelled = [...names.keys()].map(id => written(placeOf(id)) + written(text.names.texts[id].length));
  return [spelled, [...kinds.keys()], functions].map(list => written(list.length) + list.join("")).join("");
}

function findScripts(directory: string, into: string[]): void {
  for (const e of readdirSync(directory, { withFileTypes: true })) {
    if (e.isDirectory()) findScripts(directory + "/" + e.name, into);
    else if (e.name.endsWith(".js")) into.push(directory + "/" + e.name);
  }
}

/** Of the scripts in and below `directory` */
export function outlinesIn(directory: string): string {
  const byKey = new Map<string, string | null>();
  const paths: string[] = [];
  findScripts(directory, paths);
  paths.sort();
  for (const src of paths.map(path => readFileSync(path, "utf8"))) {
    byKey.set(keyOf(src), src.length < SHORTEST || byKey.has(keyOf(src)) ? null : outlineOf(src));
  }
  const index: string[] = [],
    all: string[] = [];
  let size = 0;
  for (const [key, outline] of byKey) {
    if (outline === null) continue;
    index.push(key, String(size));
    all.push(outline);
    size += outline.length;
  }
  return [outlineOf(PROBE)!, index.join(" "), all.join("")].join("\n");
}

export function probe(): string {
  return outlineOf(PROBE)!;
}

/** Of all that decides what code is made of the scripts of the host */
export function stampOf(root: string): string {
  const paths = ["sources", "bun-sources", "builtins"].map(name => root + "/engine/host/" + name + ".ts");
  findScripts(root + "/engine/host/js", paths);
  for (const e of readdirSync(root + "/engine", { withFileTypes: true })) if (e.name.endsWith(".ts")) paths.push(root + "/engine/" + e.name);
  for (const e of readdirSync(root + "/compiler", { withFileTypes: true })) {
    if (["ast", "binder", "lexer", "parser", "text"].some(start => e.name.startsWith(start))) paths.push(root + "/compiler/" + e.name);
  }
  paths.sort();
  return paths.map(path => identityOf(readFileSync(path, "utf8"))).join("");
}

/** For each its path, its length and its text */
export function filesNamedIn(list: string, root: string): string {
  const names = readFileSync(list, "utf8").split("\n").filter(line => line !== ""), all: string[] = [];
  for (let name = names.pop(); name !== undefined; name = names.pop()) {
    const path = root + "/" + name;
    if (statSync(path, { throwIfNoEntry: true })!.isDirectory()) {
      for (const e of readdirSync(path, { withFileTypes: true })) names.push(name + "/" + e.name);
      continue;
    }
    const text = readFileSync(path, "utf8");
    all.push(name + "\n" + text.length + "\n" + text);
  }
  return all.sort().join("");
}

class Numbers implements Value {
  constructor(
    private readonly all: string,
    private at: int,
  ) {}

  next(): i32 {
    let n = 0;
    for (;;) {
      const c = this.all.charCodeAt(this.at++);
      n = (n << 5) | ((c - 48) & 31);
      if (c < 80) return n;
    }
  }
}

export class Outlines {
  private readonly places = new Map<string, int>();

  /** What `outlinesIn` has made, or nothing */
  constructor(private readonly all: string) {
    const first = all.indexOf("\n"),
      second = all.indexOf("\n", first + 1);
    if (second < 0 || all.slice(0, first) !== outlineOf(PROBE)) return;
    const index = all.slice(first + 1, second).split(" ");
    for (let i = 0; i + 1 < index.length; i += 2) this.places.set(index[i], second + 1 + (Number(index[i + 1]) | 0));
  }

  /** `text` is new, and one of the scripts if it is not short. */
  giveTo(text: Text): void {
    const place = text.length < SHORTEST ? undefined : this.places.get(keyOf(text.whole));
    if (place !== undefined) give(this.all, place, text);
  }
}

/** The outline at `place`, to a text that is new. */
export function give(all: string, place: int, text: Text): void {
  const numbers = new Numbers(all, place);
  for (let count = numbers.next(); count > 0; count--) {
    const from = numbers.next();
    text.names.of(text.units.slice(from, from + numbers.next()));
  }
  const kinds: i32[] = [];
  for (let count = numbers.next() * 3; count > 0; count--) kinds.push(numbers.next());
  let start = 0;
  for (let count = numbers.next(); count > 0; count--) {
    start = (start + numbers.next()) | 0;
    const end = (start + numbers.next()) | 0,
      kind = numbers.next() * 3,
      arity = numbers.next(),
      first = text.free.length;
    for (let free = numbers.next(); free > 0; free--) text.free.push(numbers.next() >>> 0);
    text.summaryAt.set(start, text.summaries.length);
    text.summaries.push(start, end, kinds[kind], kinds[kind + 1], arity, kinds[kind + 2], first, text.free.length);
  }
  text.isChecked = true;
}
