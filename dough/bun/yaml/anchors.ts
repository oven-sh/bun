import { latin1, u64 } from "dough";
import { EArray, EObject, EString, Expr, Property } from "../ast/expr.ts";
import { isSame, isText } from "../rust/bytes.ts";
import { Ref, listAt } from "../rust/core.ts";
import { CyclicAliases } from "./positions.ts";
import type { Indent, Line, Pos } from "./positions.ts";
import { ParseError, StringRange } from "./strings.ts";
import { NodeTagKind, Token, TokenDataKind, yamlMergeKeyExprEql, yamlMergeKeyExprHash } from "./nodes.ts";
import type { NodeTag } from "./nodes.ts";
import { Parser } from "./documents.ts";
import { ThrownParseError, attemptParseError } from "./strings.ts";

export class MappingProps implements Value {
  constructor(
    public list: Property[],
    readonly mergeIndex: Map<u64, u32[]>,
    public mergeIndexed: usize,
  ) {}

  static init(): MappingProps {
    return new MappingProps([], new Map<u64, u32[]>(), 0);
  }

  append(prop: Property): void {
    this.list.push(prop);
  }

  merge(mergeProps: Property[], budget: Ref<usize>): void {
    while (this.mergeIndexed < this.list.length) {
      const idx = this.mergeIndexed;
      const key = this.list[idx].key!;
      const hash: u64 = yamlMergeKeyExprHash(key);
      listAt(this.mergeIndex, hash).push(idx >>> 0);
      this.mergeIndexed++;
    }
    nextMergeProp: for (let i = mergeProps.length - 1; i >= 0; i--) {
      const mergeProp = mergeProps[i];
      const mergeKey = mergeProp.key!;
      const mergeHash: u64 = yamlMergeKeyExprHash(mergeKey);
      const candidates = this.mergeIndex.get(mergeHash);
      if (candidates !== undefined) {
        for (const existingIdx of candidates) {
          const existingKey = this.list[existingIdx].key!;
          if (yamlMergeKeyExprEql(existingKey, mergeKey)) continue nextMergeProp;
        }
      }
      if (budget.value < 1) throw new RangeError("Out of memory");
      budget.value = budget.value - 1;
      this.list.push(mergeProp);
      listAt(this.mergeIndex, mergeHash).push((this.list.length - 1) >>> 0);
      this.mergeIndexed = this.list.length;
    }
  }

  moveList(): Property[] {
    this.mergeIndex.clear();
    this.mergeIndexed = 0;
    const old = this.list;
    this.list = [];
    return old;
  }
}

export const MAPPING_PROPS_MAX_MERGED_PROPERTIES = 1024 * 1024;

/**
 * Appends `key: value` to `props`, expanding a `<<` merge key. A merge
 * cannot pull in a collection that is still being parsed (its properties
 * are not there yet).
 */
export function appendEntry(p: Parser, props: MappingProps, key: Expr, value: Expr): void {
  const data = key.data;
  const isMergeKey = data instanceof EString && isText(data.data, "<<");
  if (isMergeKey) {
    rejectOpenMergeSource(p, value);
    const data2 = value.data;
    if (data2 instanceof EObject) {
      const mergePropsBudget = new Ref<usize>(p.mergePropsBudget);
      props.merge(data2.properties, mergePropsBudget);
      p.mergePropsBudget = mergePropsBudget.value;
      return;
    }
    if (data2 instanceof EArray) {
      for (const item of data2.items) {
        const data3 = item.data;
        if (data3 instanceof EObject) {
          rejectOpenMergeSource(p, item);
          const mergePropsBudget = new Ref<usize>(p.mergePropsBudget);
          props.merge(data3.properties, mergePropsBudget);
          p.mergePropsBudget = mergePropsBudget.value;
        }
      }
      return;
    }
  }
  props.append(new Property(key, value));
}

function rejectOpenMergeSource(p: Parser, node: Expr): void {
  // An open collection is only reachable through a cyclic alias.
  if (!p.hasCyclicAlias || !isOpenCollection(p, node)) return;
  if (node.loc >= 0) {
    const start = node.loc;
    p.token.start = start;
  }
  throw new ThrownParseError(ParseError.CyclicMerge);
}

