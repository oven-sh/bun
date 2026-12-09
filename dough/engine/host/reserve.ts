"use dough";
// The functions of Bun's modules that an image has brought do not count as made until their module is asked for, and its classes until their global is.
import { survey, weak } from "dough";
import { Closure, Code, JSObject, Source } from "../index.ts";

/** By module of the image: what it has asked for while it was loaded */
const needs = new Map<string, string[]>();
const loading: string[] = [];
let brought: Weak<Closure | Code> = weak<Closure | Code>(0);
let asked: Set<string> | null = null;
/** How many objects go by the name of a global */
const named = new Map<string, int>();

export function noteUse(global: string): void {
  if (named.size > 0) named.delete(global === "performance" ? "Performance" : global);
}

export function beginLoading(name: string): void {
  needs.set(name, []);
  loading.push(name);
}

export function endLoading(): void {
  loading.pop();
}

export function noteNeed(name: string): void {
  needs.get(loading.at(-1) ?? "")?.push(name);
}

export function noteAsking(name: string): void {
  if (needs.size > 0) (asked ??= new Set<string>()).add(name);
}

export function noteWhatIsBrought(globalOf: (o: JSObject) => string): void {
  const all: (Closure | Code)[] = [];
  survey<void>(() => {}, ({ values }) => {
    for (const v of values) if ((v instanceof Closure && !v.code.source.isNative) || (v instanceof Code && !v.source.isNative)) all.push(v);
    for (const v of values) if (v instanceof JSObject) named.set(globalOf(v), (named.get(globalOf(v)) ?? 0) + 1);
  });
  named.delete("");
  brought = weak<Closure | Code>(all.length);
  for (let i = 0; i < all.length; i++) brought[i] = all[i];
}

function whatIsUsed(): Set<string> {
  const used = new Set<string>();
  const pending = asked === null ? [] : [...asked];
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    if (used.has(name)) continue;
    used.add(name);
    for (const other of needs.get(name) ?? []) pending.push(other);
  }
  return used;
}

/** It, and those of the image that have asked for it */
export function withWhatNeeds(name: string): Set<string> {
  const all = new Set<string>([name]);
  for (let before = 0; before < all.size; ) {
    before = all.size;
    for (const [other, its] of needs) if (its.some(it => all.has(it))) all.add(other);
  }
  return all;
}

export function countOfSpare(counts: (name: string) => boolean): int {
  const used = whatIsUsed();
  return [...needs.keys()].filter(name => !used.has(name) && counts(name)).length;
}

/** Whether a module has not been asked for */
export function whatIsSpare(): (source: Source) => boolean {
  const used = whatIsUsed(), known = new Map<Source, boolean>();
  return source => {
    const before = known.get(source);
    if (before !== undefined) return before;
    const name = source.path.slice("node:".length), isSpare = needs.has(name) && !used.has(name);
    known.set(source, isSpare);
    return isSpare;
  };
}

export function eachInReserve(visit: (spare: Closure | Code) => void): void {
  const isSpare = whatIsSpare();
  let last: Source | null = null, was = false;
  for (let i = 0; i < brought.length; i++) {
    const v = brought[i];
    if (v == null) continue;
    const { source } = v instanceof Closure ? v.code : v;
    if (source !== last) was = isSpare((last = source));
    if (was) visit(v);
  }
}

export function eachClassInReserve(visit: (name: string, count: int) => void): void {
  for (const [name, count] of named) visit(name, count);
}

export function forgetClasses(): void {
  named.clear();
}
