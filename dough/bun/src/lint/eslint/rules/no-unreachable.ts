"use on demand";
"use among threads";
import { orderOf } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { subarray } from "dough";
import { sortSliceByKey, sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32AndReverseU32AndBoolCmpOrd2, u32AndReverseU32CmpOrd2 } from "../../../common/answers.ts";
import { Class, type Func, Member, OfDeclMember } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { type List, body } from "../../ast/index.ts";
import { nodeAncestors, nodeSpannedSpan } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind, walkNode2 } from "../../ast/walk.ts";
import { hasUnreachableStatements } from "../../code-path/index.ts";
import type { Cx } from "../../context.ts";
import {
  Kind,
  Message,
  Meta,
  NODE_TAGS_FUNC,
  NODE_TAGS_MEMBER,
  On,
  newNodeTags,
  nodeTagsContains,
  nodeTagsExprs,
  nodeTagsStmts,
  nodeTagsUnion,
} from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { lineOf } from "../../source.ts";
import type { Span } from "../../span.ts";
import { tokenBefore } from "../../tokens/index.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag, FLAGS_ABSTRACT, FLAGS_ACCESSOR, FLAGS_STATIC, FnKind, MemberKind, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unreachable code after `return`, `throw`, `continue`, and `break` statements. */
export class NoUnreachable implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-unreachable", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withStmts(KINDS)
      .withEnter(STATEMENTS)
      .withEnter(NODE_TAGS_FUNC)
      .withEnter(NODE_TAGS_MEMBER)
      .withExit(NODE_TAGS_MEMBER)
      .withEnter(nodeTagsExprs(newNodeTags(), [ExprTag.Super]))
      .finish();
  }

  static new(given: Lasting<Json[]>): NoUnreachable {
    return new NoUnreachable();
  }

  narrow(file: File): On {
    // oxlint doesn't report class fields.
    if (!file.language.isOxlint && hasConstructorWithoutSuperCall(file))
      return On.new()
        .withEnter(STATEMENTS)
        .withEnter(NODE_TAGS_FUNC)
        .withEnter(NODE_TAGS_MEMBER)
        .withExit(NODE_TAGS_MEMBER)
        .withEnter(nodeTagsExprs(newNodeTags(), [ExprTag.Super]))
        .finish();
    if (hasUnreachableStatements(file)) return On.new().withStmts(KINDS).finish();
    return On.new();
  }

  start(given: File): Pinned<State> | null {
    "use inline";
    return State.default();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoUnreachable, Pinned<State>>>): void {
    "use inline";
    if (!stmt.isReachable()) cx.state.unreachable.push(stmt);
  }

  enter(node: Node, cx: Pinned<Cx<NoUnreachable, Pinned<State>>>): void {
    cx.state.enter(node);
  }

  exit(node: Node, cx: Pinned<Cx<NoUnreachable, Pinned<State>>>): void {
    "use inline";
    if (node.kind === NodeKind.Member) {
      const member = node.value;
      cx.state.exitMember(member);
    }
  }

  finish(cx: Pinned<Cx<NoUnreachable, Pinned<State>>>): void {
    cx.state.enterUnreachableStatements();
    cx.state.reportRange(null);
    for (const range of cx.state.found.all()) {
      cx.report(range, UNREACHABLE_CODE)
        .hintWith(() => hint(range, cx.base.file))
        .drop();
    }
  }
}

const UNREACHABLE_CODE: Message = Message.new("unreachableCode", "Unreachable code.");

export class State implements Value {
  constructor(
    /** ESLint's `ConsecutiveRange`: consecutive unreachable statements that aren't reported yet. */
    public range: Span | null,
    /** One entry per constructor enclosing the current node: true once a `super()` call has been seen. */
    readonly constructors: Inline<Pinned<Vec<boolean>>>,
    /** Only under an oxlint config: the last unreachable `catch` block. */
    public catchBlock: Span | null,
    /** The ranges to report at the end. */
    readonly found: Inline<Pinned<Vec<Span>>>,
    /** The unreachable statements, collected when the rule doesn't enter every node. */
    readonly unreachable: Inline<Pinned<Vec<Stmt>>>,
  ) {}

  moved(): State {
    return new State(this.range, this.constructors.moved(), this.catchBlock, this.found.moved(), this.unreachable.moved());
  }

