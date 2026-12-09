"use dough";
// Files that the kernel knows nothing of, for a process that may not write. They hide those that it has at the same place.
import { Descriptor, i64, latin1, Path, storeLatin1, sys } from "dough";
import type { Errno } from "dough";

export type Result = Int<-4095, 2147483647>;

const enum Flag {
  Writes = 3,
  Create = 0o100,
  Exclusive = 0o200,
  Truncate = 0o1000,
  Append = 0o2000,
  Directory = 0o200000,
  NoFollow = 0o400000,
}
const enum Kind {
  Mask = 0o170000,
  Device = 0o20000,
  Directory = 0o40000,
  File = 0o100000,
  Link = 0o120000,
}
const ENOENT = -2;
const EACCES = -13;
const EEXIST = -17;
const EXDEV = -18;
const ENOTDIR = -20;
const EISDIR = -21;
const EINVAL = -22;
const ENOSPC = -28;
const ENOTEMPTY = -39;
const ELOOP = -40;
const MOST_BYTES = 1 << 28;
const MOST_ENTRIES = 200000;
const DEVICE = 0xd0;
const status = new BigInt64Array(18);

/** `directory` is where the process is said to be, with a unit for each byte. What is in `specimens` may stand in for what cannot be read. */
export const pretence = { isOn: false, directory: "", specimens: "", standIn: false, hasReadSpecimen: false };
let used = 0;
let serial = 0;

export class Entry {
  private bytes = new Uint8Array(0);
  private readonly serial: int = ++serial;
  size = 0;
  names = 1;
  /** In milliseconds */
  read: number = Date.now();
  written: number = this.read;

  constructor(public mode: u32) {}

  get kind(): u32 {
    return this.mode & Kind.Mask;
  }

  resize(size: int): Result {
    if (size < 0 || size > MOST_BYTES) return size < 0 ? EINVAL : ENOSPC;
    if (size > this.bytes.length) {
      const room = Math.max(size, Math.min(2 * this.bytes.length, size + (1 << 24)));
      if (used + room - this.bytes.length > MOST_BYTES) return ENOSPC;
      const larger = new Uint8Array(room);
      larger.set(this.bytes);
      used += room - this.bytes.length;
      this.bytes = larger;
    }
    this.bytes.fill(0, Math.min(size, this.size), this.size);
    this.size = size;
    this.written = Date.now();
    return 0;
  }

  put(bytes: Uint8Array, at: int): Result {
    if (this.kind === Kind.Device) return bytes.length & 0x7fffffff;
    const result = this.resize(Math.max(this.size, Math.min(at, MOST_BYTES) + bytes.length));
    if (result === 0 && bytes.length > 0) this.bytes.set(bytes, at);
    return result || bytes.length & 0x7fffffff;
  }

  part(at: int, most: int): View<Uint8Array> {
    const from = Math.min(at, this.size);
    return this.bytes.subarray(from, Math.min(from + most, this.size));
  }

  setTimes(read: number, written: number): void {
    this.read = Math.max(read, 0);
    this.written = Math.max(written, 0);
  }

  forget(): void {
    if (--this.names > 0) return;
    used -= this.bytes.length;
    this.bytes = new Uint8Array(0);
    this.size = 0;
  }

  describe(into: BigInt64Array): Result {
    const times = [this.read, this.written, this.written].flatMap<number>(ms => [Math.floor(ms / 1000), Math.floor(ms % 1000) * 1e6]);
    const all = [DEVICE, this.serial, this.names, this.mode, 0, 0, this.size, 4096, Math.ceil(this.size / 512), ...times, 0, 0, 0];
    all.forEach((n, i) => void (into[i] = i64(n)));
    into[3] |= sys.user() << 32n;
    into[4] = sys.group();
    return 0;
  }

  /** As `statx` does */
  describeMore(into: BigInt64Array): Result {
    this.describe(status);
    [5, 5, 2, 4, 1, 6, 8, 5, 9, 10, 11, 12, 11, 12, 11, 12, 5, 5].forEach((from, i) => void (into[i] = status[from]));
    into[0] = i64(0xfff + 4096 * 2 ** 32);
    into[2] |= sys.user() << 32n;
    into[3] |= i64(this.mode) << 32n;
    into[17] = i64(DEVICE) << 32n;
    return 0;
  }
}

