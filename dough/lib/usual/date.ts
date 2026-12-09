import { Civil, DAY, DAYS, HOUR, makeDate, makeDay, makeTime, MINUTE, modulo, MONTHS, SECOND, timeClip, weekDay } from "../../engine/builtins/date-math.ts";
import { parseDate } from "../../engine/builtins/date-parse.ts";
import { Atlas, atlases, offsetAt, periodAt, toUTC, Zone, zoneHere } from "../../engine/builtins/date-zone.ts";
import { existsSync } from "../node-fs.ts";
import { $again, $ticks } from "../primitives.ts";
import alike from "./clocks-alike.txt" with { type: "text" };
import clocks from "./clocks.txt" with { type: "text" };

const short = (sum: i32): string => ((sum >>> 0) % 46656).toString(36).padStart(3, "0");

function sumOf(name: string): i32 {
  let sum: i32 = 0;
  for (let i = 0; i < name.length; i++) sum = Math.imul(sum ^ name.charCodeAt(i), 16777619);
  return sum;
}

/** Bun has a zone of that name with these times. */
function isAsInBun(zone: Zone): boolean {
  let plain = sumOf(zone.id), withSummers = plain;
  for (let day = -25567; day < 24800; day += day < 0 ? 30 : 7) {
    const { offset, isSummer } = zone.at(day * DAY);
    plain = Math.imul(plain ^ offset, 16777619);
    withSummers = Math.imul(withSummers ^ (offset + (isSummer ? 1 : 0)), 16777619);
  }
  return [plain, withSummers].some(sum => alike.includes(" " + short(sumOf(zone.id)) + short(sum) + " "));
}

/** Bun brings its own, and guesses what has no name. */
class AtlasOfSystem extends Atlas {
  private readonly tried = new Map<string, string>();

  find(name: string): string | null {
    const found = super.find(name);
    if (found === null) check(existsSync("/usr/share/zoneinfo/tzdata.zi"));
    if (found === null || found.endsWith(" UTC")) return found;
    return this.tried.getOrInsertComputed(found, () => {
      const [asked, other] = found.split(" "), isApart = alike.includes(" " + short(sumOf(asked)));
      check(isAsInBun(this.read(isApart ? asked : other)));
      return isApart ? asked + " " + asked : found;
    });
  }

  /** Some systems know their times before 1970 apart. */
  read(primary: string): Zone {
    const at = alike.indexOf(" " + primary + " "), zone = super.read(at < 0 ? primary : alike.slice(alike.indexOf("|", at) + 1, alike.indexOf("\n", at)));
    zone.id = primary;
    return zone;
  }

  calledLike(zone: Zone): string {
    check(zone.standard.name === "UTC");
    return "UTC";
  }
}

atlases.best = () => new AtlasOfSystem();

/** Year, month, date, hours, minutes, seconds, milliseconds, day of the week */
function partsOf(t: int): number[] {
  const c = new Civil(t), since = modulo(t, DAY);
  return [c.year, c.month, c.date, Math.trunc(since / HOUR), Math.trunc(since / MINUTE) % 60, Math.trunc(since / SECOND) % 60, since % SECOND, weekDay(Math.floor(t / DAY))];
}

function fromParts(p: number[]): number {
  return makeDate(makeDay(p[0], p[1], p[2]), makeTime(p[3], p[4], p[5], p[6]));
}

function fromArguments<A>(args: A): number {
  const parts = [NaN, 0, 1, 0, 0, 0, 0];
  let i = 0;
  for (const a of args) if (i < 7) parts[i++] = +a;
  const year = Math.trunc(parts[0]);
  parts[0] = year >= 0 && year <= 99 ? 1900 + year : year;
  return fromParts(parts);
}

function plainNumber<T>(x: T): number {
  if ($isUntyped()) return $plus(x);
  check($kindOf(x) === $Kind.Primitive && typeof x !== "bigint");
  return $numberOf(x);
}

function fromValue<T>(x: T): number {
  return $asMade(x, (it): number => (it instanceof Date ? it.getTime() : typeof it === "string" ? parseDate(it) : $isUntyped() && $kindOf(it) !== $Kind.Primitive && ($mayBeAnything(it) || $hasMember(it, "$shape")) ? fromValue<unknown>($primitiveOf(it)) : timeClip(plainNumber(it))));
}

const padded = (n: number, length: int = 2): string => $str(n).padStart(length, "0");
const nameIn = (names: string, i: number): string => names.slice((i | 0) * 3, (i | 0) * 3 + 3);
const yearText = (year: number): string => (year < 0 ? "-" : "") + padded(Math.abs(year), 4);
const clockText = (p: number[]): string => padded(p[3]) + ":" + padded(p[4]) + ":" + padded(p[5]);

function zoneText(time: int): string {
  const { offset, isSummer } = periodAt(time), { id } = zoneHere(), minutes = Math.trunc(Math.abs(offset) / MINUTE), at = clocks.indexOf(" " + id + " ");
  const name = id === "UTC" ? "Coordinated Universal Time" : at < 0 ? "" : clocks.slice(at, clocks.indexOf("\n", at)).split("|")[isSummer ? 2 : 1];
  check(name !== "");
  return $inTwoBytes(" GMT" + (offset < 0 ? "-" : "+") + padded(Math.trunc(minutes / 60) % 24) + padded(minutes % 60) + " (" + name + ")");
}

export class Date {
  private time: number;
  private readonly $primitive = true;

  constructor(...args) {
    this.time = args.length === 0 ? Date.now() : args.length === 1 ? fromValue(args[0]) : timeClip(toUTC(fromArguments(args)));
  }

  static now(): int {
    return int($again(2n, $ticks(true)) / 1000000n);
  }

