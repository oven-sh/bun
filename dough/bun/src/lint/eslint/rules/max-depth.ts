"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { usizeOfFloat } from "../../../../rust/formatting.ts";
import { usizeOf } from "../../../../rust/integers.ts";
import { Vec } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { i64, wrapI64, wrapU64 } from "dough";
import { nodeParent } from "../../ast/node.ts";
import { type Stmt, StmtTag, hasWithStatements } from "../../ast/stmt.ts";
import { type Node, NodeKind, OfAstNodeNode } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import {
  objectHas,
  objectUsize as lintOptionsObjectUsize,
  optionsNumber as lintOptionsOptionsNumber,
  optionsObject,
} from "../../options.ts";
import { Kind, Message, Meta, NODE_TAGS_FILE, NODE_TAGS_FUNC, On, nodeTagsStmts, nodeTagsUnion } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce a maximum depth that blocks can be nested. */
export class MaxDepth implements Value {
  constructor(
    /** `null` for `{ "maximum": 0 }` without `max`, where upstream compares against `undefined`. */
    readonly max: usize | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("max-depth", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts(STATEMENTS).withStmts(WITH).withEnter(WALKED).withExit(WALKED);
  }

  /**
   * An `if` directly inside another one, like the `if` of an `else if`, isn't counted on entry but is on exit. So
   * everything after it in the function is one level less deep.
   */
  enterBefore10(node: Node, cx: Pinned<Cx<MaxDepth, Pinned<State>>>): void {
    const max = this.max;
    const endsABlockBefore102 = endsABlockBefore10(node);
    if (!(max !== null && node.kind === NodeKind.Stmt && endsABlockBefore102)) return;
    const stmt = node.value;
    if (stmt.tag() === StmtTag.If) {
      const parent = stmt.parent();
      if (parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.If) return;
    }
    const last = cx.state.depths.length - 1;
    if (cx.state.depths.length === 0) return;
    cx.state.depths.room[last] = wrapI64(cx.state.depths.room[last] + 1n);
    const depth = cx.state.depths.room[last];
    if (depth >= 0n) {
      const depth2 = usizeOf(wrapU64(depth));
      if (depth2 > max) cx.report(stmt, TOO_DEEPLY).data<usize>("depth", depth2).data<usize>("maxDepth", max).drop();
    }
  }

  static new(options: Lasting<Json[]>): MaxDepth {
    const object = optionsObject(options, 0);
    const x = objectHas(object, "maximum") || objectHas(object, "max");
    let max: usize | null;
    if (x) {
      const objectUsize = lintOptionsObjectUsize(object, "maximum");
      max = objectUsize !== null && objectUsize !== 0 ? objectUsize : lintOptionsObjectUsize(object, "max");
    } else {
      const optionsNumber = lintOptionsOptionsNumber(options, 0);
      max = optionsNumber !== null ? usizeOfFloat(optionsNumber) : 4;
    }
    return new MaxDepth(max);
  }

  narrow(file: File): On {
    const x = file.language.eslintMajor < 10;
    if (x) return On.new().withEnter(WALKED).withExit(WALKED);
    if (!x && hasWithStatements(file)) return On.new().withStmts(STATEMENTS).withStmts(WITH);
    return On.new().withStmts(STATEMENTS);
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<MaxDepth, Pinned<State>>>): void {
    const max = this.max;
    const keyword = keywordOf(stmt);
    if (!(max !== null && keyword !== null)) return;
    const enclosingCount = cx.state.ancestors.count({ kind: NodeKind.Stmt, value: stmt }, (ancestor: Node): Ancestor => {
      if (ancestor.kind === NodeKind.Func) return Ancestor.End;
      if (ancestor.kind === NodeKind.Stmt) {
        const outer = ancestor.value;
        if (keywordOf(outer) !== null) return Ancestor.Counted;
      }
      return Ancestor.Passed;
    });
    const depth = enclosingCount + 1;
    if (depth > max) {
      const whole = stmt.span();
      // oxlint reports the whole statement.
      const end = cx.base.file.language.isOxlint ? whole.end : (whole.start + (keyword.length >>> 0)) >>> 0;
      cx.report(Span.new(whole.start, end), TOO_DEEPLY).calledWith(stmt).data<usize>("depth", depth).data<usize>("maxDepth", max).drop();
    }
  }

  enter(node: Node, cx: Pinned<Cx<MaxDepth, Pinned<State>>>): void {
    "use inline";
    if (node.kind === NodeKind.File || node.kind === NodeKind.Func) {
      cx.state.depths.push(0n);
      return;
    }
    this.enterBefore10(node, cx);
  }

  exit(node: Node, cx: Pinned<Cx<MaxDepth, Pinned<State>>>): void {
    if (node.kind === NodeKind.File || node.kind === NodeKind.Func) {
      if (cx.state.depths.length > 0) cx.state.depths.pop();
      return;
    }
    if (endsABlockBefore10(node)) {
      const last = cx.state.depths.length - 1;
      if (cx.state.depths.length > 0) cx.state.depths.room[last] = wrapI64(cx.state.depths.room[last] - 1n);
    }
  }
}

const TOO_DEEPLY: Message = Message.new("tooDeeply", "Blocks are nested too deeply ({{depth}}). Maximum allowed is {{maxDepth}}.");

/** Returns the keyword that `stmt` starts with, if it's a statement that counts. The `if` of an `else if` doesn't. */
function keywordOf(stmt: Stmt): string | null {
  switch (stmt.tag()) {
    case StmtTag.If: {
      // For oxlint the inner `if` of `if (a) if (b) ..` doesn't count either.
      const isOxlint = stmt.file.language.isOxlint;
      const parent = stmt.parent();
      if (parent.kind === NodeKind.Stmt) {
        const parent2 = parent.value;
        if (parent2.tag() === StmtTag.If && (isOxlint || isSomeAnd(parent2.asIf(), if2 => if2[2] !== null && if2[2].eq(stmt)))) return null;
      }
      return "if";
    }
    case StmtTag.Switch:
      return "switch";
    case StmtTag.Try:
      return "try";
    case StmtTag.DoWhile:
      return "do";
    case StmtTag.While:
      return "while";
    case StmtTag.Block:
      if (stmt.isWith()) return "with";
      break;
    case StmtTag.For:
    case StmtTag.ForIn:
    case StmtTag.ForOf:
      return "for";
  }
  return null;
}

/**
 * Counts ancestors, for a rule that needs the count for many nodes.
 *
 * A long walk towards the root caches its count at every `AncestorCounter.STRIDE`th node on the way, and a walk
 * that reaches such a node stops there. So all the walks in a file together take O(nodes + walks) steps, however
 * deeply the nodes are nested.
 */
class AncestorCounter implements Value {
  constructor(
    /** For a node, how many of its ancestors count. */
    readonly known: Inline<Pinned<HashMap<Node, u32, typeof OfAstNodeNode>>>,
  ) {}

