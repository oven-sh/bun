"use on demand";
"use among threads";
import { Buf, concat, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, endsWithText, kept } from "../../../rust/bytes.ts";
import { Ref, orderOf } from "../../../rust/core.ts";
import { ToRef } from "../../../rust/pointers.ts";
import { pinned } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { int, letters, u64 } from "dough";
import { orderUtf16 } from "../../bun-core/string/immutable.ts";
import { nodeFile } from "../ast/node.ts";
import type { Node } from "../ast/walk.ts";
import { type Dialect, dialectOf } from "../estree/index.ts";
import { NODE_TYPE_ALL, type NodeType, nodeTypeListensTo } from "../estree/schema.ts";
import { VNode } from "../estree/vnode.ts";
import { copied3U64 } from "../members.ts";
import { NODE_TAGS_ALL, NODE_TAGS_EMPTY, nodeTagsBitor } from "../rule.ts";
import { Analysis, alwaysMatches as compileAlwaysMatches, optimize, possibleTypes } from "./compile.ts";
import { Matcher } from "./matcher.ts";
import { parse } from "./parse.ts";
import { OpKind, type Program, type Run, typeSetContains, typeSetIntersection } from "./program.ts";
import type { Span } from "../span.ts";
import { init } from "../../model/core/util.ts";

/** Why a selector can't be used. */
export class LintSelectorError implements Value {
  constructor(readonly message: Bytes) {}

  static new(message: Pinned<Buf>): LintSelectorError {
    return new LintSelectorError(message.bytes());
  }

  /** `esquery`'s `RangeError`. There too, the depth at which it's thrown depends on the machine. */
  static tooDeep(): LintSelectorError {
    "use inline";
    return LintSelectorError.new(Buf.ofText("Maximum call stack size exceeded"));
  }

  /** `esquery.parse` returns `undefined`, which ESLint doesn't expect. */
  static empty(): LintSelectorError {
    "use inline";
    return LintSelectorError.new(Buf.ofText("Cannot read properties of undefined (reading 'type')"));
  }

  static unknownClass(name: Bytes): LintSelectorError {
    "use inline";
    return LintSelectorError.new(concat(letters("Unknown class name: "), name));
  }
}

/**
 * A node of the ESTree that ESLint's parser would produce for the file. No such tree exists: this is a `ast`
 * node plus which part of it is meant.
 */
export class EsNode implements Value {
  constructor(
    readonly node: VNode,
    readonly nodeType: NodeType,
    readonly dialect: Dialect,
  ) {}

  eq(other: EsNode): boolean {
    return this.node.equals(other.node);
  }

  /** `nodeType` must be `node`'s type. */
  static of(node: VNode, nodeType: NodeType): EsNode {
    "use inline";
    return new EsNode(node, nodeType, node.dialect());
  }

  /** ESTree's `range`, in bytes. */
  span(): Span {
    return this.node.span();
  }

  /**
   * Calls `visit` with each ESTree node that `node` produces, outer nodes before the ones inside them. Over all of a
   * file's nodes, that covers every ESTree node exactly once.
   */
  static forEachAt(node: Node, visit: (a: EsNode) => void): void {
    const dialect = dialectOf(nodeFile(node));
    VNode.forEachWithTypeAt(node, (node2, nodeType) => {
      visit(new EsNode(node2, nodeType, dialect));
    });
  }

  spannedSpan(): Span {
    return this.span();
  }
}

/** A compiled selector: ESLint's `ESQueryParsedSelector`. */
export class Selector implements Value {
  constructor(
    public source: Bytes,
    public isExit: boolean,
    readonly program: Inline<Pinned<Program>>,
    public root: u32,
    /** The types of nodes that can match. `null` means any. */
    public types: Lasting<u64[]> | null,
    public tags: Wide,
    /** True if every node with one of `types` matches. */
    public alwaysMatches: boolean,
    public attributeCount: u32,
    public identifierCount: u32,
  ) {}

  moved(): Selector {
    return new Selector(
      this.source,
      this.isExit,
      this.program.moved(),
      this.root,
      this.types === null ? null : this.types.slice(),
      this.tags,
      this.alwaysMatches,
      this.attributeCount,
      this.identifierCount,
    );
  }

  become(this: Pinned<Selector>, other: Selector): void {
    this.source = other.source;
    this.isExit = other.isExit;
    this.program.become(other.program);
    this.root = other.root;
    this.types = other.types === null ? null : other.types.slice();
    this.tags = other.tags;
    this.alwaysMatches = other.alwaysMatches;
    this.attributeCount = other.attributeCount;
    this.identifierCount = other.identifierCount;
  }

