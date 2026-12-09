"use dough";
// What can be left to another thread
import { Descriptor, Filling, hasRoomFor, readUtf8, sys, withUtf8 } from "dough";
import { labour, wipe } from "../crypto/labours.ts";
import type { Job } from "../crypto/labours.ts";
import { GlobWalker } from "../glob/components.ts";
import { walk } from "../glob/walker.ts";
import type { Tree } from "../glob/walker.ts";
import { Problem } from "../image/picture.ts";
import { carryOut, MOST_IN_FILE } from "../image/pipeline.ts";
import type { Plan } from "../image/pipeline.ts";
import { bytesOf } from "../rust/bytes.ts";
import { Err } from "../rust/core.ts";
import * as calls from "./calls.ts";
import type { Mode } from "../lz/context.ts";
import { copyBlob } from "./copy-blob.ts";
import { resolve } from "../path/strings.ts";
import * as Disk from "./disk.ts";
import { receive, sendOff } from "./guests.ts";
import type { Visit } from "./guests.ts";
import { contextWith } from "./packing.ts";
import { pretence } from "./pretence.ts";
import { copyTree, makeTemporary } from "./trees.ts";
import { COPIED, leave } from "./rooms.ts";

const HERE = -100;
export const MOST_READ = 0x7fffffff;
/** From this size on, whoever wants a file brings the room for it: it has memory that is mapped. */
export const LARGE = 1 << 20;
/** What is longer is shared, and it takes collections on both sides to let go of it. */
export const COPIED_TEXT = 16384;
export const WANTS_ROOM = -5000;

export const enum Op {
  ReadFile,
  ReadPart,
  WriteFile,
  Describe,
  List,
  Copy,
  CopyContents,
  Open,
  Read,
  Write,
  Flush,
  Make,
  MakeAll,
  Unlink,
  RemoveDirectory,
  RemoveAll,
  Rename,
  Access,
  Pack,
  Close,
  FlushData,
  Resize,
  ChangeMode,
  ChangeOwner,
  ChangeTimes,
  DescribeSystem,
  Link,
  Symlink,
  ReadLink,
  RealPath,
  MakeTemporary,
  CopyTree,
  Develop,
  DevelopFile,
  Labour,
  Visit,
  SendOff,
  Scan,
}

export const enum Scanning {
  Dot = 1,
  Absolute = 2,
  FollowsLinks = 4,
  MindsBrokenLinks = 8,
  OnlyFiles = 16,
}

/** There and back */
export type Errand = Box<{
  op: Op;
  path: string;
  other: string;
  isInBytes: boolean;
  /** In place of the path, unless it is negative */
  fd: i32;
  /** Flags */
  how: u32;
  mode: u32;
  at: int;
  count: int;
  /** A file that is longer is not read. */
  most: int;
  bytes: Uint8Array;
  /** In place of them, what lies between `from` and `to`. It may change at any time. */
  shown: Uint8Array | null;
  from: int;
  to: int;
  /** Where in it to read to */
  into: int;
  /** What is not needed any more goes back to the thread that has made it, which collects more often. */
  spent: Uint8Array | null;
  /** For `Disk.wasRead`, with `from` */
  ticket: int;
  room: Filling | null;
  facts: BigInt64Array;
  found: Box<Disk.Listing> | null;
  matches: string[] | null;
  plan: Box<Plan> | null;
  job: Box<Job> | null;
  visit: Box<Visit> | null;
  text: string;
  /** What is read is wanted as `text`, and has come so. What is to be written is there. */
  asText: boolean;
  /** It is only done if that is brief, and has not been. */
  tries: boolean;
  flushes: boolean;
  result: int;
  /** What has failed */
  call: string;
}>;

