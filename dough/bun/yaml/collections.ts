import { EArray, EObject, Expr, Property } from "../ast/expr.ts";
import { remainingStack } from "../rust/core.ts";
import { Context } from "./positions.ts";
import type { Indent, Line, Pos } from "./positions.ts";
import { ParseError } from "./strings.ts";
import { NodeTagKind, Token, TokenDataKind } from "./nodes.ts";
import type { NodeTag } from "./nodes.ts";
import { Parser, unexpectedToken } from "./documents.ts";
import {
  MappingProps,
  ParseNodeOptions,
  PendingAnchor,
  ScanOptions,
  appendEntry,
  parseCollectionArray,
  parseCollectionObject,
  pendingAnchor,
} from "./anchors.ts";
import { BlockIndentedKindKind, parseBlockIndented, parseNode, propsToENode } from "./node.ts";
import { scan } from "./scan.ts";
import { ThrownParseError } from "./strings.ts";

/**
 * [142]/[143] Consume the `?` and parse the flow explicit-entry key.
 * Returns e-node `null` when nothing precedes `,` / `}` / `]` / `:`.
 * The caller (parse_flow_mapping / parse_flow_sequence) then handles the
 * optional `:` and value with its normal entry path.
 */
function parseFlowExplicitKey(p: Parser): Expr {
  const start = p.token.start;
  // The post-`?` scan stays in the enclosing flow-in context so a
  // `:`-prefixed plain scalar (`[? :b]`) tokenizes as ns-plain-first
  // per [126], not as `c-ns-flow-map-separate-value`.
  scan(p, ScanOptions.initial());
  const data = p.token.data;
  if (
    data.kind === TokenDataKind.MappingValue ||
    data.kind === TokenDataKind.CollectEntry ||
    data.kind === TokenDataKind.MappingEnd ||
    data.kind === TokenDataKind.SequenceEnd
  )
    return new Expr(null, start);
  // [143] the explicit key after `?` is ns-flow-map-implicit-entry,
  // whose own key is a ns-flow-yaml-node / c-flow-json-node — neither
  // admits another `?`.
  const data2 = p.token.data;
  if (data2.kind === TokenDataKind.MappingKey) throw new ThrownParseError(unexpectedToken());
  // Consume c-ns-properties here (still in flow-in) so the post-property
  // re-scan tokenizes `:b` as ns-plain-first per [126], same as the
  // first scan above. The FlowKey wrap is only for the content parse so
  // a JSON-style key early-returns at the trailing `:`.
  let scannedTag: Token | null = null;
  let scannedAnchor: PendingAnchor | null = null;
  for (;;) {
    const data3 = p.token.data;
    if (data3.kind === TokenDataKind.Anchor && scannedAnchor === null) {
      const name = data3.value;
      scannedAnchor = pendingAnchor(p, name, remainingStack());
    } else if (data3.kind === TokenDataKind.Tag && scannedTag === null) {
      scannedTag = p.token.copy();
    } else {
      break;
    }
    const tag: NodeTag =
      scannedTag !== null && scannedTag.data.kind === TokenDataKind.Tag ? scannedTag.data.value : { kind: NodeTagKind.None };
    scan(p, new ScanOptions(null, tag, false, false));
    const data4 = p.token.data;
    if (
      data4.kind === TokenDataKind.MappingValue ||
      data4.kind === TokenDataKind.CollectEntry ||
      data4.kind === TokenDataKind.MappingEnd ||
      data4.kind === TokenDataKind.SequenceEnd
    )
      return propsToENode(p, scannedTag, scannedAnchor, start);
  }
  const outerContext: Context = p.context;
  p.context = Context.FlowKey;
  const node = parseNode(p, new ParseNodeOptions(null, true, false, scannedTag, scannedAnchor));
  p.context = outerContext;
  return node;
}

export function parseFlowSequence(p: Parser, anchor: PendingAnchor | null): Expr {
  const sequenceStart = p.token.start;
  return parseCollectionArray(p, anchor, sequenceStart, parseFlowSequenceEntries);
}

