"use dough";
"use on demand";
// From jsc/bindings/LintTokens.cpp: where the tokens and comments are, and the objects for them. lint/js_plugin/tokens.rs writes the tables.
// Ported from lib/languages/js/source-code/token-store in ESLint, which is under the MIT License. See LICENSE.md of Bun.
import { atom } from "dough";
import * as E from "../../index.ts";
import { Accessor, JSArray, JSObject, JSSymbol, P, realm, Shape } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Ask, at, get, Host, Loc, NO_BYTES, NO_WORDS, protoOfClass, shapeOf, two, wordsIn } from "./host.ts";
import type { Bytes, Words } from "./host.ts";
import { LAZY, Lazy, Pending } from "./lazy.ts";

export const enum Kind {
  JSXText = 3,
  PrivateIdentifier = 7,
  RegularExpression = 9,
  Template = 11,
  Line,
  Block,
  Shebang,
}
const TYPES = "Boolean Identifier JSXIdentifier JSXText Keyword Null Numeric PrivateIdentifier Punctuator RegularExpression String Template Line Block Shebang"
  .split(" ")
  .map(atom);

export function notAnObject(v: JS, what: string): never {
  E.throwType((v === null ? "null" : "undefined") + " is not an object (evaluating '" + what + "')");
}

export function rangeOf(host: Host, target: JS, parameter: string): JS {
  return target == null ? notAnObject(target, parameter + ".range") : get(target, host.range);
}

export function elementOf(range: JS, i: Int<0, 1>, parameter: string): JS {
  return range == null ? notAnObject(range, parameter + ".range[" + i + "]") : at(range, i);
}

export function numberIn(range: JS, i: Int<0, 1>, parameter: string): number {
  return E.toNumber(elementOf(range, i, parameter));
}

function locOf(host: Host, token: JSObject, kind: Loc): JSObject {
  const range = rangeOf(host, token, "token"), start = numberIn(range, 0, "token");
  return host.newLoc(kind, start, numberIn(range, 1, "token"));
}

/** oxlint's getter gives the same object each time. */
function keptLoc(host: Host, token: JS, kept: JSSymbol): JS {
  if (!(token instanceof Lazy) && !E.isOrdinary(token)) E.throwType("Expected a token or a comment");
  const before = token.shape.find(kept);
  if (before >= 0 && token.slot(before) instanceof JSObject) return token.slot(before);
  const loc = locOf(host, token, Loc.Oxlint), slot = token.shape.find(kept);
  if (slot >= 0) token.setSlot(slot, loc);
  else token.append(kept, loc, P.Hidden);
  return loc;
}

/** What the parser of the real tool makes of a kind of token. */
class Form {
  readonly shape: Shape;
  readonly type: i32;
  readonly value: i32;
  readonly start: i32;
  readonly range: i32;
  readonly regex: i32;
  readonly loc: i32;

  constructor(
    proto: JSObject,
    readonly where: Accessor,
    keys: string,
    hidden: JSSymbol | null = null,
  ) {
    let shape = E.rootShape(proto);
    for (const key of keys.split(" ")) shape = shape.with(atom(key), key === "loc" ? LAZY : P.All);
    this.shape = hidden === null ? shape : shape.with(hidden, P.Hidden);
    this.type = shape.find("type");
    this.value = shape.find("value");
    this.start = shape.find("start");
    this.range = shape.find("range");
    this.regex = shape.find("regex");
    this.loc = shape.find("loc");
  }
}

export class List {
  readonly objects: (JSObject | null)[];
  all: JSArray | null = null;

  constructor(
    readonly isLoaded: boolean,
    readonly starts: Words,
    readonly ends: Words,
    readonly kinds: Bytes,
  ) {
    this.objects = new Array<JSObject | null>(starts.length).fill(null);
  }

  get count(): u32 {
    return this.starts.length;
  }
}

/** Of the first that is not less. */
function lowerBound(numbers: Words, n: number): u32 {
  let from = 0;
  for (let to = numbers.length; from < to; ) {
    const middle = (from + to) >>> 1;
    if (numbers[middle] < n) from = middle + 1;
    else to = middle;
  }
  return from;
}

export function search(list: List, location: number): u32 {
  return location !== location ? list.count : lowerBound(list.starts, location);
}

export class Tables {
  tokens = new List(false, NO_WORDS, NO_WORDS, NO_BYTES);
  comments = new List(false, NO_WORDS, NO_WORDS, NO_BYTES);
  tokensAndComments: JS = undefined;
  /** By index: the values that are no part of the text. */
  readonly decoded = new Map<u32, string>();
  private readonly forms: Form[] = [];
  private readonly regex: Shape = shapeOf(realm.objectProto, "flags pattern");
  private readonly regexOfOxlint: Shape = shapeOf(realm.objectProto, "pattern flags");

