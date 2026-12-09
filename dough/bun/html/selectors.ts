"use dough";
"use on demand";
// The selectors that can be decided at a start tag
import { lowered } from "../net/ascii.ts";
import { bytewise } from "../net/bytewise.ts";
import { isBlank, Kind, Token, tokensOf } from "./css.ts";

const TOKEN = "Unexpected token in selector.";
const END = "Unexpected end of selector.";
const EMPTY = "The selector is empty.";
const IN_ATTRIBUTE = "Unexpected token in the attribute selector.";
const NAMESPACE = "Selectors with explicit namespaces are not supported.";
const PSEUDO = "Unsupported pseudo-class or pseudo-element in selector.";
const NOTHING = new Token(Kind.End);
const CALLED = ["not", "nth-child", "nth-of-type", "nth-last-child", "nth-last-of-type"];
const UNDECIDED = ["root", "empty", "scope", "last-child", "only-child", "last-of-type", "only-of-type"];
const CARELESS = new Set<string>([
  ..."accept accept-charset align alink axis bgcolor charset checked clear codetype color compact declare defer dir direction".split(" "),
  ..."disabled enctype face frame hreflang http-equiv lang language link media method multiple nohref noresize noshade".split(" "),
  ..."nowrap readonly rel rev rules scope scrolling selected shape target text type valign valuetype vlink".split(" "),
]);

/** What is asked about. All text is bytewise. */
export abstract class Subject {
  constructor(
    /** In lower case */
    readonly tag: string,
    readonly isHtml: boolean,
  ) {}

  abstract attribute(name: string): string | null;
  abstract place(isOfType: boolean): int;
}

abstract class Test {
  abstract passes(it: Subject): boolean;
}

class Always extends Test {
  constructor(private readonly result: boolean) {
    super();
  }

  passes(it: Subject): boolean {
    return this.result;
  }
}

class Named extends Test {
  constructor(private readonly name: string) {
    super();
  }

  passes(it: Subject): boolean {
    return it.tag === this.name;
  }
}

class Not extends Test {
  constructor(private readonly all: Test[]) {
    super();
  }

  passes(it: Subject): boolean {
    for (const test of this.all) if (test.passes(it)) return false;
    return true;
  }
}

class Nth extends Test {
  constructor(
    readonly isOfType: boolean,
    private readonly step: number,
    private readonly offset: number,
  ) {
    super();
  }

  passes(it: Subject): boolean {
    const rest = it.place(this.isOfType) - this.offset;
    return this.step === 0 ? rest === 0 : rest % this.step === 0 && rest / this.step >= 0;
  }
}

const enum Case {
  Counts,
  DoesNotCount,
  DoesNotCountInHtml,
}

function hasWord(list: string, word: string): boolean {
  for (let at = list.indexOf(word); at >= 0; at = at < list.length ? list.indexOf(word, at + 1) : -1) {
    const end = at + word.length;
    if ((at === 0 || isBlank(list[at - 1])) && (end === list.length || isBlank(list[end]))) return true;
  }
  return false;
}

function compare(actual: string, how: string, value: string): boolean {
  if (how === "=") return actual === value;
  if (how === "~") return hasWord(actual, value);
  if (how === "|") return actual === value || actual.startsWith(value + "-");
  if (how === "*") return value !== "" && actual.includes(value);
  return actual !== "" && (how === "^" ? actual.startsWith(value) : actual.endsWith(value));
}

class Attribute extends Test {
  private readonly lower: string;

  /** `how` is empty if it only has to be there. */
  constructor(
    private readonly name: string,
    private readonly how: string,
    private readonly value: string = "",
    private readonly letters: Case = Case.Counts,
  ) {
    super();
    this.lower = lowered(value);
  }

  passes(it: Subject): boolean {
    const actual = it.attribute(this.name);
    if (actual === null || this.how === "") return actual !== null;
    const ignoresCase = this.letters === Case.DoesNotCount || (this.letters === Case.DoesNotCountInHtml && it.isHtml);
    return ignoresCase ? compare(lowered(actual), this.how, this.lower) : compare(actual, this.how, this.value);
  }
}

/** What one element has to be like, and what has to be found inside */
export class Step {
  next: Step | null = null;
  /** `next` is about children only. */
  wantsChild = false;

  constructor(readonly tests: Test[]) {}

  fits(it: Subject): boolean {
    for (const test of this.tests) if (!test.passes(it)) return false;
    return true;
  }
}

class Complaint extends Error {}

function complain(message: string): never {
  throw new Complaint(message);
}

function opens(t: Token): string {
  return t.kind === Kind.Call || t.is("(") ? ")" : t.is("[") ? "]" : t.is("{") ? "}" : "";
}

