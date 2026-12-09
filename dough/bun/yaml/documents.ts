import { ch, latin1 } from "dough";
import { EArray, Expr } from "../ast/expr.ts";
import { Log } from "../ast/log.ts";
import { startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { USIZE_MAX } from "../rust/core.ts";
import { Context, CyclicAliases, SourceToken, bomLen } from "./positions.ts";
import type { Indent, Line, Pos } from "./positions.ts";
import { ParseError } from "./strings.ts";
import { Directive, Document, NodeTagKind, Stream, Token, TokenDataKind, TokenInit } from "./nodes.ts";
import { parseResultErrorAddToLog, parseResultErrorFromParseError } from "./errors.ts";
import { MAPPING_PROPS_MAX_MERGED_PROPERTIES, OpenCollection, ParseNodeOptions, ScanOptions } from "./anchors.ts";
import { parseNode } from "./node.ts";
import { scan } from "./scan.ts";
import {
  isChar,
  isSWhiteAt,
  parserIsNsChar,
  parserIsNsTagChar,
  parserIsSWhite,
  skipNsChars,
  skipNsUriChars,
  skipSWhite,
  stringRange,
  trySkipChar,
  trySkipNsChars,
  trySkipNsDecDigits,
  trySkipNsWordChars,
  trySkipSWhite,
  trySkipToNewLine,
} from "./skip.ts";
import { ThrownParseError, attemptParseError } from "./strings.ts";

export const enum WhitespaceKind {
  Source,
  New,
}
export type Whitespace =
  | { readonly kind: WhitespaceKind.Source; readonly pos: Pos; readonly unit: u8 }
  | { readonly kind: WhitespaceKind.New; readonly value: u8 };

export class Parser implements Value {
  constructor(
    readonly input: Bytes,
    public pos: Pos,
    /**
     * Position of the first byte of the current line (one past the most
     * recently consumed `\n`/`\r`). Set in `newline()`.
     */
    public lineStartPos: Pos,
    public lineIndent: Indent,
    /**
     * A tab was seen between the line's s-indent (or post-indicator
     * additional_parent_indent position) and the current token's content.
     * [62]/[63] s-indent is spaces only; tab here is s-separate-in-line, valid
     * before [197] flow-in-block content but not before a [185] compact
     * construct or a sibling block entry. Reset on newline().
     */
    public tabAfterIndent: boolean,
    public line: Line,
    public token: Token,
    public context: Context,
    /** Of the innermost block collection. */
    public blockIndent: Indent | null,
    public explicitDocumentStartLine: Line | null,
    /** The node of each anchor and the stack it took to parse it; see `parse_node`. */
    readonly anchors: Map<string, [Expr, usize]>,
    /**
     * Anchored collections enclosing the current position, innermost last.
     * Pushed/popped only by `parse_collection`.
     */
    readonly openCollections: OpenCollection[],
    readonly cyclicAliases: CyclicAliases,
    /**
     * An alias in this document resolved to an enclosing collection, so the
     * graph has a cycle and `charge_alias_expansion` must watch for it.
     */
    public hasCyclicAlias: boolean,
    readonly tagHandles: Set<string>,
    /** Backing storage lent to `StringBuilder`; empty while a builder is live. */
    public whitespaceBuf: Whitespace[],
    /** Since the innermost `PendingAnchor` was scanned; an alias counts as its target's stack. */
    public leastStackLeft: usize,
    public mergePropsBudget: usize,
    public aliasExpansionBudget: usize,
    /** The tokens so far, for [`YAML::parse_as_written`]. */
    public written: SourceToken[] | null,
  ) {}
}

/**
 * Total number of nodes that may be reached through alias expansion in a
 * single document. Repeated merges of the same anchor (`<<: [*a, *a, ...]`)
 * charge the anchor's full subtree per occurrence even though merge keys
 * deduplicate, so this needs enough headroom for legitimate documents that
 * reuse a large anchor many times while still rejecting exponential
 * (billion-laughs style) expansion.
 */
const PARSER_MAX_ALIAS_EXPANSION = 16 * 1024 * 1024;

export function init(input: Bytes, cyclicAliases: CyclicAliases): Parser {
  // [206] l-document-prefix ::= c-byte-order-mark? l-comment*
  const start = bomLen(input);
  return new Parser(
    input,
    start,
    start,
    0,
    false,
    1,
    Token.eof(new TokenInit(0, 0, 1)),
    Context.BlockOut,
    null,
    null,
    new Map<string, [Expr, usize]>(),
    [],
    cyclicAliases,
    false,
    new Set<string>(),
    [],
    USIZE_MAX,
    MAPPING_PROPS_MAX_MERGED_PROPERTIES,
    PARSER_MAX_ALIAS_EXPANSION,
    null,
  );
}

export function unexpectedToken(): ParseError {
  return ParseError.UnexpectedToken;
}

export function parse(p: Parser): Stream {
  scan(p, new ScanOptions(null, { kind: NodeTagKind.None }, true, false));
  return parseStream(p);
}

function parseStream(p: Parser): Stream {
  const docs: Document[] = [];
  // we want one null document if eof, not zero documents.
  let first: boolean = true;
  for (;;) {
    let holds2 = first;
    if (!holds2) {
      let holds = false;
      const data = p.token.data;
      if (data.kind !== TokenDataKind.Eof) holds = true;
      holds2 = holds;
    }
    if (!holds2) break;
    first = false;
    const doc = parseDocument(p);
    docs.push(doc);
  }
  return new Stream(docs);
}

export function peek(p: Parser, n: usize): u8 {
  const pos = p.pos + n;
  if (pos < p.input.length) return p.input[pos];
  return 0;
}

export function inc(p: Parser, n: usize): void {
  p.pos = Math.min(p.pos + n, p.input.length);
}

export function newline(p: Parser): void {
  p.lineIndent = 0;
  p.tabAfterIndent = false;
  // Every caller is `newline(); inc(1);` with `pos` at the b-break byte.
  p.lineStartPos = p.pos + 1;
  p.line++;
}

export function tokenInit(p: Parser, start: Pos): TokenInit {
  return new TokenInit(start, p.lineIndent, p.line);
}

export function slice(p: Parser, off: Pos, end: Pos): View<Uint8Array> {
  return p.input.subarray(off, end);
}

export function remain(p: Parser): View<Uint8Array> {
  return p.input.subarray(p.pos);
}

export function remainStartsWith(p: Parser, cs: string): boolean {
  return startsWithText(remain(p), cs);
}

function parseDirective(p: Parser): Directive {
  if (p.token.indent !== 0) throw new ThrownParseError(ParseError.InvalidDirective);
  // yaml directive
  if (remainStartsWith(p, "YAML") && isSWhiteAt(p, 4)) {
    inc(p, 4);
    trySkipSWhite(p);
    trySkipNsDecDigits(p);
    trySkipChar(p, ch("."));
    trySkipNsDecDigits(p);
    // s-l-comments
    trySkipToNewLine(p);
    return Directive.Yaml;
  }
  // tag directive
  if (remainStartsWith(p, "TAG") && isSWhiteAt(p, 3)) {
    inc(p, 3);
    trySkipSWhite(p);
    trySkipChar(p, ch("!"));
    // primary tag handle
    if (parserIsSWhite(p)) {
      skipSWhite(p);
      parseDirectiveTagPrefix(p);
      trySkipToNewLine(p);
      return Directive.Other;
    }
    // secondary tag handle
    if (isChar(p, ch("!"))) {
      inc(p, 1);
      trySkipSWhite(p);
      parseDirectiveTagPrefix(p);
      trySkipToNewLine(p);
      return Directive.Other;
    }
    // named tag handle
    const range = stringRange(p);
    trySkipNsWordChars(p);
    const handle = range.end(p.pos);
    trySkipChar(p, ch("!"));
    trySkipSWhite(p);
    const result = p.tagHandles.add(latin1(handle.sliceU8(p.input)));
    parseDirectiveTagPrefix(p);
    trySkipToNewLine(p);
    return Directive.Other;
  }
  // reserved directive
  trySkipNsChars(p);
  skipSWhite(p);
  while (parserIsNsChar(p)) {
    skipNsChars(p);
    skipSWhite(p);
  }
  trySkipToNewLine(p);
  return Directive.Other;
}

function parseDirectiveTagPrefix(p: Parser): void {
  // local tag prefix
  if (isChar(p, ch("!"))) {
    inc(p, 1);
    skipNsUriChars(p);
    return;
  }
  // global tag prefix
  const charLen = parserIsNsTagChar(p);
  if (charLen !== null) {
    inc(p, charLen);
    skipNsUriChars(p);
    return;
  }
  throw new ThrownParseError(ParseError.InvalidDirective);
}

function parseDocument(p: Parser): Document {
  p.anchors.clear();
  p.hasCyclicAlias = false;
  p.tagHandles.clear();
  let hasDirectives: boolean = false;
  let hasYamlDirective: boolean = false;
  for (;;) {
    const data = p.token.data;
    if (data.kind !== TokenDataKind.Directive) break;
    const directive = parseDirective(p);
    if (directive === Directive.Yaml) {
      if (hasYamlDirective) throw new ThrownParseError(ParseError.MultipleYamlDirectives);
      hasYamlDirective = true;
    }
    hasDirectives = true;
    scan(p, ScanOptions.initial());
  }
  p.explicitDocumentStartLine = null;
  const data2 = p.token.data;
  if (data2.kind === TokenDataKind.DocumentStart) {
    p.explicitDocumentStartLine = p.token.line;
    scan(p, ScanOptions.initial());
  } else if (hasDirectives) {
    // if there's directives they must end with '---'
    throw new ThrownParseError(unexpectedToken());
  }
  const root = parseNode(p, ParseNodeOptions.initial());
  // If document_start it needs to create a new document.
  // If document_end, consume as many as possible. They should
  // not create new documents.
  const data3 = p.token.data;
  switch (data3.kind) {
    case TokenDataKind.Eof:
      break;
    case TokenDataKind.DocumentStart:
      break;
    case TokenDataKind.DocumentEnd: {
      let documentEndLine: Line = p.token.line;
      scan(p, ScanOptions.initial());
      // consume all bare documents
      for (;;) {
        const data4 = p.token.data;
        if (data4.kind !== TokenDataKind.DocumentEnd) break;
        documentEndLine = p.token.line;
        scan(p, ScanOptions.initial());
      }
      if (p.token.line === documentEndLine) {
        const data5 = p.token.data;
        if (data5.kind !== TokenDataKind.Eof) throw new ThrownParseError(unexpectedToken());
      }
      break;
    }
    default:
      throw new ThrownParseError(unexpectedToken());
  }
  return new Document(root);
}

export function parseYaml(source: Bytes, log: Log, cyclicAliases: CyclicAliases): Expr | null {
  const p = init(source, cyclicAliases);
  const stream = attemptParseError(() => parse(p));
  if (stream instanceof ThrownParseError) {
    parseResultErrorAddToLog(parseResultErrorFromParseError(stream.error, p), log);
    return null;
  }
  if (stream.docs.length === 1) return stream.docs[0].root;
  return new Expr(stream.docs.length === 0 ? null : new EArray(stream.docs.map(doc => doc.root)), -1);
}
