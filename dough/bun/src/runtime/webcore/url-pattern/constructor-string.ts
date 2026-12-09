"use on demand";
import { NOTHING } from "../../../../rust/bytes.ts";
import { holdsFor, orderOf } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, int, letters } from "dough";
import { type CoreString, encodedSliceCharAt } from "../../../bun-core/string/index.ts";
import { ENCODED_SLICE_EMPTY, EncodedSlice } from "../../../model/core/string.ts";
import { checkTermination } from "../../../model/jsc/bindgen.ts";
import { compile } from "../../../model/runtime/webcore/url-pattern/component.ts";
import { EncodingKind } from "./canonicalize.ts";
import { type Component, matchesSpecialScheme } from "./component.ts";
import { OPTIONS_DEFAULT } from "./parser.ts";
import { Policy, TokenType, type TokenizerToken, tokenize } from "./tokenizer.ts";
import { Kind, ThrownPatternError, viaPatternError } from "../urlpattern.ts";

function stateCmp(self: State, other: State): int {
  "use inline";
  if (self.kind === StateKind.Hostname && other.kind === StateKind.Hostname) {
    const self0 = self.value;
    const arg10 = other.value;
    return orderOf(self0, arg10);
  }
  return orderOf(self.kind, other.kind);
}

/** In the order of a URL. */
const enum StateKind {
  Init,
  Protocol,
  Authority,
  Username,
  Password,
  /** With the IPv6 bracket depth. */
  Hostname,
  Port,
  Pathname,
  Search,
  Hash,
  Done,
}
type State =
  | { readonly kind: StateKind.Init }
  | { readonly kind: StateKind.Protocol }
  | { readonly kind: StateKind.Authority }
  | { readonly kind: StateKind.Username }
  | { readonly kind: StateKind.Password }
  | { readonly kind: StateKind.Hostname; readonly value: usize }
  | { readonly kind: StateKind.Port }
  | { readonly kind: StateKind.Pathname }
  | { readonly kind: StateKind.Search }
  | { readonly kind: StateKind.Hash }
  | { readonly kind: StateKind.Done };

class Parser implements Value {
  constructor(
    readonly input: EncodedSlice,
    readonly tokens: Inline<Pinned<Vec<TokenizerToken>>>,
    readonly result: Inline<Lasting<(EncodedSlice | null)[]>, 8>,
    public componentStart: usize,
    public tokenIndex: usize,
    public tokenIncrement: usize,
    public protocolMatchesSpecialScheme: boolean,
    public state: State,
  ) {}

  rewind(this: Pinned<Parser>): void {
    "use inline";
    this.tokenIndex = this.componentStart;
    this.tokenIncrement = 0;
  }

  rewindAndSetState(this: Pinned<Parser>, state: State): void {
    "use inline";
    this.rewind();
    this.state = state;
  }

  hasValue(this: Pinned<Parser>, tokenIndex: usize, character: u8): boolean {
    const value = this.tokens.room[tokenIndex].getValue();
    return Math.max(value[1] - value[0], 0) === 1 && encodedSliceCharAt(this.input, value[0]) === character;
  }

  /** <https://urlpattern.spec.whatwg.org/#is-a-non-special-pattern-char> */
  isCharAt(this: Pinned<Parser>, tokenIndex: usize, character: u8): boolean {
    const holds =
      tokenIndex < this.tokens.length &&
      holdsFor(this.tokens.room[tokenIndex], token =>
        holdsFor(token.kind, kind => kind === TokenType.Char || kind === TokenType.EscapedChar || kind === TokenType.InvalidChar),
      );
    return holds && this.hasValue(tokenIndex, character);
  }

  isChar(this: Pinned<Parser>, character: u8): boolean {
    return this.isCharAt(this.tokenIndex, character);
  }

  isSearchPrefix(this: Pinned<Parser>): boolean {
    if (this.isChar(ch("?"))) return true;
    if (!this.hasValue(this.tokenIndex, ch("?"))) return false;
    if (this.tokenIndex === 0) return true;
    const x = this.tokens.room[this.tokenIndex - 1].kind;
    return !(x === TokenType.Name || x === TokenType.Regexp || x === TokenType.Close || x === TokenType.Asterisk);
  }

