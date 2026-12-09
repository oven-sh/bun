import { remove } from "./dynamic.ts";

type List = $Shared<unknown[]>;
type Members = $Shared<$Record<unknown>>;


function isOfWords(c: int): boolean {
  return (c ^ 48) < 10 || ((c | 32) >= 97 && (c | 32) <= 122) || c === 95 || c === 36;
}

function fail(message: string): never {
  throw new SyntaxError("JSON Parse error: " + message);
}

/** What has been read, and from what */
class Origin {
  readonly parts = new Map<string, Origin>();
  value: unknown = undefined;
  text = "";
}

class Reader {
  within: Origin | null = null;
  private at = 0;
  constructor(private readonly s: string) {}

  /** 0 at the end */
  private unit(at: int): u16 {
    return at < this.s.length ? this.s.charCodeAt(at) : 0;
  }

  private peek(): u16 {
    let c = this.unit(this.at);
    while (c === 32 || c === 10 || c === 13 || c === 9) c = this.unit(++this.at);
    return c;
  }

  /** What is wrong with the token itself comes first. */
  private unexpected(message: string): never {
    const c = this.unit(this.at);
    if (this.at >= this.s.length) fail(message);
    if (c === 39) fail("Single quotes (') are not allowed in JSON");
    if (c === 34) this.string();
    else if (c === 45 || (c ^ 48) < 10) this.number();
    else if (!isOfWords(c) && !"[]{}:,.();=".includes($single(c))) fail("Unrecognized token '" + $single(c) + "'");
    fail(message);
  }

  private notAValue(): never {
    if (this.at >= this.s.length) fail("Unexpected EOF");
    const rest = this.s.slice(this.at, this.at + 200);
    let end = 0;
    while (end < rest.length && isOfWords(rest.charCodeAt(end))) end++;
    if (rest[0] === "]" && this.s.slice(0, this.at).trimEnd().endsWith(",")) fail("Unexpected comma at the end of array expression");
    this.unexpected(end > 0 ? 'Unexpected identifier "' + rest.slice(0, end) + '"' : "Unexpected token '" + rest[0] + "'");
  }

  private digits(message: string): void {
    const from = this.at;
    while ((this.unit(this.at) ^ 48) < 10) this.at++;
    if (this.at === from) fail(message);
  }

  private number(): number {
    const from = this.at;
    if (this.unit(this.at) === 45) this.at++;
    if (this.unit(this.at) === 48) this.at++;
    else this.digits("Invalid number");
    if (this.unit(this.at) === 46) this.at++, this.digits("Invalid digits after decimal point");
    if ((this.unit(this.at) | 32) === 101) {
      const sign = this.unit(this.at + 1), first = this.at + (sign === 43 || sign === 45 ? 2 : 1);
      if ((this.unit(first) ^ 48) < 10) (this.at = first), this.digits("");
    }
    return $toNumber(this.s.slice(from, this.at));
  }

  private escape(out: TextBuilder): void {
    const letter = this.unit(++this.at), simple = '"\\/bfnrt'.indexOf($single(letter));
    if (simple >= 0) return out.addCode('"\\/\b\f\n\r\t'.charCodeAt(simple));
    if (letter !== 117) fail(this.at < this.s.length ? "Invalid escape character " + $single(letter) : "Unterminated string");
    if (this.at + 5 > this.s.length) fail("\\u must be followed by 4 hex digits");
    const hex = this.s.slice(this.at + 1, this.at + 5);
    for (const c of hex) if (!"0123456789abcdefABCDEF".includes(c)) fail('"\\u' + hex + '" is not a valid unicode escape');
    out.addCode(parseInt(hex, 16) & 0xffff);
    this.at += 4;
  }

  private string(): string {
    const out = new TextBuilder();
    let done = ++this.at;
    for (let c = this.unit(this.at); c !== 34; c = this.unit(++this.at)) {
      if (c < 32) fail("Unterminated string");
      if (c !== 92) continue;
      out.addPart(this.s, done, this.at);
      this.escape(out);
      done = this.at + 1;
    }
    out.addPart(this.s, done, this.at++);
    return out.finish();
  }

  private text(): string {
    const all = this.string();
    return all.length > 16 ? $asWideAs(all, this.s) : all;
  }

  /** Whether there is more */
  private goesOn(close: u16): boolean {
    const c = this.peek();
    if (c !== 44 && c !== close) this.unexpected(close === 93 ? "Expected ']'" : "Expected '}'");
    this.at++;
    return c === 44;
  }

  private list(): List {
    const all: List = [];
    this.at++;
    if (this.peek() === 93) return this.at++, all;
    do all.push($mentions("source") && this.within !== null ? this.traced($str(all.length)) : this.value());
    while (this.goesOn(93));
    return all;
  }

  private members(): Members {
    const all: Members = new $Record<unknown>();
    this.at++;
    if (this.peek() === 125) return this.at++, all;
    let isFirst = true;
    do {
      const key = this.key(isFirst);
      all.$define(key, $mentions("source") && this.within !== null ? this.traced(key) : this.value());
      isFirst = false;
    } while (this.goesOn(125));
    return all;
  }

