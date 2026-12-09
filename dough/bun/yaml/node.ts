import { EArray, EObject, Expr } from "../ast/expr.ts";
import { remainingStack, unreachable } from "../rust/core.ts";
import { Context } from "./positions.ts";
import type { Indent, Line, Pos } from "./positions.ts";
import { ParseError } from "./strings.ts";
import { NodeTagKind, ScalarStyleKind, Token, TokenDataKind, TokenScalar, nodeScalarToExpr, nodeTagResolveNull } from "./nodes.ts";
import type { NodeTag, TokenData } from "./nodes.ts";
import { Parser, unexpectedToken } from "./documents.ts";
import {
  parseBlockExplicitKey,
  parseBlockMapping,
  parseBlockMappingEntries,
  parseBlockSequence,
  parseFlowMapping,
  parseFlowSequence,
} from "./collections.ts";
import {
  NodeProperties,
  ParseNodeOptions,
  PendingAnchor,
  ScanOptions,
  bindAnchor,
  collectionId,
  dropAnchors,
  parseCollectionObject,
  pendingAnchor,
  resolveAlias,
} from "./anchors.ts";
import { scan } from "./scan.ts";
import { ThrownParseError } from "./strings.ts";

/** Spec-level kind of the [185] s-l+block-indented call site. */
export const enum BlockIndentedKindKind {
  /** [186] `c-l-block-seq-entry`: c = BLOCK-IN. */
  SeqEntry,
  /** [190] `c-l-block-map-explicit-key`: c = BLOCK-OUT. */
  MapExplicitKey,
  /**
   * [191]/[194] block-map value: c = BLOCK-OUT. Carries the [149]
   * flow-pair gate for the first-value call reached from flow context.
   */
  MapValue,
}
export type BlockIndentedKind =
  | { readonly kind: BlockIndentedKindKind.SeqEntry }
  | { readonly kind: BlockIndentedKindKind.MapExplicitKey }
  | { readonly kind: BlockIndentedKindKind.MapValue; readonly flowPairAllowed: boolean };

/**
 * [185] `s-l+block-indented(n, c)` dispatch shared by the block-mapping
 * value (`:`), explicit key (`?`), and block-sequence item (`-`) paths.
 * The current token is the post-indicator token.
 *
 * Owns the property loop: anchor/tag tokens are consumed here so the
 * indent rules below re-run on what follows ([161] c-ns-properties may
 * stand alone as e-scalar when the next token belongs to the parent).
 * A second anchor or tag falls through to `_` so parse_node's
 * mapping-anchor split applies ([200] collection vs first-key).
 */