function parseFlowSequenceEntries(p: Parser): EArray {
  const seq: Expr[] = [];
  // The scan after `]` is outside of `FlowIn`.
  const outerContext: Context = p.context;
  p.context = Context.FlowIn;
  try {
    scan(p, ScanOptions.initial());
    for (;;) {
      const data = p.token.data;
      if (data.kind === TokenDataKind.SequenceEnd) break;
      let item: Expr;
      const data2 = p.token.data;
      if (data2.kind === TokenDataKind.MappingKey) {
        // [150] ns-flow-pair ::= '?' s-separate ns-flow-map-explicit-entry
        const pairStart = p.token.start;
        const key = parseFlowExplicitKey(p);
        let value: Expr;
        const data3 = p.token.data;
        if (data3.kind === TokenDataKind.MappingValue) {
          scan(p, ScanOptions.initial());
          const data4 = p.token.data;
          if (data4.kind === TokenDataKind.CollectEntry || data4.kind === TokenDataKind.SequenceEnd) {
            value = new Expr(null, p.token.start);
          } else {
            value = parseNode(p, new ParseNodeOptions(p.token.indent, false, false, null, null));
          }
        } else {
          value = new Expr(null, p.token.start);
        }
        const props = MappingProps.init();
        appendEntry(p, props, key, value);
        item = new Expr(new EObject(props.moveList()), pairStart);
      } else {
        item = parseNode(p, new ParseNodeOptions(null, false, true, null, null));
      }
      seq.push(item);
      const data3 = p.token.data;
      if (data3.kind === TokenDataKind.SequenceEnd) break;
      const data4 = p.token.data;
      if (data4.kind !== TokenDataKind.CollectEntry) throw new ThrownParseError(unexpectedToken());
      scan(p, ScanOptions.initial());
    }
  } finally {
    p.context = outerContext;
  }
  scan(p, ScanOptions.initial());
  return new EArray(seq);
}

export function parseFlowMapping(p: Parser, anchor: PendingAnchor | null): Expr {
  const mappingStart = p.token.start;
  return parseCollectionObject(p, anchor, mappingStart, parseFlowMappingEntries);
}

function parseFlowMappingEntries(p: Parser): EObject {
  const props = MappingProps.init();
  // The scan after `}` is outside of `FlowIn`.
  const outerContext: Context = p.context;
  p.context = Context.FlowIn;
  try {
    scan(p, ScanOptions.initial());
    for (;;) {
      const data = p.token.data;
      if (data.kind === TokenDataKind.MappingEnd) break;
      // [142] `? …` and bare `:` are handled here so the key parse
      // never reaches parse_node's MappingKey arm (which routes
      // through block-mapping logic).
      let key: Expr;
      const data2 = p.token.data;
      if (data2.kind === TokenDataKind.MappingKey) {
        key = parseFlowExplicitKey(p);
      } else {
        const data3 = p.token.data;
        if (data3.kind === TokenDataKind.MappingValue) {
          key = new Expr(null, p.token.start);
        } else {
          const outerContext2: Context = p.context;
          p.context = Context.FlowKey;
          const node = parseNode(p, ParseNodeOptions.initial());
          p.context = outerContext2;
          key = node;
        }
      }
      const data3 = p.token.data;
      switch (data3.kind) {
        case TokenDataKind.CollectEntry: {
          const value = new Expr(null, p.token.start);
          props.append(new Property(key, value));
          scan(p, ScanOptions.initial());
          continue;
        }
        case TokenDataKind.MappingEnd: {
          const value = new Expr(null, p.token.start);
          props.append(new Property(key, value));
          continue;
        }
        case TokenDataKind.MappingValue:
          break;
        default:
          throw new ThrownParseError(unexpectedToken());
      }
      scan(p, ScanOptions.initial());
      const data4 = p.token.data;
      if (data4.kind === TokenDataKind.MappingEnd || data4.kind === TokenDataKind.CollectEntry) {
        const value = new Expr(null, p.token.start);
        props.append(new Property(key, value));
      } else {
        // [147] the value is ns-flow-node; threading the value's
        // own indent as current_mapping_indent makes the Scalar
        // arm's cmi==scalar_indent check return the bare scalar
        // instead of consuming a trailing `: …` as a nested
        // mapping (`{a: b: c}`).
        const value = parseNode(p, new ParseNodeOptions(p.token.indent, false, false, null, null));
        appendEntry(p, props, key, value);
      }
      // [140] ns-s-flow-map-entries: after an entry, only `,` or `}`.
      const data5 = p.token.data;
      if (data5.kind === TokenDataKind.CollectEntry) {
        scan(p, ScanOptions.initial());
      } else if (data5.kind !== TokenDataKind.MappingEnd) {
        throw new ThrownParseError(unexpectedToken());
      }
    }
  } finally {
    p.context = outerContext;
  }
  scan(p, ScanOptions.initial());
  return new EObject(props.moveList());
}

export function parseBlockSequence(p: Parser, anchor: PendingAnchor | null): Expr {
  const sequenceStart = p.token.start;
  return parseCollectionArray(p, anchor, sequenceStart, parseBlockSequenceEntries);
}