  constructor(readonly host: Host) {
    const plain = realm.objectProto, token = protoOfClass("Token", 1), kept = new JSSymbol("loc");
    kept.isPrivate = true;
    const lazily = (kind: Loc): Accessor => new Pending("loc", holder => locOf(host, holder, kind));
    const ofToken = lazily(Loc.EspreeToken), ofOther = lazily(Loc.EspreeOther), ofTypeScript = lazily(Loc.TypeScript);
    const ofOxlint = new Accessor(E.newNative("get loc", 0, self => keptLoc(host, self, kept)), undefined);
    this.forms.push(
      new Form(token, ofToken, "type value start end loc range"),
      new Form(token, ofToken, "type value start end loc range regex"),
      new Form(plain, ofOther, "type value loc start end range"),
      new Form(plain, ofOther, "type value start end range loc"),
      new Form(plain, ofTypeScript, "type loc range value"),
      new Form(plain, ofTypeScript, "type loc range regex value"),
      new Form(plain, ofTypeScript, "type loc start end range value"),
      new Form(plain, ofTypeScript, "type loc start end range regex value"),
      new Form(protoOfClass("Token", 0), ofOxlint, "type value regex start end range loc", kept),
      new Form(protoOfClass("Comment", 0), ofOxlint, "type value start end range loc", kept),
    );
  }

  forget(): void {
    this.tokens = new List(false, NO_WORDS, NO_WORDS, NO_BYTES);
    this.comments = new List(false, NO_WORDS, NO_WORDS, NO_BYTES);
    this.tokensAndComments = undefined;
    this.decoded.clear();
  }

  private read(bytes: Bytes, kind: Ask): boolean {
    const words = wordsIn(bytes);
    let from = 0;
    const list = (): List | null => {
      if (from >= words.length) return null;
      const count = words[from++], kinds = from + 2 * count, next = kinds + Math.floor((count + 3) / 4);
      if (next > words.length) return null;
      const made = new List(true, words.subarray(from, from + count), words.subarray(from + count, kinds), bytes.subarray(kinds * 4, kinds * 4 + count));
      from = next;
      return made;
    };
    const first = list(), comments = kind === Ask.Comments ? first : list();
    if (first === null || comments === null) return false;
    if (!this.comments.isLoaded) this.comments = comments;
    if (kind === Ask.Comments) return true;
    this.tokens = first;
    if (from >= words.length) return false;
    const count = words[from++], units = (from + 3 * count) * 4;
    if (units > words.length * 4) return false;
    for (let i = 0; i < count; i++) {
      const start = words[from + 3 * i + 1], end = words[from + 3 * i + 2];
      if (start > end || units + end * 2 > words.length * 4) return false;
      let value = "";
      for (let k = units + start * 2; k < units + end * 2; k += 2) value += String.fromCharCode(bytes[k] | (bytes[k + 1] << 8));
      this.decoded.set(words[from + 3 * i], value);
    }
    return true;
  }

  private load(kind: Ask): void {
    const answer = (this.host.isLinting ? this.host.ask(kind) : null) ?? E.throwType("No file is being linted");
    if (this.read(answer, kind)) return;
    this.forget();
    E.throwType("The tokens are not as expected");
  }

  loadTokens(): void {
    if (!this.tokens.isLoaded) this.load(Ask.Tokens);
  }

  loadComments(): void {
    if (!this.comments.isLoaded) this.load(Ask.Comments);
  }

  private formOf(kind: u8, isComment: boolean): Form {
    const host = this.host, more = kind === Kind.RegularExpression ? 1 : 0;
    if (host.isOxlint) return this.forms[isComment ? 9 : 8];
    if (!host.isEspree) return this.forms[(host.hasStartEnd ? 6 : 4) + more];
    return this.forms[isComment ? 3 : kind === Kind.Template ? 2 : more];
  }

  private valueOf(kind: u8, start: u32, end: u32): string {
    const host = this.host;
    if (kind === Kind.PrivateIdentifier) return host.slice(start + 1, end);
    if (kind === Kind.Line) return host.slice(start + (host.text.startsWith("<", start) ? 4 : host.text.startsWith("-", start) ? 3 : 2), end);
    if (kind === Kind.Block) return host.slice(start + 2, Math.max(end - 2, 0));
    return host.slice(kind === Kind.Shebang ? start + 2 : start, end);
  }

  private make(list: List, index: int): JSObject {
    const host = this.host, start = list.starts[index], end = list.ends[index], kind = list.kinds[index], isComment = list === this.comments;
    if (kind >= TYPES.length) E.throwType("The tokens are not as expected");
    const form = this.formOf(kind, isComment), token = new Lazy(form.shape, form.shape.count), slots = token.slots;
    slots[form.type] = TYPES[kind];
    slots[form.loc] = form.where;
    if (form.start >= 0) {
      slots[form.start] = start;
      slots[form.start + 1] = end;
    }
    slots[form.value] = (isComment || this.decoded.size === 0 ? undefined : this.decoded.get(index)) ?? this.valueOf(kind, start, end);
    slots[form.range] = E.newPair(start, end);
    if (kind === Kind.RegularExpression && form.regex >= 0) {
      let slash = Math.min(end, host.text.length);
      while (slash > start + 1 && host.text.charCodeAt(slash - 1) !== 47) slash--;
      const pattern = host.slice(start + 1, Math.max(slash - 1, 0)), flags = host.slice(slash, end);
      slots[form.regex] = host.isOxlint ? two(this.regexOfOxlint, pattern, flags) : two(this.regex, flags, pattern);
    }
    return (list.objects[index] = token);
  }