export function parseBlockIndented(p: Parser, n: Indent, indicatorLine: Line, indicatorStart: Pos, kind: BlockIndentedKind): Expr {
  let valueTag: Token | null = null;
  let valueAnchor: PendingAnchor | null = null;
  // The [196] indent dispatch below is block-semantics; in flow context
  // ([149]/[80] s-separate(n,FLOW-IN) = s-separate-lines, any indent on
  // a continuation line) it does not apply. Reached via the
  // implicit-pair fallthrough when `parse_block_mapping` is entered
  // from a flow-seq item (`["a":\nb]`).
  const inFlow = p.context === Context.FlowIn || p.context === Context.FlowKey;
  for (;;) {
    // [196] s-l+block-node(n) reaches content via [197] flow-in-block
    // (s-separate-lines(n+1)) or [200] block-collection. Either way a
    // token on a later line at indent ≤ n belongs to the parent —
    // properties collected so far attach to e-scalar per [161].
    // [201] seq-space: a nested block sequence may sit at indent n in
    // BLOCK-OUT, but needs n+1 in BLOCK-IN.
    if (!inFlow && p.token.line !== indicatorLine) {
      const data = p.token.data;
      const belongsToParent =
        data.kind === TokenDataKind.SequenceEntry && kind.kind !== BlockIndentedKindKind.SeqEntry
          ? p.token.indent < n
          : p.token.indent <= n;
      if (belongsToParent) {
        // The post-property re-scan baked `value_tag` into a plain
        // scalar's resolution (`ScanOptions.tag`); if that scalar
        // is now abandoned to the parent, rewind to its start and
        // re-scan tag-neutral so the sibling key resolves under
        // the default schema. Only plain single-line scalars are
        // tag-resolved at scan time; quoted/block scalars ignore
        // ScanOptions.tag (and their token.start is past the
        // opening indicator, so rewind would be wrong); multiline
        // plain scalars may have advanced parser state across
        // lines that a positional rewind cannot fully restore.
        if (valueTag !== null) {
          const data2 = p.token.data;
          if (data2.kind === TokenDataKind.Scalar && data2.value.style.kind === ScalarStyleKind.Plain && !data2.value.style.multiline) {
            p.pos = p.token.start;
            p.line = p.token.line;
            p.lineIndent = p.token.indent;
            // tab_after_indent is preserved: the original scan
            // recorded it for this token's leading whitespace,
            // and the re-scan (in_indent_position=false) won't
            // re-detect it since pos is already past the tab.
            scan(p, ScanOptions.initial());
          }
        }
        return propsToENode(p, valueTag, valueAnchor, indicatorStart);
      }
    }
    const data = p.token.data;
    if (data.kind === TokenDataKind.Anchor && valueAnchor === null) {
      const name = data.value;
      valueAnchor = pendingAnchor(p, name, remainingStack());
    } else if (data.kind === TokenDataKind.Tag && valueTag === null) {
      valueTag = p.token.copy();
    } else {
      if (
        (data.kind === TokenDataKind.SequenceEntry || data.kind === TokenDataKind.MappingKey) &&
        p.token.line === indicatorLine &&
        (p.token.indent <= n || p.tabAfterIndent)
      )
        throw new ThrownParseError(p.tabAfterIndent ? ParseError.TabIndentation : unexpectedToken());
      if (
        (data.kind === TokenDataKind.CollectEntry || data.kind === TokenDataKind.SequenceEnd) &&
        kind.kind === BlockIndentedKindKind.MapValue &&
        kind.flowPairAllowed &&
        (p.context === Context.FlowIn || p.context === Context.FlowKey)
      )
        return propsToENode(p, valueTag, valueAnchor, indicatorStart);
      return parseNode(p, new ParseNodeOptions(n, kind.kind === BlockIndentedKindKind.MapExplicitKey, false, valueTag, valueAnchor));
    }
    // recorded a property — re-dispatch on what follows
    const tag: NodeTag = valueTag !== null && valueTag.data.kind === TokenDataKind.Tag ? valueTag.data.value : { kind: NodeTagKind.None };
    scan(p, new ScanOptions(null, tag, false, false));
  }
}

/**
 * [161] e-scalar with a property's tag resolved and anchor registered.
 * Used by call-site property loops when the post-property token is not
 * content for this position.
 */
export function propsToENode(p: Parser, tag: Token | null, anchor: PendingAnchor | null, loc: i32): Expr {
  const resolvedTag: NodeTag = tag !== null && tag.data.kind === TokenDataKind.Tag ? tag.data.value : { kind: NodeTagKind.None };
  const eNode = nodeTagResolveNull(resolvedTag, loc);
  if (anchor !== null) bindAnchor(p, anchor, eNode);
  return eNode;
}

/**
 * Charges the budget for every node reachable from `root`, once per path
 * (a node shared by two aliases under `root` counts twice, as a consumer
 * expanding the tree would visit it twice). An edge back to a collection
 * on the current path — a cyclic alias — counts as a single reference.
 */
function chargeAliasExpansion(p: Parser, root: Expr): void {
  if (collectionId(root) === null) {
    chargeAliasNode(p);
    return;
  }
  // Only a document with a cyclic alias can lead the walk back to a
  // collection it is still inside of.
  let onPath: Set<usize> | null = p.hasCyclicAlias ? new Set<usize>() : null;
  const stack: Visit[] = [{ kind: VisitKind.Enter, value: root }];
  for (;;) {
    const visit = stack.pop();
    if (visit === undefined) break;
    let node: Expr;
    if (visit.kind === VisitKind.Enter) {
      const node2 = visit.value;
      node = node2;
    } else {
      const id = visit.value;
      if (onPath !== null) {
        const onPath2 = onPath;
        onPath2.delete(id);
      }
      continue;
    }
    chargeAliasNode(p);
    const id = collectionId(node);
    if (onPath !== null && id !== null) {
      const onPath2 = onPath;
      if (onPath2.has(id)) continue;
      const result = onPath2.add(id);
      stack.push({ kind: VisitKind.Exit, value: id });
    }
    const data = node.data;
    if (data instanceof EArray) {
      for (const x of data.items) stack.push({ kind: VisitKind.Enter, value: x });
    } else if (data instanceof EObject) {
      for (const prop of data.properties) {
        const key = prop.key;
        if (key !== null) stack.push({ kind: VisitKind.Enter, value: key });
        const value = prop.value;
        if (value !== null) stack.push({ kind: VisitKind.Enter, value });
      }
    }
  }
}

