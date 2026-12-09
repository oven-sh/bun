"use dough";
import { asciiLower, getenv, isWithThreads, latin1 } from "dough";
import { existsSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { Civil, DAY, firstDayOf, HOUR, modulo, SECOND, weekDay } from "./date-math.ts";

class Period {
  /** What `toString()` of a date ends in */
  shown: string | null = null;

  constructor(
    /** What is added to UTC. */
    readonly offset: int,
    readonly name: string,
    readonly isSummer: boolean = false,
  ) {}

  turned(): Period {
    return new Period(this.offset, this.name, !this.isSummer);
  }
}

const FOREVER = 9007199254740991;
const YEAR_2100 = 4102444800000;

/** When the clocks change each year: the day may be beyond the month, and the time is that on the clock. */
class Change {
  constructor(
    readonly month: int,
    readonly day: int,
    /** The nearest of these, from that day on or back. Negative for any. */
    readonly weekDay: int,
    readonly looksBack: boolean,
    readonly time: int,
  ) {}

  in(year: int): int {
    const day = firstDayOf(year, this.month) + this.day - 1;
    if (this.weekDay < 0) return day * DAY + this.time;
    const away = this.looksBack ? 0 - modulo(weekDay(day) - this.weekDay, 7) : modulo(this.weekDay - weekDay(day), 7);
    return (day + away) * DAY + this.time;
  }
}

class Summer {
  constructor(
    readonly period: Period,
    readonly from: Change,
    readonly to: Change,
  ) {}
}

/** For the format that POSIX gives the variable `TZ`, as in `EST5EDT,M3.2.0,M11.1.0`. */
class RuleReader {
  at = 0;
  constructor(readonly text: string) {}

  skip(c: string): boolean {
    if (!this.text.startsWith(c, this.at)) return false;
    this.at++;
    return true;
  }

  name(): string {
    const from = this.at;
    if (this.skip("<")) this.at = this.text.indexOf(">", from) + 1;
    else while (this.at < this.text.length && this.text.charCodeAt(this.at) >= 65) this.at++;
    return this.text.slice(from, this.at);
  }

  number(): int {
    let n = 0;
    for (; this.at < this.text.length && (this.text.charCodeAt(this.at) ^ 48) < 10; this.at++) {
      n = (n * 10 + (this.text.charCodeAt(this.at) ^ 48)) & 1023;
    }
    return n;
  }

  time(): int {
    const sign = this.skip("-") ? -1 : 1;
    this.skip("+");
    let seconds = this.number() * 3600;
    if (this.skip(":")) seconds += this.number() * 60;
    if (this.skip(":")) seconds += this.number();
    return 0 + sign * seconds * SECOND;
  }

  change(): Change {
    const kind = this.skip("M") ? "M" : this.skip("J") ? "J" : "";
    const first = this.number();
    const week = this.skip(".") ? this.number() : 0;
    const day = this.skip(".") ? this.number() : 0;
    const time = this.skip("/") ? this.time() : 2 * HOUR;
    if (kind === "M") return week < 5 ? new Change(first - 1, 7 * week - 6, day, false, time) : new Change(first, 0, day, true, time);
    if (kind === "J" && first >= 60) return new Change(2, first - 59, -1, false, time);
    return new Change(0, kind === "J" ? first : first + 1, -1, false, time);
  }
}

export class Zone {
  id = "UTC";
  /** When each of `periods` begins. */
  readonly starts: int[] = [];
  readonly periods: Period[] = [];
  /** What holds after the last start. */
  standard = new Period(0, "UTC");
  summer: Summer | null = null;
  private known = this.standard;
  private from = 0;
  private to = 0;
  private searches = 0;

  readRule(text: string): void {
    const r = new RuleReader(text);
    const name = r.name();
    if (name.length < 3 || r.at === text.length) return;
    this.standard = new Period(0 - r.time(), name);
    const other = r.name();
    if (other === "") return;
    let period = new Period(r.at === text.length || text[r.at] === "," ? this.standard.offset + HOUR : 0 - r.time(), other, true);
    if (period.offset < this.standard.offset) [period, this.standard] = [period.turned(), this.standard.turned()];
    const changes = r.skip(",") ? r : new RuleReader("M3.2.0,M11.1.0");
    const from = changes.change();
    changes.skip(",");
    this.summer = new Summer(period, from, changes.change());
  }

  /** The format of RFC 8536. */
  readFile(bytes: Uint8Array): void {
    const byte = (at: int): u8 => (at < bytes.length ? bytes[at] : 0);
    const word = (at: int): i32 => (byte(at) << 24) | (byte(at + 1) << 16) | (byte(at + 2) << 8) | byte(at + 3);
    const count = (header: int, i: int): int => word(header + 20 + 4 * i) & 0xfffff;
    const size = (h: int, time: int): int =>
      44 + count(h, 0) + count(h, 1) + count(h, 2) * (time + 4) + count(h, 3) * (time + 1) + count(h, 4) * 6 + count(h, 5);
    const text = (from: int, end: u8): string => {
      let s = "";
      for (let i = from; i < bytes.length && bytes[i] !== end; i++) s += String.fromCharCode(bytes[i]);
      return s;
    };
    if (word(0) !== 0x545a6966 || bytes.length < 44) return;
    const time = bytes[4] === 0 ? 4 : 8;
    const header = time === 4 ? 0 : size(0, 4);
    const end = header + size(header, time);
    if (end > bytes.length || count(header, 4) === 0) return;
    const indices = header + 44 + count(header, 3) * time;
    const types = indices + count(header, 3);
    const all: Period[] = [];
    const names = types + count(header, 4) * 6;
    for (let at = types; at < names; at += 6) all.push(new Period(word(at) * SECOND, text(names + byte(at + 5), 0), byte(at + 4) !== 0));
    this.starts.push(-FOREVER);
    this.periods.push(all[0]);
    for (let i = 0; i < count(header, 3); i++) {
      const at = header + 44 + i * time;
      const seconds = time === 4 ? word(at) : Math.min(Math.max(word(at), -2000), 2000) * 4294967296 + (word(at + 4) >>> 0);
      this.starts.push(seconds * SECOND);
      this.periods.push(all[Math.min(bytes[indices + i], all.length - 1)]);
    }
    this.standard = this.periods[this.periods.length - 1];
    if (time === 8) this.readRule(text(end + 1, 10));
    this.turnWinters();
  }

  /** See `facts_of_zone` in tools/from-rust/configs/icu/entry.rs. */
  readFacts(facts: Lasting<number[]>): void {
    const rule = 1 + 3 * (facts[0] & 0xffff), kinds: Period[] = [];
    for (let at = 1; at < rule; at += 3) {
      const offset = facts[at + 1] | 0, isSummer = facts[at + 2] !== 0;
      const known = kinds.find(kind => kind.offset === offset && kind.isSummer === isSummer);
      this.standard = known ?? new Period(offset, "", isSummer);
      if (known === undefined) kinds.push(this.standard);
      this.starts.push((0 + facts[at]) as int);
      this.periods.push(this.standard);
    }
    if (rule === facts.length) return;
    const change = (at: int): Change =>
      new Change(facts[at] | 0, facts[at + 1] | 0, facts[at + 2] | 0, facts[at + 3] !== 0, facts[at + 4] | 0);
    this.summer = new Summer(new Period(this.standard.offset + (facts[rule] | 0), "", true), change(rule + 1), change(rule + 6));
  }

  /** Some files have the clocks go back for the winter. */
  private turnWinters(): void {
    const read = this.periods.slice();
    const isWinter = (i: int): boolean =>
      i < read.length ? i > 0 && read[i].isSummer && !read[i - 1].isSummer && read[i].offset < read[i - 1].offset : this.standard.isSummer;
    for (let i = 1; i < read.length; i++) if (isWinter(i) || (isWinter(i - 1) && isWinter(i + 1))) this.periods[i] = read[i].turned();
  }

  private holds(period: Period, from: int, to: int): Period {
    if (isWithThreads()) return period;
    this.from = from;
    this.to = to;
    return (this.known = period);
  }

  private byRule(time: int, since: int): Period {
    const summer = this.summer;
    if (summer === null) return this.holds(this.standard, since, FOREVER);
    const year = new Civil(time + this.standard.offset).year;
    const from = summer.from.in(year) - this.standard.offset;
    const to = summer.to.in(year) - summer.period.offset;
    const inside = from < to ? summer.period : this.standard;
    const outside = from < to ? this.standard : summer.period;
    const newYear = firstDayOf(year, 0) * DAY - this.standard.offset;
    if (time < Math.min(from, to)) return this.holds(outside, Math.max(newYear, since), Math.min(from, to));
    if (time < Math.max(from, to)) return this.holds(inside, Math.max(Math.min(from, to), since), Math.max(from, to));
    return this.holds(outside, Math.max(from, to, since), firstDayOf(year + 1, 0) * DAY - this.standard.offset);
  }

  /** What the rule says for the years that are usually asked about */
  private writeOut(): void {
    let at = this.starts.pop()!;
    this.periods.pop();
    for (let isOver = false; !isOver; at = this.to) {
      isOver = at >= YEAR_2100;
      this.periods.push(this.byRule(at, at));
      this.starts.push(at);
    }
  }

  at(time: int): Period {
    if (time >= this.from && time < this.to) return this.known;
    if (++this.searches === 16 && this.summer !== null && (this.starts.at(-1) ?? -1) > 0 && !isWithThreads()) this.writeOut();
    let low = 0;
    let high = this.starts.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.starts[middle] <= time) low = middle + 1;
      else high = middle;
    }
    if (low === this.starts.length) return this.byRule(time, low === 0 ? -FOREVER : this.starts[low - 1]);
    return this.holds(this.periods[low - 1], this.starts[low - 1], this.starts[low]);
  }

  /** The first time after this one at which the offset is another, or NaN */
  nextChange(time: int): number {
    const offset = this.at(time).offset;
    for (let next = this.to; next < 8.7e15; next = this.to) if (this.at(next).offset !== offset) return next;
    return NaN;
  }

  /** The last before this one */
  previousChange(time: int): number {
    const offset = this.at(time - 1).offset;
    for (let start = this.from; start > -8.7e15; start = this.from) if (this.at(start - 1).offset !== offset) return start;
    return NaN;
  }
}