/** With what is found out by the way */
class Notes {
  countsTypes = false;
  /** What is well-formed, but cannot be decided */
  unsupported = "";

  constructor(readonly tokens: Token[]) {}
}

class Reader {
  private at: int;

  constructor(
    from: int,
    private readonly end: int,
    private readonly notes: Notes,
    private readonly isNegated: boolean,
  ) {
    this.at = from;
  }

  private get peeked(): Token {
    return this.at < this.end ? this.notes.tokens[this.at] : NOTHING;
  }

  private take(): Token {
    const t = this.peeked;
    if (t === NOTHING) complain(END);
    this.at++;
    return t;
  }

  private skipBlanks(): boolean {
    const start = this.at;
    while (this.peeked.kind === Kind.Blank) this.at++;
    return this.at > start;
  }

  private takeAfterBlanks(): Token {
    this.skipBlanks();
    return this.take();
  }

  private expectEnd(): void {
    this.skipBlanks();
    if (this.at < this.end) complain(TOKEN);
  }

  /** Where the first of them is that is in no block */
  private find(sign: string): int {
    const closers: string[] = [];
    for (let i = this.at; i < this.end; i++) {
      const t = this.notes.tokens[i];
      if (closers.length === 0 && t.is(sign)) return i;
      if (opens(t) !== "") closers.push(opens(t));
      else if (closers.length > 0 && t.is(closers[closers.length - 1])) closers.pop();
    }
    return this.end;
  }

  private upTo(sign: string, isNegated: boolean): Reader {
    const start = this.at, end = this.find(sign);
    this.at = end + 1;
    return new Reader(start, end, this.notes, isNegated);
  }

  private afterBar(): Test {
    const t = this.peeked;
    if (t === NOTHING) complain(EMPTY);
    this.at++;
    return t.kind === Kind.Name ? new Named(lowered(bytewise(t.text))) : t.is("*") ? new Always(true) : complain(TOKEN);
  }

  private type(): Test[] {
    const t = this.peeked;
    if (t.kind !== Kind.Name && !t.is("*") && !t.is("|")) return [];
    this.at++;
    if (t.is("|")) return [new Always(false), this.afterBar()];
    if (!this.peeked.is("|")) return [t.kind === Kind.Name ? new Named(lowered(bytewise(t.text))) : new Always(true)];
    this.at++;
    return t.kind === Kind.Name ? complain(NAMESPACE) : [this.afterBar()];
  }

  private attributeName(): string {
    const t = this.takeAfterBlanks();
    if (t.kind === Kind.Name) return this.peeked.is("|") ? complain(NAMESPACE) : t.text;
    if (t.is("*") && !this.take().is("|")) complain(TOKEN);
    if (!t.is("*") && !t.is("|")) complain("Missing attribute name in attribute selector.");
    const name = this.take();
    if (name.kind !== Kind.Name) complain(IN_ATTRIBUTE);
    if (t.is("*")) this.notes.unsupported ||= NAMESPACE;
    return name.text;
  }

  private attribute(): Test {
    const name = bytewise(this.attributeName());
    this.skipBlanks();
    if (this.at >= this.end) return name === lowered(name) ? new Attribute(name, "") : new Always(false);
    const how = this.take();
    if (how.kind !== Kind.Match && !how.is("=")) complain(IN_ATTRIBUTE);
    const value = this.takeAfterBlanks();
    if (value.kind !== Kind.Name && value.kind !== Kind.Text) complain(IN_ATTRIBUTE);
    this.skipBlanks();
    const flag = this.at < this.end ? this.take() : NOTHING, letter = flag.kind === Kind.Name ? lowered(flag.text) : "";
    if (flag !== NOTHING && letter !== "i" && letter !== "s") complain(TOKEN);
    this.expectEnd();
    if (name !== lowered(name)) this.notes.unsupported ||= NAMESPACE;
    if (how.text === "~" && [...value.text].some(isBlank)) return new Always(false);
    const letters = letter === "i" ? Case.DoesNotCount : letter === "" && CARELESS.has(name) ? Case.DoesNotCountInHtml : Case.Counts;
    return new Attribute(name, how.text, bytewise(value.text), letters);
  }

  private unsigned(): number {
    const t = this.takeAfterBlanks();
    return t.kind === Kind.Number && t.isWhole && !t.hasSign ? t.value : complain(TOKEN);
  }

  /** `unit`: what begins with the n */
  private offset(unit: string): number {
    if (unit === "n-") return -this.unsigned();
    if (unit !== "n") {
      const digits = unit.slice(2);
      return unit.startsWith("n-") && [...digits].every(c => c >= "0" && c <= "9") ? Math.max(-Number(digits), -2147483648) : complain(TOKEN);
    }
    this.skipBlanks();
    const t = this.peeked;
    if (t.is("+") || t.is("-")) return this.at++, t.is("+") ? this.unsigned() : -this.unsigned();
    return t.kind === Kind.Number && t.isWhole && t.hasSign ? (this.at++, t.value) : 0;
  }

