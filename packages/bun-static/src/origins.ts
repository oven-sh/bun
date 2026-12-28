// Where the text that is compiled came from. The stages that edit a bundle keep no record of that, so their result is compared with it.

import { relative } from "node:path";
import { types } from "node:util";
import type { Edit } from "./sloppy";

export interface SourceMap {
  /** Relative to the directory of the build. */
  sources: string[];
  sourcesContent: string[];
  mappings: string;
}
export interface Origin {
  file: string;
  line: number;
  column: number;
}

/** New text that is longer than this is code of its own, and no replacement of what was there. */
const MAX_REPLACEMENT = 2000;
/** In the place of a character that is not shown. As in dynamic.h. */
export const UNWRITTEN = "\x1a";
const NUMBERED = /(?<![\w$])[A-Za-z_$][\w$]*(?<=\d)(?![\w$])/g;
const NAMED_FUNCTION =
  /\b(?:function\*? |class )([\w$]*(?:\d|_default))(?![\w$])|(?<![\w$.])([\w$]*(?:\d|_default)) (?:\?\?|\|\|)?= (?=async |function\b|class\b|\(.*=>)/dg;

/** Those of dead zones, as modules/zones.ts and modules/bindings.ts write them. What they guard is most often just a variable. */
const CHECK =
  /(\(|\{ )(?:[^\s()]+ \|\| __isReady_*|[^\s()]+ < \d+ && __tooEarly)\("([^"]*)"\), (?:([^\s()]+)\)(?<![+-]\))(?<!, [+-]\S*)|0; )?/g;
/** The text of a function may be run elsewhere. A file that is a bundle itself, or quotes one, has such names of its own. */
function withoutHelpers(text: string, isSpelled: (name: string, at: number) => boolean) {
  text = text.replace(/__(?<![\w$.]__)(?:require|module)(?=\(")/g, (name, at) =>
    isSpelled(name, at) ? name : "require".padEnd(name.length, UNWRITTEN),
  );
  if (!text.includes("__isReady") && !text.includes("__tooEarly")) return text;
  return text.replace(CHECK, (all, opening, written, name) =>
    (name ? (name.startsWith(written) ? written : name) : opening).padEnd(all.length, UNWRITTEN),
  );
}

/** The index of the last one that is at most `value`, or -1. */
export function lastUpTo(sorted: ArrayLike<number>, value: number) {
  let n = -1;
  for (let step = 1 << (31 - Math.clz32(sorted.length | 1)); step; step >>= 1)
    if (n + step < sorted.length && sorted[n + step] <= value) n += step;
  return n;
}
export const shownPath = (file: string) => (/^(\.\.)?\//.test(file) ? file : `./${file}`);
export function lineStarts(text: string) {
  const starts = [0];
  for (const line = /\r\n?|[\n\u2028\u2029]/g; line.test(text);) starts.push(line.lastIndex);
  return starts;
}

/** Without running any of the program's code. */
function inheritedText(o: object | null, key: string): string | undefined {
  if (!o || types.isProxy(o)) return;
  const d = Object.getOwnPropertyDescriptor(o, key);
  return !d ? inheritedText(Object.getPrototypeOf(o), key) : typeof d.value === "string" ? d.value : undefined;
}
/** The header and the frames, as Bun writes them. In a context, `Error.captureStackTrace` is JavaScriptCore's, which has no header. */
function linesOfStack(error: { stack: string }, file: string) {
  const lines = error.stack.split("\n    at ");
  if (lines.length > 1 || !error.stack.includes(`@${file}:`)) return lines;
  const header = [inheritedText(error, "name") ?? "Error", inheritedText(error, "message")].filter(Boolean).join(": ");
  const frames = error.stack.split("\n").flatMap(frame => {
    const [name, place] = frame.split(/@(.*)/);
    if (name === "global code") return [];
    return `${name || "<anonymous>"} (${place === "[native code]" ? "unknown" : place || "native:1:11"})`;
  });
  return [header, ...frames];
}
/** Puts original positions in the stack of an error that `script` has made during the build, and leaves out the compiler's frames. */
export function stackMender(origins: Origins, script: string, file: string) {
  const [find, starts] = [origins.finder(script), lineStarts(script)];
  return (error: any) => {
    const [header, ...frames] = linesOfStack(error, file);
    let first: Origin | undefined;
    const end = frames.findIndex(frame => frame.startsWith("runInContext "));
    const shown = frames.slice(0, end >>> 0).flatMap(frame => {
      const [, name, from, line, column] = /^(?:(.*) \()?(.*):(\d+):(\d+)\)?$/.exec(frame) ?? [];
      if (!line || from === "native" || from === "unknown") return frame;
      const origin = from === file && name && find(starts[+line - 1] + +column - 1);
      if (!origin) return [];
      first ??= origin;
      const place = `${origin.file}:${origin.line}:${origin.column}`;
      return name === "__build_main" ? place : `${name} (${place})`;
    });
    Reflect.set(error, "stack", [header, ...shown].join("\n    at "));
    if (first && Object.getOwnPropertyDescriptor(error, "sourceURL")?.value === file)
      for (const [key, value] of Object.entries(first)) Reflect.set(error, key === "file" ? "sourceURL" : key, value);
  };
}

/** The stretches that two texts share, by patience diff: of lines first, then of tokens. */
function align(a: string, b: string, skipped: number) {
  const [starts, ends, shifts]: number[][] = [[], [], []];
  function share(from: number, to: number, shift: number) {
    if (ends.at(-1) === from && shifts.at(-1) === shift) ends[ends.length - 1] = to;
    else if (from < to) (starts.push(from), ends.push(to), shifts.push(shift));
  }
  function uniquePieces(text: string, from: number, to: number, pattern: RegExp) {
    const found = new Map<string, number>();
    for (const { 0: piece, index } of text.slice(from, to).matchAll(pattern))
      found.set(piece, found.has(piece) ? -1 : from + index);
    return found;
  }
  function anchors(i: number, iEnd: number, j: number, jEnd: number, pattern: RegExp) {
    type Anchor = { i: number; j: number; before?: Anchor };
    const others = uniquePieces(b, j, jEnd, pattern);
    const [tops, piles]: [number[], Anchor[]] = [[], []];
    for (const [piece, at] of uniquePieces(a, i, iEnd, pattern)) {
      const other = others.get(piece) ?? -1;
      if (at < 0 || other < 0) continue;
      const n = lastUpTo(tops, other) + 1;
      [tops[n], piles[n]] = [other, { i: at, j: other, before: piles[n - 1] }];
    }
    for (let n = piles.length - 1; n > 0; n--) piles[n - 1] = piles[n].before!;
    return piles;
  }
  function between(i: number, iEnd: number, j: number, jEnd: number, depth: number) {
    const [first, last] = [i, iEnd];
    while (i < iEnd && j < jEnd && a.charCodeAt(i) === b.charCodeAt(j)) (i++, j++);
    while (i < iEnd && j < jEnd && a.charCodeAt(iEnd - 1) === b.charCodeAt(jEnd - 1)) (iEnd--, jEnd--);
    share(first, i, j - i);
    for (const pattern of i < iEnd && j < jEnd && depth < 20 ? [/\S.{7,}/g, /[\w$]+|\S/g] : []) {
      const found = anchors(i, iEnd, j, jEnd, pattern);
      if (!found.length) continue;
      for (const next of found) (between(i, next.i, j, next.j, depth + 1), ({ i, j } = next));
      between(i, iEnd, j, jEnd, depth + 1);
      break;
    }
    share(iEnd, last, jEnd - iEnd);
  }
  between(skipped, a.length, 0, b.length, 0);
  return { starts, ends, shifts };
}

interface PackedOrigins extends Pick<Origins, "text" | "map" | "commonJS"> {
  columns: Int32Array[];
  earlier: (readonly [string, PackedOrigins])[];
  shown: Map<string, string>;
}
export class Origins {
  /** Of each mapping: where it is in the text, then its file, line and column. */
  #columns: Int32Array[];
  /** The files that were transpiled and edited before the bundler got them. */
  earlier = new Map<string, Origins>();
  /** The files whose top level is a function in Bun. */
  commonJS = new Set<string>();

  constructor(
    public text: string,
    public map: SourceMap,
  ) {
    const digits = new Int8Array(128);
    [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"].forEach(
      (c, n) => (digits[c.charCodeAt(0)] = n),
    );
    const [{ mappings }, lines, sums] = [map, map.mappings ? lineStarts(text) : [], [0, 0, 0, 0, 0]];
    const columns = sums.slice(1).map(() => new Int32Array(Math.ceil(mappings.length / 5) + 1));
    let count = 0;
    for (let at = 0, line = 0, field = 0, value = 0, shift = 0; at < mappings.length; at++) {
      const c = mappings.charCodeAt(at);
      if (c === 59) sums[0] = lines[++line];
      if (c === 59 || c === 44) field = 0;
      else if (((value |= (digits[c] & 31) << shift), (shift += 5), digits[c] < 32)) {
        sums[field++] += value & 1 ? -(value >>> 1) : value >>> 1;
        value = shift = 0;
        if (field === 4) for (let n = (count++, 0); n < 4; n++) columns[n][count - 1] = sums[n];
      }
    }
    this.#columns = columns.map(column => column.subarray(0, count));
  }
  /** Of what a transpiler with an inline source map has made. */
  static inline(output: string, file: string) {
    const at = output.lastIndexOf("\n//# sourceMappingURL=");
    const map = at < 0 ? { mappings: "" } : JSON.parse(atob(output.slice(output.indexOf(",", at) + 1)));
    return new Origins(at < 0 ? output : output.slice(0, at), { ...map, sources: [file] });
  }
  /** As plain data, for another process. */
  pack(): PackedOrigins {
    const { text, map, commonJS } = this;
    const earlier = Array.from(this.earlier, ([file, origins]) => [file, origins.pack()] as const);
    const shown = new Map(map.sources.map(file => [file, this.pathOf(file)]));
    return {
      text,
      map: { ...map, mappings: "" },
      columns: this.#columns.map(c => c.slice()),
      earlier,
      commonJS,
      shown,
    };
  }
  static unpack({ text, map, columns, earlier, commonJS, shown }: PackedOrigins) {
    const origins = Object.assign(new Origins(text, map), { commonJS });
    origins.#columns = columns;
    origins.pathOf = file => shown.get(file)!;
    for (const [file, packed] of earlier) origins.earlier.set(file, Origins.unpack(packed));
    return origins;
  }

  protected pathOf = shownPath;
  /** Gives the files other names in stack traces. */
  show(pathOf: (file: string) => string) {
    this.pathOf = pathOf;
    this.commonJS = new Set([...this.commonJS].map(pathOf));
    for (const origins of this.earlier.values()) origins.show(pathOf);
  }
  /** Of a text that has stretches of others. Each says where it starts, and what has no `origins` is hidden. */
  static joined(text: string, stretches: Iterable<{ at: number; origins?: Origins; from: number; to: number }>) {
    const map: SourceMap = { sources: [], sourcesContent: [], mappings: "" };
    const [firstFiles, columns] = [new Map<SourceMap, number>(), [[], [], [], []] as number[][]];
    const add = (...row: number[]) => row.forEach((x, n) => columns[n].push(x));
    let last: Origins | undefined;
    for (const { at, origins, from, to } of stretches) {
      const goesOn = last === (last = origins);
      if (!origins) {
        add(at, -1, 0, 0);
        continue;
      }
      const first = firstFiles.getOrInsertComputed(origins.map, ({ sources, sourcesContent }) => {
        map.sourcesContent.push(...sources.map((_, n) => sourcesContent?.[n] ?? ""));
        return map.sources.push(...sources) - sources.length;
      });
      const [positions, files, lines, offsets] = origins.#columns;
      for (
        let n = goesOn ? lastUpTo(positions, from - 1) + 1 : Math.max(lastUpTo(positions, from), 0);
        positions[n] < to;
        n++
      )
        add(at + Math.max(positions[n] - from, 0), first + files[n], lines[n], offsets[n]);
    }
    const joined = new Origins(text, map);
    joined.#columns = columns.map(column => Int32Array.from(column));
    return joined;
  }
  /** Of an edited version of the text. */
  after(edited: string) {
    if (edited.length === this.text.length) return this;
    const { starts, ends, shifts } = align(edited, this.text, 0);
    return Origins.joined(
      edited,
      starts.map((at, n) => ({ at, origins: this, from: at + shifts[n], to: ends[n] + shifts[n] })),
    );
  }
  /** The same if the edits are known. They have to be in order. */
  afterEdits(edited: string, edits: Edit[]) {
    if (!edits.length) return this;
    const [{ map, earlier, commonJS }, [positions, ...rest]] = [this, this.#columns];
    let [n, shift] = [0, 0];
    const moved = positions.map(position => {
      for (; edits[n]?.[1] <= position; n++) shift += edits[n][0] + edits[n][2].length - edits[n][1];
      return position + shift;
    });
    const origins = Object.assign(new Origins(edited, { ...map, mappings: "" }), { earlier, commonJS });
    origins.#columns = [moved, ...rest];
    return origins;
  }

  #lines = new Map<number, number[]>();
  #offsetOf(n: number) {
    const [, files, lines, columns] = this.#columns;
    const starts = this.#lines.getOrInsertComputed(files[n], file => lineStarts(this.map.sourcesContent[file] ?? ""));
    return starts[lines[n]] + columns[n];
  }
  fileAt(position: number) {
    const [positions, files] = this.#columns;
    return files[lastUpTo(positions, position)];
  }
  lineAt(position: number) {
    const [positions, , lines] = this.#columns;
    return lines[lastUpTo(positions, position)];
  }
  /** The name that the program has in that place. */
  wordAt(position: number) {
    const [positions, files] = this.#columns;
    const n = lastUpTo(positions, position);
    const word = Object.assign(/[\w$]*/y, { lastIndex: this.#offsetOf(n) });
    return (positions[n] === position && word.exec(this.map.sourcesContent[files[n]] ?? "")?.[0]) || "";
  }
  /** For each file, the lines of the text that have something of it. */
  linesByFile() {
    const [{ text }, [positions, files]] = [this, this.#columns];
    const lines = this.map.sources.map(() => [] as string[]);
    for (let n = 0, end = 0; n < files.length; n++)
      if (positions[n] >= end || files[n] !== files[n - 1])
        lines[files[n]]?.push(
          text.slice(text.lastIndexOf("\n", positions[n]) + 1, (end = text.indexOf("\n", positions[n]) >>> 0)),
        );
    return lines;
  }
  /** What the variable there was declared with, before the bundler made a `var` of it. */
  keywordBefore(position: number) {
    const [positions, files] = this.#columns;
    const n = lastUpTo(positions, position);
    if (positions[n] !== position) return;
    const at = this.#offsetOf(n);
    return /\b(let|const) ?$/.exec(this.map.sourcesContent[files[n]]?.substring(at - 7, at))?.[1];
  }
  /** Whether the program has a variable there, and not a member of something. */
  isVariableAt(position: number) {
    const [positions, files] = this.#columns;
    const n = lastUpTo(positions, position);
    const variable = Object.assign(/(?<![^.]\.\s*)[\w$]+\s*(?:[(`<)]|(?:\?\.|!)\()/y, { lastIndex: this.#offsetOf(n) });
    return variable.test(this.map.sourcesContent[files[n]] ?? "");
  }
  /** What the functions and classes that the bundler has renamed were called. */
  names() {
    const [positions, files] = this.#columns;
    const names = new Map<string, string>();
    for (const match of this.text.matchAll(NAMED_FUNCTION)) {
      const [name, [at]] = [match[1] ?? match[2], match.indices![1] ?? match.indices![2]!];
      const n = lastUpTo(positions, at);
      if (n < 0) continue;
      const [written] = /^[\w$]*/.exec(
        this.map.sourcesContent[files[n]]?.substr(this.#offsetOf(n), name.length) ?? "",
      )!;
      const isNumbered = written && name.startsWith(written) && /^\d*$/.test(name.slice(written.length));
      const original = isNumbered ? written : /_default\d*$/.test(name) ? "default" : name;
      names.set(name, (names.get(name) ?? original) === original ? original : name);
    }
    return names;
  }

  /** Where the numbers that the bundler has added to names start and end. A file has each name restored everywhere or nowhere. */
  #addedNumbers() {
    const [positions, files] = this.#columns;
    const { sourcesContent } = this.map;
    const byFile = new Map<number, Map<string, { length?: number }>>();
    const found: [start: number, end: number, original: { length?: number }][] = [];
    const word = /[\w$]*/y;
    let n = -1;
    for (const { 0: name, index } of this.text.matchAll(NUMBERED)) {
      while (positions[n + 1] <= index) n++;
      const source = sourcesContent?.[files[n]];
      if (!source) continue;
      const names = byFile.getOrInsertComputed(
        files[n],
        () => new Map([...new Set(source.match(NUMBERED))].map(name => [name, { length: 0 }])),
      );
      const original = names.getOrInsert(name, {});
      if (original.length === 0) continue;
      found.push([index, index + name.length, original]);
      if (positions[n] < index) continue;
      word.lastIndex = this.#offsetOf(n);
      const [written, stem] = [word.exec(source)?.[0], name.replace(/\d+$/, "")];
      if (written?.startsWith(stem)) original.length = written === stem ? stem.length : 0;
    }
    return found.flatMap(([start, end, { length }]) => (length ? [[start + length, end]] : []));
  }
  #numbers?: number[][];
  #aligned?: { edited: string } & ReturnType<typeof align>;
  #align(edited: string, skipped: number) {
    if (this.#aligned?.edited !== edited) this.#aligned = { edited, ...align(edited, this.text, skipped) };
    return this.#aligned;
  }
  /** Does the slow part of `asWritten` and `finder` in advance. */
  prepare(edited: string, skipped = 0) {
    if (!this.#columns[0].length) return;
    this.#align(edited, skipped);
    this.#numbers ??= this.#addedNumbers();
  }
  /** For the text of functions and of errors: an edited version of the text, with UNWRITTEN for those numbers. */
  asWritten(edited: string, skipped = 0) {
    const { starts, ends, shifts } = this.#align(edited, skipped);
    const pieces: string[] = [];
    let [at, run] = [0, 0];
    for (const [from, to] of (this.#numbers ??= this.#addedNumbers())) {
      while (ends[run] + shifts[run] < to) run++;
      if (!(starts[run] + shifts[run] < from)) continue;
      pieces.push(edited.slice(at, from - shifts[run]), UNWRITTEN.repeat(to - from));
      at = to - shifts[run];
    }
    const [[positions, files], spelled] = [this.#columns, new Map<string, boolean>()];
    return withoutHelpers(pieces.join("") + edited.slice(at), (name, index) => {
      const run = lastUpTo(starts, index);
      const file = files[lastUpTo(positions, Math.min(index, ends[run]) + shifts[run])];
      return spelled.getOrInsertComputed(name + file, () => !!this.map.sourcesContent?.[file]?.includes(name + "("));
    });
  }

  /**
   * For positions in an edited version of the text, whose first `skipped` characters are new.
   * What the build has added gives undefined, and the helpers of the bundler give null.
   */
  finder(edited: string, skipped = 0): (position: number) => Origin | null | undefined {
    const { starts, ends, shifts } = this.#align(edited, skipped);
    const [positions, files, lines, columns] = this.#columns;
    const { sources, sourcesContent } = this.map;
    const finders = sources.map((file, n) => this.earlier.get(file)?.finder(sourcesContent[n]));
    const shown = sources.map(this.pathOf);
    return position => {
      const run = lastUpTo(starts, position);
      const gap = (starts[run + 1] ?? edited.length) - ends[run];
      if (run < 0 || (position > ends[run] && gap > MAX_REPLACEMENT)) return;
      const at = Math.min(position, ends[run]) + shifts[run];
      // A function that is called on the spot ends in front of its parenthesis.
      const n = lastUpTo(positions, at + +this.text.startsWith("})(", at - 1));
      if (n < 0 || files[n] < 0) return null;
      return (
        finders[files[n]]?.(this.#offsetOf(n)) ?? {
          file: shown[files[n]],
          line: lines[n] + 1,
          column: columns[n] + 1,
        }
      );
    };
  }
}

/** Of a file that is compiled as it is. An edited version has more in front, and all of the file in its place. */
export class OwnOrigins extends Origins {
  constructor(text: string, path: string) {
    super(text, { sources: [relative(".", path)], sourcesContent: [], mappings: "" });
  }
  override asWritten(edited: string) {
    return edited;
  }
  override finder(edited: string) {
    const [file, starts] = [this.pathOf(this.map.sources[0]), lineStarts(this.text)];
    const head = edited.length - this.text.length;
    let line = 0;
    return (position: number) => {
      if ((position -= head) < 0) return;
      if (Math.abs(position - starts[line]) > 2000) line = lastUpTo(starts, position);
      while (position < starts[line]) line--;
      while (line + 1 < starts.length && starts[line + 1] <= position) line++;
      return { file, line: line + 1, column: position - starts[line] + 1 };
    };
  }
}