const DIRECTORY = "/usr/share/zoneinfo/";
const HERE = "/etc/localtime";
const isUTC = (name: string): boolean => name === "UTC" || name === "Etc/UTC" || name === "GMT" || name === "Etc/GMT";

/** What the files of the system say about zones */
export class Atlas {
  private readonly names = new Map<string, string>();

  protected add(name: string, target: string): void {
    this.names.set(asciiLower(name) ?? name, name + " " + (isUTC(target) ? "UTC" : target));
  }

  protected list(): void {
    this.add("UTC", "UTC");
    try {
      for (const line of readFileSync(DIRECTORY + "tzdata.zi", "utf8").split("\n")) {
        const words = line.split(" ");
        if (words[0] === "Z" && words.length > 1 && words[1] !== "Factory") this.add(words[1], words[1]);
        else if (words[0] === "L" && words.length > 2) this.add(words[2], words[1]);
      }
    } catch {}
  }

  /** The name as it is written, a space, and the name of the zone that it stands for */
  find(name: string): string | null {
    if (this.names.size === 0) this.list();
    return this.names.get(asciiLower(name) ?? "") ?? null;
  }

  /** What a process that is given this one says that it has been given */
  canonical(name: string): string | null {
    return this.find(name)?.split(" ")[1] ?? null;
  }

