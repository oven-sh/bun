// Single escape sequences, and the styles that they set. From sliceAnsi.cpp
import { ch, TextBuilder } from "dough";
import { closeCodeOf, ESC } from "./ansi.ts";
import type { Units } from "./units.ts";

const BEL = 0x07;
const CSI = 0x9b;
const ST = 0x9c;
const OSC = 0x9d;
const MOST_PARAMETERS = 32;

export const enum Kind {
  Style,
  OpensLink,
  ClosesLink,
  Control,
}

export class Sequence implements Value {
  constructor(
    readonly kind: Kind,
    readonly start: usize,
    readonly end: usize,
  ) {}
}

const cancels = (c: u16): boolean => c === 0x18 || c === 0x1a;
const isDigit = (c: u16): boolean => c >= ch("0") && c <= ch("9");

function linkAt<A extends Units>(s: A, start: usize): Sequence | null {
  const body = start + (s[start] === ESC ? 2 : 1);
  if (body + 2 > s.length || (s[start] === ESC && s[start + 1] !== ch("]")) || s[body] !== ch("8") || s[body + 1] !== ch(";")) return null;
  const ends = (c: u16): boolean => c === BEL || c === ST || c === ESC || cancels(c);
  let uri = body + 2;
  while (uri < s.length && s[uri] !== ch(";")) if (ends(s[uri++])) return null;
  let i = ++uri;
  while (i < s.length && !ends(s[i])) i++;
  if (i >= s.length || cancels(s[i]) || (s[i] === ESC && (i + 1 === s.length || s[i + 1] !== ch("\\")))) return null;
  return new Sequence(i > uri ? Kind.OpensLink : Kind.ClosesLink, start, s[i] === ESC ? i + 2 : i + 1);
}

/** One that is not ended does not swallow the rest: it is none. */
function controlString<A extends Units>(s: A, start: usize, body: usize, endsWithBell: boolean): Sequence | null {
  for (let i = body; i < s.length; i++) {
    if (s[i] === ESC) return new Sequence(Kind.Control, start, i + 1 < s.length && s[i + 1] === ch("\\") ? i + 2 : i);
    if ((endsWithBell && s[i] === BEL) || cancels(s[i]) || s[i] === ST) return new Sequence(Kind.Control, start, i + 1);
  }
  return null;
}

function controlSequence<A extends Units>(s: A, start: usize, body: usize): Sequence {
  let isPlain = true;
  for (let i = body; i < s.length; i++) {
    const c = s[i];
    if (c >= 0x40 && c <= 0x7e) return new Sequence(c === ch("m") && isPlain ? Kind.Style : Kind.Control, start, i + 1);
    if (cancels(c) || c === ST || c === ESC) return new Sequence(Kind.Control, start, c === ESC ? i : i + 1);
    isPlain &&= isDigit(c) || c === ch(";") || c === ch(":");
  }
  return new Sequence(Kind.Control, start, s.length);
}

/** `start` is at what introduces a sequence, or at ST. */
export function sequenceAt<A extends Units>(s: A, start: usize): Sequence | null {
  const link = s[start] === ESC || s[start] === OSC ? linkAt(s, start) : null;
  if (link !== null) return link;
  const control = (end: usize): Sequence => new Sequence(Kind.Control, start, end);
  let kind: u16 = s[start];
  let body = start + 1;
  if (kind === ESC) {
    if (body === s.length || s[body] === ESC) return control(body);
    const next = s[body++];
    if (next >= 0x20 && next <= 0x2f) return control(body === s.length || s[body] === ESC ? body : body + 1);
    if (next < 0x30 || next > 0x7e) return null;
    kind = next + 0x40;
  }
  if (kind === CSI) return controlSequence(s, start, body);
  const isString = kind === OSC || kind === 0x90 || kind === 0x98 || kind === 0x9e || kind === 0x9f;
  return isString ? controlString(s, start, body, kind === OSC) : control(body);
}

class Parameters implements Value {
  readonly values: Inline<Uint32Array, 32> = new Uint32Array(32);
  count: Int<0, 32> = 0;
  /** There are too many, or they are written like 38:2:R:G:B. */
  isOpaque = false;

  read<A extends Units>(s: A, style: Sequence): void {
    let current: u32 = 0;
    for (let i = style.start + (s[style.start] === CSI ? 1 : 2); i < style.end; i++) {
      if (isDigit(s[i])) {
        if (current < 100000) current = current * 10 + s[i] - ch("0");
        continue;
      }
      const count = this.count;
      this.isOpaque ||= s[i] === ch(":") || count === MOST_PARAMETERS;
      if (count === MOST_PARAMETERS) return;
      this.values[count] = current;
      this.count = count + 1;
      current = 0;
    }
  }

  /** How many of those behind it belong to the one at `i`. */
  followers(i: int): int {
    if (this.values[i] !== 38 && this.values[i] !== 48 && this.values[i] !== 58) return 0;
    return i + 2 < this.count && this.values[i + 1] === 5 ? 2 : i + 4 < this.count && this.values[i + 1] === 2 ? 4 : 0;
  }
}

function isCloseCode(code: u32): boolean {
  if (code < 30) return code >= 22 && code !== 26;
  return code === 39 || code === 49 || code === 54 || code === 55 || code === 59 || code === 75;
}

class Style implements Value {
  /** One replaces another in the same slot. Some codes close several that are independent. */
  readonly slot: u32;
  readonly close: u32;

  constructor(
    code: u32,
    readonly open: string,
  ) {
    this.close = closeCodeOf(code);
    this.slot = this.close === 22 || this.close === 23 || this.close === 24 || this.close === 54 ? code : this.close;
  }
}

export class Styles implements Value {
  constructor(private active: Style[] = []) {}

  copy(): Styles {
    return new Styles(this.active.slice());
  }

  private begin(style: Style): void {
    this.active = this.active.filter(other => other.slot !== style.slot);
    this.active.push(style);
  }

  apply<A extends Units>(text: string, s: A, style: Sequence): void {
    const given = new Parameters();
    given.read(s, style);
    if (given.isOpaque) return this.begin(new Style(given.values[0], text.slice(style.start, style.end)));
    for (let i = 0; i < given.count; i++) {
      const code = given.values[i];
      if (code === 0) this.active.length = 0;
      else if (isCloseCode(code)) this.active = this.active.filter(other => other.close !== code);
      else {
        let open = (s[style.start] === CSI ? "\x9b" : "\x1b[") + code;
        for (let more = given.followers(i); more > 0; more--) open += ";" + given.values[++i];
        this.begin(new Style(code, open + "m"));
      }
    }
  }

  /** It closes something and opens nothing. */
  areOnlyClosedBy<A extends Units>(s: A, style: Sequence): boolean {
    const given = new Parameters();
    given.read(s, style);
    let closes = false;
    for (let i = 0; i < given.count; i++) {
      const code = given.values[i];
      if (code !== 0 && !isCloseCode(code)) return false;
      closes ||= this.active.some(other => code === 0 || other.close === code);
    }
    return closes && !given.isOpaque;
  }

  openIn(out: TextBuilder): void {
    for (const style of this.active) out.add(style.open);
  }

  closeIn(out: TextBuilder): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const close = this.active[i].close;
      if (!this.active.some((other, at) => at > i && other.close === close)) out.add("\x1b[" + close + "m");
    }
  }
}