function parseBlockSequenceEntries(p: Parser): EArray {
  const sequenceIndent = p.token.indent;
  // [200] s-l+block-collection requires s-l-comments (a line break)
  // before l+block-sequence; same-line content after `---` can only be
  // a flow node via s-separate-in-line.
  const explicitDocumentStartLine = p.explicitDocumentStartLine;
  if (explicitDocumentStartLine !== null)
    if (p.token.line === explicitDocumentStartLine) throw new ThrownParseError(ParseError.UnexpectedToken);
  const outerBlockIndent: Indent | null = p.blockIndent;
  p.blockIndent = sequenceIndent;
  try {
    const seq: Expr[] = [];
    let prevLine: Line = 0;
    for (;;) {
      const data = p.token.data;
      if (data.kind !== TokenDataKind.SequenceEntry || p.token.indent !== sequenceIndent) break;
      // [184] each `-` sits at s-indent(n) (spaces only).
      if (p.tabAfterIndent) throw new ThrownParseError(ParseError.TabIndentation);
      const { line: entryLine, start: entryStart } = p.token;
      if (seq.length !== 0 && prevLine === entryLine) {
        // only the first entry can be another sequence entry on the same line
        break;
      }
      prevLine = entryLine;
      scan(p, new ScanOptions(sequenceIndent + 1, { kind: NodeTagKind.None }, false, false));
      const item = parseBlockIndented(p, sequenceIndent, entryLine, entryStart + 2, { kind: BlockIndentedKindKind.SeqEntry });
      seq.push(item);
    }
    return new EArray(seq);
  } finally {
    p.blockIndent = outerBlockIndent;
  }
}

/** [190] c-l-block-map-explicit-key. The current token is the `?`. */
export function parseBlockExplicitKey(p: Parser, mappingStart: Pos, mappingIndent: Indent, mappingLine: Line): Expr {
  const outerBlockIndent: Indent | null = p.blockIndent;
  p.blockIndent = mappingIndent;
  try {
    scan(p, new ScanOptions(mappingIndent + 1, { kind: NodeTagKind.None }, false, false));
    return parseBlockIndented(p, mappingIndent, mappingLine, mappingStart, { kind: BlockIndentedKindKind.MapExplicitKey });
  } finally {
    p.blockIndent = outerBlockIndent;
  }
}

/**
 * `anchor` is the [200] block collection's own anchor; an anchor on
 * `first_key` has already been bound by the caller.
 */
export function parseBlockMapping(
  p: Parser,
  anchor: PendingAnchor | null,
  firstKey: Expr,
  mappingStart: Pos,
  mappingIndent: Indent,
  mappingLine: Line,
  flowPairAllowed: boolean,
): Expr {
  return parseCollectionObject(p, anchor, mappingStart, (p2: Parser): EObject =>
    parseBlockMappingEntries(p2, firstKey, mappingIndent, mappingLine, flowPairAllowed),
  );
}

