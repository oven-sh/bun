// The shared libraries that a program is linked with.
import { ch, int, latin1, load16, load32, load64 } from "dough";
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import { HERE, Places } from "./machine.ts";

function textAt(bytes: Bytes, at: int): string {
  return latin1(bytes.subarray(at, bytes.indexOf(0, at)));
}

function partOf(fd: i32, at: int, size: int): Bytes {
  const bytes: Bytes = new Uint8Array(size);
  readSync(fd, bytes, 0, size, at);
  return bytes;
}

function isElf(path: string): boolean {
  const fd = openSync(path, 0o2000000);
  const start = partOf(fd, 0, 2);
  closeSync(fd);
  return start[1] === ch("E");
}

export function gnuHashOf(name: Bytes): u32 {
  let h: u32 = 5381;
  for (const c of name) h = (Math.imul(h, 33) + c) >>> 0;
  return h;
}

/** 2003004 for 2.3.4 */
function rankOf(version: string): number {
  const parts = `${version}.0`.split(".");
  return Number(parts[0]) * 1e6 + Number(parts[1]) * 1e3 + Number(parts[2]);
}

/** What a library tells the loader */
class Tables {
  name = "";
  private readonly symbols: Bytes;
  private readonly strings: Bytes;
  private readonly numbers: Bytes;
  private readonly hashes: Bytes;
  private readonly versions = new Map<int, string>();

  constructor(path: string) {
    const fd = openSync(path, 0o2000000);
    const head = partOf(fd, 0, 64);
    const headers = partOf(fd, int(load64(head, 40)), load16(head, 60) * 64);
    const section = (at: int): Bytes => partOf(fd, int(load64(headers, at + 24)), int(load64(headers, at + 32)));
    const find = (kind: u32): int => {
      for (let at = 0; at < headers.length; at += 64) if (load32(headers, at + 4) === kind) return at;
      return 0;
    };
    this.symbols = section(find(11));
    this.strings = section(load32(headers, find(11) + 40) * 64);
    this.numbers = section(find(0x6fffffff));
    this.hashes = section(find(0x6ffffff6));
    const [dynamic, defined] = [section(find(6)), section(find(0x6ffffffd))];
    closeSync(fd);
    for (let at = 0; at < dynamic.length; at += 16)
      if (load64(dynamic, at) === 14n) this.name = textAt(this.strings, int(load64(dynamic, at + 8)));
    for (let at = 0, next = defined.length; next !== 0; at += next) {
      this.versions.set(load16(defined, at + 4), textAt(this.strings, load32(defined, at + load32(defined, at + 12))));
      next = load32(defined, at + 16);
    }
  }

  /** The better of `found` and symbol `i` */
  private better(found: string | null, i: int, symbol: string, glibc: string): string | null {
    const number = this.numbers.length === 0 ? 1 : load16(this.numbers, i * 2);
    if (load16(this.symbols, i * 24 + 6) === 0 || textAt(this.strings, load32(this.symbols, i * 24)) !== symbol) return found;
    const version = (number & 0x7fff) < 2 ? "" : this.versions.get(number & 0x7fff)!;
    if (glibc === "" || !version.startsWith("GLIBC_")) return found ?? (number < 0x8000 ? version : null);
    const rank = rankOf(version.slice(6));
    return rank <= rankOf(glibc) && (found === null || rank > rankOf(found.slice(6))) ? version : found;
  }

  versionOf(symbol: string, glibc: string): string | null {
    const { hashes } = this;
    let found: string | null = null;
    if (hashes.length === 0) {
      for (let i = 1; i * 24 < this.symbols.length; i++) found = this.better(found, i, symbol, glibc);
      return found;
    }
    const [buckets, first, hash] = [load32(hashes, 0), load32(hashes, 4), gnuHashOf(bytesOf(symbol))];
    const table = 16 + load32(hashes, 8) * 8;
    for (let i = load32(hashes, table + (hash % buckets) * 4), other = 0; i !== 0 && (other & 1) === 0; i++) {
      other = load32(hashes, table + (buckets + i - first) * 4);
      if ((other ^ hash) >>> 1 === 0) found = this.better(found, i, symbol, glibc);
    }
    return found;
  }
}