export function errand(op: Op, call: string, path: string, how: u32 = 0, mode: u32 = 0): Errand {
  const bytes = new Uint8Array(0);
  const facts = new BigInt64Array(0);
  return {
    op,
    path,
    other: "",
    isInBytes: false,
    fd: -1,
    how,
    mode,
    at: -1,
    count: 0,
    most: MOST_READ,
    bytes,
    shown: null,
    from: 0,
    to: 0,
    into: 0,
    spent: null,
    ticket: 0,
    room: null,
    facts,
    found: null,
    matches: null,
    plan: null,
    job: null,
    visit: null,
    text: "",
    asText: false,
    tries: false,
    flushes: false,
    result: 0,
    call,
  };
}

export function takeBytes(e: Errand): Uint8Array {
  const nothing = new Uint8Array(0), all = e.bytes;
  e.bytes = nothing;
  return all;
}

export function leaveSpent(e: Errand): void {
  const spent = e.spent;
  e.spent = null;
  if (spent !== null) leave(spent);
}

function keep(e: Errand, all: Own<Uint8Array | int>): int {
  if (typeof all === "number") return all;
  e.bytes = all;
  return 0;
}

function withFile(e: Errand, flags: u32, next: string, use: (fd: Descriptor) => int): int {
  const opened =
    e.op === Op.ReadFile || e.op === Op.DevelopFile ? Disk.open(e.path, flags, 0o666) : Disk.openToReplace(e.path, flags, e.mode);
  if (typeof opened === "number") return opened;
  using fd = opened;
  e.call = next;
  return use(fd);
}

function readFile(e: Errand, fd: Descriptor): int {
  const room = e.room;
  e.room = null;
  if (room !== null) return keep(e, Disk.fillUp(fd, room, e.most));
  e.count = Disk.sizeOf(fd);
  const text = e.asText && (e.count <= COPIED_TEXT || e.count >= LARGE) ? Disk.readText(fd, e.most) : null;
  if (text !== null) return keepText(e, text);
  e.asText = false;
  if (e.count < LARGE) return keep(e, Disk.readAll<Uint8Array>(fd, e.most, few => few.slice(), many => many));
  e.call = "open";
  return WANTS_ROOM;
}

/** Without the mark of its byte order */
function readPartAsText(e: Errand, fd: Descriptor): int {
  const first = new Uint8Array(3);
  calls.readAt(fd, first, e.at);
  const mark = first[0] === 0xef && first[1] === 0xbb && first[2] === 0xbf ? 3 : 0;
  if (first[0] !== 0xff) return keepText(e, readUtf8(fd, e.at + mark, e.count - mark));
  e.asText = false;
  e.call = "open";
  return WANTS_ROOM;
}

function readPart(e: Errand, fd: Descriptor): int {
  if (e.asText) return readPartAsText(e, fd);
  const room = e.room;
  e.room = null;
  return room === null ? -22 : keep(e, Disk.fillFrom(fd, room, e.at));
}

function read(e: Errand): int {
  if (e.shown === null && e.bytes.length < e.count) e.bytes = new Uint8Array(e.count);
  const room = e.shown?.subarray(e.into, e.into + e.count) ?? e.bytes.subarray(0, e.count);
  return e.at < 0 ? calls.readNumber(e.fd, room) : calls.readNumberAt(e.fd, room, e.at);
}

function given(e: Errand): View<Uint8Array> {
  return e.shown?.subarray(e.from, e.to) ?? e.bytes.subarray(0, e.to > 0 ? e.to : e.bytes.length);
}

function withGiven(e: Errand, use: (bytes: Uint8Array) => int): int {
  return e.asText ? withUtf8(e.text, use) : use(given(e));
}

function writeFile(e: Errand, fd: Descriptor): int {
  if ((e.how & 0o4000) !== 0) sys.setFlags(fd, 4, e.how & 0o2000);
  const n = withGiven(e, bytes => Disk.replaceWith(fd, bytes, e.how));
  if (n >= 0 && e.flushes) calls.flush(fd);
  return n;
}

function writeTo(e: Errand): int {
  const n = withGiven(e, bytes => Disk.writeAllTo(e.fd, bytes));
  if (n >= 0 && e.flushes) calls.flushNumber(e.fd);
  return n;
}

