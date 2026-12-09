// What `Intl` says about lists and spans of time in the languages of tools/usual-intl.ts. It traps on all else.
import lists from "./intl-lists.txt" with { type: "text" };
import { $$NumberFormat, $forCategory } from "./intl-numbers.ts";
import type { $FormatPart } from "./intl-numbers.ts";
import { $chosen, $fieldsFor, $inOrder, $localeIn, $option } from "./intl-options.ts";
import relative from "./intl-relative.txt" with { type: "text" };

const WIDTHS = ["long", "short", "narrow"];
const TYPES = ["conjunction", "disjunction", "unit"];

function widthIn(options): int {
  return WIDTHS.indexOf($chosen(options, "style", "long short narrow", "long"));
}

/** In Spanish, a word that joins depends on the sound that follows. */
function beforeWord(joint: string, next: string): string {
  const word = asciiLower(next.slice(0, 3)) ?? "", changes = joint === " y " ? word.startsWith("i") || (word.startsWith("hi") && word !== "hia" && word !== "hie") : word.startsWith("o") || word.startsWith("ho") || word.startsWith("8");
  if (joint !== " y " && joint !== " o ") return joint;
  check(word !== "" || next === "" || next.charCodeAt(0) > 127);
  if (joint === " o " && (next === "11" || next.startsWith("11 "))) return " u ";
  return !changes ? joint : joint === " y " ? " e " : " u ";
}

export class $$ListFormat {
  private readonly joints: string[];
  private readonly isSpanish: boolean;
  private readonly locale: string;
  private readonly at: int;

  constructor(locale?, options?) {
    const name = $localeIn(locale), type = TYPES.indexOf($chosen(options, "type", "conjunction disjunction unit", "conjunction"));
    this.locale = name;
    this.at = type * 3 + widthIn(options);
    this.joints = $fieldsFor(lists, name)[this.at].split(";");
    this.isSpanish = name.startsWith("es");
  }

  private write(items: string[], put: (type: string, value: string) => void): void {
    const { joints } = this, last = items.length - 1, first = last === 1 ? 5 : 0, literal = (text: string): void => (text === "" ? undefined : put("literal", text));
    if (last > 0) literal(joints[first]);
    for (let i = 0; i <= last; i++) {
      put("element", items[i]);
      if (i === last) break;
      const joint = joints[last === 1 ? 6 : i === 0 ? 1 : i + 1 < last ? 2 : 3];
      literal(this.isSpanish ? beforeWord(joint, items[i + 1]) : joint);
    }
    if (last > 0) literal(joints[last === 1 ? 7 : 4]);
  }

  format(items: Each<string>): string {
    const out = new TextBuilder();
    this.write([...items], (type, value) => out.add(value));
    return out.finish();
  }

  formatToParts(items: Each<string>): $FormatPart[] {
    const all: $FormatPart[] = [];
    this.write([...items], (type, value) => void all.push({ type, value: $inTwoBytes(value) }));
    return all;
  }

  resolvedOptions(): $Placed<{ locale: string; type: string; style: string }> {
    return { locale: this.locale, type: TYPES[Math.trunc(this.at / 3)], style: WIDTHS[this.at % 3] };
  }
}

const SPANS = ["year", "quarter", "month", "week", "day", "hour", "minute", "second"];

export class $$RelativeTimeFormat {
  private readonly forms: string[];
  private readonly numbers: $$NumberFormat;
  private readonly hasWords: boolean;
  private readonly locale: string;
  private readonly width: int;

  constructor(locale?, options?) {
    const name = $localeIn(locale), from = widthIn(options) * SPANS.length;
    this.forms = $fieldsFor(relative, name).slice(from, from + SPANS.length);
    this.locale = name;
    this.width = widthIn(options);
    this.numbers = new $$NumberFormat(locale, { numberingSystem: $option(options, "numberingSystem", undefined) });
    this.hasWords = $chosen(options, "numeric", "always auto", "always") === "auto";
  }

  private patternFor(count: number, unit: string): string {
    if (count - count !== 0) throw new RangeError("number argument must be finite");
    const nth = SPANS.indexOf(unit.endsWith("s") ? unit.slice(0, -1) : unit);
    if (nth < 0) throw new RangeError("unit argument is not a recognized unit type");
    const forms = this.forms[nth].split(";"), hundredths = count * 100, near = hundredths < 0 ? Math.trunc(hundredths - 0.5) : Math.trunc(hundredths + 0.5);
    const word = this.hasWords && Math.abs(count) < 2.1 && near % 100 === 0 ? forms[(near / 100 + 4) as int] : "", size = Math.abs(count);
    return word !== "" ? word : $forCategory(forms[count < 0 || Object.is(count, -0) ? 1 : 0], this.numbers.$categoryOf(size));
  }

  format(count: number, unit: string): string {
    return $inTwoBytes(this.patternFor(count, unit).replace("#", this.numbers.$text(Math.abs(count))));
  }

  formatToParts(count: number, unit: string): $Shared<$Record<unknown>>[] {
    const around = this.patternFor(count, unit).split("#"), all = around[0] === "" ? [] : [$inOrder("type", "literal", "value", around[0])];
    if (around.length === 1) return all;
    this.numbers.$write(Math.abs(count), (type, value) => void all.push($inOrder("type", type, "value", value, "unit", unit.endsWith("s") ? unit.slice(0, -1) : unit)));
    if (around[1] !== "") all.push($inOrder("type", "literal", "value", around[1]));
    return all;
  }

  resolvedOptions(): $Placed<{ locale: string; style: string; numeric: string; numberingSystem: string }> {
    return { locale: this.numbers.tag, style: WIDTHS[this.width], numeric: this.hasWords ? "auto" : "always", numberingSystem: this.numbers.digits.split(" ")[0] };
  }
}
