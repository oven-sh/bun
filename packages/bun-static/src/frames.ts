// The table by which frames.h turns return addresses into the frames of a stack trace.

import type { Class } from "./infer";
import { hasDirective } from "./lower";
import { isConstructor } from "./open/lower";
import { lastUpTo, lineStarts, type Origin, type Origins } from "./origins";
import { ACTIONS, CALLBACK, frameName, NEW, NOWHERE, placeAt, positionOf } from "./places";
import { RUNTIME } from "./runtime";
import { isCoroutine, type Fn } from "./scope";
import type { Snapshot } from "./snapshot";
import { LiveTable, packLive, readUnlinked, zigzag, type Unlinked } from "./stale";
import type { SystemLibrary } from "./system";
import { isSite } from "./words";

/** As in frames.h. */
export const [MODULE, CONSTRUCTS, BUILTIN, WRITTEN_IN_JS, MAKES_TRACE, UNSEEN, ACCESSOR, DERIVED, RESUMES, TRACKED] = [
  1, 2, 4, 8, 16, 32, 64, 128, 256, 512,
];
const [OF_SYSTEM, STANDS_FOR_NEW, SERVES_ENGINE, REFUSES, SHOWS_HEIRS] = [4096, 8192, 16384, 32768, 65536];
const [GENERATES, BORROWS_NAME, SEEKS_HTTPS, IGNORES_ADDED_NAMES] = [131072, 262144, 524288, 1048576];
/**
 * The files of runtime/system that do not see the names which a program adds to Object.prototype. See static_tier/replaced.h.
 * One that takes a dictionary of Web IDL or stands for Bun's JavaScript does not belong here, since those do inherit in Bun.
 */
export const FILES_WITHOUT_ADDED_NAMES = new Set(
  `acceptors addresses adoption answers backlogs bodies body bunfile certificates channels compression connections
  contents contexts copies datagrams diff drain endpoints enginebodies errors exchange exchanges fetch files
  firstSettings frames handles handshake headers heads http http2-fields inflow localfetch loop movedserver peers pipes
  records repetitions responses routes serve servers serving sessions sinks sockets spawn stats terminal tls tlsFiles
  tlsOptions upgrades uploads watchers websocket writes ws zlib`
    .split(/\s+/)
    .map(name => "internal:system/" + name),
);
const ROLES = new Map([
  ["awaitEngine", SERVES_ENGINE],
  ["complain", REFUSES],
  ["errorAbout", REFUSES],
]);
export interface FrameOwner {
  /** Where it was last written. */
  record?: { table: FrameTable; file: string; at: number };
  name: string;
  /** What the build has called it instead. */
  given?: string;
  /** Of a built-in. */
  file?: string;
  flags: number;
  /** Where its source ends, by which a function object is known to have this code. */
  end: number;
  /** The address of its only function object. With TRACKED, of a word that says where in its frame that is. */
  callee?: number;
}
export type Frame = [owner: FrameOwner, place: number];

const CALLS_PER_BLOCK = 32;
/** As builtins.h marks them. */
export const SHORTCUT_FRAMES = `forEach some every find findIndex findLast findLastIndex map filter reduce Promise
  from groupBy replace replaceAll`
  .split(/\s+/)
  .map((name): Frame => [
    {
      name,
      flags: BUILTIN | (name.startsWith("replace") ? 0 : WRITTEN_IN_JS) | (name === "Promise" ? CONSTRUCTS : 0),
      end: 0,
    },
    placeAt(0, CALLBACK),
  ]);
