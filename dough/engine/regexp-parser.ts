"use dough";
import { stackGuard } from "dough";
import { isIdContinue, isIdStart } from "../compiler/unicode.ts";
import * as E from "./index.ts";
import { charTerm, ClassParser, Flag, isOneOf, Members, Re, setTerm, Term, termOf, UNLIMITED } from "./index.ts";

const NO_MODIFIER = "invalid regular expression modifier";
const NO_ESCAPE = "invalid escaped character for Unicode pattern";
export const MOST_GROUPS = 32767;
const NOT_LINE_ENDS = E.LINE_ENDS.complement();

/** One of the alternatives of a disjunction. */
class Branch {
  readonly depth: int;
  constructor(
    readonly parent: Branch | null,
    readonly disjunction: Term,
  ) {
    this.depth = parent === null ? 0 : parent.depth + 1;
  }
}

function canBothMatch(first: Branch, second: Branch): boolean {
  let a = first;
  let b = second;
  while (a.depth > b.depth) a = a.parent!;
  while (b.depth > a.depth) b = b.parent!;
  while (a.disjunction !== b.disjunction) {
    a = a.parent!;
    b = b.parent!;
  }
  return a === b;
}

/** No string is as long as the greatest. */
function countOf(digits: string): u32 {
  return 0 + (Math.min(Number(digits), 0x7fffffff) as u32);
}

function codePointCount(s: string): int {
  let count = 0;
  for (let i = 0; i < s.length; i++) if (!E.isTrail(s.charCodeAt(i)) || i === 0 || !E.isLead(s.charCodeAt(i - 1))) count++;
  return count;
}

const LONGEST = 1 << 20;

export class PatternParser extends ClassParser {
  /** With the whole match. */
  groups: u32 = 1;
  /** By number, if there are any. The empty string is for a group without a name. */
  readonly names: string[] = [];
  hasBackrefs = false;
  private totalGroups: int = 1;
  private branch: Branch | null = null;
  private readonly lastOfName = new Map<string, Branch>();
  private readonly references: Term[] = [];
  private readonly referenceNames: string[] = [];

  private countGroups(): void {
    let classes = 0;
    for (let i = 0; i < this.source.length; i++) {
      const c = this.at(i);
      if (c === 92) {
        i++;
      } else if (c === 91) {
        if (classes === 0 || this.hasSets) classes++;
      } else if (c === 93) {
        if (classes > 0) classes--;
      } else if (c === 40 && classes === 0) {
        const isNamed = this.source.startsWith("?<", i + 1) && !isOneOf(this.at(i + 3), "=!");
        if (isNamed || this.at(i + 1) !== 63) this.totalGroups++;
        this.hasNames ||= isNamed;
      }
    }
    if (this.totalGroups > MOST_GROUPS) this.fail("too many captures");
  }

  /** Of the source, but for what is in classes of nothing but characters and ranges */
  private lengthThatCounts(): int {
    let [length, classes, start, isPlain] = [this.source.length, 0, 0, true];
    for (let i = 0; i < this.source.length; i++) {
      const c = this.at(i);
      if (c === 92) {
        isPlain &&= !isOneOf(this.at(++i), this.hasSets ? "dDpPqsSwW" : "dDpPsSwW");
      } else if (c === 91 && (classes === 0 || this.hasSets)) {
        isPlain = classes++ === 0;
        if (isPlain) start = i + 1;
      } else if (c === 93 && classes > 0) {
        if (--classes === 0 && isPlain) length -= i - start;
        isPlain &&= classes === 0;
      } else if (this.hasSets && (c === 45 || c === 38) && this.at(i + 1) === c) {
        isPlain = false;
      }
    }
    return length;
  }

  parse(): Term {
    const length = this.source.length;
    if (length > LONGEST && (length > 4 * LONGEST || this.lengthThatCounts() > LONGEST)) this.fail("regular expression too large");
    this.hasNames = this.isUnicode;
    this.countGroups();
    const all = this.disjunction();
    if (this.pos < this.source.length) this.fail("unmatched parentheses");
    const numbers = new Map<string, u32[]>();
    for (let n = 0; n < this.names.length && this.references.length > 0; n++) {
      if (!numbers.has(this.names[n])) numbers.set(this.names[n], []);
      numbers.get(this.names[n])!.push(n);
    }
    for (let i = 0; i < this.references.length; i++) {
      if (!numbers.has(this.referenceNames[i])) this.fail("invalid \\k<> named backreference");
      for (const n of numbers.get(this.referenceNames[i])!) this.references[i].add(this.backref(n, this.references[i].ignoresCase));
    }
    while (this.names.length > 0 && this.names.length < this.groups) this.names.push("");
    return all;
  }