export class Shared {
  isNeeded = false;
  private read: Tables | null = null;

  constructor(
    readonly path: string,
    /** The loader would not find it by its name. */
    readonly goesByPath: boolean,
  ) {}

  private get tables(): Tables {
    return (this.read ??= new Tables(this.path));
  }

  /** The name by which it is loaded. */
  get name(): string {
    return this.goesByPath ? this.path : this.tables.name || this.path;
  }

  /** Empty if it has none, null if the symbol is not defined here. */
  versionOf(symbol: string, glibc: string): string | null {
    return this.tables.versionOf(symbol, glibc);
  }
}

export class Libraries {
  all: Shared[] = [];
  places = new Places(HERE);
  /** Where none has been found */
  readonly missing: string[] = [];
  /** The names of their files */
  readonly lacking: string[] = [];
  /** What is not the system's is loaded from where it has been found, and all that is asked for comes ahead of the C library. */
  isForHere = false;
  /** The oldest that the program has to run with. What came later is not defined. */
  glibc = "";
  private usual = 0;
  private readonly definers = new Map<string, Shared | null>();

  addUsual(): void {
    // Until 2.34 these had what is said to be in the C library, and until 2.30 the loader looked no further than that.
    for (const it of this.glibc === "" ? [] : [":libpthread.so.0", ":libdl.so.2"])
      if (this.find(it, [])) this.all[this.all.length - 1].isNeeded = true;
    for (const it of [":libc.so.6", ":libm.so.6", ":" + this.places.loader.slice(this.places.loader.lastIndexOf("/") + 1)]) this.find(it, []);
    this.usual = this.isForHere ? this.all.length : 0;
  }

  get hasMore(): boolean {
    return this.all.length > this.usual;
  }

  /** A file that is no library is a script for the linker, which names some. */
  open(path: string): boolean {
    if (statSync(path, { throwIfNoEntry: false })?.isFile() !== true) return this.missing.push(path), false;
    if (path.includes(".so.") || isElf(path)) this.add(path);
    else
      for (const word of readFileSync(path, "utf8").replaceAll("\n", " ").split(" "))
        if (word.startsWith("/") && word.includes(".so")) this.open(word);
    return true;
  }

  private add(path: string): void {
    this.definers.clear();
    const goesByPath = this.isForHere && !this.places.libraries.includes(path.slice(0, path.lastIndexOf("/")));
    this.all.splice(this.all.length - this.usual, 0, new Shared(path, goesByPath));
  }

  find(library: string, directories: string[]): boolean {
    if (library.includes("/")) return this.open(library);
    const file = library.startsWith(":") ? library.slice(1) : library.includes(".so") ? library : `lib${library}.so`;
    const usual = this.places.libraries;
    const isFound = [...directories, ...usual].some(it => this.open(`${it}/${file}`)) || usual.some(it => this.openLatest(it, file + "."));
    if (!isFound) this.lacking.push(file);
    return isFound;
  }

  /** What has no number to it may be missing. */
  private openLatest(directory: string, start: string): boolean {
    if (statSync(directory, { throwIfNoEntry: false })?.isDirectory() !== true) return false;
    let latest = -1;
    for (const { name } of readdirSync(directory, { withFileTypes: true })) {
      const number = name.startsWith(start) ? Number(name.slice(start.length)) : NaN;
      if (Number.isInteger(number) && number > latest) latest = number;
    }
    return latest >= 0 && this.open(`${directory}/${start}${latest}`);
  }

  /** What is not the system's is left to whoever loads the program. Returns the names of the files. */
  leaveOwn(): string[] {
    const own = this.all.filter(it => it.goesByPath).map(it => it.path.slice(it.path.lastIndexOf("/") + 1));
    this.all = this.all.filter(it => !it.goesByPath);
    this.definers.clear();
    return own;
  }

  definerOf(symbol: string): Shared | null {
    let found = this.definers.get(symbol);
    if (found === undefined) this.definers.set(symbol, (found = this.all.find(it => it.versionOf(symbol, this.glibc) !== null) ?? null));
    return found;
  }
}
