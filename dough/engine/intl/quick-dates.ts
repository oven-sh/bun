"use dough";
"use on demand";
// Dates of the Gregorian calendar without ICU, once it has shown the words
import { TextBuilder } from "dough";
import { Civil, DAY, HOUR, MINUTE, modulo, SECOND, weekDay } from "../builtins/date-math.ts";
import { fieldsOfPattern, HOURS } from "./patterns.ts";

const enum Shows {
  Year,
  Month,
  Day,
  Hour,
  Minute,
  Second,
  Fraction,
  Weekday,
  Era,
  MonthName,
  Half,
  PartOfDay,
  Zone,
}

/** How many words there are for those from `Weekday` on */
const WORDS = [7, 2, 12, 2, 48, 1];
const LETTERS = ["y", "ML", "d", "KhHk", "m", "s", "S", "Ece", "G", "", "a", "bB", "zO"];

/** -1 for what is left to ICU */
function shownBy(letter: string, count: int): int {
  const found = LETTERS.findIndex(letters => letters.includes(letter));
  if (found === Shows.Month && count > 2) return Shows.MonthName;
  return (found === Shows.Weekday && letter !== "E" && count < 3) || (found === Shows.Fraction && count > 3) ? -1 : found;
}

class Step {
  /** What stands in front of it */
  before = "";

  constructor(
    readonly shows: int,
    readonly count: int,
    /** For hours: how many there are, and what stands for none. For words: where they begin. */
    readonly first: int,
    readonly second: int,
  ) {}
}

export class QuickDates {
  private readonly words: (string | null)[] = [];
  private readonly steps: Step[] = [];
  private after: string | null = null;
  private hasMinutes = false;
  private hasSeconds = false;
  private zoneAt = -1;

  private constructor(private readonly zero: u16) {}

  static of(pattern: string, zero: u16): QuickDates | null {
    const made = new QuickDates(zero);
    for (const { letter, count } of fieldsOfPattern(pattern)) {
      const shows = shownBy(letter, count), hours = HOURS.indexOf(letter);
      if (shows < 0 || (shows === Shows.Zone && made.zoneAt >= 0)) return null;
      made.hasMinutes ||= shows === Shows.Minute;
      made.hasSeconds ||= shows === Shows.Second;
      if (shows === Shows.Zone) made.zoneAt = made.words.length;
      if (hours >= 0) made.steps.push(new Step(shows, count, hours < 2 ? 12 : 24, [0, 12, 0, 24][hours]));
      else made.steps.push(new Step(shows, count, made.words.length, 0));
      if (shows >= Shows.Weekday) for (let i = 0; i < WORDS[shows - Shows.Weekday]; i++) made.words.push(null);
    }
    return made;
  }

  forgetZone(): void {
    if (this.zoneAt >= 0) this.words[this.zoneAt] = null;
  }

  private wordFor(step: Step, c: Civil, local: int): int {
    const since = modulo(local, DAY);
    if (step.shows === Shows.Weekday) return step.first + weekDay(Math.floor(local / DAY));
    if (step.shows === Shows.Era) return step.first + (c.year > 0 ? 1 : 0);
    if (step.shows === Shows.MonthName) return step.first + c.month;
    if (step.shows === Shows.Half) return step.first + (since < 12 * HOUR ? 0 : 1);
    if (step.shows === Shows.Zone) return step.first;
    const isSharp = (!this.hasMinutes || since % HOUR < MINUTE) && (!this.hasSeconds || since % MINUTE < SECOND);
    return step.first + 2 * Math.trunc(since / HOUR) + (isSharp ? 1 : 0);
  }

  /** `spans`: four numbers for each field, which end in the start and the limit */
  learn(local: int, text: string, spans: Lasting<i32[]>): void {
    if (spans.length !== 4 * this.steps.length) return;
    const c = new Civil(local);
    let end = 0;
    for (let i = 0; i < this.steps.length; i++) {
      const step = this.steps[i];
      step.before = text.slice(end, spans[4 * i + 2]);
      end = spans[4 * i + 3];
      if (step.shows >= Shows.Weekday) this.words[this.wordFor(step, c, local)] = text.slice(spans[4 * i + 2], end);
    }
    this.after = text.slice(end);
  }

  private addNumber(out: TextBuilder, n: int, least: int): void {
    if (n < 100 && least < 3) {
      if (n > 9 || least === 2) out.addCode((this.zero + Math.trunc(n / 10)) & 0xffff);
      return out.addCode((this.zero + (n % 10)) & 0xffff);
    }
    let unit = 1;
    for (let digits = 1; digits < least || unit * 10 <= n; digits++) unit *= 10;
    for (; unit > 0; unit = Math.trunc(unit / 10)) out.addCode((this.zero + (Math.trunc(n / unit) % 10)) & 0xffff);
  }

  /** Null if it takes a word that has not been seen */
  write(local: int): string | null {
    if (this.after === null) return null;
    const c = new Civil(local), since = modulo(local, DAY), out = new TextBuilder();
    for (const step of this.steps) {
      const { shows, count } = step;
      out.add(step.before);
      if (shows >= Shows.Weekday) {
        const word = this.words[this.wordFor(step, c, local)];
        if (word === null) return null;
        out.add(word);
      } else if (shows === Shows.Year) this.addNumber(out, (c.year > 0 ? c.year : 1 - c.year) % (count === 2 ? 100 : 1000000), Math.min(count, 9));
      else if (shows === Shows.Month) this.addNumber(out, c.month + 1, count);
      else if (shows === Shows.Day) this.addNumber(out, c.date, count);
      else if (shows === Shows.Hour) this.addNumber(out, Math.trunc(since / HOUR) % step.first || step.second, count);
      else if (shows === Shows.Minute) this.addNumber(out, Math.trunc(since / MINUTE) % 60, count);
      else if (shows === Shows.Second) this.addNumber(out, Math.trunc(since / SECOND) % 60, count);
      else this.addNumber(out, Math.trunc((since % SECOND) / (count === 1 ? 100 : count === 2 ? 10 : 1)), count);
    }
    out.add(this.after);
    return out.finish();
  }
}
