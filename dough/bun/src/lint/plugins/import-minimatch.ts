"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, bytesNear } from "../../../rust/bytes.ts";
import { isSomeAnd } from "../../../rust/core.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { Vec, mappedList } from "../../../rust/vec.ts";
import { Minimatch, MinimatchOptions } from "../glob.ts";
import { objectGet, objectHas, objectObject, objectStr } from "../options.ts";
import { joinNormalized, portable } from "../paths.ts";
import { type Json, jsonIsTruthy } from "../../sema/json.ts";

/** `minimatch(path, pattern)` */
export function newGlob(pattern: Bytes): Minimatch {
  return Minimatch.new(pattern);
}

/** `minimatch(path, pattern, patternOptions || { nocomment: true })` for an element of `pathGroups`. */
export function globForPathGroup(group: Lasting<[Pinned<Buf>, Json][]>): Minimatch {
  const options = objectObject(group, "patternOptions");
  const json = objectGet(options, "dot");
  const dot = json !== null && jsonIsTruthy(json);
  const nocomment = !objectHas(group, "patternOptions") || isSomeAnd(objectGet(options, "nocomment"), json => jsonIsTruthy(json));
  const json2 = objectGet(options, "nonegate");
  const nonegate = json2 !== null && jsonIsTruthy(json2);
  const json3 = objectGet(options, "flipNegate");
  const flipNegate = json3 !== null && jsonIsTruthy(json3);
  const json4 = objectGet(options, "matchBase");
  const matchBase = json4 !== null && jsonIsTruthy(json4);
  const json5 = objectGet(options, "nocase");
  const nocase = json5 !== null && jsonIsTruthy(json5);
  const json6 = objectGet(options, "noext");
  const options2 = new MinimatchOptions(
    dot,
    nocomment,
    nonegate,
    flipNegate,
    matchBase,
    nocase,
    /* noext */ json6 !== null && jsonIsTruthy(json6),
    /* isVersion3 */ true,
  );
  const pattern = objectStr(group, "pattern") ?? "";
  return Minimatch.with(bytesNear(pattern), options2);
}

/** `minimatch(path, pattern, { matchBase: true })` */
export function globMatchingBase(pattern: Bytes): Minimatch {
  "use inline";
  const options = new MinimatchOptions(
    /* dot */ false,
    /* nocomment */ false,
    /* nonegate */ false,
    /* flipNegate */ false,
    /* matchBase */ true,
    /* nocase */ false,
    /* noext */ false,
    /* isVersion3 */ true,
  );
  return Minimatch.with(pattern, options);
}

/** `path` uses `/` as its separator. */
export function globMatches(self: Minimatch, path: Bytes): boolean {
  return self.matches(path);
}

/** `globs.some((glob) => minimatch(path, glob) || minimatch(path, join(process.cwd(), glob)))` */
export class GlobsFromCwd implements Value {
  readonly parsedAt: Inline<Lasting<(Pinned<Vec<[Minimatch, Minimatch]>> | null)[]>, 1>;

  get parsed(): Pinned<Vec<[Minimatch, Minimatch]>> | null {
    return this.parsedAt[0];
  }

  set parsed(x: Pinned<Vec<[Minimatch, Minimatch]>> | null) {
    this.parsedAt[0] = x;
  }

  constructor(
    readonly patterns: Inline<Pinned<Vec<Bytes>>>,
    /** Each glob twice: as written, and joined to the cwd. Parsed once, because every file in a run has the same cwd. */
    parsed: Pinned<Vec<[Minimatch, Minimatch]>> | null,
  ) {
    this.parsedAt = [parsed];
  }

  static new(patterns: Lasting<string[]>): GlobsFromCwd {
    "use inline";
    return new GlobsFromCwd(mappedList<string, Bytes>(patterns, item => bytesNear(item)).moved(), null);
  }

  /** `path` uses `/` as its separator. */
  matches(this: Pinned<GlobsFromCwd>, cwd: Bytes, path: Bytes): boolean {
    const all = (): Pinned<Vec<[Minimatch, Minimatch]>> => {
      const all2 = this.patterns.all();
      return mappedList<Bytes, [Minimatch, Minimatch]>(all2, item => [
        newGlob(portable(cwd, item).bytes()),
        newGlob(joinNormalized(cwd, item).bytes()),
      ]);
    };
    makeOnce(this.parsedAt, 0, () => all());
    const minimatchs = this.parsedAt[0]!.all();
    let found: boolean = false;
    outer: for (const part of minimatchs) {
      for (const item of [part[0], part[1]] as const) {
        if (globMatches(item, path)) {
          found = true;
          break outer;
        }
      }
    }
    return found;
  }
}