  read(primary: string): Zone {
    return ofSystem(primary);
  }

  /** As it is called nowadays, or "" */
  nameOf(zone: Zone, isSummer: boolean): string {
    return "";
  }

  calledLike(zone: Zone): string {
    return zone.standard.name;
  }
}

/** `Intl` knows better. */
export const atlases = { best: (): Atlas => new Atlas() };
let chosen: Atlas | null = null;
export const atlas = (): Atlas => (chosen ??= atlases.best());

let local: ForAll<Zone | null> = null;
let system: ForAll<Zone | null> = null;
let localName: string | null = null;
export const chosenZone = (): string | null => localName;

export const IN_UTC = 31;
/** How often it has been changed, from 1 on. It ends at 32. */
export let ageOfZone: u8 = 1;

function turnTo(name: string | null): void {
  localName = name;
  local = null;
  ageOfZone = ageOfZone < IN_UTC - 1 ? ageOfZone + 1 : 32;
}

/** An unknown one changes nothing. */
export function setLocalZone(name: string): void {
  if (name === "") turnTo(null);
  else if (localName === null || isUTC(name) || atlas().canonical(name) !== null) turnTo(name);
}

/** Unless a script has been quicker */
export function startInZone(name: string): void {
  if (ageOfZone === 1) setLocalZone(name);
}

let usual: string | null = null;

/** It is the one to go back to. */
export function keepLocalZone(): void {
  usual = localName;
}

export function resetLocalZone(): void {
  if (localName !== usual) turnTo(usual);
}