function list(e: Errand): int {
  const found = e.found;
  if (found === null) return -22;
  Disk.list(found, e.how !== 0, e.count);
  if (found.error < 0) e.path = found.failedAt;
  return found.error;
}

function open(e: Errand): int {
  const fd = Disk.open(e.path, e.how, e.mode);
  return typeof fd === "number" ? fd : fd.release();
}

function describe(e: Errand): int {
  const facts = new BigInt64Array(32);
  const result = e.fd < 0 ? Disk.describePath(e.path, e.how, facts) : Disk.describeNumber(e.fd, facts);
  e.facts = facts;
  return result;
}

function describeSystem(e: Errand): int {
  const facts = new BigInt64Array(15);
  const result = Disk.atPath(e.path, p => sys.describeSystemAt(p, facts));
  e.facts = facts;
  return result;
}

function changeTimes(e: Errand): int {
  const times = new BigInt64Array(4);
  times.set(e.facts.subarray(0, 4));
  return e.fd < 0 ? Disk.atPath(e.path, p => calls.changeTimes(HERE, p, times, e.how)) : calls.changeTimesOf(e.fd, 0, times, 0);
}

function changeOwner(e: Errand): int {
  if (e.fd >= 0) return calls.changeOwnerOf(e.fd, e.at | 0, e.count | 0);
  return Disk.atPath(e.path, p => calls.changeOwner(HERE, p, e.at >>> 0, e.count >>> 0, e.how));
}

function keepText(e: Errand, text: string | int): int {
  if (typeof text === "number") return text;
  e.text = text;
  return 0;
}

/** How much has been read */
function pack(e: Errand): int {
  const context = contextWith(e.how as Mode, e.facts);
  const all = context?.all(given(e), e.count) ?? null;
  if (context === null || all === null) return -1;
  const spent = e.bytes;
  e.bytes = all;
  if (spent.length > COPIED) e.spent = spent;
  context.free();
  return context.read;
}

/** A `Problem` if it is positive */
function develop(e: Errand): int {
  const bytes: Lasting<Uint8Array> = takeBytes(e), plan = e.plan;
  return plan === null ? Problem.DecodeFailed : keep(e, carryOut(bytes, plan));
}

function developFile(e: Errand, fd: Descriptor): int {
  if (!Disk.isRegular(fd)) return -19;
  if (Disk.sizeOf(fd) > MOST_IN_FILE) return Problem.TooManyPixels;
  return keep(e, Disk.readAll<Uint8Array>(fd, e.most, few => few.slice(), many => many)) || develop(e);
}

/** The pattern is in `bytes`. `other` and the matches have a unit for each byte. */
export function scan(e: Errand, tree: Tree | null): int {
  const is = (so: Scanning): boolean => (e.how & so) !== 0;
  const follows = is(Scanning.FollowsLinks), minds = is(Scanning.MindsBrokenLinks);
  const walker = GlobWalker.initWithCwd(e.bytes, bytesOf(e.other), is(Scanning.Dot), is(Scanning.Absolute), follows, minds, is(Scanning.OnlyFiles), null);
  const failed = walk(walker, tree);
  if (!(failed instanceof Err)) return (e.matches = [...walker.matchedPaths]), 0;
  e.call = failed.error.syscall;
  e.path = failed.error.path;
  return 0 - failed.error.errno;
}

