"use on demand";
"use among threads";
import { Buf, zeros } from "../../../rust/buf.ts";
import { type Bytes, cut, isAsciiHexDigit, isAsciiLetter, isSame, isText, startsWithText, storeWtf8 } from "../../../rust/bytes.ts";
import { USIZE_MAX, holdsFor } from "../../../rust/core.ts";
import { fromU32, parseU32 } from "../../../rust/integers.ts";
import { allFrom } from "../../../rust/lists.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, ch, floatOf, latin1, letters, rawEquals } from "dough";
import { jsStringToNumber } from "../../bun-core/fmt.ts";
import { immutableLastIndexOfChar } from "../../bun-core/string/immutable.ts";
import { jsWhitespaceLen } from "../../bun-core/string/immutable/whitespace.ts";
import { charAndSize } from "../../bun-core/string/index.ts";
import { type NestingLimit, nestingLimitHasMore, newNestingLimit } from "../json.ts";
import { type Json, JsonKind, jsonIntoObject, jsonObject } from "../../sema/json.ts";

const ELEMENT_TABLE_2: Lasting<Bytes[]> = [letters(","), letters("]")];
const ELEMENT_TABLE_3: Lasting<Bytes[]> = [letters(","), letters(")")];
const FIELDS_TABLE_2: Lasting<Bytes[]> = [letters(","), letters("}")];

function isSpecial(byte: u8): boolean {
  "use inline";
  switch (byte) {
    case 91:
    case 93:
    case 40:
    case 41:
    case 125:
    case 123:
    case 58:
    case 44:
      return true;
    default:
      return false;
  }
}

/**
 * The end of `"(?:\\"|[^"])*"` for the quote that `text` starts with. An escaped quote closes it
 * if nothing else does.
 */
function quotedEnd(text: Bytes): usize | null {
  if (text.length === 0) return null;
  const quote = text[0];
  let at: usize = 1;
  let lastEscaped: usize | null = null;
  for (;;) {
    const at2 = at;
    if (at2 >= text.length) break;
    const byte = text[at2];
    if (byte === ch("\\") && holdsFor(at + 1, at2 => at2 < text.length && text[at2] === quote)) {
      lastEscaped = at + 2;
      at += 2;
    } else {
      if (byte === quote) return at + 1;
      at++;
    }
  }
  return lastEscaped;
}

/** The end of `#.*#`. */
function dateEnd(text: Bytes): usize | null {
  let end: usize = 1;
  while (end < text.length) {
    const x = cut(text, end);
    if (!!(
      (x.length >= 1 && (x[0] === 10 || x[0] === 13)) ||
      (x.length >= 3 && x[0] === 226 && x[1] === 128 && (x[2] === 168 || x[2] === 169))
    ))
      break;
    end++;
  }
  const lastIndex = immutableLastIndexOfChar(cut(text, 1, end), ch("#"));
  return lastIndex !== null ? lastIndex + 2 : null;
}

/**
 * `[^\s<special>](?:\s*[^\s<special>]+)*`. The colon in `bun:test/no-focused-tests` is part of the word: levn can't
 * parse that text anyway, and no rule is named `bun`.
 */
function wordEnd(text: Bytes): usize {
  let at: usize = 0;
  let end: usize = 0;
  const colonOfName = startsWithText(text, "bun:test/") ? 3 : USIZE_MAX;
  while (at < text.length && (!isSpecial(text[at]) || at === colonOfName)) {
    const n = jsWhitespaceLen(cut(text, at));
    if (n === 0) {
      const more = Math.max(charAndSize(cut(text, at), 0)[1], 1);
      at += more;
      end = at;
    } else {
      at += n;
    }
  }
  return end;
}

