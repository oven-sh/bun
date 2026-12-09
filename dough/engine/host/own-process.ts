"use dough";
// What a process does to itself and to its terminal, and what it finds out about its network
import { atom, countIsolates, dieOf, int, load32, leaveTerminal, replaceProcess, sleep, store32, sys } from "dough";
import { isMainThread } from "node:worker_threads";
import { dismissSpare } from "./lines.ts";
import { format6 } from "../../bun/net/address.ts";
import { attribute, list, Listing } from "../../bun/net/interfaces.ts";
import { dismissRunners } from "../../bun/sys/pool.ts";
import { inPlaceOf } from "../../bun/sys/preloaded.ts";
import type { Preloaded } from "../../bun/sys/preloaded.ts";
import * as E from "../index.ts";
import { Args, JSObject } from "../index.ts";
import type { JS } from "../index.ts";
import { Borrowed, credit } from "./debts.ts";
import { succeeded } from "./processes.ts";
import { withoutMask } from "./signals.ts";
import { bytesOf, expose, integer, text } from "./system.ts";

function limitOf(resource: int): JS {
  const limit = new BigUint64Array(2);
  if (resource < 0 || resource > 11 || sys.getLimit(0, resource, 0, limit) < 0) return undefined;
  return E.arrayOf([...limit].map<JS>(n => (n === 0xffffffffffffffffn ? "unlimited" : Number(n))));
}

export function endWithoutLoop(errno: int): never {
  const limit = new BigUint64Array(2), more = "ulimit -n 2147483646\n";
  sys.getLimit(0, 7, 0, limit);
  const advice = ")\n\nCurrent limit: " + limit[0] + "\n\nTo fix this, try running:\n\n  ";
  const forAll = 'sudo echo -e "\\nfs.file-max=2147483646\\n" >> /etc/sysctl.conf\n  sudo sysctl -p\n';
  const onlyHere = "\nThat will only work for the current shell. To fix this for the entire system, run:\n\n  ";
  if (errno === -24) console.error("\nerror: bun ran out of file descriptors (ProcessFdQuotaExceeded" + advice + more + onlyHere + forAll);
  else if (errno === -23) console.error("\nerror: Your computer ran out of file descriptors (SystemFdQuotaExceeded" + advice + forAll + "  " + more);
  else if (errno === -28) console.error("error: The processes of this user ran out of epoll watches. To fix this, raise /proc/sys/fs/epoll/max_user_watches");
  else console.error(errno === -12 ? "error: The kernel has no memory left for an event loop" : "error: failed to create the event loop: errno " + -errno);
  process.exit(1);
}

const NOT_PERMITTED = -1;
const UNCHANGED = 4294967295;

/** The system changes who a thread is, and new threads take after the one that makes them. No other thread may keep what is given up. */
function isAlone(): boolean {
  if (!isMainThread || !dismissRunners()) return false;
  E.dismissHelper();
  dismissSpare();
  for (let i = 0; i < 200 && countIsolates() > 0; i++) sleep(1);
  return countIsolates() === 0;
}

function changer(b: JSObject, name: Atom, now: Own<() => i64>, change: Own<(id: u32) => int>): void {
  expose(b, name, 1, (self, args) => {
    const id = integer(args.at(0), "id", 0, UNCHANGED);
    return 0 + (isAlone() ? change(id) : id === int(now()) ? 0 : NOT_PERMITTED);
  });
}

function groups(): JS {
  const few = new Uint32Array(64), found = sys.fewGroups(64, few);
  if (found >= 0) return E.arrayOf([...few.subarray(0, found)].map<JS>(id => 0 + id));
  const all = new Uint32Array(65536);
  const count = succeeded(sys.groups(65536, all), "getgroups");
  return E.arrayOf([...all.subarray(0, count)].map<JS>(id => 0 + id));
}

function setGroups(ids: JS[]): int {
  if (ids.length > 65536) return -22;
  const all = new Uint32Array(65536);
  ids.forEach((id, i) => void (all[i] = integer(id, "id", 0, UNCHANGED)));
  return isAlone() ? sys.setGroups(ids.length, all) : NOT_PERMITTED;
}

function abort(): never {
  return dieOf(6, sys.processNumber());
}

