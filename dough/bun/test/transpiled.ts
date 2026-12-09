"use dough";
// What the transpiler of the test runner makes of files
import { Rewritten } from "../../engine/host/loader.ts";
import { readText, withoutQuery } from "../../engine/host/resolve.ts";
import * as E from "../../engine/index.ts";
import { JSArray, Source } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { runner } from "./runner.ts";

class Mapped extends E.Original {
  constructor(private readonly path: string) {
    super();
  }

  placeFor(line: int, column: int): E.Location | null {
    const found = runner.ask("remap", [this.path, line - 1, column - 1]);
    if (!(found instanceof JSArray)) return null;
    return new E.Location(this.path, E.toInt32(E.getIndex(found, 0)) + 1, E.toInt32(E.getIndex(found, 1)) + 1);
  }

  textOf(path: string): string | null {
    return path === this.path ? readText(path) : null;
  }
}

/** By the number that the report has for the source */
const covered: E.Coverage[] = [];
export const coverage = { isOn: false };

/** How many blocks there are, then where each of them and each function starts and ends, and how often it has run */
export function blocksAndFunctions(source: int): JS[] {
  const { blocks, functions } = covered[source];
  const ofFunctions = [...functions.values()].filter(f => !f.isStaticBlock);
  const known = ofFunctions.filter(f => blocks[f.around].count > 0).map(f => blocks[f.block]);
  const idle = new Set<E.CountedRange>(known.filter(b => b.count === 0));
  const rest = blocks.filter(b => !idle.has(b));
  const all: JS[] = [rest.length];
  for (const b of rest) all.push(b.start, b.end - 1, b.count);
  for (const b of known) all.push(b.start, b.end - 1, Math.min(b.count, 1));
  return all;
}

export function cover(source: Source, url: string, isAsWritten: boolean): void {
  if (!coverage.isOn || runner.ask("coversFile", [url]) !== true) return;
  source.coverage = new E.Coverage();
  runner.ask("noteCoveredText", [url, source.text, covered.push(source.coverage) - 1, isAsWritten]);
}

export class Transpiled {
  private readonly code: string;
  private readonly url: string;
  readonly isCode: boolean;
  readonly isCommonJS: boolean;
  private readonly isAsWritten: boolean;
  readonly dependsOnMore: boolean;
  /** What else has had a say in it */
  flavor: int = 0;

  constructor(
    private readonly path: string,
    language: string,
    isRequired: boolean,
    isReadAside: boolean,
  ) {
    const made = runner.ask("transpile", [path, "", language === "" ? undefined : language, isRequired, 255, isReadAside]);
    if (!(made instanceof JSArray)) throw made;
    this.code = E.toStr(E.getIndex(made, 0));
    this.url = E.toStr(E.getIndex(made, 1));
    this.isCode = [0, 1, 2, 6].includes(E.toInt32(E.getIndex(made, 2)));
    this.isCommonJS = E.getIndex(made, 3) === true;
    this.isAsWritten = E.getIndex(made, 5) === true;
    this.dependsOnMore = E.getIndex(made, 6) === true;
  }

  toLoad(): Rewritten | null {
    if (!this.isCode) return null;
    const source = new Source(this.path, this.code, withoutQuery(this.path));
    source.isAsWritten = true;
    if (!this.isAsWritten) source.original = new Mapped(this.url);
    cover(source, this.url, this.isAsWritten);
    return new Rewritten(source, !this.isCommonJS, this.isCommonJS && !this.isAsWritten);
  }
}
