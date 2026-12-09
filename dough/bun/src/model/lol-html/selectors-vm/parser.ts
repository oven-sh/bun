"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import {
  type Bytes,
  bytesOf,
  endsWith,
  isAsciiAlphanumeric,
  isAsciiBlank,
  isSame,
  isText,
  lower,
  startsWith,
} from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { mappedBytes, parseI32 } from "../../../../rust/rare.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { bitOf, ch, i64, latin1, subarray } from "dough";
import { indexOf } from "../../../bun-core/string/immutable.ts";
import { Split } from "../../core/slice/iter.ts";
import type { Open } from "../rewriter.ts";
import { type SelectorError, SelectorErrorKind, ThrownSelectorError } from "./error.ts";

const enum TestTag {
  Name,
  /** `how` is what comes before the `=`, or 0 if there is no value. */
  Attribute,
  Nth,
  Not,
}
type Test =
  | { readonly kind: TestTag.Name; readonly value: Pinned<Buf> }
  | {
      readonly kind: TestTag.Attribute;
      readonly name: Pinned<Buf>;
      readonly how: u8;
      readonly value: Pinned<Buf>;
      readonly ignoresCase: boolean;
    }
  | { readonly kind: TestTag.Nth; readonly isOfType: boolean; readonly step: i32; readonly offset: i32 }
  | { readonly kind: TestTag.Not; readonly value: Pinned<Vec<Pinned<Vec<Test>>>> };

/** `isChild` says how it stands to the one before. */
export class Compound implements Value {
  constructor(
    readonly tests: Pinned<Vec<Test>>,
    readonly isChild: boolean,
  ) {}
}

class Reader implements Value {
  constructor(
    public text: Bytes,
    public at: usize,
  ) {}

  peek(this: Pinned<Reader>): u8 {
    "use inline";
    const at = this.at;
    return at < this.text.length ? this.text[at] : 0;
  }

  eat(this: Pinned<Reader>, c: u8): boolean {
    "use inline";
    const is = this.peek() === c;
    this.at += bitOf(is);
    return is;
  }

  expect(this: Pinned<Reader>, c: u8): void {
    if (this.eat(c)) return;
    throw new ThrownSelectorError(this.unexpected());
  }

  unexpected(this: Pinned<Reader>): SelectorError {
    "use inline";
    if (this.at < this.text.length) return { kind: SelectorErrorKind.UnexpectedToken };
    return { kind: SelectorErrorKind.UnexpectedEnd };
  }

  blanks(this: Pinned<Reader>): void {
    "use inline";
    while (isAsciiBlank(this.peek())) this.at++;
  }

  until(this: Pinned<Reader>, ends: (a: u8) => boolean): Buf {
    const out = pinned(new Buf());
    while (this.at < this.text.length && !ends(this.peek())) {
      this.eat(ch("\\"));
      out.push(this.peek());
      this.at++;
    }
    return out.moved();
  }

  getName(this: Pinned<Reader>): Buf {
    const name = pinned(this.until(c => !(isAsciiAlphanumeric(c) || c === 45 || c === 95 || c === 92 || c >= 128)));
    if (name.length === 0) throw new ThrownSelectorError(this.unexpected());
    return name.moved();
  }

  attribute(this: Pinned<Reader>): Test {
    this.blanks();
    const name = pinned(this.getName());
    this.blanks();
    if (this.eat(ch("]"))) return { kind: TestTag.Attribute, name, how: 0, value: new Buf(), ignoresCase: false };
    const how = this.peek();
    let holds: boolean;
    switch (how) {
      case 126:
      case 124:
      case 94:
      case 36:
      case 42:
        holds = true;
        break;
      default:
        holds = false;
    }
    this.at += bitOf(holds);
    this.expect(ch("="));
    this.blanks();
    const quote = this.peek();
    const isQuoted = this.eat(ch('"')) || this.eat(ch("'"));
    const value = isQuoted ? pinned(this.until(c => c === quote)) : pinned(this.getName());
    this.at += bitOf(isQuoted);
    this.blanks();
    const ignoresCase = this.eat(ch("i")) || this.eat(ch("I"));
    ignoresCase || this.eat(ch("s")) || this.eat(ch("S"));
    this.blanks();
    this.expect(ch("]"));
    return { kind: TestTag.Attribute, name, how, value, ignoresCase };
  }

