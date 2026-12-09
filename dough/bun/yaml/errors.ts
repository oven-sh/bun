import { Log } from "../ast/log.ts";
import type { Pos } from "./positions.ts";
import { ParseError } from "./strings.ts";
import { Parser } from "./documents.ts";

export const enum ParseResultErrorKind {
  Oom,
  StackOverflow,
  UnexpectedEof,
  UnexpectedToken,
  UnexpectedCharacter,
  TabIndentation,
  InvalidDirective,
  UnresolvedTagHandle,
  UnresolvedAlias,
  MultilineImplicitKey,
  MultipleAnchors,
  MultipleTags,
  UnexpectedDocumentStart,
  UnexpectedDocumentEnd,
  MultipleYamlDirectives,
  ExcessiveAliasing,
  CyclicAlias,
  CyclicMerge,
}
export type ParseResultError =
  | { readonly kind: ParseResultErrorKind.Oom }
  | { readonly kind: ParseResultErrorKind.StackOverflow }
  | { readonly kind: ParseResultErrorKind.UnexpectedEof; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.UnexpectedToken; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.UnexpectedCharacter; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.TabIndentation; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.InvalidDirective; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.UnresolvedTagHandle; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.UnresolvedAlias; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.MultilineImplicitKey; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.MultipleAnchors; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.MultipleTags; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.UnexpectedDocumentStart; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.UnexpectedDocumentEnd; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.MultipleYamlDirectives; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.ExcessiveAliasing; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.CyclicAlias; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.CyclicMerge; readonly pos: Pos };

export function parseResultErrorAddToLog(parseResultError: ParseResultError, log: Log): void {
  switch (parseResultError.kind) {
    case ParseResultErrorKind.Oom:
      throw new RangeError("Out of memory");
    case ParseResultErrorKind.StackOverflow:
      throw new RangeError("Maximum call stack size exceeded.");
    case ParseResultErrorKind.UnexpectedEof: {
      const pos = parseResultError.pos;
      log.addError(pos, "Unexpected EOF");
      break;
    }
    case ParseResultErrorKind.UnexpectedToken: {
      const pos = parseResultError.pos;
      log.addError(pos, "Unexpected token");
      break;
    }
    case ParseResultErrorKind.UnexpectedCharacter: {
      const pos = parseResultError.pos;
      log.addError(pos, "Unexpected character");
      break;
    }
    case ParseResultErrorKind.TabIndentation: {
      const pos = parseResultError.pos;
      log.addError(pos, "Tab characters cannot be used as indentation");
      break;
    }
    case ParseResultErrorKind.InvalidDirective: {
      const pos = parseResultError.pos;
      log.addError(pos, "Invalid directive");
      break;
    }
    case ParseResultErrorKind.UnresolvedTagHandle: {
      const pos = parseResultError.pos;
      log.addError(pos, "Unresolved tag handle");
      break;
    }
    case ParseResultErrorKind.UnresolvedAlias: {
      const pos = parseResultError.pos;
      log.addError(pos, "Unresolved alias");
      break;
    }
    case ParseResultErrorKind.MultilineImplicitKey: {
      const pos = parseResultError.pos;
      log.addError(pos, "Multiline implicit key");
      break;
    }
    case ParseResultErrorKind.MultipleAnchors: {
      const pos = parseResultError.pos;
      log.addError(pos, "Multiple anchors");
      break;
    }
    case ParseResultErrorKind.MultipleTags: {
      const pos = parseResultError.pos;
      log.addError(pos, "Multiple tags");
      break;
    }
    case ParseResultErrorKind.UnexpectedDocumentStart: {
      const pos = parseResultError.pos;
      log.addError(pos, "Unexpected document start");
      break;
    }
    case ParseResultErrorKind.UnexpectedDocumentEnd: {
      const pos = parseResultError.pos;
      log.addError(pos, "Unexpected document end");
      break;
    }
    case ParseResultErrorKind.MultipleYamlDirectives: {
      const pos = parseResultError.pos;
      log.addError(pos, "Multiple YAML directives");
      break;
    }
    case ParseResultErrorKind.ExcessiveAliasing: {
      const pos = parseResultError.pos;
      log.addError(pos, "Excessive aliasing");
      break;
    }
    case ParseResultErrorKind.CyclicAlias: {
      const pos = parseResultError.pos;
      log.addError(pos, "Cyclic aliases are only supported by Bun.YAML.parse");
      break;
    }
    case ParseResultErrorKind.CyclicMerge: {
      const pos = parseResultError.pos;
      log.addError(pos, "Merge key cannot reference an enclosing node");
      break;
    }
  }
}

export function parseResultErrorFromParseError(err: ParseError, parser: Parser): ParseResultError {
  switch (err) {
    case ParseError.OutOfMemory:
      return { kind: ParseResultErrorKind.Oom };
    case ParseError.StackOverflow:
      return { kind: ParseResultErrorKind.StackOverflow };
    case ParseError.UnexpectedToken:
      return { kind: ParseResultErrorKind.UnexpectedToken, pos: parser.token.start };
    case ParseError.UnexpectedEof:
      return { kind: ParseResultErrorKind.UnexpectedEof, pos: parser.token.start };
    case ParseError.TabIndentation:
      return { kind: ParseResultErrorKind.TabIndentation, pos: parser.token.start };
    case ParseError.InvalidDirective:
      return { kind: ParseResultErrorKind.InvalidDirective, pos: parser.token.start };
    case ParseError.UnexpectedCharacter:
      if (parser.pos >= parser.input.length) return { kind: ParseResultErrorKind.UnexpectedEof, pos: parser.pos };
      return { kind: ParseResultErrorKind.UnexpectedCharacter, pos: parser.pos };
    case ParseError.UnresolvedTagHandle:
      return { kind: ParseResultErrorKind.UnresolvedTagHandle, pos: parser.pos };
    case ParseError.UnresolvedAlias:
      return { kind: ParseResultErrorKind.UnresolvedAlias, pos: parser.token.start };
    case ParseError.MultilineImplicitKey:
      return { kind: ParseResultErrorKind.MultilineImplicitKey, pos: parser.token.start };
    case ParseError.MultipleAnchors:
      return { kind: ParseResultErrorKind.MultipleAnchors, pos: parser.token.start };
    case ParseError.MultipleTags:
      return { kind: ParseResultErrorKind.MultipleTags, pos: parser.token.start };
    case ParseError.UnexpectedDocumentStart:
      return { kind: ParseResultErrorKind.UnexpectedDocumentStart, pos: parser.pos };
    case ParseError.UnexpectedDocumentEnd:
      return { kind: ParseResultErrorKind.UnexpectedDocumentEnd, pos: parser.pos };
    case ParseError.MultipleYamlDirectives:
      return { kind: ParseResultErrorKind.MultipleYamlDirectives, pos: parser.token.start };
    case ParseError.ExcessiveAliasing:
      return { kind: ParseResultErrorKind.ExcessiveAliasing, pos: parser.token.start };
    case ParseError.CyclicAlias:
      return { kind: ParseResultErrorKind.CyclicAlias, pos: parser.token.start };
    case ParseError.CyclicMerge:
      return { kind: ParseResultErrorKind.CyclicMerge, pos: parser.token.start };
  }
}
