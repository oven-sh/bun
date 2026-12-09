"use dough";
// Finds where the pieces of HTML end, in input that comes in parts
import { small } from "./tags.ts";

export const enum Piece {
  /** It takes more to tell. */
  Unknown,
  Text,
  StartTag,
  EndTag,
  Comment,
  Doctype,
  /** What nobody gets to see */
  Noise,
  End,
}

export const enum State {
  Data,
  Raw,
  Script,
  Escaped,
  Twice,
  Plain,
  CData,
  EscapedDashes,
  TwiceDashes,
  EndName,
  TagName,
  BeforeName,
  Name,
  AfterName,
  BeforeValue,
  Value,
  Quoted,
  Comment,
  UpToClose,
}

const enum Match {
  No,
  Yes,
  Perhaps,
}

function isSpace(c: u8): boolean {
  return c === 32 || (c >= 9 && c <= 13 && c !== 11);
}

/** 1 for what ends any name, 2 for what ends that of an attribute */
const ENDS = new Uint8Array(256);
for (const c of [9, 10, 12, 13, 32, 47, 62]) ENDS[c] = 3;
ENDS[61] = 2;

function endsName(c: u8): boolean {
  return (ENDS[c] & 1) !== 0;
}

function isLetter(c: u8): boolean {
  return (c | 32) >= 97 && (c | 32) <= 122;
}

function find(s: Uint8Array, c: u8, from: usize): usize {
  const at = s.indexOf(c, from);
  return at < 0 ? s.length : at;
}

/** Places are counted from the beginning of the piece. */
export class Lexer {
  isLast = false;
  allowsCData = false;
  state: State = State.Data;
  /** What ends the text, in lower case */
  closer = "";
  /** Of the piece */
  length: usize = 0;
  /** The name of a tag, or the text of a comment */
  from: usize = 0;
  to: usize = 0;
  isSelfClosing = false;
  /** The tag has ended behind an equals sign. */
  lacksValue = false;
  /** For each attribute: where its name begins and ends, where its value does, and where it ends */
  readonly attributes: usize[] = [];
  private scanned: usize = 0;
  private origin: State = State.Data;
  private piece: Piece = Piece.Unknown;
  private quote: u8 = 0;

  private matches(s: Uint8Array, at: usize, wanted: string, ignoresCase: boolean = false): Match {
    for (let i = 0; i < wanted.length; i++) {
      if (at + i >= s.length) return this.isLast ? Match.No : Match.Perhaps;
      if ((ignoresCase ? small(s[at + i]) : s[at + i]) !== wanted.charCodeAt(i)) return Match.No;
    }
    return Match.Yes;
  }

  private found(piece: Piece, length: usize, then: State): Piece {
    this.length = length;
    this.scanned = 0;
    this.state = then;
    return piece;
  }

  private goOn(state: State, at: usize): Piece | null {
    this.state = state;
    this.scanned = at;
    return null;
  }

  private wait(at: usize): Piece {
    this.scanned = at;
    return Piece.Unknown;
  }

  /** There is no more for now, in the middle of something. */
  private runOut(s: Uint8Array, at: usize, piece: Piece): Piece {
    return this.isLast ? this.found(piece, s.length, State.Data) : this.wait(at);
  }

  private beginTag(s: Uint8Array, piece: Piece, from: usize, at: usize): Piece {
    this.piece = piece;
    this.from = from;
    this.isSelfClosing = false;
    this.attributes.length = 0;
    this.goOn(State.TagName, at);
    return this.tag(s);
  }

  private beginBogus(piece: Piece, from: usize): Piece | null {
    this.piece = piece;
    this.from = from;
    return this.goOn(State.UpToClose, from);
  }

  private declaration(s: Uint8Array): Piece | null {
    const comment = this.matches(s, 2, "--"), doctype = this.matches(s, 2, "doctype", true), data = this.matches(s, 2, "[CDATA[");
    if (comment === Match.Yes) return this.goOn(State.Comment, 2);
    if (doctype === Match.Yes) return this.beginBogus(Piece.Doctype, 9);
    if (data === Match.Yes && this.allowsCData) return this.found(Piece.Noise, 9, State.CData);
    return comment === Match.Perhaps || doctype === Match.Perhaps || data === Match.Perhaps ? Piece.Unknown : this.beginBogus(Piece.Comment, 2);
  }