function outcome(e: Errand): int {
  "use gates";
  switch (e.op) {
    case Op.ReadFile:
      return e.fd < 0 ? withFile(e, e.how, "read", fd => readFile(e, fd)) : keep(e, Disk.readRest(e.fd, e.most));
    case Op.ReadPart:
      return withFile(e, 0, "read", fd => readPart(e, fd));
    case Op.WriteFile:
      return e.fd < 0 ? withFile(e, e.how, "write", fd => writeFile(e, fd)) : writeTo(e);
    case Op.Describe:
      return describe(e);
    case Op.List:
      return list(e);
    case Op.Copy:
      return Disk.copyFile(e.path, e.other, (e.how & 1) !== 0, (e.how & 4) !== 0);
    case Op.CopyContents:
      return copyBlob(e);
    case Op.Open:
      return open(e);
    case Op.Read:
      return read(e);
    case Op.Write:
      return withGiven(e, bytes => (e.at < 0 ? calls.writeNumber(e.fd, bytes) : calls.writeNumberAt(e.fd, bytes, e.at)));
    case Op.Flush:
      return calls.flushNumber(e.fd);
    case Op.Make:
      return Disk.atPath(e.path, p => calls.makeDirectory(HERE, p, e.mode));
    case Op.MakeAll:
      return Disk.makeAll(e.path, e.mode);
    case Op.Unlink:
      return Disk.atPath(e.path, p => calls.unlink(HERE, p, 0));
    case Op.RemoveDirectory:
      return Disk.atPath(e.path, p => calls.removeDirectory(HERE, p, 0x200));
    case Op.RemoveAll:
      return Disk.removeAll(e.path);
    case Op.Rename:
      return Disk.atPath(e.path, a => Disk.atPath(e.other, b => calls.rename(HERE, a, HERE, b)));
    case Op.Access:
      return Disk.atPath(e.path, p => calls.access(HERE, p, e.mode));
    case Op.Labour:
      return keep(e, (e.job === null ? null : labour(e.job)) ?? -1);
    case Op.Visit:
      return e.visit === null ? -1 : receive(e.visit, e.how as Mode, e.facts, e.bytes);
    case Op.SendOff:
      return sendOff(e.count);
    case Op.Scan:
      return scan(e, null);
    case Op.Pack:
      return pack(e);
    case Op.Close:
      return Disk.close(e.fd);
    case Op.FlushData:
      return calls.flushData(e.fd);
    case Op.Resize:
      return e.fd < 0 ? Disk.atPath(e.path, p => calls.resizeAt(p, e.count)) : calls.resizeNumber(e.fd, e.count);
    case Op.ChangeMode:
      return e.fd < 0 ? Disk.atPath(e.path, p => calls.changeModeOfPath(HERE, p, e.mode)) : calls.changeModeOf(e.fd, e.mode);
    case Op.ChangeOwner:
      return changeOwner(e);
    case Op.ChangeTimes:
      return changeTimes(e);
    case Op.DescribeSystem:
      return describeSystem(e);
    case Op.Link:
      return Disk.atPath(e.path, a => Disk.atPath(e.other, b => calls.link(HERE, a, HERE, b, 0)));
    case Op.Symlink:
      return Disk.atPath(e.path, a => Disk.atPath(e.other, b => calls.symlink(a, HERE, b)));
    case Op.ReadLink:
      return keepText(e, Disk.readLink(e.path));
    case Op.RealPath:
      return keepText(e, Disk.realPath(e.how === 0 ? e.path : resolve(false, 2, i => (i === 0 ? e.text : e.path))));
    case Op.MakeTemporary:
      return makeTemporary(e);
    case Op.CopyTree:
      return copyTree(e);
    case Op.Develop:
      return develop(e);
    case Op.DevelopFile:
      return withFile(e, 0o4000, "read", fd => developFile(e, fd));
  }
}

function outcomeIfBrief(e: Errand): int {
  if (e.op === Op.Write) return (e.tries = !Disk.writesBriefly(e.fd)) ? 0 : outcome(e);
  const size = Disk.regularSizeAt(e.path, true);
  if (e.op !== Op.ReadFile && e.op !== Op.ReadPart) {
    e.tries = size === Disk.AGAIN || (e.op === Op.Copy && (size >= LARGE || Disk.regularSizeAt(e.other, true) === Disk.AGAIN));
    return e.tries ? 0 : outcome(e);
  }
  const at = Math.min(Math.max(e.at, 0), Math.max(size, 0)), count = Math.min(size - at, e.count);
  e.tries = size === Disk.AGAIN || size === 0 || count >= LARGE || count > e.most;
  if (e.tries || size < 0) return size;
  const text = e.asText && count > 0 && count <= COPIED_TEXT && !pretence.isOn ? Disk.readRegularText(e.path, at, count) : null;
  const first = e.op === Op.ReadPart && typeof text === "string" ? text.charCodeAt(0) : 0;
  e.asText = text !== null && first !== 0xfffd;
  if (text === null || !e.asText) return keep(e, Disk.readRegular(e.path, at, count, true));
  return keepText(e, typeof text === "string" && first === 0xfeff ? text.slice(1) : text);
}