  componentString(this: Pinned<Parser>): EncodedSlice {
    "use inline";
    return this.input.substringWithLen(this.tokens.room[this.componentStart].index, this.tokens.room[this.tokenIndex].index);
  }

  changeState(this: Pinned<Parser>, newState: State, skip: usize): void {
    const text: EncodedSlice | null = this.componentString();
    switch (this.state.kind) {
      case StateKind.Init:
      case StateKind.Authority:
      case StateKind.Done:
        break;
      case StateKind.Protocol:
        this.result[Kind.Protocol] = text;
        break;
      case StateKind.Username:
        this.result[Kind.Username] = text;
        break;
      case StateKind.Password:
        this.result[Kind.Password] = text;
        break;
      case StateKind.Hostname:
        this.result[Kind.Hostname] = text;
        break;
      case StateKind.Port:
        this.result[Kind.Port] = text;
        break;
      case StateKind.Pathname:
        this.result[Kind.Pathname] = text;
        break;
      case StateKind.Search:
        this.result[Kind.Search] = text;
        break;
      case StateKind.Hash:
        this.result[Kind.Hash] = text;
        break;
    }
    if (this.state.kind !== StateKind.Init && newState.kind !== StateKind.Done) {
      const passes = (skipped: State): boolean => stateCmp(this.state, skipped) < 0 && stateCmp(skipped, newState) < 0;
      if (passes({ kind: StateKind.Hostname, value: 0 }) && this.result[Kind.Hostname] === null)
        this.result[Kind.Hostname] = ENCODED_SLICE_EMPTY;
      if (passes({ kind: StateKind.Pathname })) {
        const isSpecial = this.protocolMatchesSpecialScheme;
        const pathname = EncodedSlice.latin1(isSpecial ? letters("/") : NOTHING);
        if (this.result[Kind.Pathname] === null) this.result[Kind.Pathname] = pathname;
      }
      if (passes({ kind: StateKind.Search }) && this.result[Kind.Search] === null) this.result[Kind.Search] = ENCODED_SLICE_EMPTY;
    }
    this.state = newState;
    this.tokenIndex += skip;
    this.componentStart = this.tokenIndex;
    this.tokenIncrement = 0;
  }

  endProtocol(this: Pinned<Parser>): void {
    // Unlike the spec, a `:` after what is no protocol pattern is passed over.
    let protocol: Component | ThrownPatternError;
    try {
      const room = pinned(new Vec<CoreString>(128));
      protocol = compile(this.componentString(), { kind: EncodingKind.Protocol }, OPTIONS_DEFAULT, room);
    } catch (e) {
      if (!(e instanceof ThrownPatternError)) throw e;
      protocol = e;
    }
    if (!!(protocol instanceof ThrownPatternError)) {
      checkTermination();
      return;
    }
    this.protocolMatchesSpecialScheme = matchesSpecialScheme(protocol.regExp);
    if (this.isCharAt(this.tokenIndex + 1, ch("/")) && this.isCharAt(this.tokenIndex + 2, ch("/"))) {
      this.changeState({ kind: StateKind.Authority }, 3);
    } else if (this.protocolMatchesSpecialScheme) {
      this.changeState({ kind: StateKind.Authority }, 1);
    } else {
      this.changeState({ kind: StateKind.Pathname }, 1);
    }
  }

