// What the translated compiler asks of its surroundings.
import { latin1, roomOnStack } from "dough";
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import type { Stats } from "node:fs";
import { Buf } from "./buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Link, sinkWithRoom, ThrownDiagnostic, ThrownString, TierFunction } from "../all.ts";
import { Libraries } from "./libraries.ts";
import headerOfAddons from "./node_api.h.txt" with { type: "text" };

/** To be named as a directory of headers */
export const OF_ADDONS = "<addons>";
const HEADERS_OF_ADDONS = ["node_api.h", "node_api_types.h", "js_native_api.h", "js_native_api_types.h"];
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const encoder = new TextEncoder();
export const textOf = (bytes: Bytes): string => decoder.decode(bytes);
export const utf8Of = (text: string): Bytes => encoder.encode(text);

/** Is told what has gone into a program. */
export abstract class Witness {
  abstract read(path: string, was: Stats, contents: Bytes): void;
  abstract found(path: string, was: Stats): void;
  abstract missed(path: string): void;
}

function readPieces(fd: i32, into: Buf): boolean {
  for (const most = into.length + (1 << 27); into.length <= most;) {
    into.reserve(1 << 16);
    const n = readSync(fd, into.room, into.length, 1 << 16, null);
    if (n === 0) return true;
    into.length += n;
  }
  return false;
}

function readAll(fd: i32, into: Buf, size: usize): boolean {
  const isAllowed = sinkWithRoom(into, size) !== null;
  for (let left = isAllowed ? size : 0, n = 1; left > 0 && n > 0; left -= n) {
    n = readSync(fd, into.room, into.length, left, null);
    into.length += n;
  }
  return isAllowed;
}

/** Letters, `[a-z]` and `[!a-z]`, and `*` at the end. */
function fits(name: string, pattern: string): boolean {
  let at = 0;
  for (let k = 0; k < pattern.length; k++, at++) {
    if (pattern[k] === "*") return true;
    if (at === name.length || (pattern[k] !== "[" && pattern[k] !== name[at])) return false;
    if (pattern[k] !== "[") continue;
    const [end, isOpposite] = [pattern.indexOf("]", k), pattern[k + 1] === "!"];
    let isAmong = false;
    for (k += isOpposite ? 2 : 1; k < end; k += pattern[k + 1] === "-" ? 3 : 1)
      isAmong ||= name[at] >= pattern[k] && name[at] <= pattern[pattern[k + 1] === "-" ? k + 2 : k];
    if (isAmong === isOpposite) return false;
  }
  return at === name.length;
}

export class Host {
  readonly libraries = new Libraries();
  /** What nothing defines is left to whoever loads the library. */
  leavesOpen = false;
  /** So is what begins like this. */
  open: string[] = [];
  hasLeftOpen = false;
  witness: Witness | null = null;
  private hasReadStream = false;
  /** See names.ts. */
  keepsNames = false;
  /** Those of the pieces of code that functions share */
  dropsOwnNames = false;
  /** From `--dynamic-list`: names, names up to a `_` with `*` behind, and other patterns. */
  private listed: Set<string> | null = null;
  private patterns: string[] = [];

  /** The braces in the text of a function that has been skipped need not pair up. Another attempt expands its macros. */
  mayBeOfSkipping(e: ThrownDiagnostic): boolean {
    return !this.hasReadStream && e.error.path.length > 0 && !e.error.message.startsWith("undefined ");
  }

  readFile(path: Bytes, into: Buf): boolean {
    const [name, start] = [textOf(path), into.length];
    if (name.startsWith(OF_ADDONS)) {
      const isThere = HEADERS_OF_ADDONS.includes(name.slice(OF_ADDONS.length + 1).replace("node/", ""));
      if (isThere) into.addText(headerOfAddons);
      return isThere;
    }
    const was = existsSync(name) ? this.describe(name) : undefined;
    if (was === undefined || was.isDirectory()) return (this.witness?.missed(name), false);
    this.hasReadStream ||= !was.isFile();
    try {
      const fd = openSync(name, 0o2000000);
      const isRead = was.size === 0 ? readPieces(fd, into) : readAll(fd, into, was.size as usize);
      closeSync(fd);
      if (isRead) this.witness?.read(name, was, into.room.subarray(start, into.length));
      return isRead;
    } catch {
      return false;
    }
  }

  private describe(path: string): Stats | undefined {
    try {
      return statSync(path, { throwIfNoEntry: false });
    } catch {
      return undefined;
    }
  }

  private look(path: Bytes): Stats | undefined {
    const was = this.describe(textOf(path));
    if (was === undefined) this.witness?.missed(textOf(path));
    else this.witness?.found(textOf(path), was);
    return was;
  }

  isSameFile(path: Bytes, other: Bytes): boolean {
    const [a, b] = [this.look(path), this.look(other)];
    return a !== undefined && b !== undefined && a.ino === b.ino && a.dev === b.dev;
  }

  namesIn(directory: Bytes): Gc<Buf[]> {
    if (this.look(directory)?.isDirectory() !== true) return [];
    return readdirSync(textOf(directory), { withFileTypes: true }).map(it => Buf.of(utf8Of(it.name)));
  }

  /** Where it will be is not known yet. Zero if there is no such symbol. */
  symbol(name: Bytes): u64 {
    if (this.leavesOpen && this.witness === null) return 4096n;
    const text = latin1(name);
    if (this.libraries.definerOf(text) !== null) return 4096n;
    if (!this.leavesOpen && !this.open.some(it => text.startsWith(it))) return 0n;
    this.hasLeftOpen = true;
    return 4096n;
  }

  isListed(symbol: Bytes): boolean {
    if (this.listed === null) return true;
    const name = latin1(symbol);
    return this.listed.has(name) || this.listed.has(name.slice(0, name.indexOf("_")) + "_*") || this.patterns.some(it => fits(name, it));
  }

  list(text: string): void {
    const all = text.split(";").map(it => it.replace("{", "").trim());
    this.listed = new Set<string>(all);
    this.patterns = all.filter(it => it.includes("[") || (it.endsWith("*") && it.indexOf("_") !== it.length - 2));
  }

  linkWith(library: Bytes, directories: Bytes[]): boolean {
    return this.libraries.find(
      textOf(library),
      directories.map(it => textOf(it)),
    );
  }
}

/** Where the program runs. It is zero at first. */
export abstract class Region {
  abstract base(): u64;
  /** All that lies in there is about to be used. False if there is not enough. */
  abstract provide(part: [u32, u32]): boolean;
  abstract read(at: u32, into: Bytes): void;
  /** Of what is constant and holds no address */
  abstract byteAt(at: u32): u8;
  abstract write(at: u32, bytes: Bytes): void;
  /** All at once, and after all that has been written. */
  abstract store(at: u32, word: u64): void;
  /** False if all that the program may write to has to be known before it starts. */
  abstract canGrow(): boolean;
}

/** An optimizing code generator. */
export abstract class Backend {
  /** False for those that it refuses. */
  abstract take(functions: TierFunction[], link: Link): Gc<boolean[]>;
  /** Places the code of what it has taken. Returns what it refuses after all. */
  abstract finish(link: Link, goesOn: boolean): Gc<u32[]>;
}

/** Literals go the exact way, as a double in between would be rounded twice. */
export const parseF32 = (text: string): raw32 | null => null;

export function refuse(why: string): never {
  throw new ThrownString(why);
}

export const stackIsExhausted = (): boolean => roomOnStack() < 4096;
