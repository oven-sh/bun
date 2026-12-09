"use on demand";
"use among threads";
import { type Bytes, cut, startsWithText } from "../../rust/bytes.ts";
import { type Aim, aim, aimed } from "../../rust/pointers.ts";
import { containsChar } from "../bun-core/string/immutable.ts";

/**
 * A syntax error in a file that isn't a script: the message, and the byte offset in the text, not counting a byte
 * order mark.
 */
export class SyntaxError implements Value {
  constructor(
    readonly first: Message,
    readonly second: u32,
  ) {}

  equals(syntaxError: SyntaxError): boolean {
    return this.first === syntaxError.first && this.second === syntaxError.second;
  }

  /** Converts the offset from one in `normalizeEndOfLine(original)` to one in `original`. */
  beforeNormalizingEndOfLine(original: Bytes): SyntaxError {
    "use cold";
    return new SyntaxError(this.first, BeforeNormalizing.new(original).originalOffsetOf(this.second));
  }

  static default(): SyntaxError {
    return new SyntaxError(Message.UnexpectedToken, 0);
  }
}

/**
 * Maps offsets in `normalizeEndOfLine(text)` back to offsets in `text`. Lookups in ascending order take a single
 * pass over the text in total.
 */
export class BeforeNormalizing implements Value {
  constructor(
    public original: Bytes,
    readonly hasCarriageReturns: boolean,
    /** The last offset that was looked up, and the matching offset in `original`. */
    public last: [usize, usize],
  ) {}

  static new(original: Bytes): BeforeNormalizing {
    "use inline";
    return new BeforeNormalizing(original, containsChar(original, 13), [0, 0]);
  }

  originalOffsetOf(this: Pinned<BeforeNormalizing>, normalizedOffset: u32): u32 {
    if (!this.hasCarriageReturns) return normalizedOffset;
    if (normalizedOffset < this.last[0]) this.last = [0, 0];
    const remaining = normalizedOffset - this.last[0];
    let remaining2: usize = remaining;
    let at: usize = this.last[1];
    while (remaining2 > 0 && at < this.original.length) {
      const starts = startsWithText(cut(this.original, at), "\r\n");
      at += starts ? 2 : 1;
      remaining2--;
    }
    this.last = [normalizedOffset - remaining2, at];
    return at >>> 0;
  }
}

export function rejectionNote(self: Aim<SyntaxError>, message: Message, offset: u32): void {
  "use cold";
  aim<SyntaxError>(self, new SyntaxError(message, offset));
}

/** The most recently recorded error. */
export function rejectionReason(self: Aim<SyntaxError>): SyntaxError {
  "use cold";
  return aimed<SyntaxError>(self);
}

/** An error message. */
export const enum Message {
  UnexpectedEnd,
  NestedTooDeeply,
  TooLarge,
  UnclosedBlock,
  UnclosedBracket,
  UnclosedComment,
  UnclosedInterpolation,
  UnclosedString,
  AtRuleWithoutName,
  NeitherDeclarationNorRule,
  PropertyWithoutName,
  RuleWithoutSelector,
  UnexpectedClosingBrace,
  UnexpectedColon,
  UnreadableAtRule,
  UnreadableValue,
  EmptyExtension,
  ExpectedClosingBracket,
  ExpectedClosingParenthesis,
  ExpectedDefinition,
  ExpectedDigit,
  ExpectedDirectiveLocation,
  ExpectedName,
  ExpectedOpeningBrace,
  ExpectedValue,
  InvalidEscapeSequence,
  InvalidNumber,
  UnexpectedCharacter,
  ExpectedComma,
  ExpectedEndOfFile,
  AttributeInEndTag,
  EndTagOfVoidElement,
  EndTagWithoutStartTag,
  ExpectedEndOfMustache,
  InvalidBlockParameters,
  InvalidDoctype,
  InvalidPath,
  InvalidTagName,
  MisplacedBlock,
  MisplacedMustache,
  SelfClosingEndTag,
  UnclosedElement,
  UnquotedValueWithMustache,
  UnsupportedMustache,
  WrongEndTag,
  WrongNameAtEndOfBlock,
  ChildrenNotAllowed,
  DeprecatedTagOption,
  DirectiveWithoutName,
  ElseIfInOneWord,
  EndTagOfClosedElement,
  ExpectedClosingBrace,
  ExpectedEndOfTag,
  ExpectedEquals,
  ExpectedOpeningParenthesis,
  ExpectedPattern,
  ExpectedWhiteSpace,
  InvalidCustomElementName,
  InvalidCustomElementOption,
  InvalidDebugTag,
  InvalidDeclarationTag,
  InvalidDirectiveValue,
  InvalidOptionValue,
  InvalidRenderTag,
  InvalidScriptContext,
  InvalidThis,
  MisplacedClause,
  MisplacedTag,
  MissingThis,
  NeedsEmbeddedFormatting,
  NotAtTopLevel,
  NotStaticOption,
  RepeatedAttribute,
  RepeatedClause,
  RepeatedElement,
  ReservedCustomElementName,
  ReservedScriptAttribute,
  ReservedWord,
  SequenceInConstTag,
  TypeScriptInJavaScript,
  UnexpectedEndOfBlock,
  UnknownBlock,
  UnknownOption,
  UnknownSvelteElement,
  UnknownTag,
  ValueOfModuleAttribute,
  CannotBeFormatted,
  ExpectedColon,
  InvalidDirective,
  InvalidTag,
  KeyOverSeveralLines,
  MisplacedComment,
  RepeatedProperty,
  TabAsIndentation,
  UnexpectedToken,
}

