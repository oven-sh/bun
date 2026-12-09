"use dough";
import { throwRange } from "../../index.ts";
import { atlas, Zone, zoneCalled, zoneHere } from "../date-zone.ts";
import { checkDays, IsoDate, offsetText } from "./iso.ts";
import { Offset, Pick } from "./options.ts";
import { Form, isZoneId, offsetIn, parse } from "./parse.ts";
import { DAY, Mode, roundNumber, Span, Unit } from "./span.ts";

const FAR = 8.64e15 + 3 * 86400000;

export class TimeZone {
  constructor(
    readonly id: string,
    /** Zones that have the same are equal. */
    readonly primary: string,
    private readonly fixed: number,
    private readonly rules: Zone | null,
  ) {}

  get isOffset(): boolean {
    return this.id.startsWith("+") || this.id.startsWith("-");
  }

  /** In nanoseconds */
  offsetAt(at: Span): number {
    return this.rules === null ? this.fixed : this.rules.at(Math.min(Math.max(at.milliseconds, -FAR), FAR) as int).offset * 1e6;
  }

  clockAt(at: Span): Span {
    return at.plusNs(this.offsetAt(at));
  }

  /** When the clocks show this, as the offsets that they have then. The earlier comes first. */
  private offsetsFor(clock: Span): number[] {
    if (this.isOffset) checkDays(clock.plusNs(0 - this.fixed).days);
    const before = this.offsetAt(clock.plusNs(0 - DAY));
    const after = this.offsetAt(clock.plusNs(DAY));
    const candidates = before === after ? [before] : [Math.max(before, after), Math.min(before, after)];
    const found = candidates.filter(offset => this.offsetAt(clock.plusNs(0 - offset)) === offset);
    for (const offset of found) clock.plusNs(0 - offset).asInstant();
    return found;
  }

  instantFor(clock: Span, pick: Pick): Span {
    const found = this.offsetsFor(clock);
    if (found.length === 1) return clock.plusNs(0 - found[0]);
    if (pick === Pick.Reject) throwRange("Temporal: the local time is skipped or repeated in this time zone");
    if (found.length > 1) return clock.plusNs(0 - found[pick === Pick.Later ? 1 : 0]);
    const before = this.offsetAt(clock.plusNs(0 - DAY).asInstant());
    const after = this.offsetAt(clock.plusNs(DAY).asInstant());
    return clock.plusNs(0 - (pick === Pick.Earlier ? after : before)).asInstant();
  }

  startOfDay(date: IsoDate): Span {
    const midnight = new Span(date.days, 0);
    const found = this.offsetsFor(midnight);
    if (found.length > 0) return midnight.plusNs(0 - found[0]);
    return Span.ofUnits(this.rules!.nextChange(midnight.plusNs(0 - DAY).milliseconds as int), Unit.Millisecond);
  }

  /** In milliseconds, or NaN */
  change(from: Span, looksAhead: boolean): number {
    const rules = this.rules;
    if (rules === null) return NaN;
    const ms = from.milliseconds as int;
    const found = looksAhead ? rules.nextChange(ms) : rules.previousChange(from.ns % 1e6 === 0 ? ms : ms + 1);
    return Math.abs(found) <= 8.64e15 ? found : NaN;
  }

  /** `InterpretISODateTimeOffset`. The offset is NaN if there is none, and `how` is `Use` if it is `Z`. */
  interpret(clock: Span, offset: number, pick: Pick, how: Offset, matchesMinutes: boolean): Span {
    if (isNaN(offset) || how === Offset.Ignore) return this.instantFor(clock, pick);
    if (how === Offset.Use) {
      checkDays(clock.plusNs(0 - offset).days);
      return clock.plusNs(0 - offset).asInstant();
    }
    checkDays(clock.days);
    for (const candidate of this.offsetsFor(clock)) {
      if (candidate === offset || (matchesMinutes && roundNumber(candidate, 6e10, Mode.HalfExpand) === offset)) return clock.plusNs(0 - candidate);
    }
    return how === Offset.Reject ? throwRange("Temporal: the offset is invalid for this time zone") : this.instantFor(clock, pick);
  }
}

export const UTC = new TimeZone("UTC", "UTC", 0, null);
const known = new Map<string, TimeZone>();

function named(name: string): TimeZone {
  const both = atlas().find(name) ?? throwRange("'" + name.slice(0, 100) + "' is not a valid time zone identifier");
  const id = both.slice(0, both.indexOf(" "));
  const primary = both.slice(id.length + 1);
  return new TimeZone(id, primary, 0, primary === "UTC" ? null : zoneCalled(primary));
}

export function zoneWithId(id: string): TimeZone {
  const found = id === "UTC" ? UTC : known.get(id);
  if (found !== undefined) return found;
  if (!isZoneId(id)) throwRange("'" + id.slice(0, 100) + "' is not a valid time zone identifier");
  const offset = offsetIn(id, false);
  const made = isNaN(offset) ? named(id) : new TimeZone(offsetText(offset), offsetText(offset), offset, null);
  if (made.id === id) known.set(id, made);
  return made;
}

export function zoneIn(text: string): TimeZone {
  if (isZoneId(text)) return zoneWithId(text);
  const { zone, isUTC, offset, offsetHasSeconds } = parse(text, Form.Any);
  if (zone !== null) return zoneWithId(zone);
  if (isUTC) return UTC;
  return isNaN(offset) || offsetHasSeconds ? throwRange("'" + text.slice(0, 100) + "' has no time zone") : zoneWithId(offsetText(offset));
}

export const localZone = (): TimeZone => zoneWithId(zoneHere().id);
