"use on demand";
"use among threads";
import {
  Buf,
  bytesOf32,
  charInBytes,
  concat,
  listed,
  orderOfBytes,
  stripPrefix,
  stripPrefixBytes,
  stripSuffix,
  stripSuffixBytes,
  zeros,
} from "../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  cut,
  endsWith,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isAsciiLetter,
  isSame,
  isText,
  isTextInAnyCase,
  kept,
  lower,
  startsWith,
  startsWithText,
  storeWtf8,
} from "../../rust/bytes.ts";
import { Ref, holdsFor, isSomeAnd, orNull, orderOf, unreachable } from "../../rust/core.ts";
import { Formatter, eqIgnoreAsciiCase, u32OfFloat } from "../../rust/formatting.ts";
import { isAscii } from "../../rust/highway.ts";
import { usizeOfInt } from "../../rust/integers.ts";
import { allFrom, anyFrom, both, either, lastPositionFrom, positionFrom } from "../../rust/lists.ts";
import { mappedBytes } from "../../rust/rare.ts";
import { Records, recordsMade, recordsOver } from "../../rust/records.ts";
import { isWhitespaceChar, toLowercaseChar, toUppercaseChar } from "../../rust/texts.ts";
import { beginOnce, endOnce, makeOnce, numberOfThread } from "../../rust/threads.ts";
import { Vec, isSameList, mappedList, pinned, vecCopied, vecOf } from "../../rust/vec.ts";
import { addressOfBytes, addressOfElement, bitOf, catchUp, ch, floatOf, i64, int, latin1, letters, subarray, u64 } from "dough";
import { trimRight } from "../bun-alloc/index.ts";
import { sortedKeyIndex } from "../bun-core/comptime-string-map.ts";
import { ThrownParseIntError, parseUnsigned } from "../bun-core/fmt.ts";
import { eqlCaseInsensitiveAsciiCheckLength, replaceChar, replaceOwned, withoutTrailingSlash } from "../bun-core/index.ts";
import {
  contains,
  containsChar,
  copyLowercaseIfNeeded,
  immutableCountChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfAny,
  indexOfCharUsize,
  isNonEmptyField,
  lastIndexOf,
  lastIndexOfAny,
  split as stringImmutableSplit,
  splitAny,
  splitOnceChar,
} from "../bun-core/string/immutable.ts";
import { u32TryFromWide, vecExprFlagsDefault } from "../common/answers.ts";
import { OfBuf, OfBytes4, OfU32 } from "../common/manuals.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import { type Cow, CowKind, cowDefault_739, cowDeref, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { allocSliceCopy2 } from "../model/alloc/mimalloc-arena.ts";
import { replacen, trimWith } from "../model/bstr/ext-slice.ts";
import type { DynAny } from "../model/core/any.ts";
import { Successors } from "../model/core/iter/sources/successors.ts";
import { Split, SplitN } from "../model/core/slice/iter.ts";
import { init, isSafeToRecurse } from "../model/core/util.ts";
import "../model/rustc-hash.ts";
import { HashMap, hashMapHashMapU8sU32FxBuildHasherDefault_Default } from "../model/std/collections/hash/map.ts";
import { HashSet } from "../model/std/collections/hash/set.ts";
import { Path } from "../paths/index.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { fromPortableSpecifier } from "../paths/portable.ts";
import type { Interner } from "./atom.ts";
import { BindOptions } from "./bind/index.ts";
import { ResolutionMode } from "./hir.ts";
import { type Json, JsonKind, jsonAsArray, jsonAsBool, jsonAsObject, jsonAsStr, jsonEq, jsonGet } from "./json.ts";
import type { FileInInArena } from "./node.ts";
import { type CodeState, resolverReadManifestText } from "./resolve/code.ts";
import { AOT_CONDITION } from "./resolve/code/options.ts";
import { type Session } from "./session.ts";
import {
  GET_OUTPUT_EXTENSION_MTS_ETC,
  GET_OUTPUT_EXTENSION_CTS_ETC,
  PROCESS_RESOLUTION_TABLE,
  SUPPORTED_EXTENSIONS_TS_ETC_2,
  SUPPORTED_EXTENSIONS_CTS_ETC,
  SUPPORTED_EXTENSIONS_MTS_ETC,
} from "./tables.ts";
import {
  ShardedMapOfBytes,
  sharedSort,
  sharedSortBy,
  sharedSortUnstable4,
  sharedSortUnstable6,
  sharedSort_BoolAndU8sAndU8s,
  sharedSort_U8sAndU8s,
  sharedSort_VecU8AndVecU8,
} from "./util.ts";
import { AppendVec } from "./util/memory.ts";
import { ConfigLocationKind, Problem, verifyCompilerOptions } from "./verify.ts";
import { GuardedBy, GuardedBy2 } from "../threading/guarded.ts";
import { hash, hashAsciiLowercase } from "../wyhash/index.ts";

export abstract class DynHost {
  abstract read(a: Bytes): Cow<Bytes, Pinned<Buf>> | null;
  abstract readSource(a: Bytes): Cow<Bytes, Pinned<Buf>>;
  abstract isSeenInPart(a: Bytes): boolean;
  abstract readPartSeenByEveryFile(a: Bytes): Cow<Bytes, Pinned<Buf>>;
  abstract isSeenByEveryFile(a: Bytes, b: u32): boolean;
  abstract origin(a: Bytes): usize;
  abstract takeUnreadable(): Pinned<Vec<Pinned<Buf>>>;
  abstract fileStamp(a: Bytes): FileStamp | null;
  abstract isFile(a: Bytes): boolean;
  abstract isDir(a: Bytes): boolean;
  abstract realpath(a: Bytes): Pinned<Buf>;
  abstract listDir(a: Bytes): Pinned<Vec<Pinned<Buf>>>;
  abstract entries(a: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>];
  abstract isCaseSensitive(): boolean;
  abstract scriptKind(a: Bytes): ScriptKind | null;
  abstract extraFileExtensions(): Lasting<[Pinned<Buf>, ScriptKind][]>;
  abstract scriptsOfPage(a: Bytes): Pinned<Vec<Pinned<Buf>>>;
  abstract parse(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena>;
  abstract parseTopLevel(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> | null;
  abstract parsePackageJson(b: Bytes): Json | null;
  abstract extendedConfig(a: Bytes): DynAny | null;
  abstract cacheExtendedConfig(a: Bytes, b: () => DynAny): void;
  abstract sharedPaths(a: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>): Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>;
  abstract parallel(a: usize, b: (a: usize) => void): void;
  abstract parallelWhile(a: usize, b: (a: usize) => void, c: () => void): void;
  abstract runRegionsInline(a: () => void): void;
  abstract isSingleThreaded(): boolean;
  abstract endsTheProcess(a: boolean): boolean;
  abstract helpersNow(): usize | null;
  abstract withHelpers(a: usize, b: usize, c: (a: usize) => void): void;
  abstract loaded(): void;
  abstract threads(): usize;
  abstract logStepsOfLoad(): ((a: string) => void) | null;
  abstract ioPool(): true | null;
}

const DIRECTORY_ENTRY_TABLE: Lasting<Bytes[]> = [letters("typings"), letters("types"), letters("main")];

const EMIT_SYNTAX_FOR_IMPORT_TABLE: Inline<Lasting<ResolutionMode[]>, 13> = [2, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 1];

const FILE_EXISTS_IF_PROJECT_REFERENCE_DTS_TABLE: Lasting<Bytes[]> = [letters(".ts"), letters(".tsx")];

const FMT_TABLE_7: Inline<Lasting<usize[]>, 14> = [0, 5, 9, 16, 23, 30, 37, 44, 51, 58, 65, 72, 79, 86];

const SUPPORTED_TS_IMPLEMENTATION_EXTENSIONS: [Bytes, Bytes, Bytes, Bytes] = [
  letters(".ts"),
  letters(".tsx"),
  letters(".mts"),
  letters(".cts"),
];

const HAS_TS_IMPLEMENTATION_EXTENSION_TABLE: Lasting<Bytes[]> = [
  SUPPORTED_TS_IMPLEMENTATION_EXTENSIONS[0],
  SUPPORTED_TS_IMPLEMENTATION_EXTENSIONS[1],
  SUPPORTED_TS_IMPLEMENTATION_EXTENSIONS[2],
  SUPPORTED_TS_IMPLEMENTATION_EXTENSIONS[3],
];

const INPUT_FILE_FOR_TABLE: Lasting<Bytes[]> = [letters(".tsx"), letters(".ts"), letters(".jsx"), letters(".js")];

const SUPPORTED_JS_EXTENSIONS_FLAT: [Bytes, Bytes, Bytes, Bytes] = [letters(".js"), letters(".jsx"), letters(".mjs"), letters(".cjs")];

const IS_JAVASCRIPT_TABLE: Lasting<Bytes[]> = [
  SUPPORTED_JS_EXTENSIONS_FLAT[0],
  SUPPORTED_JS_EXTENSIONS_FLAT[1],
  SUPPORTED_JS_EXTENSIONS_FLAT[2],
  SUPPORTED_JS_EXTENSIONS_FLAT[3],
];

const SUPPORTED_EXTENSIONS_TS_ETC: Lasting<Lasting<Bytes[]>[]> = [
  [letters(".ts"), letters(".tsx"), letters(".d.ts"), letters(".js"), letters(".jsx")],
  [letters(".cts"), letters(".d.cts"), letters(".cjs")],
  [letters(".mts"), letters(".d.mts"), letters(".mjs")],
];

const SUPPORTED_EXTENSIONS_TABLE_8: Lasting<Lasting<Bytes[]>[]> = [
  SUPPORTED_EXTENSIONS_TS_ETC_2,
  SUPPORTED_EXTENSIONS_CTS_ETC,
  SUPPORTED_EXTENSIONS_MTS_ETC,
];

const WITH_EXTENSIONS_TABLE: Lasting<Bytes[]> = [letters(".js"), letters(".jsx")];

const WITH_EXTENSIONS_TSX_ETC: Lasting<Bytes[]> = [letters(".tsx"), letters(".ts")];

const WITH_EXTENSIONS_JSX_ETC: Lasting<Bytes[]> = [letters(".jsx"), letters(".js")];

const KEY_LENS_LIBS_TABLE: Bytes = listed([
  3, 3, 6, 3, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 3, 12, 17, 9, 23, 18, 23, 10, 11, 17, 16, 15, 14, 12, 14, 13, 23, 20, 11, 18, 11, 13, 19, 13,
  11, 18, 21, 20, 11, 14, 13, 12, 13, 13, 13, 11, 13, 11, 14, 19, 13, 23, 11, 13, 14, 13, 14, 11, 12, 12, 11, 13, 13, 13, 12, 17, 11, 18,
  17, 13, 14, 13, 19, 13, 17, 14, 11, 15, 14, 13, 20, 13, 13, 14, 13, 13, 13, 14, 15, 14, 12, 17, 11, 17, 17, 12, 11, 19, 15, 18, 10, 17,
]);

function withFirstOfEntered(entered: Entered, value: Bytes): Entered {
  switch (entered.kind) {
    case EnteredKind.Conditions:
      return { kind: EnteredKind.Conditions, first: value, second: entered.second };
    default:
      unreachable();
  }
}

function withSecondOfEntered(entereds: Entered, value: Lasting<[Pinned<Buf>, Json][]>): Entered {
  switch (entereds.kind) {
    case EnteredKind.Conditions:
      return { kind: EnteredKind.Conditions, first: entereds.first, second: value };
    default:
      unreachable();
  }
}

function hostReadSource<T extends Host>(self: T, path: Bytes): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  if ("readSource" in self) return self.readSource!(path);
  return readSource(self, path);
}

type Host = object & {
  readSource?(path: Bytes): Cow<Bytes, Pinned<Buf>>;
} & { read(path: Bytes): Cow<Bytes, Pinned<Buf>> | null };

/**
 * Runs `step` on the calling thread until it returns false, while helper threads each run `work` once.
 *
 * Polls `Host.helpersNow` before every step. When it allows more helpers than are running, the extra ones start and
 * the calling thread keeps stepping. In a build with project references, this lets the threads of finished projects
 * join the remaining ones. `helpers` is the number of helpers that are already running.
 */
export function runWithCurrentHelpers(host: DynHost, helpers: usize, step: () => boolean, work: () => void): void {
  for (;;) {
    const allowed = host.helpersNow() ?? 0;
    if (allowed <= helpers) {
      if (!step()) return;
      continue;
    }
    const extra = allowed - helpers;
    const caller = numberOfThread();
    const pending = GuardedBy2.new<(() => boolean) | null>(step);
    host.withHelpers(extra, extra + 1, given => {
      const isCaller = numberOfThread() === caller;
      const made = pending.lock();
      let x: (() => boolean) | null;
      try {
        const unsynchronizedValue: (() => boolean) | null = made.unsynchronizedValue;
        let x2: (() => boolean) | null;
        if (unsynchronizedValue !== null && isCaller) {
          const old = made.unsynchronizedValue;
          made.unsynchronizedValue = null as (() => boolean) | null;
          x2 = old;
        } else {
          x2 = null;
        }
        x = x2;
      } finally {
        made.drop();
      }
      const step: (() => boolean) | null = x;
      if (step !== null) {
        const step2 = step as () => boolean;
        runWithCurrentHelpers(host, allowed, step2, work);
        return;
      }
      work();
    });
    // Helpers that find nothing to do can claim every index before the calling thread gets one. Its steps aren't
    // finished then.
    const made = pending.lock();
    let holds: boolean;
    try {
      holds = made.unsynchronizedValue === null;
    } finally {
      made.drop();
    }
    if (holds) return;
    helpers = allowed;
  }
}

/** Changes whenever the contents of a file may have changed. */
export class FileStamp implements Value {
  constructor(
    readonly device: u64,
    readonly inode: u64,
    readonly size: u64,
    readonly modified: [i64, i64],
    readonly changed: [i64, i64],
  ) {}

  equals(fileStamp: FileStamp): boolean {
    return (
      this.device === fileStamp.device &&
      this.inode === fileStamp.inode &&
      this.size === fileStamp.size &&
      this.modified[0] === fileStamp.modified[0] &&
      this.modified[1] === fileStamp.modified[1] &&
      this.changed[0] === fileStamp.changed[0] &&
      this.changed[1] === fileStamp.changed[1]
    );
  }
}

/** For a text that can't change while the host exists. */
export const FILE_STAMP_IMMUTABLE: FileStamp = new FileStamp(
  /* device */ 0n,
  /* inode */ 0n,
  /* size */ 0n,
  /* modified */ [0n, 0n],
  /* changed */ [0n, 0n],
);

/**
 * Reads a source file of the program. A file that can't be read is loaded as an empty file and
 * returned by `takeUnreadable`.
 */
export function readSource<Self extends { read(path: Bytes): Cow<Bytes, Pinned<Buf>> | null }>(
  self: Self,
  path: Bytes,
): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  return self.read(path) ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
}

/** True if a file that does not name the file at `path` sees only a part of it. A build reads the rest once a file that it reads names the file. */
export function isSeenInPart<Self>(self: Self, path: Bytes): boolean {
  return false;
}

/** The text of such a file with everything left blank but that part and what makes the text ask for the same files as the whole. */
export function readPartSeenByEveryFile<Self extends Host>(self: Self, path: Bytes): Cow<Bytes, Pinned<Buf>> {
  return hostReadSource(self, path);
}

/** Whether `position` in that text lies in the part. */
export function isSeenByEveryFile<Self>(self: Self, path: Bytes, position: u32): boolean {
  return true;
}

/**
 * When the hosts of one request read different texts at `path`, returns a number that
 * identifies the text this host reads.
 */
export function origin<Self>(self: Self, path: Bytes): usize {
  return 0;
}

/** The paths for which `readSource` has failed since the last call. */
export function takeUnreadable<Self>(self: Self): Vec<Pinned<Buf>> {
  return new Vec<Pinned<Buf>>();
}

/** `null`: the host can't tell whether `readSource` would return the same text later. */
export function fileStamp<Self>(self: Self, path: Bytes): FileStamp | null {
  return null;
}

const JSXEMITS_MAX_LEN: usize = 12;

const JSXEMITS_MIN_LEN: usize = 5;

export const enum JsxEmit {
  None,
  Preserve,
  ReactNative,
  React,
  ReactJsx,
  ReactJsxDev,
}

const VALUES_JSX_EMITS: [JsxEmit, JsxEmit, JsxEmit, JsxEmit, JsxEmit] = [
  JsxEmit.Preserve,
  JsxEmit.ReactNative,
  JsxEmit.React,
  JsxEmit.ReactJsx,
  JsxEmit.ReactJsxDev,
];

export const enum ModuleKind {
  CommonJs,
  Amd,
  Umd,
  System,
  Es2015,
  Es2020,
  Es2022,
  EsNext,
  Node16,
  Node18,
  Node20,
  NodeNext,
  Preserve,
}

/** `core.ScriptTarget`. Ordered: a later target includes everything an earlier one has. */
export const enum ScriptTarget {
  /** `target` isn't specified. */
  None,
  ES5,
  ES2015,
  ES2016,
  ES2017,
  ES2018,
  ES2019,
  ES2020,
  ES2021,
  ES2022,
  ES2023,
  ES2024,
  ES2025,
  ESNext,
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function jsxemitsGetAsciiCaseInsensitive(key: Bytes): JsxEmit | null {
  if (key.length < JSXEMITS_MIN_LEN || key.length > JSXEMITS_MAX_LEN) return null;
  const buf = zeros(12);
  const buf2 = cut(buf, 0, key.length);
  const count = Math.min(buf2.length, key.length);
  for (let i = 0; i < count; i++) {
    const src = key[i];
    buf2[i] = lower(src);
  }
  const all: Lasting<JsxEmit[]> = [VALUES_JSX_EMITS[0], VALUES_JSX_EMITS[1], VALUES_JSX_EMITS[2], VALUES_JSX_EMITS[3], VALUES_JSX_EMITS[4]];
  const at = jsxemitsKeyIndex(buf2);
  return at < 5 ? all[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function jsxemitsKeyIndex(key: Bytes): u32 {
  "use inline";
  switch (key.length) {
    case 5:
      if (isText(key, "react")) return 2;
      return 0xffffffff;
    case 8:
      if (isText(key, "preserve")) return 0;
      return 0xffffffff;
    case 9:
      if (isText(key, "react-jsx")) return 3;
      return 0xffffffff;
    case 12:
      if (isText(key, "react-jsxdev")) return 4;
      if (isText(key, "react-native")) return 1;
      return 0xffffffff;
    default:
      return 0xffffffff;
  }
}

export function libfallbacksGet(key: Bytes): Bytes | null {
  switch (key.length) {
    case 13:
      if (isText(key, "esnext.bigint")) return letters("es2020.bigint");
      if (isText(key, "esnext.object")) return letters("es2024.object");
      if (isText(key, "esnext.regexp")) return letters("es2024.regexp");
      if (isText(key, "esnext.string")) return letters("es2024.string");
      if (isText(key, "esnext.symbol")) return letters("es2019.symbol");
      return null;
    case 14:
      if (isText(key, "esnext.float16")) return letters("es2025.float16");
      if (isText(key, "esnext.promise")) return letters("es2025.promise");
      if (isText(key, "esnext.weakref")) return letters("es2021.weakref");
      return null;
    case 15:
      if (isText(key, "esnext.iterator")) return letters("es2025.iterator");
      return null;
    case 20:
      if (isText(key, "esnext.asynciterable")) return letters("es2018.asynciterable");
      return null;
    default:
      return null;
  }
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function modulekindsGetAsciiCaseInsensitive(key: Bytes): ModuleKind | null {
  switch (key.length) {
    case 3:
      if (isTextInAnyCase(key, "amd")) return ModuleKind.Amd;
      if (isTextInAnyCase(key, "umd")) return ModuleKind.Umd;
      if (isTextInAnyCase(key, "es6")) return ModuleKind.Es2015;
      break;
    case 6:
      if (isTextInAnyCase(key, "system")) return ModuleKind.System;
      if (isTextInAnyCase(key, "es2015")) return ModuleKind.Es2015;
      if (isTextInAnyCase(key, "es2020")) return ModuleKind.Es2020;
      if (isTextInAnyCase(key, "es2022")) return ModuleKind.Es2022;
      if (isTextInAnyCase(key, "esnext")) return ModuleKind.EsNext;
      if (isTextInAnyCase(key, "node16")) return ModuleKind.Node16;
      if (isTextInAnyCase(key, "node18")) return ModuleKind.Node18;
      if (isTextInAnyCase(key, "node20")) return ModuleKind.Node20;
      break;
    case 8:
      if (isTextInAnyCase(key, "commonjs")) return ModuleKind.CommonJs;
      if (isTextInAnyCase(key, "nodenext")) return ModuleKind.NodeNext;
      if (isTextInAnyCase(key, "preserve")) return ModuleKind.Preserve;
      break;
  }
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function scripttargetsGetAsciiCaseInsensitive(key: Bytes): ScriptTarget | null {
  switch (key.length) {
    case 3:
      if (isTextInAnyCase(key, "es3")) return ScriptTarget.ES5;
      if (isTextInAnyCase(key, "es5")) return ScriptTarget.ES5;
      if (isTextInAnyCase(key, "es6")) return ScriptTarget.ES2015;
      break;
    case 6:
      if (isTextInAnyCase(key, "es2015")) return ScriptTarget.ES2015;
      if (isTextInAnyCase(key, "es2016")) return ScriptTarget.ES2016;
      if (isTextInAnyCase(key, "es2017")) return ScriptTarget.ES2017;
      if (isTextInAnyCase(key, "es2018")) return ScriptTarget.ES2018;
      if (isTextInAnyCase(key, "es2019")) return ScriptTarget.ES2019;
      if (isTextInAnyCase(key, "es2020")) return ScriptTarget.ES2020;
      if (isTextInAnyCase(key, "es2021")) return ScriptTarget.ES2021;
      if (isTextInAnyCase(key, "es2022")) return ScriptTarget.ES2022;
      if (isTextInAnyCase(key, "es2023")) return ScriptTarget.ES2023;
      if (isTextInAnyCase(key, "es2024")) return ScriptTarget.ES2024;
      if (isTextInAnyCase(key, "es2025")) return ScriptTarget.ES2025;
      if (isTextInAnyCase(key, "esnext")) return ScriptTarget.ESNext;
      break;
  }
  return null;
}

/** `GetAccessibleEntries`: the names of the files and of the directories in `path`, each sorted. */
export function entries<Self extends { listDir(path: Bytes): Vec<Pinned<Buf>>; isDir(path: Bytes): boolean }>(
  self: Self,
  path: Bytes,
): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] {
  const all = self.listDir(path).all();
  const yes = pinned(new Vec<Pinned<Buf>>());
  const no = pinned(new Vec<Pinned<Buf>>());
  for (const item of all) {
    if (self.isDir(inside(path, item.bytes()).bytes())) yes.push(item);
    else no.push(item);
  }
  sharedSort(no.all());
  sharedSort(yes.all());
  return [no, yes];
}

const SORTED_BUCKETS_LIBS: Lasting<[u32, u32][]> = [
  [0, 0],
  [0, 0],
  [0, 0],
  [0, 0],
  [12, 4],
  [12, 4],
  [12, 4],
  [84, 16],
  [84, 16],
  [84, 16],
  [93, 17],
  [113, 19],
  [267, 33],
  [363, 41],
  [662, 64],
  [830, 76],
  [890, 80],
  [906, 81],
  [1059, 90],
  [1149, 95],
  [1225, 99],
  [1285, 102],
  [1306, 103],
  [1306, 103],
  [1398, 107],
];

const SORTED_KEYS_LIBS: Bytes = bytesOf(
  "domes5es6es7es2015es2016es2017es2018es2019es2020es2021es2022es2023es2024es2025esnextwebworkerdecoratorsscripthostes2015.corees2016.intles2017.datees2017.intles2018.intles2019.intles2020.datees2020.intles2021.intles2022.intles2023.intles2025.intlesnext.dateesnext.intldom.iterablees2015.proxyes2019.arrayes2022.arrayes2022.errores2023.arrayesnext.arrayesnext.errores2015.symboles2017.objectes2017.stringes2018.regexpes2019.objectes2019.stringes2019.symboles2020.bigintes2020.numberes2020.stringes2021.stringes2022.objectes2022.regexpes2022.stringes2024.objectes2024.regexpes2024.stringes2025.regexpesnext.bigintesnext.objectesnext.regexpesnext.stringesnext.symboles2015.promisees2015.reflectes2018.promisees2020.promisees2021.promisees2021.weakrefes2024.promisees2025.float16es2025.promiseesnext.float16esnext.promiseesnext.weakrefes2015.iterablees2025.iteratoresnext.iteratoresnext.temporales2015.generatordecorators.legacydom.asynciterablees2015.collectiones2023.collectiones2024.collectiones2025.collectionesnext.collectionesnext.decoratorsesnext.disposablees2017.arraybufferes2017.typedarrayses2024.arraybufferesnext.typedarrayswebworker.iterablees2017.sharedmemoryes2020.sharedmemoryes2024.sharedmemoryesnext.sharedmemoryes2016.array.includees2018.asynciterableesnext.asynciterablees2018.asyncgeneratores2015.symbol.wellknownes2020.symbol.wellknownwebworker.asynciterablewebworker.importscripts",
);

const SORTED_ORDER_LIBS: Lasting<u16[]> = [
  15, 0, 1, 3, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 18, 105, 22, 23, 33, 35, 39, 43, 50, 52, 57, 62, 65, 71, 81, 97, 101, 16, 28, 46,
  63, 64, 69, 95, 100, 30, 36, 38, 45, 47, 48, 49, 51, 58, 55, 60, 66, 68, 67, 74, 76, 78, 84, 87, 89, 90, 91, 86, 27, 29, 44, 53, 59, 61,
  75, 80, 83, 92, 94, 88, 26, 82, 93, 103, 25, 106, 17, 24, 70, 73, 79, 96, 98, 99, 34, 40, 72, 104, 20, 37, 54, 77, 102, 32, 42, 85, 41,
  31, 56, 21, 19,
];

export const KEY_BLOB_LIBS: Bytes = bytesOf(
  "es5es6es2015es7es2016es2017es2018es2019es2020es2021es2022es2023es2024es2025esnextdomdom.iterabledom.asynciterablewebworkerwebworker.importscriptswebworker.iterablewebworker.asynciterablescripthostes2015.corees2015.collectiones2015.generatores2015.iterablees2015.promisees2015.proxyes2015.reflectes2015.symboles2015.symbol.wellknownes2016.array.includees2016.intles2017.arraybufferes2017.datees2017.objectes2017.sharedmemoryes2017.stringes2017.intles2017.typedarrayses2018.asyncgeneratores2018.asynciterablees2018.intles2018.promisees2018.regexpes2019.arrayes2019.objectes2019.stringes2019.symboles2019.intles2020.bigintes2020.datees2020.promisees2020.sharedmemoryes2020.stringes2020.symbol.wellknownes2020.intles2020.numberes2021.promisees2021.stringes2021.weakrefes2021.intles2022.arrayes2022.errores2022.intles2022.objectes2022.stringes2022.regexpes2023.arrayes2023.collectiones2023.intles2024.arraybufferes2024.collectiones2024.objectes2024.promisees2024.regexpes2024.sharedmemoryes2024.stringes2025.collectiones2025.float16es2025.intles2025.iteratores2025.promisees2025.regexpesnext.asynciterableesnext.symbolesnext.bigintesnext.weakrefesnext.objectesnext.regexpesnext.stringesnext.float16esnext.iteratoresnext.promiseesnext.arrayesnext.collectionesnext.dateesnext.decoratorsesnext.disposableesnext.erroresnext.intlesnext.sharedmemoryesnext.temporalesnext.typedarraysdecoratorsdecorators.legacy",
);

export const KEY_LENS_LIBS: Bytes = KEY_LENS_LIBS_TABLE;

export function libsContains(key: Bytes): boolean {
  "use inline";
  return sortedKeyIndex(key, SORTED_KEYS_LIBS, SORTED_BUCKETS_LIBS, SORTED_ORDER_LIBS) !== 0xffffffff;
}

export function libsLen(): usize {
  return 107;
}

function nodecoremodulesContains(key: Bytes): boolean {
  switch (key.length) {
    case 2:
      if (isText(key, "fs")) return true;
      if (isText(key, "os")) return true;
      if (isText(key, "v8")) return true;
      if (isText(key, "vm")) return true;
      return false;
    case 3:
      if (isText(key, "dns")) return true;
      if (isText(key, "net")) return true;
      if (isText(key, "sys")) return true;
      if (isText(key, "tls")) return true;
      if (isText(key, "tty")) return true;
      if (isText(key, "url")) return true;
      return false;
    case 4:
      if (isText(key, "http")) return true;
      if (isText(key, "path")) return true;
      if (isText(key, "repl")) return true;
      if (isText(key, "util")) return true;
      if (isText(key, "wasi")) return true;
      if (isText(key, "zlib")) return true;
      return false;
    case 5:
      if (isText(key, "dgram")) return true;
      if (isText(key, "http2")) return true;
      if (isText(key, "https")) return true;
      return false;
    case 6:
      if (isText(key, "assert")) return true;
      if (isText(key, "buffer")) return true;
      if (isText(key, "crypto")) return true;
      if (isText(key, "domain")) return true;
      if (isText(key, "events")) return true;
      if (isText(key, "module")) return true;
      if (isText(key, "stream")) return true;
      if (isText(key, "timers")) return true;
      return false;
    case 7:
      if (isText(key, "cluster")) return true;
      if (isText(key, "console")) return true;
      if (isText(key, "process")) return true;
      return false;
    case 8:
      if (isText(key, "punycode")) return true;
      if (isText(key, "readline")) return true;
      return false;
    case 9:
      if (isText(key, "constants")) return true;
      if (isText(key, "inspector")) return true;
      return false;
    case 10:
      if (isText(key, "path/posix")) return true;
      if (isText(key, "path/win32")) return true;
      if (isText(key, "perf_hooks")) return true;
      if (isText(key, "stream/web")) return true;
      if (isText(key, "util/types")) return true;
      return false;
    case 11:
      if (isText(key, "async_hooks")) return true;
      if (isText(key, "fs/promises")) return true;
      if (isText(key, "querystring")) return true;
      return false;
    case 12:
      if (isText(key, "dns/promises")) return true;
      if (isText(key, "trace_events")) return true;
      return false;
    case 13:
      if (isText(key, "assert/strict")) return true;
      if (isText(key, "child_process")) return true;
      return false;
    case 14:
      if (isText(key, "string_decoder")) return true;
      if (isText(key, "worker_threads")) return true;
      return false;
    case 15:
      if (isText(key, "stream/promises")) return true;
      if (isText(key, "timers/promises")) return true;
      return false;
    case 16:
      if (isText(key, "stream/consumers")) return true;
      return false;
    case 17:
      if (isText(key, "readline/promises")) return true;
      return false;
    case 18:
      if (isText(key, "inspector/promises")) return true;
      return false;
    case 19:
      if (isText(key, "diagnostics_channel")) return true;
      return false;
    default:
      return false;
  }
}

function prefixednodecoremodulesContains(key: Bytes): boolean {
  switch (key.length) {
    case 8:
      if (isText(key, "node:sea")) return true;
      return false;
    case 9:
      if (isText(key, "node:quic")) return true;
      if (isText(key, "node:test")) return true;
      return false;
    case 11:
      if (isText(key, "node:sqlite")) return true;
      return false;
    case 19:
      if (isText(key, "node:test/reporters")) return true;
      return false;
    default:
      return false;
  }
}

/** `parse` for a caller that reads the top level of the file alone: a function may have an empty body in the place of its own. */
export function parseTopLevel<Self>(
  self: Self,
  path: Bytes,
  text: Bytes,
  atoms: Pinned<Interner>,
  options: ParseOptions,
): Pinned<FileInInArena> | null {
  return null;
}

/**
 * `ExtendedConfigCache`, for a host that reads many configuration files. Returns what
 * `cacheExtendedConfig` stored for the file at `path`.
 */
export function extendedConfig<Self>(self: Self, path: Bytes): DynAny | null {
  return null;
}

/**
 * For a host that reads many configuration files: returns a shared list equal to `paths`, so
 * the projects of a build that get their `paths` from the same file share one copy.
 */
export function sharedPaths<Self>(
  self: Self,
  paths: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>,
): Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>> {
  return paths;
}

/**
 * Runs `parallel`, plus `meanwhile` on the calling thread. `meanwhile` runs concurrently if
 * `parallel` would leave the calling thread just waiting, otherwise after `work` is done. So
 * `meanwhile` may wait for something `work` does, but `work` must not wait for `meanwhile`.
 * Returns when both are done.
 */
export function parallelWhile<Self extends { parallel(count: usize, work: (a: usize) => void): void }>(
  self: Self,
  count: usize,
  work: (a: usize) => void,
  meanwhile: () => void,
): void {
  "use inline";
  self.parallel(count, work);
  meanwhile();
}

/** Runs `work`. */
export function runRegionsInline<Self>(self: Self, work: () => void): void {
  work();
}

/** True if `parallel` would currently run only on the calling thread, however many threads are requested. */
export function isSingleThreaded<Self>(self: Self): boolean {
  return false;
}

/**
 * Returns true if the process exits right after this host's program is checked and reported: no other program of the
 * request is running or will run. `hasARun` is true if the program shares a `Run` with other programs.
 */
export function endsTheProcess<Self>(self: Self, hasARun: boolean): boolean {
  return false;
}

/**
 * Returns how many other threads a `parallel` call would use if it started now. `null` unless `parallel` also runs on
 * the calling thread and the host's share of the threads changes over time.
 */
export function helpersNow<Self>(self: Self): usize | null {
  return null;
}

/** `parallel`, on the calling thread and on at most `helpers` others. */
export function withHelpers<Self>(self: Self, helpers: usize, count: usize, work: (a: usize) => void): void {
  "use inline";
  for (let index = 0; index < count; index++) work(index);
}

/** The number of threads `parallel` uses. */
export function threads<Self>(self: Self): usize {
  return 1;
}

/**
 * For a host that logs how long the steps of a build take. What it returns is called with the name of each step of
 * a load when the step ends, on the thread that asked for it. `null`: nothing is logged.
 */
export function logStepsOfLoad<Self>(self: Self): ((a: string) => void) | null {
  return null;
}

/**
 * The threads that only read files: `io_thread_pool`. `null`: `parallel`'s
 * threads read the files they process.
 */
export function ioPool<Self>(self: Self): true | null {
  return null;
}

export function moduleKindCmp(self: ModuleKind, other: ModuleKind): int {
  return orderOf(self, other);
}

/**
 * True if each file's module format (CommonJS or ECMAScript module) is determined by its
 * extension and its `package.json`.
 */
export function moduleKindIsNode(self: ModuleKind): boolean {
  "use inline";
  return self >= ModuleKind.Node16 && self <= ModuleKind.NodeNext;
}

/** `ModuleKind.String` */
export function moduleKindName(self: ModuleKind): Bytes {
  switch (self) {
    case ModuleKind.CommonJs:
      return letters("CommonJS");
    case ModuleKind.Amd:
      return letters("AMD");
    case ModuleKind.Umd:
      return letters("UMD");
    case ModuleKind.System:
      return letters("System");
    case ModuleKind.Es2015:
      return letters("ES2015");
    case ModuleKind.Es2020:
      return letters("ES2020");
    case ModuleKind.Es2022:
      return letters("ES2022");
    case ModuleKind.EsNext:
      return letters("ESNext");
    case ModuleKind.Node16:
      return letters("Node16");
    case ModuleKind.Node18:
      return letters("Node18");
    case ModuleKind.Node20:
      return letters("Node20");
    case ModuleKind.NodeNext:
      return letters("NodeNext");
    default:
      return letters("Preserve");
  }
}

export function scriptTargetCmp(self: ScriptTarget, other: ScriptTarget): int {
  return orderOf(self, other);
}

export function scriptTargetFmt(self: ScriptTarget, f: Formatter): true | null {
  "use inline";
  f.add(
    "None ES5 ES2015 ES2016 ES2017 ES2018 ES2019 ES2020 ES2021 ES2022 ES2023 ES2024 ES2025 ESNext".slice(FMT_TABLE_7[self]).split(" ")[0],
  );
  return true;
}

/** `core.ModuleDetectionKind`: what makes a file that isn't a declaration file a module. */
export const enum ModuleDetection {
  /**
   * An `import`, an `export` or `import.meta`; a JSX tag that imports its factory; the format
   * implied by its file name or its package.
   */
  Auto,
  /** An `import`, an `export` or `import.meta`. */
  Legacy,
  /** No indicator is required. */
  Force,
}

/** A file of one project in a build. */
export class ProjectFile implements Value {
  constructor(
    /** The project's index in the build order. */
    public project: u32,
    /** `Source` */
    readonly source: Inline<Pinned<Buf>>,
    /** `OutputDts`. Empty if no declaration file is emitted for the file. */
    readonly outputDts: Inline<Pinned<Buf>>,
  ) {}

  moved(): ProjectFile {
    return new ProjectFile(this.project, this.source.moved(), this.outputDts.moved());
  }

  become(this: Pinned<ProjectFile>, other: ProjectFile): void {
    this.project = other.project;
    this.source.become(other.source);
    this.outputDts.become(other.outputDts);
  }
}

/**
 * The files of every project in a build that another project references. All programs share it,
 * because building a separate list of referenced files for each program would repeat the work.
 */
export class ProjectFiles implements Value {
  constructor(
    /** By `tspath.Path`. */
    readonly sources: Inline<Pinned<HashMap<Pinned<Buf>, Pinned<Records<ProjectFile>>, typeof OfBuf>>>,
    /** By the `tspath.Path` of `OutputDts`: the keys of `sources`. */
    readonly outputs: Inline<Pinned<HashMap<Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>, typeof OfBuf>>>,
  ) {}

  static default(): ProjectFiles {
    "use inline";
    return new ProjectFiles(HashMap.default2(OfBuf), HashMap.default2(OfBuf));
  }
}

/** `core.ScriptKind`, of source code. */
export const enum ScriptKind {
  Js,
  Jsx,
  Ts,
  Tsx,
}

export function scriptKindIsJavascript(self: ScriptKind): boolean {
  "use inline";
  if (self === ScriptKind.Js || self === ScriptKind.Jsx) return true;
  return false;
}

/** `GetScriptKindFromFileName` */
export function scriptKindFromFileName(path: Bytes): ScriptKind | null {
  if (path.length >= 3 && path[path.length - 3] === ch(".")) {
    const a = path[path.length - 2];
    const b = path[path.length - 1];
    const lower2 = lower(a);
    const lower3 = lower(b);
    if (lower2 === ch("j") && lower3 === ch("s")) return ScriptKind.Js;
    if (lower2 === ch("t") && lower3 === ch("s")) return ScriptKind.Ts;
    return null;
  }
  if (path.length >= 4 && path[path.length - 4] === ch(".")) {
    const a = path[path.length - 3];
    const b = path[path.length - 2];
    const c = path[path.length - 1];
    const lower2 = lower(a);
    const lower3 = lower(b);
    const lower4 = lower(c);
    if ((lower2 === ch("c") || lower2 === ch("m")) && lower3 === ch("j") && lower4 === ch("s")) return ScriptKind.Js;
    if (lower2 === ch("j") && lower3 === ch("s") && lower4 === ch("x")) return ScriptKind.Jsx;
    if ((lower2 === ch("c") || lower2 === ch("m")) && lower3 === ch("t") && lower4 === ch("s")) return ScriptKind.Ts;
    if (lower2 === ch("t") && lower3 === ch("s") && lower4 === ch("x")) return ScriptKind.Tsx;
    return null;
  }
  return null;
}

/**
 * True if this isn't the language that the name `path` implies. JavaScript can contain JSX
 * whatever the file is called (`GetLanguageVariant`).
 */
export function scriptKindDiffersFromName(self: ScriptKind, path: Bytes): boolean {
  const byName = scriptKindFromFileName(path);
  return byName === null || (byName !== self && !(scriptKindIsJavascript(byName) && scriptKindIsJavascript(self)));
}

/**
 * Which parser's behavior to follow where parsers disagree about the syntax. The default is
 * `tsc`'s, for a file of a program.
 */
export class Dialect implements Value {
  constructor(
    /** Follows TypeScript 5's parser, which typescript-estree runs on, where the native one differs. */
    readonly typescript5: boolean,
    /**
     * Parses JavaScript per ECMAScript, with Annex B and JSX, the way acorn and Babel do, where TypeScript's parser
     * rejects valid code or parses it differently. Doesn't affect TypeScript files.
     */
    readonly ecmascript: boolean,
    /** Accepts what only Babel accepts, with the plugins that Prettier enables, in JavaScript and in TypeScript. */
    readonly babel: boolean,
    /**
     * The file is a script. With `ecmascript`, a JavaScript file is one no matter what's in it.
     * Otherwise a file is one unless it has module syntax, whatever its extension.
     */
    readonly script: boolean,
    /** JavaScript can have Flow's types and declarations, parsed the way `flow-parser` does. */
    readonly flow: boolean,
    /**
     * Accepts what oxc accepts and ESLint's parsers don't, in JavaScript and in TypeScript:
     * `import source x from "a"`, `import.source("a")`, a `\u` escape in a JSX name, and (in
     * TypeScript too) something between the `<` and the `/` of a closing tag. A file that fails to
     * parse as a module is parsed as a script if nothing in it makes it a module. There `await` is
     * a name, and `<!--` and `-->` start comments, even in TypeScript. An expression in a type,
     * like a computed key, is in the await and yield context of the code around the type.
     */
    readonly oxc: boolean,
    /**
     * With `oxc`: the parser reports whether a name may be declared twice in a scope (`rare::MAY_REDECLARE`). For a
     * caller that would otherwise build the file's scopes just for that.
     */
    readonly oxcNames: boolean,
    /**
     * Nothing outside the file says whether it's a module or a script, so its syntax decides. It's read as a module. If that
     * fails or the text has a `<!--`, and the file has no `import`, `export` or `import.meta`, it's read again as a script,
     * where `await` is a name and `<!--` starts a comment. Not with `script` or `oxc`.
     */
    readonly moduleOrScript: boolean,
  ) {}

  equals(dialect: Dialect): boolean {
    return (
      this.typescript5 === dialect.typescript5 &&
      this.ecmascript === dialect.ecmascript &&
      this.babel === dialect.babel &&
      this.script === dialect.script &&
      this.flow === dialect.flow &&
      this.oxc === dialect.oxc &&
      this.oxcNames === dialect.oxcNames &&
      this.moduleOrScript === dialect.moduleOrScript
    );
  }

  static default(): Dialect {
    "use inline";
    return new Dialect(
      /* typescript5 */ false,
      /* ecmascript */ false,
      /* babel */ false,
      /* script */ false,
      /* flow */ false,
      /* oxc */ false,
      /* oxcNames */ false,
      /* moduleOrScript */ false,
    );
  }

  /** `@typescript-eslint/parser`, and Prettier's `typescript`. */
  static typescriptEstree(script: boolean): Dialect {
    "use inline";
    return new Dialect(
      /* typescript5 */ true,
      /* ecmascript */ false,
      /* babel */ false,
      script,
      /* flow */ false,
      /* oxc */ false,
      /* oxcNames */ false,
      /* moduleOrScript */ false,
    );
  }

  /** ESLint's default parser. A TypeScript file is parsed as by `typescriptEstree`. */
  static espree(script: boolean): Dialect {
    const base = Dialect.typescriptEstree(script);
    return new Dialect(
      base.typescript5,
      /* ecmascript */ true,
      base.babel,
      base.script,
      base.flow,
      base.oxc,
      base.oxcNames,
      base.moduleOrScript,
    );
  }

  /** Prettier's `babel` and `babel-ts`. */
  static getBabel(script: boolean): Dialect {
    "use inline";
    const base = Dialect.espree(script);
    return new Dialect(
      base.typescript5,
      base.ecmascript,
      /* babel */ true,
      base.script,
      base.flow,
      base.oxc,
      base.oxcNames,
      base.moduleOrScript,
    );
  }

  /** Prettier's `babel-flow`. */
  static getFlow(script: boolean): Dialect {
    const base = Dialect.getBabel(script);
    return new Dialect(
      base.typescript5,
      base.ecmascript,
      base.babel,
      base.script,
      /* flow */ true,
      base.oxc,
      base.oxcNames,
      base.moduleOrScript,
    );
  }

  /** Prettier's `flow`: `flow-parser` itself. */
  static flowParser(script: boolean): Dialect {
    "use inline";
    const base = Dialect.getFlow(script);
    return new Dialect(
      base.typescript5,
      base.ecmascript,
      /* babel */ false,
      base.script,
      base.flow,
      base.oxc,
      base.oxcNames,
      base.moduleOrScript,
    );
  }
}

/** True if `GetScriptKindFromFileName` is `ScriptKindTSX` or `ScriptKindJSX`. */
export function isJsxFileName(path: Bytes): boolean {
  "use inline";
  const fileName = scriptKindFromFileName(path);
  if (fileName !== null && (fileName === ScriptKind.Tsx || fileName === ScriptKind.Jsx)) return true;
  return false;
}

/**
 * True if the file's LANGUAGE is JavaScript: `isJavascript`, unless the host overrides what the
 * name implies. Code that goes by the file's NAME calls `isJavascript` instead: which files
 * `include` matches, and which files are tried for `./a.js`.
 */
export function isJavascriptFile(host: DynHost, path: Bytes): boolean {
  "use inline";
  const scriptKind = host.scriptKind(path);
  return scriptKind !== null ? scriptKindIsJavascript(scriptKind) : isJavascript(path);
}

/**
 * Everything that parsing and binding a file read from the program's options. Two programs with
 * equal `ParseOptions` get the same HIR and the same side tables for a file. It's only built in
 * `Options.forParsing`, and the parser and the binder never see the options themselves.
 */
export class ParseOptions implements Value {
  constructor(
    readonly experimentalDecorators: boolean,
    readonly moduleDetection: ModuleDetection,
    /** What the project says. */
    readonly writtenModuleDetection: ModuleDetection,
    /** `jsx` is `react-jsx` or `react-jsxdev`: a JSX tag imports its factory. */
    readonly jsxImportsItsFactory: boolean,
    /**
     * The source text of TypeScript's own libraries is only needed when they're checked. With
     * `libReplacement` a library can be any file.
     */
    readonly keepsLibraryText: boolean,
    /** `Options.keepsComments` */
    readonly keepsComments: boolean,
    /**
     * Text that is not UTF-8 is read as `bun run` reads it, not as TypeScript does. A build sets it for a file that it reads for
     * its types alone, so that this file and a compiled one agree on what a string literal says.
     */
    readonly readsAsBunRun: boolean,
    readonly bind: BindOptions,
  ) {}

  equals(parseOptions: ParseOptions): boolean {
    return (
      this.experimentalDecorators === parseOptions.experimentalDecorators &&
      this.moduleDetection === parseOptions.moduleDetection &&
      this.writtenModuleDetection === parseOptions.writtenModuleDetection &&
      this.jsxImportsItsFactory === parseOptions.jsxImportsItsFactory &&
      this.keepsLibraryText === parseOptions.keepsLibraryText &&
      this.keepsComments === parseOptions.keepsComments &&
      this.readsAsBunRun === parseOptions.readsAsBunRun &&
      this.bind.equals(parseOptions.bind)
    );
  }

  static default(): ParseOptions {
    "use inline";
    return new ParseOptions(
      /* experimentalDecorators */ false,
      ModuleDetection.Auto,
      ModuleDetection.Auto,
      /* jsxImportsItsFactory */ false,
      /* keepsLibraryText */ false,
      /* keepsComments */ false,
      /* readsAsBunRun */ false,
      BindOptions.default(),
    );
  }
}

export class Options implements Value {
  readonly serial: Inline<Lasting<usize[]>, 1> = [0];

  constructor(
    /** `bun test --aot` and `bun check`, which go by what `bun test` allows and not by what `bun build` refuses. */
    public allowsEsModuleMark: boolean,
    /** `CodeOptions.buildsExecutable` */
    public buildsExecutable: boolean,
    /** The directory of `tsconfig.json`. Absolute, no trailing slash. */
    readonly baseDir: Inline<Pinned<Buf>>,
    /**
     * `compilerOptions.paths`: a pattern with at most one `*`, and the substitutions to try for
     * it. There can be thousands, and a build copies the options of each project.
     */
    public paths: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>,
    /**
     * `PathsBasePath`: the directory of the configuration file that specifies `paths`, which they
     * are relative to.
     */
    readonly pathsBaseDir: Inline<Pinned<Buf>>,
    /** `skipLibCheck`: declaration files aren't checked. `skipDefaultLibCheck`: TypeScript's own aren't. */
    public skipLibCheck: boolean,
    public skipDefaultLibCheck: boolean,
    /** `noCheck`: only syntax errors are reported. */
    public noCheck: boolean,
    /** The project writes `noCheck`. A build reads types, so `noCheck` stays off for it, and it looks for no type errors. */
    public keepsTypeErrorsToItself: boolean,
    /**
     * Keeps `hir::FileIn::comments`, which the checker doesn't read. Not a TypeScript option. For
     * a caller that reads the program's files afterwards.
     */
    public keepsComments: boolean,
    /**
     * `GetSuggestionDiagnostics` are reported as well. Not a TypeScript option: its tests use
     * `@captureSuggestions`.
     */
    public capturesSuggestions: boolean,
    /**
     * Each file is emitted before it is checked. Not a TypeScript option: its tests read types and
     * symbols from such a program.
     */
    public emitsFirst: boolean,
    /** `GetCurrentDirectory` */
    readonly currentDirectory: Inline<Pinned<Buf>>,
    /** The directory that holds `lib.*.d.ts`. */
    readonly libDir: Inline<Pinned<Buf>>,
    /**
     * The `N` of each `lib.N.d.ts` to start from: the entries of `compilerOptions.lib`, or the
     * default for the target.
     */
    readonly libs: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** `noLib`: no libraries are loaded, and `/// <reference lib>` is ignored. */
    public noLib: boolean,
    /**
     * `libReplacement`: `lib.dom.d.ts` is replaced by the package `@typescript/lib-dom`, if it
     * exists.
     */
    public libReplacement: boolean,
    /** `traceResolution` */
    public traceResolution: boolean,
    /** `compilerOptions.types`. */
    public types: Pinned<Vec<Pinned<Buf>>> | null,
    /** `typeRoots`, as absolute paths. */
    public typeRoots: Pinned<Vec<Pinned<Buf>>> | null,
    /**
     * `noResolve`: `/// <reference path>` and `/// <reference types>` are ignored, and imports add
     * no files to the program.
     */
    public noResolve: boolean,
    /**
     * The imports of a file that isn't a declaration file only add packages' declaration files to
     * the program. For a caller that only wants the program's globals.
     */
    public importsOfSourcesAddNoFile: boolean,
    /**
     * `customConditions`: conditions that match in the `exports` and `imports` of a
     * `package.json`, in addition to the default ones.
     */
    readonly customConditions: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** `GetResolvePackageJsonExports`. The resolver uses `hasExportsFeature`. */
    public resolvePackageJsonExports: boolean,
    /** `GetResolvePackageJsonImports`. The resolver uses `hasImportsFeature`. */
    public resolvePackageJsonImports: boolean,
    /**
     * `rootDirs`, as absolute paths: directories that are treated as one directory when a relative
     * specifier is resolved.
     */
    readonly rootDirs: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /**
     * `moduleSuffixes`: suffixes inserted before the extension of a candidate file name, in the
     * order they are tried.
     */
    readonly moduleSuffixes: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /**
     * `preserveSymlinks`: a file of a package keeps the path it was found at instead of its real
     * path.
     */
    public preserveSymlinks: boolean,
    public noUncheckedIndexedAccess: boolean,
    public noPropertyAccessFromIndexSignature: boolean,
    /** Built-in iterators of arrays, maps and the like have the return type `undefined`, not `any`. */
    public strictBuiltinIteratorReturn: boolean,
    public exactOptionalPropertyTypes: boolean,
    /**
     * Selects the decorator syntax the parser expects. `accessor` fields belong to the standard
     * decorators.
     */
    public experimentalDecorators: boolean,
    /**
     * The `strict` family: each option has its own value if specified, otherwise the value of
     * `strict`, which defaults to true.
     */
    public strictNullChecks: boolean,
    public noImplicitAny: boolean,
    /** `NoImplicitAny.DefaultIfUnknown(Strict).IsTrue()`: doesn't apply `strict`'s default. */
    public specifiesNoImplicitAny: boolean,
    public strictFunctionTypes: boolean,
    public strictBindCallApply: boolean,
    public useUnknownInCatchVariables: boolean,
    public strictPropertyInitialization: boolean,
    public noImplicitThis: boolean,
    public allowUnreachableCode: boolean | null,
    public allowUnusedLabels: boolean | null,
    public noImplicitReturns: boolean,
    public noImplicitOverride: boolean,
    public noFallthroughCasesInSwitch: boolean,
    public noUnusedLocals: boolean,
    public noUnusedParameters: boolean,
    public resolveJsonModule: boolean,
    public noUncheckedSideEffectImports: boolean,
    /** `deduplicatePackages: false`: two installed copies of a package are distinct packages. */
    public retainsDuplicatePackages: boolean,
    /** `forceConsistentCasingInFileNames` */
    public forceConsistentCasingInFileNames: boolean | null,
    /** `lib` is specified, so `libs` are its entries. */
    public specifiesLib: boolean,
    public allowJs: boolean,
    /** `maxNodeModuleJsDepth`: with `allowJs`, JavaScript is loaded up to this many imports deep into packages. */
    public maxNodeModuleJsDepth: u32,
    /** `checkJs`. Unspecified is a third state: see `Checker.isPlainJs`. */
    public checkJs: boolean | null,
    /** The error codes of the configuration diagnostics, in order, deduplicated. */
    readonly errors: Inline<Pinned<Vec<u32>>>,
    /** The same diagnostics with their full details. */
    readonly problems: Inline<Pinned<Records<Problem>>>,
    /** `ConfigFilePath != ""` */
    public hasConfigFile: boolean,
    /**
     * `suppressOutputPathCheck`: skips the check that an output file would overwrite an input
     * file. Only tests set it.
     */
    public suppressOutputPathCheck: boolean,
    /** `outDir`, `rootDir`, `declarationDir`, as absolute paths. Empty if unspecified. */
    readonly outDir: Inline<Pinned<Buf>>,
    readonly rootDir: Inline<Pinned<Buf>>,
    readonly declarationDir: Inline<Pinned<Buf>>,
    /**
     * For each referenced project that emits into a separate directory: its declaration output
     * directory and its `rootDir`.
     */
    readonly referencedOutputs: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    /** `tsc -b` reads the declaration file of a referenced project in place of the source (`getParseFileRedirect`). */
    public projectFiles: Pinned<ProjectFiles> | null,
    /**
     * Maps the `ProjectFile.project` of each directly or indirectly referenced project to its
     * index in `referencedOptions`.
     */
    readonly referencedProjects: Inline<Pinned<HashMap<u32, u32, typeof OfU32>>>,
    /** `UseCaseSensitiveFileNames` of the host that the project was read from. */
    public useCaseSensitiveFileNames: boolean,
    /** The options of the referenced projects. */
    readonly referencedOptions: Inline<Pinned<Vec<Pinned<Options>>>>,
    /**
     * A later project of a `tsc -b` run reads this one's declaration files, so they're returned in
     * `Report.declarationFiles`.
     */
    public writesDeclarationFiles: boolean,
    /** `ConfigFilePath`. Empty if there is none. */
    readonly configPath: Inline<Pinned<Buf>>,
    /**
     * How many of the root files, counted from the first, belong to the project. The rest were added by name. Those,
     * and the files only they bring in, aren't the project's sources: nothing is emitted for them, so `rootDir` and
     * `composite` don't apply to them. `null`: all of them belong to it.
     */
    public ownRoots: usize | null,
    /**
     * Root files that nothing outside them can see unless it names them. They keep their numbers and are read when a file
     * names them.
     */
    readonly rootsReadWhenNamed: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    /** A root file, a script, whose global declarations and ambient modules count only where no other file declares the name. */
    readonly declarationsOfLastResort: Inline<Pinned<Buf>>,
    /** Where `/// <reference types>` and an entry of `types` are looked up that are found nowhere else. It is none of `typeRoots`. */
    public typeRootOfLastResort: Pinned<Buf> | null,
    /** The project has Bun's types installed and its `types` don't name them, so `tsc` doesn't read them. A build does. */
    public namesBunTypesByItself: boolean,
    /** The file that "aot" names counts only where the package has no TypeScript or declaration file without it. */
    public takesAotSourcesLast: boolean,
    /** The declarations of one symbol in several files are considered in the order in which the directories list the files, whichever file refers to which. */
    public ordersFilesAsListed: boolean,
    /**
     * `validatedFilesSpecBeforeSubstitution`, each paired with the corresponding entry of
     * `validatedFilesSpec` as an absolute path.
     */
    readonly fileSpecs: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    /**
     * `validatedIncludeSpecsBeforeSubstitution`, each paired with the corresponding entry of
     * `validatedIncludeSpecs`.
     */
    readonly includeSpecs: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    /** `isDefaultIncludeSpec` */
    public isDefaultIncludeSpec: boolean,
    /** `noEmit`, `emitDeclarationOnly`, `composite` */
    public noEmit: boolean,
    public emitDeclarationOnly: boolean,
    public composite: boolean,
    /** `sourceMap` without `inlineSourceMap`, and `GetAreDeclarationMapsEnabled`. */
    public writesSourceMaps: boolean,
    public writesDeclarationMaps: boolean,
    /** `sourceRoot` or `mapRoot` is specified. */
    public specifiesSourceOrMapRoot: boolean,
    /** The specified `target`. `null` if unspecified. */
    public target: ScriptTarget,
    /** The effective `module`, specified or defaulted. */
    public module: ModuleKind,
    /**
     * The effective `moduleResolution` is `node16` or `nodenext`, specified or defaulted.
     * Otherwise it is `bundler`.
     */
    public resolvesLikeNode: boolean,
    /** What an `import` names is found as `bun run` finds it, which adds an extension and takes the index file of a directory under every `moduleResolution`. */
    public importsNeedNoExtension: boolean,
    /**
     * The effective `moduleResolution` is `node16`, which doesn't support `#/` in the `imports`
     * of a `package.json` (`NodeResolutionFeaturesImportsPatternRoot`). `nodenext` and `bundler`
     * do.
     */
    public resolvesLikeNode16: boolean,
    /** `ModuleResolution` is `GetModuleResolutionKind()`: it is specified, and still supported. */
    public specifiesModuleResolution: boolean,
    /**
     * `baseUrl`, only with `INSTALLED_MAJOR` below 7. A non-relative name is looked up there
     * first, and `paths` are relative to it. Empty if unspecified.
     */
    readonly baseUrl: Inline<Pinned<Buf>>,
    /** `moduleResolution` is `classic`, only with `INSTALLED_MAJOR` below 7. */
    public isClassic: boolean,
    /**
     * `moduleResolution` is `node10`, only with `INSTALLED_MAJOR` below 7: no
     * `NodeResolutionFeatures.SelfName`.
     */
    public forbidsSelfNameReferences: boolean,
    /** `allowSyntheticDefaultImports` is off, only with `INSTALLED_MAJOR` below 7. */
    public forbidsSyntheticDefaultImports: boolean,
    /** `GetEmitModuleDetectionKind`: the effective `moduleDetection`, specified or defaulted. */
    public moduleDetection: ModuleDetection,
    /** `FileNames`: the root files. */
    readonly files: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly jsxImportSource: Inline<Pinned<Buf>>,
    /**
     * The module that every source file imports implicitly: `react/jsx-runtime`. Empty if there is
     * none.
     */
    readonly jsxRuntime: Inline<Pinned<Buf>>,
    public jsx: JsxEmit,
    /** `useDefineForClassFields`, as specified or as implied by the target. */
    public useDefineForClassFields: boolean,
    /**
     * Class fields are emitted as in the source: the target supports them and no option overrides
     * that.
     */
    public emitStandardClassFields: boolean,
    /**
     * The two options above as `tsc` has them. A build leaves class fields where they are written whatever the target, so it
     * turns both on. What `tsc` only reports of a field that is defined goes by these.
     */
    public reportsDefineForClassFields: boolean,
    public reportsStandardClassFields: boolean,
    /** `GetIsolatedModules`: `isolatedModules`, or `verbatimModuleSyntax`. */
    public isolatedModules: boolean,
    /** `isolatedModules` itself. */
    public isolatedModulesReported: boolean,
    /** `preserveConstEnums` itself. `ShouldPreserveConstEnums` is this or `isolatedModules`. */
    public preserveConstEnums: boolean,
    /** `verbatimModuleSyntax` */
    public verbatimModuleSyntax: boolean,
    /** `GetAllowImportingTsExtensions`: `allowImportingTsExtensions`, or `rewriteRelativeImportExtensions`. */
    public allowImportingTsExtensions: boolean,
    /** `rewriteRelativeImportExtensions` */
    public rewriteRelativeImportExtensions: boolean,
    /** `allowUmdGlobalAccess` */
    public allowUmdGlobalAccess: boolean,
    /** `erasableSyntaxOnly` */
    public erasableSyntaxOnly: boolean,
    /**
     * `isolatedDeclarations`, only when declaration files are emitted (`GetEmitDeclarations`): its
     * errors are reported by declaration emit.
     */
    public isolatedDeclarations: boolean,
    /** `GetEmitDeclarations`: `declaration`, or `composite`. */
    public emitsDeclarations: boolean,
    /** `noEmitOnError` */
    public noEmitOnError: boolean,
    /** `removeComments` */
    public removeComments: boolean,
    /** `IsIncremental`: `incremental`, or `composite`. */
    public isIncremental: boolean,
    /** `Build`: the program belongs to a `tsc -b` run. Set for a project with `references` and for every project it references. */
    public isBuild: boolean,
    /** `GetBuildInfoFileName`, set together with `isBuild`. Any other program has `noEmit`, so nothing reads it. */
    readonly buildInfoFileName: Inline<Pinned<Buf>>,
    /** `noErrorTruncation` */
    public noErrorTruncation: boolean,
    /** `emitDecoratorMetadata` */
    public emitDecoratorMetadata: boolean,
    /** `stripInternal` */
    public stripsInternalDeclarations: boolean,
    /** `importHelpers` */
    public importHelpers: boolean,
    /** `allowArbitraryExtensions` */
    public allowArbitraryExtensions: boolean,
    /** `jsxFactory`, `jsxFragmentFactory`, `reactNamespace`, as specified. Empty if unspecified. */
    readonly jsxFactory: Inline<Pinned<Buf>>,
    readonly jsxFragmentFactory: Inline<Pinned<Buf>>,
    readonly reactNamespace: Inline<Pinned<Buf>>,
  ) {}

  moved(): Options {
    return new Options(
      this.allowsEsModuleMark,
      this.buildsExecutable,
      this.baseDir.moved(),
      this.paths,
      this.pathsBaseDir.moved(),
      this.skipLibCheck,
      this.skipDefaultLibCheck,
      this.noCheck,
      this.keepsTypeErrorsToItself,
      this.keepsComments,
      this.capturesSuggestions,
      this.emitsFirst,
      this.currentDirectory.moved(),
      this.libDir.moved(),
      this.libs.moved(),
      this.noLib,
      this.libReplacement,
      this.traceResolution,
      this.types,
      this.typeRoots,
      this.noResolve,
      this.importsOfSourcesAddNoFile,
      this.customConditions.moved(),
      this.resolvePackageJsonExports,
      this.resolvePackageJsonImports,
      this.rootDirs.moved(),
      this.moduleSuffixes.moved(),
      this.preserveSymlinks,
      this.noUncheckedIndexedAccess,
      this.noPropertyAccessFromIndexSignature,
      this.strictBuiltinIteratorReturn,
      this.exactOptionalPropertyTypes,
      this.experimentalDecorators,
      this.strictNullChecks,
      this.noImplicitAny,
      this.specifiesNoImplicitAny,
      this.strictFunctionTypes,
      this.strictBindCallApply,
      this.useUnknownInCatchVariables,
      this.strictPropertyInitialization,
      this.noImplicitThis,
      this.allowUnreachableCode,
      this.allowUnusedLabels,
      this.noImplicitReturns,
      this.noImplicitOverride,
      this.noFallthroughCasesInSwitch,
      this.noUnusedLocals,
      this.noUnusedParameters,
      this.resolveJsonModule,
      this.noUncheckedSideEffectImports,
      this.retainsDuplicatePackages,
      this.forceConsistentCasingInFileNames,
      this.specifiesLib,
      this.allowJs,
      this.maxNodeModuleJsDepth,
      this.checkJs,
      this.errors.moved(),
      this.problems.moved(),
      this.hasConfigFile,
      this.suppressOutputPathCheck,
      this.outDir.moved(),
      this.rootDir.moved(),
      this.declarationDir.moved(),
      this.referencedOutputs.moved(),
      this.projectFiles,
      this.referencedProjects.moved(),
      this.useCaseSensitiveFileNames,
      this.referencedOptions.moved(),
      this.writesDeclarationFiles,
      this.configPath.moved(),
      this.ownRoots,
      this.rootsReadWhenNamed.moved(),
      this.declarationsOfLastResort.moved(),
      this.typeRootOfLastResort,
      this.namesBunTypesByItself,
      this.takesAotSourcesLast,
      this.ordersFilesAsListed,
      this.fileSpecs.moved(),
      this.includeSpecs.moved(),
      this.isDefaultIncludeSpec,
      this.noEmit,
      this.emitDeclarationOnly,
      this.composite,
      this.writesSourceMaps,
      this.writesDeclarationMaps,
      this.specifiesSourceOrMapRoot,
      this.target,
      this.module,
      this.resolvesLikeNode,
      this.importsNeedNoExtension,
      this.resolvesLikeNode16,
      this.specifiesModuleResolution,
      this.baseUrl.moved(),
      this.isClassic,
      this.forbidsSelfNameReferences,
      this.forbidsSyntheticDefaultImports,
      this.moduleDetection,
      this.files.moved(),
      this.jsxImportSource.moved(),
      this.jsxRuntime.moved(),
      this.jsx,
      this.useDefineForClassFields,
      this.emitStandardClassFields,
      this.reportsDefineForClassFields,
      this.reportsStandardClassFields,
      this.isolatedModules,
      this.isolatedModulesReported,
      this.preserveConstEnums,
      this.verbatimModuleSyntax,
      this.allowImportingTsExtensions,
      this.rewriteRelativeImportExtensions,
      this.allowUmdGlobalAccess,
      this.erasableSyntaxOnly,
      this.isolatedDeclarations,
      this.emitsDeclarations,
      this.noEmitOnError,
      this.removeComments,
      this.isIncremental,
      this.isBuild,
      this.buildInfoFileName.moved(),
      this.noErrorTruncation,
      this.emitDecoratorMetadata,
      this.stripsInternalDeclarations,
      this.importHelpers,
      this.allowArbitraryExtensions,
      this.jsxFactory.moved(),
      this.jsxFragmentFactory.moved(),
      this.reactNamespace.moved(),
    );
  }

  clone(this: Pinned<Options>): Options {
    const types = this.types;
    const typeRoots = this.typeRoots;
    const typeRootOfLastResort = this.typeRootOfLastResort;
    return new Options(
      this.allowsEsModuleMark,
      this.buildsExecutable,
      this.baseDir.clone(),
      this.paths,
      this.pathsBaseDir.clone(),
      this.skipLibCheck,
      this.skipDefaultLibCheck,
      this.noCheck,
      this.keepsTypeErrorsToItself,
      this.keepsComments,
      this.capturesSuggestions,
      this.emitsFirst,
      this.currentDirectory.clone(),
      this.libDir.clone(),
      vecOf(this.libs.all().map(x => pinned(x.clone()))),
      this.noLib,
      this.libReplacement,
      this.traceResolution,
      types !== null ? vecOf(types.all().map(x => pinned(x.clone()))) : null,
      typeRoots !== null ? vecOf(typeRoots.all().map(x => pinned(x.clone()))) : null,
      this.noResolve,
      this.importsOfSourcesAddNoFile,
      vecOf(this.customConditions.all().map(x => pinned(x.clone()))),
      this.resolvePackageJsonExports,
      this.resolvePackageJsonImports,
      vecOf(this.rootDirs.all().map(x => pinned(x.clone()))),
      vecOf(this.moduleSuffixes.all().map(x => pinned(x.clone()))),
      this.preserveSymlinks,
      this.noUncheckedIndexedAccess,
      this.noPropertyAccessFromIndexSignature,
      this.strictBuiltinIteratorReturn,
      this.exactOptionalPropertyTypes,
      this.experimentalDecorators,
      this.strictNullChecks,
      this.noImplicitAny,
      this.specifiesNoImplicitAny,
      this.strictFunctionTypes,
      this.strictBindCallApply,
      this.useUnknownInCatchVariables,
      this.strictPropertyInitialization,
      this.noImplicitThis,
      this.allowUnreachableCode,
      this.allowUnusedLabels,
      this.noImplicitReturns,
      this.noImplicitOverride,
      this.noFallthroughCasesInSwitch,
      this.noUnusedLocals,
      this.noUnusedParameters,
      this.resolveJsonModule,
      this.noUncheckedSideEffectImports,
      this.retainsDuplicatePackages,
      this.forceConsistentCasingInFileNames,
      this.specifiesLib,
      this.allowJs,
      this.maxNodeModuleJsDepth,
      this.checkJs,
      this.errors.clone(),
      recordsOver(recordsMade(this.problems.length, i => pinned(this.problems.room[i].clone()))),
      this.hasConfigFile,
      this.suppressOutputPathCheck,
      this.outDir.clone(),
      this.rootDir.clone(),
      this.declarationDir.clone(),
      vecOf(this.referencedOutputs.all().map(x => [pinned(x[0].clone()), pinned(x[1].clone())])),
      this.projectFiles,
      this.referencedProjects.clone(),
      this.useCaseSensitiveFileNames,
      vecOf(this.referencedOptions.all().map(x => pinned(x.clone()))),
      this.writesDeclarationFiles,
      this.configPath.clone(),
      this.ownRoots,
      this.rootsReadWhenNamed.clone_2(),
      this.declarationsOfLastResort.clone(),
      typeRootOfLastResort !== null ? typeRootOfLastResort.clone() : null,
      this.namesBunTypesByItself,
      this.takesAotSourcesLast,
      this.ordersFilesAsListed,
      vecOf(this.fileSpecs.all().map(x => [pinned(x[0].clone()), pinned(x[1].clone())])),
      vecOf(this.includeSpecs.all().map(x => [pinned(x[0].clone()), pinned(x[1].clone())])),
      this.isDefaultIncludeSpec,
      this.noEmit,
      this.emitDeclarationOnly,
      this.composite,
      this.writesSourceMaps,
      this.writesDeclarationMaps,
      this.specifiesSourceOrMapRoot,
      this.target,
      this.module,
      this.resolvesLikeNode,
      this.importsNeedNoExtension,
      this.resolvesLikeNode16,
      this.specifiesModuleResolution,
      this.baseUrl.clone(),
      this.isClassic,
      this.forbidsSelfNameReferences,
      this.forbidsSyntheticDefaultImports,
      this.moduleDetection,
      vecOf(this.files.all().map(x => pinned(x.clone()))),
      this.jsxImportSource.clone(),
      this.jsxRuntime.clone(),
      this.jsx,
      this.useDefineForClassFields,
      this.emitStandardClassFields,
      this.reportsDefineForClassFields,
      this.reportsStandardClassFields,
      this.isolatedModules,
      this.isolatedModulesReported,
      this.preserveConstEnums,
      this.verbatimModuleSyntax,
      this.allowImportingTsExtensions,
      this.rewriteRelativeImportExtensions,
      this.allowUmdGlobalAccess,
      this.erasableSyntaxOnly,
      this.isolatedDeclarations,
      this.emitsDeclarations,
      this.noEmitOnError,
      this.removeComments,
      this.isIncremental,
      this.isBuild,
      this.buildInfoFileName.clone(),
      this.noErrorTruncation,
      this.emitDecoratorMetadata,
      this.stripsInternalDeclarations,
      this.importHelpers,
      this.allowArbitraryExtensions,
      this.jsxFactory.clone(),
      this.jsxFragmentFactory.clone(),
      this.reactNamespace.clone(),
    );
  }

  transpileAs(this: Pinned<Options>, other: Pinned<Options>): void {
    this.experimentalDecorators = other.experimentalDecorators;
    this.emitDecoratorMetadata = other.emitDecoratorMetadata;
    this.jsx = other.jsx;
    this.jsxImportSource.become(other.jsxImportSource.clone());
    this.jsxRuntime.become(other.jsxRuntime.clone());
    this.jsxFactory.become(other.jsxFactory.clone());
    this.jsxFragmentFactory.become(other.jsxFragmentFactory.clone());
    this.reactNamespace.become(other.reactNamespace.clone());
  }

  /**
   * TS6307, TS6059 and the error about a changed common source directory hold the files of the program against the root
   * files.
   */
  reportsFilesOutsideItsRoots(this: Pinned<Options>): boolean {
    "use inline";
    return this.composite || this.rootDir.length !== 0 || (!this.noEmit && !(this.outDir.length === 0 && this.declarationDir.length === 0));
  }

  /**
   * `getParseFileRedirect`: if the file at `path` is a source of a referenced project, returns
   * the `OutputDts` that's read instead.
   */
  parseFileRedirect(this: Pinned<Options>, path: Bytes): Bytes | null {
    "use inline";
    const referencedSource = this.referencedSource(path);
    if (referencedSource === null) return null;
    const output = referencedSource.outputDts.bytes();
    return output.length !== 0 ? output : null;
  }

  /** `GetProjectReferenceFromSource(path) != nil` */
  isSourceOfReferencedProject(this: Pinned<Options>, path: Bytes): boolean {
    return this.referencedSource(path) !== null;
  }

  /** `GetProjectReferenceFromOutputDts(path).Resolved.CompilerOptions()` */
  projectReferenceFromOutputDts(this: Pinned<Options>, path: Bytes): Pinned<Options> | null {
    const referencedOutputDts = this.referencedOutputDts(path);
    if (referencedOutputDts === null) return null;
    const project = this.referencedProjects.rows.values.room[this.referencedProjects.find(referencedOutputDts.project)!];
    return this.referencedOptions.room[project];
  }

  /** `sourceToProjectReference`, for the file with this name. */
  referencedSource(this: Pinned<Options>, name: Bytes): Pinned<ProjectFile> | null {
    const files = this.projectFiles;
    if (files === null) return null;
    return this.withPath(name, path => {
      const filesIsSame = files.sources.lookUpBytes(path);
      if (filesIsSame === undefined) return null;
      return this.lastReferenced(filesIsSame.all());
    });
  }

  /** `outputDtsToProjectReference`, for the file with this name. */
  referencedOutputDts(this: Pinned<Options>, name: Bytes): Pinned<ProjectFile> | null {
    const files = this.projectFiles;
    if (files === null) return null;
    return this.withPath(name, path => {
      const filesIsSame = files.outputs.findBytes(path);
      if (filesIsSame === null) return null;
      const all = files.outputs.rows.values.room[filesIsSame].all();
      let best: Pinned<ProjectFile> | null = null;
      let top: u32 | null = null;
      for (const item of all) {
        const f = (source: Pinned<Buf>): Pinned<ProjectFile> | null => {
          // `outputDtsToProjectReference` stores the same `SourceOutputAndProjectReference` values as
          // `sourceToProjectReference`, so the entry is looked up through its source.
          const filesIsSame = files.sources.lookUp(source);
          if (filesIsSame === undefined) return null;
          const file = this.lastReferenced(filesIsSame.all());
          if (file === null) return null;
          return isSame(cowDeref_U8s(toPath(file.outputDts.bytes(), this.useCaseSensitiveFileNames)), path) ? file : null;
        };
        const projectFile = f(item);
        if (projectFile === null) continue;
        const key = this.referencedProjects.rows.values.room[this.referencedProjects.find(projectFile.project)!];
        if (top === null || orderOf(key, top) >= 0) {
          best = projectFile;
          top = key;
        }
      }
      return best;
    });
  }

  /** `maps.Copy`: when several referenced projects have the file, the last one's entry wins. */
  lastReferenced(this: Pinned<Options>, candidates: Lasting<ProjectFile[]>): Pinned<ProjectFile> | null {
    let best: [u32, Pinned<ProjectFile>] | null = null;
    let top: u32 | null = null;
    for (const candidate of candidates) {
      const f = (file: Pinned<ProjectFile>): [u32, Pinned<ProjectFile>] | null => {
        const project = this.referencedProjects.lookUp(file.project);
        if (project === undefined) return null;
        return [project, file];
      };
      const projectFile = f(candidate);
      if (projectFile === null) continue;
      const key = projectFile[0];
      if (top === null || orderOf(key, top) >= 0) {
        best = projectFile;
        top = key;
      }
    }
    return best !== null ? best[1] : null;
  }

  /** Calls `find` with the `tspath.Path` of the file called `name`. */
  withPath(this: Pinned<Options>, name: Bytes, find: (a: Bytes) => Pinned<ProjectFile> | null): Pinned<ProjectFile> | null {
    if (this.useCaseSensitiveFileNames) return find(name);
    using made = pinned(pathBufferPoolGet());
    return find(cowDeref_U8s(toPathIn(name, false, made.buf)));
  }

  static default(): Options {
    return new Options(
      /* allowsEsModuleMark */ false,
      /* buildsExecutable */ false,
      /* baseDir */ new Buf(),
      /* paths */ new Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>(),
      /* pathsBaseDir */ new Buf(),
      /* skipLibCheck */ false,
      /* skipDefaultLibCheck */ false,
      /* noCheck */ false,
      /* keepsTypeErrorsToItself */ false,
      /* keepsComments */ false,
      /* capturesSuggestions */ false,
      /* emitsFirst */ false,
      /* currentDirectory */ new Buf(),
      /* libDir */ new Buf(),
      /* libs */ new Vec<Pinned<Buf>>(),
      /* noLib */ false,
      /* libReplacement */ false,
      /* traceResolution */ false,
      /* types */ null,
      /* typeRoots */ null,
      /* noResolve */ false,
      /* importsOfSourcesAddNoFile */ false,
      /* customConditions */ new Vec<Pinned<Buf>>(),
      /* resolvePackageJsonExports */ false,
      /* resolvePackageJsonImports */ false,
      /* rootDirs */ new Vec<Pinned<Buf>>(),
      /* moduleSuffixes */ new Vec<Pinned<Buf>>(),
      /* preserveSymlinks */ false,
      /* noUncheckedIndexedAccess */ false,
      /* noPropertyAccessFromIndexSignature */ false,
      /* strictBuiltinIteratorReturn */ false,
      /* exactOptionalPropertyTypes */ false,
      /* experimentalDecorators */ false,
      /* strictNullChecks */ false,
      /* noImplicitAny */ false,
      /* specifiesNoImplicitAny */ false,
      /* strictFunctionTypes */ false,
      /* strictBindCallApply */ false,
      /* useUnknownInCatchVariables */ false,
      /* strictPropertyInitialization */ false,
      /* noImplicitThis */ false,
      /* allowUnreachableCode */ null,
      /* allowUnusedLabels */ null,
      /* noImplicitReturns */ false,
      /* noImplicitOverride */ false,
      /* noFallthroughCasesInSwitch */ false,
      /* noUnusedLocals */ false,
      /* noUnusedParameters */ false,
      /* resolveJsonModule */ false,
      /* noUncheckedSideEffectImports */ false,
      /* retainsDuplicatePackages */ false,
      /* forceConsistentCasingInFileNames */ null,
      /* specifiesLib */ false,
      /* allowJs */ false,
      /* maxNodeModuleJsDepth */ 0,
      /* checkJs */ null,
      /* errors */ new Vec<u32>(),
      /* problems */ new Records<Problem>(),
      /* hasConfigFile */ false,
      /* suppressOutputPathCheck */ false,
      /* outDir */ new Buf(),
      /* rootDir */ new Buf(),
      /* declarationDir */ new Buf(),
      /* referencedOutputs */ new Vec<[Pinned<Buf>, Pinned<Buf>]>(),
      /* projectFiles */ null,
      /* referencedProjects */ HashMap.default2(OfU32),
      /* useCaseSensitiveFileNames */ false,
      /* referencedOptions */ new Vec<Pinned<Options>>(),
      /* writesDeclarationFiles */ false,
      /* configPath */ new Buf(),
      /* ownRoots */ null,
      /* rootsReadWhenNamed */ HashSet.default2(OfBuf),
      /* declarationsOfLastResort */ new Buf(),
      /* typeRootOfLastResort */ null,
      /* namesBunTypesByItself */ false,
      /* takesAotSourcesLast */ false,
      /* ordersFilesAsListed */ false,
      /* fileSpecs */ new Vec<[Pinned<Buf>, Pinned<Buf>]>(),
      /* includeSpecs */ new Vec<[Pinned<Buf>, Pinned<Buf>]>(),
      /* isDefaultIncludeSpec */ false,
      /* noEmit */ false,
      /* emitDeclarationOnly */ false,
      /* composite */ false,
      /* writesSourceMaps */ false,
      /* writesDeclarationMaps */ false,
      /* specifiesSourceOrMapRoot */ false,
      ScriptTarget.None,
      ModuleKind.Es2022,
      /* resolvesLikeNode */ false,
      /* importsNeedNoExtension */ false,
      /* resolvesLikeNode16 */ false,
      /* specifiesModuleResolution */ false,
      /* baseUrl */ new Buf(),
      /* isClassic */ false,
      /* forbidsSelfNameReferences */ false,
      /* forbidsSyntheticDefaultImports */ false,
      ModuleDetection.Auto,
      /* files */ new Vec<Pinned<Buf>>(),
      /* jsxImportSource */ new Buf(),
      /* jsxRuntime */ new Buf(),
      JsxEmit.None,
      /* useDefineForClassFields */ false,
      /* emitStandardClassFields */ false,
      /* reportsDefineForClassFields */ false,
      /* reportsStandardClassFields */ false,
      /* isolatedModules */ false,
      /* isolatedModulesReported */ false,
      /* preserveConstEnums */ false,
      /* verbatimModuleSyntax */ false,
      /* allowImportingTsExtensions */ false,
      /* rewriteRelativeImportExtensions */ false,
      /* allowUmdGlobalAccess */ false,
      /* erasableSyntaxOnly */ false,
      /* isolatedDeclarations */ false,
      /* emitsDeclarations */ false,
      /* noEmitOnError */ false,
      /* removeComments */ false,
      /* isIncremental */ false,
      /* isBuild */ false,
      /* buildInfoFileName */ new Buf(),
      /* noErrorTruncation */ false,
      /* emitDecoratorMetadata */ false,
      /* stripsInternalDeclarations */ false,
      /* importHelpers */ false,
      /* allowArbitraryExtensions */ false,
      /* jsxFactory */ new Buf(),
      /* jsxFragmentFactory */ new Buf(),
      /* reactNamespace */ new Buf(),
    );
  }

  forParsing(this: Pinned<Options>): ParseOptions {
    // `GetEmitScriptTarget`: an unspecified target means the latest.
    const jsx = this.jsx;
    return new ParseOptions(
      this.experimentalDecorators,
      this.moduleDetection,
      this.moduleDetection,
      jsx === JsxEmit.ReactJsx || jsx === JsxEmit.ReactJsxDev,
      /* keepsLibraryText */ this.libReplacement || !(this.skipLibCheck || this.skipDefaultLibCheck),
      this.keepsComments,
      /* readsAsBunRun */ false,
      new BindOptions(
        this.emitStandardClassFields,
        /* beforeEs2020 */ this.target !== ScriptTarget.None && scriptTargetCmp(this.target, ScriptTarget.ES2020) < 0,
        /* beforeEs2017 */ this.target !== ScriptTarget.None && scriptTargetCmp(this.target, ScriptTarget.ES2017) < 0,
        /* runtime */ null,
      ),
    );
  }

  /** True if `compilerOptions.lib` includes `dom`. */
  hasDomLib(this: Pinned<Options>): boolean {
    "use inline";
    return this.libs.all().some(x => isText(x.bytes(), "dom"));
  }

  /**
   * `GetEffectiveTypeRoots`: `typeRoots`, or else the `node_modules/@types` of the project
   * directory and of each of its ancestor directories.
   */
  effectiveTypeRoots(this: Pinned<Options>): Vec<Pinned<Buf>> {
    const roots = this.typeRoots;
    if (roots !== null) return vecOf<Pinned<Buf>>(roots.all().map(x => pinned(x.clone())));
    const iterator = pinned(ancestors(this.baseDir.bytes()));
    const all = pinned(new Vec<Pinned<Buf>>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      all.push(join(next, letters("node_modules/@types")));
    }
    return all.moved();
  }

  /**
   * `NodeResolutionFeaturesExports` in `newResolutionState`: the `exports` of a `package.json`
   * are honored. Only bundler resolution consults the option (`getNodeResolutionFeatures`).
   */
  hasExportsFeature(this: Pinned<Options>): boolean {
    return this.resolvesLikeNode || this.resolvePackageJsonExports;
  }

  /** `NodeResolutionFeaturesImports`, likewise. */
  hasImportsFeature(this: Pinned<Options>): boolean {
    return this.resolvesLikeNode || this.resolvePackageJsonImports;
  }

  /** `importSyntaxAffectsModuleResolution` */
  importSyntaxAffectsModuleResolution(this: Pinned<Options>): boolean {
    return this.resolvesLikeNode || this.resolvePackageJsonExports || this.resolvePackageJsonImports;
  }

  /**
   * `getModeForUsageLocation` for a plain `import` in a file whose emit format is
   * `impliedFormat`.
   */
  defaultMode(this: Pinned<Options>, impliedFormat: ResolutionMode): ResolutionMode {
    "use inline";
    if (this.importSyntaxAffectsModuleResolution()) return this.emitSyntaxForImport(impliedFormat);
    return ResolutionMode.None;
  }

  /**
   * `getModeForUsageLocation` for the argument of `import()`, in a file whose plain `import`s
   * have `defaultMode`.
   */
  importCallMode(this: Pinned<Options>, defaultMode: ResolutionMode): ResolutionMode {
    if (this.importSyntaxAffectsModuleResolution()) return this.emitSyntaxForImportCall(defaultMode);
    return ResolutionMode.None;
  }

  /**
   * `getEmitSyntaxForUsageLocationWorker` for a plain `import` in a file whose emit format is
   * `impliedFormat`: if the file name and its package don't determine the format, `module`
   * does.
   */
  emitSyntaxForImport(this: Pinned<Options>, impliedFormat: ResolutionMode): ResolutionMode {
    "use inline";
    if (impliedFormat === ResolutionMode.None) return EMIT_SYNTAX_FOR_IMPORT_TABLE[this.module];
    return impliedFormat;
  }

  /**
   * `emitSyntaxForImport` for the argument of `import()`, in a file whose plain `import`s are
   * emitted as `importSyntax`. `ShouldTransformImportCall`: the call is preserved unless the file
   * is emitted in a module format older than ECMAScript modules.
   */
  emitSyntaxForImportCall(this: Pinned<Options>, importSyntax: ResolutionMode): ResolutionMode {
    "use inline";
    if (moduleKindIsNode(this.module) || this.module === ModuleKind.Preserve || importSyntax === ResolutionMode.Import)
      return ResolutionMode.Import;
    return ResolutionMode.Require;
  }

  /**
   * Builds the options from `compiler`, the `compilerOptions` of a configuration file in
   * `baseDir`.
   */
  static fromCompilerOptions(baseDir: Bytes, compiler: Json): Options {
    const base = pinned(Options.default());
    const options = pinned(
      new Options(
        base.allowsEsModuleMark,
        base.buildsExecutable,
        Buf.of(baseDir),
        base.paths,
        base.pathsBaseDir.moved(),
        base.skipLibCheck,
        base.skipDefaultLibCheck,
        base.noCheck,
        base.keepsTypeErrorsToItself,
        base.keepsComments,
        base.capturesSuggestions,
        base.emitsFirst,
        base.currentDirectory.moved(),
        base.libDir.moved(),
        base.libs.moved(),
        base.noLib,
        base.libReplacement,
        base.traceResolution,
        base.types,
        base.typeRoots,
        base.noResolve,
        base.importsOfSourcesAddNoFile,
        base.customConditions.moved(),
        base.resolvePackageJsonExports,
        base.resolvePackageJsonImports,
        base.rootDirs.moved(),
        base.moduleSuffixes.moved(),
        base.preserveSymlinks,
        base.noUncheckedIndexedAccess,
        base.noPropertyAccessFromIndexSignature,
        base.strictBuiltinIteratorReturn,
        base.exactOptionalPropertyTypes,
        base.experimentalDecorators,
        base.strictNullChecks,
        base.noImplicitAny,
        base.specifiesNoImplicitAny,
        base.strictFunctionTypes,
        base.strictBindCallApply,
        base.useUnknownInCatchVariables,
        base.strictPropertyInitialization,
        base.noImplicitThis,
        base.allowUnreachableCode,
        base.allowUnusedLabels,
        base.noImplicitReturns,
        base.noImplicitOverride,
        base.noFallthroughCasesInSwitch,
        base.noUnusedLocals,
        base.noUnusedParameters,
        base.resolveJsonModule,
        base.noUncheckedSideEffectImports,
        base.retainsDuplicatePackages,
        base.forceConsistentCasingInFileNames,
        base.specifiesLib,
        base.allowJs,
        base.maxNodeModuleJsDepth,
        base.checkJs,
        base.errors.moved(),
        base.problems.moved(),
        base.hasConfigFile,
        base.suppressOutputPathCheck,
        base.outDir.moved(),
        base.rootDir.moved(),
        base.declarationDir.moved(),
        base.referencedOutputs.moved(),
        base.projectFiles,
        base.referencedProjects.moved(),
        base.useCaseSensitiveFileNames,
        base.referencedOptions.moved(),
        base.writesDeclarationFiles,
        base.configPath.moved(),
        base.ownRoots,
        base.rootsReadWhenNamed.moved(),
        base.declarationsOfLastResort.moved(),
        base.typeRootOfLastResort,
        base.namesBunTypesByItself,
        base.takesAotSourcesLast,
        base.ordersFilesAsListed,
        base.fileSpecs.moved(),
        base.includeSpecs.moved(),
        base.isDefaultIncludeSpec,
        base.noEmit,
        base.emitDeclarationOnly,
        base.composite,
        base.writesSourceMaps,
        base.writesDeclarationMaps,
        base.specifiesSourceOrMapRoot,
        base.target,
        base.module,
        base.resolvesLikeNode,
        base.importsNeedNoExtension,
        base.resolvesLikeNode16,
        base.specifiesModuleResolution,
        base.baseUrl.moved(),
        base.isClassic,
        base.forbidsSelfNameReferences,
        base.forbidsSyntheticDefaultImports,
        base.moduleDetection,
        base.files.moved(),
        base.jsxImportSource.moved(),
        base.jsxRuntime.moved(),
        base.jsx,
        base.useDefineForClassFields,
        base.emitStandardClassFields,
        base.reportsDefineForClassFields,
        base.reportsStandardClassFields,
        base.isolatedModules,
        base.isolatedModulesReported,
        base.preserveConstEnums,
        base.verbatimModuleSyntax,
        base.allowImportingTsExtensions,
        base.rewriteRelativeImportExtensions,
        base.allowUmdGlobalAccess,
        base.erasableSyntaxOnly,
        base.isolatedDeclarations,
        base.emitsDeclarations,
        base.noEmitOnError,
        base.removeComments,
        base.isIncremental,
        base.isBuild,
        base.buildInfoFileName.moved(),
        base.noErrorTruncation,
        base.emitDecoratorMetadata,
        base.stripsInternalDeclarations,
        base.importHelpers,
        base.allowArbitraryExtensions,
        base.jsxFactory.moved(),
        base.jsxFragmentFactory.moved(),
        base.reactNamespace.moved(),
      ),
    );
    const list = (name: Bytes): Pinned<Vec<Bytes>> | null => {
      const json = jsonGet(compiler, name);
      if (json === null) return null;
      const items = jsonAsArray(json);
      if (items === null) return null;
      const all = pinned(new Vec<Bytes>());
      for (const item of items) {
        const str = jsonAsStr(item);
        if (str === null) continue;
        all.push(str);
      }
      return all;
    };
    const json = jsonGet(compiler, INSTALLED_MAJOR);
    const installed = json !== null && json.kind === JsonKind.Number ? json.value : floatOf(0x7ff0000000000000n);
    const before = installed < 6;
    const before2 = installed < 7;
    // `getEmitScriptTarget` of TypeScript 5
    const json2 = jsonGet(compiler, letters("target"));
    const bytes = json2 !== null ? jsonAsStr(json2) : null;
    let target2: Pinned<Buf> | null;
    if (bytes !== null) {
      target2 = mappedBytes(bytes, lower);
    } else {
      if (before) {
        const json = jsonGet(compiler, letters("module"));
        const bytes = json !== null ? jsonAsStr(json) : null;
        let bytes2: Bytes | null;
        if (bytes !== null) {
          const buffer = pinned(mappedBytes(bytes, lower));
          bytes2 = buffer.bytes();
        } else {
          bytes2 = null;
        }
        target2 =
          bytes2 !== null && (isText(bytes2, "node16") || isText(bytes2, "node18"))
            ? Buf.ofText("es2022")
            : bytes2 !== null && isText(bytes2, "node20")
              ? Buf.ofText("es2023")
              : bytes2 !== null && isText(bytes2, "nodenext")
                ? Buf.ofText("esnext")
                : Buf.ofText("es5");
      } else {
        target2 = null;
      }
    }
    if (before2) {
      const json = jsonGet(compiler, letters("baseUrl"));
      const specified = json !== null ? jsonAsStr(json) : null;
      options.baseUrl.become(
        specified === null || (specified !== null && specified.length === 0) ? pinned(new Buf()) : pinned(join(baseDir, specified)),
      );
    }
    // `getPathsBasePath`
    const x = options.baseUrl.length === 0;
    let buf: Pinned<Buf>;
    if (x) {
      const json = jsonGet(compiler, letters("pathsBasePath"));
      const bytes = json !== null ? jsonAsStr(json) : null;
      buf = Buf.of(bytes ?? baseDir);
    } else {
      buf = options.baseUrl.clone();
    }
    options.pathsBaseDir.become(buf);
    const json3 = jsonGet(compiler, letters("paths"));
    const paths = json3 !== null ? jsonAsObject(json3) : null;
    if (paths !== null) {
      const all = pinned(new Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>());
      all.reserve(paths.length);
      for (const [pattern, targets] of paths) {
        const array = jsonAsArray(targets);
        const jsons: Lasting<Json[]> = array !== null ? array : [];
        const x = pinned(pattern.clone());
        const vec = pinned(new Vec<Pinned<Buf>>());
        for (const json of jsons) {
          const str = jsonAsStr(json);
          if (str === null) continue;
          vec.push(Buf.of(str));
        }
        all.push([x, vec]);
      }
      options.paths = all;
    }
    const json4 = jsonGet(compiler, letters("noLib"));
    const x2 = json4 !== null ? jsonAsBool(json4) : null;
    options.noLib = x2 ?? false;
    options.specifiesLib = list(letters("lib")) !== null;
    // `GetDefaultLibFileName`. The empty name is `lib.d.ts`, for a target that
    // `targetToLibMap` doesn't have.
    const libs = list(letters("lib"));
    const target = target2 !== null ? target2.bytes() : null;
    let bufs: Pinned<Vec<Pinned<Buf>>>;
    if (options.noLib) {
      bufs = new Vec<Pinned<Buf>>();
    } else if (libs !== null) {
      bufs = mappedList<Bytes, Pinned<Buf>>(libs.all(), item => libName(item));
    } else if (libs === null && target !== null && (isText(target, "es6") || isText(target, "es2015"))) {
      bufs = vecOf([Buf.ofText("es6")]);
    } else if (libs === null && target !== null && (isText(target, "es3") || isText(target, "es5"))) {
      bufs = vecOf([new Buf()]);
    } else {
      if (libs !== null) unreachable();
      bufs = vecOf([concat(target ?? letters("es2025"), letters(".full"))]);
    }
    options.libs.become(bufs);
    const f = (name: Bytes): Pinned<Vec<Pinned<Buf>>> | null => {
      const bytess = list(name);
      if (bytess === null) return null;
      return mappedList<Bytes, Pinned<Buf>>(bytess.all(), item => Buf.of(item));
    };
    options.types = f(letters("types")) ?? (before ? vecOf<Pinned<Buf>>([Buf.ofText("*")]) : null);
    const f2 = (name: Bytes): Pinned<Vec<Pinned<Buf>>> | null => {
      const bytess = list(name);
      if (bytess === null) return null;
      return mappedList<Bytes, Pinned<Buf>>(bytess.all(), item => join(baseDir, item));
    };
    options.typeRoots = f2(letters("typeRoots"));
    const f3 = (name: Bytes): Pinned<Vec<Pinned<Buf>>> | null => {
      const bytess = list(name);
      if (bytess === null) return null;
      return mappedList<Bytes, Pinned<Buf>>(bytess.all(), item => Buf.of(item));
    };
    options.customConditions.become(f3(letters("customConditions")) ?? pinned(new Vec<Pinned<Buf>>()));
    const f4 = (name: Bytes): Pinned<Vec<Pinned<Buf>>> | null => {
      const bytess = list(name);
      if (bytess === null) return null;
      return mappedList<Bytes, Pinned<Buf>>(bytess.all(), item => join(baseDir, item));
    };
    options.rootDirs.become(f4(letters("rootDirs")) ?? pinned(new Vec<Pinned<Buf>>()));
    const f5 = (name: Bytes): Pinned<Vec<Pinned<Buf>>> | null => {
      const bytess = list(name);
      if (bytess === null) return null;
      return mappedList<Bytes, Pinned<Buf>>(bytess.all(), item => Buf.of(item));
    };
    options.moduleSuffixes.become(f5(letters("moduleSuffixes")) ?? pinned(new Vec<Pinned<Buf>>()));
    const json5 = jsonGet(compiler, letters("noResolve"));
    const x3 = json5 !== null ? jsonAsBool(json5) : null;
    options.noResolve = x3 ?? false;
    const json6 = jsonGet(compiler, letters("preserveSymlinks"));
    const x4 = json6 !== null ? jsonAsBool(json6) : null;
    options.preserveSymlinks = x4 ?? false;
    const json7 = jsonGet(compiler, letters("libReplacement"));
    const x5 = json7 !== null ? jsonAsBool(json7) : null;
    options.libReplacement = x5 ?? before;
    const json8 = jsonGet(compiler, letters("traceResolution"));
    const x6 = json8 !== null ? jsonAsBool(json8) : null;
    options.traceResolution = x6 ?? false;
    const json9 = jsonGet(compiler, letters("noUncheckedIndexedAccess"));
    const x7 = json9 !== null ? jsonAsBool(json9) : null;
    options.noUncheckedIndexedAccess = x7 ?? false;
    const json10 = jsonGet(compiler, letters("noPropertyAccessFromIndexSignature"));
    const x8 = json10 !== null ? jsonAsBool(json10) : null;
    options.noPropertyAccessFromIndexSignature = x8 ?? false;
    const json11 = jsonGet(compiler, letters("exactOptionalPropertyTypes"));
    const x9 = json11 !== null ? jsonAsBool(json11) : null;
    options.exactOptionalPropertyTypes = x9 ?? false;
    const json12 = jsonGet(compiler, letters("allowUnreachableCode"));
    options.allowUnreachableCode = json12 !== null ? jsonAsBool(json12) : null;
    const json13 = jsonGet(compiler, letters("allowUnusedLabels"));
    options.allowUnusedLabels = json13 !== null ? jsonAsBool(json13) : null;
    const json14 = jsonGet(compiler, letters("allowUmdGlobalAccess"));
    const x10 = json14 !== null ? jsonAsBool(json14) : null;
    options.allowUmdGlobalAccess = x10 ?? false;
    const json15 = jsonGet(compiler, letters("erasableSyntaxOnly"));
    const x11 = json15 !== null ? jsonAsBool(json15) : null;
    options.erasableSyntaxOnly = x11 ?? false;
    const json16 = jsonGet(compiler, letters("composite"));
    const x12 = json16 !== null ? jsonAsBool(json16) : null;
    options.composite = x12 ?? false;
    const json17 = jsonGet(compiler, letters("declaration"));
    const x13 = json17 !== null ? jsonAsBool(json17) : null;
    options.emitsDeclarations = (x13 ?? false) || options.composite;
    const json18 = jsonGet(compiler, letters("noEmitOnError"));
    const x14 = json18 !== null ? jsonAsBool(json18) : null;
    options.noEmitOnError = x14 ?? false;
    const json19 = jsonGet(compiler, letters("removeComments"));
    const x15 = json19 !== null ? jsonAsBool(json19) : null;
    options.removeComments = x15 ?? false;
    const json20 = jsonGet(compiler, letters("incremental"));
    const x16 = json20 !== null ? jsonAsBool(json20) : null;
    options.isIncremental = (x16 ?? false) || options.composite;
    const json21 = jsonGet(compiler, letters("isolatedDeclarations"));
    const x17 = json21 !== null ? jsonAsBool(json21) : null;
    options.isolatedDeclarations = (x17 ?? false) && options.emitsDeclarations;
    const json22 = jsonGet(compiler, letters("noErrorTruncation"));
    const x18 = json22 !== null ? jsonAsBool(json22) : null;
    options.noErrorTruncation = x18 ?? false;
    const json23 = jsonGet(compiler, letters("emitDecoratorMetadata"));
    const x19 = json23 !== null ? jsonAsBool(json23) : null;
    options.emitDecoratorMetadata = x19 ?? false;
    const json24 = jsonGet(compiler, letters("importHelpers"));
    const x20 = json24 !== null ? jsonAsBool(json24) : null;
    options.importHelpers = x20 ?? false;
    const json25 = jsonGet(compiler, letters("noEmit"));
    const x21 = json25 !== null ? jsonAsBool(json25) : null;
    options.noEmit = x21 ?? false;
    const json26 = jsonGet(compiler, letters("allowArbitraryExtensions"));
    const x22 = json26 !== null ? jsonAsBool(json26) : null;
    options.allowArbitraryExtensions = x22 ?? false;
    const json27 = jsonGet(compiler, letters("noImplicitReturns"));
    const x23 = json27 !== null ? jsonAsBool(json27) : null;
    options.noImplicitReturns = x23 ?? false;
    const json28 = jsonGet(compiler, letters("noImplicitOverride"));
    const x24 = json28 !== null ? jsonAsBool(json28) : null;
    options.noImplicitOverride = x24 ?? false;
    const json29 = jsonGet(compiler, letters("noFallthroughCasesInSwitch"));
    const x25 = json29 !== null ? jsonAsBool(json29) : null;
    options.noFallthroughCasesInSwitch = x25 ?? false;
    const json30 = jsonGet(compiler, letters("noUnusedLocals"));
    const x26 = json30 !== null ? jsonAsBool(json30) : null;
    options.noUnusedLocals = x26 ?? false;
    const json31 = jsonGet(compiler, letters("noUnusedParameters"));
    const x27 = json31 !== null ? jsonAsBool(json31) : null;
    options.noUnusedParameters = x27 ?? false;
    const json32 = jsonGet(compiler, letters("experimentalDecorators"));
    const x28 = json32 !== null ? jsonAsBool(json32) : null;
    options.experimentalDecorators = x28 ?? false;
    // Since TypeScript 6.0 `strict` defaults to true.
    const json33 = jsonGet(compiler, letters("strict"));
    const x29 = json33 !== null ? jsonAsBool(json33) : null;
    const strict = x29 ?? !before;
    const json34 = jsonGet(compiler, letters("strictBuiltinIteratorReturn"));
    const x30 = json34 !== null ? jsonAsBool(json34) : null;
    options.strictBuiltinIteratorReturn = x30 ?? strict;
    const json35 = jsonGet(compiler, letters("strictNullChecks"));
    const x31 = json35 !== null ? jsonAsBool(json35) : null;
    options.strictNullChecks = x31 ?? strict;
    const json36 = jsonGet(compiler, letters("noImplicitAny"));
    const x32 = json36 !== null ? jsonAsBool(json36) : null;
    options.noImplicitAny = x32 ?? strict;
    const json37 = jsonGet(compiler, letters("noImplicitAny"));
    const x33 = json37 !== null ? jsonAsBool(json37) : null;
    let x34: boolean | null;
    if (x33 !== null) {
      x34 = x33;
    } else {
      const json = jsonGet(compiler, letters("strict"));
      x34 = json !== null ? jsonAsBool(json) : null;
    }
    options.specifiesNoImplicitAny = x34 === true;
    const json38 = jsonGet(compiler, letters("strictFunctionTypes"));
    const x35 = json38 !== null ? jsonAsBool(json38) : null;
    options.strictFunctionTypes = x35 ?? strict;
    const json39 = jsonGet(compiler, letters("strictBindCallApply"));
    const x36 = json39 !== null ? jsonAsBool(json39) : null;
    options.strictBindCallApply = x36 ?? strict;
    const json40 = jsonGet(compiler, letters("useUnknownInCatchVariables"));
    const x37 = json40 !== null ? jsonAsBool(json40) : null;
    options.useUnknownInCatchVariables = x37 ?? strict;
    const json41 = jsonGet(compiler, letters("strictPropertyInitialization"));
    const x38 = json41 !== null ? jsonAsBool(json41) : null;
    options.strictPropertyInitialization = x38 ?? strict;
    const json42 = jsonGet(compiler, letters("noImplicitThis"));
    const x39 = json42 !== null ? jsonAsBool(json42) : null;
    options.noImplicitThis = x39 ?? strict;
    const json43 = jsonGet(compiler, letters("noUncheckedSideEffectImports"));
    const x40 = json43 !== null ? jsonAsBool(json43) : null;
    options.noUncheckedSideEffectImports = x40 ?? !before;
    const json44 = jsonGet(compiler, letters("deduplicatePackages"));
    options.retainsDuplicatePackages = (json44 !== null ? jsonAsBool(json44) : null) === false;
    const json45 = jsonGet(compiler, letters("forceConsistentCasingInFileNames"));
    options.forceConsistentCasingInFileNames = json45 !== null ? jsonAsBool(json45) : null;
    const json46 = jsonGet(compiler, letters("checkJs"));
    options.checkJs = json46 !== null ? jsonAsBool(json46) : null;
    const json47 = jsonGet(compiler, letters("allowJs"));
    const x41 = json47 !== null ? jsonAsBool(json47) : null;
    options.allowJs = x41 ?? options.checkJs === true;
    const json48 = jsonGet(compiler, letters("maxNodeModuleJsDepth"));
    if (json48 !== null && json48.kind === JsonKind.Number) {
      const depth = json48.value;
      options.maxNodeModuleJsDepth = u32OfFloat(depth);
    }
    options.target = scripttargetsGetAsciiCaseInsensitive(target2 !== null ? target2.bytes() : NOTHING) ?? ScriptTarget.None;
    // `GetEmitModuleKind`
    const json49 = jsonGet(compiler, letters("module"));
    const bytes2 = json49 !== null ? jsonAsStr(json49) : null;
    const specified = modulekindsGetAsciiCaseInsensitive(bytes2 ?? NOTHING);
    let moduleKind: ModuleKind;
    if (specified !== null) {
      moduleKind = specified;
    } else if (specified === null && before && scriptTargetCmp(options.target, ScriptTarget.ES2015) >= 0) {
      moduleKind = ModuleKind.Es2015;
    } else if (specified === null && before) {
      moduleKind = ModuleKind.CommonJs;
    } else {
      const target = options.target;
      matched: {
        switch (target) {
          case ScriptTarget.ESNext:
            moduleKind = ModuleKind.EsNext;
            break matched;
          case ScriptTarget.ES5:
            moduleKind = ModuleKind.CommonJs;
            break matched;
          case ScriptTarget.ES2020:
          case ScriptTarget.ES2021:
            moduleKind = ModuleKind.Es2020;
            break matched;
          case ScriptTarget.None:
            // An unspecified target means the latest.
            moduleKind = ModuleKind.Es2022;
            break matched;
        }
        if (scriptTargetCmp(target, ScriptTarget.ES2020) < 0) {
          moduleKind = ModuleKind.Es2015;
          break matched;
        }
        moduleKind = ModuleKind.Es2022;
      }
    }
    options.module = moduleKind;
    // `GetEmitModuleDetectionKind`: if unspecified, the Node module kinds treat every file as a
    // module.
    const json50 = jsonGet(compiler, letters("moduleDetection"));
    const bytes3 = json50 !== null ? jsonAsStr(json50) : null;
    let bytes4: Bytes | null;
    if (bytes3 !== null) {
      const buffer = pinned(mappedBytes(bytes3, lower));
      bytes4 = buffer.bytes();
    } else {
      bytes4 = null;
    }
    options.moduleDetection =
      bytes4 !== null && isText(bytes4, "force")
        ? ModuleDetection.Force
        : bytes4 !== null && isText(bytes4, "legacy")
          ? ModuleDetection.Legacy
          : bytes4 !== null
            ? ModuleDetection.Auto
            : bytes4 === null && moduleKindIsNode(options.module)
              ? ModuleDetection.Force
              : ModuleDetection.Auto;
    // `GetModuleResolutionKind`: an unspecified value, or a value that is no longer supported,
    // is derived from `module`.
    const json51 = jsonGet(compiler, letters("moduleresolution"));
    const bytes5 = json51 !== null ? jsonAsStr(json51) : null;
    let resolution: Pinned<Buf> | null;
    if (bytes5 !== null) {
      resolution = mappedBytes(bytes5, lower);
    } else {
      const json = jsonGet(compiler, letters("moduleResolution"));
      const bytes = json !== null ? jsonAsStr(json) : null;
      resolution = bytes !== null ? mappedBytes(bytes, lower) : null;
    }
    options.resolvesLikeNode =
      (resolution !== null && (isText(resolution.bytes(), "node16") || isText(resolution.bytes(), "nodenext"))) ||
      (!(resolution !== null && isText(resolution.bytes(), "bundler")) && moduleKindIsNode(options.module));
    let resolvesLikeNode16: boolean;
    if (resolution !== null && isText(resolution.bytes(), "node16")) {
      resolvesLikeNode16 = true;
    } else if (resolution !== null && (isText(resolution.bytes(), "nodenext") || isText(resolution.bytes(), "bundler"))) {
      resolvesLikeNode16 = false;
    } else {
      const module = options.module;
      if (module === ModuleKind.Node16 || module === ModuleKind.Node18 || module === ModuleKind.Node20) resolvesLikeNode16 = true;
      else resolvesLikeNode16 = false;
    }
    options.resolvesLikeNode16 = resolvesLikeNode16;
    options.specifiesModuleResolution =
      resolution !== null &&
      (isText(resolution.bytes(), "node16") || isText(resolution.bytes(), "nodenext") || isText(resolution.bytes(), "bundler"));
    const likeNode = options.resolvesLikeNode;
    // `getEmitModuleResolutionKind` of TypeScript 5 and 6. `Some` if it's one of the two kinds
    // that 7 removed: true for `classic`, false for `node10`. `node10` is `bundler` without
    // `exports` and `imports`.
    let old: boolean | null;
    if (!before2) {
      old = null;
    } else if (
      resolution !== null &&
      (isText(resolution.bytes(), "node16") || isText(resolution.bytes(), "nodenext") || isText(resolution.bytes(), "bundler"))
    ) {
      old = null;
    } else if (resolution !== null && (isText(resolution.bytes(), "node") || isText(resolution.bytes(), "node10"))) {
      old = false;
    } else if (resolution !== null && isText(resolution.bytes(), "classic")) {
      old = true;
    } else {
      const module = options.module;
      if (module === ModuleKind.Amd || module === ModuleKind.Umd || module === ModuleKind.System) old = true;
      else if (!before) old = null;
      else if (options.module === ModuleKind.CommonJs) old = false;
      else if (likeNode || options.module === ModuleKind.Preserve) old = null;
      else old = true;
    }
    options.isClassic = old === true;
    options.forbidsSelfNameReferences = old === false;
    // `IsTrueOrUnknown`
    const json52 = jsonGet(compiler, letters("resolvePackageJsonExports"));
    options.resolvePackageJsonExports = (json52 !== null ? jsonAsBool(json52) : null) !== false && old === null;
    const json53 = jsonGet(compiler, letters("resolvePackageJsonImports"));
    options.resolvePackageJsonImports = (json53 !== null ? jsonAsBool(json53) : null) !== false && old === null;
    const isBundler = !likeNode && old === null;
    // `GetResolveJsonModule`
    const json54 = jsonGet(compiler, letters("resolveJsonModule"));
    const module = options.module;
    const x42 = json54 !== null ? jsonAsBool(json54) : null;
    options.resolveJsonModule = x42 ?? (module === ModuleKind.Node20 || module === ModuleKind.NodeNext || isBundler);
    const json55 = jsonGet(compiler, letters("esModuleInterop"));
    const x43 = json55 !== null ? jsonAsBool(json55) : null;
    const interop = x43 ?? (!before || moduleKindIsNode(options.module) || options.module === ModuleKind.Preserve);
    let forbidsSyntheticDefaultImports = before2;
    if (forbidsSyntheticDefaultImports) {
      const json = jsonGet(compiler, letters("allowSyntheticDefaultImports"));
      const x = json !== null ? jsonAsBool(json) : null;
      forbidsSyntheticDefaultImports = !(x ?? (interop || options.module === ModuleKind.System || isBundler));
    }
    options.forbidsSyntheticDefaultImports = forbidsSyntheticDefaultImports;
    const json56 = jsonGet(compiler, letters("jsxFactory"));
    const bytes6 = json56 !== null ? jsonAsStr(json56) : null;
    options.jsxFactory.become(Buf.of(bytes6 ?? NOTHING));
    const json57 = jsonGet(compiler, letters("jsxFragmentFactory"));
    const bytes7 = json57 !== null ? jsonAsStr(json57) : null;
    options.jsxFragmentFactory.become(Buf.of(bytes7 ?? NOTHING));
    const json58 = jsonGet(compiler, letters("reactNamespace"));
    const bytes8 = json58 !== null ? jsonAsStr(json58) : null;
    options.reactNamespace.become(Buf.of(bytes8 ?? NOTHING));
    const hasClassFields = options.target === ScriptTarget.None || scriptTargetCmp(options.target, ScriptTarget.ES2022) >= 0;
    const json59 = jsonGet(compiler, letters("useDefineForClassFields"));
    const useDefine = json59 !== null ? jsonAsBool(json59) : null;
    options.useDefineForClassFields = useDefine ?? hasClassFields;
    options.emitStandardClassFields = useDefine !== false && hasClassFields;
    options.reportsDefineForClassFields = options.useDefineForClassFields;
    options.reportsStandardClassFields = options.emitStandardClassFields;
    const json60 = jsonGet(compiler, letters("isolatedModules"));
    const x44 = json60 !== null ? jsonAsBool(json60) : null;
    options.isolatedModulesReported = x44 ?? false;
    const json61 = jsonGet(compiler, letters("verbatimModuleSyntax"));
    const x45 = json61 !== null ? jsonAsBool(json61) : null;
    options.verbatimModuleSyntax = x45 ?? false;
    options.isolatedModules = options.isolatedModulesReported || options.verbatimModuleSyntax;
    const json62 = jsonGet(compiler, letters("preserveConstEnums"));
    const x46 = json62 !== null ? jsonAsBool(json62) : null;
    options.preserveConstEnums = x46 ?? false;
    const json63 = jsonGet(compiler, letters("rewriteRelativeImportExtensions"));
    const x47 = json63 !== null ? jsonAsBool(json63) : null;
    options.rewriteRelativeImportExtensions = x47 ?? false;
    const json64 = jsonGet(compiler, letters("allowImportingTsExtensions"));
    const x48 = json64 !== null ? jsonAsBool(json64) : null;
    options.allowImportingTsExtensions = (x48 ?? false) || options.rewriteRelativeImportExtensions;
    const json65 = jsonGet(compiler, letters("jsx"));
    const bytes9 = json65 !== null ? jsonAsStr(json65) : null;
    options.jsx = jsxemitsGetAsciiCaseInsensitive(bytes9 ?? NOTHING) ?? JsxEmit.None;
    // `GetJSXImplicitImportBase`, for a file without pragmas.
    const json66 = jsonGet(compiler, letters("jsxImportSource"));
    const bytes10 = json66 !== null ? jsonAsStr(json66) : null;
    const importSource = bytes10 !== null && bytes10.length !== 0 ? bytes10 : null;
    const all = cowDeref_U8s(fromPortableSpecifier(importSource ?? letters("react")));
    options.jsxImportSource.become(Buf.of(all));
    const jsx = options.jsx;
    const runtime =
      jsx === JsxEmit.ReactJsxDev
        ? letters("/jsx-dev-runtime")
        : jsx === JsxEmit.ReactJsx
          ? letters("/jsx-runtime")
          : importSource !== null
            ? letters("/jsx-runtime")
            : NOTHING;
    if (runtime.length !== 0) options.jsxRuntime.become(concat(options.jsxImportSource.bytes(), runtime));
    const json67 = jsonGet(compiler, letters("skipLibCheck"));
    const x49 = json67 !== null ? jsonAsBool(json67) : null;
    options.skipLibCheck = x49 ?? false;
    const json68 = jsonGet(compiler, letters("stripInternal"));
    const x50 = json68 !== null ? jsonAsBool(json68) : null;
    options.stripsInternalDeclarations = x50 ?? false;
    const json69 = jsonGet(compiler, letters("skipDefaultLibCheck"));
    const x51 = json69 !== null ? jsonAsBool(json69) : null;
    options.skipDefaultLibCheck = x51 ?? false;
    const json70 = jsonGet(compiler, letters("noCheck"));
    const x52 = json70 !== null ? jsonAsBool(json70) : null;
    options.noCheck = x52 ?? false;
    const json71 = jsonGet(compiler, letters("suppressOutputPathCheck"));
    const x53 = json71 !== null ? jsonAsBool(json71) : null;
    options.suppressOutputPathCheck = x53 ?? false;
    const json72 = jsonGet(compiler, letters("outDir"));
    const specified2 = json72 !== null ? jsonAsStr(json72) : null;
    options.outDir.become(
      specified2 === null || (specified2 !== null && specified2.length === 0) ? pinned(new Buf()) : pinned(join(baseDir, specified2)),
    );
    const json73 = jsonGet(compiler, letters("rootDir"));
    const specified3 = json73 !== null ? jsonAsStr(json73) : null;
    options.rootDir.become(
      specified3 === null || (specified3 !== null && specified3.length === 0) ? pinned(new Buf()) : pinned(join(baseDir, specified3)),
    );
    const json74 = jsonGet(compiler, letters("declarationDir"));
    const specified4 = json74 !== null ? jsonAsStr(json74) : null;
    options.declarationDir.become(
      specified4 === null || (specified4 !== null && specified4.length === 0) ? pinned(new Buf()) : pinned(join(baseDir, specified4)),
    );
    const json75 = jsonGet(compiler, letters("emitDeclarationOnly"));
    const x54 = json75 !== null ? jsonAsBool(json75) : null;
    options.emitDeclarationOnly = x54 ?? false;
    const json76 = jsonGet(compiler, letters("sourceMap"));
    const x55 = json76 !== null ? jsonAsBool(json76) : null;
    let writesSourceMaps: boolean = x55 ?? false;
    if (writesSourceMaps) {
      const json = jsonGet(compiler, letters("inlineSourceMap"));
      const x = json !== null ? jsonAsBool(json) : null;
      writesSourceMaps = !(x ?? false);
    }
    options.writesSourceMaps = writesSourceMaps;
    const json77 = jsonGet(compiler, letters("declarationMap"));
    const x56 = json77 !== null ? jsonAsBool(json77) : null;
    options.writesDeclarationMaps = (x56 ?? false) && options.emitsDeclarations;
    const json78 = jsonGet(compiler, letters("sourceRoot"));
    const bytes11 = json78 !== null ? jsonAsStr(json78) : null;
    let specifiesSourceOrMapRoot = pinned(Buf.of(bytes11 ?? NOTHING)).length !== 0;
    if (!specifiesSourceOrMapRoot) {
      const json = jsonGet(compiler, letters("mapRoot"));
      const bytes = json !== null ? jsonAsStr(json) : null;
      specifiesSourceOrMapRoot = pinned(Buf.of(bytes ?? NOTHING)).length !== 0;
    }
    options.specifiesSourceOrMapRoot = specifiesSourceOrMapRoot;
    options.verify(compiler, NOTHING);
    return options.moved();
  }

  /**
   * Validates the options, which were built from `compiler`, in the configuration file at
   * `configPath`, if there is one.
   */
  verify(this: Pinned<Options>, compiler: Json, configPath: Bytes): void {
    this.hasConfigFile = configPath.length !== 0;
    this.configPath.become(Buf.of(configPath));
    this.problems.become(verifyCompilerOptions(compiler, this, configPath));
    const all = this.problems.all();
    const vec = pinned(new Vec<u32>());
    vec.reserve(all.length);
    for (const item of all) vec.push(item.code);
    this.errors.become(vec);
    sharedSortUnstable6<u32>(this.errors.all());
    this.errors.dedup((x, y) => x === y);
  }
}

/**
 * A key in `compilerOptions` that no configuration file can contain. Its value is the major version of the TypeScript
 * installed for the project. Below 6, unspecified options get TypeScript 5's defaults. Below 7, what 7 removed still
 * works: `baseUrl`, `node10` and `classic`, `amd` and the like, and turning interop off. For a tool that replaces one
 * that runs on the project's own compiler.
 */
export const INSTALLED_MAJOR: Bytes = bytesOf("(the major version of the TypeScript that is installed)");

/** The library that a name in `lib` refers to. `LIB_FALLBACKS` maps a library that has moved to its new file. */
export function libName(name: Bytes): Buf {
  const buffer = pinned(mappedBytes(name, lower));
  if (isText(buffer.bytes(), "es6")) return Buf.ofText("es2015");
  if (isText(buffer.bytes(), "es7")) return Buf.ofText("es2016");
  return Buf.of(buffer.bytes());
}

/** `LibMap.Get`: the `N` of the `lib.N.d.ts` that is the value of `key`. */
function libMapGet(key: Bytes): Bytes | null {
  const value = isText(key, "es6") ? letters("es2015") : isText(key, "es7") ? letters("es2016") : (libfallbacksGet(key) ?? key);
  return libsContains(key) ? value : null;
}

/**
 * `GetLibFileName`: the `N` of the `lib.N.d.ts` that a name in `/// <reference lib>` refers to. Returns `null` if it's
 * neither a key of `LibMap` nor one of its values, which are the file names.
 */
export function getLibFileName(name: Bytes): Pinned<Buf> | null {
  const name2 = pinned(toFileNameLowerCase(name));
  // `LibFilesSet`
  const rest = stripPrefix(name2.bytes(), "lib.");
  const file = rest !== null ? stripSuffix(rest, ".d.ts") : null;
  let bytes: Bytes | null;
  if (file !== null) {
    const mapGet = libMapGet(file);
    bytes = mapGet !== null && isSame(mapGet, file) ? file : null;
  } else {
    bytes = null;
  }
  const libMapGet2 = bytes ?? libMapGet(name2.bytes());
  return libMapGet2 !== null ? Buf.of(libMapGet2) : null;
}

/**
 * `IsExternalModuleNameRelative`: `spec` is a file path. It isn't searched for in `node_modules`,
 * and no `declare module` matches it.
 */
export function isRelative(spec: Bytes): boolean {
  "use inline";
  return pathIsRelative(spec) || isRootedDiskPath(spec);
}

/** `IsRootedDiskPath` */
export function isRootedDiskPath(path: Bytes): boolean {
  // A POSIX, UNC or untitled (`^/`) root
  if (
    (path.length >= 1 && (path[0] === ch("/") || path[0] === ch("\\"))) ||
    (path.length >= 2 && path[0] === ch("^") && path[1] === ch("/"))
  )
    return true;
  if (
    (path.length === 2 && path[1] === ch(":")) ||
    (path.length >= 3 && path[1] === ch(":") && (path[2] === ch("/") || path[2] === ch("\\")))
  ) {
    const volume = path[0];
    // A DOS volume: `c:`, `c:/` or `c:\`, but not `c:d`
    return isAsciiLetter(volume);
  }
  return false;
}

/** `PathIsRelative` */
export function pathIsRelative(path: Bytes): boolean {
  if (
    (path.length === 1 && path[0] === ch(".")) ||
    isText(path, "..") ||
    (path.length >= 2 && path[0] === ch(".") && (path[1] === ch("/") || path[1] === ch("\\"))) ||
    (path.length >= 3 && path[0] === ch(".") && path[1] === ch(".") && (path[2] === ch("/") || path[2] === ch("\\")))
  )
    return true;
  return false;
}

/**
 * `tspath.ToPath` of an absolute, normalized file name (`GetCanonicalFileName`). It identifies the
 * file however its name is spelled.
 */
export function toPath(fileName: Bytes, isCaseSensitive: boolean): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  if (isCaseSensitive) return { kind: CowKind.Borrowed, value: fileName };
  return { kind: CowKind.Owned, value: toFileNameLowerCase(fileName) };
}

/** `toPath`, written to `buffer` if it fits. */
export function toPathIn(fileName: Bytes, isCaseSensitive: boolean, buffer: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (isCaseSensitive) return { kind: CowKind.Borrowed, value: fileName };
  if (isAscii(fileName) && fileName.length <= buffer.length) {
    return { kind: CowKind.Borrowed, value: copyLowercaseIfNeeded(fileName, buffer) };
  }
  return { kind: CowKind.Owned, value: toFileNameLowerCase(fileName) };
}

/**
 * The `Path` of the file called `fileName`. `text` is its `tspath.Path`, which identifies it and
 * is the key in file tables. `pretty` is `FileName()`, the name as it's spelled.
 */
export function filePath(fileName: Bytes, isCaseSensitive: boolean): Path {
  if (isCaseSensitive) return Path.init(fileName);
  using buffer = pinned(pathBufferPoolGet());
  const text = toPathIn(fileName, false, buffer.buf);
  if (addressOfBytes(cowDeref_U8s(text)) === addressOfBytes(fileName)) return Path.init(fileName);
  return Path.initWithPretty(allocSliceCopy2(cowDeref_U8s(text)), fileName);
}

/** True if two file names have the same `tspath.Path`. */
export function isSamePath(a: Bytes, b: Bytes, isCaseSensitive: boolean): boolean {
  if (isSame(a, b)) return true;
  let holds = !isCaseSensitive;
  if (holds) {
    if (isAscii(a) && isAscii(b)) {
      holds = eqlCaseInsensitiveAsciiCheckLength(a, b);
    } else {
      const buffer = pinned(toFileNameLowerCase(a));
      const buffer2 = pinned(toFileNameLowerCase(b));
      holds = isSame(buffer.bytes(), buffer2.bytes());
    }
  }
  return holds;
}

/** A hash that's equal for two file names that `isSamePath` treats as one when case is ignored. */
export function caseInsensitiveHash(fileName: Bytes): u64 {
  "use inline";
  if (isAscii(fileName)) return hashAsciiLowercase(0n, fileName);
  return hash(toFileNameLowerCase(fileName).bytes());
}

/** `ToFileNameLowerCase` */
export function toFileNameLowerCase(fileName: Bytes): Buf {
  if (isAscii(fileName)) return mappedBytes(fileName, lower);
  const out = pinned(new Buf(fileName.length));
  for (let next: usize = 0; next < fileName.length;) {
    const found = charInBytes(fileName, next);
    next = next + found[1];
    const c = found[0];
    const isUnmapped = isCasedSinceUnicode16(c);
    const left = toLowercaseChar(c);
    const all: Lasting<u32[]> = isUnmapped ? [c] : [];
    const all2: Lasting<u32[]> = c === 304 ? [c] : [];
    for (const c2 of left) {
      if (isUnmapped) continue;
      if (c === 304) continue;
      const room = zeros(4);
      const length = storeWtf8(room, c2);
      out.addText(latin1(room.subarray(0, length)));
    }
    for (const c2 of all) {
      if (c === 304) continue;
      const room = zeros(4);
      const length = storeWtf8(room, c2);
      out.addText(latin1(room.subarray(0, length)));
    }
    for (const c of all2) {
      const room = zeros(4);
      const length = storeWtf8(room, c);
      out.addText(latin1(room.subarray(0, length)));
    }
  }
  return out.moved();
}

/** `ensurePathIsNonModuleName` */
export function ensurePathIsNonModuleName(path: Pinned<Buf>): Buf {
  "use inline";
  if (getRootLength(path.bytes()) !== 0 || pathIsRelative(path.bytes())) return path.moved();
  return concat(letters("./"), path.bytes());
}

/** eslint-import-resolver-node's options, for `Resolver.resolveAsRequire`. */
export class AsRequire implements Value {
  constructor(
    /** The extensions to try appending to a name. */
    public extensions: Lasting<Bytes[]>,
    /**
     * `moduleDirectory`: the directory names to look for in each ancestor directory.
     * `node_modules` unless configured.
     */
    readonly moduleDirectories: Lasting<Bytes[]>,
    /** Absolute directories to search for a package after those. */
    readonly paths: Lasting<Bytes[]>,
    /**
     * Like eslint-import-resolver-typescript: `compilerOptions.paths` are tried before any of
     * these, and a package's `exports` are honored.
     */
    readonly throughPaths: boolean,
    /**
     * Like oxc-resolver under oxlint: the condition `import` matches and `types` doesn't, `a.js` also finds `a.ts`,
     * `a/` is a directory, and a package's entry is its `module` or its `main`, or its `index` if those resolve to
     * nothing. If a package has `exports`, nothing else is tried, in that package or in one further up. `imports` and
     * the name of the file's own package are honored.
     */
    readonly asImport: boolean,
    /** `baseUrl`, absolute: where oxc-resolver looks after `paths`, before any package. */
    readonly baseUrl: Bytes | null,
  ) {}
}

/** `ForEachAncestorDirectory`: `dir`, then each of its ancestor directories up to the root. */
export function ancestors(dir: Bytes): Successors<Bytes> {
  const root = rootLength(dir);
  return new Successors<Bytes>(dir, given => (root < given.length ? parentDirectory(given) : null));
}

/** The directory that `path` is in. `/` is its own. */
export function parentDirectory(path: Bytes): Bytes {
  "use inline";
  for (;;) {
    const separator = immutableLastIndexOfChar(path, ch("/"));
    if (separator === null) return NOTHING;
    if (separator !== null && separator === 0) return letters("/");
    if (separator !== null && separator === path.length - 1) {
      path = cut(path, 0, separator);
    } else {
      if (separator === null) unreachable();
      return cut(path, 0, separator);
    }
  }
}

/** The last name in `path`. Empty for `/`. */
export function basename(path: Bytes): Bytes {
  "use inline";
  const path2 = trimRight(path, letters("/"));
  const lastIndex = immutableLastIndexOfChar(path2, ch("/"));
  return cut(path2, lastIndex !== null ? lastIndex + 1 : 0);
}

/** `NormalizeSlashes` */
export function normalizeSlashes(path: Bytes): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  return replaceChar(path, ch("\\"), ch("/"));
}

function resolveEndsWith(path: Bytes, suffix: Bytes): boolean {
  "use inline";
  if (path.length < suffix.length) return false;
  const start = path.length - suffix.length;
  const end = suffix.length;
  for (let at = end - 1; at >= 0; at--) if (path[start + at] !== suffix[at]) return false;
  return true;
}

/** The path of `name` in `dir`: `CombinePaths` for a `name` without a root. */
export function inside(dir: Bytes, name: Bytes): Buf {
  "use inline";
  const separator = dir.length > 0 && dir[dir.length - 1] === ch("/") ? NOTHING : letters("/");
  return concat(dir, separator, name);
}

/** `GetEncodedRootLength` */
function getEncodedRootLength(path: Bytes): int {
  if (path.length === 0) return 0;
  if (path.length >= 2 && (path[0] === ch("/") || path[0] === ch("\\"))) {
    const pathCh = path[0];
    const ch2 = path[1];
    const rest = cut(path, 2);
    if (pathCh === ch2) {
      // UNC: `//server` or `//server/`
      const server = indexOfCharUsize(rest, pathCh);
      // POSIX
      // DOS: `c:`, `c:/` or `c:\`, but not `c:d`
      // Untitled
      return server !== null ? server + 3 : path.length;
    }
  }
  if (path.length >= 1 && (path[0] === ch("/") || path[0] === ch("\\"))) return 1;
  if (path.length === 2 && path[1] === ch(":")) {
    const volume = path[0];
    if (isAsciiLetter(volume)) return 2;
  }
  if (path.length >= 3 && path[1] === ch(":") && (path[2] === ch("/") || path[2] === ch("\\"))) {
    const volume = path[0];
    if (isAsciiLetter(volume)) return 3;
  }
  if (path.length >= 2 && path[0] === ch("^") && path[1] === ch("/")) return 2;
  // URL
  if (!containsChar(path, ch(":"))) return 0;
  const schemeEnd = indexOf(path, letters("://"));
  if (schemeEnd === null) return 0;
  const authorityStart = schemeEnd + 3;
  const authorityLength = indexOfCharUsize(cut(path, authorityStart), ch("/"));
  if (authorityLength === null) return ~path.length;
  const authorityEnd = authorityStart + authorityLength;
  // A local `file` URL includes the DOS volume: `file:///c:/`, `file://localhost/c%3a/`.
  if (isText(cut(path, 0, schemeEnd), "file")) {
    const x = cut(path, authorityStart, authorityEnd);
    if (x.length === 0 || isText(x, "localhost")) {
      const at = authorityEnd + 1;
      if (at < path.length && isAsciiLetter(path[at])) {
        // `getFileUrlVolumeSeparatorEnd`
        const x = cut(path, authorityEnd + 2);
        const volumeSeparatorEnd: usize | null =
          x.length >= 1 && x[0] === ch(":")
            ? authorityEnd + 3
            : x.length >= 3 && x[0] === ch("%") && x[1] === ch("3") && (x[2] === ch("a") || x[2] === ch("A"))
              ? authorityEnd + 5
              : null;
        if (volumeSeparatorEnd !== null && volumeSeparatorEnd >= path.length) return ~volumeSeparatorEnd;
        if (volumeSeparatorEnd !== null && volumeSeparatorEnd < path.length && path[volumeSeparatorEnd] === ch("/"))
          return ~(volumeSeparatorEnd + 1);
      }
    }
  }
  return ~(authorityEnd + 1);
}

/** `GetRootLength` */
export function getRootLength(path: Bytes): usize {
  "use inline";
  const encoded = getEncodedRootLength(path);
  return usizeOfInt(encoded < 0 ? ~encoded : encoded);
}

/**
 * `GetRootLength` of a path in the checker's format, which puts a `/` before a root that doesn't
 * begin with one: `/c:/a` is `c:/a`, `/^/a` is `^/a` and `/http://host/a` is `http://host/a`. The
 * separator at the end of the root isn't counted, unless it's the whole root.
 * A real directory in `/` can have such a name. Paths inside it get a zero byte as the root, which
 * no file name contains: `/\0/c:/a` is `/c:/a`.
 */
export function rootLength(path: Bytes): usize {
  if (isText(path, "/\u0000") || (path.length >= 3 && path[0] === ch("/") && path[1] === 0 && path[2] === ch("/"))) return 2;
  if (path.length === 3 && path[0] === ch("/") && path[2] === ch(":")) {
    const volume = path[1];
    if (isAsciiLetter(volume)) return 3;
  }
  if (path.length >= 4 && path[0] === ch("/") && path[2] === ch(":") && path[3] === ch("/")) {
    const volume = path[1];
    if (isAsciiLetter(volume)) return 3;
  }
  if (isText(path, "/^") || (path.length >= 3 && path[0] === ch("/") && path[1] === ch("^") && path[2] === ch("/"))) return 2;
  if (path.length >= 2 && path[0] === ch("/") && path[1] === ch("/")) return uncRootLength(path);
  if (path.length >= 1 && path[0] === ch("/")) {
    const rest = cut(path, 1);
    let sum: boolean = false;
    for (const item of rest) sum = either(sum, item === ch(":"));
    if (!sum) return 1;
  }
  if (path.length >= 1 && path[0] === ch("/")) {
    const rest = cut(path, 1);
    const url = getEncodedRootLength(rest);
    if (url < 0) return 1 + urlRootWithoutSeparator(cut(rest, 0, usizeOfInt(~url))).length;
    // Without an early exit the loop is vectorized.
    return 1;
  }
  return 0;
}

/** A URL's root without its trailing separator. The last `/` of `://` isn't one. */
function urlRootWithoutSeparator(root: Bytes): Bytes {
  "use inline";
  if (endsWithText(root, "://")) return root;
  return stripSuffix(root, "/") ?? root;
}

/** Converts `path` from the checker's format to TypeScript's. A bare root comes out without its trailing separator. */
export function typescriptPath(path: Bytes): Bytes {
  "use inline";
  const pathRootLength = rootLength(path);
  if (pathRootLength === 0 || pathRootLength === 1) return path;
  if (startsWithText(path, "//")) return path;
  if (path[1] === 0) return cut(path, 2);
  return cut(path, 1);
}

/**
 * `typescriptPath`, finished for display: how `path` appears in a message, a printed type or a line of output. A bare
 * root gets its separator, and Windows' `/\\server/share/a` becomes `//server/share/a`.
 */
export function displayedPath(path: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (path.length > 1 && path.length === rootLength(path)) {
    return { kind: CowKind.Owned, value: pinned(concat(typescriptPath(path), letters("/"))) };
  }
  return { kind: CowKind.Borrowed, value: typescriptPath(path) };
}

/** `GetPathComponents(path, "")`, after `normalizeSlashes`: the root, then the names. */
export function getPathComponents(path: Bytes): Vec<Bytes> {
  const at = getRootLength(path);
  const root = cut(path, 0, at);
  const rest = cut(path, at);
  const components = pinned(new Vec<Bytes>(128));
  components.push(root);
  const iterator = stringImmutableSplit(rest, letters("/"));
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) components.push(next);
  if (components.length > 1 && components.length > 0 && components.room[components.length - 1].length === 0)
    components.length > 0 ? components.pop() : null;
  return components.moved();
}

/**
 * The path that the file system resolves `path` to. It follows `.`, `..` and empty names, which never appear in a
 * directory listing. Returns `null` if `path` is already absolute and normalized.
 */
export function normalizedForLookup(path: Bytes): Pinned<Buf> | null {
  if (isPlainlyNormalized(path)) return null;
  const names = cut(path, getRootLength(path));
  const split = stringImmutableSplit(names, letters("/"));
  // In the checker's format a URL's root has a `/` before it.
  let isNormalized: boolean = path.length > 0 && path[0] === ch("/");
  if (isNormalized) {
    let holds = names.length === 0;
    if (!holds) {
      let found: boolean = false;
      for (let it = split.iteratorNext(); it !== null; it = split.iteratorNext()) {
        if (it.length === 0 || (it.length === 1 && it[0] === ch(".")) || isText(it, "..")) {
          found = true;
          break;
        }
      }
      holds = !found;
    }
    isNormalized = holds || getEncodedRootLength(cut(path, 1)) < 0;
  }
  return !isNormalized ? join(letters("/"), path) : null;
}

/**
 * True for a path whose only root is the `/` that it begins with, if none of its names is empty, begins with a dot or
 * contains a backslash.
 */
export function isPlainlyNormalized(path: Bytes): boolean {
  if (!(path.length >= 1 && path[0] === ch("/"))) return false;
  const names = cut(path, 1);
  // Without an early exit the loop is vectorized.
  const count = Math.min(path.length, names.length);
  let sum: boolean = false;
  for (let i = 0; i < count; i++) {
    const next = names[i];
    sum = either(either(sum, both(path[i] === ch("/"), either(next === ch("/"), next === ch(".")))), next === ch("\\"));
  }
  return !sum && names.length > 0 && names[names.length - 1] !== ch("/");
}

/** `NormalizePath` of an absolute path, which keeps a separator at the end. */
export function normalizePath(path: Pinned<Buf>): Buf {
  const normalized = normalizedForLookup(withoutTrailingSlash(path.bytes()));
  if (normalized === null) return path.moved();
  if (endsWithText(path.bytes(), "/") && !endsWithText(normalized.bytes(), "/")) normalized.push(ch("/"));
  return normalized.moved();
}

/** The length of the `//server` that `path` begins with, or 0 if it has no such root. */
function uncRootLength(path: Bytes): usize {
  if (path.length >= 2 && (path[0] === ch("/") || path[0] === ch("\\")) && (path[1] === ch("/") || path[1] === ch("\\"))) {
    const after = cut(path, 2);
    return 2 + (indexOfAny(after, letters("/\\")) ?? after.length);
  }
  return 0;
}

/** The names of the relative path `rest`, if each of them stays as it's written. */
function findPlainNames(rest: Bytes): Bytes | null {
  const names = stripPrefix(rest, "./") ?? rest;
  if (!(names.length >= 1 && names.length >= 1)) return null;
  const first = names[0];
  const last = names[names.length - 1];
  // Without an early exit the loop is vectorized.
  const count = Math.min(names.length, names.length - 1);
  let sum: boolean = false;
  for (let i = 0; i < count; i++) {
    const byte = names[i];
    const next = names[1 + i];
    const isOddName = both(byte === ch("/"), either(next === ch("/"), next === ch(".")));
    sum = either(either(sum, isOddName), either(either(byte === ch("\\"), byte === ch(":")), byte === ch("^")));
  }
  const isOddEnd = last === ch("/") || either(either(last === ch("\\"), last === ch(":")), last === ch("^"));
  return !sum && !isOddEnd && first !== ch(".") && first !== ch("/") ? names : null;
}

/**
 * `GetNormalizedAbsolutePath`. `dir` is already normalized and absolute, so it's copied as is.
 * That leaves one pass over `rest` and one allocation.
 */
export function join(dir: Bytes, rest: Bytes): Buf {
  const names = findPlainNames(rest);
  if (names !== null) {
    const dir2 = isText(dir, "/") ? NOTHING : dir;
    return concat(dir2, letters("/"), names);
  }
  let hasDrive: boolean;
  done: {
    if (rest.length === 2 && rest[1] === ch(":")) {
      const drive = rest[0];
      if (isAsciiLetter(drive)) {
        hasDrive = true;
        break done;
      }
    }
    done2: {
      if (rest.length >= 3 && rest[1] === ch(":") && (rest[2] === ch("/") || rest[2] === ch("\\"))) {
        const drive = rest[0];
        if (isAsciiLetter(drive)) {
          hasDrive = true;
          break done2;
        }
      }
      hasDrive = false;
    }
  }
  // `GetEncodedRootLength`: `C:\a` and `^/a` are absolute paths too, on every system. They are
  // represented as `/C:/a` and `/^/a` here.
  const isRooted = isRootedDiskPath(rest);
  if (!isRooted && containsChar(rest, ch(":"))) {
    const url = normalizedUrl(rest);
    if (url !== null) return url.moved();
  }
  const dir2 = isRooted || isText(dir, "/") ? NOTHING : dir;
  const out = pinned(new Buf(dir2.length + rest.length + 1));
  out.add(dir2);
  // `\\server\share\a` is represented as `/\\server/share/a`. `..` can't leave the share.
  const root: usize = 0;
  let rest2 = rest;
  // On other systems `//server/a` stays as typescript-go has it: `//server/` is a root there on every system.
  const server = uncRootLength(rest2);
  if (server > 0) {
    out.addShort(0x2f2fn, 2);
    out.add(cut(rest2, 2, server));
    rest2 = cut(rest2, server);
  }
  appendNames(out, root, rest2);
  if (out.length === 0) out.push(ch("/"));
  return out.moved();
}

/**
 * Appends the names in `names` to the normalized path `out`, which is empty for `/`. `..` can't go
 * above `out`'s root or its first `share` bytes.
 */
function appendNames(out: Pinned<Buf>, share: usize, names: Bytes): void {
  let run: [usize, usize] = [0, 0];
  let start: usize = 0;
  for (;;) {
    const rest = cut(names, start);
    const end =
      start +
      (positionFrom(0, rest.length, i => {
        const byte = rest[i];
        return byte === 47 || byte === 92;
      }) ?? rest.length);
    const x = cut(names, start, end);
    if (x.length === 0 || (x.length === 1 && x[0] === ch("."))) {
      const old = run;
      run = [0, 0];
      appendRun(out, cut(names, old[0], old[1]));
    } else if (isText(x, "..")) {
      const old = run;
      run = [0, 0];
      appendRun(out, cut(names, old[0], old[1]));
      const parent = immutableLastIndexOfChar(out.bytes(), ch("/")) ?? 0;
      // Only a root's last separator is at the start or right after another separator.
      const root = parent === 0 || out.room[parent - 1] === ch("/") ? rootLength(out.bytes()) : 0;
      out.truncate(Math.max(Math.max(parent, share), root > 1 ? root : 0));
    } else if (run[0] < run[1] && names[start - 1] === ch("/")) {
      run = [run[0], end];
    } else {
      appendRun(out, cut(names, run[0], run[1]));
      run = [start, end];
    }
    if (end === names.length) break;
    start = end + 1;
  }
  appendRun(out, cut(names, run[0], run[1]));
}

function appendRun(out: Pinned<Buf>, run: Bytes): void {
  "use inline";
  if (run.length !== 0) {
    out.push(ch("/"));
    out.add(run);
  }
}

/**
 * `join` for a `rest` that begins with a URL's root, which replaces the directory like any other
 * root. Returns `null` if it has no such root.
 */
function normalizedUrl(rest: Bytes): Pinned<Buf> | null {
  "use cold";
  const rest2 = normalizeSlashes(rest);
  const encoded = getEncodedRootLength(cowDeref_U8s(rest2));
  if (encoded >= 0) return null;
  const all = cowDeref_U8s(rest2);
  const at = usizeOfInt(~encoded);
  const root = cut(all, 0, at);
  const names = cut(all, at);
  const out = pinned(concat(letters("/"), urlRootWithoutSeparator(root)));
  appendNames(out, 0, names);
  return out;
}

/** `HasTrailingDirectorySeparator` */
export function hasTrailingDirectorySeparator(path: Bytes): boolean {
  "use inline";
  if (path.length > 0 && (path[path.length - 1] === 47 || path[path.length - 1] === 92)) return true;
  return false;
}

/** `CombinePaths` */
export function combinePaths(firstPath: Bytes, trailingPath: Bytes): Buf {
  const trailingPath2 = normalizeSlashes(trailingPath);
  if (firstPath.length === 0 || getRootLength(cowDeref_U8s(trailingPath2)) !== 0) {
    const result: Pinned<Buf> = trailingPath2.kind === CowKind.Borrowed ? Buf.of(trailingPath2.value) : trailingPath2.value;
    return result.moved();
  }
  const slashes = normalizeSlashes(firstPath);
  const result: Pinned<Buf> = slashes.kind === CowKind.Borrowed ? Buf.of(slashes.value) : slashes.value;
  if (cowDeref_U8s(trailingPath2).length !== 0) {
    if (!endsWithText(result.bytes(), "/")) result.push(ch("/"));
    result.add(cowDeref_U8s(trailingPath2));
  }
  return result.moved();
}

/**
 * `ResolvePath`, which is `NormalizePath(CombinePaths(dir, rest))`: `join`, but a separator at the
 * end of `rest` is kept.
 */
function resolvePath(dir: Bytes, rest: Bytes): Buf {
  const path = pinned(join(dir, rest));
  if (hasTrailingDirectorySeparator(rest) && !endsWithText(path.bytes(), "/")) path.push(ch("/"));
  return path.moved();
}

/** `normalizePathForCJSResolution`: a name that ends in dots can only be a directory. */
function normalizePathForCjsResolution(containingDirectory: Bytes, moduleName: Bytes): Buf {
  const candidate = pinned(resolvePath(containingDirectory, moduleName));
  const lastIndex = lastIndexOfAny(moduleName, letters("/\\"));
  const lastPart = lastIndex !== null ? lastIndex + 1 : 0;
  const x = cut(moduleName, lastPart);
  if (((x.length === 1 && x[0] === ch(".")) || isText(x, "..")) && !endsWithText(candidate.bytes(), "/")) candidate.push(ch("/"));
  return candidate.moved();
}

class Package implements Value {
  readonly peerDependenciesAt: Inline<Lasting<(Bytes | null)[]>, 1>;

  get peerDependencies(): Bytes | null {
    return this.peerDependenciesAt[0];
  }

  set peerDependencies(x: Bytes | null) {
    this.peerDependenciesAt[0] = x;
  }

  constructor(
    /** Shared, because a program keeps its packages' JSON after the resolver is gone. */
    readonly json: Json,
    /** `Name` and `Version`, if both are strings. Without them `getPackageId` returns no id. */
    readonly nameAndVersion: [Bytes, Bytes] | null,
    /** `readPackageJsonPeerDependencies` */
    peerDependencies: Bytes | null,
  ) {
    this.peerDependenciesAt = [peerDependencies];
  }
}

/**
 * `InferredTypesContainingFile`: the name of the file that the entries of `compilerOptions.types`
 * are resolved from, in the directory of the project.
 */
export const INFERRED_TYPES_CONTAINING_FILE: Bytes = bytesOf("__inferred type names__.ts");

/** `DiagAndArgs` */
export class DiagAndArgs implements Value {
  constructor(
    public code: u32,
    readonly args: Inline<Pinned<Vec<Pinned<Buf>>>>,
  ) {}

  moved(): DiagAndArgs {
    return new DiagAndArgs(this.code, this.args.moved());
  }

  become(this: Pinned<DiagAndArgs>, other: DiagAndArgs): void {
    this.code = other.code;
    this.args.become(other.args);
  }
}

/** `args ...any` of `tracer.write`. */
const enum ArgKind {
  Bytes,
  /** A path in the checker's format, which is logged as `displayedPath`. */
  Path,
}
type Arg = { readonly kind: ArgKind.Bytes; readonly value: Bytes } | { readonly kind: ArgKind.Path; readonly value: Bytes };

function tracerWrite(self: Pinned<Records<DiagAndArgs>>, code: u32, args: Lasting<Arg[]>): void {
  const args2 = pinned(new Vec<Pinned<Buf>>());
  args2.reserve(args.length);
  for (const arg of args) {
    let buf: Pinned<Buf>;
    if (arg.kind === ArgKind.Bytes) {
      const bytes = arg.value;
      buf = Buf.of(bytes);
    } else {
      const path = arg.value;
      const cow = displayedPath(path);
      const cowBuf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
      buf = cowBuf;
    }
    args2.push(buf);
  }
  self.push(new DiagAndArgs(code, args2.moved()));
}

/** `getTraces` */
export function tracerIntoTraces(self: Pinned<Records<DiagAndArgs>>): Records<DiagAndArgs> {
  return self.moved();
}

/**
 * A lookup's results besides the path: the fields of `resolutionState` and of `resolved` that are
 * written during the search.
 */
class Outcome implements Value {
  constructor(
    /**
     * `resolved.resolvedUsingTsExtension`. Starts as false and is set where a file is found. The
     * search returns the first file it finds, so the cell is set at most once.
     */
    public usingTsExtension: boolean,
    /**
     * `resolved.extension` is `.d.css.ts`, `.d.json.ts` or similar, for which
     * `GetResolutionDiagnostic` requires `allowArbitraryExtensions`.
     * Set like `usingTsExtension`.
     */
    public arbitraryExtension: boolean,
    /**
     * `resolvedPackageDirectory`: the `package.json` of a package with the requested name has been
     * found.
     */
    public foundPackage: boolean,
    /** `IsExternalLibraryImport` */
    public isExternal: boolean,
    /**
     * With [`Look.asRequire`]: a package's `main` resolves to nothing. `resolve` throws in that
     * case, so the search ends.
     */
    public isBlocked: boolean,
    /** With [`Look.asRequire`]: the extensions to try appending to a name. */
    readonly requireExtensions: Lasting<Bytes[]>,
    /**
     * `resolved.packageId`, stored as `getPackageId`'s inputs: the `packageInfo`'s
     * `PackageDirectory` and `resolved.path`, both before symlinks are resolved. `null`: it's
     * empty, as in every `resolved` whose file `tryFile` found.
     */
    public packageId: [Pinned<Buf>, Pinned<Buf>] | null,
    /** `resolved.originalPath != ""` */
    public hasOriginalPath: boolean,
    /**
     * Targets of `imports` refer to each other deeper than the stack allows. typescript-go crashes
     * on that. Here the search ends without a result.
     */
    public isOutOfStack: boolean,
  ) {}

  static default(): Outcome {
    "use inline";
    return new Outcome(
      /* usingTsExtension */ false,
      /* arbitraryExtension */ false,
      /* foundPackage */ false,
      /* isExternal */ false,
      /* isBlocked */ false,
      /* requireExtensions */ [],
      /* packageId */ null,
      /* hasOriginalPath */ false,
      /* isOutOfStack */ false,
    );
  }
}

/** `resolutionState`: the parameters of a lookup. */
class Look implements Value {
  constructor(
    public tracer: Pinned<Records<DiagAndArgs>> | null,
    /**
     * `esmMode`: Node's rules for `import`. No extension is added, and a directory doesn't
     * resolve.
     */
    readonly esm: boolean,
    /** The condition `import` matches. Otherwise `require` matches. */
    readonly import_: boolean,
    /** `extensionsTypeScript`: `.ts`, `.tsx`, `.mts` and `.cts` files that aren't declaration files. */
    readonly typescript: boolean,
    /** `extensionsDeclaration`: `.d.ts`, `.d.mts`, `.d.cts` and `.d.*.ts` files. */
    readonly declarations: boolean,
    /** `extensionsJavaScript` */
    readonly js: boolean,
    /** `extensionsJson` */
    readonly json: boolean,
    /** `isConfigLookup` */
    readonly isConfigLookup: boolean,
    /**
     * `candidateEndingIsFromConfig`: the candidate's extension comes from `paths`, `typesVersions`
     * or a `package.json` field, not from the specifier.
     */
    readonly endingFromConfig: boolean,
    readonly outcome: Pinned<Outcome>,
    /**
     * Not `NodeResolutionFeaturesExports`: the `exports` of a package in `node_modules` are
     * ignored.
     */
    readonly ignoresExports: boolean,
    /**
     * `NodeResolutionFeatures.AllFeatures` under `node10`, which otherwise has none of them: the reference itself
     * specifies how to resolve it (`resolution-mode`). `GetConditions` then includes `node`.
     */
    readonly allFeatures: boolean,
    /** `resolvePackageDirectoryOnly` */
    readonly resolvePackageDirectoryOnly: boolean,
    /**
     * Follows the rules of the `resolve` 2.0 package under eslint-import-resolver-node instead of
     * TypeScript's: see `Resolver.resolveAsRequire`.
     */
    readonly asRequire: boolean,
    /** `AsRequire.asImport` */
    readonly asImport: boolean,
  ) {}

  /** `tracer.write` */
  trace(this: Pinned<Look>, code: u32, args: Lasting<Arg[]>): void {
    "use inline";
    const tracer = this.tracer;
    if (tracer !== null) tracerWrite(tracer, code, args);
  }

  /** `extensions.String` */
  extensions(this: Pinned<Look>): Buf {
    const kinds: [[boolean, Bytes], [boolean, Bytes], [boolean, Bytes], [boolean, Bytes]] = [
      [this.typescript, letters("TypeScript")],
      [this.js, letters("JavaScript")],
      [this.declarations, letters("Declaration")],
      [this.json, letters("JSON")],
    ];
    const names = pinned(new Vec<Bytes>());
    for (const item of [kinds[0], kinds[1], kinds[2], kinds[3]] as const) {
      if (!item[0]) continue;
      names.push(item[1]);
    }
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const name of names.all()) {
      if (!isFirst) buf.addShort(0x202cn, 2);
      isFirst = false;
      buf.add(name);
    }
    return buf.moved();
  }

  /** `resolutionState.mangleScopedPackageName` */
  mangleScopedPackageName(this: Pinned<Look>, name: Bytes): Buf {
    const mangled = pinned(mangleScoped(name));
    if (!isSame(mangled.bytes(), name)) this.trace(6182, [{ kind: ArgKind.Bytes, value: mangled.bytes() }]);
    return mangled.moved();
  }

  /** `priorityExtensions` */
  forTypes(this: Pinned<Look>): Pinned<Look> {
    return new Look(
      this.tracer,
      this.esm,
      this.import_,
      this.typescript,
      this.declarations,
      /* js */ false,
      /* json */ false,
      this.isConfigLookup,
      this.endingFromConfig,
      this.outcome,
      this.ignoresExports,
      this.allFeatures,
      this.resolvePackageDirectoryOnly,
      this.asRequire,
      this.asImport,
    );
  }

  /** `secondaryExtensions` */
  forTheRest(this: Pinned<Look>): Pinned<Look> {
    return new Look(
      this.tracer,
      this.esm,
      this.import_,
      /* typescript */ false,
      /* declarations */ false,
      this.js,
      this.json,
      this.isConfigLookup,
      this.endingFromConfig,
      this.outcome,
      this.ignoresExports,
      this.allFeatures,
      this.resolvePackageDirectoryOnly,
      this.asRequire,
      this.asImport,
    );
  }

  /** Only `extensionsDeclaration`. */
  forDeclarations(this: Pinned<Look>): Pinned<Look> {
    "use inline";
    return new Look(
      this.tracer,
      this.esm,
      this.import_,
      /* typescript */ false,
      /* declarations */ true,
      /* js */ false,
      /* json */ false,
      this.isConfigLookup,
      this.endingFromConfig,
      this.outcome,
      this.ignoresExports,
      this.allFeatures,
      this.resolvePackageDirectoryOnly,
      this.asRequire,
      this.asImport,
    );
  }
}

/**
 * The result of searching one location.
 * What a walk over the targets of an export does with those below "aot".
 */
const enum AotTargets {
  Included,
  /** Only they are found, and "types" is skipped. */
  Only,
  Skipped,
}

const enum FoundKind {
  File,
  /** `unresolved()`: explicitly resolved to nothing, which ends the search. */
  Blocked,
  /** `continueSearching()` */
  No,
}
type Found =
  { readonly kind: FoundKind.File; readonly value: Pinned<Buf> } | { readonly kind: FoundKind.Blocked } | { readonly kind: FoundKind.No };

function foundOf(file: Pinned<Buf> | null): Found {
  "use inline";
  return file !== null ? { kind: FoundKind.File, value: file } : { kind: FoundKind.No };
}

function foundFile(self: Found): Pinned<Buf> | null {
  "use inline";
  if (self.kind === FoundKind.File) return self.value;
  return null;
}

/** `considerPackageJson` */
const enum ConsiderPackageJson {
  No,
  Yes,
}

/** `isPattern`: the key of a target in `exports` or `imports` has a `*`. */
const enum IsPattern {
  No,
  Yes,
}

/** `isImports`: a target is from the `imports` of a `package.json`, not from its `exports`. */
const enum IsImports {
  No,
  Yes,
}

/** The field of package.json. */
function isImportsField(self: IsImports): Bytes {
  "use inline";
  if (self === IsImports.Yes) return letters("imports");
  return letters("exports");
}

/** `module.PackageId`, with a `Name`. The texts live as long as the resolver. */
export class PackageId implements Value {
  constructor(
    readonly name: Bytes,
    readonly subModuleName: Bytes,
    readonly version: Bytes,
    readonly peerDependencies: Bytes,
  ) {}

  /** `PackageId.String` */
  toBytes(): Buf {
    const { version, peerDependencies: peers, subModuleName } = this;
    if (subModuleName.length === 0) return concat(this.name, letters("@"), version, peers);
    return concat(this.name, letters("/"), subModuleName, letters("@"), version, peers);
  }
}

/** `module.ResolvedModule`. The paths live as long as the resolver. */
export class ResolvedModule implements Value {
  constructor(
    /**
     * `ResolvedFileName`. For a declaration file of a referenced project, the source it is emitted from.
     * It isn't normalized if it was found in a type root.
     */
    public resolvedFileName: Bytes,
    /** `parseTask.normalizedFilePath` of the task for it: its name in the program. */
    readonly fileName: Bytes,
    readonly usingTsExtension: boolean,
    /** `Extension` is one that requires `allowArbitraryExtensions` (`GetResolutionDiagnostic`). */
    readonly hasArbitraryExtension: boolean,
    /** It was found in a `node_modules`, judged by the path before symlinks are resolved. */
    readonly isExternalLibraryImport: boolean,
    /**
     * The file with the types of a package whose `exports` only resolve to JavaScript, found by
     * ignoring the `exports`.
     */
    readonly alternateResult: Bytes | null,
    /** `fileName` replaces a declaration file, and `Extension` is that of the declaration file. */
    readonly isProjectReferenceRedirect: boolean,
    readonly packageId: PackageId | null,
  ) {}
}

/** A memo table of a resolver. Two threads may compute the same entry; they compute the same value. */
export class Memo<V> {
  private constructor(
    private readonly sharded: ShardedMapOfBytes<V> | null,
    /** For a resolver that only does a lookup or two, where 256 empty shards would cost more than the lookups. */
    private readonly small: SmallMemo<Bytes, V, typeof OfBytes4> | null,
  ) {}

  static new<V>(isSmall: boolean): Memo<V> {
    if (!isSmall) return new Memo<V>(new ShardedMapOfBytes<V>(), null);
    return new Memo<V>(null, new SmallMemo<Bytes, V, typeof OfBytes4>(GuardedBy.default(hashMapHashMapU8sU32FxBuildHasherDefault_Default)));
  }

  lookUp(key: Bytes): V | undefined {
    if (this.sharded !== null) return this.sharded.lookUp(key);
    const small = this.small!;
    using indexByKey = small.indexByKey.lock();
    const at = indexByKey.unsynchronizedValue.get(key);
    return at !== null ? small.values.get(at) : undefined;
  }

  /** `lookUp` where no value is null. */
  get(key: Bytes): V | null {
    return this.lookUp(key) ?? null;
  }

  /** Does not overwrite an existing value. Returns the stored value. */
  insert(key: Bytes, value: V): V {
    if (this.sharded !== null) return this.sharded.insert(key, value);
    const small = this.small!;
    using indexByKey = small.indexByKey.lock();
    const at = indexByKey.unsynchronizedValue.get(key);
    if (at !== null) return small.values.get(at);
    indexByKey.unsynchronizedValue.insert(kept(key), small.values.push(value));
    return value;
  }
}

export class SmallMemo<K, V, OfK extends { hashOne(self: K): u64; eq(self: K, other: K): boolean }> {
  readonly values: Inline<Pinned<AppendVec<V, 4>>> = AppendVec.new<V, 4>(4);

  constructor(readonly indexByKey: Pinned<GuardedBy<Pinned<HashMap<K, u32, OfK>>, never>>) {}
}

/** A resolver's memo tables. */
export class Caches implements Value {
  unused: u8 = 0;

  constructor(
    readonly packages: Memo<Pinned<Package> | null>,
    readonly dirs: Memo<boolean>,
    readonly files: Memo<boolean>,
    /**
     * The results of `resolveModuleName`. The key is `Resolver.redirect`, the directory, `//`, the mode as a digit, and
     * the specifier. No directory contains `//`.
     */
    readonly resolved: Memo<Pinned<ResolvedModule> | null>,
    /**
     * `knownSymlinks.Directories`: the symlink target of a package directory in `node_modules`.
     * `null`: it isn't a symlink.
     */
    readonly linkedPackages: Memo<Bytes | null>,
    /** `Some` in a compile build: the text of each `package.json`, which both questions read. See `code.rs`. */
    readonly manifestTexts: Memo<Bytes | null> | null,
  ) {}

  static new(areSmall: boolean): Caches {
    "use inline";
    return new Caches(
      /* packages */ Memo.new<Pinned<Package> | null>(areSmall),
      /* dirs */ Memo.new<boolean>(areSmall),
      /* files */ Memo.new<boolean>(areSmall),
      Memo.new<Pinned<ResolvedModule> | null>(areSmall),
      /* linkedPackages */ Memo.new<Bytes | null>(areSmall),
      /* manifestTexts */ null,
    );
  }
}

export class Resolver implements Value {
  constructor(
    /**
     * Owns every path in the caches. It isn't the check's session, because the caches are useless
     * once the program is loaded, and the caller frees them then.
     */
    public session: Pinned<Session>,
    public host: DynHost,
    public options: Pinned<Options>,
    /**
     * Shared with its `redirected` resolvers if they see the same files on disk. The empty maps
     * are five times 256 shards, and a project in a monorepo references hundreds of projects.
     */
    public caches: Pinned<Caches>,
    /**
     * `resolutionState.diagnostics` of all lookups, each as (true if it's about `imports`, the
     * entry, the `package.json`).
     */
    readonly ambiguousRoots: Inline<Pinned<GuardedBy<Pinned<Vec<[boolean, Bytes, Bytes]>>, Vec<[boolean, Bytes, Bytes]>>>>,
    /**
     * `OriginalPath` and `ResolvedFileName` of each file found through a symlink. Only recorded
     * when declaration files are emitted.
     */
    readonly links: Inline<Pinned<GuardedBy<Pinned<Vec<[Bytes, Bytes]>>, Vec<[Bytes, Bytes]>>>>,
    /**
     * `GetCompilerOptionsWithRedirect`: one resolver per entry of `options.referencedOptions`,
     * created the first time something is resolved from a file of that project.
     */
    readonly redirected: Inline<Pinned<Vec<Pinned<Resolver> | null>>>,
    /**
     * `redirectedReference != nil`: its 1-based index in another resolver's `redirected`, or 0 if
     * it isn't one of those.
     */
    public redirect: u32,
    /** `Some` in a compile build: what the code question needs. See `code.rs`. */
    public code: Pinned<CodeState> | null,
  ) {}

  become(this: Pinned<Resolver>, other: Resolver): void {
    this.session = other.session;
    this.host = other.host;
    this.options = other.options;
    this.caches = other.caches;
    this.ambiguousRoots.become(other.ambiguousRoots);
    this.links.become(other.links);
    this.redirected.become(other.redirected);
    this.redirect = other.redirect;
    this.code = other.code;
  }

  static new(session: Pinned<Session>, host: DynHost, options: Pinned<Options>): Resolver {
    return Resolver.withTables(session, host, options, false);
  }

  static withTables(session: Pinned<Session>, host: DynHost, options: Pinned<Options>, areSmall: boolean): Resolver {
    const all = options.referencedOptions.all();
    // Not in an arena, so a resolver that stores nothing never creates one.
    const caches = pinned(Caches.new(areSmall));
    const vec = GuardedBy.new<Pinned<Vec<[boolean, Bytes, Bytes]>>, Vec<[boolean, Bytes, Bytes]>>(new Vec<[boolean, Bytes, Bytes]>());
    const vec2 = GuardedBy.new<Pinned<Vec<[Bytes, Bytes]>>, Vec<[Bytes, Bytes]>>(new Vec<[Bytes, Bytes]>());
    const vec3 = pinned(new Vec<Pinned<Resolver> | null>());
    vec3.reserve(all.length);
    for (const item of all) vec3.push(null);
    return new Resolver(
      session,
      host,
      options,
      caches,
      /* ambiguousRoots */ vec.moved(),
      /* links */ vec2.moved(),
      /* redirected */ vec3.moved(),
      /* redirect */ 0,
      /* code */ null,
    );
  }

  /**
   * Copies `bytes` into the calling thread's arena, where it lives as long as the resolver.
   * Meant for what's stored after a cache miss, which costs system calls anyway.
   */
  keep(this: Pinned<Resolver>, bytes: Bytes): Bytes {
    if (bytes.length === 0) return OF_TEXT_TABLE;
    const session = this.session;
    return allocSliceCopy2(bytes);
  }

  /**
   * `getRedirectForResolution`. Returns the resolver for the specifiers in the file at `path`, which has the options
   * of the project the file belongs to, and the file to resolve them from. A declaration file that's read in place
   * of a source resolves its specifiers the way the source does.
   */
  redirectForResolution(this: Pinned<Resolver>, path: Bytes): [Pinned<Resolver>, Bytes] {
    const options = this.options;
    const referencedOutputDts = options.referencedSource(path) ?? options.referencedOutputDts(path);
    let file2: Pinned<ProjectFile> | null;
    if (referencedOutputDts !== null) {
      file2 = referencedOutputDts;
    } else {
      const f = (): Pinned<ProjectFile> | null => {
        // `getSourceToDtsIfSymlink`
        if (
          !options.preserveSymlinks ||
          options.projectFiles === null ||
          options.projectFiles.outputs.rows.keys.length === 0 ||
          !contains(path, letters("/node_modules/"))
        )
          return null;
        return options.referencedOutputDts(this.host.realpath(path).bytes());
      };
      file2 = f();
    }
    if (file2 === null) return [this, path];
    const file = file2;
    const source = file.source;
    const project = options.referencedProjects.rows.values.room[options.referencedProjects.find(file.project)!];
    // See `isDir`.
    if (this.redirected.room[project] === null) {
      const turn = beginOnce(addressOfElement(this.redirected.room, project));
      try {
        if (this.redirected.room[project] === null) {
          this.redirected.room[project] = null;
          const x = this.options.referencedOutputs.length === 0;
          this.redirected.room[project] = pinned(
            new Resolver(
              this.session,
              this.host,
              this.options.referencedOptions.room[project],
              x ? this.caches : Caches.new(false),
              /* ambiguousRoots */ GuardedBy.new<Pinned<Vec<[boolean, Bytes, Bytes]>>, Vec<[boolean, Bytes, Bytes]>>(
                new Vec<[boolean, Bytes, Bytes]>(),
              ).moved(),
              /* links */ GuardedBy.new<Pinned<Vec<[Bytes, Bytes]>>, Vec<[Bytes, Bytes]>>(new Vec<[Bytes, Bytes]>()).moved(),
              /* redirected */ new Vec<Pinned<Resolver> | null>(),
              /* redirect */ (1 + project) >>> 0,
              /* code */ null,
            ),
          );
        }
      } finally {
        endOnce(turn);
      }
    }
    const redirected = this.redirected.room[project]!;
    return [redirected, source.bytes()];
  }

  /** `realPath` */
  realPath(this: Pinned<Resolver>, path: Bytes, look: Pinned<Look>): Buf {
    const normalized = normalizedForLookup(path);
    const real = this.host.realpath(normalized !== null ? normalized.bytes() : path);
    look.trace(6130, [
      { kind: ArgKind.Path, value: path },
      { kind: ArgKind.Path, value: real.bytes() },
    ]);
    return real.moved();
  }

  /** `getOriginalAndResolvedFileName`. Returns `resolvedFileName`, or `null` if `originalPath` is empty. */
  getOriginalAndResolvedFileName(this: Pinned<Resolver>, fileName: Bytes, look: Pinned<Look>): Pinned<Buf> | null {
    const real = pinned(this.realPath(fileName, look));
    // `ComparePaths`. A real path that differs only in case doesn't count: the name stays as
    // written, which the program reports.
    if (isSamePath(real.bytes(), fileName, this.host.isCaseSensitive())) return null;
    const normalized = normalizedForLookup(fileName);
    if (normalized !== null && holdsFor(normalized.bytes(), name => isSamePath(real.bytes(), name, this.host.isCaseSensitive())))
      return null;
    return real;
  }

  /** Returns the real path of `found`. `found` itself becomes `resolved.originalPath`. */
  followSymlink(this: Pinned<Resolver>, found: Bytes, look: Pinned<Look>): Buf {
    const real = this.getOriginalAndResolvedFileName(found, look);
    if (real === null) return Buf.of(found);
    look.outcome.hasOriginalPath = true;
    {
      using made = this.links.lock();
      made.unsynchronizedValue.push([this.keep(found), this.keep(real.bytes())]);
    }
    return real.moved();
  }

  /** `ResolvePackageDirectory`. Returns `OriginalPath` (`null` if it's empty) and `ResolvedFileName`. */
  resolvePackageDirectory(this: Pinned<Resolver>, moduleName: Bytes, containingDirectory: Bytes): [Pinned<Buf> | null, Pinned<Buf>] | null {
    const outcome = pinned(Outcome.default());
    const base = this.look(ResolutionMode.Require, true, outcome);
    const look = pinned(
      new Look(
        base.tracer,
        base.esm,
        base.import_,
        base.typescript,
        base.declarations,
        base.js,
        base.json,
        base.isConfigLookup,
        base.endingFromConfig,
        base.outcome,
        base.ignoresExports,
        base.allFeatures,
        /* resolvePackageDirectoryOnly */ true,
        base.asRequire,
        base.asImport,
      ),
    );
    const path = foundFile(this.nodeModules(moduleName, containingDirectory, look));
    if (path === null) return null;
    // `createResolvedModuleHandlingSymlink`
    const followsLinks = !this.options.preserveSymlinks && contains(path.bytes(), letters("/node_modules/")) && !isRelative(moduleName);
    const buf = followsLinks ? this.getOriginalAndResolvedFileName(path.bytes(), look) : undefined;
    const real = buf !== undefined ? buf : null;
    return real !== null ? [path, real] : [null, path];
  }

  /**
   * `GetSymlinkCache`, `DirectoriesByRealpath`: each directory known to be a symlink target,
   * with a symlink to it, in order. They are collected from the resolutions, and from the
   * dependencies of the packages of the files at `emitted`.
   */
  linkedDirectories(this: Pinned<Resolver>, emitted: Lasting<Bytes[]>): Vec<[Pinned<Buf>, Pinned<Buf>]> {
    const knownSymlinks = pinned(
      new KnownSymlinks(HashSet.default2(OfBuf), new Vec<[Pinned<Buf>, Pinned<Buf>]>(), this.host.isCaseSensitive()),
    );
    // The imports of a file of a referenced project are resolved by the resolver of that project.
    const made = this.links.lock();
    let links: Pinned<Vec<[Bytes, Bytes]>>;
    try {
      links = vecCopied(made.unsynchronizedValue.all());
    } finally {
      made.drop();
    }
    const all = this.redirected.all();
    for (let i = 0; i < all.length; i++) {
      const redirected = all[i];
      if (redirected === null) continue;
      using made = redirected.links.lock();
      const bytess = made.unsynchronizedValue.all();
      links.add(bytess);
    }
    sharedSort_U8sAndU8s(links.all());
    links.dedup((x, y) => isSame(x[0], y[0]) && isSame(x[1], y[1]));
    const bytess = links.all();
    for (const [link, real] of bytess) knownSymlinks.processResolution(join(letters("/"), link).bytes(), real);
    const notLinked = pinned(new Vec<Pinned<Buf>>());
    const seen = pinned(new Vec<Bytes>());
    // The directories handled so far. Thousands of files share hundreds of directories.
    const visitedDirectories = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    for (const path of emitted) {
      const fileDirectory = parentDirectory(path);
      if (!visitedDirectories.insert(fileDirectory)) continue;
      const packageScope = this.packageScope(fileDirectory);
      if (packageScope === null) continue;
      const [directory, package_] = packageScope;
      if (seen.all().some(other => isSame(other, directory))) continue;
      seen.push(directory);
      const nodeModules = pinned(inside(directory, letters("node_modules")));
      // `GetRuntimeDependencyNames`
      const bytess: Lasting<Bytes[]> = [letters("dependencies"), letters("peerDependencies"), letters("optionalDependencies")];
      for (const field of bytess) {
        const mapValue = getMapValue(package_.json, field);
        for (const [name] of mapValue) {
          // A link to the package or to its types, next to the `package.json`.
          const buffer = pinned(mangleScoped(name.bytes()));
          const typesPackageName = pinned(concat(letters("@types/"), buffer.bytes()));
          if (
            knownSymlinks.hasDirectory(join(nodeModules.bytes(), name.bytes()).bytes()) ||
            (!startsWithText(name.bytes(), "@types") &&
              knownSymlinks.hasDirectory(join(nodeModules.bytes(), typesPackageName.bytes()).bytes()))
          )
            continue;
          const packageDirectory = this.resolvePackageDirectory(name.bytes(), directory);
          if (packageDirectory !== null && packageDirectory[0] !== null) {
            const originalPath = packageDirectory[0];
            const resolvedFileName = packageDirectory[1];
            knownSymlinks.processResolution(
              inside(originalPath.bytes(), letters("package.json")).bytes(),
              inside(resolvedFileName.bytes(), letters("package.json")).bytes(),
            );
          } else if (packageDirectory !== null && packageDirectory[0] === null) {
            const resolvedFileName = packageDirectory[1];
            if (!notLinked.all().some(other => isSame(other.bytes(), resolvedFileName.bytes()))) notLinked.push(resolvedFileName);
          }
        }
      }
    }
    // Without an `OriginalPath`, `CombinePaths(packageResolution.OriginalPath, "package.json")`
    // is a file in the current directory, so that directory becomes a link to the first
    // dependency that isn't linked. With several of those, Go's map order decides which is
    // first, and each one is more likely not to be, so none is recorded.
    if (notLinked.length === 1) {
      const resolvedFileName = notLinked.room[0];
      knownSymlinks.processResolution(
        inside(this.options.currentDirectory.bytes(), letters("package.json")).bytes(),
        inside(resolvedFileName.bytes(), letters("package.json")).bytes(),
      );
    }
    const found = knownSymlinks.directoriesByRealpath;
    sharedSort_VecU8AndVecU8(found.all());
    return found.moved();
  }

  isDir(this: Pinned<Resolver>, path: Bytes): boolean {
    const known = this.caches.dirs.get(path);
    if (known !== null) return known;
    const normalized = normalizedForLookup(path);
    if (normalized !== null) return this.isDir(normalized.bytes());
    // `projectReferenceDtsFakingVfs.DirectoryExists`
    const holds =
      this.host.isDir(path) ||
      holdsFor(
        this.options.referencedOutputs.length !== 0 &&
          (this.directoryExistsIfProjectReferenceDeclDir(path) ||
            isSomeAnd(this.pathThroughLinkedPackage(path), pathThroughLinkedPackage =>
              this.directoryExistsIfProjectReferenceDeclDir(pathThroughLinkedPackage.bytes()),
            )),
        it => it,
      );
    return this.caches.dirs.insert(path, holds);
  }

  isFile(this: Pinned<Resolver>, path: Bytes): boolean {
    const known = this.caches.files.get(path);
    if (known !== null) return known;
    const normalized = normalizedForLookup(path);
    if (normalized !== null) return this.isFile(normalized.bytes());
    // Most misses are in directories that don't exist.
    const result = this.isDir(parentDirectory(path)) && this.host.isFile(path);
    return this.caches.files.insert(path, result);
  }

  package(this: Pinned<Resolver>, dir: Bytes): Pinned<Package> | null {
    const dir2 = withoutTrailingSlash(dir);
    const known = this.caches.packages.lookUp(dir2);
    if (known !== undefined) return known;
    // `packageJsonInfoCache` has `tspath.Path` as its key.
    const normalized = normalizedForLookup(dir2);
    if (normalized !== null) return this.package(normalized.bytes());
    const path = pinned(inside(dir2, letters("package.json")));
    // `getPackageJsonInfo`: a file that can't be read or parsed is a package without fields.
    let package_: Pinned<Package> | null;
    if (this.isFile(path.bytes())) {
      const text = resolverReadManifestText(this, path.bytes());
      let json2: Json | null;
      if (text !== null) {
        json2 = this.host.parsePackageJson(cowDeref_U8s(text));
      } else {
        json2 = null;
      }
      const json = json2 ?? { kind: JsonKind.Null };
      const f = (name: Bytes): Bytes | null => {
        const json2 = jsonGet(json, name);
        if (json2 === null) return null;
        const str = jsonAsStr(json2);
        if (str === null) return null;
        return this.keep(str);
      };
      const f2 = f(letters("name"));
      const f22 = (name: Bytes): Bytes | null => {
        const json2 = jsonGet(json, name);
        if (json2 === null) return null;
        const str = jsonAsStr(json2);
        if (str === null) return null;
        return this.keep(str);
      };
      const f222 = f22(letters("version"));
      package_ = new Package(json, f2 !== null && f222 !== null ? [f2, f222] : null, null);
    } else {
      package_ = null;
    }
    return this.caches.packages.insert(dir2, package_);
  }

  /**
   * `getPackageJsonInfo`: `package`, with tracing. A directory that doesn't exist isn't logged.
   * Every lookup is logged as a `packageJsonInfoCache` hit, because which lookup came first is
   * only known once the log is put in order.
   */
  getPackageJsonInfo(this: Pinned<Resolver>, dir: Bytes, look: Pinned<Look>): Pinned<Package> | null {
    const dir2 = withoutTrailingSlash(dir);
    const package_ = this.package(dir2);
    if (look.tracer !== null) {
      const path = pinned(inside(dir2, letters("package.json")));
      if (package_ !== null) look.trace(6239, [{ kind: ArgKind.Path, value: path.bytes() }]);
      else if (this.isDir(dir2)) look.trace(6240, [{ kind: ArgKind.Path, value: path.bytes() }]);
    }
    return package_;
  }

  /** The `package.json` in `dir`, if one exists. */
  packageJson(this: Pinned<Resolver>, dir: Bytes): Json | null {
    "use inline";
    const package2 = this.package(dir);
    return package2 !== null ? package2.json : null;
  }

  /**
   * `Resolver.GetPackageScopeForPath`: the nearest `package.json` in `dir` or an ancestor
   * directory, and its directory.
   */
  packageScope(this: Pinned<Resolver>, dir: Bytes): [Bytes, Pinned<Package>] | null {
    const iterator = pinned(ancestors(dir));
    let found: [Bytes, Pinned<Package>] | null = null;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      const f = (dir: Bytes): [Bytes, Pinned<Package>] | null => {
        const package2 = this.package(dir);
        if (package2 === null) return null;
        return [dir, package2];
      };
      const nextF = f(next);
      if (nextF !== null) {
        found = nextF;
        break;
      }
    }
    return found;
  }

  /** `resolutionState.getPackageScopeForPath`: `packageScope`, with tracing. */
  getPackageScopeForPath(this: Pinned<Resolver>, dir: Bytes, look: Pinned<Look>): [Bytes, Pinned<Package>] | null {
    const iterator = pinned(ancestors(dir));
    let found: [Bytes, Pinned<Package>] | null = null;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      const f = (dir: Bytes): [Bytes, Pinned<Package>] | null => {
        const packageJsonInfo = this.getPackageJsonInfo(dir, look);
        if (packageJsonInfo === null) return null;
        return [dir, packageJsonInfo];
      };
      const nextF = f(next);
      if (nextF !== null) {
        found = nextF;
        break;
      }
    }
    return found;
  }

  /** `ResolveModuleName` */
  resolveModuleName(this: Pinned<Resolver>, spec: Bytes, from: Bytes, mode: ResolutionMode): Pinned<ResolvedModule> | null {
    return this.resolveModuleNameTraced(spec, from, mode, null);
  }

  /**
   * `resolveModuleName` with an optional tracer. With a tracer, every step runs again even if
   * the result is cached.
   */
  resolveModuleNameTraced(
    this: Pinned<Resolver>,
    spec: Bytes,
    from: Bytes,
    mode: ResolutionMode,
    tracer: Pinned<Records<DiagAndArgs>> | null,
  ): Pinned<ResolvedModule> | null {
    const key = pinned(resolutionKey(this.redirect, spec, from, mode));
    if (tracer === null) {
      const known = this.caches.resolved.lookUp(key.bytes());
      if (known !== undefined) return known;
    }
    const outcome = pinned(Outcome.default());
    const look = this.look(mode, true, outcome);
    const look2 = pinned(
      new Look(
        tracer,
        look.esm,
        look.import_,
        look.typescript,
        look.declarations,
        look.js,
        look.json,
        look.isConfigLookup,
        look.endingFromConfig,
        look.outcome,
        look.ignoresExports,
        look.allFeatures,
        look.resolvePackageDirectoryOnly,
        look.asRequire,
        look.asImport,
      ),
    );
    look2.trace(6086, [
      { kind: ArgKind.Bytes, value: spec },
      { kind: ArgKind.Path, value: from },
    ]);
    this.traceResolutionUsingProjectReference(look2);
    const options = this.options;
    const kind = !options.resolvesLikeNode
      ? letters("Bundler")
      : (options.resolvesLikeNode as boolean) && (options.resolvesLikeNode16 as boolean)
        ? letters("Node16")
        : letters("NodeNext");
    const isSpecified = options.specifiesModuleResolution;
    look2.trace(isSpecified ? 6087 : 6088, [{ kind: ArgKind.Bytes, value: kind }]);
    const found = this.resolveNodeLike(spec, from, look2);
    let found2: Pinned<ResolvedModule> | null;
    if (found !== null) {
      const [path, alternateResult] = found;
      const packageId = this.packageIdOf(look2);
      if (tracer !== null) {
        const name: Arg = { kind: ArgKind.Bytes, value: spec };
        const path2: Arg = { kind: ArgKind.Path, value: path.bytes() };
        if (packageId !== null) look2.trace(6218, [name, path2, { kind: ArgKind.Bytes, value: packageId.toBytes().bytes() }]);
        else look2.trace(6089, [name, path2]);
      }
      // `getSourceOfProjectReferenceRedirect`. Also applies when the output exists: a build
      // would first bring it up to date with the source.
      const source = this.sourceOfProjectReferenceRedirect(path.bytes());
      const isProjectReferenceRedirect = source !== null;
      const resolvedFileName = this.keep((source ?? path).bytes());
      // `parseTask.addSubTask`: the program has a file under its normalized name.
      const normalized = normalizedForLookup(resolvedFileName);
      const fileName = normalized !== null ? this.keep(normalized.bytes()) : resolvedFileName;
      const { usingTsExtension, arbitraryExtension: hasArbitraryExtension, isExternal: isExternalLibraryImport } = outcome;
      const alternateResult2 = alternateResult !== null ? this.keep(alternateResult.bytes()) : null;
      found2 = new ResolvedModule(
        resolvedFileName,
        fileName,
        usingTsExtension,
        hasArbitraryExtension,
        isExternalLibraryImport,
        alternateResult2,
        isProjectReferenceRedirect,
        packageId,
      );
    } else {
      found2 = null;
    }
    if (tracer !== null) {
      if (found2 === null) look2.trace(6090, [{ kind: ArgKind.Bytes, value: spec }]);
      return found2;
    }
    return this.caches.resolved.insert(key.bytes(), found2);
  }

  /** `resolveModuleName`, plus `PackageId.String()`, which is `null` if `PackageId.Name` is empty. */
  resolveModuleNameWithPackageId(
    this: Pinned<Resolver>,
    spec: Bytes,
    from: Bytes,
    mode: ResolutionMode,
  ): [Pinned<ResolvedModule>, Pinned<Buf> | null] | null {
    const resolved = this.resolveModuleName(spec, from, mode);
    if (resolved === null) return null;
    const packageId = resolved.packageId;
    return [resolved, packageId !== null ? packageId.toBytes() : null];
  }

  /** `traceResolutionUsingProjectReference` */
  traceResolutionUsingProjectReference(this: Pinned<Resolver>, look: Pinned<Look>): void {
    "use inline";
    if (this.redirect !== 0) look.trace(6215, [{ kind: ArgKind.Path, value: this.options.configPath.bytes() }]);
  }

  /** `resolved.packageId` of the file that `look` found, or `null` if `PackageId.Name` is empty. */
  packageIdOf(this: Pinned<Resolver>, look: Pinned<Look>): PackageId | null {
    const packageIdInputs = look.outcome.packageId;
    if (packageIdInputs === null) return null;
    const [directory, found] = packageIdInputs;
    const package_ = this.package(directory.bytes());
    if (package_ === null) return null;
    const nameAndVersion = package_.nameAndVersion;
    if (!(nameAndVersion !== null && nameAndVersion[0].length !== 0)) return null;
    const [name, version] = nameAndVersion;
    makeOnce(package_.peerDependenciesAt, 0, () => {
      const look2 = pinned(
        new Look(
          /* tracer */ null,
          look.esm,
          look.import_,
          look.typescript,
          look.declarations,
          look.js,
          look.json,
          look.isConfigLookup,
          look.endingFromConfig,
          look.outcome,
          look.ignoresExports,
          look.allFeatures,
          look.resolvePackageDirectoryOnly,
          look.asRequire,
          look.asImport,
        ),
      );
      return this.keep(this.readPackageJsonPeerDependencies(directory.bytes(), package_.json, look2).bytes());
    });
    catchUp();
    const peerDependencies = package_.peerDependenciesAt[0]!;
    const from = directory.length + 1;
    return new PackageId(
      name,
      /* subModuleName */ this.keep(from <= found.length ? cut(found.room, from, found.length) : NOTHING),
      version,
      peerDependencies,
    );
  }

  /** `resolveNodeLike`. Returns `ResolvedFileName` and `AlternateResult`. */
  resolveNodeLike(this: Pinned<Resolver>, spec: Bytes, from: Bytes, look: Pinned<Look>): [Pinned<Buf>, Pinned<Buf> | null] | null {
    if (look.tracer !== null) {
      // `GetConditions`
      const byMode = look.import_ ? letters("import") : letters("require");
      const conditions = pinned(vecOf([byMode, letters("types")]));
      if (this.options.resolvesLikeNode || look.allFeatures) conditions.push(letters("node"));
      for (const customCondition of this.options.customConditions.all()) conditions.push(customCondition.bytes());
      const quoted = mappedList<Bytes, Pinned<Buf>>(conditions.all(), item => concat(letters("'"), item, letters("'")));
      const mode = look.esm ? letters("ESM") : letters("CJS");
      const conditions2 = pinned(new Buf());
      let isFirst = true;
      for (const item of quoted.all()) {
        if (!isFirst) conditions2.addShort(0x202cn, 2);
        isFirst = false;
        conditions2.add(item.bytes());
      }
      look.trace(6402, [
        { kind: ArgKind.Bytes, value: mode },
        { kind: ArgKind.Bytes, value: conditions2.bytes() },
      ]);
    }
    // Check whether types would be found if the package's `exports` were ignored. The answer is only used for
    // JavaScript. For other files without types the search only matters for the trace.
    const path = this.resolveWith(spec, from, look);
    if (path === null) return null;
    const holds =
      look.outcome.foundPackage &&
      !look.isConfigLookup &&
      (look.allFeatures || this.options.hasExportsFeature()) &&
      !look.ignoresExports &&
      (look.typescript || look.declarations) &&
      !isRelative(spec) &&
      look.outcome.isExternal &&
      this.conditionMatches(letters("import"), look) &&
      (look.tracer !== null
        ? !hasTsImplementationExtension(path.bytes()) || look.outcome.arbitraryExtension
        : isJavascriptFile(this.host, path.bytes()));
    if (!holds) return [path, null];
    look.trace(6277, []);
    const outcome = pinned(Outcome.default());
    const base = look.forTypes();
    const withoutExports = pinned(
      new Look(
        base.tracer,
        base.esm,
        base.import_,
        base.typescript,
        base.declarations,
        base.js,
        base.json,
        base.isConfigLookup,
        base.endingFromConfig,
        outcome,
        /* ignoresExports */ true,
        base.allFeatures,
        base.resolvePackageDirectoryOnly,
        base.asRequire,
        base.asImport,
      ),
    );
    const types = this.resolveWith(spec, from, withoutExports);
    // `features` has permanently lost `NodeResolutionFeaturesExports`. So if the name is a
    // target of `imports`, the specifier's `resolveNodeLike` doesn't search again.
    look.outcome.foundPackage = false;
    return [path, types !== null && outcome.isExternal ? types : null];
  }

  /**
   * `newResolutionState`. `isModule`: the name is a module specifier. Otherwise it's the name
   * in a `/// <reference types>`, which only resolves to declaration files.
   */
  look(this: Pinned<Resolver>, mode: ResolutionMode, isModule: boolean, outcome: Pinned<Outcome>): Pinned<Look> {
    const likeNode = this.options.resolvesLikeNode;
    // `GetConditions`: under bundler resolution, a mode that isn't explicitly `require` is
    // `import`.
    return new Look(
      /* tracer */ null,
      /* esm */ likeNode && mode === ResolutionMode.Import && !this.options.importsNeedNoExtension,
      mode === ResolutionMode.Import || (mode === ResolutionMode.None && !likeNode),
      /* typescript */ isModule,
      /* declarations */ true,
      /* js */ isModule,
      isModule && this.options.resolveJsonModule,
      /* isConfigLookup */ false,
      /* endingFromConfig */ false,
      outcome,
      /* ignoresExports */ false,
      /* allFeatures */ this.options.forbidsSelfNameReferences && mode !== ResolutionMode.None,
      /* resolvePackageDirectoryOnly */ false,
      /* asRequire */ false,
      /* asImport */ false,
    );
  }

  /**
   * Resolves `require(spec)` in the file `from` the way eslint-import-resolver-node does, which
   * is what eslint-plugin-import's rules use by default. It tries the path as written, then with
   * each of `extensions`, then as a directory's entry. A package is searched for in the
   * `node_modules` of each ancestor directory. Its entry is the first of `module`, `jsnext:main`
   * and `main` that resolves to a file, or else its `index`. `exports`, `imports`,
   * `typesVersions` and `paths` are ignored, and symlinks aren't resolved. A directory that an
   * entry points to isn't treated as a package itself.
   *
   * Also returns the index in `how.paths` where the file was found, if it was found there.
   */
  resolveAsRequire(this: Pinned<Resolver>, spec: Bytes, from: Bytes, how: Pinned<AsRequire>): [Pinned<Buf>, usize | null] | null {
    const outcome = pinned(
      new Outcome(
        /* usingTsExtension */ false,
        /* arbitraryExtension */ false,
        /* foundPackage */ false,
        /* isExternal */ false,
        /* isBlocked */ false,
        how.extensions,
        /* packageId */ null,
        /* hasOriginalPath */ false,
        /* isOutOfStack */ false,
      ),
    );
    // This also skips the lookup in `@types`.
    const base = this.look(ResolutionMode.Require, true, outcome);
    const look = pinned(
      new Look(
        base.tracer,
        /* esm */ false,
        how.asImport,
        /* typescript */ false,
        /* declarations */ false,
        base.js,
        base.json,
        base.isConfigLookup,
        base.endingFromConfig,
        base.outcome,
        /* ignoresExports */ !how.throughPaths,
        /* allFeatures */ false,
        base.resolvePackageDirectoryOnly,
        /* asRequire */ true,
        how.asImport,
      ),
    );
    const fromDir = parentDirectory(from);
    const relative = isRelative(spec);
    if (relative) {
      // `resolve`: only `.`, `..` and a specifier that ends in `/` have to be a
      // directory. `./..` can also be `../b.js`.
      const candidate = pinned(resolvePath(fromDir, spec));
      if (((spec.length === 1 && spec[0] === ch(".")) || isText(spec, "..")) && !endsWithText(candidate.bytes(), "/"))
        candidate.push(ch("/"));
      // `node:fs`
      const fileOrDirectory = this.fileOrDirectory(candidate.bytes(), look);
      if (fileOrDirectory === null) return null;
      return [fileOrDirectory, null];
    }
    if (!relative && containsChar(spec, ch(":"))) return null;
    if (how.throughPaths) {
      const found = this.throughPaths(spec, look);
      if (found !== null) return [found, null];
    }
    const baseUrl = how.baseUrl;
    if (baseUrl !== null) {
      const found = this.fileOrDirectory(join(baseUrl, spec).bytes(), look);
      if (found !== null) return [found, null];
    }
    if (how.asImport) {
      const own: Found = startsWithText(spec, "#") ? this.packageImports(spec, fromDir, look) : { kind: FoundKind.No };
      const own2: Found = own.kind === FoundKind.No ? this.selfName(spec, fromDir, look) : own;
      if (own2.kind !== FoundKind.No) {
        const buf = foundFile(own2);
        if (buf === null) return null;
        return [buf, null];
      }
    }
    // `nodeModulesPaths` of `resolve`
    const all = how.moduleDirectories;
    const iterator = pinned(ancestors(fromDir));
    const paths = how.paths;
    let found: [Found, usize | null] | null = null;
    outer: {
      for (let dir = iterator.iteratorNext(); dir !== null; dir = iterator.iteratorNext()) {
        for (const item of all) {
          const f = ([it, at]: [Pinned<Buf>, usize | null]): [Found, usize | null] | null => {
            const found = this.isDir(it.bytes()) ? this.inModules(it.bytes(), spec, look) : null;
            if (found === null) return null;
            return found.kind !== FoundKind.No ? [found, at] : null;
          };
          const f2 = f([pinned(join(dir, item)), null]);
          if (f2 !== null) {
            found = f2;
            break outer;
          }
        }
      }
      for (let i = 0; i < paths.length; i++) {
        const f = ([it, at]: [Pinned<Buf>, usize | null]): [Found, usize | null] | null => {
          const found = this.isDir(it.bytes()) ? this.inModules(it.bytes(), spec, look) : null;
          if (found === null) return null;
          return found.kind !== FoundKind.No ? [found, at] : null;
        };
        const f2 = f([pinned(Buf.of(paths[i])), i]);
        if (f2 !== null) {
          found = f2;
          break outer;
        }
      }
    }
    const result = found;
    if (result === null) return null;
    const [resolveFound, at] = result;
    const buf = foundFile(resolveFound);
    if (buf === null) return null;
    return [buf, at];
  }

  /** `resolveNodeLikeWorker` */
  resolveWith(this: Pinned<Resolver>, spec: Bytes, from: Bytes, look: Pinned<Look>): Pinned<Buf> | null {
    const fromDir = parentDirectory(from);
    // `createResolvedModuleHandlingSymlink`: a file that a non-relative name resolves to in a
    // package is replaced by its real path.
    const followsLinks = !this.options.preserveSymlinks && !isRelative(spec);
    const real = (found: Pinned<Buf>): Pinned<Buf> => {
      const isInPackage = contains(found.bytes(), letters("/node_modules/"));
      look.outcome.isExternal = isInPackage;
      // It already has one if a target of `imports` names a module and resolving that went through a symlink.
      if (followsLinks && isInPackage && !look.outcome.hasOriginalPath) return this.followSymlink(found.bytes(), look);
      return found;
    };
    // `tryLoadModuleUsingPathsIfEligible`: also for `/a`.
    if (!pathIsRelative(spec)) {
      const found = this.throughPaths(spec, look);
      if (found !== null) return real(found);
    }
    // `tryLoadModuleUsingBaseUrl`
    if (this.options.baseUrl.length !== 0 && !isRelative(spec)) {
      const candidate = pinned(resolvePath(this.options.baseUrl.bytes(), spec));
      const found = this.options.isClassic ? this.file(candidate.bytes(), look) : this.fileOrDirectory(candidate.bytes(), look);
      if (found !== null) return real(found);
    }
    if (this.options.isClassic) {
      const classic = this.classic(spec, fromDir, look);
      return classic !== null ? real(classic) : null;
    }
    if (isRelative(spec)) {
      const relative = this.throughRootDirs(spec, fromDir, look) ?? this.relative(spec, fromDir, look);
      return relative !== null ? real(relative) : null;
    }
    // Tries each location in turn until one produces a result.
    let resolveFound: Found = { kind: FoundKind.No };
    if ((look.allFeatures || this.options.hasImportsFeature()) && startsWithText(spec, "#"))
      resolveFound = this.packageImports(spec, fromDir, look);
    if (resolveFound.kind === FoundKind.No && (look.allFeatures || !this.options.forbidsSelfNameReferences))
      resolveFound = this.selfName(spec, fromDir, look);
    if (resolveFound.kind === FoundKind.No) {
      // A specifier that looks like a URI isn't in a package.
      const isUri = containsChar(spec, ch(":"));
      if (look.tracer !== null) {
        const code = isUri ? 6164 : 6098;
        look.trace(code, [
          { kind: ArgKind.Bytes, value: spec },
          { kind: ArgKind.Bytes, value: look.extensions().bytes() },
        ]);
      }
      if (isUri) return null;
      resolveFound = this.nodeModules(spec, fromDir, look);
    }
    // `resolveFromTypeRoot`
    if (resolveFound.kind === FoundKind.No && look.declarations) {
      const roots = this.options.typeRoots;
      if (roots !== null) resolveFound = foundOf(this.inTypeRoots(roots.all(), true, spec, look.forDeclarations()));
    }
    const buf = foundFile(resolveFound);
    return buf !== null ? real(buf) : null;
  }

  /**
   * TypeScript 5's `classicNameResolver`, after `paths`. It looks for a file in the directory or in an ancestor. A
   * directory is never a module, and the only part of `node_modules` it searches is `@types`.
   */
  classic(this: Pinned<Resolver>, spec: Bytes, fromDir: Bytes, look: Pinned<Look>): Pinned<Buf> | null {
    if (isRelative(spec)) {
      const candidate = pinned(normalizePathForCjsResolution(fromDir, spec));
      return this.throughRootDirs(spec, fromDir, look) ?? this.file(candidate.bytes(), look);
    }
    const iterator = pinned(ancestors(fromDir));
    let found: Pinned<Buf> | null = null;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      const file2 = this.file(join(next, spec).bytes(), look);
      if (file2 !== null) {
        found = file2;
        break;
      }
    }
    if (found !== null) return found;
    if (!look.declarations) return null;
    const mangled = pinned(look.mangleScopedPackageName(spec));
    const look2 = look.forDeclarations();
    const iterator2 = pinned(ancestors(fromDir));
    let buf: Pinned<Buf> | null = null;
    for (let next = iterator2.iteratorNext(); next !== null; next = iterator2.iteratorNext()) {
      const f = (dir: Bytes): Pinned<Buf> | null => {
        const types = pinned(inside(dir, letters("node_modules/@types")));
        const buf = this.isDir(types.bytes()) ? foundFile(this.inModules(types.bytes(), mangled.bytes(), look2)) : undefined;
        if (buf === undefined) return null;
        return buf;
      };
      const nextF = f(next);
      if (nextF !== null) {
        buf = nextF;
        break;
      }
    }
    const inTypes = buf;
    const roots = this.options.typeRoots;
    if (inTypes !== null) return inTypes;
    const f = (): Pinned<Buf> | null => {
      if (roots === null) return null;
      return this.inTypeRoots(roots.all(), true, spec, look2);
    };
    return f();
  }

  /** `loadModuleFromSelfNameReference`: a package can import what it exports, by its own name. */
  selfName(this: Pinned<Resolver>, spec: Bytes, fromDir: Bytes, look: Pinned<Look>): Found {
    const packageScopeForPath = this.getPackageScopeForPath(fromDir, look);
    if (packageScopeForPath === null) return { kind: FoundKind.No };
    const [dir, package_] = packageScopeForPath;
    const exports = jsonGet(package_.json, letters("exports"));
    if (!(exports !== null && !isFalsy(exports))) return { kind: FoundKind.No };
    const json = jsonGet(package_.json, letters("name"));
    const name = json !== null ? jsonAsStr(json) : null;
    if (name === null) return { kind: FoundKind.No };
    const spec2 = normalizeSlashes(spec);
    const name2 = normalizeSlashes(name);
    const parts = pinned(getPathComponents(cowDeref_U8s(spec2)));
    const nameParts = pinned(getPathComponents(cowDeref_U8s(name2)));
    const has =
      parts.length >= nameParts.length && isSameList(subarray(parts.room, 0, nameParts.length), nameParts.all(), (x, y) => isSame(x, y));
    if (!has) return { kind: FoundKind.No };
    const trailingParts = subarray(parts.room, nameParts.length, parts.length);
    // `CombinePaths(".", trailingParts...)`
    let sum: Pinned<Buf> = Buf.ofText(".");
    for (const trailingPart of trailingParts) sum = combinePaths(sum.bytes(), trailingPart);
    // With `allowJs`, a project's exports may be its own JavaScript sources, which then take
    // priority over the declarations emitted from them.
    if (this.options.allowJs && !contains(fromDir, letters("/node_modules/"))) return this.exports(dir, exports, sum.bytes(), look);
    // Otherwise as in `node_modules`: a full pass for types first, then a pass for the other
    // kinds of file.
    const found = this.exports(dir, exports, sum.bytes(), look.forTypes());
    if (found.kind === FoundKind.No) return this.exports(dir, exports, sum.bytes(), look.forTheRest());
    return found;
  }

  /**
   * The format that the `package.json` nearest to `path` declares for its `.js` files: `Import`
   * for `"type": "module"`, `Require` for `"type": "commonjs"`.
   */
  packageType(this: Pinned<Resolver>, path: Bytes): ResolutionMode {
    const packageScope = this.packageScope(parentDirectory(path));
    if (packageScope !== null) {
      const package_ = packageScope[1];
      const json = jsonGet(package_.json, letters("type"));
      const bytes = json !== null ? jsonAsStr(json) : null;
      if (bytes !== null && isText(bytes, "module")) return ResolutionMode.Import;
      if (bytes !== null && isText(bytes, "commonjs")) return ResolutionMode.Require;
      return ResolutionMode.None;
    }
    return ResolutionMode.None;
  }

  /**
   * `loadSourceFileMetaData`, `PackageJsonDirectory`: the directory of the `package.json`
   * nearest to the file at `path`.
   */
  packageJsonDirectory(this: Pinned<Resolver>, path: Bytes): Bytes | null {
    const packageScope = this.packageScope(parentDirectory(path));
    if (packageScope === null) return null;
    return packageScope[0];
  }

  /**
   * `loadSourceFileMetaData`: the `package.json` nearest to the file at `path`
   * (`PackageJsonDirectory`), if it exists and yields no `PackageJsonType`.
   */
  packageJsonWithoutType(this: Pinned<Resolver>, path: Bytes): Pinned<Buf> | null {
    const packageScope = this.packageScope(parentDirectory(path));
    if (packageScope === null) return null;
    const [dir, package_] = packageScope;
    const isRequested =
      (this.options.resolvesLikeNode && formatByExtension(path) === ResolutionMode.None) || contains(path, letters("/node_modules/"));
    let hasTypeField = isRequested;
    if (hasTypeField) {
      const json = jsonGet(package_.json, letters("type"));
      const bytes = json !== null ? jsonAsStr(json) : null;
      hasTypeField = bytes !== null && bytes.length !== 0;
    }
    return !hasTypeField ? inside(dir, letters("package.json")) : null;
  }

  /**
   * Under `module: node16` and later: true if the file at `path` is an ECMAScript module,
   * judging by its extension or else by the `package.json` nearest to it.
   */
  isEcmascriptModule(this: Pinned<Resolver>, path: Bytes): boolean {
    const specified = formatByExtension(path);
    const format = specified === ResolutionMode.None ? this.packageType(path) : specified;
    return format === ResolutionMode.Import;
  }

  /**
   * `resolved.packageId = getPackageId(resolved.path, packageInfo)` for the file at `found`.
   * `package` is `packageInfo`, the `package.json` in `directory`. `packageIdOf` builds the id
   * once the search is over, but what building it logs is logged here.
   */
  getPackageId(this: Pinned<Resolver>, found: Bytes, directory: Bytes, package_: Pinned<Package> | null, look: Pinned<Look>): void {
    const package2 = package_ !== null && package_.nameAndVersion !== null ? package_ : null;
    const packageIdInputs: [Pinned<Buf>, Pinned<Buf>] | null = package2 !== null ? [Buf.of(directory), Buf.of(found)] : null;
    look.outcome.packageId = packageIdInputs;
    if (look.tracer !== null && package2 !== null) pinned(this.readPackageJsonPeerDependencies(directory, package2.json, look));
  }

  /**
   * `readPackageJsonPeerDependencies`: `+name@version` for each peer of the package in
   * `directory` that's installed next to it.
   */
  readPackageJsonPeerDependencies(this: Pinned<Resolver>, directory: Bytes, json: Json, look: Pinned<Look>): Buf {
    const peers = validatePackageJsonField(
      json,
      letters("peerDependencies"),
      letters("object"),
      (field): Lasting<[Pinned<Buf>, Json][]> | null => {
        // `IsValid`, as `Host.parsePackageJson` encodes it: see there.
        const peers2 = jsonAsObject(field);
        if (peers2 === null) return null;
        const isValid = allFrom(0, peers2.length, i => {
          const [name, version] = peers2[i];
          return (
            (version.kind === JsonKind.String || version.kind === JsonKind.Null) &&
            !anyFrom(0, i, i2 => isSame(peers2[i2][0].bytes(), name.bytes()))
          );
        });
        return isValid ? peers2 : null;
      },
      look,
    );
    if (!(peers !== null && peers.length !== 0)) return new Buf();
    look.trace(6281, []);
    const real = pinned(this.realPath(directory, look));
    const at = lastIndexOf(real.bytes(), letters("/node_modules"));
    if (at === null) return new Buf();
    const nodeModules = cut(real.room, 0, at + 13);
    const names = pinned(new Vec<Bytes>());
    names.reserve(peers.length);
    for (const peer of peers) names.push(peer[0].bytes());
    sharedSortUnstable4(names.all());
    const found = pinned(new Buf());
    for (const name of names.all()) {
      const peer = this.getPackageJsonInfo(inside(nodeModules, name).bytes(), look);
      if (peer === null) {
        look.trace(6283, [{ kind: ArgKind.Bytes, value: name }]);
        continue;
      }
      const json = jsonGet(peer.json, letters("version"));
      const version = json !== null ? jsonAsStr(json) : null;
      const version2 = version ?? NOTHING;
      found.add(concat(letters("+"), name, letters("@"), version2).bytes());
      look.trace(6282, [
        { kind: ArgKind.Bytes, value: name },
        { kind: ArgKind.Bytes, value: version2 },
      ]);
    }
    return found.moved();
  }

  /**
   * `ResolveTypeReferenceDirective`: `/// <reference types="name" />` in the file at `from`,
   * resolved in `mode`. For an entry of `compilerOptions.types`, `from` is a file named
   * `INFERRED_TYPES_CONTAINING_FILE`. Returns `ResolvedFileName`, `IsExternalLibraryImport` and `PackageId`, which is
   * `null` if `PackageId.Name` is empty.
   */
  resolveTypeReferenceAndId(
    this: Pinned<Resolver>,
    name: Bytes,
    from: Bytes,
    mode: ResolutionMode,
    tracer: Pinned<Records<DiagAndArgs>> | null,
  ): [Pinned<Buf>, boolean, PackageId | null] | null {
    const fromDir = parentDirectory(from);
    // `ResolvedTypeReferenceDirective` has no `ResolvedUsingTsExtension`.
    const outcome = pinned(Outcome.default());
    const look = this.look(mode, false, outcome);
    const look2 = pinned(
      new Look(
        tracer,
        look.esm,
        look.import_,
        look.typescript,
        look.declarations,
        look.js,
        look.json,
        look.isConfigLookup,
        look.endingFromConfig,
        look.outcome,
        look.ignoresExports,
        look.allFeatures,
        look.resolvePackageDirectoryOnly,
        look.asRequire,
        look.asImport,
      ),
    );
    // `GetEffectiveTypeRoots`
    const fromConfig = this.options.typeRoots !== null;
    const roots2 = this.options.typeRoots;
    const roots: Cow<Lasting<Pinned<Buf>[]>, Pinned<Vec<Pinned<Buf>>>> = roots2 !== null
      ? { kind: CowKind.Borrowed, value: roots2.all() }
      : { kind: CowKind.Owned, value: this.options.effectiveTypeRoots() };
    if (tracer !== null) {
      const all: Lasting<Pinned<Buf>[]> = cowDeref<Pinned<Buf>>(roots);
      const displayedRoots = pinned(new Vec<Cow<Bytes, Pinned<Buf>>>());
      displayedRoots.reserve(all.length);
      for (const item of all) displayedRoots.push(displayedPath(item.bytes()));
      const joined = pinned(new Buf());
      let isFirst = true;
      for (const displayedRoot of displayedRoots.all()) {
        if (!isFirst) joined.push(ch(","));
        isFirst = false;
        joined.add(cowDeref_U8s(displayedRoot));
      }
      look2.trace(6116, [
        { kind: ArgKind.Bytes, value: name },
        { kind: ArgKind.Path, value: from },
        { kind: ArgKind.Bytes, value: joined.bytes() },
      ]);
      this.traceResolutionUsingProjectReference(look2);
      if (cowDeref<Pinned<Buf>>(roots).length === 0) {
        look2.trace(6122, []);
      } else {
        const buf = pinned(new Buf());
        let isFirst = true;
        for (const displayedRoot of displayedRoots.all()) {
          if (!isFirst) buf.addShort(0x202cn, 2);
          isFirst = false;
          buf.add(cowDeref_U8s(displayedRoot));
        }
        look2.trace(6121, [{ kind: ArgKind.Bytes, value: buf.bytes() }]);
      }
    }
    // First in the type roots, regardless of the location of the reference.
    const primary: Pinned<Buf> | null = this.inTypeRoots(cowDeref<Pinned<Buf>>(roots), fromConfig, name, look2);
    const isPrimary = primary !== null;
    let found: Pinned<Buf> | null;
    if (primary !== null) {
      found = primary;
    } else {
      const f = (): Pinned<Buf> | null => {
        // Then like a module, from the location of the reference. An entry of `types` is only
        // looked up in `typeRoots`.
        if (fromConfig && endsWith(from, INFERRED_TYPES_CONTAINING_FILE)) {
          look2.trace(6265, []);
          return null;
        }
        look2.trace(6125, [{ kind: ArgKind.Path, value: fromDir }]);
        if (isRelative(name)) return this.relative(name, fromDir, look2);
        return foundFile(this.nodeModules(name, fromDir, look2));
      };
      found = f();
    }
    let found2: Pinned<Buf> | null;
    if (found !== null) {
      found2 = found;
    } else {
      const f = (): Pinned<Buf> | null => {
        const root = this.options.typeRootOfLastResort;
        if (root === null) return null;
        return this.inTypeRoots([root], false, name, look2);
      };
      found2 = f();
    }
    // `createResolvedTypeReferenceDirective`: `typesVersions` can name any file, but only a
    // TypeScript file is accepted.
    if (!(found2 !== null && hasTsImplementationExtension(found2.bytes()))) {
      look2.trace(6120, [{ kind: ArgKind.Bytes, value: name }]);
      return null;
    }
    const isExternal = contains(found2.bytes(), letters("/node_modules/"));
    const source = this.sourceOfProjectReferenceRedirect(found2.bytes());
    // If the file's source replaces it, its real path only matters for the trace.
    const path =
      this.options.preserveSymlinks || (source !== null && tracer === null) ? found2 : pinned(this.followSymlink(found2.bytes(), look2));
    const packageId = this.packageIdOf(look2);
    // `traceTypeReferenceDirectiveResult`
    if (tracer !== null) {
      const primary: Arg = { kind: ArgKind.Bytes, value: isPrimary ? letters("true") : letters("false") };
      const name2: Arg = { kind: ArgKind.Bytes, value: name };
      const found: Arg = { kind: ArgKind.Path, value: path.bytes() };
      if (packageId !== null) look2.trace(6219, [name2, found, { kind: ArgKind.Bytes, value: packageId.toBytes().bytes() }, primary]);
      else look2.trace(6119, [name2, found, primary]);
    }
    // `parseTask.addSubTask`: the program has a file under its normalized name.
    return [source ?? pinned(normalizePath(path)), isExternal, packageId];
  }

  /**
   * The type-root search of `resolveTypeReferenceDirective` and `resolveFromTypeRoot`. Finds a
   * directory in one of `roots`, or with `fromConfig` a file.
   */
  inTypeRoots(
    this: Pinned<Resolver>,
    roots: Lasting<Pinned<Buf>[]>,
    fromConfig: boolean,
    name: Bytes,
    look: Pinned<Look>,
  ): Pinned<Buf> | null {
    for (const root of roots) {
      // `getCandidateFromTypeRoot`. The candidate isn't normalized, and neither is what's found there.
      const candidate = endsWithText(root.bytes(), "/node_modules/@types")
        ? pinned(combinePaths(root.bytes(), look.mangleScopedPackageName(name).bytes()))
        : pinned(combinePaths(root.bytes(), name));
      if (!this.isDir(root.bytes())) {
        look.trace(6148, [{ kind: ArgKind.Path, value: root.bytes() }]);
        continue;
      }
      if (fromConfig) {
        const found = this.file(candidate.bytes(), look);
        if (found !== null) {
          const normalized = normalizedForLookup(found.bytes());
          const path = normalized !== null ? normalized.bytes() : found.bytes();
          const directory = parseNodeModuleFromPath(path);
          if (directory !== null) {
            const package_ = this.getPackageJsonInfo(directory, look);
            this.getPackageId(found.bytes(), directory, package_, look);
          }
          return found;
        }
      }
      // In a directory that doesn't exist, `loadNodeModuleFromDirectory` finds nothing and logs nothing.
      if (this.isDir(candidate.bytes())) {
        const found = this.packageEntry(candidate.bytes(), look);
        if (found !== null) return found;
      }
    }
    return null;
  }

  /** `tryLoadModuleUsingPathsIfEligible`: `tryLoadModuleUsingPaths` with `compilerOptions.paths`. */
  throughPaths(this: Pinned<Resolver>, spec: Bytes, look: Pinned<Look>): Pinned<Buf> | null {
    if (this.options.paths.length === 0) return null;
    look.trace(6091, [{ kind: ArgKind.Bytes, value: spec }]);
    const bytess = bestPattern(this.options.paths.all(), spec);
    if (bytess === null) return null;
    const [pattern, targets, matched] = bytess;
    look.trace(6092, [
      { kind: ArgKind.Bytes, value: spec },
      { kind: ArgKind.Bytes, value: pattern },
    ]);
    const bufs = targets.all();
    let found: Pinned<Buf> | null = null;
    for (const buf of bufs) {
      const base = this.options.pathsBaseDir.length === 0 ? this.options.baseDir : this.options.pathsBaseDir;
      const filled = pinned(replacen(buf.bytes(), letters("*"), matched, 1));
      look.trace(6093, [
        { kind: ArgKind.Bytes, value: buf.bytes() },
        { kind: ArgKind.Bytes, value: filled.bytes() },
      ]);
      const candidate = pinned(resolvePath(base.bytes(), filled.bytes()));
      const look2 = pinned(
        new Look(
          look.tracer,
          look.esm,
          look.import_,
          look.typescript,
          look.declarations,
          look.js,
          look.json,
          look.isConfigLookup,
          look.endingFromConfig || knownExtension(buf.bytes()).length !== 0,
          look.outcome,
          look.ignoresExports,
          look.allFeatures,
          look.resolvePackageDirectoryOnly,
          look.asRequire,
          look.asImport,
        ),
      );
      const fileOrDirectory = this.exactFile(buf.bytes(), candidate.bytes(), look2) ?? this.fileOrDirectory(candidate.bytes(), look2);
      if (fileOrDirectory !== null) {
        found = fileOrDirectory;
        break;
      }
    }
    return found;
  }

  /**
   * In `tryLoadModuleUsingPaths`: a `substitution` with an extension may name the file at `path`
   * exactly. That file is then the result, regardless of the requested kinds of file,
   * before the extension is interpreted.
   */
  exactFile(this: Pinned<Resolver>, substitution: Bytes, path: Bytes, look: Pinned<Look>): Pinned<Buf> | null {
    "use inline";
    if (knownExtension(substitution).length === 0) return null;
    return this.tryFile(path, look);
  }

  /**
   * `tryLoadModuleUsingRootDirs`: a candidate inside one of `rootDirs` is tried there, and then
   * at the same relative path in each of the others.
   */
  throughRootDirs(this: Pinned<Resolver>, spec: Bytes, fromDir: Bytes, look: Pinned<Look>): Pinned<Buf> | null {
    const roots = this.options.rootDirs;
    if (roots.length === 0) return null;
    look.trace(6107, [{ kind: ArgKind.Bytes, value: spec }]);
    const candidate = pinned(resolvePath(fromDir, spec));
    // The longest root that contains the candidate. Ties go to the first.
    let bytes: Bytes | null = null;
    for (const root of roots.all()) {
      const rest = stripPrefixBytes(candidate.bytes(), root.bytes());
      let isLongest: boolean = rest !== null && (isText(root.bytes(), "/") || startsWithText(rest, "/"));
      if (isLongest) isLongest = bytes === null || bytes.length < root.length;
      if (look.tracer !== null) {
        const answer: Arg = { kind: ArgKind.Bytes, value: isLongest ? letters("true") : letters("false") };
        const prefix = pinned(inside(root.bytes(), NOTHING));
        look.trace(6104, [{ kind: ArgKind.Path, value: prefix.bytes() }, { kind: ArgKind.Path, value: candidate.bytes() }, answer]);
      }
      if (isLongest) bytes = root.bytes();
    }
    if (bytes === null) return null;
    // `matchedNormalizedPrefix` ends in a slash.
    const prefix = isText(bytes, "/") ? 1 : bytes.length + 1;
    const prefix2 = cut(candidate.room, 0, prefix);
    const suffix = cut(candidate.room, prefix, candidate.length);
    look.trace(6108, [
      { kind: ArgKind.Path, value: candidate.bytes() },
      { kind: ArgKind.Path, value: prefix2 },
    ]);
    look.trace(6109, [
      { kind: ArgKind.Bytes, value: suffix },
      { kind: ArgKind.Path, value: prefix2 },
      { kind: ArgKind.Path, value: candidate.bytes() },
    ]);
    const found = this.fileOrDirectory(candidate.bytes(), look);
    if (found !== null) return found;
    look.trace(6110, []);
    for (const root of roots.all()) {
      if (!!isSame(root.bytes(), bytes)) continue;
      const candidate = suffix.length === 0 ? pinned(root.clone()) : pinned(inside(root.bytes(), suffix));
      look.trace(6109, [
        { kind: ArgKind.Bytes, value: suffix },
        { kind: ArgKind.Path, value: root.bytes() },
        { kind: ArgKind.Path, value: candidate.bytes() },
      ]);
      const found = this.fileOrDirectory(candidate.bytes(), look);
      if (found !== null) return found;
    }
    look.trace(6111, []);
    return null;
  }

  /**
   * `tryLoadModuleUsingPaths` with what `getVersionPaths` returns for a `package.json`: maps
   * `name`, a path in `dir`, and loads the result with `load`. The second argument of `load` is
   * whether the substitution has an extension (`candidateEndingIsFromConfig`).
   */
  throughTypesVersions(
    this: Pinned<Resolver>,
    given: [Bytes, Json],
    dir: Bytes,
    name: Bytes,
    load: (a: Bytes, b: boolean) => Pinned<Buf> | null,
    look: Pinned<Look>,
  ): Pinned<Buf> | null {
    const [version, mapping] = given;
    look.trace(6208, [
      { kind: ArgKind.Bytes, value: version },
      { kind: ArgKind.Bytes, value: VERSION },
      { kind: ArgKind.Bytes, value: name },
    ]);
    // `GetPaths`: an entry that isn't an array is skipped, and an element that isn't a string
    // counts as the empty substitution.
    const bufs = jsonAsObject(mapping);
    if (bufs === null) return null;
    const all = pinned(new Vec<[Pinned<Buf>, Json]>());
    for (const buf of bufs) {
      if (jsonAsArray(buf[1]) === null) continue;
      all.push(buf);
    }
    const bestPattern2 = bestPattern(all.all(), name);
    if (bestPattern2 === null) return null;
    const [pattern, targets, matched] = bestPattern2;
    look.trace(6092, [
      { kind: ArgKind.Bytes, value: name },
      { kind: ArgKind.Bytes, value: pattern },
    ]);
    const array = jsonAsArray(targets);
    if (array === null) return null;
    let found: Pinned<Buf> | null = null;
    for (const item of array) {
      const target = jsonAsStr(item) ?? NOTHING;
      const filled = pinned(replacen(target, letters("*"), matched, 1));
      look.trace(6093, [
        { kind: ArgKind.Bytes, value: target },
        { kind: ArgKind.Bytes, value: filled.bytes() },
      ]);
      const candidate = pinned(resolvePath(dir, filled.bytes()));
      const knownExtension2 =
        this.exactFile(target, candidate.bytes(), look) ?? load(candidate.bytes(), knownExtension(target).length !== 0);
      if (knownExtension2 !== null) {
        found = knownExtension2;
        break;
      }
    }
    return found;
  }

  /** Resolves the relative specifier `spec` from `fromDir`. */
  relative(this: Pinned<Resolver>, spec: Bytes, fromDir: Bytes, look: Pinned<Look>): Pinned<Buf> | null {
    "use inline";
    return this.fileOrDirectory(normalizePathForCjsResolution(fromDir, spec).bytes(), look);
  }

  /** `nodeLoadModuleByRelativeName` with `considerPackageJson`. */
  fileOrDirectory(this: Pinned<Resolver>, candidate: Bytes, look: Pinned<Look>): Pinned<Buf> | null {
    return this.nodeLoadModuleByRelativeName(candidate, ConsiderPackageJson.Yes, look);
  }

  /** `nodeLoadModuleByRelativeName`. A `candidate` that ends in a slash can only be a directory. */
  nodeLoadModuleByRelativeName(
    this: Pinned<Resolver>,
    candidate: Bytes,
    considerPackageJson: ConsiderPackageJson,
    look: Pinned<Look>,
  ): Pinned<Buf> | null {
    const considerPackageJson2 = considerPackageJson === ConsiderPackageJson.Yes;
    const isTraced = look.tracer !== null;
    if (isTraced) {
      look.trace(6095, [
        { kind: ArgKind.Path, value: candidate },
        { kind: ArgKind.Bytes, value: look.extensions().bytes() },
      ]);
    }
    const path = withoutTrailingSlash(candidate);
    if (!hasTrailingDirectorySeparator(candidate)) {
      // Without a tracer, `isFile` finds nothing in a directory that doesn't exist.
      if (isTraced) {
        const parent = parentDirectory(path);
        if (!this.isDir(parent)) {
          look.trace(6148, [{ kind: ArgKind.Path, value: parent }]);
          return null;
        }
      }
      // According to the host, the file with exactly this name is a source file. For a name that TypeScript
      // knows, `a.ts` and `a.d.ts` come before `a.js`, whatever language that is.
      const isSourceFile = scriptKindFromFileName(path) === null && this.host.scriptKind(path) !== null && this.isFile(path);
      const resolvedFromFile: Pinned<Buf> | null = isSourceFile ? Buf.of(path) : this.file(path, look);
      if (resolvedFromFile !== null) {
        if (considerPackageJson2) {
          const directory = parseNodeModuleFromPath(resolvedFromFile.bytes());
          if (directory !== null) {
            const package_ = this.getPackageJsonInfo(directory, look);
            this.getPackageId(resolvedFromFile.bytes(), directory, package_, look);
          }
        }
        return resolvedFromFile;
      }
    }
    // Under Node's rules for `import` a directory doesn't resolve, whether it exists or not.
    if ((isTraced || !look.esm) && !this.isDir(path)) {
      look.trace(6148, [{ kind: ArgKind.Path, value: candidate }]);
      return null;
    }
    if (look.esm) return null;
    if (!considerPackageJson2) return this.directoryEntry(path, null, true, look);
    return this.packageEntry(path, look);
  }

  /**
   * `tryFile`: `path`, if it is a file. With `moduleSuffixes`, the first existing file among
   * `path` with each suffix inserted before its extension.
   */
  tryFile(this: Pinned<Resolver>, path: Bytes, look: Pinned<Look>): Pinned<Buf> | null {
    let found: Pinned<Buf> | null;
    if (this.options.moduleSuffixes.length === 0) {
      // `tryFileLookup`
      const exists = this.isFile(path) || this.sourceOfProjectReferenceRedirect(path) !== null;
      look.trace(exists ? 6097 : 6096, [{ kind: ArgKind.Path, value: path }]);
      found = exists ? Buf.of(path) : null;
    } else {
      const extension = knownExtension(path);
      const stem = cut(path, 0, path.length - extension.length);
      // This file starts a new `resolved`.
      const all = this.options.moduleSuffixes.all();
      let found2: Pinned<Buf> | null = null;
      for (const item of all) {
        const stemConcat = pinned(concat(stem, item.bytes(), extension));
        const path = stemConcat.bytes();
        const exists = this.isFile(path) || this.sourceOfProjectReferenceRedirect(path) !== null;
        look.trace(exists ? 6097 : 6096, [{ kind: ArgKind.Path, value: path }]);
        if (exists) {
          found2 = stemConcat;
          break;
        }
      }
      found = found2;
    }
    if (found === null) return null;
    look.outcome.packageId = null;
    look.outcome.hasOriginalPath = false;
    return found;
  }

  /**
   * `projectReferenceDtsFakingVfs.FileExists`: the source file from which a referenced project
   * would emit the declaration file `path`. Lets a package whose `exports` point at build output
   * be imported without building it.
   */
  sourceOfProjectReferenceRedirect(this: Pinned<Resolver>, path: Bytes): Pinned<Buf> | null {
    if (this.options.referencedOutputs.length === 0) return null;
    const extension = knownExtension(path);
    if (!(isText(extension, ".d.ts") || isText(extension, ".d.mts") || isText(extension, ".d.cts"))) return null;
    const normalized = normalizedForLookup(path);
    const path2 = normalized !== null ? normalized.bytes() : path;
    const fileExistsIfProjectReferenceDts = this.fileExistsIfProjectReferenceDts(path2);
    if (fileExistsIfProjectReferenceDts !== null) return fileExistsIfProjectReferenceDts;
    const f = (): Pinned<Buf> | null => {
      // `fileOrDirectoryExistsUsingSource`
      const real = this.pathThroughLinkedPackage(path2);
      if (real === null) return null;
      return this.fileExistsIfProjectReferenceDts(real.bytes());
    };
    return f();
  }

  /** `fileExistsIfProjectReferenceDts` */
  fileExistsIfProjectReferenceDts(this: Pinned<Resolver>, path: Bytes): Pinned<Buf> | null {
    // `getRedirectFromOutput(toPath(file))` compares by `tspath.Path`. A real path spells
    // drives and directories the way the system does, while `outputDir` spells them the way
    // the working directory and the configuration files do.
    const isCaseSensitive = this.host.isCaseSensitive();
    const all = this.options.referencedOutputs.all();
    for (const [outputDir, rootDir] of all) {
      if (!containsPath(outputDir.bytes(), path, isCaseSensitive)) continue;
      const relative = pinned(getRelativePathFromDirectory(outputDir.bytes(), path, isCaseSensitive));
      const extension = knownExtension(relative.bytes());
      let bytess: Lasting<Bytes[]>;
      if (isText(extension, ".d.ts")) bytess = FILE_EXISTS_IF_PROJECT_REFERENCE_DTS_TABLE;
      else if (isText(extension, ".d.mts")) bytess = [letters(".mts")];
      else if (isText(extension, ".d.cts")) bytess = [letters(".cts")];
      else continue;
      const stem = pinned(join(rootDir.bytes(), cut(relative.room, 0, relative.length - extension.length)));
      let found: Pinned<Buf> | null = null;
      for (const source of bytess) {
        const concat2 = pinned(concat(stem.bytes(), source));
        if (this.isFile(concat2.bytes())) {
          found = concat2;
          break;
        }
      }
      if (found !== null) return found;
    }
    return null;
  }

  /**
   * `directoryExistsIfProjectReferenceDeclDir`: the output directory of a referenced project, an
   * ancestor of it or a directory inside it.
   */
  directoryExistsIfProjectReferenceDeclDir(this: Pinned<Resolver>, path: Bytes): boolean {
    const isCaseSensitive = this.host.isCaseSensitive();
    return this.options.referencedOutputs.all().some(([outputDir]) => {
      return containsPath(path, outputDir.bytes(), isCaseSensitive) || containsPath(outputDir.bytes(), path, isCaseSensitive);
    });
  }

  /**
   * `handleDirectoryCouldBeSymlink` of `ParseNodeModuleFromPath`: `path` with its package
   * directory replaced by that directory's symlink target. `null` if it isn't in a package, or
   * the package directory isn't a symlink.
   */
  pathThroughLinkedPackage(this: Pinned<Resolver>, path: Bytes): Pinned<Buf> | null {
    const lastIndex = lastIndexOf(path, NODE_MODULES);
    if (lastIndex === null) return null;
    const name = lastIndex + NODE_MODULES.length;
    const index = indexOfCharUsize(cut(path, name), ch("/"));
    let end: usize = index !== null ? name + index : path.length;
    if (startsWithText(cut(path, name), "@") && end < path.length) {
      const from = end + 1;
      const index = indexOfCharUsize(cut(path, from), ch("/"));
      end = index !== null ? from + index : path.length;
    }
    const packageRoot = cut(path, 0, end);
    const known = this.caches.linkedPackages.lookUp(packageRoot);
    let real: Bytes | null;
    if (known !== undefined) {
      real = known;
    } else {
      const realpath = this.host.realpath(packageRoot);
      const real2 = !isSame(realpath.bytes(), packageRoot) ? realpath : null;
      const real3 = real2 !== null ? this.keep(real2.bytes()) : null;
      real = this.caches.linkedPackages.insert(packageRoot, real3);
    }
    if (real === null) return null;
    return concat(real, cut(path, end));
  }

  /** The first existing file among `stem` with each of `extensions` appended. */
  firstFile(this: Pinned<Resolver>, stem: Bytes, extensions: Lasting<Bytes[]>, look: Pinned<Look>): Pinned<Buf> | null {
    let found: Pinned<Buf> | null = null;
    for (const extension of extensions) {
      const file = this.tryFile(concat(stem, extension).bytes(), look);
      if (file !== null) {
        found = file;
        break;
      }
    }
    return found;
  }

  /**
   * `loadModuleFromFile`: the file that `path` maps to through its own extension, or else `path`
   * with an extension added.
   */
  file(this: Pinned<Resolver>, path: Bytes, look: Pinned<Look>): Pinned<Buf> | null {
    if (look.asRequire) {
      let extended = mappedList<Bytes, Pinned<Buf>>(look.outcome.requireExtensions, item => concat(path, item)).all();
      const aliases: [[Bytes, Bytes], [Bytes, Bytes], [Bytes, Bytes]] = [
        [letters(".js"), letters(".ts")],
        [letters(".mjs"), letters(".mts")],
        [letters(".cjs"), letters(".cts")],
      ];
      const vec = pinned(new Vec<Pinned<Buf>>());
      for (const item of [aliases[0], aliases[1], aliases[2]] as const) {
        if (!look.asImport) continue;
        const f = (it: [Bytes, Bytes]): Pinned<Buf> | null => {
          const rest = stripSuffixBytes(path, it[0]);
          if (rest === null) return null;
          return concat(rest, it[1]);
        };
        const buf = f(item);
        if (buf === null) continue;
        vec.push(buf);
      }
      let aliased = vec.all();
      const path2 = pinned(Buf.of(path));
      const buf = this.isFile(path2.bytes()) ? path2 : null;
      let buf2: Pinned<Buf> | null;
      if (buf !== null) {
        buf2 = buf;
      } else {
        let found: Pinned<Buf> | null = null;
        for (;;) {
          const left = aliased;
          if (left.length === 0) break;
          aliased = subarray(left, 1);
          const path = left[0];
          const buf = this.isFile(path.bytes()) ? path : null;
          if (buf !== null) {
            found = buf;
            break;
          }
        }
        buf2 = found;
      }
      if (buf2 !== null) return buf2;
      let found: Pinned<Buf> | null = null;
      for (;;) {
        const left = extended;
        if (left.length === 0) break;
        extended = subarray(left, 1);
        const path = left[0];
        const buf = this.isFile(path.bytes()) ? path : null;
        if (buf !== null) {
          found = buf;
          break;
        }
      }
      return found;
    }
    const found = this.loadModuleFromFileNoImplicitExtensions(path, look);
    if (found !== null) return found;
    // Under Node's rules for `import` no extension is added.
    if (look.esm) return null;
    return this.withExtensions(path, NOTHING, look);
  }

  /**
   * `loadModuleFromFileNoImplicitExtensions`: the extension in the specifier is removed, and the
   * extensions it maps to are tried in its place.
   */
  loadModuleFromFileNoImplicitExtensions(this: Pinned<Resolver>, path: Bytes, look: Pinned<Look>): Pinned<Buf> | null {
    // `GetBaseFileName` ignores a trailing separator.
    const name = stripSuffix(path, "/") ?? path;
    const lastIndex = immutableLastIndexOfChar(name, ch("/"));
    const base = lastIndex !== null ? lastIndex + 1 : 0;
    // `RemoveFileExtension`: `.d.ts` is removed as a whole.
    const indexOfChar = immutableLastIndexOfChar(cut(name, base), ch("."));
    if (indexOfChar === null) return null;
    const dot = base + indexOfChar;
    let found: Bytes | null = null;
    for (const item of [
      SUPPORTED_DECLARATION_EXTENSIONS[0],
      SUPPORTED_DECLARATION_EXTENSIONS[1],
      SUPPORTED_DECLARATION_EXTENSIONS[2],
    ] as const) {
      if (endsWith(path, item)) {
        found = item;
        break;
      }
    }
    const extension = found ?? cut(path, dot);
    look.trace(6132, [
      { kind: ArgKind.Path, value: path },
      { kind: ArgKind.Bytes, value: extension },
    ]);
    return this.withExtensions(cut(path, 0, path.length - extension.length), extension, look);
  }

  /**
   * `tryAddingExtensions`: `stem` with each of the extensions that `originalExtension` maps to, in
   * a fixed order: TypeScript, declaration, JavaScript or JSON, each kind only if `look` allows it.
   * The original extension isn't tried first.
   */
  withExtensions(this: Pinned<Resolver>, stem: Bytes, originalExtension: Bytes, look: Pinned<Look>): Pinned<Buf> | null {
    // No file is looked up in a directory that doesn't exist. Without a tracer, `isFile` takes care of that.
    if (look.tracer !== null && !this.isDir(parentDirectory(stem))) return null;
    let typescript: Lasting<Bytes[]>;
    let declaration: Bytes;
    let javascript: Lasting<Bytes[]>;
    if (
      isText(originalExtension, ".ts") ||
      isText(originalExtension, ".d.ts") ||
      isText(originalExtension, ".js") ||
      originalExtension.length === 0
    ) {
      typescript = FILE_EXISTS_IF_PROJECT_REFERENCE_DTS_TABLE;
      declaration = letters(".d.ts");
      javascript = WITH_EXTENSIONS_TABLE;
    } else if (isText(originalExtension, ".tsx") || isText(originalExtension, ".jsx")) {
      typescript = WITH_EXTENSIONS_TSX_ETC;
      declaration = letters(".d.ts");
      javascript = WITH_EXTENSIONS_JSX_ETC;
    } else if (isText(originalExtension, ".mts") || isText(originalExtension, ".d.mts") || isText(originalExtension, ".mjs")) {
      typescript = [letters(".mts")];
      declaration = letters(".d.mts");
      javascript = [letters(".mjs")];
    } else if (isText(originalExtension, ".cts") || isText(originalExtension, ".d.cts") || isText(originalExtension, ".cjs")) {
      typescript = [letters(".cts")];
      declaration = letters(".d.cts");
      javascript = [letters(".cjs")];
    } else if (isText(originalExtension, ".json")) {
      typescript = [];
      declaration = letters(".d.json.ts");
      javascript = [];
    } else {
      // `./a.css` is declared by `a.d.css.ts`.
      if (look.declarations) {
        const found = this.tryFile(concat(stem, letters(".d"), originalExtension, letters(".ts")).bytes(), look);
        if (found === null) return null;
        look.outcome.arbitraryExtension = true;
        return found;
      }
      return null;
    }
    const typed = look.typescript ? this.firstFile(stem, typescript, look) : null;
    const typed2: Pinned<Buf> | null = typed ?? (look.declarations ? this.tryFile(concat(stem, declaration).bytes(), look) : null);
    if (typed2 !== null) {
      const isTsExtension =
        isText(originalExtension, ".ts") ||
        isText(originalExtension, ".d.ts") ||
        isText(originalExtension, ".tsx") ||
        isText(originalExtension, ".mts") ||
        isText(originalExtension, ".d.mts") ||
        isText(originalExtension, ".cts") ||
        isText(originalExtension, ".d.cts");
      // `tryExtension`
      look.outcome.usingTsExtension = !look.endingFromConfig && isTsExtension;
      // `.d.json.ts`
      look.outcome.arbitraryExtension = isText(originalExtension, ".json");
      return typed2;
    }
    if (look.js) {
      const found = this.firstFile(stem, javascript, look);
      if (found !== null) return found;
    }
    const isJson = isText(originalExtension, ".json")
      ? look.json
      : (isText(originalExtension, ".ts") ||
          isText(originalExtension, ".d.ts") ||
          isText(originalExtension, ".js") ||
          originalExtension.length === 0) &&
        look.isConfigLookup;
    const buf = isJson ? this.tryFile(concat(stem, letters(".json")).bytes(), look) : undefined;
    if (buf === undefined) return null;
    return buf;
  }

  /**
   * `loadFileNameFromPackageJSONField`: the file at `path`, which a `package.json` names. A
   * TypeScript or declaration file name resolves to exactly that file or to nothing, if `look`
   * allows its kind. The extension of any other name is replaced as it is in a specifier, and
   * none is added. `packageJsonValue` is the raw value in the `package.json`, before a `*` in
   * it is substituted.
   */
  namedFile(this: Pinned<Resolver>, path: Bytes, packageJsonValue: Bytes, look: Pinned<Look>): Pinned<Buf> | null {
    if (look.asRequire) return this.fileOrDirectory(path, look);
    const isDeclaration = isDeclarationFileName(path);
    const isImplementation = !isDeclaration && hasTsImplementationExtension(path);
    if ((look.typescript && isImplementation) || (look.declarations && isDeclaration)) {
      const found = this.tryFile(path, look);
      if (found === null) return null;
      // `null` if a separator follows the name.
      const extension = tryExtractTsExtension(found.bytes());
      // A trailing `*` matches a part of the specifier that includes the extension.
      look.outcome.usingTsExtension = endsWithText(packageJsonValue, "*") && extension !== null;
      look.outcome.arbitraryExtension = extension === null;
      return found;
    }
    if (look.isConfigLookup && look.json && isText(knownExtension(path), ".json")) {
      const found = this.tryFile(path, look);
      if (found !== null) return found;
    }
    return this.loadModuleFromFileNoImplicitExtensions(path, look);
  }

  /**
   * `loadNodeModuleFromDirectory`: the file the directory `dir` resolves to, using its own
   * `package.json`.
   */
  packageEntry(this: Pinned<Resolver>, dir: Bytes, look: Pinned<Look>): Pinned<Buf> | null {
    "use inline";
    const package_ = this.getPackageJsonInfo(dir, look);
    return this.directoryEntry(dir, package_, true, look);
  }

  /**
   * `loadNodeModuleFromDirectoryWorker`: the file the directory `candidate` resolves to, which
   * is the file its `package.json` names or else its `index`.
   * `package` is the `package.json` of `candidate` if `isPackageDir`. Otherwise it's that of
   * the package enclosing `candidate`, and only its `typesVersions` apply.
   */
  directoryEntry(
    this: Pinned<Resolver>,
    candidate: Bytes,
    package_: Pinned<Package> | null,
    isPackageDir: boolean,
    look: Pinned<Look>,
  ): Pinned<Buf> | null {
    if (look.asRequire) {
      const json = package_ !== null && isPackageDir ? package_.json : null;
      const named = (field: Bytes): Pinned<Buf> | null => {
        if (json === null) return null;
        const entry2 = getPackageJsonPathField(json, field, candidate, look);
        if (entry2 === null) return null;
        const entry = withoutTrailingSlash(entry2.bytes());
        return this.nodeLoadModuleByRelativeName(entry, ConsiderPackageJson.No, look);
      };
      if (look.asImport) {
        // A `package.json` that can't be parsed ends the search.
        look.outcome.isBlocked = json !== null && jsonEq(json, { kind: JsonKind.Null });
        if (look.outcome.isBlocked) return null;
        return named(letters("module")) ?? named(letters("main")) ?? this.file(inside(candidate, letters("index")).bytes(), look);
      }
      const json2 = json !== null ? jsonGet(json, letters("main")) : null;
      const main = json2 !== null && !isFalsy(json2) ? json2 : null;
      const buf = named(letters("module")) ?? named(letters("jsnext:main"));
      if (buf !== null) return buf;
      const f = (): Pinned<Buf> | null => {
        if (main === null) return this.file(inside(candidate, letters("index")).bytes(), look);
        const buf =
          jsonAsStr(main) !== null ? (named(letters("main")) ?? this.file(inside(candidate, letters("index")).bytes(), look)) : null;
        look.outcome.isBlocked = buf === null;
        return buf;
      };
      return f();
    }
    const index = look.isConfigLookup ? letters("tsconfig") : letters("index");
    if (package_ !== null) {
      // Whatever is combined with `candidate` here is normalized afterwards.
      const normalized = normalizedForLookup(candidate);
      const dir = normalized !== null ? normalized.bytes() : candidate;
      const versionPaths = getVersionPaths(package_.json, look.tracer);
      // `getPackageFile`: only the first of these fields that has a value.
      const fields: Lasting<Bytes[]> = !isPackageDir
        ? []
        : isPackageDir && look.isConfigLookup
          ? [letters("tsconfig")]
          : isPackageDir && look.declarations
            ? DIRECTORY_ENTRY_TABLE
            : [letters("main")];
      let found: Pinned<Buf> | null = null;
      for (const field of fields) {
        const packageJsonPathField = getPackageJsonPathField(package_.json, field, dir, look);
        if (packageJsonPathField !== null) {
          found = packageJsonPathField;
          break;
        }
      }
      const entry = found;
      const packageFile = entry !== null ? entry.bytes() : NOTHING;
      // An entry named by a package that is not `"type": "module"` may omit its
      // extension, for any importer.
      // `expandedExtensions`: `types` may name a `.ts` file even when only declaration
      // files are requested.
      let esm = look.esm;
      if (esm) {
        const json = jsonGet(package_.json, letters("type"));
        const bytes = json !== null ? jsonAsStr(json) : null;
        esm = bytes !== null && isText(bytes, "module");
      }
      const inner = pinned(
        new Look(
          look.tracer,
          esm,
          look.import_,
          look.typescript || (look.declarations && !look.js),
          look.declarations,
          look.js,
          look.json,
          look.isConfigLookup,
          /* endingFromConfig */ true,
          look.outcome,
          look.ignoresExports,
          look.allFeatures,
          look.resolvePackageDirectoryOnly,
          look.asRequire,
          look.asImport,
        ),
      );
      const load = (path: Bytes, hasExtensionFromConfig: boolean): Pinned<Buf> | null => {
        const asNamed = pinned(
          new Look(
            look.tracer,
            look.esm,
            look.import_,
            look.typescript,
            look.declarations,
            look.js,
            look.json,
            look.isConfigLookup,
            look.endingFromConfig || hasExtensionFromConfig,
            look.outcome,
            look.ignoresExports,
            look.allFeatures,
            look.resolvePackageDirectoryOnly,
            look.asRequire,
            look.asImport,
          ),
        );
        return this.namedFile(path, packageFile, asNamed) ?? this.nodeLoadModuleByRelativeName(path, ConsiderPackageJson.No, inner);
      };
      // `typesVersions` also apply to the entry, if it's inside the package, and to `index`
      // if there's no entry. The comparison uses the zero `ComparePathsOptions`, so it
      // ignores case on every file system.
      if (versionPaths !== null && (entry === null || containsPath(dir, entry.bytes(), false))) {
        // `GetRelativePathFromDirectory`
        let moduleName: Pinned<Buf>;
        if (entry !== null) {
          const list = pinned(getPathComponents(entry.bytes()));
          const from = pinned(getPathComponents(dir)).length;
          const all = pinned(new Buf());
          let isFirst = true;
          const bytess: Lasting<Bytes[]> = from <= list.length ? subarray(list.room, from, list.length) : [];
          for (const item of bytess) {
            if (!isFirst) all.push(ch("/"));
            isFirst = false;
            all.add(item);
          }
          moduleName = all;
        } else {
          moduleName = Buf.of(index);
        }
        const throughTypesVersions = this.throughTypesVersions(versionPaths, dir, moduleName.bytes(), load, look);
        if (throughTypesVersions !== null) return throughTypesVersions;
      }
      if (entry !== null) {
        const found = load(entry.bytes(), false);
        if (found !== null) return found;
      }
    }
    if (look.esm) return null;
    return this.file(inside(candidate, index).bytes(), look);
  }

  /**
   * `loadModuleFromNearestNodeModulesDirectory`: types in a farther directory take priority over
   * JavaScript in a nearer one. A specifier that the search for types finds explicitly
   * unresolved isn't searched for again.
   */
  nodeModules(this: Pinned<Resolver>, spec: Bytes, fromDir: Bytes, look: Pinned<Look>): Found {
    if (look.typescript || look.declarations) {
      if (look.tracer !== null) look.trace(6417, [{ kind: ArgKind.Bytes, value: look.forTypes().extensions().bytes() }]);
      const found = this.nodeModulesOnce(spec, fromDir, look.forTypes());
      if (found.kind !== FoundKind.No) return found;
    }
    if (look.js || look.json) {
      if (look.tracer !== null) look.trace(6418, [{ kind: ArgKind.Bytes, value: look.forTheRest().extensions().bytes() }]);
      return this.nodeModulesOnce(spec, fromDir, look.forTheRest());
    }
    return { kind: FoundKind.No };
  }

  /**
   * `loadModuleFromNearestNodeModulesDirectoryWorker`: in each `node_modules` from `fromDir` up
   * through its ancestors, the package and then, for types, its `@types`.
   */
  nodeModulesOnce(this: Pinned<Resolver>, spec: Bytes, fromDir: Bytes, look: Pinned<Look>): Found {
    const iterator = pinned(ancestors(fromDir));
    for (let dir = iterator.iteratorNext(); dir !== null; dir = iterator.iteratorNext()) {
      if (endsWithText(dir, "/node_modules")) continue;
      const modules = pinned(inside(dir, letters("node_modules")));
      if (!this.isDir(modules.bytes())) {
        look.trace(6148, [{ kind: ArgKind.Path, value: modules.bytes() }]);
        continue;
      }
      const found = this.inModules(modules.bytes(), spec, look);
      if (found.kind !== FoundKind.No) return found;
      if (!look.declarations) continue;
      const types = pinned(concat(modules.bytes(), letters("/@types")));
      if (!this.isDir(types.bytes())) {
        look.trace(6148, [{ kind: ArgKind.Path, value: types.bytes() }]);
        continue;
      }
      const mangled = pinned(look.mangleScopedPackageName(spec));
      const inModules = this.inModules(types.bytes(), mangled.bytes(), look.forDeclarations());
      if (inModules.kind !== FoundKind.No) return inModules;
    }
    return { kind: FoundKind.No };
  }

  /**
   * `loadModuleFromSpecificNodeModulesDirectory`: `spec` in `modules`, which is a `node_modules`
   * or the `@types` in one.
   */
  inModules(this: Pinned<Resolver>, modules: Bytes, spec: Bytes, look: Pinned<Look>): Found {
    // `RemoveTrailingDirectorySeparator(NormalizePath(..))`
    const candidate = pinned(join(modules, spec));
    const [name, rest] = splitPackageName(spec);
    // Without `rest`, `packageInfo` is the `package.json` in `candidate`.
    const packageDir = name.length === 0 || rest.length === 0 ? pinned(candidate.clone()) : pinned(inside(modules, name));
    if (look.resolvePackageDirectoryOnly) {
      if (this.isDir(packageDir.bytes())) return { kind: FoundKind.File, value: packageDir };
      return { kind: FoundKind.No };
    }
    const package_ = this.package(packageDir.bytes());
    const isDirectory = look.asImport && endsWithText(spec, "/");
    const hasExportsFeature = look.allFeatures || this.options.hasExportsFeature();
    const respectsExports = hasExportsFeature && !look.ignoresExports;
    const json = package_ !== null ? jsonGet(package_.json, letters("exports")) : null;
    const exports = json !== null && respectsExports ? json : null;
    // The trace shows the `getPackageJsonInfo` calls in their order: first for `candidate`,
    // even if the package's `exports` make the answer irrelevant, then for the package.
    const isTraced = look.tracer !== null;
    let isPackageLogged = !isTraced;
    if (rest.length !== 0 && (exports === null || isTraced)) {
      const nested = this.getPackageJsonInfo(candidate.bytes(), look);
      if (nested !== null) {
        if (isTraced && respectsExports) isPackageLogged = this.getPackageJsonInfo(packageDir.bytes(), look) !== null;
        // A directory inside a package that has its own `package.json` uses that one, unless
        // the package declares `exports`.
        if (exports === null) {
          if (!isDirectory) {
            const found = this.file(candidate.bytes(), look);
            if (found !== null) return { kind: FoundKind.File, value: found };
          }
          const found = this.directoryEntry(candidate.bytes(), nested, true, look);
          if (found !== null) {
            this.getPackageId(found.bytes(), candidate.bytes(), nested, look);
            return { kind: FoundKind.File, value: found };
          }
        }
      }
    }
    if (!isPackageLogged) this.getPackageJsonInfo(packageDir.bytes(), look);
    if (package_ !== null) look.outcome.foundPackage = true;
    // The `exports` of a package are exhaustive: no file lookup, no directory lookup, no
    // `typesVersions`. `"exports": null` counts as absent.
    if (exports !== null && (look.asImport || !isFalsy(exports))) {
      const found = this.exports(packageDir.bytes(), exports, combinePaths(letters("."), rest).bytes(), look);
      if (found.kind === FoundKind.No && look.asImport) return { kind: FoundKind.Blocked };
      return found;
    }
    const load = (candidate: Bytes, hasExtensionFromConfig: boolean): Pinned<Buf> | null => {
      const look2 = pinned(
        new Look(
          look.tracer,
          look.esm,
          look.import_,
          look.typescript,
          look.declarations,
          look.js,
          look.json,
          look.isConfigLookup,
          look.endingFromConfig || hasExtensionFromConfig,
          look.outcome,
          look.ignoresExports,
          look.allFeatures,
          look.resolvePackageDirectoryOnly,
          look.asRequire,
          look.asImport,
        ),
      );
      const fromFile = (rest.length !== 0 || !look2.esm) && !isDirectory ? this.file(candidate, look2) : null;
      // The `package.json` of the package also applies to the directories inside the package.
      const directory = withoutTrailingSlash(candidate);
      const isPackageDir = isSame(directory, packageDir.bytes());
      const directoryEntry = fromFile ?? this.directoryEntry(directory, package_, isPackageDir, look2);
      let buf: Pinned<Buf> | null;
      if (directoryEntry !== null) {
        buf = directoryEntry;
      } else {
        // Under Node's rules for `import`, a package with no entry and no `exports`
        // still resolves to `index.js`.
        let isSilent = rest.length === 0;
        if (isSilent) {
          if (package_ !== null) {
            const json = jsonGet(package_.json, letters("exports"));
            isSilent = json === null || (json !== null && json.kind === JsonKind.Null);
          } else {
            isSilent = false;
          }
        }
        buf = look2.esm && isSilent ? this.file(inside(directory, letters("index.js")).bytes(), look2) : null;
      }
      if (buf === null) return null;
      this.getPackageId(buf.bytes(), packageDir.bytes(), package_, look2);
      return buf;
    };
    if (rest.length !== 0 && !look.asRequire && package_ !== null) {
      const paths = getVersionPaths(package_.json, look.tracer);
      if (paths !== null) {
        const found = this.throughTypesVersions(paths, packageDir.bytes(), rest, load, look);
        if (found !== null) return { kind: FoundKind.File, value: found };
      }
    }
    const found = load(candidate.bytes(), false);
    if (found === null && look.outcome.isBlocked) return { kind: FoundKind.Blocked };
    return foundOf(found);
  }

  /**
   * `loadModuleFromExports`: resolves `key`, which is `.` or `./sub/path`, through the `exports`
   * of the package in `packageDir`.
   */
  exports(this: Pinned<Resolver>, packageDir: Bytes, exports: Json, key: Bytes, look: Pinned<Look>): Found {
    if (isText(key, ".")) {
      let main: Json | null;
      switch (exports.kind) {
        case JsonKind.String:
        case JsonKind.Array:
          main = exports;
          break;
        case JsonKind.Object: {
          const entries = exports.value;
          if (objectKind(entries.all()) === ObjectKind.Conditions) {
            main = exports;
            break;
          }
          const exportsEntries = exports.value;
          const result = exportsEntries.all().find(item => isText(item[0].bytes(), ".")) ?? null;
          main = result !== null ? result[1] : null;
          break;
        }
        default:
          main = null;
      }
      if (main !== null) return this.exportTarget(packageDir, key, main, NOTHING, IsPattern.No, key, IsImports.No, look);
    } else {
      if (exports.kind === JsonKind.Object) {
        const entries = exports.value;
        if (objectKind(entries.all()) === ObjectKind.Subpaths) {
          const found = this.lookupTable(packageDir, entries.all(), key, IsImports.No, look);
          if (found.kind !== FoundKind.No) return found;
        }
      }
    }
    look.trace(6276, [
      { kind: ArgKind.Bytes, value: key },
      { kind: ArgKind.Path, value: packageDir },
    ]);
    return { kind: FoundKind.No };
  }

  /**
   * `loadModuleFromExportsOrImports`: looks up `name` in `table`, the `exports` or the `imports`
   * of the `package.json` in `packageDir`.
   */
  lookupTable(
    this: Pinned<Resolver>,
    packageDir: Bytes,
    table: Lasting<[Pinned<Buf>, Json][]>,
    name: Bytes,
    isImports: IsImports,
    look: Pinned<Look>,
  ): Found {
    if (!endsWithText(name, "/") && !containsChar(name, ch("*"))) {
      const result = table.find(item => isSame(item[0].bytes(), name)) ?? null;
      if (result !== null) {
        const target = result[1];
        return this.exportTarget(packageDir, name, target, NOTHING, IsPattern.No, name, isImports, look);
      }
    }
    // The keys that match many names: those with one `*`, and those that end in a slash.
    const keys = pinned(new Vec<[Pinned<Buf>, Json]>());
    for (const item of table) {
      if (!(immutableCountChar(item[0].bytes(), ch("*")) === 1 || endsWithText(item[0].bytes(), "/"))) continue;
      keys.push(item);
    }
    sharedSortBy(keys.all(), (a, b) => comparePatternKeys(a[0].bytes(), b[0].bytes()));
    // The first matching key is used, whatever its target resolves to.
    const bufs = keys.all();
    for (const [key, target] of bufs) {
      const matched = matchPattern(key.bytes(), name);
      let subpath: Bytes;
      let isPattern: IsPattern;
      if (matched !== null) {
        subpath = matched;
        isPattern = IsPattern.Yes;
      } else {
        const rest = stripPrefixBytes(name, key.bytes());
        if (rest !== null) {
          subpath = rest;
          isPattern = IsPattern.No;
        } else {
          continue;
        }
      }
      return this.exportTarget(packageDir, name, target, subpath, isPattern, key.bytes(), isImports, look);
    }
    return { kind: FoundKind.No };
  }

  /** Under `--aot` the file that "aot" names is the module for the checker too, wherever "types" stands. */
  exportTarget(
    this: Pinned<Resolver>,
    packageDir: Bytes,
    moduleName: Bytes,
    target: Json,
    subpath: Bytes,
    isPattern: IsPattern,
    key: Bytes,
    isImports: IsImports,
    look: Pinned<Look>,
  ): Found {
    const hasAotTarget =
      this.options.customConditions.all().some(x => isSame(x.bytes(), AOT_CONDITION)) && namesCondition(target, AOT_CONDITION);
    if (!hasAotTarget)
      return this.walkExportTarget(packageDir, moduleName, target, subpath, isPattern, key, isImports, look, AotTargets.Included);
    if (this.options.takesAotSourcesLast) {
      const found = this.walkExportTarget(packageDir, moduleName, target, subpath, isPattern, key, isImports, look, AotTargets.Skipped);
      if (found.kind === FoundKind.No)
        return this.walkExportTarget(packageDir, moduleName, target, subpath, isPattern, key, isImports, look, AotTargets.Only);
      return found;
    }
    const walkExportTarget = this.walkExportTarget(
      packageDir,
      moduleName,
      target,
      subpath,
      isPattern,
      key,
      isImports,
      look,
      AotTargets.Only,
    );
    if (walkExportTarget.kind === FoundKind.File) {
      const path = walkExportTarget.value;
      return { kind: FoundKind.File, value: path };
    }
    return this.walkExportTarget(packageDir, moduleName, target, subpath, isPattern, key, isImports, look, AotTargets.Included);
  }

  /**
   * `loadModuleFromTargetExportOrImport`. `subpath`: the text matched by the `*` of `key` if
   * `isPattern`, or else the text after `key`.
   */
  walkExportTarget(
    this: Pinned<Resolver>,
    packageDir: Bytes,
    moduleName: Bytes,
    target: Json,
    subpath: Bytes,
    isPattern: IsPattern,
    key: Bytes,
    isImports: IsImports,
    look: Pinned<Look>,
    aotTargets: AotTargets,
  ): Found {
    const field = isImportsField(isImports);
    const nextTarget = (entered: Ref<Entered>): Json | null => {
      const x = entered.value;
      if (x.kind === EnteredKind.Conditions) {
        let condition = x.first;
        let rest = x.second;
        for (;;) {
          const left = rest;
          if (left.length === 0) break;
          rest = subarray(left, 1);
          entered.value = withSecondOfEntered(entered.value, rest);
          const [next, target] = left[0];
          let isSkipped: boolean;
          switch (aotTargets) {
            case AotTargets.Included:
              isSkipped = false;
              break;
            case AotTargets.Only:
              isSkipped = isText(next.bytes(), "types") || startsWithText(next.bytes(), "types@");
              break;
            default:
              isSkipped = isSame(next.bytes(), AOT_CONDITION);
              break;
          }
          if (!isSkipped && this.conditionMatches(next.bytes(), look)) {
            look.trace(6403, [
              { kind: ArgKind.Bytes, value: field },
              { kind: ArgKind.Bytes, value: next.bytes() },
            ]);
            condition = next.bytes();
            entered.value = withFirstOfEntered(entered.value, condition);
            return target;
          }
          look.trace(6405, [{ kind: ArgKind.Bytes, value: next.bytes() }]);
        }
        look.trace(6416, []);
        return null;
      }
      let rest = x.value;
      const left = rest;
      if (left.length > 0) {
        rest = subarray(left, 1);
        entered.value = { kind: EnteredKind.Targets, value: rest } as Entered;
      }
      const next = left.length > 0 ? left[0] : null;
      if (next === null) {
        look.trace(6275, [
          { kind: ArgKind.Path, value: packageDir },
          { kind: ArgKind.Bytes, value: moduleName },
        ]);
      }
      return next;
    };
    // Outermost first. An explicit stack, because the decoder accepts 10000 levels, which Go
    // handles by growing its stack.
    const entered = pinned(new Vec<Entered>(144));
    for (;;) {
      // Descend to a target that has no nested targets.
      let found: Found;
      for (;;) {
        const x = target;
        let entered2: Entered;
        if (x.kind === JsonKind.Object) {
          const conditions = x.value;
          look.trace(6413, []);
          entered2 = { kind: EnteredKind.Conditions, first: NOTHING, second: conditions.all() };
        } else if (x.kind === JsonKind.Array) {
          const targets = x.value;
          entered2 = { kind: EnteredKind.Targets, value: targets.all() };
        } else {
          found = this.plainExportTarget(packageDir, moduleName, target, subpath, isPattern, key, isImports, look);
          break;
        }
        let inner = entered2;
        const ref = new Ref<Entered>(inner);
        const next = nextTarget(ref);
        inner = ref.value;
        if (next !== null) {
          target = next;
        } else {
          found = { kind: FoundKind.No };
          break;
        }
        entered.push(inner);
      }
      const holds = aotTargets === AotTargets.Only && found.kind === FoundKind.File;
      if (holds && !entered.all().some(item => item.kind === EnteredKind.Conditions && isSame(item.first, AOT_CONDITION))) {
        return { kind: FoundKind.No };
      }
      // Back out to the innermost entry that has another target to try. A result ends the search.
      for (;;) {
        const last = entered.length - 1;
        if (entered.length === 0) return found;
        if (found.kind === FoundKind.No) {
          const item = entered.room[last];
          if (item.kind === EnteredKind.Conditions) {
            const condition = item.first;
            look.trace(6415, [{ kind: ArgKind.Bytes, value: condition }]);
          }
          const ref = new Ref<Entered>(entered.room[last]);
          const next = nextTarget(ref);
          entered.room[last] = ref.value;
          if (next !== null) {
            target = next;
            break;
          }
        } else {
          const x = entered.room[last];
          if (x.kind === EnteredKind.Conditions) {
            const condition = x.first;
            if ((found as Found).kind === FoundKind.File) look.trace(6414, [{ kind: ArgKind.Bytes, value: condition }]);
            look.trace(6416, []);
          }
        }
        if (entered.length > 0) entered.pop();
      }
    }
  }

  /** `loadModuleFromTargetExportOrImport`, for a `target` that's neither an object nor an array. */
  plainExportTarget(
    this: Pinned<Resolver>,
    packageDir: Bytes,
    moduleName: Bytes,
    target: Json,
    subpath: Bytes,
    isPattern: IsPattern,
    key: Bytes,
    isImports: IsImports,
    look: Pinned<Look>,
  ): Found {
    const field = isImportsField(isImports);
    if (target.kind === JsonKind.String) {
      const targetString = target.value;
      const isPattern2 = isPattern === IsPattern.Yes;
      // A subpath can only be appended to a directory.
      if (!isPattern2 && subpath.length !== 0 && !endsWithText(targetString.bytes(), "/")) {
        look.trace(6275, [
          { kind: ArgKind.Path, value: packageDir },
          { kind: ArgKind.Bytes, value: moduleName },
        ]);
        return { kind: FoundKind.No };
      }
      const filled = isPattern2
        ? pinned(replaceOwned(targetString.bytes(), letters("*"), subpath))
        : pinned(concat(targetString.bytes(), subpath));
      if (!startsWithText(targetString.bytes(), "./")) {
        // In `imports` the target may be a module name, which is resolved from the
        // directory of the `package.json`.
        if (isImports === IsImports.Yes && !startsWithText(targetString.bytes(), "../") && !isRootedDiskPath(targetString.bytes())) {
          if (!isSafeToRecurse(init())) {
            look.outcome.isOutOfStack = true;
            return { kind: FoundKind.Blocked };
          }
          if (look.tracer !== null) {
            const name: Arg = { kind: ArgKind.Bytes, value: filled.bytes() };
            const from = pinned(inside(packageDir, NOTHING));
            look.trace(6404, [{ kind: ArgKind.Bytes, value: field }, { kind: ArgKind.Bytes, value: key }, name]);
            look.trace(6086, [name, { kind: ArgKind.Path, value: from.bytes() }]);
          }
          const from = pinned(inside(packageDir, letters("package.json")));
          const found = this.resolveNodeLike(filled.bytes(), from.bytes(), look);
          if (found !== null) return { kind: FoundKind.File, value: found[0] };
          if (found === null && look.outcome.isOutOfStack) return { kind: FoundKind.Blocked };
          return { kind: FoundKind.No };
        }
        look.trace(6275, [
          { kind: ArgKind.Path, value: packageDir },
          { kind: ArgKind.Bytes, value: moduleName },
        ]);
        return { kind: FoundKind.No };
      }
      // `partsAfterFirst`: those after the root, which is empty, and the `.`.
      const path = targetString.bytes();
      const partsBefore = 2 as usize;
      const path2 = normalizeSlashes(path);
      const parts = pinned(getPathComponents(cowDeref_U8s(path2)));
      const all = parts.all();
      let holds = anyFrom(partsBefore, all.length, i => {
        const part = all[i];
        return isText(part, "..") || (part.length === 1 && part[0] === ch(".")) || isText(part, "node_modules");
      });
      if (!holds) {
        const partsBefore = 0 as usize;
        // The target must stay inside the package and outside the packages nested in it.
        const path = normalizeSlashes(subpath);
        const parts = pinned(getPathComponents(cowDeref_U8s(path)));
        const bytess = parts.all();
        holds = anyFrom(partsBefore, bytess.length, i => {
          const part = bytess[i];
          return isText(part, "..") || (part.length === 1 && part[0] === ch(".")) || isText(part, "node_modules");
        });
      }
      if (holds) {
        look.trace(6275, [
          { kind: ArgKind.Path, value: packageDir },
          { kind: ArgKind.Bytes, value: moduleName },
        ]);
        return { kind: FoundKind.No };
      }
      look.trace(6404, [
        { kind: ArgKind.Bytes, value: field },
        { kind: ArgKind.Bytes, value: key },
        { kind: ArgKind.Bytes, value: filled.bytes() },
      ]);
      // `strings.ReplaceAll(resolvedTarget, "*", subpath)`: a `*` in the directory of the
      // package is replaced too.
      let named: Pinned<Buf>;
      if (isPattern2 && containsChar(packageDir, ch("*"))) {
        const resolvedTarget = pinned(inside(packageDir, targetString.bytes()));
        named = join(letters("/"), replaceOwned(resolvedTarget.bytes(), letters("*"), subpath).bytes());
      } else {
        named = join(packageDir, filled.bytes());
      }
      const input = this.inputFileFor(named.bytes(), subpath, packageDir, isImports, look);
      const found = input.kind === FoundKind.No ? foundOf(this.namedFile(named.bytes(), targetString.bytes(), look)) : input;
      let path3: Bytes | null;
      switch (found.kind) {
        case FoundKind.File:
          path3 = found.value.bytes();
          break;
        case FoundKind.Blocked:
          path3 = NOTHING;
          break;
        case FoundKind.No:
          path3 = null;
          break;
      }
      if (path3 !== null) {
        const path = path3;
        this.getPackageId(path, packageDir, this.package(packageDir), look);
      }
      return found;
    }
    if (target.kind === JsonKind.Null) {
      look.trace(6274, [
        { kind: ArgKind.Path, value: packageDir },
        { kind: ArgKind.Bytes, value: moduleName },
      ]);
      return { kind: FoundKind.Blocked };
    }
    look.trace(6275, [
      { kind: ArgKind.Path, value: packageDir },
      { kind: ArgKind.Bytes, value: moduleName },
    ]);
    return { kind: FoundKind.No };
  }

  /**
   * `tryLoadInputFileForPath`: `path`, which the `exports` or the `imports` of the
   * `package.json` in `packageDir` resolve to, may be an output that the project itself emits
   * to `outDir` or `declarationDir`. It is then mapped to the input file it is emitted from.
   * `entry`: the text matched by the `*` of the key, or the text after the key.
   */
  inputFileFor(this: Pinned<Resolver>, path: Bytes, entry: Bytes, packageDir: Bytes, isImports: IsImports, look: Pinned<Look>): Found {
    const options = this.options;
    const isCaseSensitive = this.host.isCaseSensitive();
    if (
      look.asImport ||
      (options.outDir.length === 0 && options.declarationDir.length === 0) ||
      contains(path, letters("/node_modules/")) ||
      (options.hasConfigFile && !containsPath(packageDir, options.baseDir.bytes(), isCaseSensitive))
    ) {
      return { kind: FoundKind.No };
    }
    let rootDir: Bytes;
    if (options.rootDir.length !== 0) {
      rootDir = options.rootDir.bytes();
    } else if (options.hasConfigFile) {
      rootDir = options.baseDir.bytes();
    } else {
      const entry2 = entry.length === 0 ? letters(".") : entry;
      {
        using made = this.ambiguousRoots.lock();
        made.unsynchronizedValue.push([
          isImports === IsImports.Yes,
          this.keep(entry2),
          this.keep(inside(packageDir, letters("package.json")).bytes()),
        ]);
      }
      return { kind: FoundKind.Blocked };
    }
    // `resolutionState.extensions`: all kinds of file, regardless of the kinds this pass of the
    // search requests.
    const look2 = pinned(
      new Look(
        look.tracer,
        look.esm,
        look.import_,
        /* typescript */ true,
        /* declarations */ true,
        /* js */ true,
        this.options.resolveJsonModule,
        look.isConfigLookup,
        look.endingFromConfig,
        look.outcome,
        look.ignoresExports,
        look.allFeatures,
        look.resolvePackageDirectoryOnly,
        look.asRequire,
        look.asImport,
      ),
    );
    const outputDirs = pinned(vecOf([options.declarationDir.bytes()]));
    // `getOutputDirectoriesForBaseDirectory`
    if (!isSame(options.outDir.bytes(), options.declarationDir.bytes())) outputDirs.push(options.outDir.bytes());
    for (const dir of outputDirs.all()) {
      if (dir.length === 0 || !containsPath(dir, path, isCaseSensitive)) continue;
      const from = dir.length + 1;
      const input = pinned(join(rootDir, from <= path.length ? cut(path, from) : NOTHING));
      const outputExtension = knownExtension(input.bytes());
      // `GetPossibleOriginalInputExtensionForExtension`
      let bytess: Lasting<Bytes[]>;
      if (isText(outputExtension, ".mjs") || isText(outputExtension, ".d.mts")) {
        bytess = GET_OUTPUT_EXTENSION_MTS_ETC;
      } else if (isText(outputExtension, ".cjs") || isText(outputExtension, ".d.cts")) {
        bytess = GET_OUTPUT_EXTENSION_CTS_ETC;
      } else if (isText(outputExtension, ".js") || isText(outputExtension, ".json") || isText(outputExtension, ".d.ts")) {
        bytess = INPUT_FILE_FOR_TABLE;
      } else {
        continue;
      }
      const stem = cut(input.room, 0, input.length - outputExtension.length);
      for (const extension of bytess) {
        const candidate = pinned(concat(stem, extension));
        if (this.isFile(candidate.bytes())) {
          const found = this.namedFile(candidate.bytes(), NOTHING, look2);
          if (found !== null) return { kind: FoundKind.File, value: found };
        }
      }
    }
    return { kind: FoundKind.No };
  }

  /** `ResolutionDiagnostics` of all lookups, deduplicated: 2209 2210. */
  resolutionProblems(this: Pinned<Resolver>): Records<Problem> {
    const made = this.ambiguousRoots.lock();
    let roots: Pinned<Vec<[boolean, Bytes, Bytes]>>;
    try {
      roots = vecCopied(made.unsynchronizedValue.all());
    } finally {
      made.drop();
    }
    sharedSort_BoolAndU8sAndU8s(roots.all());
    roots.dedup((x, y) => x[0] === y[0] && isSame(x[1], y[1]) && isSame(x[2], y[2]));
    const all = roots.all();
    const records = pinned(new Records<Problem>());
    records.reserve(all.length);
    for (const item of all) {
      records.push(
        Problem.new(item[0] ? 2210 : 2209, [item[1], cowDeref_U8s(displayedPath(item[2]))], { kind: ConfigLocationKind.Nowhere }),
      );
    }
    return records.moved();
  }

  /** `conditionMatches` against the conditions `GetConditions` returns, which include `types`. */
  conditionMatches(this: Pinned<Resolver>, condition: Bytes, look: Pinned<Look>): boolean {
    const byMode = look.import_ ? letters("import") : letters("require");
    const holds =
      isText(condition, "default") ||
      isSame(condition, byMode) ||
      (isText(condition, "node") && (this.options.resolvesLikeNode || look.allFeatures)) ||
      this.options.customConditions.all().some(x => isSame(x.bytes(), condition));
    return holds || (!look.asImport && (isText(condition, "types") || isApplicableVersionedTypesKey(condition)));
  }

  /** `loadModuleFromImports`: `#name`, through the `imports` of the nearest `package.json`. */
  packageImports(this: Pinned<Resolver>, spec: Bytes, fromDir: Bytes, look: Pinned<Look>): Found {
    if (isText(spec, "#") || (startsWithText(spec, "#/") && this.options.resolvesLikeNode16)) {
      look.trace(6272, [{ kind: ArgKind.Bytes, value: spec }]);
      return { kind: FoundKind.No };
    }
    const packageScopeForPath = this.getPackageScopeForPath(fromDir, look);
    if (packageScopeForPath === null) {
      look.trace(6270, [{ kind: ArgKind.Path, value: fromDir }]);
      return { kind: FoundKind.No };
    }
    const [dir, package_] = packageScopeForPath;
    const json = jsonGet(package_.json, letters("imports"));
    const imports = json !== null ? jsonAsObject(json) : null;
    if (imports === null) {
      look.trace(6273, [{ kind: ArgKind.Path, value: dir }]);
      return { kind: FoundKind.No };
    }
    const found = this.lookupTable(dir, imports, spec, IsImports.Yes, look);
    if (found.kind === FoundKind.No) {
      look.trace(6271, [
        { kind: ArgKind.Bytes, value: spec },
        { kind: ArgKind.Path, value: dir },
      ]);
    }
    return found;
  }
}

/**
 * `guessDirectorySymlink`: the real path of the symlinked directory and the path of the symlink,
 * inferred from a file at `real` that was found at `link`.
 */
function guessDirectoryLink(real: Bytes, link: Bytes, isCaseSensitive: boolean): [Pinned<Buf>, Pinned<Buf>] | null {
  const iterator = stringImmutableSplit(real, letters("/"));
  const a = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) a.push(next);
  const iterator2 = stringImmutableSplit(link, letters("/"));
  const b = pinned(new Vec<Bytes>());
  for (let next = iterator2.iteratorNext(); next !== null; next = iterator2.iteratorNext()) b.push(next);
  // `isNodeModulesOrScopedPackageDirectory`: the symlink is an entry of such a directory, not the
  // directory itself.
  let isDirectory: boolean = false;
  for (;;) {
    const holds =
      a.length >= 2 &&
      b.length >= 2 &&
      holdsFor(a.room[a.length - 2], name => !(isSamePath(name, letters("node_modules"), isCaseSensitive) || startsWithText(name, "@")));
    const holds2 =
      holds &&
      holdsFor(b.room[b.length - 2], name => !(isSamePath(name, letters("node_modules"), isCaseSensitive) || startsWithText(name, "@")));
    if (!(holds2 && isSamePath(a.room[a.length - 1], b.room[b.length - 1], isCaseSensitive))) break;
    if (a.length > 0) a.pop();
    if (b.length > 0) b.pop();
    isDirectory = true;
  }
  if (isDirectory) {
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const item of a.all()) {
      if (!isFirst) buf.push(ch("/"));
      isFirst = false;
      buf.add(item);
    }
    const buf2 = pinned(new Buf());
    let isFirst2 = true;
    for (const item of b.all()) {
      if (!isFirst2) buf2.push(ch("/"));
      isFirst2 = false;
      buf2.add(item);
    }
    return [buf, buf2];
  }
  return null;
}

/** `symlinks.KnownSymlinks` */
class KnownSymlinks implements Value {
  constructor(
    /** The keys of `directories`, without the trailing separator. */
    readonly directories: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    /** `directoriesByRealpath`: `Real` of each directory, with a symlink to it. */
    readonly directoriesByRealpath: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    readonly isCaseSensitive: boolean,
  ) {}

  /** `HasDirectory` */
  hasDirectory(this: Pinned<KnownSymlinks>, symlink: Bytes): boolean {
    const value = cowDeref_U8s(toPath(symlink, this.isCaseSensitive));
    return this.directories.hasBytes(value);
  }

  /** `ProcessResolution`, `SetDirectory`. Both paths are absolute and normalized. */
  processResolution(this: Pinned<KnownSymlinks>, originalPath: Bytes, resolvedFileName: Bytes): void {
    const isCaseSensitive = this.isCaseSensitive;
    const pair = guessDirectoryLink(resolvedFileName, originalPath, isCaseSensitive);
    if (pair === null) return;
    const path = toPath(pair[1].bytes(), isCaseSensitive);
    const symlinkPath: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
    // `ContainsIgnoredPath`
    const isIgnored = PROCESS_RESOLUTION_TABLE.some(x => contains(symlinkPath.bytes(), x));
    if (!isIgnored && this.directories.insert(symlinkPath)) this.directoriesByRealpath.push(pair);
  }
}

/**
 * `GetRelativePathFromDirectory` for two absolute, normalized paths. The result is for display: a
 * `to` with a different root is returned as its `displayedPath`.
 */
export function getRelativePathFromDirectory(fromDirectory: Bytes, to: Bytes, isCaseSensitive: boolean): Buf {
  const fromDirectory2 = displayedPath(fromDirectory);
  const toDisplayedPath = displayedPath(to);
  // `GetPathComponentsRelativeTo`
  const fromComponents = pinned(getPathComponents(cowDeref_U8s(fromDirectory2)));
  const toComponents = pinned(getPathComponents(cowDeref_U8s(toDisplayedPath)));
  const all = fromComponents.all();
  const bytess = toComponents.all();
  const count = Math.min(all.length, bytess.length);
  let count2 = 0;
  for (let item = 0; item < count; item++) {
    const allFrom = all[item];
    const to = bytess[item];
    if (!(isSame(allFrom, to) || ((item === 0 || !isCaseSensitive) && equateStringCaseInsensitive(allFrom, to)))) break;
    count2++;
  }
  if (count2 === 0) return Buf.of(cowDeref_U8s(toDisplayedPath));
  const fromComponentsCount = fromComponents.length - count2;
  const names = pinned(new Vec<Bytes>());
  for (let i = 0; i < fromComponentsCount; i++) names.push(letters(".."));
  for (let i = count2; i < toComponents.length; i++) names.push(toComponents.room[i]);
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const name of names.all()) {
    if (!isFirst) buf.push(ch("/"));
    isFirst = false;
    buf.add(name);
  }
  return buf.moved();
}

/**
 * `GetOutputDeclarationFileNameWorker` for a file that a declaration file is emitted for. `output`: `declarationDir`
 * or `outDir`, then `CommonSourceDirectory` (which doesn't have to contain the file), then
 * `UseCaseSensitiveFileNames`. `null`: the file is emitted next to the source.
 */
export function outputDeclarationFileName(source: Bytes, output: [Bytes, Bytes, boolean] | null): Pinned<Buf> | null {
  if (isDeclarationFileName(source)) return null;
  // `GetDeclarationEmitExtensionForPath`
  const extension = knownExtension(source);
  let extension2: Bytes;
  if (isText(extension, ".ts") || isText(extension, ".tsx") || isText(extension, ".js") || isText(extension, ".jsx")) {
    extension2 = letters(".d.ts");
  } else if (isText(extension, ".mts") || isText(extension, ".mjs")) {
    extension2 = letters(".d.mts");
  } else if (isText(extension, ".cts") || isText(extension, ".cjs")) {
    extension2 = letters(".d.cts");
  } else {
    return null;
  }
  const stem = removeFileExtension(source);
  if (output === null) return concat(stem, extension2);
  const [outputDir, commonSourceDirectory, isCaseSensitive] = output;
  // `getOutputPathWithoutChangingExtension`
  const relative = pinned(getRelativePathFromDirectory(commonSourceDirectory, stem, isCaseSensitive));
  const path = pinned(join(outputDir, relative.bytes()));
  path.add(extension2);
  return path;
}

/** `SupportedDeclarationExtensions`, `SupportedTSImplementationExtensions`, `SupportedJSExtensionsFlat` */
const SUPPORTED_DECLARATION_EXTENSIONS: [Bytes, Bytes, Bytes] = [letters(".d.ts"), letters(".d.cts"), letters(".d.mts")];

/**
 * `GetSupportedExtensions`: `SupportedTSExtensions` or `AllSupportedExtensions`. In each group the
 * first extension has priority.
 */
export function supportedExtensions(options: Pinned<Options>): Lasting<Lasting<Bytes[]>[]> {
  "use inline";
  if (options.allowJs) return SUPPORTED_EXTENSIONS_TS_ETC;
  return SUPPORTED_EXTENSIONS_TABLE_8;
}

/** `FileExtensionIs`: a path that's nothing but the extension doesn't count. */
export function fileExtensionIs(path: Bytes, extension: Bytes): boolean {
  "use inline";
  return path.length > extension.length && resolveEndsWith(path, extension);
}

/** `FileExtensionIsOneOf` */
export function fileExtensionIsOneOf(path: Bytes, extensions: Lasting<Bytes[]>): boolean {
  return extensions.some(x => fileExtensionIs(path, x));
}

/** True if the file name has a TypeScript extension, including the declaration file extensions. */
export function hasTsImplementationExtension(path: Bytes): boolean {
  return fileExtensionIsOneOf(path, HAS_TS_IMPLEMENTATION_EXTENSION_TABLE);
}

/** `TryExtractTSExtension` */
export function tryExtractTsExtension(path: Bytes): Bytes | null {
  let found: Bytes | null = null;
  outer: {
    for (const item of [
      SUPPORTED_DECLARATION_EXTENSIONS[0],
      SUPPORTED_DECLARATION_EXTENSIONS[1],
      SUPPORTED_DECLARATION_EXTENSIONS[2],
    ] as const) {
      if (fileExtensionIs(path, item)) {
        found = item;
        break outer;
      }
    }
    for (const item of [
      SUPPORTED_TS_IMPLEMENTATION_EXTENSIONS[0],
      SUPPORTED_TS_IMPLEMENTATION_EXTENSIONS[1],
      SUPPORTED_TS_IMPLEMENTATION_EXTENSIONS[2],
      SUPPORTED_TS_IMPLEMENTATION_EXTENSIONS[3],
    ] as const) {
      if (fileExtensionIs(path, item)) {
        found = item;
        break outer;
      }
    }
  }
  return found;
}

/** `GetImpliedNodeFormatForFile`, as far as the extension alone determines it. */
export function formatByExtension(path: Bytes): ResolutionMode {
  "use inline";
  if (fileExtensionIsOneOf(path, GET_OUTPUT_EXTENSION_MTS_ETC)) return ResolutionMode.Import;
  if (fileExtensionIsOneOf(path, GET_OUTPUT_EXTENSION_CTS_ETC)) return ResolutionMode.Require;
  return ResolutionMode.None;
}

/**
 * `extensionsToRemove`: the recognized extensions, in the order they are matched against the end
 * of a name.
 */
const KNOWN_EXTENSIONS: Lasting<Bytes[]> = [
  letters(".d.ts"),
  letters(".d.mts"),
  letters(".d.cts"),
  letters(".mjs"),
  letters(".mts"),
  letters(".cjs"),
  letters(".cts"),
  letters(".ts"),
  letters(".js"),
  letters(".tsx"),
  letters(".jsx"),
  letters(".json"),
];

/** `TryGetExtensionFromPath`: the extension of `path`, if it is a recognized one. Empty otherwise. */
export function knownExtension(path: Bytes): Bytes {
  let found: Bytes | null = null;
  for (const item of KNOWN_EXTENSIONS) {
    if (fileExtensionIs(path, item)) {
      found = item;
      break;
    }
  }
  return found ?? NOTHING;
}

/** `RemoveFileExtension` */
export function removeFileExtension(path: Bytes): Bytes {
  "use inline";
  return cut(path, 0, path.length - knownExtension(path).length);
}

/** `GetBaseFileName` */
export function getBaseFileName(path: Bytes): Bytes {
  const normalized = normalizeSlashes(path);
  if (getRootLength(cowDeref_U8s(normalized)) === cowDeref_U8s(normalized).length) return NOTHING;
  const withoutSeparator = stripSuffix(cowDeref_U8s(normalized), "/") ?? cowDeref_U8s(normalized);
  const lastIndex = immutableLastIndexOfChar(withoutSeparator, ch("/"));
  const start = lastIndex !== null ? lastIndex + 1 : 0;
  return cut(path, Math.max(start, getRootLength(withoutSeparator)), withoutSeparator.length);
}

/** `IsDeclarationFileName`: the name ends in `.d.ts`, `.d.mts`, `.d.cts` or `.d.*.ts`. */
export function isDeclarationFileName(path: Bytes): boolean {
  const rootIsOneSlash =
    path.length > 0 && path[0] === ch("/") && !(1 < path.length && holdsFor(path[1], byte => byte === 47 || byte === 92));
  if (!rootIsOneSlash || (path.length > 0 && holdsFor(path[path.length - 1], byte => byte === 47 || byte === 92)))
    return getDeclarationFileExtension(path).length !== 0;
  if (!resolveEndsWith(path, letters("ts"))) return false;
  // The base name is the end of such a path, from its last separator on.
  const all: Lasting<Bytes[]> = [
    SUPPORTED_DECLARATION_EXTENSIONS[0],
    SUPPORTED_DECLARATION_EXTENSIONS[1],
    SUPPORTED_DECLARATION_EXTENSIONS[2],
  ];
  if (all.some(x => resolveEndsWith(path, x))) return true;
  if (!resolveEndsWith(path, letters(".ts"))) return false;
  const x = lastPositionFrom(0, path.length, i => {
    const byte = path[i];
    return byte === 47 || byte === 92;
  });
  return contains(cut(path, x !== null ? x + 1 : 0), letters(".d."));
}

/**
 * `GetDeclarationFileExtension`: for `a.d.b.d.json.ts` it's `.d.b.d.json.ts`, from the first `.d.`
 * on. Empty if `path` isn't a declaration file name.
 */
export function getDeclarationFileExtension(path: Bytes): Bytes {
  const base = getBaseFileName(path);
  let extension: Bytes | null = null;
  for (const item of [
    SUPPORTED_DECLARATION_EXTENSIONS[0],
    SUPPORTED_DECLARATION_EXTENSIONS[1],
    SUPPORTED_DECLARATION_EXTENSIONS[2],
  ] as const) {
    if (endsWith(base, item)) {
      extension = item;
      break;
    }
  }
  if (extension !== null) return extension;
  const index = indexOf(base, letters(".d."));
  if (index !== null && endsWithText(base, ".ts")) return cut(base, index);
  return NOTHING;
}

/**
 * `GetNodeModulePathParts`: the start of the first `/node_modules` in `path`, the index of the `/`
 * after it, and the end of the innermost package directory. Returns `null` if `path` isn't in a
 * package in a `node_modules`.
 */
export function nodeModulePathParts(path: Bytes): [usize, usize, usize] | null {
  let topLevelNodeModules: usize = 0;
  let topLevelPackageName: usize = 0;
  let packageRoot: usize = 0;
  let state = State.BeforeNodeModules;
  let partEnd: usize | null = 0;
  for (;;) {
    const partStart: usize | null = partEnd;
    if (partStart === null) break;
    const from = partStart + 1;
    let x: usize | null;
    if (from <= path.length) {
      const rest = cut(path, from);
      x = indexOfCharUsize(rest, ch("/"));
    } else {
      x = null;
    }
    partEnd = x !== null ? partStart + 1 + x : null;
    const at = partStart + 1;
    const isNodeModules = at < path.length && path[at] === ch("n") && startsWithText(cut(path, partStart), "/node_modules/");
    let state2: State;
    matched: {
      switch (state) {
        case State.BeforeNodeModules:
          if (isNodeModules) {
            topLevelNodeModules = partStart;
            topLevelPackageName = partEnd ?? path.length;
            state2 = State.NodeModules;
            break matched;
          }
          state2 = State.BeforeNodeModules;
          break matched;
        case State.NodeModules: {
          const at = partStart + 1;
          if (at < path.length && path[at] === ch("@")) {
            state2 = State.Scope;
            break matched;
          }
          break;
        }
        case State.Scope:
          break;
        default:
          if (isNodeModules) {
            state2 = State.NodeModules;
            break matched;
          }
          state2 = State.PackageContent;
          break matched;
      }
      packageRoot = partEnd ?? path.length;
      state2 = State.PackageContent;
    }
    state = state2;
  }
  return state === State.Scope || state === State.PackageContent ? [topLevelNodeModules, topLevelPackageName, packageRoot] : null;
}

const enum State {
  BeforeNodeModules,
  NodeModules,
  Scope,
  PackageContent,
}

/** True if the file at `path` is JavaScript, based on its name. */
export function isJavascript(path: Bytes): boolean {
  return fileExtensionIsOneOf(path, IS_JAVASCRIPT_TABLE);
}

const NODE_MODULES: Bytes = bytesOf("/node_modules/");

/** An object or an array whose targets are being searched. */
const enum EnteredKind {
  /** The condition whose target is being searched, and those after it. */
  Conditions,
  Targets,
}
type Entered =
  | { readonly kind: EnteredKind.Conditions; readonly first: Bytes; readonly second: Lasting<[Pinned<Buf>, Json][]> }
  | { readonly kind: EnteredKind.Targets; readonly value: Lasting<Json[]> };

/** `ResolveConfig`. Whatever the lookup caches stays in `session`. */
export function resolveConfig(host: DynHost, session: Pinned<Session>, moduleName: Bytes, containingFile: Bytes): Pinned<Buf> | null {
  const base = pinned(Options.default());
  const options = pinned(
    new Options(
      base.allowsEsModuleMark,
      base.buildsExecutable,
      base.baseDir.moved(),
      base.paths,
      base.pathsBaseDir.moved(),
      base.skipLibCheck,
      base.skipDefaultLibCheck,
      base.noCheck,
      base.keepsTypeErrorsToItself,
      base.keepsComments,
      base.capturesSuggestions,
      base.emitsFirst,
      base.currentDirectory.moved(),
      base.libDir.moved(),
      base.libs.moved(),
      base.noLib,
      base.libReplacement,
      base.traceResolution,
      base.types,
      base.typeRoots,
      base.noResolve,
      base.importsOfSourcesAddNoFile,
      base.customConditions.moved(),
      /* resolvePackageJsonExports */ true,
      /* resolvePackageJsonImports */ true,
      base.rootDirs.moved(),
      base.moduleSuffixes.moved(),
      base.preserveSymlinks,
      base.noUncheckedIndexedAccess,
      base.noPropertyAccessFromIndexSignature,
      base.strictBuiltinIteratorReturn,
      base.exactOptionalPropertyTypes,
      base.experimentalDecorators,
      base.strictNullChecks,
      base.noImplicitAny,
      base.specifiesNoImplicitAny,
      base.strictFunctionTypes,
      base.strictBindCallApply,
      base.useUnknownInCatchVariables,
      base.strictPropertyInitialization,
      base.noImplicitThis,
      base.allowUnreachableCode,
      base.allowUnusedLabels,
      base.noImplicitReturns,
      base.noImplicitOverride,
      base.noFallthroughCasesInSwitch,
      base.noUnusedLocals,
      base.noUnusedParameters,
      base.resolveJsonModule,
      base.noUncheckedSideEffectImports,
      base.retainsDuplicatePackages,
      base.forceConsistentCasingInFileNames,
      base.specifiesLib,
      base.allowJs,
      base.maxNodeModuleJsDepth,
      base.checkJs,
      base.errors.moved(),
      base.problems.moved(),
      base.hasConfigFile,
      base.suppressOutputPathCheck,
      base.outDir.moved(),
      base.rootDir.moved(),
      base.declarationDir.moved(),
      base.referencedOutputs.moved(),
      base.projectFiles,
      base.referencedProjects.moved(),
      base.useCaseSensitiveFileNames,
      base.referencedOptions.moved(),
      base.writesDeclarationFiles,
      base.configPath.moved(),
      base.ownRoots,
      base.rootsReadWhenNamed.moved(),
      base.declarationsOfLastResort.moved(),
      base.typeRootOfLastResort,
      base.namesBunTypesByItself,
      base.takesAotSourcesLast,
      base.ordersFilesAsListed,
      base.fileSpecs.moved(),
      base.includeSpecs.moved(),
      base.isDefaultIncludeSpec,
      base.noEmit,
      base.emitDeclarationOnly,
      base.composite,
      base.writesSourceMaps,
      base.writesDeclarationMaps,
      base.specifiesSourceOrMapRoot,
      base.target,
      base.module,
      /* resolvesLikeNode */ true,
      base.importsNeedNoExtension,
      base.resolvesLikeNode16,
      base.specifiesModuleResolution,
      base.baseUrl.moved(),
      base.isClassic,
      base.forbidsSelfNameReferences,
      base.forbidsSyntheticDefaultImports,
      base.moduleDetection,
      base.files.moved(),
      base.jsxImportSource.moved(),
      base.jsxRuntime.moved(),
      base.jsx,
      base.useDefineForClassFields,
      base.emitStandardClassFields,
      base.reportsDefineForClassFields,
      base.reportsStandardClassFields,
      base.isolatedModules,
      base.isolatedModulesReported,
      base.preserveConstEnums,
      base.verbatimModuleSyntax,
      base.allowImportingTsExtensions,
      base.rewriteRelativeImportExtensions,
      base.allowUmdGlobalAccess,
      base.erasableSyntaxOnly,
      base.isolatedDeclarations,
      base.emitsDeclarations,
      base.noEmitOnError,
      base.removeComments,
      base.isIncremental,
      base.isBuild,
      base.buildInfoFileName.moved(),
      base.noErrorTruncation,
      base.emitDecoratorMetadata,
      base.stripsInternalDeclarations,
      base.importHelpers,
      base.allowArbitraryExtensions,
      base.jsxFactory.moved(),
      base.jsxFragmentFactory.moved(),
      base.reactNamespace.moved(),
    ),
  );
  const resolver = pinned(Resolver.withTables(session, host, options, true));
  const outcome = pinned(Outcome.default());
  const base2 = resolver.look(ResolutionMode.Require, true, outcome);
  const look = pinned(
    new Look(
      base2.tracer,
      base2.esm,
      base2.import_,
      /* typescript */ false,
      /* declarations */ false,
      /* js */ false,
      /* json */ true,
      /* isConfigLookup */ true,
      base2.endingFromConfig,
      base2.outcome,
      base2.ignoresExports,
      base2.allFeatures,
      base2.resolvePackageDirectoryOnly,
      base2.asRequire,
      base2.asImport,
    ),
  );
  return resolver.resolveWith(moduleName, containingFile, look);
}

/**
 * True if `c` is unassigned in Unicode 15, whose tables Go's `unicode` package and `ToUpperJS`
 * use, but has a case mapping in `char`'s tables, which are Unicode 17's.
 */
export function isCasedSinceUnicode16(c: u32): boolean {
  switch (c) {
    case 7305:
    case 7306:
    case 42955:
    case 42956:
    case 42957:
    case 42958:
    case 42959:
    case 42962:
    case 42964:
    case 42970:
    case 42971:
    case 42972:
    case 68944:
    case 68945:
    case 68946:
    case 68947:
    case 68948:
    case 68949:
    case 68950:
    case 68951:
    case 68952:
    case 68953:
    case 68954:
    case 68955:
    case 68956:
    case 68957:
    case 68958:
    case 68959:
    case 68960:
    case 68961:
    case 68962:
    case 68963:
    case 68964:
    case 68965:
    case 68976:
    case 68977:
    case 68978:
    case 68979:
    case 68980:
    case 68981:
    case 68982:
    case 68983:
    case 68984:
    case 68985:
    case 68986:
    case 68987:
    case 68988:
    case 68989:
    case 68990:
    case 68991:
    case 68992:
    case 68993:
    case 68994:
    case 68995:
    case 68996:
    case 68997:
    case 93856:
    case 93857:
    case 93858:
    case 93859:
    case 93860:
    case 93861:
    case 93862:
    case 93863:
    case 93864:
    case 93865:
    case 93866:
    case 93867:
    case 93868:
    case 93869:
    case 93870:
    case 93871:
    case 93872:
    case 93873:
    case 93874:
    case 93875:
    case 93876:
    case 93877:
    case 93878:
    case 93879:
    case 93880:
    case 93883:
    case 93884:
    case 93885:
    case 93886:
    case 93887:
    case 93888:
    case 93889:
    case 93890:
    case 93891:
    case 93892:
    case 93893:
    case 93894:
    case 93895:
    case 93896:
    case 93897:
    case 93898:
    case 93899:
    case 93900:
    case 93901:
    case 93902:
    case 93903:
    case 93904:
    case 93905:
    case 93906:
    case 93907:
      return true;
    default:
      return false;
  }
}

/**
 * Maps every character that `unicode.SimpleFold` reaches from `c` (the ones that differ from it
 * only in case) to the same character.
 */
function simpleFold(c: u32): u32 {
  // `caseOrbit`: the dotted capital `I` and the dotless small `i` don't fold with anything.
  if (c === 304 || c === 305) return c;
  let isUnmapped = isCasedSinceUnicode16(c);
  if (!isUnmapped) {
    const ref: Gc<Ref<Lasting<u32[]>>> = new Ref<Lasting<u32[]>>(toUppercaseChar(c));
    let found: boolean = false;
    for (;;) {
      const left = ref.value;
      if (left.length === 0) break;
      ref.value = subarray(left, 1);
      if (isCasedSinceUnicode16(left[0])) {
        found = true;
        break;
      }
    }
    isUnmapped = found;
  }
  const left = toUppercaseChar(c);
  const all: Lasting<u32[]> = isUnmapped ? [c] : [];
  const vec = pinned(new Vec<u32>());
  for (const item of left) {
    if (isUnmapped) continue;
    vec.push(item);
  }
  vec.add(all);
  let mapped = vec.all();
  const left2 = mapped;
  if (left2.length > 0) mapped = subarray(left2, 1);
  const only = left2.length > 0 ? left2[0] : null;
  const left3 = mapped;
  if (left3.length > 0) mapped = subarray(left3, 1);
  const upper = only !== null && left3.length === 0 ? only : c;
  const isUnmapped2 = isCasedSinceUnicode16(upper);
  const left4 = toLowercaseChar(upper);
  const all2: Lasting<u32[]> = isUnmapped2 ? [upper] : [];
  const vec2 = pinned(new Vec<u32>());
  for (const item of left4) {
    if (isUnmapped2) continue;
    vec2.push(item);
  }
  vec2.add(all2);
  let mapped2 = vec2.all();
  const left5 = mapped2;
  if (left5.length > 0) mapped2 = subarray(left5, 1);
  const only2 = left5.length > 0 ? left5[0] : null;
  const left6 = mapped2;
  if (left6.length > 0) mapped2 = subarray(left6, 1);
  return only2 !== null && left6.length === 0 ? only2 : upper;
}

/** `EquateStringCaseInsensitive`, which is `strings.EqualFold`. */
export function equateStringCaseInsensitive(a: Bytes, b: Bytes): boolean {
  if (isAscii(a) && isAscii(b)) return eqlCaseInsensitiveAsciiCheckLength(a, b);
  const all = pinned(new Vec<u32>());
  for (let next: usize = 0; next < a.length;) {
    const found = charInBytes(a, next);
    next = next + found[1];
    all.push(simpleFold(found[0]));
  }
  const vec = pinned(new Vec<u32>());
  for (let next: usize = 0; next < b.length;) {
    const found = charInBytes(b, next);
    next = next + found[1];
    vec.push(simpleFold(found[0]));
  }
  return isSameList<u32>(all.all(), vec.all(), (x, y) => x === y);
}

/** `ContainsPath` for two absolute, normalized paths: `child` equals `parent` or is inside it. */
export function containsPath(parent: Bytes, child: Bytes, isCaseSensitive: boolean): boolean {
  if (!isCaseSensitive && !(isAscii(parent) && isAscii(child))) {
    const parent2 = pinned(getPathComponents(parent));
    const child2 = pinned(getPathComponents(child));
    if (child2.length < parent2.length) return false;
    const all = parent2.all();
    const bytess = child2.all();
    const count = Math.min(all.length, bytess.length);
    return allFrom(0, count, i => equateStringCaseInsensitive(all[i], bytess[i]));
  }
  if (parent.length > child.length) return false;
  const start = cut(child, 0, parent.length);
  const isSame2 = isCaseSensitive ? isSame(start, parent) : eqIgnoreAsciiCase(start, parent);
  return isSame2 && (child.length === parent.length || endsWithText(parent, "/") || child[parent.length] === ch("/"));
}

/**
 * `IsFalsy` for a value in a `package.json`. No number is falsy, because `v.Value == 0` compares a
 * `float64` in an `any` with an `int`.
 */
function isFalsy(json: Json): boolean {
  if (json.kind === JsonKind.Null || (json.kind === JsonKind.Bool && !json.value)) return true;
  if (json.kind === JsonKind.String) {
    const text = json.value;
    return text.length === 0;
  }
  return false;
}

/** `objectKind` */
export const enum ObjectKind {
  Subpaths,
  Conditions,
  Imports,
  Invalid,
}

/** `initObjectKind`: classifies the keys of an object in `exports` or `imports`. */
export function objectKind(entries: Lasting<[Pinned<Buf>, Json][]>): ObjectKind {
  let seenDot: boolean = false;
  let seenHash: boolean = false;
  let seenOther: boolean = false;
  for (const [key] of entries) {
    if (key.length === 0) continue;
    if (key.length > 0 && key.room[0] === ch(".")) seenDot = true;
    else if (key.length > 0 && key.room[0] === ch("#")) seenHash = true;
    else seenOther = true;
    if (seenOther && (seenDot || seenHash)) return ObjectKind.Invalid;
  }
  if (seenDot) return ObjectKind.Subpaths;
  if (seenHash) return ObjectKind.Imports;
  return ObjectKind.Conditions;
}

/** `JSONValueType.String` */
function jsonType(json: Json): Bytes {
  switch (json.kind) {
    case JsonKind.Null:
      return letters("null");
    case JsonKind.Bool:
      return letters("boolean");
    case JsonKind.Number:
      return letters("number");
    case JsonKind.String:
      return letters("string");
    case JsonKind.Array:
      return letters("array");
    case JsonKind.Object:
      return letters("object");
  }
}

/**
 * `Expected.Value` of the `map[string]string` field `name` of the `package.json` `json`, whether
 * or not it's `Valid`. If it isn't, the last name can appear twice.
 */
function getMapValue(json: Json, name: Bytes): Lasting<[Pinned<Buf>, Json][]> {
  const bufs = jsonAsObject(json);
  const all: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
  let found: Lasting<[Pinned<Buf>, Json][]> | null = null;
  for (const item of all) {
    if (!isSame(item[0].bytes(), name)) continue;
    const bufs = jsonAsObject(item[1]);
    if (bufs !== null) {
      found = bufs;
      break;
    }
  }
  return found !== null ? found : [];
}

/**
 * `validatePackageJSONField`: the field `name` of the `package.json` `json`, if `read` accepts it
 * as a value of the type `expected`.
 */
function validatePackageJsonField<T_>(
  json: Json,
  name: Bytes,
  expected: Bytes,
  read: (a: Json) => T_ | null,
  look: Pinned<Look>,
): T_ | null {
  "use inline";
  const field = jsonGet(json, name);
  const valid = field !== null ? read(field) : null;
  if (valid === null) traceInvalidPackageJsonField(name, expected, field, look);
  return valid;
}

/**
 * Writes what `validatePackageJSONField` logs about the field `name` if it's missing, or if its
 * value `field` isn't of the type `expected`.
 */
function traceInvalidPackageJsonField(name: Bytes, expected: Bytes, field: Json | null, look: Pinned<Look>): void {
  const name2: Arg = { kind: ArgKind.Bytes, value: name };
  if (field !== null) look.trace(6105, [name2, { kind: ArgKind.Bytes, value: expected }, { kind: ArgKind.Bytes, value: jsonType(field) }]);
  look.trace(6100, [name2]);
}

/** `getPackageJSONPathField`: the path that the field `name` of the `package.json` in `dir` names. */
function getPackageJsonPathField(json: Json, name: Bytes, dir: Bytes, look: Pinned<Look>): Pinned<Buf> | null {
  const value = validatePackageJsonField(json, name, letters("string"), jsonAsStr, look);
  if (value === null) return null;
  if (value.length === 0) {
    look.trace(6220, [{ kind: ArgKind.Bytes, value: name }]);
    return null;
  }
  const path = pinned(resolvePath(dir, value));
  look.trace(6101, [
    { kind: ArgKind.Bytes, value: name },
    { kind: ArgKind.Bytes, value },
    { kind: ArgKind.Path, value: path.bytes() },
  ]);
  return path;
}

/**
 * `GetVersionPaths`: finds the first entry of `typesVersions` in the `package.json` `json` whose range contains the
 * compiler's version. Returns the range and the paths, which are an object. `null` means `Exists` is false. It's also
 * false for an entry whose range is the empty string, which ends the search.
 */
function getVersionPaths(json: Json, tracer: Pinned<Records<DiagAndArgs>> | null): [Bytes, Json] | null {
  const typesVersions: Arg = { kind: ArgKind.Bytes, value: letters("typesVersions") };
  const object: Arg = { kind: ArgKind.Bytes, value: letters("object") };
  const field = jsonGet(json, letters("typesVersions"));
  if (field === null) {
    const code = 6100 as u32;
    const all: Lasting<Arg[]> = [typesVersions];
    if (tracer !== null) tracerWrite(tracer, code, all);
    return null;
  }
  const versions = jsonAsObject(field);
  if (versions === null) {
    const code = 6105 as u32;
    const all: Lasting<Arg[]> = [typesVersions, object, { kind: ArgKind.Bytes, value: jsonType(field) }];
    if (tracer !== null) tracerWrite(tracer, code, all);
    return null;
  }
  const code = 6206 as u32;
  const all: Lasting<Arg[]> = [typesVersions];
  const args = all;
  if (tracer !== null) tracerWrite(tracer, code, args);
  for (const [key, value] of versions) {
    const keyRange = tryParseVersionRange(key.bytes());
    if (keyRange === null) {
      const code = 6209 as u32;
      const args: Lasting<Arg[]> = [{ kind: ArgKind.Bytes, value: key.bytes() }];
      if (tracer !== null) tracerWrite(tracer, code, args);
      continue;
    }
    if (!keyRange.test(TYPESCRIPT_VERSION)) continue;
    if (jsonAsObject(value) === null) {
      if (tracer !== null) {
        const name = pinned(concat(letters("typesVersions['"), key.bytes(), letters("']")));
        const code = 6105 as u32;
        const args: Lasting<Arg[]> = [
          { kind: ArgKind.Bytes, value: name.bytes() },
          object,
          { kind: ArgKind.Bytes, value: jsonType(value) },
        ];
        if (tracer !== null) tracerWrite(tracer, code, args);
      }
      return null;
    }
    return key.length !== 0 ? [key.bytes(), value] : null;
  }
  const code2 = 6207 as u32;
  const args2: Lasting<Arg[]> = [{ kind: ArgKind.Bytes, value: VERSION_MAJOR_MINOR }];
  if (tracer !== null) tracerWrite(tracer, code2, args2);
  return null;
}

/**
 * `GetVersionPaths(nil).GetPaths()` of the `package.json` `json`. An entry that isn't an array is skipped, and an
 * element that isn't a string counts as the empty substitution.
 */
export function pathsOfTypesVersions(json: Json): Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>> | null {
  const versionPaths = getVersionPaths(json, null);
  if (versionPaths === null) return null;
  const mapping = versionPaths[1];
  const bufs = jsonAsObject(mapping);
  if (bufs === null) return null;
  const all = pinned(new Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>());
  for (const buf of bufs) {
    const f = ([key, json]: [Pinned<Buf>, Json]): [Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>] | null => {
      const x = pinned(key.clone());
      const array = jsonAsArray(json);
      if (array === null) return null;
      return [x, mappedList<Json, Pinned<Buf>>(array, item => Buf.of(jsonAsStr(item) ?? NOTHING))];
    };
    const bufF = f(buf);
    if (bufF === null) continue;
    all.push(bufF);
  }
  return all;
}

/** The key of `Caches.resolved`. Only the directory of `from` is used. */
function resolutionKey(redirect: u32, spec: Bytes, from: Bytes, mode: ResolutionMode): Buf {
  const all = bytesOf32(redirect);
  const directory = parentDirectory(from);
  let bytes: Bytes;
  switch (mode) {
    case ResolutionMode.None:
      bytes = letters("//0");
      break;
    case ResolutionMode.Import:
      bytes = letters("//1");
      break;
    default:
      bytes = letters("//2");
      break;
  }
  return concat(all, directory, bytes, spec);
}

/**
 * `MatchPatternOrExact`: finds the entry of `table` for `name`. That's an exact match, or else the
 * matching pattern with the longest prefix (the first one on a tie). Returns the pattern, the
 * value and the text matched by the `*`.
 */
export function bestPattern<U>(table: Lasting<[Pinned<Buf>, U][]>, name: Bytes): [Bytes, U, Bytes] | null {
  const ref: Gc<Ref<Lasting<[Pinned<Buf>, U][]>>> = new Ref<Lasting<[Pinned<Buf>, U][]>>(table);
  let found: [Pinned<Buf>, U] | null = null;
  for (;;) {
    const left = ref.value;
    if (left.length === 0) break;
    ref.value = subarray(left, 1);
    const item = left[0];
    if (isSame(item[0].bytes(), name) && !containsChar(item[0].bytes(), ch("*"))) {
      found = item;
      break;
    }
  }
  if (found !== null) {
    const [pattern, exact] = found;
    return [pattern.bytes(), exact, NOTHING];
  }
  let best: [[Bytes, U, Bytes], usize] | null = null;
  for (const [pattern, value] of table) {
    // `TryParsePattern`: with more than one `*` it isn't a pattern.
    const star = indexOfCharUsize(pattern.bytes(), ch("*"));
    if (star === null) continue;
    if (!containsChar(cut(pattern.room, star + 1, pattern.length), ch("*"))) {
      if (best === null || star > best[1]) {
        const matched = matchPattern(pattern.bytes(), name);
        if (matched !== null) best = [[pattern.bytes(), value, matched], star];
      }
    }
  }
  return best !== null ? best[0] : null;
}

/**
 * `ComparePatternKeys`: the key with the longer part before the `*` sorts first, then a key with a
 * `*`, then the longer key.
 */
function comparePatternKeys(a: Bytes, b: Bytes): int {
  const starA = indexOfCharUsize(a, ch("*"));
  const starB = indexOfCharUsize(b, ch("*"));
  const baseA = starA !== null ? starA + 1 : a.length;
  const baseB = starB !== null ? starB + 1 : b.length;
  const x = starA === null;
  const x2 = starB === null;
  const order = orderOf(baseB, baseA);
  const order2 = order !== 0 ? order : bitOf(x) - bitOf(x2);
  return order2 !== 0 ? order2 : orderOf(b.length, a.length);
}

function matchPattern(pattern: Bytes, text: Bytes): Bytes | null {
  const star = indexOfCharUsize(pattern, ch("*"));
  if (star === null) return null;
  const prefix = cut(pattern, 0, star);
  const suffix = cut(pattern, star + 1);
  if (text.length >= prefix.length + suffix.length && startsWith(text, prefix) && endsWith(text, suffix))
    return cut(text, prefix.length, text.length - suffix.length);
  return null;
}

/**
 * `ParseNodeModuleFromPath`: the directory of the package that the file at `path` is in. For a file directly in a
 * scope's directory, that's the scope's directory. For a file directly in `node_modules`, it's `node_modules/` with
 * the slash, which costs `SubModuleName` its first letter.
 */
function parseNodeModuleFromPath(path: Bytes): Bytes | null {
  const lastIndex = lastIndexOf(path, letters("/node_modules/"));
  if (lastIndex === null) return null;
  const at = lastIndex + 14;
  const from = at + 1;
  const rest = from <= path.length ? cut(path, from) : NOTHING;
  const index = indexOfCharUsize(rest, ch("/"));
  let end: usize = index !== null ? at + 1 + index : at;
  if (at < path.length && path[at] === ch("@")) {
    // `moveToNextDirectorySeparatorIfAvailable`
    const from3 = end + 1;
    const rest = from3 <= path.length ? cut(path, from3) : NOTHING;
    const index = indexOfCharUsize(rest, ch("/"));
    end = index !== null ? end + 1 + index : end;
  }
  return cut(path, 0, end);
}

/** `@scope/name/sub/path` is (`@scope/name`, `sub/path`). */
function splitPackageName(spec: Bytes): [Bytes, Bytes] {
  let slash: usize | null = indexOfCharUsize(spec, ch("/"));
  if (startsWithText(spec, "@")) {
    if (slash !== null) {
      const x = indexOfCharUsize(cut(spec, slash + 1), ch("/"));
      slash = x !== null ? slash + 1 + x : null;
    }
  }
  if (slash !== null) return [cut(spec, 0, slash), cut(spec, slash + 1)];
  return [spec, NOTHING];
}

/** `MangleScopedPackageName`: `@scope/name` has its types in `@types/scope__name`. */
export function mangleScoped(name: Bytes): Buf {
  const rest = stripPrefix(name, "@");
  if (rest !== null && containsChar(rest, ch("/"))) return replacen(rest, letters("/"), letters("__"), 1);
  return Buf.of(name);
}

/** `semver.Version`, without `build`. `prerelease` is its identifiers joined by `.`, or empty. */
class Version implements Value {
  constructor(
    readonly major: u32,
    readonly minor: u32,
    readonly patch: u32,
    readonly prerelease: Bytes,
  ) {}

  /** `incrementMajor` */
  incrementMajor(): Version {
    "use inline";
    return new Version((this.major + 1) >>> 0, /* minor */ 0, /* patch */ 0, /* prerelease */ NOTHING);
  }

  /** `incrementMinor` */
  incrementMinor(): Version {
    "use inline";
    return new Version(this.major, (this.minor + 1) >>> 0, /* patch */ 0, /* prerelease */ NOTHING);
  }

  /** `incrementPatch` */
  incrementPatch(): Version {
    "use inline";
    return new Version(this.major, this.minor, (this.patch + 1) >>> 0, /* prerelease */ NOTHING);
  }

  /** `Version.Compare` */
  compare(other: Version): int {
    const order = orderOf(this.major, other.major);
    const order2 = order !== 0 ? order : orderOf(this.minor, other.minor);
    const order3 = order2 !== 0 ? order2 : orderOf(this.patch, other.patch);
    return order3 !== 0 ? order3 : comparePreReleaseIdentifiers(this.prerelease, other.prerelease);
  }
}

/** `typeScriptVersion`: `semver.MustParse(core.Version())` */
const TYPESCRIPT_VERSION: Version = new Version(/* major */ 7, /* minor */ 0, /* patch */ 2, /* prerelease */ NOTHING);

/** `core.Version` */
export const VERSION_C: Bytes = bytesOf("7.0.2");

const VERSION: Bytes = VERSION_C;

/** `core.VersionMajorMinor` */
const VERSION_MAJOR_MINOR: Bytes = bytesOf("7.0");

/** `IsApplicableVersionedTypesKey` */
function namesCondition(target: Json, condition: Bytes): boolean {
  if (!isSafeToRecurse(init())) return false;
  if (target.kind === JsonKind.Object) {
    const conditions = target.value;
    return conditions.all().some(([key, target]) => {
      return isSame(key.bytes(), condition) || namesCondition(target, condition);
    });
  }
  if (target.kind === JsonKind.Array) {
    const targets = target.value;
    return targets.all().some(x => namesCondition(x, condition));
  }
  return false;
}

export function isApplicableVersionedTypesKey(key: Bytes): boolean {
  const text = stripPrefix(key, "types@");
  const versionRange = text !== null ? tryParseVersionRange(text) : null;
  return versionRange !== null && versionRange.test(TYPESCRIPT_VERSION);
}

/** `versionZero` */
const VERSION_ZERO: Version = new Version(/* major */ 0, /* minor */ 0, /* patch */ 0, /* prerelease */ letters("0"));

/** `comparePreReleaseIdentifiers` */
function comparePreReleaseIdentifiers(left: Bytes, right: Bytes): int {
  // A version without a prerelease sorts after the same version with one.
  if (left.length === 0 || right.length === 0) {
    const x = left.length === 0;
    const rightX = right.length === 0;
    return bitOf(x) - bitOf(rightX);
  }
  // `slices.CompareFunc`
  const iterator3 = stringImmutableSplit(left, letters("."));
  const right2 = stringImmutableSplit(right, letters("."));
  const iterator = pinned(iterator3.clone());
  const iterator2 = pinned(right2.clone());
  const all = pinned(new Vec<Bytes>());
  for (let next = iterator2.iteratorNext(); next !== null; next = iterator2.iteratorNext()) all.push(next);
  const bytess = all.all();
  let found: int | null = null;
  let count = 0;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (count >= bytess.length) break;
    const i = count++;
    const preReleaseIdentifier = comparePreReleaseIdentifier(next, bytess[i]);
    if (preReleaseIdentifier !== 0) {
      found = preReleaseIdentifier;
      break;
    }
  }
  if (found !== null) return found;
  let count2 = 0;
  while (iterator3.iteratorNext() !== null) count2++;
  let count3 = 0;
  while (right2.iteratorNext() !== null) count3++;
  return orderOf(count2, count3);
}

/** `comparePreReleaseIdentifier` */
function comparePreReleaseIdentifier(left: Bytes, right: Bytes): int {
  const compareResult = orderOfBytes(left, right);
  if (compareResult === 0) return compareResult;
  const numericIdentifier = isNumericIdentifier(left);
  const rightIsNumericIdentifier = isNumericIdentifier(right);
  if (!numericIdentifier && !rightIsNumericIdentifier) return compareResult;
  if (numericIdentifier && !rightIsNumericIdentifier) return -1;
  if (!numericIdentifier && rightIsNumericIdentifier) return 1;
  const left2 = getUintComponent(left);
  const right2 = getUintComponent(right);
  if (left2 !== null && right2 !== null) return orderOf(left2, right2);
  const order = orderOf(left.length, right.length);
  return order !== 0 ? order : compareResult;
}

/** `numericIdentifierRegExp` */
function isNumericIdentifier(text: Bytes): boolean {
  if (text.length === 1 && text[0] === ch("0")) return true;
  if (text.length >= 1 && text[0] >= ch("1") && text[0] <= ch("9")) {
    const rest = cut(text, 1);
    return rest.every(x => isAsciiDigit(x));
  }
  return false;
}

/** `getUintComponent`. Returns `null` on overflow. */
function getUintComponent(text: Bytes): u32 | null {
  "use inline";
  return orNull(() => parseUnsigned<u32>(text, 10, u32TryFromWide), ThrownParseIntError);
}

/** `comparatorOperator` */
const enum ComparatorOperator {
  LessThan,
  LessThanEqual,
  Equal,
  GreaterThanEqual,
  GreaterThan,
}

/** `versionComparator` */
class VersionComparator implements Value {
  constructor(
    readonly operator: ComparatorOperator,
    readonly operand: Version,
  ) {}
}

/** `semver.VersionRange` */
class VersionRange implements Value {
  constructor(readonly alternatives: Pinned<Vec<Pinned<Vec<VersionComparator>>>>) {}

  /** `VersionRange.Test`. A range without alternatives is `*`. */
  test(version: Version): boolean {
    let holds = this.alternatives.length === 0;
    if (!holds) {
      holds = this.alternatives.all().some(x => {
        return x.all().every(x => testComparator(x, version));
      });
    }
    return holds;
  }
}

/** `testComparator` */
function testComparator(comparator: VersionComparator, version: Version): boolean {
  const cmp = version.compare(comparator.operand);
  switch (comparator.operator) {
    case ComparatorOperator.LessThan:
      return cmp < 0;
    case ComparatorOperator.LessThanEqual:
      return cmp <= 0;
    case ComparatorOperator.Equal:
      return cmp === 0;
    case ComparatorOperator.GreaterThanEqual:
      return cmp >= 0;
    default:
      return cmp > 0;
  }
}

/** `TryParseVersionRange` */
function tryParseVersionRange(text: Bytes): VersionRange | null {
  "use inline";
  const alternatives = parseAlternatives(text);
  if (alternatives === null) return null;
  return new VersionRange(alternatives);
}

/** `strings.TrimSpace` */
function trimSpace(text: Bytes): Bytes {
  "use inline";
  return trimWith(text, a => {
    return isWhitespaceChar(a);
  });
}

/** `parseAlternatives` */
function parseAlternatives(text: Bytes): Pinned<Vec<Pinned<Vec<VersionComparator>>>> | null {
  const alternatives = pinned(new Vec<Pinned<Vec<VersionComparator>>>());
  const iterator = stringImmutableSplit(trimSpace(text), letters("||"));
  for (let range = iterator.iteratorNext(); range !== null; range = iterator.iteratorNext()) {
    const range2 = trimSpace(range);
    if (range2.length === 0) continue;
    const comparators = pinned(new Vec<VersionComparator>(64));
    // `whitespaceRegExp`
    const iterator2 = splitAny(range2, letters(" \t\n\f\r"));
    const simples = pinned(new Vec<Bytes>());
    for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
      if (!isNonEmptyField(next)) continue;
      simples.push(next);
    }
    // `hyphenRegExp`. Anything outside its character classes isn't a valid partial version either.
    if (simples.length === 3 && simples.room[1].length === 1 && simples.room[1][0] === ch("-")) {
      const left = simples.room[0];
      const right = simples.room[2];
      const hyphen = parseHyphen(left, right);
      if (hyphen === null) return null;
      comparators.add(hyphen.all());
    } else {
      for (const simple of simples.all()) {
        // `rangeRegExp`
        const simple2 = trimSpace(simple);
        let count = 0;
        for (const item of simple2) {
          if (!(item === 126 || item === 94 || item === 60 || item === 62 || item === 61)) break;
          count++;
        }
        const operator = cut(simple2, 0, count);
        const partial = cut(simple2, count);
        if (!(
          operator.length === 0 ||
          (operator.length === 1 && operator[0] === ch("~")) ||
          (operator.length === 1 && operator[0] === ch("^")) ||
          (operator.length === 1 && operator[0] === ch("<")) ||
          (operator.length === 1 && operator[0] === ch(">")) ||
          (operator.length === 1 && operator[0] === ch("=")) ||
          isText(operator, "<=") ||
          isText(operator, ">=")
        ))
          return null;
        const comparator = parseComparator(operator, partial);
        if (comparator === null) return null;
        comparators.add(comparator.all());
      }
    }
    alternatives.push(comparators);
  }
  return alternatives;
}

/** `parseHyphen` */
function parseHyphen(left: Bytes, right: Bytes): Pinned<Vec<VersionComparator>> | null {
  const left2 = parsePartial(left);
  if (left2 === null) return null;
  const right2 = parsePartial(right);
  if (right2 === null) return null;
  const comparators = pinned(new Vec<VersionComparator>(64));
  if (!isWildcard(left2.majorStr)) comparators.push(new VersionComparator(ComparatorOperator.GreaterThanEqual, left2.version));
  if (!isWildcard(right2.majorStr)) {
    let operator: ComparatorOperator;
    let operand: Version;
    if (isWildcard(right2.minorStr)) {
      operator = ComparatorOperator.LessThan;
      operand = right2.version.incrementMajor();
    } else if (isWildcard(right2.patchStr)) {
      operator = ComparatorOperator.LessThan;
      operand = right2.version.incrementMinor();
    } else {
      operator = ComparatorOperator.LessThanEqual;
      operand = right2.version;
    }
    comparators.push(new VersionComparator(operator, operand));
  }
  return comparators;
}

/** `partialVersion` */
class PartialVersion implements Value {
  constructor(
    readonly version: Version,
    public majorStr: Bytes,
    readonly minorStr: Bytes,
    readonly patchStr: Bytes,
  ) {}
}

/** `parsePartial` */
function parsePartial(text: Bytes): Pinned<PartialVersion> | null {
  // `partialRegExp`
  // Under `(?i)`, `[a-z]` also matches what folds to a letter: U+017F to `s`, U+212A to `k`.
  const parts = pinned(new SplitN(new Split<u8, Bytes>(text, given => given === ch("."), false), 3));
  const majorStr = parts.next();
  if (majorStr === null) return null;
  const minorStr = parts.next() ?? letters("*");
  const rest = parts.next() ?? letters("*");
  const end = indexOfAny(rest, letters("-+")) ?? rest.length;
  const patchStr = cut(rest, 0, end);
  const qualifier = cut(rest, end);
  const onceChar = splitOnceChar(qualifier, ch("+"));
  let pre: Bytes;
  let build: Bytes | null;
  if (onceChar !== null) {
    const [onceCharPre, onceCharBuild] = onceChar;
    pre = onceCharPre;
    build = onceCharBuild;
  } else {
    pre = qualifier;
    build = null;
  }
  const prerelease: Bytes = 1 <= pre.length ? cut(pre, 1) : NOTHING;
  let holds: boolean =
    (isWildcard(majorStr) || isNumericIdentifier(majorStr)) &&
    (isWildcard(minorStr) || isNumericIdentifier(minorStr)) &&
    (isWildcard(patchStr) || isNumericIdentifier(patchStr));
  if (holds) {
    let preHolds = pre.length === 0;
    if (!preHolds) {
      let holds = prerelease.length !== 0;
      if (holds) {
        let found: boolean = true;
        for (let next: usize = 0; next < prerelease.length;) {
          const char = charInBytes(prerelease, next);
          next = next + char[1];
          const c = char[0];
          if (!(isAsciiAlphanumeric(c) || c === 45 || c === 46 || c === 383 || c === 8490)) {
            found = false;
            break;
          }
        }
        holds = found;
      }
      preHolds = holds;
    }
    holds = preHolds;
  }
  let holds2 = holds;
  if (holds2) {
    if (build !== null) {
      let holds = build.length !== 0;
      if (holds) {
        let found: boolean = true;
        for (let next: usize = 0; next < build.length;) {
          const char = charInBytes(build, next);
          next = next + char[1];
          const c = char[0];
          if (!(isAsciiAlphanumeric(c) || c === 45 || c === 46 || c === 383 || c === 8490)) {
            found = false;
            break;
          }
        }
        holds = found;
      }
      holds2 = holds;
    } else {
      holds2 = true;
    }
  }
  if (!holds2) return null;
  let major: u32 = 0;
  let minor: u32 = 0;
  let patch: u32 = 0;
  if (!isWildcard(majorStr)) {
    const uintComponent = getUintComponent(majorStr);
    if (uintComponent === null) return null;
    major = uintComponent;
    if (!isWildcard(minorStr)) {
      const uintComponent = getUintComponent(minorStr);
      if (uintComponent === null) return null;
      minor = uintComponent;
      if (!isWildcard(patchStr)) {
        const uintComponent = getUintComponent(patchStr);
        if (uintComponent === null) return null;
        patch = uintComponent;
      }
    }
  }
  return new PartialVersion(new Version(major, minor, patch, prerelease), majorStr, minorStr, patchStr);
}

/** `parseComparator`. `operator` is the first group of `rangeRegExp`. */
function parseComparator(operator: Bytes, text: Bytes): Pinned<Vec<VersionComparator>> | null {
  const result = parsePartial(text);
  if (result === null) return null;
  const version = result.version;
  const isMinorWildcard = isWildcard(result.minorStr);
  const isPartial = isMinorWildcard || isWildcard(result.patchStr);
  // A partial `version` covers the versions from `first` up to, but not including, `next`.
  const first = isPartial ? new Version(version.major, version.minor, version.patch, /* prerelease */ letters("0")) : version;
  const next = isMinorWildcard ? version.incrementMajor() : version.incrementMinor();
  if (isWildcard(result.majorStr)) {
    if ((operator.length === 1 && operator[0] === ch("<")) || (operator.length === 1 && operator[0] === ch(">"))) {
      const vec = pinned(new Vec<VersionComparator>(64));
      vec.push(new VersionComparator(ComparatorOperator.LessThan, VERSION_ZERO));
      return vec;
    }
    return new Vec<VersionComparator>(64);
  }
  // `=`, or nothing.
  if (operator.length === 1 && operator[0] === ch("~")) {
    const vec = pinned(new Vec<VersionComparator>(64));
    vec.push(new VersionComparator(ComparatorOperator.GreaterThanEqual, version));
    vec.push(new VersionComparator(ComparatorOperator.LessThan, next));
    return vec;
  }
  if (operator.length === 1 && operator[0] === ch("^")) {
    const secondVersion =
      version.major > 0 || isMinorWildcard
        ? version.incrementMajor()
        : version.minor > 0 || isPartial
          ? version.incrementMinor()
          : version.incrementPatch();
    const vec = pinned(new Vec<VersionComparator>(64));
    vec.push(new VersionComparator(ComparatorOperator.GreaterThanEqual, version));
    vec.push(new VersionComparator(ComparatorOperator.LessThan, secondVersion));
    return vec;
  }
  if (operator.length === 1 && operator[0] === ch("<")) {
    const vec = pinned(new Vec<VersionComparator>(64));
    vec.push(new VersionComparator(ComparatorOperator.LessThan, first));
    return vec;
  }
  if (isText(operator, ">=")) {
    const vec = pinned(new Vec<VersionComparator>(64));
    vec.push(new VersionComparator(ComparatorOperator.GreaterThanEqual, first));
    return vec;
  }
  if (isText(operator, "<=") && isPartial) {
    const vec = pinned(new Vec<VersionComparator>(64));
    vec.push(
      new VersionComparator(ComparatorOperator.LessThan, new Version(next.major, next.minor, next.patch, /* prerelease */ letters("0"))),
    );
    return vec;
  }
  if (operator.length === 1 && operator[0] === ch(">") && isPartial) {
    const vec = pinned(new Vec<VersionComparator>(64));
    vec.push(
      new VersionComparator(
        ComparatorOperator.GreaterThanEqual,
        new Version(next.major, next.minor, next.patch, /* prerelease */ letters("0")),
      ),
    );
    return vec;
  }
  if (isText(operator, "<=")) {
    const vec = pinned(new Vec<VersionComparator>(64));
    vec.push(new VersionComparator(ComparatorOperator.LessThanEqual, version));
    return vec;
  }
  if (operator.length === 1 && operator[0] === ch(">")) {
    const vec = pinned(new Vec<VersionComparator>(64));
    vec.push(new VersionComparator(ComparatorOperator.GreaterThan, version));
    return vec;
  }
  if (isPartial) {
    const vec = pinned(new Vec<VersionComparator>(64));
    vec.push(new VersionComparator(ComparatorOperator.GreaterThanEqual, first));
    vec.push(
      new VersionComparator(ComparatorOperator.LessThan, new Version(next.major, next.minor, next.patch, /* prerelease */ letters("0"))),
    );
    return vec;
  }
  const vec = pinned(new Vec<VersionComparator>(64));
  vec.push(new VersionComparator(ComparatorOperator.Equal, version));
  return vec;
}

/** `isWildcard` */
function isWildcard(text: Bytes): boolean {
  "use inline";
  if (
    (text.length === 1 && text[0] === ch("*")) ||
    (text.length === 1 && text[0] === ch("x")) ||
    (text.length === 1 && text[0] === ch("X"))
  )
    return true;
  return false;
}

export function isNodeCoreModule(spec: Bytes): boolean {
  "use inline";
  return nodecoremodulesContains(stripPrefix(spec, "node:") ?? spec) || prefixednodecoremodulesContains(spec);
}