  updateState(this: Pinned<Parser>): void {
    const state = this.state;
    arm: {
      switch (state.kind) {
        case StateKind.Init:
          if (this.isChar(ch(":"))) {
            this.rewindAndSetState({ kind: StateKind.Protocol });
            return;
          }
          break;
        case StateKind.Protocol:
          if (this.isChar(ch(":"))) {
            this.endProtocol();
            return;
          }
          break;
        case StateKind.Authority:
          if (this.isChar(ch("@"))) {
            this.rewindAndSetState({ kind: StateKind.Username });
            return;
          }
          if (this.isChar(ch("/")) || this.isSearchPrefix() || this.isChar(ch("#"))) {
            this.rewindAndSetState({ kind: StateKind.Hostname, value: 0 });
            return;
          }
          break;
        case StateKind.Username:
          if (this.isChar(ch(":"))) {
            this.changeState({ kind: StateKind.Password }, 1);
            return;
          }
          if (this.isChar(ch("@"))) break arm;
          break;
        case StateKind.Password:
          if (this.isChar(ch("@"))) break arm;
          break;
        case StateKind.Hostname: {
          const depth = state.value;
          if (this.isChar(ch("["))) {
            // Unlike the spec, a `]` that closes nothing is passed over.
            this.state = { kind: StateKind.Hostname, value: depth + 1 } as State;
            return;
          }
          if (state.value >= 1) {
            const depth = state.value;
            if (this.isChar(ch("]"))) {
              this.state = { kind: StateKind.Hostname, value: depth - 1 } as State;
              return;
            }
          }
          switch (state.value) {
            case 0:
              if (this.isChar(ch(":"))) {
                this.changeState({ kind: StateKind.Port }, 1);
                return;
              }
              break;
          }
          if (this.isChar(ch("/"))) {
            this.changeState({ kind: StateKind.Pathname }, 0);
            return;
          }
          if (this.isSearchPrefix()) {
            this.changeState({ kind: StateKind.Search }, 1);
            return;
          }
          if (this.isChar(ch("#"))) {
            this.changeState({ kind: StateKind.Hash }, 1);
            return;
          }
          break;
        }
        case StateKind.Port:
          if (this.isChar(ch("/"))) {
            this.changeState({ kind: StateKind.Pathname }, 0);
            return;
          }
          if (this.isSearchPrefix()) {
            this.changeState({ kind: StateKind.Search }, 1);
            return;
          }
          if (this.isChar(ch("#"))) {
            this.changeState({ kind: StateKind.Hash }, 1);
            return;
          }
          break;
        case StateKind.Pathname:
          if (this.isSearchPrefix()) {
            this.changeState({ kind: StateKind.Search }, 1);
            return;
          }
          if (this.isChar(ch("#"))) {
            this.changeState({ kind: StateKind.Hash }, 1);
            return;
          }
          break;
        case StateKind.Search:
          if (this.isChar(ch("#"))) {
            this.changeState({ kind: StateKind.Hash }, 1);
            return;
          }
          break;
      }
      return;
    }
    this.changeState({ kind: StateKind.Hostname, value: 0 }, 1);
  }
}

export function parse(input: EncodedSlice): Lasting<(EncodedSlice | null)[]> {
  const parser = pinned(
    new Parser(
      input,
      /* tokens */ new Vec<TokenizerToken>(1024),
      /* result */ [null, null, null, null, null, null, null, null],
      /* componentStart */ 0,
      /* tokenIndex */ 0,
      /* tokenIncrement */ 1,
      /* protocolMatchesSpecialScheme */ false,
      { kind: StateKind.Init },
    ),
  );
  viaPatternError(() => tokenize(input, Policy.Lenient, parser.tokens));
  let groupDepth: usize = 0;
  while (parser.state.kind !== StateKind.Done) {
    parser.tokenIncrement = 1;
    const kind = parser.tokens.room[parser.tokenIndex].kind;
    matched: {
      switch (kind) {
        case TokenType.End: {
          const state = parser.state as State;
          if (state.kind === StateKind.Init) {
            parser.rewind();
            if (parser.isChar(ch("#"))) parser.changeState({ kind: StateKind.Hash }, 1);
            else if (parser.isSearchPrefix()) parser.changeState({ kind: StateKind.Search }, 1);
            else parser.changeState({ kind: StateKind.Pathname }, 0);
          } else if (state.kind === StateKind.Authority) {
            parser.rewindAndSetState({ kind: StateKind.Hostname, value: 0 });
          } else {
            parser.changeState({ kind: StateKind.Done }, 0);
          }
          break matched;
        }
        case TokenType.Open:
          groupDepth++;
          break matched;
        case TokenType.Close:
          if (groupDepth > 0) {
            groupDepth--;
            parser.updateState();
            break matched;
          }
          break;
      }
      if (groupDepth > 0) break matched;
      parser.updateState();
    }
    parser.tokenIndex += parser.tokenIncrement;
  }
  if (parser.result[Kind.Hostname] !== null && parser.result[Kind.Port] === null) parser.result[Kind.Port] = ENCODED_SLICE_EMPTY;
  return parser.result.slice();
}