// ── terminals ──

/** Of a `struct termios` */
const SIZE = 36;
const atFirst = new Uint8Array(SIZE);
let changed: i32 = -1;

function makeRaw(t: Uint8Array): void {
  store32(t, 0, (load32(t, 0) & ~(0o2 | 0o400 | 0o20 | 0o40 | 0o2000)) >>> 0);
  store32(t, 4, (load32(t, 4) | 0o4) >>> 0);
  store32(t, 8, (load32(t, 8) | 0o60) >>> 0);
  store32(t, 12, (load32(t, 12) & ~(0o10 | 0o2 | 0o100000 | 0o1)) >>> 0);
  t[17 + 5] = 0;
  t[17 + 6] = 1;
}

let listener: ((fd: i32, settings: Uint8Array) => void) | null = null;

/** Which one is to be restored, and how */
export function tellOfTerminal(to: Own<(fd: i32, settings: Uint8Array) => void>): void {
  listener = to;
  if (changed >= 0) listener(changed, atFirst);
}

/** `state` has the settings to go back to, and whether it is raw. The result is the errno. */
export function setRaw(fd: i32, yes: boolean, state: Uint8Array): int {
  if (state.length <= SIZE) return 22;
  if (state[SIZE] === Number(yes)) return 0;
  if (yes) {
    const result = sys.getTerminal(fd, 0x5401, state);
    if (result < 0) return -result;
    if (changed < 0) atFirst.set(state.subarray(0, SIZE));
    if (changed < 0 && fd >= 0 && fd <= 2 && !atStart.has(fd)) leaveTerminal(fd, atFirst);
    if (changed < 0) changed = fd;
    listener?.(changed, atFirst);
  }
  const wanted = state.slice(0, SIZE);
  if (yes) makeRaw(wanted);
  const result = sys.setTerminal(fd, 0x5403, wanted);
  if (result === 0) state[SIZE] = yes ? 1 : 0;
  return -result;
}

const atStart = new Map<i32, Uint8Array>();

/** Who writes to a pipe leaves the terminal to who reads from it. */
export function noteTerminals(): void {
  atStart.clear();
  for (const fd of [1, 0, 2] as Int<0, 2>[]) {
    const settings = new Uint8Array(SIZE), isTerminal = sys.getTerminal(fd, 0x5401, settings) === 0;
    if (!isTerminal && fd === 1) return;
    if (!isTerminal) continue;
    if (isMainThread) leaveTerminal(fd, settings);
    atStart.set(fd, settings);
  }
}

export function restoreTerminal(): void {
  if (changed < 0 && atStart.size === 0) return;
  const stopsInBackground = new BigUint64Array([1n << 21n]);
  sys.maskSignals(0, stopsInBackground, 0, 8);
  if (changed >= 0) sys.setTerminal(changed, 0x5402, atFirst);
  for (const [fd, settings] of atStart) sys.setTerminal(fd, 0x5402, settings);
  sys.maskSignals(1, stopsInBackground, 0, 8);
}

function sizeOf(fd: i32): JS {
  const size = new Uint16Array(4);
  return sys.terminalSize(fd, 0x5413, size) < 0 ? undefined : E.arrayOf([0 + size[1], 0 + size[0]]);
}

// ── interfaces ──

function nameIn(bytes: Uint8Array | null): string {
  return bytes === null ? "" : new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes).replaceAll("\0", "");
}

function textOfAddress(bytes: Uint8Array): string {
  return bytes.length === 16 ? format6(bytes) : [...bytes].join(".");
}

class Link {
  constructor(
    readonly name: string,
    readonly flags: u32,
    readonly mac: string,
  ) {}
}

function describe(link: Link, address: Uint8Array, prefix: u8, scope: u32): JS {
  const mask = new Uint8Array(address.length);
  for (let i = 0; i < mask.length; i++) mask[i] = (0xff00 >> Math.min(Math.max(prefix - 8 * i, 0), 8)) & 255;
  const o = E.objectWith("address", textOfAddress(address));
  o.setProp("cidr", textOfAddress(address) + "/" + prefix);
  o.setProp("netmask", textOfAddress(mask));
  o.setProp("family", address.length === 16 ? "IPv6" : "IPv4");
  o.setProp("mac", link.mac);
  o.setProp("internal", (link.flags & 8) !== 0);
  if (address.length === 16) o.setProp("scopeid", 0 + scope);
  return o;
}

