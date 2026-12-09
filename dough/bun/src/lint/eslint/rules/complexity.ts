"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { USIZE_MAX, holdsFor, wrappingSub } from "../../../../rust/core.ts";
import { usizeOfFloat } from "../../../../rust/formatting.ts";
import { Vec, partitionPoint, pinned, roomy } from "../../../../rust/vec.ts";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { Func, type Member, OfDeclMember, type Param, TypeParam } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { type FromFrom, astNodeNodeFrom, nodeEq, nodeFromStmtCase } from "../../ast/node.ts";
import { type Pat, PatElem, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { type Case, type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { collectSortedByKey } from "../../index.ts";
import { objectHas, objectStr, objectUsize as lintOptionsObjectUsize, optionsNumber, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import {
  getFunctionHeadLoc,
  getFunctionNameWithKind as utilsAstUtilsGetFunctionNameWithKind,
  isLogicalAssignmentOperator,
} from "../../utils/ast-utils.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { getFunctionNameWithKind as utilsOxlintGetFunctionNameWithKind } from "../../utils/oxlint.ts";
import { upperCaseFirst } from "../../utils/text.ts";
import { CowKind } from "../../../model/alloc/borrow.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { BinOp, ExprTag, FLAGS_ABSTRACT, FLAGS_ACCESSOR, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce a maximum cyclomatic complexity allowed in a program. */
export class Complexity implements Value {
  constructor(
    /** `null` means nothing is too complex. */
    readonly threshold: usize | null,
    readonly isModified: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("complexity", Kind.Suggestion).reportsOnCodePathEnd();
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withExprs([ExprTag.Cond, ExprTag.Assign])
      .optionalChains()
      .withBinaries([BinOp.And, BinOp.Or, BinOp.Nullish])
      .withStmts([StmtTag.If, StmtTag.For, StmtTag.ForIn, StmtTag.ForOf, StmtTag.While, StmtTag.DoWhile, StmtTag.Try, StmtTag.Switch])
      .withPats([PatTag.Object, PatTag.Array])
      .funcs()
      .getMembers()
      .params()
      .cases()
      .finish();
  }

  static increase<U extends { span(): Span } & FromFrom>(node: U, by: usize, cx: Pinned<Cx<Complexity, Pinned<State>>>): void {
    "use inline";
    cx.state.found.push([node.span().start, by, astNodeNodeFrom(node)]);
  }

  static increaseCase(node: Case, by: usize, cx: Pinned<Cx<Complexity, Pinned<State>>>): void {
    cx.state.found.push([node.span().start, by, nodeFromStmtCase(node)]);
  }

  /** Computes the complexity of each code path that could exceed `threshold`. */
  static count(threshold: usize, cx: Pinned<Cx<Complexity, Pinned<State>>>): void {
    const found = pinned(cx.state.found.taken());
    // A code path's complexity is one more than the sum of what's added to it.
    const all = found.all();
    let sum: usize = 0;
    for (const item of all) sum += item[1];
    if (sum < threshold) return;
    const end = cx.base.file.hir.fns.length;
    const outermost = pinned(new Vec<[Span, usize]>());
    for (let i = 0; i < end; i++) {
      const it = Func.fromRaw(cx.base.file, i >>> 0);
      if (!it.isInTree()) continue;
      if (!(it.hasBody() && it.enclosing() === null)) continue;
      // For each outermost function: the span in which everything belongs to it, and how much complexity that code
      // adds in total, whether to the function itself or to a code path nested in it.
      const whole = it.span();
      const open = it.openParen();
      let start: u32;
      if (open !== null) {
        const typeParams = it.typeParams().first(TypeParam);
        start = typeParams !== null ? typeParams.span().start : open;
      } else {
        start = whole.start;
      }
      const start2 = start;
      outermost.push([Span.new(start2, whole.end), 0]);
    }
    sortSliceUnstableByKey<[Span, usize], u32>(outermost.all(), it => it[0].start, u32Cmp);
    // The index of the last function that starts before the found node.
    let at: usize = 0;
    const enclosingIndices = pinned(roomy<usize>(found.length));
    const nodes = found.all();
    for (const [start, by] of nodes) {
      const at2 = at;
      const isAt =
        at2 < outermost.length &&
        outermost.room[at2][0].start <= start &&
        holdsFor(at + 1, at2 => !(at2 < outermost.length) || start < outermost.room[at2][0].start);
      if (!isAt)
        at = wrappingSub(
          partitionPoint(outermost.room, 0, outermost.length, it => it[0].start <= start),
          1,
        );
      let x: usize;
      if (at < outermost.length && start < outermost.room[at][0].end) {
        outermost.room[at] = [outermost.room[at][0], outermost.room[at][1] + by];
        x = at;
      } else {
        x = USIZE_MAX;
      }
      enclosingIndices.push(x);
    }
    const foundNodes = found.all();
    const enclosingIndicesAll = enclosingIndices.all();
    const count = Math.min(foundNodes.length, enclosingIndicesAll.length);
    for (let i = 0; i < count; i++) {
      const [, by, node] = foundNodes[i];
      const enclosingIndex = enclosingIndicesAll[i];
      if (enclosingIndex >= outermost.length || outermost.room[enclosingIndex][1] >= threshold) Complexity.add(node, by, cx);
    }
  }

  /**
   * Adds to the complexity of whatever owns `node`'s code path: the `Func` of a function or static block, or the
   * `Member` whose initializer it's in. Does nothing at the top level.
   */
  static add(node: Node, by: usize, cx: Pinned<Cx<Complexity, Pinned<State>>>): void {
    const owner = cx.state.owners.find(node, (inner, ancestor) => {
      if (ancestor.kind === NodeKind.Func) {
        const func = ancestor.value;
        if (func.hasBody()) return ancestor;
      }
      if (ancestor.kind === NodeKind.Member) {
        const member = ancestor.value;
        if (isFieldInitializer(member, inner)) return ancestor;
      }
      return null;
    });
    if (owner !== null && owner.kind === NodeKind.Func) {
      const func = owner.value;
      Complexity.increaseFunction(func, by, cx);
      return;
    }
    if (owner !== null && owner.kind === NodeKind.Member) {
      const member = owner.value;
      const x = cx.state.fieldComplexity.findOrInsert(member, 1);
      cx.state.fieldComplexity.rows.values.room[x] = cx.state.fieldComplexity.rows.values.room[x] + by;
    }
  }

  static increaseFunction(func: Func, by: usize, cx: Pinned<Cx<Complexity, Pinned<State>>>): void {
    const at = func.id;
    const known = cx.state.functionComplexity;
    if (at >= known.length) known.resize(at + 1, 0);
    if (at < known.length) known.room[at] = Math.max(known.room[at], 1) + by;
  }

  report(owner: Node, complexity: usize, cx: Pinned<Cx<Complexity, Pinned<State>>>): void {
    const threshold = this.threshold;
    if (!(threshold !== null && complexity > threshold)) return;
    const isOxlint = cx.base.file.language.isOxlint;
    let name: Pinned<Buf>;
    let loc: Span;
    switch (owner.kind) {
      case NodeKind.Member: {
        const member = owner.value;
        if (isOxlint) {
          // oxlint's span includes the parentheses.
          const ofText = pinned(Buf.ofText("class field initializer"));
          const init = member.init();
          name = ofText;
          loc = init !== null ? init.outerSpan() : member.span();
          break;
        }
        const ownerMember = owner.value;
        const ofText = pinned(Buf.ofText("Class field initializer"));
        const init = ownerMember.init();
        name = ofText;
        loc = init !== null ? init.span() : ownerMember.span();
        break;
      }
      case NodeKind.Func: {
        const func = owner.value;
        if (func.kind() === FnKind.StaticBlock) {
          const whole = func.span();
          // oxlint reports the whole block.
          if (isOxlint) {
            name = Buf.ofText("class static block");
            loc = whole;
          } else {
            const keyword = Span.new(whole.start, (whole.start + ("static".length >>> 0)) >>> 0);
            name = Buf.ofText("Class static block");
            loc = keyword;
          }
          break;
        }
        const ownerFunc = owner.value;
        if (isOxlint) {
          // oxlint reports the whole function.
          name = utilsOxlintGetFunctionNameWithKind(ownerFunc);
          loc = ownerFunc.estreeSpan();
          break;
        }
        const func2 = owner.value;
        const caseFirst = upperCaseFirst(utilsAstUtilsGetFunctionNameWithKind(func2).bytes());
        const buf: Pinned<Buf> = caseFirst.kind === CowKind.Borrowed ? Buf.of(caseFirst.value) : caseFirst.value;
        name = buf;
        loc = getFunctionHeadLoc(func2);
        break;
      }
      default:
        return;
    }
    cx.report(loc, COMPLEX)
      .calledWithNode(owner)
      .data<Pinned<Buf>>("name", name)
      .data<usize>("complexity", complexity)
      .data<usize>("max", threshold)
      .drop();
  }

  static new(options: Lasting<Json[]>): Complexity {
    const object = optionsObject(options, 0);
    const n = optionsNumber(options, 0);
    let threshold: usize | null;
    if (n !== null) {
      threshold = usizeOfFloat(n);
    } else if (n === null && (objectHas(object, "maximum") || objectHas(object, "max"))) {
      const objectUsize = lintOptionsObjectUsize(object, "maximum");
      threshold = objectUsize !== null && objectUsize !== 0 ? objectUsize : lintOptionsObjectUsize(object, "max");
    } else {
      threshold = THRESHOLD_DEFAULT;
    }
    return new Complexity(threshold, objectStr(object, "variant") === "modified");
  }

  narrow(given: File): On {
    let on: Pinned<On> = On.new()
      .withExprs([ExprTag.Cond, ExprTag.Assign])
      .optionalChains()
      .withBinaries([BinOp.And, BinOp.Or, BinOp.Nullish])
      .withStmts([StmtTag.If, StmtTag.For, StmtTag.ForIn, StmtTag.ForOf, StmtTag.While, StmtTag.DoWhile, StmtTag.Try])
      .params()
      .withPats([PatTag.Object, PatTag.Array])
      .finish();
    if (this.threshold === 0) on = on.funcs().getMembers();
    if (this.isModified) return on.withStmts([StmtTag.Switch]);
    return on.cases();
  }

  start(given: File): Pinned<State> | null {
    return this.threshold !== null ? State.default() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<Complexity, Pinned<State>>>): void {
    const op = e.assignOp();
    let counts: boolean;
    if (op === undefined) {
      // A `Cond`.
      counts = true;
    } else if (op !== undefined && op === null) {
      // A default value in the target of a destructuring assignment.
      // oxlint doesn't count it.
      let isOxlint = !cx.base.file.language.isOxlint;
      if (isOxlint) {
        const parent = e.parent();
        isOxlint = parent.kind === NodeKind.Expr || parent.kind === NodeKind.Prop;
      }
      counts = isOxlint && isAssignmentTarget(e);
    } else {
      counts = isLogicalAssignmentOperator(op);
    }
    if (counts) Complexity.increase(e, 1, cx);
  }

  onOptionalChain(e: Expr, cx: Pinned<Cx<Complexity, Pinned<State>>>): void {
    "use inline";
    if (e.isOptional()) Complexity.increase(e, 1, cx);
  }

  onBinary(e: Expr, cx: Pinned<Cx<Complexity, Pinned<State>>>): void {
    "use inline";
    Complexity.increase(e, 1, cx);
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<Complexity, Pinned<State>>>): void {
    switch (stmt.tag()) {
      case StmtTag.If:
      case StmtTag.For:
      case StmtTag.ForIn:
      case StmtTag.ForOf:
      case StmtTag.While:
      case StmtTag.DoWhile:
        Complexity.increase(stmt, 1, cx);
        return;
      case StmtTag.Try: {
        const kind = stmt.kind();
        if (kind.kind === StmtKindTag.Try && kind.handler !== null) {
          Complexity.increase(stmt, 1, cx);
          return;
        }
        return;
      }
      case StmtTag.Switch:
        Complexity.increase(stmt, 1, cx);
        return;
      default:
        return;
    }
  }

  onPat(pat: Pat, cx: Pinned<Cx<Complexity, Pinned<State>>>): void {
    const kind = pat.kind();
    let defaults: usize;
    if (kind.kind === PatKindTag.Object) {
      const props = kind.value;
      let count = 0;
      for (const prop of props.each(PatProp)) {
        if (prop.default() === null) continue;
        count++;
      }
      defaults = count;
    } else if (kind.kind === PatKindTag.Array) {
      const elems = kind.value;
      let count = 0;
      for (const elem of elems.each(PatElem)) {
        if (elem.default() === null) continue;
        count++;
      }
      defaults = count;
    } else {
      defaults = 0;
    }
    if (defaults > 0) Complexity.increase(pat, defaults, cx);
  }

  onFunc(func: Func, cx: Pinned<Cx<Complexity, Pinned<State>>>): void {
    "use inline";
    if (func.hasBody()) Complexity.increaseFunction(func, 0, cx);
  }

  onMember(member: Member, cx: Pinned<Cx<Complexity, Pinned<State>>>): void {
    const init = member.init();
    if (init !== null && isFieldInitializer(member, { kind: NodeKind.Expr, value: init })) {
      cx.state.fieldComplexity.findOrInsert(member, 1);
    }
  }

  onParam(param: Param, cx: Pinned<Cx<Complexity, Pinned<State>>>): void {
    if (param.default() !== null) Complexity.increase(param, 1, cx);
  }

  onCase(case_: Case, cx: Pinned<Cx<Complexity, Pinned<State>>>): void {
    "use inline";
    if (!case_.isDefault()) Complexity.increaseCase(case_, 1, cx);
  }

  finish(cx: Pinned<Cx<Complexity, Pinned<State>>>): void {
    const self = this;
    const threshold = self.threshold;
    if (threshold === null) return;
    Complexity.count(threshold, cx);
    // oxlint reports an initializer that's a function and the function itself at the same location, the initializer
    // first.
    const list = pinned(
      collectSortedByKey<u32, Pinned<HashMap<Member, usize, typeof OfDeclMember>>, Member, usize, usize>(
        cx.state.fieldComplexity,
        it => it[0].spannedSpan().start,
        u32Cmp,
      ),
    );
    const all = list.all();
    for (const [member, complexity] of all) self.report({ kind: NodeKind.Member, value: member }, complexity, cx);
    const functionComplexity = cx.state.functionComplexity;
    if (functionComplexity.all().every(x => x <= threshold)) return;
    const end = cx.base.file.hir.fns.length;
    for (let i = 0; i < end; i++) {
      const func = Func.fromRaw(cx.base.file, i >>> 0);
      if (!func.isInTree()) continue;
      const at = func.id;
      const complexity = at < functionComplexity.length ? functionComplexity.room[at] : null;
      self.report({ kind: NodeKind.Func, value: func }, complexity ?? 0, cx);
    }
  }
}

const COMPLEX: Message = Message.new("complex", "{{name}} has a complexity of {{complexity}}. Maximum allowed is {{max}}.");

const THRESHOLD_DEFAULT: usize = 20;

/** True if `node` is the value of the `PropertyDefinition` `member`, which has its own code path. */
function isFieldInitializer(member: Member, node: Node): boolean {
  const init = member.init();
  return init !== null && nodeEq({ kind: NodeKind.Expr, value: init }, node) && (member.flags() & (FLAGS_ACCESSOR | FLAGS_ABSTRACT)) === 0;
}

export class State implements Value {
  constructor(
    /** Nodes that add to the complexity of their code path: the node's start, how much it adds, and the node. */
    readonly found: Inline<Pinned<Vec<[u32, usize, Node]>>>,
    /** The complexity of each function's code path, by function index. 0 if it isn't known to have more than one path. */
    readonly functionComplexity: Inline<Pinned<Vec<usize>>>,
    /** Same for field initializers, few of which have more than one path. */
    readonly fieldComplexity: Inline<Pinned<HashMap<Member, usize, typeof OfDeclMember>>>,
    readonly owners: Inline<Pinned<AncestorMemo<Node>>>,
  ) {}

  moved(): State {
    return new State(this.found.moved(), this.functionComplexity.moved(), this.fieldComplexity.moved(), this.owners.moved());
  }

  static default(): State {
    "use inline";
    return new State(
      /* found */ new Vec<[u32, usize, Node]>(),
      /* functionComplexity */ new Vec<usize>(),
      /* fieldComplexity */ HashMap.default2(OfDeclMember),
      /* owners */ AncestorMemo.default(),
    );
  }
}
