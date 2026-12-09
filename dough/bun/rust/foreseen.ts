// What another thread has seen of `node_modules/.bun` before it is asked for. It counts until this process changes something.
import { Descriptor, int, load16, Ordered, Path, Relaxed, staleBytes, store16, sys } from "dough";
import { wyhash } from "../hash/wyhash.ts";
import { bytesOf, isSame, startsWith } from "./bytes.ts";
import type { Bytes } from "./bytes.ts";
import { untilNul } from "./pointers.ts";

export const enum Seen {
  Link,
  File,
  Store,
}
const enum State {
  Off,
  Looking,
  Known,
}
const HERE = -100, DIRECTORY = 4, LINK = 10, NO_LINK = 0o600000;
const ROOT = bytesOf("node_modules/"), STORE = bytesOf(".bun/"), BELOW = bytesOf("/node_modules/"), SLASH = bytesOf("/"), MANIFEST = bytesOf("/package.json"), UP = bytesOf("/../../../..");

class Known {
  readonly status: Lasting<BigInt64Array> = new BigInt64Array(18);
  /** Of each: the lengths of the path and of the target, the kind, the path from `node_modules` on, the target */
  private rows: Bytes = staleBytes(1 << 17);
  private used: usize = 1;
  private count: usize = 0;
  private places: Lasting<Uint32Array> = new Uint32Array(1);

  constructor(readonly project: Bytes) {}

  add(kind: Seen, folder: Uint8Array, name: Uint8Array, rest: Uint8Array, target: Uint8Array): void {
    const length = folder.length + name.length + rest.length, at = this.used;
    if (at + 5 + length + target.length > this.rows.length) {
      const more: Bytes = staleBytes(this.rows.length * 2);
      more.set(this.rows);
      this.rows = more;
    }
    store16(this.rows, at, length & 0xffff);
    store16(this.rows, at + 2, target.length & 0xffff);
    this.rows[at + 4] = kind;
    this.rows.set(folder, at + 5);
    this.rows.set(name, at + 5 + folder.length);
    this.rows.set(rest, at + 5 + folder.length + name.length);
    this.rows.set(target, at + 5 + length);
    this.used = at + 5 + length + target.length;
    this.count++;
  }

  private placeFor(path: Uint8Array): usize {
    const mask = this.places.length - 1;
    for (let i = int(wyhash(0n, path) & 0x3fffffffn) & mask; ; i = (i + 1) & mask) {
      const at = this.places[i];
      if (at === 0 || isSame(path, this.rows.subarray(at + 5, at + 5 + load16(this.rows, at)))) return i;
    }
  }

  index(): void {
    this.places = new Uint32Array(1 << (33 - Math.clz32(this.count)));
    for (let at = 1; at < this.used; at += 5 + load16(this.rows, at) + load16(this.rows, at + 2)) {
      this.places[this.placeFor(this.rows.subarray(at + 5, at + 5 + load16(this.rows, at)))] = at >>> 0;
    }
  }

  find(kind: Seen, path: Uint8Array): Bytes | null {
    const at = this.places[this.placeFor(path)], from = at + 5 + load16(this.rows, at);
    return at !== 0 && this.rows[at + 4] === kind ? this.rows.subarray(from, from + load16(this.rows, at + 2)) : null;
  }
}

const state: Lasting<u32[]> = [State.Off];
let known: ForAll<Known | null> = null;

export function forgetWhatWasSeen(): void {
  if (Relaxed.load(state, 0) !== State.Off) Ordered.store(state, 0, State.Off);
}

/** The result of a call that changes something unless it fails */
export function changing(result: int): int {
  if (result >= 0) forgetWhatWasSeen();
  return result;
}

/** The target, if it is a link */
export function wasSeen(kind: Seen, name: Bytes): Bytes | null {
  const now = Ordered.load(state, 0), it = known;
  if (now === State.Off || it === null) return null;
  const whole = untilNul(name), path = startsWith(whole, it.project) ? whole.subarray(it.project.length) : whole;
  if (!startsWith(path, ROOT)) return null;
  if (now === State.Known) return it.find(kind, path.subarray(ROOT.length));
  if (startsWith(path, STORE, ROOT.length)) forgetWhatWasSeen();
  return null;
}