  private disjunction(): Term {
    stackGuard();
    const outer = this.branch;
    const all = new Term(Re.Alt);
    do {
      if (this.hasNames) this.branch = new Branch(outer, all);
      all.add(this.alternative());
    } while (this.eat(124));
    this.branch = outer;
    return all.kids.length === 1 ? all.kids[0] : all;
  }

  private alternative(): Term {
    const all = new Term(Re.Seq);
    for (let c = this.peek(); c >= 0 && c !== 124 && c !== 41; c = this.peek()) all.add(this.term(c));
    return all.kids.length === 1 ? all.kids[0] : all;
  }

  private assertion(kind: Re, length: int): Term {
    this.pos += length;
    const t = new Term(kind);
    t.ignoresCase = this.isUnicode && this.ignoresCase();
    return t;
  }

  private term(c: i32): Term {
    const isMultiline = (this.flags & Flag.Multiline) !== 0;
    switch (c) {
      case 94:
        return this.assertion(isMultiline ? Re.LineStart : Re.Start, 1);
      case 36:
        return this.assertion(isMultiline ? Re.LineEnd : Re.End, 1);
      case 40: {
        const group = this.group();
        if (group.kind !== Re.Look || !(group.isBehind || this.isUnicode)) return this.quantified(group);
        if (this.quantified(group) !== group) this.fail("invalid quantifier");
        return group;
      }
      case 46:
        this.pos++;
        return this.quantified(setTerm((this.flags & Flag.DotAll) !== 0 ? E.ALL_CHARS : NOT_LINE_ENDS));
      case 91:
        this.pos++;
        return this.quantified(this.classTerm(this.characterClass()));
      case 92:
        if (this.at(this.pos + 1) === 98) return this.assertion(Re.Boundary, 2);
        if (this.at(this.pos + 1) === 66) return this.assertion(Re.NotBoundary, 2);
        this.pos++;
        return this.quantified(this.atomEscape());
      case 42:
      case 43:
      case 63:
        this.fail("nothing to repeat");
      case 123:
        if (this.braces(new Term(Re.Repeat))) this.fail("nothing to repeat");
        break;
      case 93:
      case 125:
        if (this.isUnicode) this.fail("unmatched ] or } bracket for Unicode pattern");
        break;
    }
    return this.quantified(charTerm(this.next(), this.ignoresCase()));
  }

  /** False, and nothing is read, if they do not make a quantifier. */
  private braces(repeat: Term): boolean {
    const start = this.pos++;
    const least = this.digits();
    const most = this.eat(44) ? this.digits() : least;
    if (least === "" || !this.eat(125)) {
      if (this.isUnicode) this.fail("incomplete {} quantifier for Unicode pattern");
      this.pos = start;
      return false;
    }
    const width = Math.max(least.length, most.length);
    if (most !== "" && least.padStart(width, "0") > most.padStart(width, "0")) this.fail("numbers out of order in {} quantifier");
    repeat.min = countOf(least);
    repeat.max = most === "" || countOf(most) === 0x7fffffff ? UNLIMITED : countOf(most);
    return true;
  }

  private quantified(atom: Term): Term {
    const c = this.peek();
    if (c !== 42 && c !== 43 && c !== 63 && c !== 123) return atom;
    const repeat = termOf(Re.Repeat, [atom]);
    if (c !== 123) {
      this.pos++;
      repeat.min = c === 43 ? 1 : 0;
      repeat.max = c === 63 ? 1 : UNLIMITED;
    } else if (!this.braces(repeat)) {
      return atom;
    }
    repeat.isGreedy = !this.eat(63);
    return repeat;
  }

  /** After `<`. */
  private groupName(problem: string): string {
    let name = "";
    while (!this.eat(62)) {
      if (this.peek() < 0) this.fail(problem);
      const at = this.pos + 1;
      const c = this.eatText("\\u") ? this.unicodeEscape(true) : this.nextCodePoint();
      if (c < 0) this.refuseEscape(at);
      if (!(name === "" ? isIdStart(c) : isIdContinue(c))) this.fail(problem);
      name += String.fromCodePoint(c);
    }
    if (name === "") this.fail(problem);
    return name;
  }