/** The current token is the one after `first_key`. */
export function parseBlockMappingEntries(
  p: Parser,
  firstKey: Expr,
  mappingIndent: Indent,
  mappingLine: Line,
  flowPairAllowed: boolean,
): EObject {
  const explicitDocumentStartLine = p.explicitDocumentStartLine;
  if (explicitDocumentStartLine !== null)
    if (mappingLine === explicitDocumentStartLine) throw new ThrownParseError(ParseError.UnexpectedToken);
  // `block_indent` drives scan()'s flow-context indent guard
  // (continuation lines in a flow collection must be at indent > the
  // enclosing block's). When reached via the implicit-pair path from a
  // flow collection (`["a": b]`), the key's column is not a block
  // boundary — setting it would reject `["a":\nb]` per [149]/[80].
  const outerBlockIndent: Indent | null = p.blockIndent;
  try {
    if (p.context !== Context.FlowIn && p.context !== Context.FlowKey) p.blockIndent = mappingIndent;
    const props = MappingProps.init();
    let firstEntryEndLine: Line = mappingLine;
    // get the first value
    const { start: mappingValueStart, line: mappingValueLine } = p.token;
    let value: Expr;
    const data = p.token.data;
    if (data.kind === TokenDataKind.MappingKey) {
      if (p.token.line === mappingLine) throw new ThrownParseError(unexpectedToken());
      value = new Expr(null, mappingValueStart);
    } else if (data.kind === TokenDataKind.MappingValue) {
      value2: {
        firstEntryEndLine = mappingValueLine;
        // [191] in block context, the `:` must be at exactly the `?` indent.
        if (
          mappingValueLine !== mappingLine &&
          p.context !== Context.FlowIn &&
          p.context !== Context.FlowKey &&
          (p.token.indent !== mappingIndent || p.tabAfterIndent)
        ) {
          if (p.token.indent < mappingIndent) {
            // [189] e-node: the `:` belongs to an outer construct.
            value = new Expr(null, mappingValueStart);
            break value2;
          }
          throw new ThrownParseError(p.tabAfterIndent ? ParseError.TabIndentation : unexpectedToken());
        }
        // [191] `- ` after an explicit `:` is a compact sequence, indented by column.
        const parentIndent = mappingValueLine !== mappingLine ? mappingIndent + 1 : null;
        scan(p, new ScanOptions(parentIndent, { kind: NodeTagKind.None }, false, false));
        value = parseBlockIndented(p, mappingIndent, mappingValueLine, mappingValueStart, {
          kind: BlockIndentedKindKind.MapValue,
          flowPairAllowed,
        });
        break value2;
      }
    } else {
      value = new Expr(null, mappingValueStart);
    }
    appendEntry(p, props, firstKey, value);
    if (p.context === Context.FlowIn) return new EObject(props.moveList());
    const outerContext: Context = p.context;
    p.context = Context.BlockIn;
    try {
      let previousLine: Line = firstEntryEndLine;
      for (;;) {
        const data2 = p.token.data;
        if (
          data2.kind === TokenDataKind.Eof ||
          data2.kind === TokenDataKind.DocumentStart ||
          data2.kind === TokenDataKind.DocumentEnd ||
          p.token.indent !== mappingIndent ||
          p.token.line === previousLine
        )
          break;
        // [192]/[195] each entry sits at s-indent(n) (spaces only).
        if (p.tabAfterIndent) throw new ThrownParseError(ParseError.TabIndentation);
        const keyLine = p.token.line;
        previousLine = keyLine;
        const data3 = p.token.data;
        const explicitKey = data3.kind === TokenDataKind.MappingKey;
        const key = parseNode(p, new ParseNodeOptions(mappingIndent, false, false, null, null));
        const data4 = p.token.data;
        if (data4.kind === TokenDataKind.Eof) {
          if (explicitKey) {
            const value2 = new Expr(null, p.pos);
            props.append(new Property(key, value2));
            continue;
          }
          throw new ThrownParseError(unexpectedToken());
        }
        if (data4.kind === TokenDataKind.MappingValue && explicitKey) {
          if (p.token.indent !== mappingIndent || p.tabAfterIndent) {
            if (p.token.indent < mappingIndent) {
              // [189] e-node: the `:` belongs to an outer construct.
              const value2 = new Expr(null, p.pos);
              props.append(new Property(key, value2));
              continue;
            }
            throw new ThrownParseError(p.tabAfterIndent ? ParseError.TabIndentation : unexpectedToken());
          }
        } else if (data4.kind === TokenDataKind.MappingValue) {
          if (keyLine !== p.token.line) throw new ThrownParseError(ParseError.MultilineImplicitKey);
        } else if (data4.kind !== TokenDataKind.MappingKey) {
          if (explicitKey) {
            // [189] no explicit value: the token is the next entry's key.
            const value2 = new Expr(null, p.pos);
            props.append(new Property(key, value2));
            continue;
          }
          throw new ThrownParseError(unexpectedToken());
        }
        const { line: mappingValueLine2, start: mappingValueStart2 } = p.token;
        // The next entry must start on a later line than the `:`.
        const data5 = p.token.data;
        if (data5.kind === TokenDataKind.MappingValue) previousLine = mappingValueLine2;
        let value2: Expr;
        const data6 = p.token.data;
        if (data6.kind === TokenDataKind.MappingKey) {
          if (p.token.line === keyLine) throw new ThrownParseError(unexpectedToken());
          value2 = new Expr(null, mappingValueStart2);
        } else {
          const parentIndent = mappingValueLine2 !== keyLine ? mappingIndent + 1 : null;
          scan(p, new ScanOptions(parentIndent, { kind: NodeTagKind.None }, false, false));
          value2 = parseBlockIndented(p, mappingIndent, mappingValueLine2, mappingValueStart2, {
            kind: BlockIndentedKindKind.MapValue,
            flowPairAllowed: false,
          });
        }
        appendEntry(p, props, key, value2);
      }
      return new EObject(props.moveList());
    } finally {
      p.context = outerContext;
    }
  } finally {
    p.blockIndent = outerBlockIndent;
  }
}