/**
 * A scanned `&name` property not yet bound to the node it annotates. Every
 * value ends in exactly one of `Parser::bind_anchor` (finished node) or
 * `Parser::parse_collection` (the collection it annotates), or is dropped on
 * an error path.
 */
export class PendingAnchor implements Value {
  constructor(
    readonly name: StringRange,
    readonly start: Pos,
    readonly line: Line,
    /** `stack_check.remaining()` where the annotated node begins. */
    readonly stackLeft: usize,
    /** `Parser::least_stack_left` as it was; see `Parser::close_anchor`. */
    readonly outerLeastStackLeft: usize,
  ) {}
}

/**
 * An anchored collection whose entries are being parsed: `node` is allocated
 * but still empty (see `parse_collection`). The anchor is not in
 * `Parser::anchors` until the node completes, so it is only found here by
 * aliases that would otherwise be unresolved — the cyclic ones.
 */
export class OpenCollection implements Value {
  constructor(
    readonly anchor: StringRange,
    readonly node: Expr,
  ) {}
}

/** A collection node's identity, for pointer comparison. */
export function collectionId(node: Expr): usize | null {
  const data = node.data;
  if (data instanceof EArray) return data.id;
  if (data instanceof EObject) return data.id;
  return null;
}

/** The `&name` at `self.token`. */
export function pendingAnchor(p: Parser, name: StringRange, stackLeft: usize): PendingAnchor {
  const { start, line } = p.token;
  const old = p.leastStackLeft;
  p.leastStackLeft = stackLeft;
  return new PendingAnchor(name, start, line, stackLeft, old);
}

/** The stack used since `anchor` was scanned. Every anchor must come here: outer ones count it. */
function closeAnchor(p: Parser, anchor: PendingAnchor): usize {
  const stack = Math.max(anchor.stackLeft - p.leastStackLeft, 0);
  p.leastStackLeft = Math.min(p.leastStackLeft, anchor.outerLeastStackLeft);
  return stack;
}

/** For an alias returned as it is: the anchors on the lines before it annotate nothing. */
export function dropAnchors(p: Parser, props: Own<NodeProperties>): void {
  for (const anchor of [props.hasAnchor, props.hasMappingAnchor]) if (anchor !== null) closeAnchor(p, anchor);
}

export function bindAnchor(p: Parser, anchor: PendingAnchor, node: Expr): void {
  const stack = closeAnchor(p, anchor);
  const result = p.anchors.set(latin1(anchor.name.sliceU8(p.input)), [node, stack]);
}

/**
 * Parses a collection node: it is allocated (empty) before `body` parses
 * its entries, which are then moved into it. A node with an `anchor` sits
 * on `open_collections` meanwhile, so an alias to it from inside — a
 * cyclic alias, see `resolve_alias` — copies the same node the returned
 * `Expr` points at. The anchor itself is bound when the node completes,
 * as for any other node. `body` returning the payload rather than an
 * `Expr` is what guarantees every exit either fills the node or fails
 * the parse.
 */
export function parseCollectionObject(p: Parser, anchor: PendingAnchor | null, loc: i32, body: (a: Parser) => EObject): Expr {
  const slot = new EObject();
  const node = new Expr(slot, loc);
  if (anchor === null) {
    slot.become(body(p));
    return node;
  }
  p.openCollections.push(new OpenCollection(anchor.name, node));
  const result = attemptParseError(() => body(p));
  const found = p.openCollections.pop();
  const closed = found !== undefined ? found : null;
  if (result instanceof ThrownParseError) throw new ThrownParseError(result.error);
  slot.become(result);
  bindAnchor(p, anchor, node);
  return node;
}

/**
 * Parses a collection node: it is allocated (empty) before `body` parses
 * its entries, which are then moved into it. A node with an `anchor` sits
 * on `open_collections` meanwhile, so an alias to it from inside — a
 * cyclic alias, see `resolve_alias` — copies the same node the returned
 * `Expr` points at. The anchor itself is bound when the node completes,
 * as for any other node. `body` returning the payload rather than an
 * `Expr` is what guarantees every exit either fills the node or fails
 * the parse.
 */