  private word<T>(word: string, value: T): T {
    if (!this.s.startsWith(word, this.at) || isOfWords(this.unit(this.at + word.length))) this.notAValue();
    this.at += word.length;
    return value;
  }

  private key(isFirst: boolean): string {
    if (this.peek() !== 34) this.unexpected(isFirst ? "Expected '}'" : "Property name must be a string literal");
    const key = this.string();
    if (this.peek() !== 58) this.unexpected("Expected ':' before value in object property definition");
    this.at++;
    return key;
  }

  /** It takes no room on the stack, however deep it goes. */
  private deepValue(): unknown {
    "use cold";
    const open: (List | Members)[] = [], keys: string[] = [];
    for (;;) {
      const c = this.peek(), isList = c === 91;
      let value: unknown;
      if (isList || c === 123) {
        const list: List = [], members: Members | null = isList ? null : new $Record<unknown>(), made = members ?? list;
        this.at++;
        if (this.peek() !== (isList ? 93 : 125)) {
          open.push(made);
          if (!isList) keys.push(this.key(true));
          continue;
        }
        this.at++;
        value = made;
      } else {
        value = this.value();
      }
      for (;;) {
        const into = open.at(-1);
        if (into === undefined) return value;
        if (into instanceof $Record) into.$define(keys.pop()!, value);
        else into.push(value);
        if (this.goesOn(into instanceof $Record ? 125 : 93)) break;
        value = open.pop();
      }
      if (open.at(-1) instanceof $Record) keys.push(this.key(false));
    }
  }

  private depth: i32 = 0;

  private nested(isList: boolean): unknown {
    if (this.depth >= 1000 && !($mentions("source") && this.within !== null)) return this.deepValue();
    this.depth++;
    const made = isList ? this.list() : this.members();
    this.depth--;
    return made;
  }

  private value(): unknown {
    stackGuard();
    const c = this.peek();
    if (c === 34) return this.text();
    if (c === 123 || c === 91) return this.nested(c === 91);
    if (c === 45 || (c ^ 48) < 10) return this.number();
    return c === 116 ? this.word("true", true) : c === 102 ? this.word("false", false) : this.word("null", null);
  }

  private traced(key: string): unknown {
    const above = this.within!, made = new Origin();
    this.peek();
    const from = this.at;
    this.within = made;
    made.value = this.value();
    this.within = above;
    if (typeof made.value !== "object" || made.value === null) made.text = this.s.slice(from, this.at);
    above.parts.set(key, made);
    return made.value;
  }

  /** It is neither a list nor an object. */
  simple(): void {
    if (this.peek() === 123 || this.peek() === 91) this.unexpected("Could not parse value expression");
    this.value();
    if (this.at < this.s.length) this.unexpected("Unexpected content at end of JSON literal");
  }

  all(): unknown {
    const value = $mentions("source") && this.within !== null ? this.traced("") : this.value();
    this.peek();
    if (this.at < this.s.length) this.unexpected("Unable to parse JSON string");
    return value;
  }
}

type Reviver = (key: string, value: unknown, context: Members) => unknown;

const NO_CONTEXT: Members = new $Record<unknown>();

function revived(holder: unknown, key: string, value: unknown, revive, above: Origin | null): unknown {
  stackGuard();
  const found = above?.parts.get(key), origin = found !== undefined && Object.is(found.value, value) ? found : null;
  if ($isAnyList(value)) {
    const list = value as List;
    for (let i = 0; i < list.length; i++) {
      const now = revived(list, $str(i), list[i], revive, origin);
      if ($isUntyped() && now === undefined) remove(list, i);
      else check((list[i] = now) !== undefined);
    }
  } else if (typeof value === "object" && value !== null) {
    const members = value as Members;
    for (const name of members.$keys()) {
      const now = revived(members, name, members.$own(name), revive, origin);
      if (now === undefined) members.$delete(name);
      else members.$set(name, now);
    }
  }
  if (!$mentions("source")) return revive.call(holder, key, value, NO_CONTEXT);
  const context: Members = new $Record<unknown>();
  if (origin !== null && origin.text !== "") context.$set("source", origin.text);
  return revive.call(holder, key, value, context);
}

export function $mustBeSimpleJson(text: string): void {
  new Reader(text).simple();
}

function parsedWith(text: string, revive): unknown {
  const holder: Members = new $Record<unknown>(), reader = new Reader(flat(text)), top = $mentions("source") ? new Origin() : null;
  reader.within = top;
  const all = reader.all();
  holder.$set("", all);
  return revived(holder, "", all, revive, top);
}

export function $$parsedWith(text: unknown, revive: unknown): unknown {
  return typeof revive === "function" ? parsedWith($textOf(text), new $Receiving(revive)) : JSON.parse(text);
}

export abstract class JSON$parse {
  static parse$1<T = unknown>(text): T {
    return $converted<T>(new Reader(flat($textOf(text))).all());
  }

  static parse$value<T = unknown>(text: unknown, revive?: unknown): T {
    if (typeof revive === "function") return JSON.parse(text, revive as Reviver) as T;
    return $converted<T>(new Reader(flat($textOf(text))).all());
  }

  static parse(text, revive: Reviver): unknown {
    return parsedWith($textOf(text), revive);
  }
}
