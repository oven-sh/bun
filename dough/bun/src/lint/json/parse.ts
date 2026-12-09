"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit, isText, startsWithText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { oneOf } from "../../../rust/pointers.ts";
import { Vec, mappedList, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { replaceOwned } from "../../bun-core/index.ts";
import { indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { wtf8HasSurrogate } from "../../bun-core/string/immutable/wtf8-text.ts";
import { Mode, type Options } from "./index.ts";
import { Entry, NodeKind } from "./tree.ts";
import { Comment, SyntaxError, ThrownLanguagesSyntaxError } from "../languages.ts";
import { LineBreaks, lineBreaksPosition } from "../source.ts";
import { Span } from "../span.ts";
import {
  ErrorKind,
  type JSON5Parser,
  type Json5Error,
  type SourceToken,
  SourceTokenKind,
  ThrownJson5Error,
  errorDescribe,
  newSourceTokens,
} from "../../parsers/json5.ts";

/** Uses the message of Bun's JSON5 parser. */
function parseError(error: Json5Error): [usize, Bytes] {
  "use inline";
  return errorDescribe(error) ?? [0, letters("Out of memory")];
}

class Reader implements Value {
  constructor(
    readonly text: Bytes,
    readonly mode: Mode,
    readonly tokens: Inline<Pinned<JSON5Parser>>,
    readonly comments: Inline<Pinned<Vec<Comment>>>,
  ) {}

  /** The error that JSON and JSONC give for `token`, or for the text before it. */
  json5OnlyError(this: Pinned<Reader>, token: SourceToken | null): [usize, Bytes] | null {
    const at = this.tokens.notInJson;
    if (at !== null) {
      return token !== null && token.start < at
        ? [at, letters("Control characters in strings must be escaped")]
        : parseError({ kind: ErrorKind.UnexpectedCharacter, pos: at });
    }
    if (token === null) return null;
    if (!(token.start <= token.end && token.end <= this.text.length)) return null;
    const sourceText = cut(this.text, token.start, token.end);
    const hasEscapes = token.value.length + 2 !== sourceText.length;
    switch (token.kind) {
      case SourceTokenKind.LineComment:
      case SourceTokenKind.BlockComment:
        if (this.mode === Mode.Json) return [token.start, letters("Comments are not allowed in JSON5")];
        break;
      case SourceTokenKind.String:
        if (startsWithText(sourceText, "'")) return [token.start, letters("Strings must be in double quotes")];
        if (hasEscapes) {
          const firstJson5OnlyEscape2 = firstJson5OnlyEscape(sourceText);
          return firstJson5OnlyEscape2 !== null ? [token.start + firstJson5OnlyEscape2, letters("Invalid escape sequence")] : null;
        }
        break;
      case SourceTokenKind.Number:
        if (!isJsonNumber(sourceText)) return parseError({ kind: ErrorKind.InvalidNumber, pos: token.start });
        break;
    }
    return null;
  }

  /** The next token that isn't a comment. */
  next(this: Pinned<Reader>): SourceToken | null {
    for (;;) {
      const result = this.tokens.next();
      let e: ThrownJson5Error;
      if (result instanceof ThrownJson5Error) {
        e = result;
        throw new ThrownUsizeAndU8s(parseError(e.error));
      }
      const token = result;
      if (this.mode !== Mode.Json5) {
        const parseError2 = this.json5OnlyError(token);
        if (parseError2 !== null) throw new ThrownUsizeAndU8s(parseError2);
      }
      let delimiters: [u32, u32];
      if (token !== null && token.kind === SourceTokenKind.LineComment) delimiters = [2, 0];
      else if (token !== null && token.kind === SourceTokenKind.BlockComment) delimiters = [2, 2];
      else return token;
      if (token !== null) {
        const span = Span.new(token.start >>> 0, token.end >>> 0);
        const value = span.shrink(delimiters[0], delimiters[1]);
        this.comments.push(new Comment(span, value));
      }
    }
  }
}

/** Returns true if `text`, which is a valid JSON5 number, matches `-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?`. */
function isJsonNumber(text: Bytes): boolean {
  const unsigned = stripPrefix(text, "-") ?? text;
  const index = indexOfCharUsize(unsigned, ch("."));
  let afterPoint: u8 | null | undefined;
  if (index !== null) {
    const at = index + 1;
    afterPoint = at < unsigned.length ? unsigned[at] : null;
  } else {
    afterPoint = undefined;
  }
  return (
    ((unsigned.length === 1 && unsigned[0] >= ch("0") && unsigned[0] <= ch("9")) ||
      (unsigned.length >= 2 &&
        unsigned[0] >= ch("0") &&
        unsigned[0] <= ch("9") &&
        ((unsigned[1] >= ch("0") && unsigned[1] <= ch("9")) ||
          unsigned[1] === ch(".") ||
          unsigned[1] === ch("e") ||
          unsigned[1] === ch("E")))) &&
    (afterPoint === undefined || (afterPoint !== null && isAsciiDigit(afterPoint)))
  );
}

/** The offset of the first escape sequence in `string` that's valid in JSON5 but not in JSON. */
function firstJson5OnlyEscape(string_: Bytes): usize | null {
  let from: usize = 0;
  for (;;) {
    if (from > string_.length) return null;
    const found = indexOfCharUsize(cut(string_, from), ch("\\"));
    if (found === null) break;
    const at = from + found;
    const at2 = at + 1;
    if (!(
      at2 < string_.length &&
      (string_[at2] === 34 ||
        string_[at2] === 92 ||
        string_[at2] === 47 ||
        string_[at2] === 98 ||
        string_[at2] === 102 ||
        string_[at2] === 110 ||
        string_[at2] === 114 ||
        string_[at2] === 116 ||
        string_[at2] === 117)
    ))
      return at;
    from = at + 2;
  }
  return null;
}

/** The nodes in source order. An object or array is followed by its contents. In an object, keys and values alternate. */
export class Tree implements Value {
  constructor(
    readonly nodes: Inline<Pinned<Vec<Entry>>>,
    /**
     * The unescaped values of strings and keys: a node index and a span in `texts`, sorted by node index. It only has
     * the keys whose value differs from their source text, and the string values that contain a lone surrogate.
     */
    readonly unescaped: Inline<Pinned<Vec<[u32, Span]>>>,
    readonly texts: Inline<Pinned<Buf>>,
    readonly comments: Inline<Pinned<Vec<Span>>>,
  ) {}

  static default(): Tree {
    "use inline";
    return new Tree(
      /* nodes */ new Vec<Entry>(),
      /* unescaped */ new Vec<[u32, Span]>(),
      /* texts */ new Buf(),
      /* comments */ new Vec<Span>(),
    );
  }

  push(this: Pinned<Tree>, token: SourceToken, kind: NodeKind): u32 {
    const index = this.nodes.length;
    this.nodes.push(new Entry(token.start >>> 0, token.end >>> 0, /* next */ index + 1, kind));
    return index;
  }

  storeUnescaped(this: Pinned<Tree>, index: u32, value: Bytes): void {
    "use inline";
    const start = this.texts.length >>> 0;
    this.texts.add(value);
    const span = Span.new(start, this.texts.length >>> 0);
    this.unescaped.push([index, span]);
  }

  isObject(this: Pinned<Tree>, index: u32): boolean {
    "use inline";
    return index < this.nodes.length && this.nodes.room[index].kind === NodeKind.Object;
  }

  /** Closes the innermost object or array, which ends with `token`. */
  close(this: Pinned<Tree>, open: Pinned<Vec<u32>>, token: SourceToken): State {
    const next = this.nodes.length;
    const it = open.length > 0 ? open.pop() : null;
    const node = it !== null ? (it < this.nodes.length ? oneOf(this.nodes.room, it) : null) : null;
    if (node !== null) {
      node[0] = node[0].withEnd(token.end >>> 0);
      node[0] = node[0].withNext(next);
    }
    return { kind: StateKind.AfterValue };
  }
}

/** The construct that the parser expects next, with its first token. */
const enum StateKind {
  Value,
  Member,
  AfterValue,
}
type State =
  | { readonly kind: StateKind.Value; readonly value: SourceToken | null }
  | { readonly kind: StateKind.Member; readonly value: SourceToken | null }
  | { readonly kind: StateKind.AfterValue };

function run(reader: Pinned<Reader>, tree: Pinned<Tree>, options: Options): void {
  const isJson = options.mode === Mode.Json5;
  const end = reader.text.length;
  // The objects and arrays that aren't closed yet.
  const open = pinned(new Vec<u32>());
  let state: State = { kind: StateKind.Value, value: reader.next() };
  for (;;) {
    const state2 = state;
    let state3: State;
    switch (state2.kind) {
      case StateKind.Value:
        if (state2.value === null) throw new ThrownUsizeAndU8s(parseError({ kind: ErrorKind.UnexpectedEof, pos: end }));
        if (state2.value !== null) {
          const token = state2.value;
          const sourceText =
            token.start <= token.end && token.end <= reader.text.length ? cut(reader.text, token.start, token.end) : NOTHING;
          const tokenKind = token.kind;
          let kind: NodeKind;
          matched2: {
            switch (tokenKind) {
              case SourceTokenKind.String:
                kind = NodeKind.String;
                break matched2;
              case SourceTokenKind.Boolean:
                kind = NodeKind.Boolean;
                break matched2;
              case SourceTokenKind.Null:
                kind = NodeKind.Null;
                break matched2;
              case SourceTokenKind.Number:
                if (sourceText.length >= 1 && sourceText[sourceText.length - 1] === ch("N") && isJson) {
                  kind = NodeKind.NaN;
                  break matched2;
                }
                if (sourceText.length >= 1 && sourceText[sourceText.length - 1] === ch("y") && isJson) {
                  kind = NodeKind.Infinity;
                  break matched2;
                }
                kind = NodeKind.Number;
                break matched2;
              case SourceTokenKind.Identifier:
                if (isText(sourceText, "NaN") && isJson) {
                  kind = NodeKind.NaN;
                  break matched2;
                }
                if (isText(sourceText, "Infinity") && isJson) {
                  kind = NodeKind.Infinity;
                  break matched2;
                }
                break;
              case SourceTokenKind.LeftBrace:
                kind = NodeKind.Object;
                break matched2;
              case SourceTokenKind.LeftBracket:
                kind = NodeKind.Array;
                break matched2;
            }
            throw new ThrownUsizeAndU8s(parseError({ kind: ErrorKind.UnexpectedToken, pos: token.start }));
          }
          const index = tree.push(token, kind);
          // The only rule that reads string values looks for lone surrogates, and only an escape can produce one.
          if ((kind as NodeKind) === NodeKind.String && token.value.length + 2 !== sourceText.length && wtf8HasSurrogate(token.value))
            tree.storeUnescaped(index, token.value);
          const nodeKind = kind as NodeKind;
          let closing: SourceTokenKind;
          if (nodeKind === NodeKind.Object) {
            closing = SourceTokenKind.RightBrace;
          } else if (nodeKind === NodeKind.Array) {
            closing = SourceTokenKind.RightBracket;
          } else {
            state = { kind: StateKind.AfterValue } as State;
            continue;
          }
          open.push(index);
          const readerToken = reader.next();
          if (readerToken !== null && readerToken.kind === closing) state3 = tree.close(open, readerToken);
          else if ((kind as NodeKind) === NodeKind.Object) state3 = { kind: StateKind.Member, value: readerToken };
          else state3 = { kind: StateKind.Value, value: readerToken };
          break;
        }
        unreachable();
      case StateKind.Member:
        if (state2.value === null) throw new ThrownUsizeAndU8s(parseError({ kind: ErrorKind.UnexpectedEof, pos: end }));
        if (state2.value !== null) {
          const name = state2.value;
          const nameKind = name.kind;
          let kind: NodeKind;
          matched2: {
            switch (nameKind) {
              case SourceTokenKind.String:
                kind = NodeKind.String;
                break matched2;
              case SourceTokenKind.Identifier:
              case SourceTokenKind.Boolean:
              case SourceTokenKind.Null:
                if (isJson) {
                  // Keywords are valid keys too.
                  kind = NodeKind.Identifier;
                  break matched2;
                }
                break;
            }
            if (isJson) throw new ThrownUsizeAndU8s(parseError({ kind: ErrorKind.InvalidIdentifier, pos: name.start }));
            throw new ThrownUsizeAndU8s([name.start, letters("Keys must be strings in double quotes")]);
          }
          const index = tree.push(name, kind);
          const quotes = (kind as NodeKind) === NodeKind.String ? 2 : 0;
          const kind2 = name.kind;
          const isWord = kind2 === SourceTokenKind.Boolean || kind2 === SourceTokenKind.Null;
          if (!isWord && name.value.length + quotes !== name.end - name.start) tree.storeUnescaped(index, name.value);
          const token = reader.next();
          if (token !== null && token.kind === SourceTokenKind.Colon) {
            state3 = { kind: StateKind.Value, value: reader.next() };
          } else {
            const pos = token !== null ? token.start : end;
            throw new ThrownUsizeAndU8s(parseError({ kind: ErrorKind.ExpectedColon, pos }));
          }
          break;
        }
        unreachable();
      case StateKind.AfterValue: {
        if (open.length === 0) {
          const token = reader.next();
          if (token !== null) throw new ThrownUsizeAndU8s(parseError({ kind: ErrorKind.TrailingData, pos: token.start }));
          return;
        }
        const container = open.room[open.length - 1];
        const isObject = tree.isObject(container);
        const closing = isObject ? SourceTokenKind.RightBrace : SourceTokenKind.RightBracket;
        const token = reader.next();
        if (token !== null && token.kind === closing) {
          state3 = tree.close(open, token);
        } else if (token !== null && token.kind === SourceTokenKind.Comma) {
          const readerToken = reader.next();
          if (readerToken !== null && readerToken.kind === closing) {
            if (!options.allowsTrailingCommas)
              throw new ThrownUsizeAndU8s([token.start, letters("Trailing commas are not allowed in JSON5")]);
            state3 = tree.close(open, readerToken);
          } else if (isObject) {
            state3 = { kind: StateKind.Member, value: readerToken };
          } else {
            state3 = { kind: StateKind.Value, value: readerToken };
          }
        } else {
          if (token === null && isObject) throw new ThrownUsizeAndU8s(parseError({ kind: ErrorKind.UnterminatedObject, pos: end }));
          if (token === null) throw new ThrownUsizeAndU8s(parseError({ kind: ErrorKind.UnterminatedArray, pos: end }));
          if (token === null) unreachable();
          const kind = token.kind;
          const pos = token.start;
          const startsValue = !(
            kind === SourceTokenKind.Colon ||
            kind === SourceTokenKind.RightBrace ||
            kind === SourceTokenKind.RightBracket
          );
          throw new ThrownUsizeAndU8s(
            parseError(
              startsValue
                ? { kind: ErrorKind.ExpectedComma, pos }
                : !startsValue && isObject
                  ? { kind: ErrorKind.ExpectedClosingBrace, pos }
                  : { kind: ErrorKind.ExpectedClosingBracket, pos },
            ),
          );
        }
        break;
      }
    }
    state = state3 as State;
  }
}

export function parse(text: Bytes, options: Options): [Pinned<Tree>, Pinned<Vec<Comment>>] {
  const tree = pinned(Tree.default());
  const tokens = newSourceTokens(text, options.mode === Mode.Jsonc);
  let comments: Pinned<Vec<Comment>> | ThrownUsizeAndU8s;
  if (tokens !== null) {
    const reader = pinned(new Reader(text, options.mode, tokens.moved(), /* comments */ new Vec<Comment>()));
    // Minified JSON has about one node per six bytes.
    tree.nodes.reserve(Math.trunc(text.length / 6));
    try {
      run(reader, tree, options);
      comments = reader.comments.moved();
    } catch (e) {
      if (!(e instanceof ThrownUsizeAndU8s)) throw e;
      comments = e;
    }
  } else {
    comments = new ThrownUsizeAndU8s([0, letters("The file is too large")]);
  }
  if (!(comments instanceof ThrownUsizeAndU8s)) {
    const list = mappedList<Comment, Span>(comments.all(), item => item.span);
    tree.comments.become(list);
    return [tree, comments];
  }
  const at = comments.error[0];
  const message = comments.error[1];
  const at2 = lineBreaksPosition(LineBreaks.Newlines, text, at);
  const mode = options.mode;
  let language: Bytes;
  switch (mode) {
    case Mode.Json:
      language = letters("JSON");
      break;
    case Mode.Jsonc:
      language = letters("JSONC");
      break;
    default:
      language = letters("JSON5");
      break;
  }
  throw new ThrownLanguagesSyntaxError(
    new SyntaxError(replaceOwned(message, letters("JSON5"), language), at2.line, (at2.column + 1) >>> 0),
  );
}

class ThrownUsizeAndU8s {
  constructor(readonly error: [usize, Bytes]) {}
}