function tokenize(text: Bytes): Vec<Bytes> {
  const tokens = pinned(new Vec<Bytes>());
  let at: usize = 0;
  while (at < text.length) {
    const rest = cut(text, at);
    const space = jsWhitespaceLen(rest);
    if (space > 0) {
      at += space;
      continue;
    }
    const byte = rest[0];
    let end: usize | null;
    matched: {
      switch (byte) {
        case ch('"'):
        case ch("'"):
          end = quotedEnd(rest);
          break matched;
        case ch("/"): {
          const restEnd = quotedEnd(rest);
          if (restEnd !== null) {
            let count = 0;
            for (let i = restEnd; i < rest.length; i++) {
              if (!isAsciiLetter(rest[i])) break;
              count++;
            }
            end = restEnd + count;
          } else {
            end = null;
          }
          break matched;
        }
        case ch("#"):
          end = dateEnd(rest);
          break matched;
      }
      if (isSpecial(byte)) {
        end = 1;
        break matched;
      }
      end = null;
    }
    const end2 = end ?? wordEnd(rest);
    tokens.push(cut(rest, 0, end2));
    at += end2;
  }
  return tokens.moved();
}

/** The tree that `parse-string.js` builds from the tokens. */
const enum NodeKind {
  Value,
  List,
  Fields,
}
type Node =
  | { readonly kind: NodeKind.Value; readonly value: Pinned<Buf> }
  | { readonly kind: NodeKind.List; readonly value: Pinned<Vec<Node>> }
  | { readonly kind: NodeKind.Fields; readonly value: Pinned<Vec<[Pinned<Buf>, Node]>> };

class Tokens implements Value {
  constructor(
    readonly tokens: Inline<Pinned<Vec<Bytes>>>,
    public at: usize,
    readonly room: NestingLimit,
  ) {}

  peek(this: Pinned<Tokens>): Bytes | null {
    "use inline";
    const at = this.at;
    return at < this.tokens.length ? this.tokens.room[at] : null;
  }

  maybeConsume(this: Pinned<Tokens>, op: Bytes): boolean {
    const peek = this.peek();
    const found = peek !== null && isSame(peek, op);
    this.at += bitOf(found);
    return found;
  }

  consume(this: Pinned<Tokens>, op: Bytes): true | null {
    return this.maybeConsume(op) || null;
  }

  list(this: Pinned<Tokens>, close: Bytes, until: Lasting<Bytes[]>): Node | null {
    this.at++;
    const items = pinned(new Vec<Node>());
    for (;;) {
      const peek = this.peek();
      if (!(peek !== null && !isSame(peek, close))) break;
      const element = this.element(until);
      if (element === null) return null;
      items.push(element);
      this.maybeConsume(letters(","));
    }
    if (this.consume(close) === null) return null;
    return { kind: NodeKind.List, value: items };
  }

  fields(this: Pinned<Tokens>, hasDelimiters: boolean): Node | null {
    if (hasDelimiters && this.consume(letters("{")) === null) return null;
    const until: Lasting<Bytes[]> = hasDelimiters ? FIELDS_TABLE_2 : [letters(",")];
    const fields = pinned(new Vec<[Pinned<Buf>, Node]>());
    for (;;) {
      const peek = this.peek();
      if (!(peek !== null && (!hasDelimiters || !isText(peek, "}")))) break;
      const key = pinned(this.value([letters(":")]));
      if (this.consume(letters(":")) === null) return null;
      const value = this.element(until);
      if (value === null) return null;
      const all = fields.all();
      let field: One<[Pinned<Buf>, Node]> | null = null;
      for (let i = 0; i < all.length; i++) {
        if (isSame(all[i][0].bytes(), key.bytes())) {
          field = oneOf(all, i);
          break;
        }
      }
      if (field !== null) field[0] = [field[0][0], value];
      else fields.push([key, value]);
      this.maybeConsume(letters(","));
    }
    if (hasDelimiters && this.consume(letters("}")) === null) return null;
    return { kind: NodeKind.Fields, value: fields };
  }

  value(this: Pinned<Tokens>, until: Lasting<Bytes[]>): Buf {
    const out = pinned(new Buf());
    for (;;) {
      const token = this.peek();
      if (token === null) break;
      if (!!until.some(other => isSame(other, token))) break;
      out.add(token);
      this.at++;
    }
    return out.moved();
  }