export function parseCollectionArray(p: Parser, anchor: PendingAnchor | null, loc: i32, body: (a: Parser) => EArray): Expr {
  const slot = new EArray();
  const node = new Expr(slot, loc);
  if (anchor === null) {
    slot.become(body(p));
    return node;
  }
  p.openCollections.push(new OpenCollection(anchor.name, node));
  const result = attemptParseError(() => body(p));
  const found = p.openCollections.pop();
  const closed = found !== undefined ? found : null;
  if (result instanceof ThrownParseError) throw new ThrownParseError(result.error);
  slot.become(result);
  bindAnchor(p, anchor, node);
  return node;
}

/**
 * Anchors bind when their node completes, so a name found in `anchors`
 * resolves exactly as it would without cycle support. Only a name that
 * would otherwise be unresolved is looked up among the enclosing
 * collections still being parsed (innermost first): a cyclic alias.
 */
export function resolveAlias(p: Parser, name: StringRange): [Expr, usize] {
  if (p.written !== null) return [new Expr(false, -1), 0];
  const name2 = name.sliceU8(p.input);
  const anchored = p.anchors.get(latin1(name2));
  if (anchored !== undefined) return anchored;
  let node: OpenCollection | null = null;
  for (let i = p.openCollections.length - 1; i >= 0; i--) {
    const open = p.openCollections[i];
    if (isSame(open.anchor.sliceU8(p.input), name2)) {
      node = p.openCollections[i];
      break;
    }
  }
  if (node === null) throw new ThrownParseError(ParseError.UnresolvedAlias);
  const node2 = node.node;
  if (p.cyclicAliases === CyclicAliases.Reject) throw new ThrownParseError(ParseError.CyclicAlias);
  p.hasCyclicAlias = true;
  return [node2, 0];
}

/**
 * Whether `node` is a collection enclosing the current position, i.e.
 * its entries are not there yet.
 */
function isOpenCollection(p: Parser, node: Expr): boolean {
  const id = collectionId(node);
  if (id === null) return false;
  return p.openCollections.some(open => {
    const found = collectionId(open.node);
    return found !== null && found === id;
  });
}

export class NodeProperties implements Value {
  constructor(
    public hasAnchor: PendingAnchor | null,
    public hasTag: Token | null,
    public hasMappingAnchor: PendingAnchor | null,
    public hasMappingTag: Token | null,
  ) {}

  static initial(): NodeProperties {
    return new NodeProperties(null, null, null, null);
  }

  hasAnchorOrTag(): boolean {
    return this.hasAnchor !== null || this.hasTag !== null;
  }

  setAnchor(anchor: PendingAnchor): void {
    const old = this.hasAnchor;
    this.hasAnchor = null;
    if (old !== null) {
      if (old.line === anchor.line || this.hasMappingAnchor !== null) throw new ThrownParseError(ParseError.MultipleAnchors);
      this.hasMappingAnchor = old;
    }
    this.hasAnchor = anchor;
  }

  anchorLine(): Line | null {
    const it = this.hasAnchor;
    return it !== null ? it.line : null;
  }

  /**
   * The anchor annotating a flow collection that starts on `line`
   * regardless of whether the collection turns out to be an implicit key.
   * An anchor on an earlier line stays pending: it is the collection's
   * only if no `:` follows, else the block mapping's, so it is bound once
   * that is known (an alias to it inside the collection stays unresolved).
   */
  takeFlowNodeAnchor(line: Line): PendingAnchor | null {
    let it2: PendingAnchor | null;
    const it = this.hasAnchor;
    if (it !== null && it.line === line) {
      const old = this.hasAnchor;
      this.hasAnchor = null;
      it2 = old;
    } else {
      it2 = null;
    }
    return it2;
  }