export function perform(e: Errand): void {
  Disk.spelling.isInBytes = e.isInBytes;
  try {
    e.result = e.tries ? outcomeIfBrief(e) : outcome(e);
    while (e.result === -4 && e.op !== Op.Close && e.op !== Op.Visit && e.op !== Op.SendOff) e.result = outcome(e);
  } catch {
    e.result = -12;
  }
  Disk.spelling.isInBytes = false;
}

/** How long the last was that has been asked for */
export const files = { usual: 0 as int, listed: 1024 as int };

/** Numbers to which one has not been able to write briefly */
const doubtful = new Int32Array(64);

export function isDoubtful(fd: i32): boolean {
  return fd < 3 || doubtful[fd & 63] === fd;
}

/** It is back. */
export function learnFrom(e: Errand): void {
  if (e.tries && e.op === Op.Write) doubtful[e.fd & 63] = e.fd;
  if (e.op === Op.List && e.how === 0) files.listed = e.found?.names.length ?? 0;
  if (e.op <= Op.ReadPart && e.result >= 0) files.usual = e.tries ? e.result : Math.max(e.bytes.length, e.text.length);
  if (e.ticket !== 0 && e.result >= 0 && !e.tries) Disk.wasRead(e.ticket, e.from, e.op === Op.Read ? e.result : e.to - e.from);
}

/** Nobody wants the result. */
export function giveUp(e: Errand): void {
  const opened = e.op === Op.Open && e.result >= 0 ? Descriptor.adopt(e.result) : -1;
  if (typeof opened !== "number") opened[Symbol.dispose]();
}

/** It is not going to be done. */
export function callOff(e: Own<Errand | null>): void {
  const job = e?.job ?? null;
  if (job !== null) wipe(job);
}

/** Whether it is done. `count` is at most how much is wanted from `at` on. */
export function readAtOnce(e: Errand, mayWait: boolean, tooMuch: int): boolean {
  const size = Disk.regularSizeAt(e.path, mayWait);
  if (size === Disk.AGAIN || size === 0) return (e.asText &&= e.op === Op.ReadFile), false;
  const at = Math.min(Math.max(e.at, 0), Math.max(size, 0));
  const count = Math.min(size - at, e.count);
  if (size < 0 || count > e.most || !hasRoomFor(count)) return (e.result = size < 0 ? size : -12), true;
  files.usual = count;
  e.asText &&= count >= LARGE && count <= Disk.MOST_TEXT && !pretence.isOn;
  if (e.asText) return (e.count = count), false;
  if (count >= tooMuch) return (e.room = new Filling(count)), false;
  e.result = keep(e, Disk.readRegular(e.path, at, count, mayWait));
  e.ticket = Disk.takeTicket();
  e.from = at;
  e.to = at + count;
  return e.result !== Disk.AGAIN;
}

/** What is only read */
export function openOrCloseAtOnce(e: Errand): boolean {
  if (e.op === Op.Close) return Disk.closesAtOnce(e.fd) && ((e.result = Disk.close(e.fd)), true);
  const opened = e.how === 0 ? Disk.openNearby(e.path) : Disk.AGAIN;
  e.result = typeof opened === "number" ? opened : opened.release();
  return e.result !== Disk.AGAIN;
}

export function describeAtOnce(e: Errand): boolean {
  const found = Disk.openCached(e.path, false, e.how === 0);
  if (typeof found === "number") return (e.result = found) !== Disk.AGAIN;
  using fd = found;
  const facts = new BigInt64Array(32);
  e.result = calls.describeNumber(fd.number, Disk.NOWHERE, 0x1000, 0xfff, facts);
  e.facts = facts;
  return true;
}