const enum VisitKind {
  Enter,
  Exit,
}
type Visit = { readonly kind: VisitKind.Enter; readonly value: Expr } | { readonly kind: VisitKind.Exit; readonly value: usize };

function chargeAliasNode(p: Parser): void {
  if (p.written !== null) return;
  if (p.aliasExpansionBudget < 1) throw new ThrownParseError(ParseError.ExcessiveAliasing);
  p.aliasExpansionBudget = p.aliasExpansionBudget - 1;
}

/** Walkers of the tree recurse through aliases, so an alias is charged its target's stack. */
export function parseNode(p: Parser, opts: Own<ParseNodeOptions>): Expr {
  const stackLeft = remainingStack();
  if (stackLeft === 0) throw new ThrownParseError(ParseError.StackOverflow);
  p.leastStackLeft = Math.min(p.leastStackLeft, stackLeft);
  // c-ns-properties
  const nodeProps = NodeProperties.initial();
  const tag = opts.scannedTag;
  if (tag !== null) nodeProps.setTag(tag);
  const anchor = opts.scannedAnchor;
  if (anchor !== null) nodeProps.setAnchor(anchor);
  // labeled-switch loop on `self.token.data`: loop and re-match with
  // the new token after scanning.
  let node: Expr;
  node2: for (;;) {
    const data = p.token.data;
    switch (data.kind) {
      case TokenDataKind.Eof:
      case TokenDataKind.DocumentStart:
      case TokenDataKind.DocumentEnd:
        node = new Expr(null, p.token.start);
        break node2;
      case TokenDataKind.Anchor: {
        const name = data.value;
        const name2 = name;
        nodeProps.setAnchor(pendingAnchor(p, name2, stackLeft));
        scan(p, new ScanOptions(null, nodeProps.tag(), false, false));
        continue;
      }
      case TokenDataKind.Tag: {
        const tag2 = data.value;
        const tag3: NodeTag = tag2;
        nodeProps.setTag(p.token.copy());
        scan(p, new ScanOptions(null, tag3, false, false));
        continue;
      }
      case TokenDataKind.Alias: {
        const alias = data.value;
        const alias2 = alias;
        const { start: aliasStart, indent: aliasIndent, line: aliasLine } = p.token;
        const aliasTabAfterIndent = p.tabAfterIndent;
        const anchor2 = nodeProps.hasAnchor;
        if (anchor2 !== null) if (anchor2.line === aliasLine) throw new ThrownParseError(unexpectedToken());
        const tag2 = nodeProps.hasTag;
        if (tag2 !== null) if (tag2.line === aliasLine) throw new ThrownParseError(unexpectedToken());
        let [copy, stack] = resolveAlias(p, alias2);
        if (stackLeft < stack) throw new ThrownParseError(ParseError.StackOverflow);
        const stackLeft2 = stackLeft - stack;
        if (stackLeft2 <= 0) throw new ThrownParseError(ParseError.StackOverflow);
        p.leastStackLeft = Math.min(stackLeft - stack, p.leastStackLeft);
        chargeAliasExpansion(p, copy);
        // update position from the anchor node to the alias node.
        copy = new Expr(copy.data, aliasStart);
        scan(p, ScanOptions.initial());
        const data2 = p.token.data;
        if (data2.kind === TokenDataKind.MappingValue) {
          if (p.token.indent < aliasIndent || (opts.explicitMappingKey && aliasLine !== p.token.line && p.token.indent <= aliasIndent)) {
            node = copy;
            break node2;
          }
          if (p.context === Context.FlowKey) {
            dropAnchors(p, nodeProps);
            return copy;
          }
          // [192] implicit key sits at s-indent(n) (spaces only).
          if (aliasTabAfterIndent && (p.context === Context.BlockOut || p.context === Context.BlockIn))
            throw new ThrownParseError(ParseError.TabIndentation);
          const currentMappingIndent = opts.currentMappingIndent;
          if (currentMappingIndent !== null) {
            if (currentMappingIndent === aliasIndent) {
              dropAnchors(p, nodeProps);
              return copy;
            }
          }
          // [154] ns-s-implicit-yaml-key uses s-separate-in-line
          // (same line only); [145] in flow-map uses s-separate
          // (spans lines, per yaml-test-suite 4MUZ etc.),
          // handled by the FlowKey return above.
          if (aliasLine !== p.token.line && !opts.explicitMappingKey) throw new ThrownParseError(ParseError.MultilineImplicitKey);
          // [147] flow-map value is ns-flow-node, not a pair.
          if (p.context === Context.FlowIn && !opts.flowPairAllowed) {
            dropAnchors(p, nodeProps);
            return copy;
          }
          const map = parseBlockMapping(
            p,
            nodeProps.takeBlockMappingAnchor(aliasLine),
            copy,
            aliasStart,
            aliasIndent,
            aliasLine,
            opts.flowPairAllowed,
          );
          return map;
        }
        node = copy;
        break node2;
      }
      case TokenDataKind.SequenceStart: {
        const { start: sequenceStart, indent: sequenceIndent, line: sequenceLine } = p.token;
        const sequenceTabAfterIndent = p.tabAfterIndent;
        const outerContext: Context = p.context;
        if (opts.flowPairAllowed && p.context === Context.FlowIn) p.context = Context.FlowKey;
        const seq = parseFlowSequence(p, nodeProps.takeFlowNodeAnchor(sequenceLine));
        p.context = outerContext;
        const data2 = p.token.data as TokenData;
        if (data2.kind === TokenDataKind.MappingValue) {
          if (
            p.token.indent < sequenceIndent ||
            (opts.explicitMappingKey && sequenceLine !== p.token.line && p.token.indent <= sequenceIndent)
          ) {
            node = seq;
            break node2;
          }
          if (p.context === Context.FlowKey) {
            node = seq;
            break node2;
          }
          // [192] implicit key sits at s-indent(n) (spaces only).
          if (sequenceTabAfterIndent && (p.context === Context.BlockOut || p.context === Context.BlockIn))
            throw new ThrownParseError(ParseError.TabIndentation);
          const currentMappingIndent = opts.currentMappingIndent;
          if (currentMappingIndent !== null) {
            if (currentMappingIndent === sequenceIndent) {
              node = seq;
              break node2;
            }
          }
          if (sequenceLine !== p.token.line && !opts.explicitMappingKey) throw new ThrownParseError(ParseError.MultilineImplicitKey);
          // [147] flow-map value is ns-flow-node, not a pair.
          if (p.context === Context.FlowIn && !opts.flowPairAllowed) {
            node = seq;
            break node2;
          }
          const map = parseBlockMapping(
            p,
            nodeProps.takeBlockMappingAnchor(sequenceLine),
            seq,
            sequenceStart,
            sequenceIndent,
            sequenceLine,
            opts.flowPairAllowed,
          );
          return map;
        }
        node = seq;
        break node2;
      }
      case TokenDataKind.CollectEntry:
      case TokenDataKind.SequenceEnd:
      case TokenDataKind.MappingEnd:
        if (nodeProps.hasAnchorOrTag()) {
          node = new Expr(null, p.pos);
          break node2;
        }
        throw new ThrownParseError(unexpectedToken());
      case TokenDataKind.SequenceEntry: {
        const anchorLine = nodeProps.anchorLine();
        if (anchorLine !== null) if (anchorLine === p.token.line) throw new ThrownParseError(unexpectedToken());
        const tagLine = nodeProps.tagLine();
        if (tagLine !== null) if (tagLine === p.token.line) throw new ThrownParseError(unexpectedToken());
        const old = nodeProps.hasAnchor;
        nodeProps.hasAnchor = null;
        node = parseBlockSequence(p, old);
        break node2;
      }
      case TokenDataKind.MappingStart: {
        const { start: mappingStart, indent: mappingIndent, line: mappingLine } = p.token;
        const mappingTabAfterIndent = p.tabAfterIndent;
        const outerContext: Context = p.context;
        if (opts.flowPairAllowed && p.context === Context.FlowIn) p.context = Context.FlowKey;
        const map = parseFlowMapping(p, nodeProps.takeFlowNodeAnchor(mappingLine));
        p.context = outerContext;
        const data2 = p.token.data as TokenData;
        if (data2.kind === TokenDataKind.MappingValue) {
          if (
            p.token.indent < mappingIndent ||
            (opts.explicitMappingKey && mappingLine !== p.token.line && p.token.indent <= mappingIndent)
          ) {
            node = map;
            break node2;
          }
          if (p.context === Context.FlowKey) {
            node = map;
            break node2;
          }
          // [192] implicit key sits at s-indent(n) (spaces only).
          if (mappingTabAfterIndent && (p.context === Context.BlockOut || p.context === Context.BlockIn))
            throw new ThrownParseError(ParseError.TabIndentation);
          const currentMappingIndent = opts.currentMappingIndent;
          if (currentMappingIndent !== null) {
            if (currentMappingIndent === mappingIndent) {
              node = map;
              break node2;
            }
          }
          if (mappingLine !== p.token.line && !opts.explicitMappingKey) throw new ThrownParseError(ParseError.MultilineImplicitKey);
          // [147] flow-map value is ns-flow-node, not a pair.
          if (p.context === Context.FlowIn && !opts.flowPairAllowed) {
            node = map;
            break node2;
          }
          const parentMap = parseBlockMapping(
            p,
            nodeProps.takeBlockMappingAnchor(mappingLine),
            map,
            mappingStart,
            mappingIndent,
            mappingLine,
            opts.flowPairAllowed,
          );
          node = parentMap;
          break node2;
        }
        node = map;
        break node2;
      }
      case TokenDataKind.MappingKey: {
        if (p.context === Context.FlowIn || p.context === Context.FlowKey) {
          // Only reachable when a flow `?` appears in a position
          // where ns-flow-pair is not allowed (e.g. as a flow-map
          // value, or after another `?`). Both parse_flow_mapping
          // and parse_flow_sequence intercept `?` themselves for
          // the legitimate paths.
          throw new ThrownParseError(unexpectedToken());
        }
        // [195] each `?` sits at s-indent(n) (spaces only).
        if (p.tabAfterIndent) throw new ThrownParseError(ParseError.TabIndentation);
        const { start: mappingStart, indent: mappingIndent, line: mappingLine } = p.token;
        // A subsequent key of the enclosing mapping, which takes
        // it from the `:`.
        if (opts.currentMappingIndent !== null && opts.currentMappingIndent === mappingIndent)
          return parseBlockExplicitKey(p, mappingStart, mappingIndent, mappingLine);
        // The first key of a new mapping. The mapping's node exists
        // before its key is parsed so the key may alias it.
        const flowPairAllowed = opts.flowPairAllowed;
        const old = nodeProps.hasAnchor;
        nodeProps.hasAnchor = null;
        node = parseCollectionObject(p, old, mappingStart, (p2: Parser): EObject => {
          const key = parseBlockExplicitKey(p2, mappingStart, mappingIndent, mappingLine);
          return parseBlockMappingEntries(p2, key, mappingIndent, mappingLine, flowPairAllowed);
        });
        break node2;
      }
      case TokenDataKind.MappingValue: {
        if (p.context === Context.FlowKey) {
          node = new Expr(null, p.token.start);
          break node2;
        }
        // [195] block `:` (e-node key) sits at s-indent(n) only.
        if (p.tabAfterIndent && p.context !== Context.FlowIn) throw new ThrownParseError(ParseError.TabIndentation);
        const currentMappingIndent = opts.currentMappingIndent;
        if (currentMappingIndent !== null) {
          if (currentMappingIndent === p.token.indent) {
            node = new Expr(null, p.token.start);
            break node2;
          }
        }
        // [200]/[193] split: a property on the `:` line is the
        // e-node key's (`!!str : x` → key ""); on a prior line
        // it is the [200] block-collection's. Only the key's tag
        // affects resolution.
        const colonLine = p.token.line;
        const found = nodeProps.tagLine();
        const keyTag: NodeTag = found !== null && found === colonLine ? nodeProps.takeTag() : { kind: NodeTagKind.None };
        const firstKey = nodeTagResolveNull(keyTag, p.token.start);
        const anchors = nodeProps.takeImplicitKeyAnchors(colonLine);
        const keyAnchor = anchors.keyAnchor;
        if (keyAnchor !== null) bindAnchor(p, keyAnchor, firstKey);
        const mapping = parseBlockMapping(
          p,
          anchors.mappingAnchor,
          firstKey,
          p.token.start,
          p.token.indent,
          colonLine,
          opts.flowPairAllowed,
        );
        node = mapping;
        break node2;
      }
      case TokenDataKind.Scalar: {
        const { start: scalarStart, indent: scalarIndent, line: scalarLine } = p.token;
        const scalarTabAfterIndent = p.tabAfterIndent;
        let scalar: TokenScalar;
        const old = p.token.data;
        p.token.data = { kind: TokenDataKind.Eof };
        if (old.kind === TokenDataKind.Scalar) {
          const s = old.value;
          scalar = s;
        } else {
          unreachable();
        }
        const canBeJsonKey = scalar.style.kind === ScalarStyleKind.Quoted && opts.flowPairAllowed;
        const outerContext: Context = p.context;
        if (canBeJsonKey && p.context === Context.FlowIn) p.context = Context.FlowKey;
        scan(p, new ScanOptions(null, nodeProps.tag(), false, true));
        p.context = outerContext;
        const data2 = p.token.data as TokenData;
        if (data2.kind === TokenDataKind.MappingValue) {
          // this might be the start of a new object with an implicit key
          if (p.token.indent < scalarIndent || (opts.explicitMappingKey && scalarLine !== p.token.line && p.token.indent <= scalarIndent)) {
            // `:` belongs to an outer construct (e.g. the
            // explicit-value indicator after `? - a` or
            // `? sky\n: blue`). This scalar is not a key.
            node = nodeScalarToExpr(scalar.data, scalarStart, p.input);
            break node2;
          }
          // [192] ns-l-block-map-implicit-entry: the key is at
          // s-indent(n) (spaces only). A tab between s-indent
          // and the key means it cannot be a sibling block-map
          // entry; in compact position ([185]) it cannot be the
          // compact mapping's first key either.
          if (scalarTabAfterIndent && (p.context === Context.BlockOut || p.context === Context.BlockIn))
            throw new ThrownParseError(ParseError.TabIndentation);
          const currentMappingIndent = opts.currentMappingIndent;
          if (currentMappingIndent !== null) {
            if (currentMappingIndent === scalarIndent) {
              // 3
              node = nodeScalarToExpr(scalar.data, scalarStart, p.input);
              break node2;
            }
          }
          if (p.context === Context.FlowKey) {
            // 1
            node = nodeScalarToExpr(scalar.data, scalarStart, p.input);
            break node2;
          }
          if (scalarLine !== p.token.line && !opts.explicitMappingKey) throw new ThrownParseError(ParseError.MultilineImplicitKey);
          // [147] flow-map value is ns-flow-node, not a pair.
          // Return the bare scalar; the leftover `:` reaches the
          // caller's [140] check. The cmi==scalar_indent path
          // above already handles the same-line case; this
          // covers the multiline-property case where they
          // diverge.
          if (p.context === Context.FlowIn && !opts.flowPairAllowed) {
            node = nodeScalarToExpr(scalar.data, scalarStart, p.input);
            break node2;
          }
          const implicitKey = nodeScalarToExpr(scalar.data, scalarStart, p.input);
          const anchors = nodeProps.takeImplicitKeyAnchors(scalarLine);
          const keyAnchor = anchors.keyAnchor;
          if (keyAnchor !== null) bindAnchor(p, keyAnchor, implicitKey);
          const mapping = parseBlockMapping(
            p,
            anchors.mappingAnchor,
            implicitKey,
            scalarStart,
            scalarIndent,
            scalarLine,
            opts.flowPairAllowed,
          );
          return mapping;
        }
        node = nodeScalarToExpr(scalar.data, scalarStart, p.input);
        break node2;
      }
      case TokenDataKind.Directive:
        throw new ThrownParseError(unexpectedToken());
      case TokenDataKind.Reserved:
        throw new ThrownParseError(unexpectedToken());
    }
  }
  // Whatever was not claimed above belongs to `node`.
  const tag2: NodeTag = nodeProps.tag();
  const { hasAnchor, hasMappingAnchor, hasMappingTag } = nodeProps;
  if (hasMappingAnchor !== null) {
    // for the error position
    p.token.start = hasMappingAnchor.start;
    throw new ThrownParseError(ParseError.MultipleAnchors);
  }
  if (hasMappingTag !== null) {
    p.token = hasMappingTag;
    throw new ThrownParseError(ParseError.MultipleTags);
  }
  const data = node.data;
  const resolved = data === null ? nodeTagResolveNull(tag2, node.loc) : node;
  if (hasAnchor !== null) bindAnchor(p, hasAnchor, resolved);
  return resolved;
}