  /**
   * `take_implicit_key_anchors` for a key that cannot have an anchor of its
   * own left here: an alias ([104]), or a flow collection whose anchor
   * went to `take_flow_node_anchor`.
   */
  takeBlockMappingAnchor(implicitKeyLine: Line): PendingAnchor | null {
    const anchors = this.takeImplicitKeyAnchors(implicitKeyLine);
    return anchors.mappingAnchor;
  }

  /**
   * Splits the pending anchors between an implicit key on
   * `implicit_key_line` and the block mapping it starts.
   */
  takeImplicitKeyAnchors(implicitKeyLine: Line): ImplicitKeyAnchors {
    const old = this.hasMappingAnchor;
    this.hasMappingAnchor = null;
    if (old !== null) {
      // Two anchors recorded: the outer anchors the [200] block
      // collection; the inner anchors the implicit first key. The key's
      // c-ns-properties are in BLOCK-KEY context (s-separate-in-line),
      // so the inner anchor must share the key's line.
      const inner = this.hasAnchor;
      this.hasAnchor = null;
      if (inner !== null && inner.line !== implicitKeyLine) throw new ThrownParseError(ParseError.MultipleAnchors);
      return new ImplicitKeyAnchors(inner, old);
    }
    const old2 = this.hasAnchor;
    this.hasAnchor = null;
    if (old2 !== null) {
      // might be the anchor for the key, or anchor for the mapping
      if (old2.line === implicitKeyLine) return new ImplicitKeyAnchors(old2, null);
      return new ImplicitKeyAnchors(null, old2);
    }
    return new ImplicitKeyAnchors(null, null);
  }

  setTag(tagToken: Own<Token>): void {
    const previousTag = this.hasTag;
    if (previousTag !== null) {
      if (previousTag.line === tagToken.line) throw new ThrownParseError(ParseError.MultipleTags);
      this.hasMappingTag = previousTag.copy();
    }
    this.hasTag = tagToken;
  }

  tag(): NodeTag {
    let it2: NodeTag;
    const it = this.hasTag;
    found2: {
      if (it !== null) {
        const data = it.data;
        const found = data.kind === TokenDataKind.Tag ? data.value : null;
        if (found !== null) {
          it2 = found;
          break found2;
        }
      }
      it2 = { kind: NodeTagKind.None };
    }
    return it2;
  }

  tagLine(): Line | null {
    const it = this.hasTag;
    return it !== null ? it.line : null;
  }

  takeTag(): NodeTag {
    const t: NodeTag = this.tag();
    this.hasTag = null;
    return t;
  }
}

class ImplicitKeyAnchors implements Value {
  constructor(
    readonly keyAnchor: PendingAnchor | null,
    readonly mappingAnchor: PendingAnchor | null,
  ) {}
}

export class ParseNodeOptions implements Value {
  constructor(
    readonly currentMappingIndent: Indent | null,
    readonly explicitMappingKey: boolean,
    /**
     * [139] ns-flow-seq-entry may be a [150] ns-flow-pair, so a JSON-style
     * node followed by an adjacent `:` is a key. Set by parse_flow_sequence;
     * flow-mapping values are plain ns-flow-node and must not become a pair.
     */
    readonly flowPairAllowed: boolean,
    readonly scannedTag: Token | null,
    readonly scannedAnchor: PendingAnchor | null,
  ) {}

  static initial(): ParseNodeOptions {
    return new ParseNodeOptions(null, false, false, null, null);
  }
}

export class ScanOptions implements Value {
  constructor(
    /** Used by compact sequences. We need to add the parent indentation */
    readonly additionalParentIndent: Indent | null,
    /** If a scalar is scanned, this tag might be used. */
    readonly tag: NodeTag,
    /**
     * The scanner only counts indentation after a newline (or in compact
     * collections). First scan needs to count indentation.
     */
    readonly firstScan: boolean,
    readonly outsideContext: boolean,
  ) {}

  static initial(): ScanOptions {
    return new ScanOptions(null, { kind: NodeTagKind.None }, false, false);
  }
}

export const enum Escape {
  X = 2,
  LowerU = 4,
  UpperU = 8,
}