  private formula(isOfType: boolean): Test {
    const t = this.takeAfterBlanks(), name = lowered(t.text);
    if (t.kind === Kind.Number && t.isWhole) return new Nth(isOfType, 0, t.value);
    if (t.kind === Kind.Amount && t.isWhole) return new Nth(isOfType, t.value, this.offset(name));
    if (t.is("+") && this.peeked.kind === Kind.Name) return new Nth(isOfType, 1, this.offset(lowered(this.take().text)));
    if (t.kind !== Kind.Name) complain(TOKEN);
    if (name === "even" || name === "odd") return new Nth(isOfType, 2, name === "odd" ? 1 : 0);
    return name.startsWith("-") ? new Nth(isOfType, -1, this.offset(name.slice(1))) : new Nth(isOfType, 1, this.offset(name));
  }

  /** Each part is denied by itself, of the last element only, and a denial in a denial says nothing. */
  private denial(): Test {
    const denied: Test[] = [];
    for (const first of this.list()) {
      let last = first;
      for (let step: Step | null = first; step !== null; step = step.next) last = step;
      for (const test of last.tests) if (!(test instanceof Not)) denied.push(test);
    }
    return new Not(denied);
  }

  private pseudoClass(): Test {
    const t = this.take(), name = lowered(t.text);
    if (t.is(":")) complain(this.take() !== NOTHING && this.isNegated ? "Unsupported syntax in selector." : PSEUDO);
    const isOfType = name.endsWith("-of-type");
    this.notes.countsTypes ||= isOfType;
    if (t.kind === Kind.Name && (name === "first-child" || name === "first-of-type")) return new Nth(isOfType, 0, 1);
    if (!(t.kind === Kind.Call ? CALLED : t.kind === Kind.Name ? UNDECIDED : []).includes(name)) complain(PSEUDO);
    if (t.kind === Kind.Name || name.startsWith("nth-last-")) this.notes.unsupported ||= PSEUDO;
    if (t.kind === Kind.Name) return new Always(false);
    const inside = this.upTo(")", true);
    if (name === "not") return inside.denial();
    const test = inside.formula(isOfType);
    inside.expectEnd();
    return test;
  }

  private className(): Test {
    const t = this.take();
    return t.kind === Kind.Name ? new Attribute("class", "~", bytewise(t.text)) : complain("Invalid or unescaped class name in selector.");
  }

  private compound(): Test[] {
    this.skipBlanks();
    const tests = this.type();
    for (let t = this.peeked; t.kind === Kind.Id || t.is(".") || t.is("[") || t.is(":"); t = this.peeked) {
      this.at++;
      if (t.kind === Kind.Id) tests.push(new Attribute("id", "=", bytewise(t.text)));
      else tests.push(t.is(".") ? this.className() : t.is(":") ? this.pseudoClass() : this.upTo("]", false).attribute());
    }
    return tests;
  }

  /** Of what is unsupported, the last counts. */
  private complex(): Step {
    const { notes } = this, before = notes.unsupported;
    notes.unsupported = "";
    const first = new Step(this.compound());
    if (first.tests.length === 0) complain(EMPTY);
    for (let last = first; ; ) {
      const isApart = this.skipBlanks(), t = this.peeked, isSibling = t.is("+") || t.is("~");
      if (t === NOTHING) return (notes.unsupported = before || notes.unsupported), first;
      const left = this.isNegated ? "" : isSibling ? "Unsupported combinator `" + t.text + "` in selector." : notes.unsupported;
      notes.unsupported = "";
      if (isSibling || t.is(">")) this.at++;
      else if (!isApart) complain(TOKEN);
      const next = new Step(this.compound());
      notes.unsupported ||= left;
      if (next.tests.length === 0) complain("Dangling combinator in selector.");
      last.wantsChild = t.is(">");
      last = last.next = next;
    }
  }

  list(): Step[] {
    const all: Step[] = [];
    while (this.at <= this.end) all.push(this.upTo(",", this.isNegated).complex());
    return all;
  }
}

export class Selector {
  private constructor(
    /** The first of each alternative */
    readonly steps: Step[],
    readonly countsTypes: boolean,
  ) {}

  /** Or else what is wrong with it */
  static parse(text: string): Selector | string {
    const notes = new Notes(tokensOf(text));
    try {
      const steps = new Reader(0, notes.tokens.length, notes, false).list();
      return notes.unsupported || new Selector(steps, notes.countsTypes);
    } catch (e) {
      if (e instanceof Complaint) return e.message;
      throw e;
    }
  }
}