  nth(this: Pinned<Reader>, isOfType: boolean): Test {
    this.expect(ch("("));
    const buffer = pinned(this.until(c => c === ch(")")));
    const text = pinned(mappedBytes(buffer.bytes(), lower));
    this.expect(ch(")"));
    text.retain(c => !isAsciiBlank(c));
    const number = (it: Bytes): i32 => {
      const x = isUtf8(it) ? parseI32(latin1(it), 10) : null;
      if (x === null) throw new ThrownSelectorError({ kind: SelectorErrorKind.UnexpectedToken });
      return x;
    };
    const n = positionFrom(0, text.length, i => text.room[i] === ch("n"));
    let step: i32;
    let offset: i32;
    if (isText(text.bytes(), "odd")) {
      step = 2;
      offset = 1;
    } else if (isText(text.bytes(), "even")) {
      step = 2;
      offset = 0;
    } else if (n === null) {
      step = 0;
      offset = number(text.bytes());
    } else {
      if (n === null) unreachable();
      const x = text.room.subarray(0, n);
      const step2 =
        x.length === 0 || (x.length === 1 && x[0] === ch("+"))
          ? 1
          : isText(text.room.subarray(0, n), "-")
            ? -1
            : number(text.room.subarray(0, n));
      step = step2;
      offset = n + 1 === text.length ? 0 : number(text.room.subarray(n + 1, text.length));
    }
    return { kind: TestTag.Nth, isOfType, step, offset };
  }

  pseudoClass(this: Pinned<Reader>): Test {
    let result: Pinned<Buf>;
    try {
      result = this.getName();
    } catch (e) {
      if (!(e instanceof ThrownSelectorError)) throw e;
      throw new ThrownSelectorError({ kind: SelectorErrorKind.UnsupportedPseudoClassOrElement });
    }
    const buffer = pinned(mappedBytes(result.bytes(), lower));
    if (isText(buffer.bytes(), "first-child")) return { kind: TestTag.Nth, isOfType: false, step: 0, offset: 1 };
    if (isText(buffer.bytes(), "first-of-type")) return { kind: TestTag.Nth, isOfType: true, step: 0, offset: 1 };
    if (isText(buffer.bytes(), "nth-child")) return this.nth(false);
    if (isText(buffer.bytes(), "nth-of-type")) return this.nth(true);
    if (isText(buffer.bytes(), "not")) {
      this.expect(ch("("));
      const all = pinned(new Vec<Pinned<Vec<Test>>>());
      for (;;) {
        this.blanks();
        all.push(this.compound());
        this.blanks();
        if (!this.eat(ch(","))) {
          this.expect(ch(")"));
          return { kind: TestTag.Not, value: all };
        }
      }
    } else {
      throw new ThrownSelectorError({ kind: SelectorErrorKind.UnsupportedPseudoClassOrElement });
    }
  }

  compound(this: Pinned<Reader>): Vec<Test> {
    const tests = pinned(new Vec<Test>());
    const start = this.at;
    if (!this.eat(ch("*"))) {
      const peek = this.peek();
      if (!(peek === 35 || peek === 46 || peek === 91 || peek === 58)) tests.push({ kind: TestTag.Name, value: this.getName() });
    }
    for (;;) {
      const c = this.peek();
      if (!(c === 35 || c === 46 || c === 91 || c === 58)) {
        if (this.at > start) return tests.moved();
        throw new ThrownSelectorError(this.unexpected());
      }
      this.at++;
      let test: Test;
      switch (c) {
        case ch("#"):
          test = {
            kind: TestTag.Attribute,
            name: Buf.ofText("id"),
            how: ch("="),
            value: this.getName(),
            ignoresCase: false,
          };
          break;
        case ch("."):
          test = {
            kind: TestTag.Attribute,
            name: Buf.ofText("class"),
            how: ch("~"),
            value: this.getName(),
            ignoresCase: false,
          };
          break;
        case ch("["):
          test = this.attribute();
          break;
        default:
          test = this.pseudoClass();
      }
      tests.push(test);
    }
  }