  element(this: Pinned<Tokens>, until: Lasting<Bytes[]>): Node | null {
    if (!nestingLimitHasMore(this.room)) return null;
    const peek = this.peek();
    if (peek !== null && peek.length === 1 && peek[0] === ch("[")) return this.list(letters("]"), ELEMENT_TABLE_2);
    if (peek !== null && peek.length === 1 && peek[0] === ch("(")) return this.list(letters(")"), ELEMENT_TABLE_3);
    if (peek !== null && peek.length === 1 && peek[0] === ch("{")) return this.fields(true);
    return { kind: NodeKind.Value, value: this.value(until) };
  }
}

/** The `String` cast: strips the quotes and resolves the escapes. */
function unquote(text: Bytes): Buf {
  let quote: u8;
  let inner: Bytes;
  if (text.length >= 2 && text[0] === ch("'") && text[text.length - 1] === ch("'")) {
    const inner2 = cut(text, 1, text.length - 1);
    quote = ch("'");
    inner = inner2;
  } else if (text.length >= 2 && text[0] === ch('"') && text[text.length - 1] === ch('"')) {
    const inner2 = cut(text, 1, text.length - 1);
    quote = ch('"');
    inner = inner2;
  } else {
    return Buf.of(text);
  }
  const out = pinned(new Buf(inner.length));
  let at: usize = 0;
  while (at < inner.length) {
    const rest = cut(inner, at);
    if (!(rest.length >= 2 && rest[0] === ch("\\"))) {
      out.push(rest[0]);
      at++;
      continue;
    }
    const escaped = rest[1];
    at += 2;
    switch (escaped) {
      case ch("u"): {
        let unit: u32 | null;
        if (2 <= 6 && 6 <= rest.length) {
          const f = (hex: Bytes): u32 | null => {
            if (!isUtf8(hex)) return null;
            return parseU32(latin1(hex), 16);
          };
          unit = f(cut(rest, 2, 6));
        } else {
          unit = null;
        }
        if (unit !== null && allFrom(2, 6, i => isAsciiHexDigit(rest[i]))) {
          const c = fromU32(unit) ?? 65533;
          const room = zeros(4);
          const length = storeWtf8(room, c);
          out.addText(latin1(room.subarray(0, length)));
          at += 4;
        } else {
          out.addShort(0x755cn, 2);
        }
        continue;
      }
      case ch("b"):
        out.push(8);
        continue;
      case ch("f"):
        out.push(12);
        continue;
      case ch("n"):
        out.push(10);
        continue;
      case ch("r"):
        out.push(13);
        continue;
      case ch("t"):
        out.push(9);
        continue;
    }
    if (escaped === quote) {
      out.push(quote);
      continue;
    }
    out.push(escaped);
  }
  return out.moved();
}

/**
 * The `*` cast. `null` where levn throws, and for a regular expression, which JSON can't represent. A date stays a
 * string.
 */
