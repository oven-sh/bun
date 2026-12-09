"use on demand";
"use among threads";
import { Buf, concat, hasByte, stripPrefix, stripPrefixBytes } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, isText } from "../../../rust/bytes.ts";
import { Ref, failureOf, orNull } from "../../../rust/core.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { parseUsize } from "../../../rust/integers.ts";
import { pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, ch, latin1, letters } from "dough";
import { contains, immutableLastIndexOfChar, rsplitOnceChar, splitOnceChar } from "../../bun-core/string/immutable.ts";
import { fdCwd, fdStdout, zBoxAsZstr, zBoxFromBytes } from "../../bun-core/util.ts";
import { boxU8sCmp } from "../../common/answers.ts";
import { ThrownUsizeAndUsize } from "../../common/records.ts";
import { BTreeMap, placeOf } from "../../model/alloc/collections/btree/map.ts";
import { borrow } from "../../model/sys/file.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { mkdirRecursive } from "../../sys/index.ts";

export function writeLine(line: string): void {
  let result: true | ThrownSysErrorError;
  try {
    borrow(fdStdout()).writeAll(bytesOf(`${line}\n`));
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = e;
  }
}

export function readFile(path: Bytes): Pinned<Buf> | null {
  "use inline";
  return orNull(() => File.readFromFd(fdCwd(), path), ThrownSysErrorError);
}

/** Creates the parent directory if it's missing. Errors are ignored because the files are only for debugging. */
export function writeFile(path: Bytes, contents: Bytes): void {
  const end = immutableLastIndexOfChar(path, ch("/"));
  if (end !== null && end > 0) failureOf(() => mkdirRecursive(path.subarray(0, end)), ThrownSysErrorError);
  failureOf(() => File.writeFileFd(fdCwd(), zBoxAsZstr(zBoxFromBytes(path)), contents), ThrownSysErrorError);
}

/**
 * A decompressed archive of many small files, written by `test/cli/format/bundle.ts`. Each file is stored as
 * `=== /<path> <length in bytes>\n`, the bytes, `\n`.
 */
export class Bundle implements Value {
  constructor(readonly files: Inline<Pinned<BTreeMap<Bytes, Bytes>>>) {}

  static default(): Pinned<Bundle> {
    return new Bundle(BTreeMap.default());
  }

  /** Returns `null` if `bytes` is malformed. */
  static parse(bytes: Bytes): Pinned<Bundle> | null {
    const bundle = Bundle.default();
    let rest = bytes;
    while (rest.length !== 0) {
      const self_ = stripPrefix(rest, "=== /");
      if (self_ === null) return null;
      const parts = splitOnceChar(self_, 10);
      if (parts === null) return null;
      const [header, after] = parts;
      const onceChar = rsplitOnceChar(header, ch(" "));
      if (onceChar === null) return null;
      const [path, length] = onceChar;
      if (!isUtf8(length)) return null;
      const length2 = parseUsize(latin1(length), 10);
      if (length2 === null) return null;
      if (length2 > after.length) return null;
      bundle.insert(path, after.subarray(0, length2));
      if (length2 > after.length) return null;
      const prefix = stripPrefix(after.subarray(length2), "\n");
      if (prefix === null) return null;
      rest = prefix;
    }
    return bundle;
  }

  insert(this: Pinned<Bundle>, path: Bytes, contents: Bytes): void {
    this.files.insert(path, contents, boxU8sCmp);
  }

  read(this: Pinned<Bundle>, path: Bytes): Bytes | null {
    const place = placeOf<Bytes>(this.files.keys.all(), path, boxU8sCmp);
    const result = place instanceof ThrownUsizeAndUsize ? null : place;
    return result !== null ? this.files.values.room[result[0]].room[result[1]] : null;
  }
}

export const enum Failure {
  SyntaxError,
  /** A bug in the formatter. */
  Other,
}

/** The command-line arguments after the bundle's path. */
export class Flags implements Value {
  constructor(
    /** `--filter=text`: only run cases whose path contains the text. */
    public filter: Bytes | null,
    /** `--languages=js,jsx`: only run these directories of Prettier's tests. */
    readonly languages: Bytes | null,
    /** `--report=directory`: write each failure's expected and actual output there. */
    readonly report: Bytes | null,
    /** `--table`: also print the counts per directory. */
    readonly table: boolean,
    /** `--every=n --first=i`: run every n-th case, starting at the i-th. */
    readonly every: usize,
    readonly first: usize,
  ) {}