  private markup(s: Uint8Array): Piece | null {
    if (s.length < 2) return this.runOut(s, 0, Piece.Text);
    const c = s[1];
    if (isLetter(c)) return this.beginTag(s, Piece.StartTag, 1, 2);
    if (c === 33) return this.declaration(s);
    if (c === 63) return this.beginBogus(Piece.Comment, 1);
    if (c !== 47) return this.found(Piece.Text, 1, State.Data);
    if (s.length < 3) return this.runOut(s, 0, Piece.Text);
    if (isLetter(s[2])) return this.beginTag(s, Piece.EndTag, 2, 3);
    return s[2] === 62 ? this.found(Piece.Noise, 3, State.Data) : this.beginBogus(Piece.Comment, 2);
  }

  /** After `<script` or `</script` */
  private afterScript(s: Uint8Array, start: usize, at: usize, ifEnded: State, otherwise: State): Piece | null {
    if (at >= s.length) return this.runOut(s, start, Piece.Text);
    return endsName(s[at]) ? this.goOn(ifEnded, at + 1) : this.goOn(otherwise, at);
  }

  private lessThanTwice(s: Uint8Array, at: usize): Piece | null {
    const match = this.matches(s, at + 1, "/script", true);
    if (match === Match.Yes) return this.afterScript(s, at, at + 8, State.Escaped, State.Twice);
    if (match === Match.Perhaps) return this.wait(at);
    const next = at + (this.matches(s, at + 1, "/") === Match.Yes ? 2 : 1);
    return this.goOn(State.Twice, next);
  }

  /** At the beginning of the piece, in text that has an end tag */
  private lessThan(s: Uint8Array, state: State): Piece | null {
    if (s.length < 2) return this.runOut(s, 0, Piece.Text);
    if (s[1] === 47) {
      if (s.length < 3) return this.runOut(s, 0, Piece.Text);
      this.origin = state;
      return isLetter(s[2]) ? this.goOn(State.EndName, 3) : this.found(Piece.Text, 2, state);
    }
    if (state === State.Script && s[1] === 33) {
      const match = this.matches(s, 2, "--");
      return match === Match.Yes ? this.goOn(State.EscapedDashes, 4) : match === Match.No ? this.found(Piece.Text, 2, state) : Piece.Unknown;
    }
    const match = state === State.Escaped ? this.matches(s, 1, "script", true) : Match.No;
    if (match === Match.Yes) return this.afterScript(s, 0, 7, State.Twice, State.Escaped);
    return match === Match.No ? this.found(Piece.Text, 1, state) : Piece.Unknown;
  }

  private endName(s: Uint8Array): Piece | null {
    let at = this.scanned;
    while (at < s.length && isLetter(s[at])) at++;
    if (at >= s.length) return this.runOut(s, at, Piece.Text);
    const closes = endsName(s[at]) && at - 2 === this.closer.length && this.matches(s, 2, this.closer, true) === Match.Yes;
    return closes ? this.beginTag(s, Piece.EndTag, 2, at) : this.found(Piece.Text, at, this.origin);
  }

  private escaped(s: Uint8Array, state: State): Piece | null {
    for (let at = this.scanned; at < s.length; at++) {
      if (s[at] === 60) return at > 0 ? this.found(Piece.Text, at, state) : state === State.Twice ? this.lessThanTwice(s, 0) : this.lessThan(s, state);
      const match = s[at] === 45 ? this.matches(s, at + 1, "-") : Match.No;
      if (match === Match.Perhaps) return this.runOut(s, at, Piece.Text);
      if (match === Match.Yes) return this.goOn(state === State.Twice ? State.TwiceDashes : State.EscapedDashes, at + 2);
    }
    return this.runOut(s, s.length, Piece.Text);
  }

  private dashes(s: Uint8Array, state: State): Piece | null {
    let at = this.scanned;
    while (at < s.length && s[at] === 45) at++;
    if (at >= s.length) return this.runOut(s, at, Piece.Text);
    if (s[at] === 62) return this.found(Piece.Text, at, State.Script);
    if (s[at] !== 60) return this.goOn(state, at + 1);
    return state === State.Twice ? this.lessThanTwice(s, at) : this.found(Piece.Text, at, state);
  }