function cast(node: Node, room: NestingLimit): Json | null {
  if (!nestingLimitHasMore(room)) return null;
  let json: Json;
  switch (node.kind) {
    case NodeKind.List: {
      const all = node.value.all();
      const vec = pinned(new Vec<Json>());
      const found = all.every(item => {
        const json = cast(item, room);
        if (json !== null) vec.push(json);
        return json !== null;
      });
      if (!found) return null;
      json = { kind: JsonKind.Array, value: vec };
      break;
    }
    case NodeKind.Fields: {
      const fields = node.value;
      const bufs = castFields(fields.all(), room);
      if (bufs === null) return null;
      json = { kind: JsonKind.Object, value: bufs };
      break;
    }
    case NodeKind.Value: {
      const text = node.value;
      if (isText(text.bytes(), "undefined") || isText(text.bytes(), "null")) {
        json = { kind: JsonKind.Null };
      } else if (isText(text.bytes(), "NaN")) {
        json = { kind: JsonKind.Number, value: floatOf(0x7ff8000000000000n) };
      } else if (isText(text.bytes(), "true")) {
        json = { kind: JsonKind.Bool, value: true };
      } else if (isText(text.bytes(), "false")) {
        json = { kind: JsonKind.Bool, value: false };
      } else {
        if (text.length >= 2 && text.room[0] === ch("/") && text.room[text.length - 1] === ch("/")) return null;
        if (text.length >= 1 && text.room[0] === ch("/")) {
          const rest = cut(text.room, 1, text.length);
          const slash = immutableLastIndexOfChar(rest, ch("/"));
          let holds: boolean;
          if (slash !== null) {
            const from = slash + 1;
            holds = allFrom(from, rest.length, i => {
              const b = rest[i];
              return b === 103 || b === 105 || b === 109 || b === 121;
            });
          } else {
            holds = false;
          }
          if (holds) return null;
        }
        const number = jsStringToNumber(text.bytes());
        if (!rawEquals(number, number)) json = { kind: JsonKind.String, value: unquote(text.bytes()) };
        else json = { kind: JsonKind.Number, value: number };
      }
      break;
    }
  }
  return json;
}

function castFields(fields: Lasting<[Pinned<Buf>, Node][]>, room: NestingLimit): Pinned<Vec<[Pinned<Buf>, Json]>> | null {
  const out = pinned(roomy<[Pinned<Buf>, Json]>(fields.length));
  for (const [key, value] of fields) {
    const key2 = pinned(unquote(key.bytes()));
    const value2 = cast(value, room);
    if (value2 === null) return null;
    // levn assigns each key to an object, and assigning `__proto__` doesn't create a property.
    if (!isText(key2.bytes(), "__proto__")) out.push([key2, value2]);
  }
  return jsonIntoObject(jsonObject(out));
}

function parseFields(text: Bytes): [Pinned<Vec<[Pinned<Buf>, Node]>>, NestingLimit] | null {
  const tokens = pinned(new Tokens(tokenize(text), 0, newNestingLimit()));
  const peek = tokens.peek();
  const hasDelimiters = peek !== null && isText(peek, "{");
  const tokensFields = tokens.fields(hasDelimiters);
  if (tokensFields === null) return null;
  if (tokensFields.kind !== NodeKind.Fields) return null;
  const fields = tokensFields.value;
  // If tokens are left over, levn reads the text as a tuple, which isn't an object.
  return tokens.at === tokens.tokens.length ? [fields, tokens.room] : null;
}

/**
 * Port of `levn.parse("Object", text)`, which ESLint also uses for `--parser-options` on the
 * command line. Returns `null` where levn throws.
 */
export function parseObject(text: Bytes): Pinned<Vec<[Pinned<Buf>, Json]>> | null {
  "use inline";
  const bufs = parseFields(text);
  if (bufs === null) return null;
  const [fields, room] = bufs;
  return castFields(fields.all(), room);
}

/**
 * Runs `parseObject` for `--rule`. levn reads `no-console:` as `no-console: 0`, which turns the
 * rule off. This returns `null` for that, and for text without any rule.
 */
export function parseRules(text: Bytes): Pinned<Vec<[Pinned<Buf>, Json]>> | null {
  const bufs = parseFields(text);
  if (bufs === null) return null;
  const [fields, room] = bufs;
  let holds = fields.length !== 0;
  if (holds) {
    const found = fields.all().some(([, setting]) => {
      if (setting.kind === NodeKind.List) {
        const items = setting.value;
        return items.length > 0 && holdsFor(items.room[0], it => it.kind === NodeKind.Value && it.value.length === 0);
      }
      const node = setting as Node;
      return node.kind === NodeKind.Value && node.value.length === 0;
    });
    holds = !found;
  }
  const bufs2 = holds ? castFields(fields.all(), room) : undefined;
  return bufs2 !== undefined ? bufs2 : null;
}
