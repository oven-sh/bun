"use dough";
// What an image counts on in the file system
import { Descriptor, excused, int, Path, sys } from "dough";
import * as E from "../index.ts";
import { compiled } from "./compiled.ts";
import { dirname } from "./system.ts";

const HERE = -100;
const OF_LINK = 0x100;
const status = new BigInt64Array(18);
/** Device, inode, size, and when it was written and changed. */
const TELLING = new Uint8Array([0, 1, 6, 11, 12, 13, 14]);
/** In milliseconds. What is changed again that soon may get the same time. */
const GRAIN = 50;

class Fact {
  constructor(readonly holds: () => boolean) {}
}

/** The facts hold as long as it stays the same. */
class Stamp {
  readonly facts: Fact[] = [];
  askedFor: E.Later | null = null;
  private readonly marks = new BigInt64Array(7);
  private readonly isSure: boolean;

  constructor(
    private readonly path: Path,
    private readonly name: Path,
  ) {
    const isHandedOn = compiled.main !== "" && !compiled.runsInPlace, exists = !isHandedOn && sys.describePath(HERE, this.path, status, 0) === 0;
    this.isSure = exists && Date.now() - Number(status[13]) * 1000 - Number(status[14]) / 1e6 > GRAIN;
    for (let i = 0; i < 7 && exists; i++) this.marks[i] = status[TELLING[i] % 18];
  }

  private goesOn(looked: int): boolean {
    let isSame = this.isSure && E.imaging.isByThisUser && looked === 0;
    for (let i = 0; i < 7; i++) isSame &&= this.marks[i] === status[TELLING[i] % 18];
    return isSame || this.facts.every(f => f.holds());
  }

  holds(): boolean {
    return this.goesOn(sys.describePath(HERE, this.path, status, 0));
  }

  holdsIn(directory: Descriptor): boolean {
    return this.goesOn(sys.describeAt(directory, this.name, status, 0));
  }
}

/** The way to it is only gone once. */
class Folder {
  readonly stamps: Stamp[] = [];

  constructor(private readonly path: Path) {}

  holds(): boolean {
    const opened = this.stamps.length < 3 ? -1 : sys.open(HERE, this.path, 0o10200000, 0);
    if (typeof opened === "number") return this.stamps.every(s => s.holds());
    using fd = opened;
    for (const s of this.stamps) if (!s.holdsIn(fd)) return false;
    return true;
  }
}

const stamps = new Map<string, Stamp>();
const folders = new Map<string, Folder>();
const asked = new Set<string>();

function stampOf(path: string, isDirectory: boolean): Stamp {
  const known = stamps.get(path);
  if (known !== undefined) return known;
  const slash = path.lastIndexOf("/"), directory = isDirectory ? path : path.slice(0, Math.max(slash, 1));
  const s = new Stamp(Path.of(path)!, Path.of(isDirectory ? "." : path.slice(slash + 1))!);
  if (!folders.has(directory)) folders.set(directory, new Folder(Path.of(directory)!));
  folders.get(directory)!.stamps.push(s);
  stamps.set(path, s);
  return s;
}

function kindAt(path: string, how: 0 | 0x100): int {
  return sys.describePath(HERE, Path.of(path)!, status, how) === 0 ? int((status[3] >> 12n) & 15n) : 0;
}

const DIRECTORY = 4;
const FILE = 8;
const LINK = 10;

function isPlain(path: string): boolean {
  return !["/./", "/../", "//"].some(odd => (path + "/").includes(odd));
}

/** ext4, XFS, Btrfs, ZFS, F2FS, tmpfs, overlay, SquashFS, EROFS, NFS, FUSE, 9P */
const STORES: int[] = [0xef53, 0x58465342, 0x9123683e, 0x2fc12fc1, 0xf2f52010, 0x01021994, 0x794c7630, 0x73717368, 0xe0f5e1e2, 0x6969, 0x65735546, 0x01021997];

/** It is where files stay as they have been written. */
function isStored(path: string): boolean {
  const opened = sys.open(HERE, Path.of(path)!, 0o10000000, 0);
  if (typeof opened === "number") return path !== "/" && isStored(dirname(path));
  using fd = opened;
  const about = new BigInt64Array(15);
  return sys.describeSystem(fd, about) === 0 && STORES.includes(int(about[0] & 0xffffffffn));
}

function isPlainToSee(path: string): boolean {
  const result = sys.describePath(HERE, Path.of(path)!, status, 0);
  return result === 0 || result === -2 || result === -20;
}

function isOrdinary(path: string): boolean {
  return path.startsWith("/") && !path.startsWith("/$bunfs/") && !path.includes("\0") && excused(() => isPlainToSee(path) && isStored(path));
}

function note<T>(question: string, by: Stamp | null, ask: () => T, isSame: Own<(before: T) => boolean>): T {
  const answer = ask(), fact = new Fact(() => isSame(answer)), later = E.ahead.now;
  if (later !== null && by?.askedFor !== later) E.goesBy("a file", () => (by ?? fact).holds());
  if (by !== null) by.askedFor = later;
  if (asked.has(question)) return answer;
  asked.add(question);
  if (by === null) E.countOn(question, () => fact.holds());
  else by.facts.push(fact);
  return answer;
}

/** The directory that would change. */
function guardOf(path: string, followsLink: boolean): Stamp | null {
  if (!isPlain(path)) return null;
  let entry = path;
  while (entry !== "/" && kindAt(dirname(entry), 0) !== DIRECTORY) entry = dirname(entry);
  const s = stampOf(dirname(entry), true);
  return (followsLink || entry !== path) && kindAt(entry, OF_LINK) === LINK ? null : s;
}

/** `ask` only tells whether there is such an entry, of what kind it is, or where it points. */
export function aboutEntry<T extends string | int | boolean | null>(what: string, path: string, followsLink: boolean, ask: Own<() => T>): T {
  if (!isOrdinary(path)) return ask();
  return excused(() => note<T>(what + path, guardOf(path, followsLink), ask, before => ask() === before));
}

/** `read` gives null if it cannot be read. */
export function aboutText(what: string, path: string, read: Own<() => string | null>): string | null {
  const kind = isOrdinary(path) ? excused(() => kindAt(path, 0)) : -1;
  if (kind === 0) return aboutEntry<string | null>(what, path, true, read);
  if (kind !== FILE) return read();
  const s = excused<Stamp>(() => stampOf(path, false));
  const text = excused(read);
  if (text === null) E.refuse("it cannot be read");
  const digest = (t: string | null): string => (t === null ? "" : E.digest(t));
  note<string>(what + path, text === null ? null : s, () => digest(text), before => digest(read()) === before);
  return text;
}

/** `find` gives what the addition has of its text. */
export function aboutShelved(path: string, find: () => E.Source | null, read: Own<() => string | null>): E.Source | null {
  if (!isOrdinary(path)) return null;
  const s = excused<Stamp>(() => stampOf(path, false)), found = excused(find);
  if (found !== null) note<string>("s" + path, s, () => E.digestOf(found), before => E.digest(read() ?? "") === before);
  return found;
}

export function sameDirectory(): string {
  const here = excused(() => process.cwd());
  E.countOn("the directory", () => process.cwd() === here);
  return here;
}

export function isRegularFile(path: string): boolean {
  return !path.includes("\0") && kindAt(path, 0) === FILE;
}

if (E.imaging.isOn) {
  E.countOn("a file", () => {
    for (const f of folders.values()) if (!f.holds()) return false;
    return true;
  });
}
