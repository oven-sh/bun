"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut } from "../../../rust/bytes.ts";
import { pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { charAndSize } from "../../bun-core/string/index.ts";

export const enum ErrorKind {
  UnexpectedCharacter,
  UnknownEntity,
  DecimalEntityWithoutSemicolon,
  HexadecimalEntityWithoutSemicolon,
  UnclosedBlock,
  IcuWithoutClosingBrace,
  IcuWithoutOpeningBrace,
  SelfClosed,
  OpeningTagNotTerminated,
  EndTagOfVoidElement,
  UnexpectedClosingTag,
  UnexpectedClosingBlock,
  IncompleteBlock,
  LetWithoutValue,
  LetNotTerminated,
  IncompleteLet,
  /**
   * Not one of the parser's errors. Its `$EOF` is 0, so a NUL between tags ends the text, and Prettier drops
   * everything after it.
   */
  TextAfterNul,
  /** Not one of the parser's errors: Prettier itself fails on the parsed tree. */
  Other,
}

/** True for the lexer's errors, which are reported before the parser's. */
export function errorKindIsLexerError(self: ErrorKind): boolean {
  "use inline";
  if (
    self === ErrorKind.UnexpectedCharacter ||
    self === ErrorKind.UnknownEntity ||
    self === ErrorKind.DecimalEntityWithoutSemicolon ||
    self === ErrorKind.HexadecimalEntityWithoutSemicolon
  )
    return true;
  return false;
}

export class SyntaxError implements Value {
  constructor(
    /** The start of its span. */
    readonly at: u32,
    readonly kind: ErrorKind,
    /** The namespace of `name`, if that's an element's name. */
    readonly prefix: Bytes,
    /** The name quoted in the message. For a character, it's the text starting at that character. */
    readonly name: Bytes,
    /** `_isInExpansionForm()`, when it was thrown by the lexer. */
    readonly isInExpansionForm: boolean,
  ) {}

  static new(at: u32, kind: ErrorKind, name: Bytes): SyntaxError {
    return new SyntaxError(at, kind, /* prefix */ NOTHING, name, /* isInExpansionForm */ false);
  }

  /** `error.msg` */
  message(): Buf {
    const prefix = this.prefix;
    const name = prefix.length === 0 ? pinned(Buf.of(this.name)) : pinned(concat(letters(":"), prefix, letters(":"), this.name));
    let before: string;
    let after: string;
    switch (this.kind) {
      case ErrorKind.UnexpectedCharacter:
        before = 'Unexpected character "';
        after = '"';
        break;
      case ErrorKind.UnknownEntity:
        before = 'Unknown entity "';
        after = '" - use the "&#<decimal>;" or  "&#x<hex>;" syntax';
        break;
      case ErrorKind.DecimalEntityWithoutSemicolon:
        before = 'Unable to parse entity "';
        after = '" - decimal character reference entities must end with ";"';
        break;
      case ErrorKind.HexadecimalEntityWithoutSemicolon:
        before = 'Unable to parse entity "';
        after = '" - hexadecimal character reference entities must end with ";"';
        break;
      case ErrorKind.UnclosedBlock:
        before = 'Unclosed block "';
        after = '"';
        break;
      case ErrorKind.IcuWithoutClosingBrace:
        before = "Invalid ICU message. Missing '}'.";
        after = "";
        break;
      case ErrorKind.IcuWithoutOpeningBrace:
        before = "Invalid ICU message. Missing '{'.";
        after = "";
        break;
      case ErrorKind.SelfClosed:
        before = 'Only void, custom and foreign elements can be self closed "';
        after = '"';
        break;
      case ErrorKind.OpeningTagNotTerminated:
        before = 'Opening tag "';
        after = '" not terminated.';
        break;
      case ErrorKind.EndTagOfVoidElement:
        before = 'Void elements do not have end tags "';
        after = '"';
        break;
      case ErrorKind.UnexpectedClosingTag:
        before = 'Unexpected closing tag "';
        after =
          '". It may happen when the tag has already been closed by another tag. For more info see https://www.w3.org/TR/html5/syntax.html#closing-elements-that-have-implied-end-tags';
        break;
      case ErrorKind.UnexpectedClosingBlock:
        if (name.length === 0) {
          before =
            'Unexpected closing block. The block may have been closed earlier. If you meant to write the `}` character, you should use the "&#125;" HTML entity instead.';
          after = "";
          break;
        }
        before = "Unexpected closing block. The block may have been closed earlier. Did you forget to close the <";
        after = '> element? If you meant to write the `}` character, you should use the "&#125;" HTML entity instead.';
        break;
      case ErrorKind.IncompleteBlock:
        before = 'Incomplete block "';
        after = '". If you meant to write the @ character, you should use the "&#64;" HTML entity instead.';
        break;
      case ErrorKind.LetWithoutValue:
        before = 'Invalid @let declaration "';
        after = '". Declaration must have a value.';
        break;
      case ErrorKind.LetNotTerminated:
        before = 'Unterminated @let declaration "';
        after = '". Declaration must be terminated with a semicolon.';
        break;
      case ErrorKind.IncompleteLet:
        if (name.length === 0) {
          before = "Incomplete @let declaration. @let declarations must be written as `@let <name> = <value>;`";
          after = "";
          break;
        }
        before = 'Incomplete @let declaration "';
        after = '". @let declarations must be written as `@let <name> = <value>;`';
        break;
      case ErrorKind.TextAfterNul:
        before = "Unexpected NUL character";
        after = "";
        break;
      default:
        before = "Unexpected token";
        after = "";
        break;
    }
    const kind = this.kind;
    let name2: Bytes;
    if (kind === ErrorKind.UnexpectedCharacter && (name.length === 0 || (name.length >= 1 && name.room[0] === 0))) {
      name2 = letters("EOF");
    } else if (kind === ErrorKind.UnexpectedCharacter) {
      const text = name.bytes();
      const len = charAndSize(text, 0)[1];
      name2 = len <= text.length ? cut(text, 0, len) : text;
    } else if (kind === ErrorKind.IcuWithoutClosingBrace || kind === ErrorKind.IcuWithoutOpeningBrace || kind === ErrorKind.Other) {
      name2 = NOTHING;
    } else {
      const name3 = name.bytes();
      name2 = name3;
    }
    const hint = this.isInExpansionForm ? ' (Do you have an unescaped "{" in your template? Use "{{ \'{\' }}") to escape it.)' : "";
    return concat(bytesNear(before), name2, bytesNear(after), bytesNear(hint));
  }
}