  private declare(name: string): void {
    const here = this.branch!;
    const before = this.lastOfName.get(name);
    if (before !== undefined && canBothMatch(before, here)) this.fail("duplicate group specifier name");
    this.lastOfName.set(name, here);
    while (this.names.length < this.groups) this.names.push("");
    this.names.push(name);
  }

  private modifierFlags(): u8 {
    let flags: u8 = 0;
    for (;;) {
      const flag = this.eat(105) ? Flag.IgnoreCase : this.eat(109) ? Flag.Multiline : this.eat(115) ? Flag.DotAll : 0;
      if (flag === 0) return flags;
      if ((flags & flag) !== 0) this.fail(NO_MODIFIER);
      flags |= flag;
    }
  }

  /** After `(?`. */
  private modifiers(): void {
    const added = this.modifierFlags();
    const removes = this.eat(45);
    const removed = removes ? this.modifierFlags() : 0;
    if (this.peek() < 0 && (removes || added !== 0)) this.fail("missing )");
    if (!this.eat(58)) this.fail(removes || added !== 0 ? NO_MODIFIER : "unrecognized character after (?");
    if ((added & removed) !== 0 || (removes && added + removed === 0)) this.fail(NO_MODIFIER);
    this.flags = (this.flags | added) & ~removed & 255;
  }

  private group(): Term {
    this.pos++;
    const flags = this.flags;
    let kind = Re.Group;
    let isBehind = false;
    let isNegative = false;
    if (this.eat(63)) {
      isBehind = this.eat(60);
      isNegative = this.eat(33);
      if (isNegative || this.eat(61)) {
        kind = Re.Look;
      } else if (isBehind) {
        this.declare(this.groupName("invalid group specifier name"));
      } else {
        this.modifiers();
        kind = Re.Seq;
      }
    }
    const group = new Term(kind);
    if (kind === Re.Group) {
      group.n = this.groups++;
      group.firstGroup = group.n;
      group.endGroup = this.groups;
    } else {
      group.isBehind = isBehind;
      group.isNegative = isNegative;
    }
    group.add(this.disjunction());
    if (!this.eat(41)) this.fail("missing )");
    this.flags = flags;
    return group;
  }

  private backref(n: u32, ignoresCase: boolean): Term {
    const t = new Term(Re.Backref);
    t.n = n;
    t.ignoresCase = ignoresCase;
    this.hasBackrefs = true;
    return t;
  }

  private atomEscape(): Term {
    const c = this.peek();
    if (c >= 49 && c <= 57) {
      const start = this.pos;
      const n = countOf(this.digits());
      if (n < this.totalGroups) return this.backref(n, this.ignoresCase());
      if (this.isUnicode) this.fail("invalid backreference for Unicode pattern");
      this.pos = start;
    } else if (c === 107 && this.hasNames) {
      this.pos++;
      const problem = this.isUnicode ? NO_ESCAPE : "invalid \\k<> named backreference";
      if (!this.eat(60)) this.fail(problem);
      const all = new Term(Re.Seq);
      all.ignoresCase = this.ignoresCase();
      this.referenceNames.push(this.groupName(problem));
      this.references.push(all);
      return all;
    }
    const members = this.classEscape();
    return members !== null ? this.classTerm(members) : charTerm(this.characterEscape(false), this.ignoresCase());
  }

  /** The longest strings come first. */
  private classTerm(members: Members): Term {
    if (members.strings.length === 0) return setTerm(members.chars);
    const strings = [...new Set<string>(members.strings)];
    const counts = strings.map(codePointCount);
    const all = new Term(Re.Alt);
    for (const i of counts.map<int>((count, i) => i).sort((a, b) => counts[b] - counts[a])) {
      if (counts[i] === 0) continue;
      const text = new Term(Re.Seq);
      for (const c of strings[i]) text.add(charTerm(c.codePointAt(0)!, this.ignoresCase()));
      all.add(text);
    }
    all.add(setTerm(members.chars));
    if (counts.includes(0)) all.add(new Term(Re.Empty));
    return all;
  }
}