  private data(s: Uint8Array): Piece {
    if (s.length === 0 || s[0] !== 93) return this.found(Piece.Text, find(s, 93, 0), State.CData);
    const match = this.matches(s, 1, "]>");
    return match === Match.Yes ? this.found(Piece.Noise, 3, State.Data) : match === Match.No ? this.found(Piece.Text, 1, State.CData) : Piece.Unknown;
  }

  private comment(s: Uint8Array): Piece {
    this.from = 4;
    for (let at = find(s, 62, Math.max(this.scanned, 4)); at < s.length; at = find(s, 62, at + 1)) {
      const isLoud = at >= 7 && s[at - 1] === 33, end = at - (isLoud ? 3 : 2);
      if (s[end] !== 45 || s[end + 1] !== 45) continue;
      this.to = Math.max(end, 4);
      return this.found(Piece.Comment, at + 1, State.Data);
    }
    const endsWith = (tail: string): boolean => s.length - tail.length >= 4 && this.matches(s, s.length - tail.length, tail) === Match.Yes;
    this.to = s.length - (endsWith("--!") ? 3 : endsWith("--") ? 2 : endsWith("-") ? 1 : 0);
    return this.runOut(s, s.length, Piece.Comment);
  }

  private upToClose(s: Uint8Array): Piece {
    const at = (this.to = find(s, 62, this.scanned));
    return at < s.length ? this.found(this.piece, at + 1, State.Data) : this.runOut(s, at, this.piece);
  }

  /** `back`: how many places from the end of the list */
  private mark(back: int, at: usize): void {
    for (let i = this.attributes.length - back; i < this.attributes.length; i++) this.attributes[i] = at;
  }

  private tag(s: Uint8Array): Piece {
    let at = this.scanned, state = this.state;
    while (at < s.length) {
      const c = s[at];
      if (state === State.TagName) {
        while (at < s.length && !endsName(s[at])) at++;
        this.to = at;
        if (at < s.length) state = State.BeforeName;
      } else if (state === State.Name) {
        while (at < s.length && ENDS[s[at]] === 0) at++;
        this.mark(4, at);
        if (at < s.length) state = State.AfterName;
      } else if (state === State.Quoted) {
        at = find(s, this.quote, at);
        if (at >= s.length) break;
        this.mark(2, at);
        this.mark(1, ++at);
        state = State.BeforeName;
      } else if (state === State.Value) {
        while (at < s.length && !isSpace(s[at]) && s[at] !== 62) at++;
        this.mark(2, at);
        if (at < s.length) state = State.BeforeName;
      } else if (c === 62) {
        this.lacksValue = state === State.BeforeValue;
        return this.found(this.piece, at + 1, State.Data);
      } else if (isSpace(c)) {
        this.isSelfClosing = false;
        at++;
      } else if (state === State.BeforeValue) {
        const isQuoted = c === 34 || c === 39;
        if (isQuoted) at++;
        this.quote = c;
        this.mark(3, at);
        state = isQuoted ? State.Quoted : State.Value;
      } else if (c === 47) {
        this.isSelfClosing = true;
        state = State.BeforeName;
        at++;
      } else if (c === 61 && state === State.AfterName) {
        state = State.BeforeValue;
        at++;
      } else {
        this.isSelfClosing = false;
        this.attributes.push(at++);
        for (let i = 0; i < 4; i++) this.attributes.push(at);
        state = State.Name;
      }
    }
    this.state = state;
    return this.runOut(s, at, Piece.Noise);
  }

  /** Null: it has to be asked again. */
  private step(s: Uint8Array): Piece | null {
    const { state } = this;
    if (state >= State.TagName) return state === State.Comment ? this.comment(s) : state === State.UpToClose ? this.upToClose(s) : this.tag(s);
    if (state <= State.Script) {
      if (s.length === 0 || s[0] !== 60) return this.found(Piece.Text, find(s, 60, 0), state);
      return state === State.Data ? this.markup(s) : this.lessThan(s, state);
    }
    if (state <= State.Twice) return this.escaped(s, state);
    if (state === State.Plain) return this.found(Piece.Text, s.length, state);
    if (state === State.CData) return this.data(s);
    return state === State.EndName ? this.endName(s) : this.dashes(s, state === State.TwiceDashes ? State.Twice : State.Escaped);
  }

  /** `s` begins with the piece. */
  next(s: Uint8Array): Piece {
    if (s.length === 0) return this.isLast ? Piece.End : Piece.Unknown;
    for (;;) {
      const piece = this.step(s);
      if (piece !== null) return piece;
    }
  }
}