  static default(): State {
    "use inline";
    return new State(
      /* range */ null,
      /* constructors */ new Vec<boolean>(),
      /* catchBlock */ null,
      /* found */ new Vec<Span>(),
      /* unreachable */ new Vec<Stmt>(),
    );
  }

  /** Reports the current range, which `next` replaces. */
  reportRange(this: Pinned<State>, next: Span | null): void {
    "use inline";
    const old = this.range;
    this.range = next;
    if (old !== null) this.found.push(old);
  }

  /** ESLint's `reportIfUnreachable`, for a node that is unreachable. */
  addUnreachable(this: Pinned<State>, node: Span, file: File): void {
    const range = this.range;
    if (range === null) {
      this.range = node;
      return;
    }
    if (range.contains(node)) return;
    // oxlint reports each statement.
    if (!file.language.isOxlint) {
      const before = tokenBefore(file, node);
      if (before !== null && range.contains(before.span())) {
        this.range = range.to(node);
        return;
      }
    }
    this.reportRange(node);
  }

  /**
   * True for unreachable code that oxlint doesn't report: anything it doesn't treat as a statement, and a `catch`
   * block, which it considers reachable whatever the `try` block does.
   */
  oxlintSkips(this: Pinned<State>, stmt: Stmt): boolean {
    const catchBlock = this.catchBlock;
    if (catchBlock !== null && catchBlock.contains(stmt.span())) return true;
    const parent = stmt.parent();
    let isCatchBlock: boolean = false;
    if (parent.kind === NodeKind.Stmt) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === StmtKindTag.Try && kind.handler !== null && kind.handler.eq(stmt)) isCatchBlock = true;
    }
    if (isCatchBlock) this.catchBlock = stmt.span();
    return isCatchBlock || isNotAStatementInOxlint(stmt);
  }

  enterStatement(this: Pinned<State>, stmt: Stmt): void {
    const isReachable = stmt.isReachable();
    if ((isReachable && this.range === null) || !isListenedFor(stmt)) return;
    const isOxlint = stmt.file.language.isOxlint;
    if (!isReachable && isOxlint && this.oxlintSkips(stmt)) return;
    if (isReachable) {
      this.reportRange(null);
      return;
    }
    if (!isReachable && isOxlint && stmt.tag() === StmtTag.Var) {
      this.addUnreachable(stmt.spanWithoutExport(), stmt.file);
      return;
    }
    this.addUnreachable(stmt.span(), stmt.file);
  }

  /** A function body's `BlockStatement` is always reachable. */
  enterFunction(this: Pinned<State>, func: Func): void {
    if (this.range !== null && func.kind() !== FnKind.StaticBlock && func.bodyStatements() !== null) this.reportRange(null);
  }

  /** A subclass's instance fields are never created if its constructor doesn't call `super()`. */
  exitMember(this: Pinned<State>, member: Member): void {
    if (!isConstructor(member)) return;
    const x = this.constructors.length > 0 ? this.constructors.pop() : null;
    const hasSuperCall = x ?? true;
    const parent = member.parent();
    if (parent.kind !== NodeKind.Class) return;
    const class_ = parent.value;
    if (hasSuperCall || class_.extends() === null || member.func()?.hasBody() !== true) return;
    for (const element of class_.members().each(Member)) {
      if (element.kind() === MemberKind.Property && (element.flags() & (FLAGS_STATIC | FLAGS_ACCESSOR | FLAGS_ABSTRACT)) === 0)
        this.addUnreachable(element.span(), element.file);
    }
  }

  enterSuper(this: Pinned<State>, e: Expr): void {
    const parent = e.parent();
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Call && kind.value.callee().eq2(e)) {
        const last = this.constructors.length - 1;
        if (this.constructors.length > 0) this.constructors.room[last] = true;
      }
    }
  }

  enter(this: Pinned<State>, node: Node): void {
    switch (node.kind) {
      case NodeKind.Stmt: {
        const stmt = node.value;
        this.enterStatement(stmt);
        return;
      }
      case NodeKind.Func: {
        const func = node.value;
        this.enterFunction(func);
        return;
      }
      case NodeKind.Member: {
        const member = node.value;
        if (isConstructor(member)) {
          this.constructors.push(false);
          return;
        }
        break;
      }
      case NodeKind.Expr:
        this.enterSuper(node.value);
        return;
    }
  }

  /**
   * Enters only the nodes in `this.unreachable`. That's enough: a node entered between a range and a statement only
   * matters if the statement is in the range or immediately follows it, and then that node is in the range too.
   */
  enterUnreachableStatements(this: Pinned<State>): void {
    "use noinline";
    const unreachable = pinned(this.unreachable.taken());
    sortSliceUnstableByKey(
      unreachable.all(),
      (it: Stmt): [u32, u32] => [it.spannedSpan().start, it.spannedSpan().end],
      u32AndReverseU32CmpOrd2,
    );
    const entered = pinned(new Entered(new Vec<Node>()));
    let end: u32 = 0;
    for (const stmt of unreachable.all()) {
      if (stmt.span().start >= end) {
        end = stmt.span().end;
        walkNode2({ kind: NodeKind.Stmt, value: stmt }, entered);
      }
    }
    sortAsEntered(entered.value.all());
    for (const item of entered.value.all()) this.enter(item);
  }
}