  static parse(args: Lasting<Bytes[]>): Pinned<Flags> {
    const flag = (name: Bytes): Bytes | null => {
      let found: Bytes | null = null;
      for (const arg of args) {
        const f = (it: Bytes): Bytes | null => {
          const rest = stripPrefix(it, "--");
          if (rest === null) return null;
          const prefixBytes = stripPrefixBytes(rest, name);
          if (prefixBytes === null) return null;
          return stripPrefix(prefixBytes, "=");
        };
        const argF = f(arg);
        if (argF !== null) {
          found = argF;
          break;
        }
      }
      return found;
    };
    const number = (name: Bytes): usize | null => {
      const nameFlag = flag(name);
      if (nameFlag !== null) {
        const f = (it: Bytes): usize | null => {
          if (!isUtf8(it)) return null;
          return parseUsize(latin1(it), 10);
        };
        return f(nameFlag);
      }
      return null;
    };
    return new Flags(
      /* filter */ flag(letters("filter")),
      /* languages */ flag(letters("languages")),
      /* report */ flag(letters("report")),
      /* table */ args.some(other => isText(other, "--table")),
      /* every */ Math.max(number(letters("every")) ?? 1, 1),
      number(letters("first")) ?? 0,
    );
  }

  matchesFilter(this: Pinned<Flags>, id: Bytes): boolean {
    "use inline";
    const str = this.filter;
    return str === null || contains(id, str);
  }

  /** `name` is the case's name followed by its options. */
  writeReport(this: Pinned<Flags>, name: Bytes, expected: Bytes, actual: Bytes, input: Bytes): void {
    const directory = this.report;
    if (directory === null) return;
    const name2 = pinned(new Buf());
    name2.reserve(name.length);
    for (const item of name) name2.push(hasByte('/ :#="{},', item) ? ch("_") : item);
    const bytess: Lasting<[Bytes, Bytes][]> = [
      [letters("expected"), expected],
      [letters("actual"), actual],
      [letters("input"), input],
    ];
    for (const [kind, contents] of bytess) writeFile(concat(directory, letters("/"), name2.bytes(), letters("."), kind).bytes(), contents);
  }
}

/**
 * `args` is everything after `--run-prettier-tests` or the like, starting with the bundle's path. Returns false if the
 * bundle couldn't be loaded, or else what `run` returns.
 */
export function runFromCommandLine(args: Lasting<Bytes[]>, run: (a: Pinned<Bundle>, b: Pinned<Flags>) => boolean): boolean {
  const bytes = args.length > 0 ? readFile(args[0]) : null;
  if (bytes === null) {
    writeLine("cannot read the bundle");
    return false;
  }
  const bundle = Bundle.parse(bytes.bytes());
  if (bundle === null) {
    writeLine("the bundle is malformed");
    return false;
  }
  return run(bundle, Flags.parse(args));
}

export class Count implements Value {
  constructor(
    readonly passed: usize,
    readonly total: usize,
  ) {}

  withPassed(value: usize): Count {
    "use inline";
    return new Count(value, this.total);
  }

  withTotal(value: usize): Count {
    "use inline";
    return new Count(this.passed, value);
  }

  static default(): Count {
    return new Count(0, 0);
  }

  add(passed: boolean): Count {
    "use inline";
    let self: Count = this;
    self = self.withPassed(self.passed + bitOf(passed));
    self = self.withTotal(self.total + 1);
    return self;
  }

  merge(other: Count): Count {
    "use inline";
    let self: Count = this;
    self = self.withPassed(self.passed + other.passed);
    self = self.withTotal(self.total + other.total);
    return self;
  }

  fmt(f: Formatter): true | null {
    "use inline";
    f.add(`${this.passed}/${this.total}`);
    return true;
  }
}

/** Inserts `<|>` at the cursor, like Prettier's snapshots. */
export function showCursor(text: Pinned<Buf>, cursor: u32 | null): void {
  if (cursor === null) return;
  let units: usize = 0;
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, text.length]);
  const from = ref.value[0];
  const end = ref.value[1];
  let at2: usize | null = null;
  for (let item = from; item < end; item++) {
    const isStart = (text.room[item] & 192) !== 128;
    const isAtCursor = isStart && units >= cursor;
    units += bitOf(isStart) + bitOf(text.room[item] >= 240);
    if (isAtCursor) {
      at2 = item;
      break;
    }
  }
  const at = at2 ?? text.length;
  const all = "<|>";
  const buf = pinned(new Buf());
  buf.reserve(3);
  for (let i = 0; i < 3; i++) buf.push(all.charCodeAt(i));
  text.splice(at, at, buf);
}

export class ThrownFormatConformanceFailure {
  constructor(readonly error: Failure) {}
}
