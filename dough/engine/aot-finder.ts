"use dough";
import { changedFiles, compileAgain, compileMadeUp, ignoringErrors, isAllowed } from "./aot.ts";
import * as E from "./index.ts";

/** The path and the start. */
export function placeIn(fingerprint: string): string[] {
  const place = fingerprint.slice(0, fingerprint.lastIndexOf(":", fingerprint.lastIndexOf("#")));
  return [place.slice(0, place.lastIndexOf(":")), place.slice(place.lastIndexOf(":") + 1)];
}

/** Compiles what a running program speaks of. */
export class Finder {
  private readonly opened = new Set<string>();
  private readonly tops = new Map<string, Gc<E.Code[]>>();
  private readonly codes = new Map<string, E.Code>();
  private indexed = 0;

  open(path: string): void {
    if (!isAllowed(path)) return;
    if (!this.opened.has(path)) ignoringErrors(() => compileAgain(path));
    this.opened.add(path);
  }

  /** The program has loaded an addition that is older than some of its files. */
  catchUp(): void {
    const changed = new Set<string>(changedFiles());
    if (changed.size > 0) for (const { code } of E.compiled) code.source.isOld ||= changed.has(code.source.base);
    for (const path of changed) this.opened.delete(path);
    for (const path of changed) this.tops.delete(path);
  }

  private index(): void {
    for (; this.indexed < E.compiled.length; this.indexed++) {
      const { code, fingerprint } = E.compiled[this.indexed];
      this.codes.set(fingerprint, code);
      if (!code.isProgram && !code.isEval && !E.isMadeUp(code.source)) continue;
      if (!this.tops.has(code.source.path)) this.tops.set(code.source.path, []);
      this.tops.get(code.source.path)!.push(code);
    }
  }

  /** All that is around the position. */
  private compileAt(outer: E.Code, path: string, start: int): void {
    for (const inner of outer.functions.slice()) {
      const isThere = inner.source.path === path;
      if (isThere ? start < inner.start || start > inner.end : inner.twinOf.length === 0) continue;
      const pending = inner.pending;
      if (pending !== null) ignoringErrors(() => E.compile(inner, pending));
      if (isThere) this.compileAt(inner, path, start);
    }
  }

  find(fingerprint: string): E.Code | undefined {
    const [path, start] = placeIn(fingerprint);
    if (this.codes.has(fingerprint)) return this.codes.get(fingerprint);
    this.open(path);
    this.index();
    for (const top of this.tops.get(path)?.slice() ?? []) this.compileAt(top, path, Number(start) | 0);
    this.index();
    return this.codes.get(fingerprint);
  }

  /** What the profiles describe. */
  findAll(profiles: Gc<string[]>[], madeUp: string[]): void {
    let left = [...new Set<string>(madeUp)];
    for (let before = Infinity; left.length < before; ) {
      for (const lines of profiles) for (let i = 0; lines[i] !== ""; i += 7) this.find(lines[i].slice(lines[i].indexOf(" ") + 1));
      before = left.length;
      left = left.slice().filter(line => !E.attempt(() => compileMadeUp(line), () => true));
    }
  }
}

export const finder = new Finder();