SHORTCUT_FRAMES.push([{ name: "emit", file: "node:events", flags: BUILTIN, end: 0 }, placeAt(0, CALLBACK)]);
/** The number of a frame that is never shown. See parts/tails.ts. */
export const NO_TAIL_CALL = SHORTCUT_FRAMES.push([{ name: "", flags: UNSEEN | BUILTIN, end: 0 }, placeAt(0)]);
SHORTCUT_FRAMES.push(
  [{ name: "construct", flags: BUILTIN | STANDS_FOR_NEW, end: 0 }, placeAt(0, NEW)],
  [{ name: "sort", flags: BUILTIN, end: 0 }, placeAt(0, CALLBACK)],
  [{ name: "toSorted", flags: BUILTIN, end: 0 }, placeAt(0, CALLBACK)],
  [{ name: "reduceRight", flags: BUILTIN | WRITTEN_IN_JS, end: 0 }, placeAt(0, CALLBACK)],
);
const ADDED = "internal:system";
const TICKS: FrameOwner = { name: "processTicksAndRejections", flags: BUILTIN | WRITTEN_IN_JS, end: 0 };
const IN_JAVASCRIPT =
  /^(forEach|map|filter|some|every|find\w*|reduce\w*|flatMap|at|from|fromAsync|fromEntries|groupBy|try|Promise)$/;