export function messageText(self: Message): string {
  switch (self) {
    case Message.UnexpectedEnd:
      return "Unexpected end of file";
    case Message.NestedTooDeeply:
      return "This file is nested too deeply";
    case Message.TooLarge:
      return "The file is too large";
    case Message.UnclosedBlock:
      return "Unclosed block";
    case Message.UnclosedBracket:
      return "Unclosed bracket";
    case Message.UnclosedComment:
      return "Unclosed comment";
    case Message.UnclosedInterpolation:
      return "Unclosed interpolation";
    case Message.UnclosedString:
      return "Unclosed string";
    case Message.AtRuleWithoutName:
      return 'Expected a name after "@"';
    case Message.NeitherDeclarationNorRule:
      return "Expected a declaration or a rule";
    case Message.PropertyWithoutName:
      return "Expected a property name";
    case Message.RuleWithoutSelector:
      return "Expected a selector";
    case Message.UnexpectedClosingBrace:
      return 'Unexpected "}"';
    case Message.UnexpectedColon:
      return 'Unexpected ":"';
    case Message.UnreadableAtRule:
      return "Invalid at-rule parameters";
    case Message.UnreadableValue:
      return "Invalid value";
    case Message.EmptyExtension:
      return "This extension is empty";
    case Message.ExpectedClosingBracket:
      return 'Expected "]"';
    case Message.ExpectedClosingParenthesis:
      return 'Expected ")"';
    case Message.ExpectedDefinition:
      return "Expected a definition";
    case Message.ExpectedDigit:
      return "Expected a digit";
    case Message.ExpectedDirectiveLocation:
      return "Expected a directive location";
    case Message.ExpectedName:
      return "Expected a name";
    case Message.ExpectedOpeningBrace:
      return 'Expected "{"';
    case Message.ExpectedValue:
      return "Expected a value";
    case Message.InvalidEscapeSequence:
      return "Invalid escape sequence";
    case Message.InvalidNumber:
      return "Invalid number";
    case Message.UnexpectedCharacter:
      return "Unexpected character";
    case Message.ExpectedComma:
      return 'Expected ","';
    case Message.ExpectedEndOfFile:
      return "Expected end of file";
    case Message.AttributeInEndTag:
      return "An end tag cannot have attributes";
    case Message.EndTagOfVoidElement:
      return "This element cannot have an end tag";
    case Message.EndTagWithoutStartTag:
      return "This end tag has no start tag";
    case Message.ExpectedEndOfMustache:
      return 'Expected "}}"';
    case Message.InvalidBlockParameters:
      return "Invalid block parameters";
    case Message.InvalidDoctype:
      return "Invalid doctype";
    case Message.InvalidPath:
      return '"..", "." and "this" can only be at the start of a path';
    case Message.InvalidTagName:
      return "Invalid element name";
    case Message.MisplacedBlock:
      return "A block can only be inside an element or another block";
    case Message.MisplacedMustache:
      return "A mustache is not allowed here";
    case Message.SelfClosingEndTag:
      return "An end tag cannot be self-closing";
    case Message.UnclosedElement:
      return "Unclosed element";
    case Message.UnquotedValueWithMustache:
      return "An attribute value that mixes text and a mustache needs quotes";
    case Message.UnsupportedMustache:
      return "Partials, decorators and raw blocks are not supported";
    case Message.WrongEndTag:
      return "This end tag does not match the open element";
    case Message.WrongNameAtEndOfBlock:
      return "This name does not match the open block";
    case Message.ChildrenNotAllowed:
      return "This element cannot have children";
    case Message.DeprecatedTagOption:
      return 'The "tag" option is called "customElement" now';
    case Message.DirectiveWithoutName:
      return 'Expected a name after ":"';
    case Message.ElseIfInOneWord:
      return '"elseif" is written "else if"';
    case Message.EndTagOfClosedElement:
      return "Another element has already closed the element this end tag is for";
    case Message.ExpectedClosingBrace:
      return 'Expected "}"';
    case Message.ExpectedEndOfTag:
      return 'Expected ">"';
    case Message.ExpectedEquals:
      return 'Expected "="';
    case Message.ExpectedOpeningParenthesis:
      return 'Expected "("';
    case Message.ExpectedPattern:
      return "Expected a name or a destructuring pattern";
    case Message.ExpectedWhiteSpace:
      return "Expected white space";
    case Message.InvalidCustomElementName:
      return "Invalid custom element name";
    case Message.InvalidCustomElementOption:
      return '"customElement" must be a string or an object';
    case Message.InvalidDebugTag:
      return "{@debug} takes names separated by commas";
    case Message.InvalidDeclarationTag:
      return 'Only "let" and "const" can be declared here';
    case Message.InvalidDirectiveValue:
      return "The value of a directive must be one expression in braces";
    case Message.InvalidOptionValue:
      return "Invalid value for this option";
    case Message.InvalidRenderTag:
      return "{@render} takes a function call";
    case Message.InvalidScriptContext:
      return '"context" can only be "module"';
    case Message.InvalidThis:
      return '"this" must be an expression in braces';
    case Message.MisplacedClause:
      return "This clause is not directly inside a block that can have it";
    case Message.MisplacedTag:
      return "A {@...} tag is not allowed here";
    case Message.MissingThis:
      return 'This element needs a "this" attribute with a value';
    case Message.NeedsEmbeddedFormatting:
      return 'Svelte cannot be formatted with embeddedLanguageFormatting set to "off"';
    case Message.NotAtTopLevel:
      return "This element must be at the top level of the component";
    case Message.NotStaticOption:
      return "<svelte:options> can only have plain attributes";
    case Message.RepeatedAttribute:
      return "An element can have this attribute only once";
    case Message.RepeatedClause:
      return "A block can have this clause only once";
    case Message.RepeatedElement:
      return "A component can have this element only once";
    case Message.ReservedCustomElementName:
      return "This custom element name is reserved";
    case Message.ReservedScriptAttribute:
      return "This attribute is reserved on <script>";
    case Message.ReservedWord:
      return "A reserved word cannot be a name here";
    case Message.SequenceInConstTag:
      return "A comma expression needs parentheses here";
    case Message.TypeScriptInJavaScript:
      return 'This is TypeScript, which needs <script lang="ts">';
    case Message.UnexpectedEndOfBlock:
      return "There is no open block to end here";
    case Message.UnknownBlock:
      return "There is no such {#...} block";
    case Message.UnknownOption:
      return "<svelte:options> has no such option";
    case Message.UnknownSvelteElement:
      return "There is no such <svelte:...> element";
    case Message.UnknownTag:
      return "There is no such {@...} tag";
    case Message.ValueOfModuleAttribute:
      return '"module" cannot have a value';
    case Message.CannotBeFormatted:
      return "This cannot be formatted";
    case Message.ExpectedColon:
      return 'Expected ":"';
    case Message.InvalidDirective:
      return "Invalid directive";
    case Message.InvalidTag:
      return "This tag cannot be resolved";
    case Message.KeyOverSeveralLines:
      return 'A key without "?" must be on one line';
    case Message.MisplacedComment:
      return "A comment is not allowed here";
    case Message.RepeatedProperty:
      return "A node can have at most one anchor and one tag";
    case Message.TabAsIndentation:
      return "Tabs cannot be used for indentation";
    default:
      return "Unexpected token";
  }
}

export class ThrownSyntaxErrorSyntaxError implements Value {
  constructor(readonly error: SyntaxError) {}
}