/** True if ESLint's node for it is a `MethodDefinition` of kind `constructor`. */
function isConstructor(member: Member): boolean {
  "use inline";
  return member.kind() === MemberKind.Constructor && !member.isStatic();
}

/** False for `var a, b;`, which only hoists. */
function isMoreThanHoisted(declarations: List<VarDecl>): boolean {
  const varDecl = declarations.first(VarDecl);
  return (varDecl !== null && varDecl.varKind() !== VarKind.Var) || declarations.some(VarDecl, declaration => declaration.init() !== null);
}

/** True if the rule listens for `stmt`, or for the `ExportNamedDeclaration` or `ExportDefaultDeclaration` around it. */
function isListenedFor(stmt: Stmt): boolean {
  const kind = stmt.kind();
  switch (kind.kind) {
    case StmtKindTag.Var: {
      const declarations = kind.value;
      return isMoreThanHoisted(declarations) || stmt.isExported();
    }
    case StmtKindTag.Fn:
    case StmtKindTag.Interface:
    case StmtKindTag.TypeAlias:
    case StmtKindTag.Enum:
    case StmtKindTag.Module:
    case StmtKindTag.ImportEquals:
      return stmt.isExported();
    default:
      return true;
  }
}

/**
 * True if oxlint doesn't treat `stmt` as a statement: a declaration of anything but variables, and every export but
 * `export default`. In `export const a = 1`, the declaration is a statement.
 */
function isNotAStatementInOxlint(stmt: Stmt): boolean {
  const kind = stmt.kind();
  if (stmt.isDefaultExport()) return false;
  switch (kind.kind) {
    case StmtKindTag.Var: {
      const declarations = kind.value;
      return !isMoreThanHoisted(declarations);
    }
    case StmtKindTag.Fn:
    case StmtKindTag.Class:
    case StmtKindTag.Interface:
    case StmtKindTag.TypeAlias:
    case StmtKindTag.Enum:
    case StmtKindTag.Module:
    case StmtKindTag.ImportEquals:
    case StmtKindTag.ExportNamed:
    case StmtKindTag.ExportStar:
      return true;
  }
  return false;
}

/** True if some subclass may have a constructor that doesn't call `super()`. */
function hasConstructorWithoutSuperCall(file: File): boolean {
  const end = file.hir.classes.length;
  const all = pinned(new Vec<Member>());
  for (let i = 0; i < end; i++) {
    const fromRaw = Class.fromRaw(file, i >>> 0);
    if (!fromRaw.isInTree()) continue;
    if (fromRaw.extends() === null) continue;
    for (const member of fromRaw.members().each(Member)) {
      if (!isConstructor(member)) continue;
      all.push(member);
    }
  }
  let constructors = all.all();
  if (constructors.length === 0) return false;
  const exprsOf = file.exprsOf(ExprTag.Super);
  const set = pinned(HashSet.default2<Member, typeof OfDeclMember>(OfDeclMember));
  for (const item of exprsOf) {
    const expr = groupedExpr(file, item);
    const parent = expr.parent();
    if (!(parent.kind === NodeKind.Expr && parent.value.asCall()?.callee().eq2(expr) === true)) continue;
    const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: expr }));
    let value: Member | null = null;
    for (let it = iterator.next(); it !== null; it = iterator.next()) {
      const member = it.kind === NodeKind.Member && isConstructor(it.value) ? it.value : null;
      if (member !== null) {
        value = member;
        break;
      }
    }
    if (value === null) continue;
    set.insert(value);
  }
  let found: boolean = false;
  for (;;) {
    const left = constructors;
    if (left.length === 0) break;
    constructors = subarray(left, 1);
    const item = left[0];
    if (!set.has(item)) {
      found = true;
      break;
    }
  }
  return found;
}