  moved(): AncestorCounter {
    return new AncestorCounter(this.known.moved());
  }

  static default(): AncestorCounter {
    return new AncestorCounter(HashMap.default2(OfAstNodeNode));
  }

  /** Returns how many of `start`'s ancestors count. `classify` must depend only on the ancestor. */
  count(this: Pinned<AncestorCounter>, start: Node, classify: (a: Node) => Ancestor): usize {
    let at = start;
    let steps: u32 = 0;
    let count: u32 = 0;
    outer: for (;;) {
      if (this.known.rows.keys.length !== 0) {
        const above = this.known.lookUp(at);
        if (above !== undefined) {
          count = (count + above) >>> 0;
          break;
        }
      }
      if (at.kind === NodeKind.File) break;
      at = nodeParent(at);
      switch (classify(at)) {
        case Ancestor.End:
          break outer;
        case Ancestor.Counted:
          count = (count + 1) >>> 0;
          break;
        default:
          break;
      }
      steps = (steps + 1) >>> 0;
    }
    if (steps >= ANCESTOR_COUNTER_STRIDE) {
      let at = start;
      let above: u32 = count;
      for (let i = 0; i < steps; i++) {
        if (i % ANCESTOR_COUNTER_STRIDE === 0) this.known.insert(at, above);
        at = nodeParent(at);
        if (classify(at) === Ancestor.Counted) above = Math.max(above - 1, 0);
      }
    }
    return count;
  }
}

/** How an `AncestorCounter` treats an ancestor. */
const enum Ancestor {
  /** Neither it nor anything above it counts. */
  End,
  Counted,
  Passed,
}

const ANCESTOR_COUNTER_STRIDE: u32 = 32;

export class State implements Value {
  constructor(
    readonly ancestors: Inline<Pinned<AncestorCounter>>,
    /** ESLint before 10 counts while it walks. This is the current depth in each of the enclosing functions. */
    readonly depths: Inline<Pinned<Vec<i64>>>,
  ) {}

  moved(): State {
    return new State(this.ancestors.moved(), this.depths.moved());
  }

  static default(): State {
    "use inline";
    return new State(AncestorCounter.default(), new Vec<i64>());
  }
}

/** True if ESLint before 10 decrements the depth when it leaves `node`. */
function endsABlockBefore10(node: Node): boolean {
  if (node.kind === NodeKind.Stmt) {
    const stmt = node.value;
    if (stmt.asBlock() === null) return true;
  }
  return false;
}

const STATEMENTS: Lasting<StmtTag[]> = [
  StmtTag.If,
  StmtTag.Switch,
  StmtTag.Try,
  StmtTag.DoWhile,
  StmtTag.While,
  StmtTag.For,
  StmtTag.ForIn,
  StmtTag.ForOf,
];

/** The tag of a `with` statement. */
const WITH: Lasting<StmtTag[]> = [StmtTag.Block];

const WALKED: Wide = nodeTagsStmts(nodeTagsStmts(nodeTagsUnion(NODE_TAGS_FILE, NODE_TAGS_FUNC), STATEMENTS), WITH);