/** The engine shows a built-in that the program has called, but not what that uses. */
function builtinOwner(f: Function | undefined, { realm, paths }: Snapshot): FrameOwner {
  const name = (paths.has(f) && f!.name) || "";
  // It leaves these by a tail call, or has an instruction for them.
  const isPassing = f === realm.Function.prototype.call || /^(callWith|apply|flatMap|Array|)$/.test(name);
  if (isPassing) return { name: "", flags: UNSEEN, end: 0 };
  const makesTrace = f === realm.Error || realm.Error.isPrototypeOf(f) || name === "captureStackTrace";
  const isInJavaScript =
    IN_JAVASCRIPT.test(name) || (/^(get|has|deleteProperty)$/.test(name) && f === realm.Reflect[name]);
  const flags = isInJavaScript ? WRITTEN_IN_JS : makesTrace ? MAKES_TRACE : /^[gs]et /.test(name) ? ACCESSOR : 0;
  const [home] = paths.get(f) as string[];
  return {
    name: name.replace(/^[gs]et /, ""),
    flags:
      BUILTIN |
      flags |
      (realm.Error.isPrototypeOf(f) ? SHOWS_HEIRS : 0) |
      (name === "Promise" ? CONSTRUCTS : name === "construct" ? STANDS_FOR_NEW : 0),
    end: 0,
    file: home === "node:events" ? home : "",
  };
}
export function ownerOfCode({ code, singleton }: Class, snapshot: Snapshot): FrameOwner {
  const { fn, root } = code!;
  if (fn.prelude && hasDirective(fn, "use frame")) {
    const name = fn.node.parent.key ? fn.name : "";
    return { name, flags: BUILTIN | (name ? 0 : MODULE), end: 0 };
  }
  if (fn.prelude && ROLES.has(fn.name)) return { name: "", flags: UNSEEN | ROLES.get(fn.name)!, end: 0 };
  if (fn.prelude) return builtinOwner((root.fn === fn && (root.native ?? singleton)) as Function, snapshot);
  // It only starts the parts, and is not in their source.
  if (snapshot.parts) return { name: "", flags: UNSEEN, end: 0 };
  const owner = ownerOf(fn);
  // The build may have renamed it.
  for (const key of typeof singleton === "function" ? ["displayName", "name"] : []) {
    const name = Object.getOwnPropertyDescriptor(singleton, key)?.value;
    if (name && typeof name === "string" && name.replace(/^([gs]et )?#?/, "") !== fn.name) owner.given = name;
  }
  return owner;
}
export function ownerOf(fn: Fn): FrameOwner {
  const name = frameName(fn);
  const borrowsName = name && !fn.node.id && !fn.node.parent?.method && fn.node.parent?.type !== "MethodDefinition";
  const flags =
    (name === undefined ? MODULE : fn.isDissolved || isConstructor(fn) ? CONSTRUCTS : 0) |
    (fn.classNode?.superClass ? DERIVED : 0) |
    (fn.node.async && isCoroutine(fn)
      ? RESUMES | (fn.node.generator ? GENERATES : borrowsName ? BORROWS_NAME : 0)
      : 0) |
    (/^[gs]et$/.test(fn.node.parent?.kind) ? ACCESSOR : 0);
  return { name: name ?? "", flags, end: name === undefined ? 0 : (fn.classNode ?? fn.node).end };
}

class Writer {
  bytes = Buffer.alloc(1 << 12);
  length = 0;
  #reserve(count: number) {
    if (this.length + count > this.bytes.length) this.bytes = Buffer.concat([this.bytes], 2 * (this.length + count));
  }
  number(n: number) {
    for (this.#reserve(5); n > 127; n >>>= 7) this.bytes[this.length++] = n | 128;
    this.bytes[this.length++] = n;
  }
  text(text: string) {
    const at = this.length;
    this.number(Buffer.byteLength(text));
    this.#reserve(3 * text.length);
    this.length += this.bytes.write(text, this.length);
    return at;
  }
}

export class FrameTable {
  #calls = new Writer();
  #owners = new Writer();
  #firstKeys: number[] = [];
  #blocks: number[] = [];
  #count = 0;
  #last = { key: -1, owner: 0, line: 0 };
  #files = new Map<string, number>();
  #find: (position: number) => Origin | null;
  #systemFiles: Set<string>;
  /** At each of these addresses, code of the next of the three kinds of readers starts. */
  #borders: number[] = [];
  #commonJS: Set<string>;
  /** Where the source looks for a frame of node:https. See seeks_https in frames.h. */
  #searches: number[] = [];

  constructor(source: string, origins: Origins, system?: SystemLibrary) {
    const find = origins.finder(source, system?.source.length);
    const lastLines = system?.files.map(([line]) => line) ?? [];
    let [starts, covered] = [[0], 0];
    this.#commonJS = origins.commonJS;
    for (let at = -1; (at = source.indexOf("node:https:", at + 1)) >= 0;) this.#searches.push(at);
    this.#systemFiles = new Set(system?.files.flatMap(([, name, isOwn]) => (isOwn ? name : []))).add(ADDED);
    // Of the bundler's helpers, Bun's loader has this one too.
    const decorates = /^var __decorateElement = [^]*?^\}/dm.exec(source)?.indices![0];
    this.#find = position => {
      const origin = find(position);
      if (origin === null && decorates && decorates[0] < position && position < decorates[1])
        return { file: "bun:wrap", line: 1, column: position - decorates[0] };
      if (origin !== undefined) return origin;
      if (position >= covered) starts = lineStarts(source.slice(0, (covered = 2 * position + 2)));
      const line = lastUpTo(starts, position);
      const before = lastUpTo(lastLines, line);
      const file = system?.files[before + 1]?.[1] ?? (system ? ADDED : "internal:static");
      return { file, line: line + 1 - (lastLines[before] ?? 0), column: position - starts[line] + 1 };
    };
    this.add(0, [[TICKS, placeAt(0)]]);
  }
  addShortcuts() {
    SHORTCUT_FRAMES.forEach((frame, n) => this.add(n + 1, [frame]));
  }
  #recordOf(owner: FrameOwner, file: string) {
    const [known, out] = [owner.record, this.#owners];
    if (known?.table === this && known.file === file) return known.at;
    const [text, at] = [this.#files.getOrInsertComputed(file, () => out.text(file)), out.length];
    // An owner only knows its end. Marking another does no harm.
    const seeksHttps = this.#searches.some(at => owner === TICKS || (at < owner.end && owner.end < at + 1000));
    const flags =
      (owner.flags & ~(this.#commonJS.has(file) ? MODULE : 0)) |
      (this.#systemFiles.has(file) ? OF_SYSTEM : 0) |
      // In Bun's modules it only holds for the top level, which runs later than it would in Bun. See "readerOf".
      (FILES_WITHOUT_ADDED_NAMES.has(file) || file.startsWith("node:") ? IGNORES_ADDED_NAMES : 0) |
      (seeksHttps ? SEEKS_HTTPS : 0);
    for (const n of [flags, owner.end, owner.callee ? owner.callee - RUNTIME.IMAGE : 0, at - text]) out.number(n);
    out.text((!owner.callee && owner.given) || owner.name);
    return (owner.record = { table: this, file, at }).at;
  }
  #originOf(owner: FrameOwner, place: number): Origin | null {
    const { flags, file = "" } = owner;
    // See initializeNextTickQueue in src/js/builtins.
    if (owner === TICKS) return { file, line: 7, column: 39 };
    if (flags & (BUILTIN | UNSEEN)) return { file, line: flags & WRITTEN_IN_JS || file ? 1 : 0, column: 11 };
    const position = positionOf(place);
    return position === NOWHERE ? { file: "", line: 1, column: flags & DERIVED ? 28 : 11 } : this.#find(position);
  }
  /** In ascending order of the key, which is a return address or the position of an `await`. The outermost frame is the first. */
  add(key: number, frames: Frame[]) {
    for (const [owner, place] of frames) this.addFrame(key, owner, place);
  }
  /** False if it is left out, as the bundler's helpers are. */
  addFrame(key: number, owner: FrameOwner, place: number) {
    const origin = place && this.#originOf(owner, place);
    if (!origin) return false;
    const [out, last] = [this.#calls, this.#last];
    if (key !== last.key && this.#count++ % CALLS_PER_BLOCK === 0) {
      this.#firstKeys.push(key);
      this.#blocks.push(out.length);
      [last.key, last.owner, last.line] = [key, 0, 0];
    }
    const record = this.#recordOf(owner, origin.file);
    out.number(key - last.key);
    out.number(2 * (place % ACTIONS) + +(record !== last.owner));
    if (record !== last.owner) out.number(zigzag(record - last.owner));
    out.number(zigzag(origin.line - last.line));
    out.number(origin.column);
    last.key = key;
    last.owner = record;
    last.line = origin.line;
    return true;
  }
  /** For the return addresses above this one. In ascending order. */
  addReader(address: number, reader = 0) {
    while (reader !== this.#borders.length % 3) this.#borders.push(address);
  }
  /**
   * The number of borders and each of them. The number of blocks, the first key of each, where each starts and the last ends, the blocks,
   * then the owners.
   */
  finish() {
    const words = Uint32Array.from([this.#blocks.length].concat(this.#firstKeys, this.#blocks, this.#calls.length));
    return Buffer.concat([
      new Uint8Array(Uint32Array.from([this.#borders.length].concat(this.#borders)).buffer),
      new Uint8Array(words.buffer),
      this.#calls.bytes.subarray(0, this.#calls.length),
      this.#owners.bytes.subarray(0, this.#owners.length),
    ]);
  }
}

/** Lays out what "--assemble --unlinked" gives, in each of which callees count from 1. Reports the return address of each note of the first. */
export function linkProcedures(units: Uint8Array[], order: number[], noted: (address: number, note: number) => void) {
  const procedures: (Unlinked & { offset: number; first: number })[] = [];
  let length = 0;
  for (const unlinked of units) {
    const first = procedures.length;
    for (const p of readUnlinked(unlinked)) procedures.push({ offset: 0, first, ...p });
  }
  const placed = order.map(n => procedures[n]);
  for (const p of placed) length = (p.offset = length) + ((p.code.length + 15) & ~15);
  if (process.arch === "arm64" && length >= 2 ** 27) throw new Error("unsupported: this much machine code");
  const code = Buffer.alloc(length);
  const [live, sites] = [new LiveTable(), [] as number[]];
  for (const p of placed) live.add(RUNTIME.CODE + p.offset, new Uint8Array(packLive(p.live, p.saves, [])));
  for (const { offset, first, fixups, code: bytes } of placed) {
    code.set(bytes, offset);
    for (let n = 0; n < fixups.length; n += 4) {
      const [end, callee, note] = [offset + fixups[n], fixups[n + 1], fixups[n + 2]];
      if (isSite(note)) sites.push(end, note);
      else if (note && !first) noted(RUNTIME.CODE + end, note);
      if (!callee) continue;
      // Such code has no handlers. A jump has an offset in its target there.
      const distance = procedures[first + callee - 1].offset + fixups[n + 3] - end;
      const bits = process.arch === "x64" ? distance : code.readInt32LE(end - 4) | ((distance / 4 + 1) & 0x3ffffff);
      code.writeInt32LE(bits, end - 4);
    }
  }
  return { code, live, sites, starts: procedures.map(p => RUNTIME.CODE + p.offset) };
}