  static $call(): string {
    return new Date().toString();
  }

  static parse(text: string): number {
    return parseDate(text);
  }

  static UTC<A>(...args: A): number {
    return timeClip(fromArguments(args));
  }

  private parts(isLocal: boolean): number[] {
    const t = this.time as int;
    return partsOf(isLocal ? t + offsetAt(t) : t);
  }

  private get(part: int, isLocal: boolean): number {
    return this.time !== this.time ? NaN : this.parts(isLocal)[part];
  }

  private set(first: int, most: int, given: number[], isLocal: boolean): number {
    if (this.time !== this.time && first !== 0) return NaN;
    const parts = this.time !== this.time ? partsOf(0) : this.parts(isLocal);
    parts[first] = NaN;
    for (let i = 0; i < given.length && i < most; i++) parts[first + i] = given[i];
    return (this.time = timeClip(isLocal ? toUTC(fromParts(parts)) : fromParts(parts)));
  }

  private text(make: (p: number[]) => string, isLocal: boolean): string {
    return this.time !== this.time ? "Invalid Date" : make(this.parts(isLocal));
  }

  getTime(): number {
    return this.time;
  }

  valueOf(): number {
    return this.time;
  }

  $number(): number {
    return this.time;
  }

  $cloned(): Date {
    return new Date(this.time);
  }

  $show(p): void {
    const text = this.toJSON();
    p.column += text === null ? 4 : text.length + 2;
    p.tinted("\x1b[0m\x1b[35m", text ?? "Invalid Date");
  }

  setTime(time: number): number {
    return (this.time = timeClip(time));
  }

  getTimezoneOffset(): number {
    return this.time !== this.time ? NaN : 0 - Math.trunc(offsetAt(this.time as int) / MINUTE);
  }

  getFullYear(): number {
    return this.get(0, true);
  }

  setFullYear(...given: number[]): number {
    return this.set(0, 3, given, true);
  }

  getUTCFullYear(): number {
    return this.get(0, false);
  }

  setUTCFullYear(...given: number[]): number {
    return this.set(0, 3, given, false);
  }

  getMonth(): number {
    return this.get(1, true);
  }

  setMonth(...given: number[]): number {
    return this.set(1, 2, given, true);
  }

  getUTCMonth(): number {
    return this.get(1, false);
  }

  setUTCMonth(...given: number[]): number {
    return this.set(1, 2, given, false);
  }

  getDate(): number {
    return this.get(2, true);
  }

  setDate(...given: number[]): number {
    return this.set(2, 1, given, true);
  }

  getUTCDate(): number {
    return this.get(2, false);
  }

  setUTCDate(...given: number[]): number {
    return this.set(2, 1, given, false);
  }

  getHours(): number {
    return this.get(3, true);
  }

  setHours(...given: number[]): number {
    return this.set(3, 4, given, true);
  }

  getUTCHours(): number {
    return this.get(3, false);
  }

  setUTCHours(...given: number[]): number {
    return this.set(3, 4, given, false);
  }

  getMinutes(): number {
    return this.get(4, true);
  }

  setMinutes(...given: number[]): number {
    return this.set(4, 3, given, true);
  }

  getUTCMinutes(): number {
    return this.get(4, false);
  }

  setUTCMinutes(...given: number[]): number {
    return this.set(4, 3, given, false);
  }

  getSeconds(): number {
    return this.get(5, true);
  }

  setSeconds(...given: number[]): number {
    return this.set(5, 2, given, true);
  }

  getUTCSeconds(): number {
    return this.get(5, false);
  }

  setUTCSeconds(...given: number[]): number {
    return this.set(5, 2, given, false);
  }

  getMilliseconds(): number {
    return this.get(6, true);
  }

  setMilliseconds(...given: number[]): number {
    return this.set(6, 1, given, true);
  }

  getUTCMilliseconds(): number {
    return this.get(6, false);
  }

  setUTCMilliseconds(...given: number[]): number {
    return this.set(6, 1, given, false);
  }

  getDay(): number {
    return this.get(7, true);
  }

  getUTCDay(): number {
    return this.get(7, false);
  }

  toISOString(): string {
    if (this.time !== this.time) throw new RangeError("Invalid Date");
    const p = this.parts(false), year = p[0] >= 0 && p[0] <= 9999 ? padded(p[0], 4) : (p[0] < 0 ? "-" : "+") + padded(Math.abs(p[0]), 6);
    return year + "-" + padded(p[1] + 1) + "-" + padded(p[2]) + "T" + clockText(p) + "." + padded(p[6], 3) + "Z";
  }

  toJSON(): string | null {
    return this.time !== this.time ? null : this.toISOString();
  }

  toDateString(): string {
    return this.text(p => nameIn(DAYS, p[7]) + " " + nameIn(MONTHS, p[1]) + " " + padded(p[2]) + " " + yearText(p[0]), true);
  }

  toTimeString(): string {
    return this.text(p => clockText(p) + zoneText(this.time as int), true);
  }

  toString(): string {
    return this.text(() => this.toDateString() + " " + this.toTimeString(), true);
  }

  toGMTString(): string {
    return this.toUTCString();
  }

  getYear(): number {
    return this.getFullYear() - 1900;
  }

  setYear(year: number): number {
    const whole = Math.trunc(year);
    return this.setFullYear(whole >= 0 && whole <= 99 ? whole + 1900 : whole);
  }

  toUTCString(): string {
    return this.text(p => nameIn(DAYS, p[7]) + ", " + padded(p[2]) + " " + nameIn(MONTHS, p[1]) + " " + yearText(p[0]) + " " + clockText(p) + " GMT", false);
  }
}

declare function $mayBeAnything(x): boolean;