  /**
   * Compiles a listener name from an ESLint rule: an esquery selector, followed by `:exit` for a listener that's
   * called on leaving the node.
   *
   * As in ESLint, a type name that determines which nodes can match at all has to be spelled exactly like the type:
   * `identifier` matches nothing, while `:not(identifier)` excludes every `Identifier`.
   *
   * The error has the message that ESLint throws. One difference: a class that doesn't exist, like `:foo`, is an
   * error here. ESLint only throws when it first has to decide whether a node is of that class.
   */
  static parse(source: Bytes): Selector {
    const [program, root]: [Pinned<Program>, u32] = parse(stripSuffix(source, ":exit") ?? source);
    const all = program.ops.all();
    let unknownClass: Run | null = null;
    for (const item of all) {
      const run = item.kind === OpKind.UnknownClass ? item.value : null;
      if (run !== null) {
        unknownClass = run;
        break;
      }
    }
    if (unknownClass !== null) throw new ThrownLintSelectorError(LintSelectorError.unknownClass(unknownClass.ofU8(program.bytes.bytes())));
    const analysis = pinned(Analysis.default());
    const lookedUp = analysis.analyze(program, root);
    if (analysis.isTooDeep) throw new ThrownLintSelectorError(LintSelectorError.tooDeep());
    const lookedUp2: Lasting<u64[]> | null = lookedUp === null ? null : lookedUp.slice();
    const possible = possibleTypes(program, root);
    const types: Lasting<u64[]> | null =
      lookedUp2 !== null && possible !== null
        ? typeSetIntersection(lookedUp2, possible)
        : lookedUp2 !== null
          ? lookedUp2.slice()
          : possible === null
            ? null
            : possible.slice();
    optimize(program);
    const bytes = kept(source);
    const isExit = endsWithText(source, ":exit");
    const matches = compileAlwaysMatches(program, root);
    let tags: Wide;
    if (types !== null) {
      const types2 = copied3U64(types);
      const self: Lasting<u64[]> = types2.slice();
      let nodeTags = NODE_TAGS_EMPTY;
      for (const item of NODE_TYPE_ALL) {
        if (!typeSetContains(self, item)) continue;
        nodeTags = nodeTagsBitor(nodeTags, nodeTypeListensTo(item));
      }
      tags = nodeTags;
    } else {
      tags = NODE_TAGS_ALL;
    }
    return new Selector(
      /* source */ bytes,
      isExit,
      program.moved(),
      root,
      types === null ? null : types.slice(),
      tags,
      matches,
      analysis.attributeCount,
      analysis.identifierCount,
    );
  }

  /**
   * ESLint's `compare`: `Less` if this selector's listener is called before `other`'s for the same node. The less
   * specific one comes first.
   */
  compare(this: Pinned<Selector>, other: Pinned<Selector>): int {
    const order = orderOf(this.attributeCount, other.attributeCount);
    const order2 = order !== 0 ? order : orderOf(this.identifierCount, other.identifierCount);
    return order2 !== 0 ? order2 : orderUtf16(this.source, other.source);
  }

  /** True if ESLint calls the listener with `node`. `Err` if there isn't enough stack left to evaluate the selector. */
  test(this: Pinned<Selector>, node: EsNode): boolean {
    "use inline";
    const typeSet = this.types;
    if (!(typeSet === null || typeSetContains(typeSet, node.nodeType))) return false;
    if (this.alwaysMatches) return true;
    return this.matchesSlowly(node);
  }

  /** `Selector.test`, with an error treated as `false`. */
  matches(this: Pinned<Selector>, node: EsNode): boolean {
    "use inline";
    try {
      return this.test(node);
    } catch (e) {
      if (!(e instanceof ThrownLintSelectorError)) throw e;
      return false;
    }
  }

  matchesSlowly(this: Pinned<Selector>, node: EsNode): boolean {
    const isTooDeep: Gc<Ref<boolean>> = new Ref<boolean>(false);
    const matcher = pinned(new Matcher(this.program, node.dialect, /* limit */ null, init(), new ToRef<boolean>(isTooDeep)));
    const matches = matcher.matches(this.root, node.node, node.nodeType);
    if (isTooDeep.value) throw new ThrownLintSelectorError(LintSelectorError.tooDeep());
    return matches;
  }
}

export class ThrownLintSelectorError {
  constructor(readonly error: LintSelectorError) {}
}
