"use dough";
"use on demand";
// How many digits there are: ECMA-402, 16.1.2
import { throwRange, throwType } from "../index.ts";
import { Options, within } from "./options.ts";
import type { Record } from "./service.ts";

export const NOTATIONS = ["standard", "scientific", "engineering", "compact"];
export const COMPACT = 3;
const MODES = ["ceil", "floor", "expand", "trunc", "halfCeil", "halfFloor", "halfExpand", "halfTrunc", "halfEven"];
const MODES_OF_ICU = ["ceiling", "floor", "up", "down", "half-ceiling", "half-floor", "half-up", "half-down", "half-even"];
const INCREMENTS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000];
export const TRUNC = 3;

export const enum Prefers {
  Places,
  Figures,
  More,
  Less,
}

export class Digits {
  leastWhole = 1;
  leastPlaces = 0;
  mostPlaces = 3;
  leastFigures = 1;
  mostFigures = 21;
  increment = 1;
  mode = 6;
  prefers = Prefers.Places;
  strips = false;

  static read(options: Options, least: int, usualMost: int, notation: int): Digits {
    const d = new Digits();
    d.leastWhole = options.count("minimumIntegerDigits", 1, 21, 1);
    const [leastPlaces, mostPlaces] = [options.value("minimumFractionDigits"), options.value("maximumFractionDigits")];
    const [leastFigures, mostFigures] = [options.value("minimumSignificantDigits"), options.value("maximumSignificantDigits")];
    d.increment = options.count("roundingIncrement", 1, 5000, 1);
    if (!INCREMENTS.includes(d.increment)) throwRange("roundingIncrement must be one of " + INCREMENTS.join(", "));
    d.mode = options.choice("roundingMode", MODES, 6);
    const priority = options.choice("roundingPriority", ["auto", "morePrecision", "lessPrecision"], 0);
    d.strips = options.choice("trailingZeroDisplay", ["auto", "stripIfInteger"], 0) === 1;
    const most = d.increment === 1 ? usualMost : least;
    const hasFigures = leastFigures !== undefined || mostFigures !== undefined;
    const hasPlaces = leastPlaces !== undefined || mostPlaces !== undefined;
    const needsFigures = priority !== 0 || hasFigures;
    const needsPlaces = priority !== 0 || !(hasFigures || (!hasPlaces && notation === COMPACT));
    if (needsFigures) {
      d.leastFigures = within(leastFigures, "minimumSignificantDigits", 1, 21, 1);
      d.mostFigures = within(mostFigures, "maximumSignificantDigits", d.leastFigures, 21, 21);
    }
    if (needsPlaces) {
      const few = within(leastPlaces, "minimumFractionDigits", 0, 100, -1), many = within(mostPlaces, "maximumFractionDigits", 0, 100, -1);
      if (many >= 0 && few > many) throwRange("Computed minimumFractionDigits is larger than maximumFractionDigits");
      d.leastPlaces = few >= 0 ? few : many >= 0 ? Math.min(least, many) : least;
      d.mostPlaces = many >= 0 ? many : Math.max(most, d.leastPlaces);
    }
    if (!needsFigures && !needsPlaces) [d.mostPlaces, d.mostFigures, d.prefers] = [0, 2, Prefers.More];
    else if (priority !== 0) d.prefers = priority === 1 ? Prefers.More : Prefers.Less;
    else if (hasFigures) d.prefers = Prefers.Figures;
    if (d.increment === 1) return d;
    if (d.prefers !== Prefers.Places) throwType("rounding type is not fraction-digits while roundingIncrement is specified");
    if (d.mostPlaces !== d.leastPlaces) {
      throwRange("maximumFractionDigits and minimumFractionDigits are different while roundingIncrement is specified");
    }
    return d;
  }

  get skeleton(): string {
    const places = "." + "0".repeat(this.leastPlaces) + "#".repeat(this.mostPlaces - this.leastPlaces);
    const figures = "@".repeat(this.leastFigures) + "#".repeat(this.mostFigures - this.leastFigures);
    const step = String(this.increment).padStart(this.mostPlaces + 1, "0"), point = step.length - this.mostPlaces;
    let precision = this.prefers === Prefers.Figures ? figures : places;
    if (this.prefers >= Prefers.More) precision += "/" + figures + (this.prefers === Prefers.More ? "r" : "s");
    if (this.increment !== 1) precision = "precision-increment/" + step.slice(0, point) + "." + step.slice(point);
    const width = " integer-width/*" + "0".repeat(this.leastWhole);
    return " rounding-mode-" + MODES_OF_ICU[this.mode] + width + " " + precision + (this.strips ? "/w" : "");
  }

  tellCounts(into: Record): void {
    into.set("minimumIntegerDigits", this.leastWhole);
    if (this.prefers !== Prefers.Figures) into.set("minimumFractionDigits", this.leastPlaces);
    if (this.prefers !== Prefers.Figures) into.set("maximumFractionDigits", this.mostPlaces);
    if (this.prefers !== Prefers.Places) into.set("minimumSignificantDigits", this.leastFigures);
    if (this.prefers !== Prefers.Places) into.set("maximumSignificantDigits", this.mostFigures);
  }

  tellRounding(into: Record): void {
    into.set("roundingIncrement", this.increment);
    into.set("roundingMode", MODES[this.mode]);
    into.set("roundingPriority", this.prefers === Prefers.More ? "morePrecision" : this.prefers === Prefers.Less ? "lessPrecision" : "auto");
    into.set("trailingZeroDisplay", this.strips ? "stripIfInteger" : "auto");
  }
}

export function skeletonOfNotation(notation: int, isLong: boolean): string {
  return notation === COMPACT ? (isLong ? " compact-long" : " compact-short") : notation === 0 ? "" : " " + NOTATIONS[notation];
}