/** Null for what has been removed */
const entries = new Map<string, Entry | null>();
let hasLinks = false;

export class Handle {
  position = 0;
  private listing: string[] | null = null;

  constructor(
    readonly path: string,
    /** Null if the descriptor is what it seems */
    readonly entry: Entry | null,
    private readonly flags: u32,
  ) {}

  read(most: int, at: int): View<Uint8Array> {
    const part = this.entry!.part(at < 0 ? this.position : at, most);
    if (at < 0) this.position += part.length;
    return part;
  }

  readInto(into: Uint8Array, at: int): Result {
    if (this.entry!.kind === Kind.Directory) return EISDIR;
    const part = this.read(into.length, at);
    into.set(part);
    return part.length & 0x7fffffff;
  }

  write(bytes: Uint8Array, at: int): Result {
    if ((this.flags & Flag.Writes) === 0) return -9;
    const entry = this.entry!,
      start = (this.flags & Flag.Append) !== 0 ? entry.size : at < 0 ? this.position : at,
      n = entry.put(bytes, start);
    if (at < 0 && n > 0) this.position = start + n;
    return n;
  }

  /** As `getdents64` does */
  list(into: Uint8Array): Result {
    const left = (this.listing ??= namesIn(this.path));
    let at = 0;
    for (let last = left.at(-1); last !== undefined && at + last.length + 32 <= into.length; last = left.at(-1)) {
      const size = (last.length + 26) & ~7;
      into.fill(0, at, at + size).set([size & 255, size >> 8], at + 16);
      storeLatin1(into, at + 18, last);
      at += size;
      left.pop();
    }
    return at & 0x7fffffff;
  }
}

const handles = new Map<int, Handle>();

export function handleOf(fd: int): Handle | null {
  return pretence.isOn ? (handles.get(fd) ?? null) : null;
}

/** Null if the kernel knows it */
export function pretended(fd: int): Handle | null {
  const handle = handleOf(fd);
  return handle === null || handle.entry === null ? null : handle;
}

export function noted(fd: Own<Descriptor | Errno>, handle: Handle | null): Descriptor | Errno {
  if (typeof fd === "number") return fd;
  if (handle === null) handles.delete(fd.number);
  else handles.set(fd.number, handle);
  return fd;
}

export function closed(fd: int): void {
  if (pretence.isOn) handles.delete(fd);
}

export function pathOf(text: string): Path {
  return Path.of(text, true)!;
}

/** From the root. Only links that are pretended are followed. */
export function placeOf(at: int, path: Path, follows: boolean = true): string {
  const given = path.text(),
    base =
      at === -100
        ? (pretence.directory ||= latin1(new TextEncoder().encode(process.cwd())))
        : (handleOf(at)?.path ?? "/proc/self/fd/" + at);
  const todo = (given.startsWith("/") ? given : base + "/" + given).split("/").reverse();
  let done = "";
  for (let links = 0; todo.length > 0;) {
    const part = todo.pop()!;
    if (part === "..") done = done.slice(0, Math.max(done.lastIndexOf("/"), 0));
    if (part === "" || part === "." || part === "..") continue;
    const link = hasLinks && (follows || todo.length > 0) ? entries.get(done + "/" + part) : null;
    if (link == null || link.kind !== Kind.Link || ++links > 40) {
      done += "/" + part;
      continue;
    }
    const target = latin1(link.part(0, 4096));
    if (target.startsWith("/")) done = "";
    todo.push(...target.split("/").reverse());
  }
  return given === "" ? "" : done || "/";
}

/** Undefined if it is up to the kernel */
export function entryAt(place: string): Entry | null | undefined {
  return entries.get(place);
}

function realMode(place: string, flags: u32): int {
  return sys.describePath(-100, pathOf(place), status, flags) || Number(status[3] & 0xffffn) | 0;
}

function modeAt(place: string): int {
  const entry = entries.get(place);
  return entry === undefined ? realMode(place, 0x100) : (entry?.mode ?? ENOENT);
}

function isDirectory(place: string): boolean {
  const entry = entries.get(place),
    mode = entry === undefined ? realMode(place, 0) : (entry?.mode ?? 0);
  return mode >= 0 && (mode & Kind.Mask) === Kind.Directory;
}