export const describeStore = (into: Lasting<BigInt64Array>): void => into.set(known!.status);

function eachIn(dir: Descriptor, room: Bytes, use: (kind: u8, name: Uint8Array) => void): void {
  for (let end = sys.entries(dir, room); end > 0; end = sys.entries(dir, room)) {
    for (let at = 0, size = 0; at + 19 < end && Relaxed.load(state, 0) === State.Looking; at += size) {
      size = load16(room, at + 16);
      const rest = room.subarray(at + 19, at + size);
      if (rest[0] !== 46) use(room[at + 18], rest.subarray(0, Math.max(rest.indexOf(0), 0)));
    }
  }
}

class Looker {
  private readonly path: Path = Path.withRoom(1023);
  private readonly rooms: Bytes[] = [staleBytes(32768), staleBytes(4096), staleBytes(4096)];
  private readonly folder: Bytes = staleBytes(1024);
  private readonly target: Bytes = staleBytes(1024);

  constructor(private readonly it: Known) {}

  /** The first `length` bytes of `folder` lead to `at`. */
  private below(at: Descriptor, length: usize, name: Uint8Array, rest: Uint8Array, ups: int, depth: int): void {
    if (!this.path.put(0, name) || !this.path.put(name.length, rest.subarray(0, rest.length - 1))) return;
    const opened = sys.openAt(at, this.path, NO_LINK, 0);
    if (typeof opened === "number") return;
    using dir = opened;
    this.folder.set(name, length);
    this.folder.set(rest, length + name.length);
    this.links(dir, length + name.length + rest.length, ups, depth);
  }

  /** `ups` steps lead from a package in there to the store, if it is where one belongs. */
  private links(dir: Descriptor, length: usize, ups: int, depth: int): void {
    const folder = this.folder.subarray(0, length), nothing = folder.subarray(0, 0);
    eachIn(dir, this.rooms[depth], (kind, name) => {
      if (kind === LINK) {
        const size = this.path.put(0, name) ? sys.readLinkAt(dir, this.path, this.target) : 0;
        if (size > 0 && size < this.target.length) this.it.add(Seen.Link, folder, name, nothing, this.target.subarray(0, size));
      } else if (kind === DIRECTORY && name[0] === 64) {
        if (depth < 2) this.below(dir, length, name, SLASH, ups > 0 ? ups + 1 : 0, 2);
      } else if (kind === DIRECTORY && ups > 0 && this.path.put(0, name) && this.path.put(name.length, MANIFEST) && sys.accessAt(dir, this.path, 0) === 0) {
        this.it.add(Seen.File, folder, name, MANIFEST, nothing);
        this.it.add(Seen.Store, folder, name, UP.subarray(0, ups * 3), nothing);
      }
    });
  }

  look(): void {
    const root = sys.open(HERE, Path.ofBytes(ROOT)!, NO_LINK, 0);
    if (typeof root === "number") return;
    using modules = root;
    this.links(modules, 0, 0, 1);
    const opened = sys.openAt(modules, Path.ofBytes(STORE.subarray(0, 4))!, NO_LINK, 0);
    if (typeof opened === "number") return;
    using store = opened;
    if (sys.describe(store, this.it.status) < 0) return;
    this.folder.set(STORE);
    eachIn(store, this.rooms[0], (kind, name) => {
      if (kind !== DIRECTORY) return;
      if (isSame(name, ROOT.subarray(0, 12))) this.below(store, STORE.length, name, SLASH, 0, 1);
      else this.below(store, STORE.length, name, BELOW, 3, 1);
    });
  }
}

/** `project` ends with a slash. */
export function beginToForesee(project: Bytes): void {
  known = new Known(project);
  Ordered.store(state, 0, State.Looking);
}

export function lookAtStore(): void {
  const it = known!;
  new Looker(it).look();
  it.index();
  Ordered.compareExchange(state, 0, State.Looking, State.Known);
}
