import { Vec8, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { unreachable } from "../rust/core.ts";
import type { Pos } from "./positions.ts";
import { Parser, WhitespaceKind } from "./documents.ts";
import type { Whitespace } from "./documents.ts";

export const enum ParseError {
  OutOfMemory,
  UnexpectedToken,
  UnexpectedEof,
  InvalidDirective,
  UnexpectedCharacter,
  TabIndentation,
  UnresolvedTagHandle,
  UnresolvedAlias,
  MultilineImplicitKey,
  MultipleAnchors,
  MultipleTags,
  UnexpectedDocumentStart,
  UnexpectedDocumentEnd,
  MultipleYamlDirectives,
  StackOverflow,
  ExcessiveAliasing,
  CyclicAlias,
  CyclicMerge,
}

export class StringRange implements Value {
  constructor(
    readonly off: Pos,
    readonly end: Pos,
  ) {}

  isEmpty(): boolean {
    return this.off === this.end;
  }

  len(): usize {
    return this.end - this.off;
  }

  sliceU8(input: Bytes): Bytes {
    return input.subarray(this.off, this.end);
  }
}

export class StringRangeStart implements Value {
  constructor(readonly off: Pos) {}

  end(end: Pos): StringRange {
    return new StringRange(this.off, end);
  }
}

export const enum YamlStringKind {
  Range,
  List,
}
export type YamlString =
  { readonly kind: YamlStringKind.Range; value: StringRange } | { readonly kind: YamlStringKind.List; readonly value: Vec8 };

export function copyYamlString(x: YamlString): YamlString {
  switch (x.kind) {
    case YamlStringKind.Range:
      return { kind: YamlStringKind.Range, value: x.value };
    case YamlStringKind.List:
      return { kind: YamlStringKind.List, value: x.value.copy() };
  }
}

export function yamlStringLen(yamlString: YamlString): usize {
  if (yamlString.kind === YamlStringKind.Range) {
    const range = yamlString.value;
    return range.len();
  }
  const list = yamlString.value;
  return list.length;
}

export class StringBuilder implements Value {
  constructor(
    readonly input: Bytes,
    public whitespaceBuf: Whitespace[],
    public str: YamlString,
  ) {}

  appendSource(unit: u8, pos: Pos): void {
    this.drainWhitespace();
    if (this.input[pos] !== unit) unreachable();
    const str = this.str;
    if (str.kind === YamlStringKind.Range) {
      if (str.value.isEmpty()) {
        str.value = new StringRange(pos, str.value.end);
        str.value = new StringRange(str.value.off, pos);
      }
      str.value = new StringRange(str.value.off, pos + 1);
    } else {
      const list = str.value;
      list.push(unit);
    }
  }

  /** What follows on the last unit that has been appended */
  appendMoreSource(from: Pos, to: Pos): void {
    const str = this.str;
    if (str.kind === YamlStringKind.Range) str.value = new StringRange(str.value.off, to);
    else str.value.add(this.input.subarray(from, to));
  }

  drainWhitespace(): void {
    "use inline";
    if (this.whitespaceBuf.length > 0) this.drainSomeWhitespace();
  }

  private drainSomeWhitespace(): void {
    const buf = this.whitespaceBuf;
    this.whitespaceBuf = [];
    const input = this.input;
    for (const ws of buf) {
      if (ws.kind === WhitespaceKind.Source) {
        const { pos, unit } = ws;
        if (input[pos] !== unit) unreachable();
        const str = this.str;
        if (str.kind === YamlStringKind.Range) {
          if (str.value.isEmpty()) {
            str.value = new StringRange(pos, str.value.end);
            str.value = new StringRange(str.value.off, pos);
          }
          str.value = new StringRange(str.value.off, pos + 1);
        } else {
          const list = str.value;
          list.push(unit);
        }
      } else {
        const unit2 = ws.value;
        const str = this.str;
        if (str.kind === YamlStringKind.Range) {
          const list = new Vec8(str.value.len() + 1);
          list.add(str.value.sliceU8(input));
          list.push(unit2);
          this.str = { kind: YamlStringKind.List, value: list };
        } else {
          const list = str.value;
          list.push(unit2);
        }
      }
    }
    const buf2 = buf;
    buf2.length = 0;
    this.whitespaceBuf = buf2;
  }

  /** Discards pending (not yet drained) whitespace. */
  clearWhitespace(): void {
    this.whitespaceBuf.length = 0;
  }

  appendSourceWhitespace(unit: u8, pos: Pos): void {
    this.whitespaceBuf.push({ kind: WhitespaceKind.Source, unit, pos });
  }

  appendWhitespace(unit: u8): void {
    this.whitespaceBuf.push({ kind: WhitespaceKind.New, value: unit });
  }

  appendWhitespaceNTimes(unit: u8, n: usize): void {
    for (let i = 0; i < n; i++) this.whitespaceBuf.push({ kind: WhitespaceKind.New, value: unit });
  }

  appendExpectedSourceSlice(off: Pos, end: Pos, expected: Uint8Array): void {
    this.drainWhitespace();
    const input = this.input;
    if (!isSame(input.subarray(off, end), expected)) unreachable();
    const str = this.str;
    if (str.kind === YamlStringKind.Range) {
      if (str.value.isEmpty()) {
        str.value = new StringRange(off, str.value.end);
        str.value = new StringRange(str.value.off, off);
      }
      str.value = new StringRange(str.value.off, end);
    } else {
      const list = str.value;
      list.add(input.subarray(off, end));
    }
  }

  len(): usize {
    return yamlStringLen(this.str);
  }

  /** Returns the built string and hands the whitespace buffer back to the parser. */
  done(this: Own<StringBuilder>, parser: Parser): YamlString {
    this.whitespaceBuf.length = 0;
    const old = this.whitespaceBuf;
    this.whitespaceBuf = [];
    parser.whitespaceBuf = old;
    return this.str;
  }
}

export class ThrownParseError {
  constructor(readonly error: ParseError) {}
}

export function attemptParseError<T>(run: () => T): T | ThrownParseError {
  try {
    return run();
  } catch (e) {
    if (e instanceof ThrownParseError) return e;
    throw e;
  }
}