/** As the C library has it */
function ofSystem(name: string): Zone {
  "use cold";
  const zone = new Zone();
  const path = name.startsWith("/") ? name : DIRECTORY + name;
  zone.id = name;
  try {
    if (existsSync(path)) zone.readFile(readFileSync(path));
    else zone.readRule(name);
  } catch {}
  return zone;
}

const zoneOfSystem = (): Zone => (system ??= ofSystem(getenv("TZ")?.replace(":", "") ?? HERE));

/** `Iceland` and `GMT+11` may be, `CST-7CDT` is a rule. */
function mayBeName(text: string): boolean {
  const isDigit = (at: int): boolean => at < text.length && (text.charCodeAt(at) ^ 48) < 10;
  let end = 0;
  while (end < text.length && !isDigit(end) && text.charAt(end) !== ",") end++;
  if (isDigit(end)) end += isDigit(end + 1) ? 2 : 1;
  return end === text.length || ["PST8PDT", "MST7MDT", "CST6CDT", "EST5EDT"].includes(text);
}

const withoutTree = (name: string): string => (name.startsWith("posix/") || name.startsWith("right/") ? name.slice(6) : name);

function nameInPath(path: string): string | null {
  const at = path.indexOf("/zoneinfo/");
  return at < 0 ? null : path.slice(at + 10);
}

function nameInVariable(value: string): string | null {
  const given = value.startsWith(":") ? value.slice(1) : value, inPath = given.startsWith("/") ? nameInPath(given) : null;
  if (given === HERE || inPath === "localtime" || inPath === "posixrules") return null;
  const name = withoutTree(inPath ?? given);
  return mayBeName(inPath === null ? value : name) ? name : null;
}

function nameOfCopy(bytes: string, directory: string): string | null {
  for (const entry of readdirSync(DIRECTORY + directory, { withFileTypes: true })) {
    const name = directory + entry.name, about = statSync(DIRECTORY + name, { throwIfNoEntry: false });
    if (entry.name === "posixrules" || entry.name === "localtime" || about === undefined) continue;
    const isCopy = about.size === bytes.length && about.isFile() && latin1(readFileSync(DIRECTORY + name)) === bytes;
    const found = isCopy ? name : entry.isDirectory() ? nameOfCopy(bytes, name + "/") : null;
    if (found !== null) return found;
  }
  return null;
}

function nameOfFile(): string | null {
  try {
    const path = realpathSync(HERE), named = nameInPath(path);
    const isNamed = named !== null && named !== "posixrules";
    const name = path === HERE ? nameOfCopy(latin1(readFileSync(HERE)), "") : isNamed ? named : nameInPath(readlinkSync(HERE));
    return name !== null && mayBeName(name) ? withoutTree(name) : null;
  } catch {
    return null;
  }
}

function nameOfHost(): string {
  const variable = getenv("TZ");
  return (variable === undefined ? null : nameInVariable(variable)) ?? nameOfFile() ?? atlas().calledLike(zoneOfSystem());
}

function readZone(): Zone {
  "use cold";
  if (isWithThreads()) return zoneOfSystem();
  const name = (localName === null || isUTC(localName) ? localName : atlas().canonical(localName)) ?? nameOfHost();
  return (local = zoneCalled(isUTC(name) ? "UTC" : (atlas().find(name)?.split(" ")[1] ?? "UTC")));
}

export function periodAt(time: int): Period {
  return (local ?? readZone()).at(time);
}

export function offsetAt(time: int): int {
  return periodAt(time).offset;
}

/** `UTC(t)`: a time that the clocks skip or show twice is taken as it was meant before the change. */
export function toUTC(time: number): number {
  if (!(Math.abs(time) <= 8.64e15 + DAY)) return NaN;
  const t = time as int;
  const before = offsetAt(t - DAY);
  if (offsetAt(t - before) === before) return t - before;
  const after = offsetAt(t + DAY);
  return t - (offsetAt(t - after) === after ? after : before);
}

const others = new Map<string, Zone>();

/** It stands for no other. */
export function zoneCalled(primary: string): Zone {
  const zone = others.get(primary) ?? (primary === "UTC" ? new Zone() : atlas().read(primary));
  others.set(primary, zone);
  return zone;
}

export const zoneHere = (): Zone => local ?? readZone();

/** As it is called nowadays, or else the offset */
export function zoneNameAt(time: int): string | int {
  const zone = local ?? readZone();
  const { isSummer, offset } = zone.at(time);
  return zone.id === "UTC" ? "Coordinated Universal Time" : atlas().nameOf(zone, isSummer) || offset;
}