function note(all: JSObject, text: string, entry: JS): void {
  const name = E.keyOfString(text);
  if (!all.hasOwn(name)) all.create(name, E.arrayOf([]));
  const list = E.getV(all, name) as E.JSArray;
  E.setIndex(list, list.length, entry);
}

const macOf = (bytes: Uint8Array): string => [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join(":");
const ipIn = (address: Uint8Array): Uint8Array => (address.length === 28 ? address.slice(8, 24) : address.slice(4, 8));

function interfacesOf(other: Preloaded): JS {
  const all = E.newObject(), macs = new Map<string, string>();
  other.eachInterface((name, flags, address) => void (address.length === 20 && macs.set(nameIn(name), macOf(address.subarray(12, 18)))));
  const result = other.eachInterface((name, flags, address, mask) => {
    if ((flags & 0x41) !== 0x41 || (address.length !== 16 && address.length !== 28)) return;
    const link = new Link(nameIn(name), flags, macs.get(nameIn(name)) ?? macOf(new Uint8Array(6)));
    const prefix = [...ipIn(mask)].reduce<int>((sum, byte) => sum + Math.clz32(~byte << 24 | 0x800000), 0);
    note(all, link.name, describe(link, ipIn(address), prefix & 255, address.length === 28 ? load32(address, 24) : 0));
  });
  succeeded(result, "getifaddrs");
  return all;
}

function networkInterfaces(): JS {
  const other = inPlaceOf("getifaddrs");
  if (other !== null) return interfacesOf(other);
  const links = new Map<u32, Link>();
  const named = list(Listing.Links, body => {
    const mac = attribute(body, 16, 1) ?? new Uint8Array(6);
    links.set(load32(body, 4), new Link(nameIn(attribute(body, 16, 3)), load32(body, 8), macOf(mac.length < 6 ? new Uint8Array(6) : mac.slice(0, 6))));
  });
  succeeded(named, "getifaddrs");
  const all = E.newObject();
  const result = list(Listing.Addresses, body => {
    const link = links.get(load32(body, 4));
    const address = attribute(body, 8, 2) ?? attribute(body, 8, 1);
    if (link === undefined || address === null || (link.flags & 0x41) !== 0x41 || (address.length !== 4 && address.length !== 16)) return;
    const isLocal = address[0] === 0xfe && (address[1] & 0xc0) === 0x80;
    const name = nameIn(attribute(body, 8, 3)) || link.name, shown = name === link.name ? link : new Link(name, link.flags, macOf(new Uint8Array(6)));
    note(all, name, describe(shown, address, body[1], isLocal ? load32(body, 4) : 0));
  });
  succeeded(result, "getifaddrs");
  return all;
}

/** A data property, to look at */
function defer(on: E.GlobalObject, name: Atom, make: JS): undefined {
  const settle = (value: JS): JS => {
    on.settle(name, E.dataDesc(value, E.P.All));
    return value;
  };
  const borrowed = credit.isGiven ? new Borrowed() : null;
  const getter = E.newNative(name, 0, () => {
    const own = on.peekOwn(name).value;
    if (own instanceof E.Deferred && own.takeReady()) return on.getProp(name);
    if (E.ahead.now !== null) E.usesProperty(on, name, true);
    const value = borrowed === null ? E.callToKeep(make) : borrowed.get(() => E.callToKeep(make));
    return borrowed?.isSettled() === false ? value : settle(value);
  });
  const setter = E.newNative(name, 1, (self, args) => void (self === on ? settle(args.at(0)) : E.setOnReceiver(name, args.at(0), self)));
  const deferred = new E.Deferred(getter, setter);
  if (E.imaging.isOn) E.permitted.set(getter, true), E.patient.add(getter);
  if (name === "pid") (deferred.find = () => sys.processNumber()), (deferred.sample = 4242);
  deferred.isMadeFirst = on !== E.realm.global;
  on.append(name, deferred, E.P.Enumerable | E.P.Accessor | E.P.Configurable);
}

/** The function that asks */
function isCalledByHost(): boolean {
  let count = 0;
  let isInternal = true;
  E.eachFrame(fn => ((isInternal = fn.code.source.isInternal), ++count < 2));
  return isInternal;
}

function isDeferred(o: JS, name: string): boolean {
  return o instanceof E.GlobalObject && o.peekOwn(atom(name)).value instanceof E.Deferred;
}

/** 1: a pipe, 2: a socket */
function kindOfStandard(number: i32): int {
  const status = new BigInt64Array(18);
  const kind = sys.describeNumberBriefly(number, status) < 0 ? 0 : int(status[3] & 0o170000n);
  return kind === 0o010000 ? 1 : kind === 0o140000 ? 2 : 0;
}

/** Of a standard stream. The result is 0 or the errno, negated. */
function setBlocking(number: i32, yes: boolean): int {
  const copy = sys.duplicate(number, 1030, 3);
  if (typeof copy === "number") return copy;
  using fd = copy;
  const flags = sys.getFlags(fd, 3);
  return flags < 0 ? flags : sys.setFlags(fd, 4, yes ? flags & 0o2000 : (flags & 0o2000) | 0o4000);
}

function texts(v: JS): string[] {
  return E.listFrom(v).map(s => text(s, "argument"));
}

function fdAt(args: Args): i32 {
  return integer(args.at(0), "fd", -2147483648, 2147483647);
}

export function exposeOwnProcess(b: JSObject): void {
  expose(b, "newDeferring", 2, (self, args) => {
    const [made, from] = [new E.GlobalObject(E.rootShape(E.toObject(args.at(0)))), args.at(1)];
    if (from instanceof JSObject) for (const key of from.ownKeys()) made.append(key, from.getProp(key), E.P.All);
    return made;
  });
  expose(b, "defer", 3, (self, args) => defer(args.at(0) as E.GlobalObject, atom(text(args.at(1), "name")), args.at(2)));
  expose(b, "isDeferred", 2, (self, args) => isDeferred(args.at(0), text(args.at(1), "name")));
  expose(b, "setBlocking", 2, (self, args) => 0 + setBlocking(integer(args.at(0), "fd", 0, 2), args.at(1) === true));
  expose(b, "kindOfStandard", 1, (self, args) => 0 + kindOfStandard(integer(args.at(0), "fd", 0, 2)));
  expose(b, "isCalledByHost", 0, () => isCalledByHost());
  expose(b, "limitOf", 1, (self, args) => limitOf(integer(args.at(0), "resource", 0, 11)));
  expose(b, "pid", 0, () => sys.processNumber());
  expose(b, "ppid", 0, () => sys.parentNumber());
  expose(b, "getuid", 0, () => int(sys.user()));
  expose(b, "geteuid", 0, () => int(sys.effectiveUser()));
  expose(b, "getgid", 0, () => int(sys.group()));
  expose(b, "getegid", 0, () => int(sys.effectiveGroup()));
  changer(b, "setuid", () => sys.user(), id => sys.setUser(id));
  changer(b, "seteuid", () => sys.effectiveUser(), id => sys.setUsers(UNCHANGED, id, UNCHANGED));
  changer(b, "setgid", () => sys.group(), id => sys.setGroup(id));
  changer(b, "setegid", () => sys.effectiveGroup(), id => sys.setAllGroups(UNCHANGED, id, UNCHANGED));
  expose(b, "getgroups", 0, () => groups());
  expose(b, "setgroups", 1, (self, args) => 0 + setGroups(E.listFrom(args.at(0))));
  expose(b, "abort", 0, () => abort());
  expose(b, "execve", 3, (self, args) => {
    const path = text(args.at(0), "execPath");
    const words = texts(args.at(1));
    const environment = texts(args.at(2));
    return 0 + withoutMask(() => replaceProcess(path, words, environment));
  });
  expose(b, "setRawMode", 3, (self, args) => 0 + setRaw(fdAt(args), E.toBoolean(args.at(1)), bytesOf(args.at(2), "state")));
  expose(b, "windowSize", 1, (self, args) => sizeOf(fdAt(args)));
  expose(b, "networkInterfaces", 0, () => networkInterfaces());
}