  tokenAt(list: List, index: int): JSObject {
    return list.objects[index] ?? this.make(list, index);
  }

  arrayOf(list: List, from: int, to: int): JSArray {
    const all = E.newArray([]);
    for (let i = Math.max(from, 0); i < Math.min(to, list.count); i++) all.elems.push(this.tokenAt(list, i));
    return all;
  }

  /** `ast.tokens` or `ast.comments` */
  ofProgram(isComments: boolean): JSArray {
    if (isComments) this.loadComments();
    else this.loadTokens();
    const list = isComments ? this.comments : this.tokens, known = list.all;
    if (known !== null) return known;
    const all = (list.all = this.arrayOf(list, 0, list.count));
    if (this.host.isOxlint && isComments && list.count === 0) E.freeze(all, true);
    return all;
  }

  /** ESLint's `indexMap[location]`, or -1: it has the first and last characters of tokens, and those of comments with the token after them. */
  private indexAt(location: number): int {
    if (location !== location >>> 0) return -1;
    const { tokens, comments } = this, index = lowerBound(tokens.starts, location);
    if (index < tokens.count && tokens.starts[index] === location) return index;
    if (index > 0 && tokens.ends[index - 1] - 1 === location) return index - 1;
    const comment = lowerBound(comments.starts, location);
    return (comment < comments.count && comments.starts[comment] === location) || (comment > 0 && comments.ends[comment - 1] - 1 === location) ? index : -1;
  }

  /** Of the first token that starts at `location` or later. -1 is the start of the file. */
  firstIndex(location: number): int {
    const tokens = this.tokens;
    if (location === -1) return 0;
    if (this.host.isOxlint) return lowerBound(tokens.starts, location);
    const here = this.indexAt(location);
    if (here >= 0) return here;
    const before = this.indexAt(location - 1);
    if (before >= 0) return before >= tokens.count ? tokens.count : tokens.starts[before] >= location ? before : before + 1;
    return location === 0 ? 0 : tokens.count;
  }

  /** Of the last token that ends at `location` or before. -1 is the end of the file. */
  lastIndex(location: number): int {
    const tokens = this.tokens;
    if (location === -1) return tokens.count - 1;
    if (this.host.isOxlint) return lowerBound(tokens.ends, location + 1) - 1;
    const here = this.indexAt(location);
    if (here >= 0) return here - 1;
    const before = this.indexAt(location - 1);
    if (before >= 0) return before >= tokens.count ? tokens.count - 1 : tokens.ends[before] > location ? before - 1 : before;
    return location === 0 ? -1 : tokens.count - 1;
  }
}

/** Goes through a part of the text, either way. It looks at the tables anew each time, as JavaScript can run in between. */
export class Cursor implements Value {
  /** What `next()` has found. */
  list: List;
  index: int = 0;
  private token: int;
  private last: int = 0;
  private comment: int = 0;

  constructor(
    private readonly tables: Tables,
    private readonly isForward: boolean,
    private readonly start: number,
    private readonly end: number,
    private readonly includesComments: boolean,
  ) {
    this.list = tables.tokens;
    this.token = isForward ? tables.firstIndex(start) : tables.lastIndex(end);
    if (!includesComments) this.last = isForward ? tables.lastIndex(end) : tables.firstIndex(start);
    else this.comment = isForward ? search(tables.comments, start) : search(tables.comments, end) - 1;
  }

  get isComment(): boolean {
    return this.list === this.tables.comments;
  }

  found(): JSObject {
    return this.tables.tokenAt(this.list, this.index);
  }

  next(): boolean {
    const { tokens, comments } = this.tables, { token, comment } = this, step = this.isForward ? 1 : -1;
    const hasToken = token >= 0 && token < tokens.count, hasComment = this.includesComments && comment >= 0 && comment < comments.count;
    if (!hasToken && !hasComment) return false;
    if (!this.includesComments && (this.isForward ? token > this.last : token < this.last)) return false;
    const isToken =
      hasToken && (!hasComment || (this.isForward ? tokens.starts[token] < comments.starts[comment] : tokens.ends[token] > comments.ends[comment]));
    this.list = isToken ? tokens : comments;
    this.index = isToken ? token : comment;
    if (isToken) this.token += step;
    else this.comment += step;
    if (!this.includesComments) return true;
    return this.isForward ? this.end === -1 || this.list.ends[this.index] <= this.end : this.start === -1 || this.list.starts[this.index] >= this.start;
  }
}