  complex(this: Pinned<Reader>): Vec<Compound> {
    const all = pinned(new Vec<Compound>());
    let isChild: boolean = false;
    for (;;) {
      this.blanks();
      if (this.at === this.text.length || this.peek() === ch(",")) {
        const x = all.length === 0;
        if (isChild) throw new ThrownSelectorError({ kind: SelectorErrorKind.DanglingCombinator });
        if (x) throw new ThrownSelectorError({ kind: SelectorErrorKind.EmptySelector });
        return all.moved();
      }
      const peek = this.peek();
      if (peek === 43 || peek === 126) throw new ThrownSelectorError({ kind: SelectorErrorKind.UnsupportedCombinator });
      all.push(new Compound(this.compound(), isChild));
      this.blanks();
      isChild = this.eat(ch(">"));
    }
  }
}

export function selectorFromStr(text: string): Vec<Pinned<Vec<Compound>>> {
  const reader = pinned(new Reader(bytesOf(text), 0));
  const all = pinned(new Vec<Pinned<Vec<Compound>>>());
  for (;;) {
    all.push(reader.complex());
    if (!reader.eat(ch(","))) return all.moved();
  }
}

function hasValue(actual: Bytes, how: u8, value: Bytes): boolean {
  switch (how) {
    case 0:
      return true;
    case ch("="):
      return isSame(actual, value);
    case ch("|"): {
      if (!startsWith(actual, value)) return false;
      const at = value.length;
      return at >= actual.length || (at < actual.length && actual[at] === 45);
    }
  }
  if (value.length === 0) return false;
  switch (how) {
    case ch("~"): {
      const iterator = pinned(new Split<u8, Bytes>(actual, c => isAsciiBlank(c), false));
      let found: boolean = false;
      for (let next = iterator.next_2(); next !== null; next = iterator.next_2()) {
        if (isSame(next, value)) {
          found = true;
          break;
        }
      }
      return found;
    }
    case ch("^"):
      return startsWith(actual, value);
    case ch("$"):
      return endsWith(actual, value);
  }
  return indexOf(actual, value) !== null;
}

function passes(tests: Lasting<Test[]>, it: Pinned<Open>): boolean {
  let found: boolean = true;
  for (const test of tests) {
    let holds: boolean;
    switch (test.kind) {
      case TestTag.Name: {
        const name = test.value;
        holds = eqIgnoreAsciiCase(it.name, name.bytes());
        break;
      }
      case TestTag.Attribute: {
        const { name, how, value, ignoresCase } = test;
        const result = it.attributes.all().find(item => eqIgnoreAsciiCase(item.name, name.bytes())) ?? null;
        if (result !== null && ignoresCase) {
          holds = hasValue(mappedBytes(result.value, lower).bytes(), how, mappedBytes(value.bytes(), lower).bytes());
        } else if (result !== null) {
          holds = hasValue(result.value, how, value.bytes());
        } else {
          holds = false;
        }
        break;
      }
      case TestTag.Nth: {
        const { isOfType, step, offset } = test;
        const rest: i64 = i64(isOfType ? it.nthOfType : it.nthChild) - i64(offset);
        if (step === 0) holds = rest === 0n;
        else holds = rest % i64(step) === 0n && (rest === 0n || rest < 0n === step < 0);
        break;
      }
      case TestTag.Not:
        holds = !test.value.all().some(x => passes(x.all(), it));
        break;
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}

/** Whether the last of `open` is what `wanted` ends with */
function matches(wanted: Lasting<Compound[]>, open: Lasting<Pinned<Open>[]>): boolean {
  if (!(wanted.length > 0 && open.length > 0)) return false;
  const last = wanted[wanted.length - 1];
  const before = subarray(wanted, 0, wanted.length - 1);
  const it = open[open.length - 1];
  const above = subarray(open, 0, open.length - 1);
  if (!passes(last.tests.all(), it)) return false;
  let holds = before.length === 0;
  if (!holds) {
    if (last.isChild) {
      holds = matches(before, above);
    } else {
      const end = above.length + 1;
      let found: boolean = false;
      for (let item = end - 1; item >= 1; item--) {
        if (matches(before, subarray(above, 0, item))) {
          found = true;
          break;
        }
      }
      holds = found;
    }
  }
  return holds;
}

export function selectorMatches(self: Pinned<Vec<Pinned<Vec<Compound>>>>, open: Lasting<Pinned<Open>[]>): boolean {
  "use inline";
  return self.all().some(x => matches(x.all(), open));
}
