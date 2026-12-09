"use dough";
import { stackGuard } from "dough";
import { CharSet, isLead, isOneOf, isTrail, Members, NO_CHARS, Scanner } from "./index.ts";
import type { CodePoint } from "./index.ts";

/** Reads what is in brackets. */
const NO_OPERATION = "invalid operation in class set";

export class ClassParser extends Scanner {
  /** What `atom` has found if it is not a character. */
  private escape: Members | null = null;

  /** -1 for a class. */
  private atom(): i32 {
    if (this.peek() < 0) this.fail("missing terminating ] for character class");
    if (!this.eat(92)) return this.next();
    if (this.eat(98)) return 8;
    if (this.isUnicode && this.eat(45)) return 45;
    this.escape = this.classEscape();
    return this.escape !== null ? -1 : this.characterEscape(true);
  }

  private ranges(): CharSet {
    const listed = new CharSet([]);
    let classes = NO_CHARS;
    const add = (c: i32): void => {
      if (c >= 0) listed.add(c, c);
      else classes = classes.isEmpty() ? this.escape!.chars : classes.union(this.escape!.chars);
    };
    while (!this.eat(93)) {
      const first = this.atom();
      if (this.peek() !== 45 || this.at(this.pos + 1) === 93) {
        add(first);
        continue;
      }
      this.pos++;
      if (first < 0) add(first);
      const last = this.atom();
      if (first >= 0 && last >= 0) {
        if (first > last) this.fail("range out of order in character class");
        listed.add(first, last);
        continue;
      }
      if (this.isUnicode) this.fail("invalid range in character class for Unicode pattern");
      if (first >= 0) add(first);
      add(45);
      add(last);
    }
    if (listed.isEmpty()) return classes;
    return classes.isEmpty() ? this.folded(listed) : this.folded(listed).union(classes);
  }

  private setCharacter(): CodePoint {
    const c = this.peek();
    if (c < 0) this.fail("missing terminating ] for character class");
    if (this.eat(92)) {
      if (this.eat(98)) return 8;
      return isOneOf(this.peek(), "&-!#%,:;<=>@`~") ? this.next() : this.characterEscape(true);
    }
    const isDoubled = c === this.at(this.pos + 1) && isOneOf(c, "&!#$%*+,.:;<=>?@^`~");
    if (isDoubled || this.source.startsWith("--", this.pos)) this.fail(NO_OPERATION);
    if (isOneOf(c, "()[]{}/-|")) this.fail("invalid class set character");
    return this.next();
  }

  /** After `\q{`. */
  private strings(): Members {
    const singles = new CharSet([]);
    const members = new Members(NO_CHARS);
    do {
      let text = "";
      let count = 0;
      let last = 0;
      let canMatch = true;
      for (; this.peek() !== 124 && this.peek() !== 125; count++) {
        const c = this.setCharacter();
        canMatch &&= !isLead(last) || !isTrail(c);
        last = c;
        text += String.fromCodePoint(c);
      }
      if (count === 1) singles.add(last, last);
      else members.mayHaveStrings = true;
      if (count !== 1 && canMatch) members.strings.push(this.foldedText(text));
    } while (this.eat(124));
    this.pos++;
    members.chars = this.folded(singles);
    return members;
  }

  /** Null, and nothing is read, for a character. */
  private nested(): Members | null {
    if (this.eat(91)) return this.characterClass();
    if (this.eatText("\\q{")) return this.strings();
    if (!this.eat(92)) return null;
    const escape = this.classEscape();
    if (escape === null) this.pos--;
    return escape;
  }

  private operand(): Members {
    const nested = this.nested();
    if (nested !== null) return nested;
    const c = this.setCharacter();
    return new Members(this.folded(CharSet.range(c, c)));
  }

  private operations(first: Members, operator: string): Members {
    const keepsCommon = operator === "&&";
    const result = new Members(first.chars);
    result.strings = first.strings.slice();
    result.mayHaveStrings = first.mayHaveStrings;
    while (!this.eat(93)) {
      if (!this.eatText(operator)) this.fail(this.peek() < 0 ? "missing terminating ] for character class" : NO_OPERATION);
      if (keepsCommon && this.peek() === 38) this.fail("invalid class set character");
      const next = this.operand();
      const others = new Set<string>(next.strings);
      result.chars = keepsCommon ? result.chars.intersection(next.chars) : result.chars.without(next.chars);
      result.strings = result.strings.filter(s => others.has(s) === keepsCommon);
      if (keepsCommon) result.mayHaveStrings &&= next.mayHaveStrings;
    }
    return result;
  }

  private setContents(): Members {
    if (this.eat(93)) return new Members(NO_CHARS);
    const start = this.pos;
    const nested = this.nested();
    const first = nested ?? this.operand();
    if (this.source.startsWith("&&", this.pos)) return this.operations(first, "&&");
    if (this.source.startsWith("--", this.pos)) return this.operations(first, "--");
    if (nested === null) this.pos = start;
    return this.union(nested ?? new Members(NO_CHARS));
  }

  private union(all: Members): Members {
    const listed = new CharSet([]);
    while (!this.eat(93)) {
      const nested = this.nested();
      if (nested !== null) {
        all.chars = all.chars.union(nested.chars);
        for (const s of nested.strings) all.strings.push(s);
        all.mayHaveStrings ||= nested.mayHaveStrings;
        continue;
      }
      const first = this.setCharacter();
      const isRange = this.eat(45);
      if (isRange && this.peek() === 45) this.fail(NO_OPERATION);
      if (isRange && this.nested() !== null) this.fail("invalid range in character class for Unicode pattern");
      const last = isRange ? this.setCharacter() : first;
      if (first > last) this.fail("range out of order in character class");
      listed.add(first, last);
    }
    if (!listed.isEmpty()) all.chars = all.chars.union(this.folded(listed));
    return all;
  }

  /** After the bracket. */
  characterClass(): Members {
    stackGuard();
    const isNegated = this.eat(94);
    const members = this.hasSets ? this.setContents() : new Members(this.ranges());
    if (!isNegated) return members;
    if (members.mayHaveStrings) this.fail("negated class set may contain strings");
    return new Members(members.chars.complement());
  }
}