/** Each after its `d_type` */
function namesIn(place: string): string[] {
  const all: string[] = [],
    prefix = place === "/" ? place : place + "/",
    opened = entries.has(place) ? ENOENT : sys.open(-100, pathOf(place), Flag.Directory, 0);
  if (typeof opened !== "number") {
    using fd = opened;
    const room = new Uint8Array(32768);
    for (let n = sys.entries(fd, room); n > 0; n = sys.entries(fd, room)) {
      for (let at = 0; at + 19 < n; at += room[at + 16] + 256 * room[at + 17]) {
        const name = latin1(room.subarray(at + 18, room.indexOf(0, at + 19)));
        if (name.slice(1) !== "." && name.slice(1) !== ".." && !entries.has(prefix + name.slice(1))) all.push(name);
      }
    }
  }
  for (const [path, entry] of entries) {
    if (entry !== null && path.startsWith(prefix) && !path.includes("/", prefix.length))
      all.push(String.fromCharCode(entry.kind >> 12) + path.slice(prefix.length));
  }
  return all;
}

function add(place: string, entry: Entry): Result {
  if (!isDirectory(place.slice(0, place.lastIndexOf("/")) || "/")) return ENOENT;
  if (entries.size >= MOST_ENTRIES || place.length - place.lastIndexOf("/") > 256) return entries.size >= MOST_ENTRIES ? ENOSPC : -36;
  entries.get(place)?.forget();
  entries.set(place, entry);
  return 0;
}

function drop(place: string): void {
  if (realMode(place, 0x100) < 0) entries.delete(place);
  else entries.set(place, null);
}

/** What cannot be read is taken for empty. */
function copyOf(place: string, mode: u32, isNeeded: boolean): Entry {
  const entry = new Entry(mode),
    room = new Uint8Array(65536);
  hasLinks ||= entry.kind === Kind.Link;
  if (entry.kind === Kind.Link) entry.put(room.subarray(0, Math.max(sys.readLink(-100, pathOf(place), room), 0)), 0);
  const opened = isNeeded && entry.kind === Kind.File ? sys.open(-100, pathOf(place), 0, 0) : ENOENT;
  if (typeof opened === "number") return entry;
  using fd = opened;
  for (let n = sys.read(fd, room); n > 0 && entry.put(room.subarray(0, n), entry.size) > 0; n = sys.read(fd, room));
  return entry;
}

function entryToWrite(place: string, flags: u32, mode: u32): Entry | Errno {
  const real = entries.has(place) ? ENOENT : realMode(place, 0);
  if (real >= 0 && (real & Kind.Mask) !== Kind.File)
    return place === "/dev/null" ? new Entry(Kind.Device | 0o666) : isDirectory(place) ? EISDIR : -30;
  if (real < 0 && (flags & Flag.Create) === 0) return ENOENT;
  if (real >= 0 && (flags & Flag.Exclusive) !== 0) return EEXIST;
  const entry = real < 0 ? new Entry(Kind.File | (mode & 0o755)) : copyOf(place, real, (flags & Flag.Truncate) === 0);
  const result = add(place, entry);
  return result < 0 ? result : entry;
}

/** The longest with that name, or else with that ending */
function standInFor(place: string): string {
  const name = place.slice(place.lastIndexOf("/") + 1),
    all = namesIn(pretence.specimens).map(each => each.slice(1));
  let found = place,
    most: number = 0;
  for (const each of all.includes(name) ? [name] : all.filter(other => name.includes(".") && other.endsWith(name.slice(name.lastIndexOf("."))))) {
    if (realMode(pretence.specimens + "/" + each, 0) >= 0 && Number(status[6]) > most) [found, most] = [pretence.specimens + "/" + each, Number(status[6])];
  }
  return found;
}

function openToRead(place: string, flags: u32): Descriptor | Errno {
  const isSpecimen = pretence.specimens !== "" && place.startsWith(pretence.specimens + "/");
  const opened = sys.open(-100, pathOf(place), flags, 0);
  if (typeof opened !== "number") pretence.hasReadSpecimen ||= isSpecimen;
  if (typeof opened !== "number" || !pretence.standIn || (opened !== ENOENT && opened !== EACCES)) return opened;
  pretence.hasReadSpecimen = true;
  if ((flags & Flag.Directory) === 0) return sys.open(-100, pathOf(standInFor(place)), flags, 0);
  return opened === EACCES ? sys.open(-100, pathOf(pretence.specimens), flags, 0) : opened;
}

