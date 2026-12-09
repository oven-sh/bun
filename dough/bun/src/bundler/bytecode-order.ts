"use on demand";
"use among threads";
import { Buf, stripPrefix, trimAscii, zeros } from "../../rust/buf.ts";
import { type Bytes, isAsciiDigit, isAsciiHexDigit, isText, startsWith, startsWithText } from "../../rust/bytes.ts";
import { caught } from "../../rust/core.ts";
import { Formatter } from "../../rust/formatting.ts";
import { addAsUtf8 } from "../../rust/highway.ts";
import { parseU64 } from "../../rust/integers.ts";
import { allFrom } from "../../rust/lists.ts";
import { beginOnce, endOnce } from "../../rust/threads.ts";
import { Vec, mappedList, only, pinned } from "../../rust/vec.ts";
import { isUtf8 } from "../../simd/utf8.ts";
import { Relaxed, addressOfElement, catchUp, ch, latin1, letters, load32, subarray, u64 } from "dough";
import { IS_MAC } from "../bun-core/env.ts";
import { BUN_BYTECODE_ORDER_NAMES_OUT } from "../bun-core/env-var.ts";
import { Destination, printTintedTo } from "../bun-core/output.ts";
import { split } from "../bun-core/string/immutable.ts";
import { fdCwd, zStrFromSliceWithNul } from "../bun-core/util.ts";
import { ThrownU8sAndSysErrorError } from "./records.ts";
import { type AutoHashContext, HashMap, OfAutoHashContext22, autoHashContextCtxEql_U64 } from "../collections/zig-hash-map.ts";
import { filled6U32 } from "../common/members.ts";
import { DECODED_TABLE, DECODED_TABLE_2 } from "../common/tables.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { FunctionIdentities, type FunctionIdentity, Text } from "../js-parser/function-identities.ts";
import { flush } from "../model/core/output.ts";
import { getThreadCount, getenvZ } from "../model/core/util.ts";
import { LINKED_BYTECODE_REGION_COUNT } from "../resolver/standalone-module-graph.ts";
import { SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import { RDONLY, TAG_read } from "../sys/index.ts";

/** A text an executable has bytecode for. */
export const enum NamedKind {
  /** As it is embedded in the executable. `chunkPaths`: every chunk's path as the texts import it, sorted. */
  Chunk,
  /** Its source as the builtins section has it. */
  InternalModule,
}
export type Named =
  | { readonly kind: NamedKind.Chunk; readonly text: Bytes; readonly isEsm: boolean; readonly chunkPaths: Lasting<Bytes[]> }
  | { readonly kind: NamedKind.InternalModule; readonly value: Bytes };

/** `null`: it does not parse, and its code has no names. */
export function namedNames(self: Named): FunctionIdentities | null {
  if (self.kind === NamedKind.Chunk) {
    const { text, isEsm } = self;
    const chunkPaths = self.chunkPaths;
    return FunctionIdentities.ofText(text, isEsm ? Text.Module : Text.Script, chunkPaths);
  }
  const source = self.value;
  return FunctionIdentities.ofText(source, Text.Builtin, []);
}

/**
 * An order file's first line. Its names are the walker's (`FunctionIdentities`) of the Bun that built the executable
 * that recorded it: a change to what a name is a hash of changes this, and older files are told to be recorded again.
 */
const VERSION: string = "v3";

/** `BUN_BYTECODE_ORDER_NAMES_OUT`, where `bun:internal-for-testing` is: a debug build, or the tests' environment. */
export function namesOut(): Bytes | null {
  const isForTests =
    IS_MAC ||
    (getenvZ(zStrFromSliceWithNul(letters("BUN_GARBAGE_COLLECTOR_LEVEL\u0000"))) !== null &&
      getenvZ(zStrFromSliceWithNul(letters("BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING\u0000"))) !== null);
  const bytes = isForTests ? BUN_BYTECODE_ORDER_NAMES_OUT.getNotEmpty() : undefined;
  return bytes !== undefined ? bytes : null;
}

/** `BUN_BYTECODE_ORDER_NAMES_OUT`: what the code `key` is the path of is called. */
export function writeNamesOf(out: Pinned<Buf>, key: Bytes, names: FunctionIdentities | null): void {
  "use inline";
  out.addShort(0x2023n, 2);
  addAsUtf8(out, key);
  out.push(10);
  if (names !== null) writeNames(out, names);
}

export function writeNames(out: Pinned<Buf>, names: FunctionIdentities): void {
  const module = names.module;
  if (module !== null) {
    const how = Formatter.with(1761607712, 16, null);
    out.addShort(0x204dn, 2);
    out.addText(how.number(module.toString(16), "0x"));
    out.push(10);
  }
  for (const function_ of names.functions.all()) {
    const how = Formatter.with(1761607712, 16, null);
    out.addDigits(function_.start);
    out.push(32);
    out.addDigits(function_.kind);
    out.push(32);
    out.addText(how.number(function_.identity.toString(16), "0x"));
    out.push(10);
  }
}

/**
 * In a build and at the exit of the run that records alike: on threads of their own (the process's pool may never
 * get to it at exit), or on this one if there are none to be had.
 */
export function namesOfAll(texts: Lasting<Named[]>): Vec<FunctionIdentities | null> {
  const names2 = mappedList<Named, FunctionIdentities | null | undefined>(texts, item => undefined);
  const next = only<usize>(0);
  const threads = Math.min(getThreadCount(), 8);
  const end = Math.min(threads, texts.length);
  for (let i = 0; i < end; i++) {
    for (;;) {
      let was: usize = next[0];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(next, 0, was, was + 1);
        isDone = old === was;
        was = old;
      }
      if (was >= texts.length) break;
      const text = texts[was];
      const given = namedNames(text);
      let isSet = false;
      const turn = beginOnce(addressOfElement(names2.room, was));
      try {
        if (names2.room[was] === undefined) {
          names2.room[was] = given;
          isSet = true;
        }
      } finally {
        endOnce(turn);
      }
    }
    const spawned: true | null = true as true | null;
    if (spawned === null) break;
  }
  if (texts.length !== 0) {
    const functionIdentitiess = names2.all();
    let found: boolean = true;
    for (let i = 0; i < functionIdentitiess.length; i++) {
      const isSet = functionIdentitiess[i] !== undefined;
      catchUp();
      if (isSet) {
        found = false;
        break;
      }
    }
    if (found) {
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}warn${c.r}${c.d}:${c.r} no thread could be started to name the code of a bytecode order file: it is named on this one, which may have less stack\n`,
      );
      flush();
    }
  }
  for (;;) {
    let was: usize = next[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(next, 0, was, was + 1);
      isDone = old === was;
      was = old;
    }
    if (was >= texts.length) break;
    const text = texts[was];
    const given = namedNames(text);
    let isSet = false;
    const turn = beginOnce(addressOfElement(names2.room, was));
    try {
      if (names2.room[was] === undefined) {
        names2.room[was] = given;
        isSet = true;
      }
    } finally {
      endOnce(turn);
    }
  }
  const functionIdentitiess = names2.all();
  const vec = pinned(new Vec<FunctionIdentities | null>());
  vec.reserve(functionIdentitiess.length);
  for (const item of functionIdentitiess) vec.push(item !== undefined ? item : null);
  return vec.moved();
}

/** What a link ends with. */
export class LinkedPayload implements Value {
  constructor(
    readonly payload: Inline<Pinned<Buf>>,
    /** Each module's cache entry. */
    readonly entryOffsets: Inline<Pinned<Vec<u32>>>,
    readonly regionEnds: Inline<Lasting<u32[]>, 6>,
    /** How many of the order files' hot functions name a function of the link, and how many functions went to HOT. */
    readonly namedHotFunctions: u32,
    readonly placedHotFunctions: u32,
    /** How many functions of modules that have names have none. */
    readonly functionsWithoutName: u32,
  ) {}
}

/**
 * `Bun.BytecodeOrderNamesRef`. A text that did not parse has no names: its functions are laid out as code no order
 * file knows, and counted (`JSC.BytecodeLinkEncoder::Result.functionsWithoutName`).
 */
export class CodeNamesRef implements Value {
  static from(names: FunctionIdentities | null): CodeNamesRef {
    "use inline";
    // Not a name (`JSC.isValidOrderHash`).
    const functions: Lasting<Pinned<FunctionIdentity>[]> = names !== null ? names.functions.all() : [];
    return new CodeNamesRef();
  }
}

/** Why a file has nothing for the build. */
export const enum Unusable {
  /** It does not start with a version line. */
  NotAnOrderFile,
  /** Another version's names are names of something else. */
  OtherVersion,
  /** It lists nothing. */
  Empty,
  /** The run that wrote it could not name the program's code (`NOT_RECORDED`). */
  NotRecorded,
  Utf16,
}

/** What a run that has nothing to list writes after the version line, over whatever the path held before. */
const NOT_RECORDED: string = "# not recorded";

export function unusableWhy(self: Unusable): string {
  switch (self) {
    case Unusable.NotAnOrderFile:
      return "is not a bytecode order file";
    case Unusable.OtherVersion:
      return "was recorded by another version of Bun: record it again";
    case Unusable.Empty:
      return "lists nothing";
    case Unusable.NotRecorded:
      return "was written by a run that recorded nothing: see what that run printed";
    default:
      return "is UTF-16: write it as UTF-8";
  }
}

export class BytecodeOrder implements Value {
  constructor(
    readonly hotFunctions: Pinned<Vec<u64>>,
    /** With `hotFunctions`, every function the recorded build had: one of this build in neither is new or changed. */
    readonly knownFunctions: Pinned<Vec<u64>>,
    readonly hotStrings: Pinned<Vec<u64>>,
    readonly evaluatedModules: Pinned<Vec<u64>>,
    readonly notEvaluatedModules: Pinned<Vec<u64>>,
  ) {}

  static default(): BytecodeOrder {
    "use inline";
    return new BytecodeOrder(
      /* hotFunctions */ new Vec<u64>(),
      /* knownFunctions */ new Vec<u64>(),
      /* hotStrings */ new Vec<u64>(),
      /* evaluatedModules */ new Vec<u64>(),
      /* notEvaluatedModules */ new Vec<u64>(),
    );
  }

  /**
   * `paths`: one or more order files, most important first (one per entry point of the application, say); they
   * are merged (`merge`). Each is read once, front to back, so a pipe will do. `Ok`: the order, `null` if no file has
   * any hints (so the link is laid out as without one), and the files that have none (empty, another format, nothing
   * but unknown lines). `Err`: the file that cannot be read.
   */
  static load(paths: Lasting<Bytes[]>): [BytecodeOrder | null, Pinned<Vec<[Bytes, Unusable]>>] {
    const profiles = pinned(new Vec<BytecodeOrder>());
    const withoutHints = pinned(new Vec<[Bytes, Unusable]>());
    for (const path of paths) {
      let profile: BytecodeOrder | ThrownUnusable;
      try {
        using file = pinned(File.openat(fdCwd(), path, RDONLY, 0));
        if (file.getEndPos() > MAX_FILE_SIZE) throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.EFBIG, TAG_read));
        // A pipe has no size to check up front.
        const text = pinned(new Buf());
        const chunk = zeros(65536);
        for (;;) {
          const read = file.read(chunk);
          if (read === 0) break;
          if (text.length + read > MAX_FILE_SIZE) throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.EFBIG, TAG_read));
          text.add(chunk.subarray(0, read));
        }
        const result2 = caught(() => BytecodeOrder.parse(text.bytes()), ThrownUnusable);
        profile = result2;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownU8sAndSysErrorError([path, e.error]);
      }
      if (!(profile instanceof ThrownUnusable)) {
        profiles.push(profile);
      } else {
        const why = profile.error;
        withoutHints.push([path, why]);
      }
    }
    const order = BytecodeOrder.merge(profiles.all());
    return [!order.isEmpty() ? order : null, withoutHints];
  }

  /**
   * Deterministic in the files and their order: the first file's functions as it lists them, then the ones the
   * second adds, in its order, and so on (strings likewise). Measured on a large program with an interactive and a
   * one-shot way of starting, this costs the first way next to nothing, where grouping what the files share in
   * front made its startup read the functions it only needs later. A module is evaluated if any file says so.
   */
  static merge(profiles: Lasting<BytecodeOrder[]>): BytecodeOrder {
    // The encoder drops the ones some profile evaluated.
    const hotFunctions = pinned(mergeRanked(mappedList<BytecodeOrder, Lasting<u64[]>>(profiles, item => item.hotFunctions.all())));
    const knownFunctions = pinned(mergeRanked(mappedList<BytecodeOrder, Lasting<u64[]>>(profiles, item => item.knownFunctions.all())));
    const hotStrings = pinned(mergeRanked(mappedList<BytecodeOrder, Lasting<u64[]>>(profiles, item => item.hotStrings.all())));
    const lists = mappedList<BytecodeOrder, Lasting<u64[]>>(profiles, item => item.evaluatedModules.all());
    return new BytecodeOrder(
      hotFunctions,
      knownFunctions,
      hotStrings,
      /* evaluatedModules */ pinned(mergeRanked(lists)),
      mergeRanked(mappedList<BytecodeOrder, Lasting<u64[]>>(profiles, item => item.notEvaluatedModules.all())),
    );
  }

  isEmpty(): boolean {
    "use inline";
    return (
      this.hotFunctions.length === 0 &&
      this.knownFunctions.length === 0 &&
      this.hotStrings.length === 0 &&
      this.evaluatedModules.length === 0 &&
      this.notEvaluatedModules.length === 0
    );
  }

  static parse(text: Bytes): BytecodeOrder {
    const order = BytecodeOrder.default();
    if (startsWith(text, DECODED_TABLE_2) || startsWith(text, DECODED_TABLE)) throw new ThrownUnusable(Unusable.Utf16);
    const text2 = stripPrefix(text, "\xef\xbb\xbf") ?? text;
    const iterator = split(text2, letters("\n"));
    const all = pinned(new Vec<Bytes>());
    let skips = true;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      const line = trimAscii(next);
      if (skips && (line.length === 0 || startsWithText(line, "#"))) continue;
      skips = false;
      all.push(line);
    }
    let lines = all.all();
    const left = lines;
    if (left.length > 0) lines = subarray(left, 1);
    if (!(left.length > 0 && isText(left[0], VERSION))) {
      if (left.length > 0 && left[0].length >= 1 && left[0][0] === ch("v")) {
        const version = left[0].subarray(1);
        if (version.length !== 0 && version.every(x => isAsciiDigit(x))) throw new ThrownUnusable(Unusable.OtherVersion);
      }
      throw new ThrownUnusable(Unusable.NotAnOrderFile);
    }
    for (const line of lines) {
      const line2 = trimAscii(line);
      if (!(line2.length >= 2 && line2[1] === ch(" "))) continue;
      const kind = line2[0];
      const digits = line2.subarray(2);
      if (digits.length !== 16) continue;
      // An order file's hashes never have the top two values: they are JSC's hash-table sentinels.
      let x: string | null;
      if (isUtf8(digits)) {
        const digits2 = latin1(digits);
        x = allFrom(0, digits2.length, i => isAsciiHexDigit(digits2.charCodeAt(i))) ? latin1(digits) : null;
      } else {
        x = null;
      }
      const hash = x !== null ? parseU64(x, 16) : null;
      if (!(hash !== null && hash < 0xfffffffffffffffen)) continue;
      switch (kind) {
        case ch("F"):
          order.hotFunctions.push(hash);
          break;
        case ch("K"):
          order.knownFunctions.push(hash);
          break;
        case ch("S"):
          order.hotStrings.push(hash);
          break;
        case ch("M"):
          order.evaluatedModules.push(hash);
          break;
        case ch("N"):
          order.notEvaluatedModules.push(hash);
          break;
      }
    }
    if (order.isEmpty()) {
      const iterator = split(text2, letters("\n"));
      let found: boolean = false;
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (startsWithText(next, NOT_RECORDED)) {
          found = true;
          break;
        }
      }
      throw new ThrownUnusable(found ? Unusable.NotRecorded : Unusable.Empty);
    }
    return order;
  }
}

const MAX_FILE_SIZE: usize = 64 * 0x400 * 0x400;

function mergeRanked(lists: Pinned<Vec<Lasting<u64[]>>>): Vec<u64> {
  const seen = pinned(HashMap.default2<u64, true, AutoHashContext, typeof OfAutoHashContext22>(OfAutoHashContext22));
  const all = lists.all();
  const vec = pinned(new Vec<u64>());
  for (const part of all) {
    for (const item of part) {
      if (seen.insertTrue(item, true, autoHashContextCtxEql_U64) !== null) continue;
      vec.push(item);
    }
  }
  return vec.moved();
}

/** How many regions a linked payload has. */
export const REGION_COUNT: usize = LINKED_BYTECODE_REGION_COUNT;

/** A `BytecodePayload` output file is the payload followed by where each of its regions ends. */
export function payloadFile(payload: Pinned<Buf>, regionEnds: Lasting<u32[]>): Bytes {
  "use inline";
  for (const end of regionEnds) payload.add32(end);
  return payload.bytes();
}

/** The payload and its region ends out of a `BytecodePayload` output file. */
export function splitPayloadFile(file: Bytes): [Bytes, Lasting<u32[]>] {
  const at = file.length - REGION_COUNT * 4;
  const payload = file.subarray(0, at);
  const tail = file.subarray(at);
  const regionEnds = filled6U32(0);
  const count = Math.trunc(tail.length / 4);
  const count2 = Math.min(6, count);
  for (let i = 0; i < count2; i++) {
    const bytes = tail.subarray(i * 4, (i + 1) * 4);
    regionEnds[i] = load32(bytes, 0);
  }
  return [payload, regionEnds.slice()];
}

class ThrownUnusable {
  constructor(readonly error: Unusable) {}
}