const KINDS: Lasting<StmtTag[]> = [
  StmtTag.Block,
  StmtTag.Break,
  StmtTag.Class,
  StmtTag.Continue,
  StmtTag.Debugger,
  StmtTag.DoWhile,
  StmtTag.Expr,
  StmtTag.ForIn,
  StmtTag.ForOf,
  StmtTag.For,
  StmtTag.If,
  StmtTag.Labeled,
  StmtTag.Return,
  StmtTag.Switch,
  StmtTag.Throw,
  StmtTag.Try,
  StmtTag.Var,
  StmtTag.While,
  StmtTag.ExportNamed,
  StmtTag.ExportDefault,
  StmtTag.ExportStar,
  StmtTag.Fn,
  StmtTag.Interface,
  StmtTag.TypeAlias,
  StmtTag.Enum,
  StmtTag.Module,
  StmtTag.ImportEquals,
];

const STATEMENTS: Wide = nodeTagsStmts(newNodeTags(), KINDS);

/** Collects the statements and functions in the nodes it walks. */
class Entered implements Value {
  constructor(readonly value: Inline<Pinned<Vec<Node>>>) {}

  enter(this: Pinned<Entered>, node: Node): void {
    if (nodeTagsContains(nodeTagsUnion(STATEMENTS, NODE_TAGS_FUNC), node)) this.value.push(node);
  }
}

/** Sorts statements and functions into traversal (enter) order. */
function sortAsEntered(nodes: Lasting<Node[]>): void {
  "use inline";
  sortSliceByKey<Node, [u32, u32, boolean]>(
    nodes,
    it => [nodeSpannedSpan(it).start, nodeSpannedSpan(it).end, it.kind === NodeKind.Func],
    u32AndReverseU32AndBoolCmpOrd2,
  );
}

/** Explains why the statements in `range` are unreachable. */
function hint(range: Span, file: File): string | null {
  let best: Stmt | null = null;
  let top: u32 | null = null;
  for (const part of KINDS) {
    for (const item of file.stmtsOf(part)) {
      const it = Stmt.fromRaw(file, item);
      if (!(it.spannedSpan().start === range.start && !it.isReachable())) continue;
      const key = it.spannedSpan().end;
      if (top === null || orderOf(key, top) >= 0) {
        best = it;
        top = key;
      }
    }
  }
  if (best === null) return null;
  const parent = best.parent();
  let list: List<Stmt>;
  switch (parent.kind) {
    case NodeKind.File: {
      const file = parent.value;
      list = body(file);
      break;
    }
    case NodeKind.Func: {
      const func = parent.value;
      const bodyStatements = func.bodyStatements();
      if (bodyStatements === null) return null;
      list = bodyStatements;
      break;
    }
    case NodeKind.Case:
      list = parent.value.body();
      break;
    case NodeKind.Stmt: {
      const block = parent.value;
      const block2 = block.asBlock();
      if (block2 === null) return null;
      list = block2;
      break;
    }
    default:
      return null;
  }
  // Skip back over hoisted declarations. They're unreachable too, but aren't part of `range`.
  const before = list.before(best.span().start);
  if (before === null) return null;
  let cause = before;
  while (!cause.isReachable()) {
    const before = list.before(cause.span().start);
    if (before === null) return null;
    cause = before;
  }
  const line = lineOf(file, cause.span().start);
  let jump: string;
  let construct: string;
  switch (cause.tag()) {
    case StmtTag.Return:
      jump = "return";
      construct = "";
      break;
    case StmtTag.Throw:
      jump = "throw";
      construct = "";
      break;
    case StmtTag.Break:
      jump = "break";
      construct = "";
      break;
    case StmtTag.Continue:
      jump = "continue";
      construct = "";
      break;
    case StmtTag.While:
    case StmtTag.DoWhile:
    case StmtTag.For:
      return `The loop on line ${line} only exits by return or throw.`;
    case StmtTag.If:
      jump = "";
      construct = "if";
      break;
    case StmtTag.Switch:
      jump = "";
      construct = "switch";
      break;
    case StmtTag.Try:
      jump = "";
      construct = "try";
      break;
    default:
      jump = "";
      construct = "statement";
  }
  return construct === ""
    ? `Nothing runs after the ${jump} on line ${line}.`
    : `Every path through the ${construct} on line ${line} ends in return, throw, break or continue.`;
}