export function open(place: string, flags: u32, mode: u32): Descriptor | Errno {
  const known = entries.get(place),
    writes = (flags & (Flag.Writes | Flag.Truncate)) !== 0;
  if (known === undefined && !writes && (flags & Flag.Create) === 0) return noted(openToRead(place, flags), new Handle(place, null, flags));
  if (known != null && (flags & Flag.Exclusive) !== 0) return EEXIST;
  const entry = known ?? entryToWrite(place, flags, mode);
  if (typeof entry === "number") return entry;
  if (entry.kind === Kind.Link) return ELOOP;
  if (entry.kind === Kind.Directory ? writes : (flags & Flag.Directory) !== 0) return writes ? EISDIR : ENOTDIR;
  if ((flags & Flag.Truncate) !== 0) entry.resize(0);
  return noted(sys.newEvent(0, 0o4000), new Handle(place, entry, flags));
}

export function follows(flags: u32): boolean {
  return (flags & Flag.NoFollow) === 0;
}

export function makeDirectory(place: string, mode: u32): Result {
  return modeAt(place) >= 0 ? EEXIST : add(place, new Entry(Kind.Directory | (mode & 0o755)));
}

export function remove(place: string, isDirectory: boolean): Result {
  const mode = modeAt(place);
  if (mode < 0) return ENOENT;
  if (((mode & Kind.Mask) === Kind.Directory) !== isDirectory) return isDirectory ? ENOTDIR : EISDIR;
  if (isDirectory && namesIn(place).length > 0) return ENOTEMPTY;
  entries.get(place)?.forget();
  drop(place);
  return 0;
}

export function rename(from: string, to: string, replaces: boolean): Result {
  const mode = modeAt(from),
    there = modeAt(to),
    isTree = (mode & Kind.Mask) === Kind.Directory;
  if (mode < 0 || from === to) return mode < 0 ? ENOENT : 0;
  if (there >= 0 && !replaces) return EEXIST;
  if (isTree && (!entries.has(from) || to.startsWith(from + "/"))) return entries.has(from) ? EINVAL : EXDEV;
  const result = (there < 0 ? 0 : remove(to, isTree)) || add(to, entries.get(from) ?? copyOf(from, mode, true));
  if (result < 0) return result;
  for (const path of isTree ? [...entries.keys()].filter(each => each.startsWith(from + "/")) : []) {
    entries.set(to + path.slice(from.length), entries.get(path) ?? null);
    drop(path);
  }
  drop(from);
  return 0;
}

export function link(from: string, to: string): Result {
  const mode = modeAt(from),
    known = entries.get(from);
  if (mode < 0 || modeAt(to) >= 0 || (mode & Kind.Mask) === Kind.Directory) return mode < 0 ? ENOENT : modeAt(to) >= 0 ? EEXIST : -1;
  const result = add(to, known ?? copyOf(from, mode, true));
  if (result === 0 && known != null) known.names++;
  return result;
}

export function symlink(target: Path, place: string): Result {
  const entry = new Entry(Kind.Link | 0o777),
    text = target.text(),
    bytes = new Uint8Array(text.length);
  storeLatin1(bytes, 0, text);
  entry.put(bytes, 0);
  hasLinks = true;
  return modeAt(place) >= 0 ? EEXIST : add(place, entry);
}

export function readLink(place: string, into: Uint8Array): Result {
  const entry = entries.get(place),
    handle = place.startsWith("/proc/self/fd/") ? pretended(parseInt(place.slice(14)) | 0) : null;
  if (handle !== null)
    return (storeLatin1(into, 0, handle.path.slice(0, into.length)), Math.min(handle.path.length, into.length) & 0x7fffffff);
  if (entry === undefined) return sys.readLink(-100, pathOf(place), into);
  return entry === null ? ENOENT : entry.kind !== Kind.Link ? EINVAL : new Handle(place, entry, 0).readInto(into, 0);
}

/** What the kernel knows stays as it is. */
export function change(place: string, how: (entry: Entry) => void): Result {
  const entry = entries.get(place);
  if (entry != null) how(entry);
  return modeAt(place) < 0 ? ENOENT : 0;
}

export function goTo(place: string): Result {
  if (!isDirectory(place)) return modeAt(place) < 0 ? ENOENT : ENOTDIR;
  pretence.directory = place;
  return 0;
}
