"use on demand";
"use among threads";
import { isSame } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { with2 } from "../../../../rust/lists.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { nodeParent } from "../../ast/node.ts";
import { type Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, PRESETS_STYLISTIC } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, type SemanticSymbol, referenceList } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { isAssignee } from "../../utils/ts-utils/nodes.ts";
import { BinOp, ExprTag, PropKind, UnOp, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce the use of `for-of` loop over the standard `for` loop where possible. */
export class PreferForOf implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("prefer-for-of", Kind.Suggestion).withPresets(PRESETS_STYLISTIC).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.For]);
  }

  static new(given: Lasting<Json[]>): PreferForOf {
    return new PreferForOf();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<PreferForOf>>): void {
    const kind = stmt.kind();
    if (!(kind.kind === StmtKindTag.For && kind.init !== null && kind.test !== null && kind.update !== null)) return;
    const init = kind.init;
    const test = kind.test;
    const update = kind.update;
    const body = kind.body;
    const initKind = init.kind();
    if (initKind.kind !== StmtKindTag.Var) return;
    const declarations = initKind.value;
    const declarator = declarations.first(VarDecl);
    if (declarator === null) return;
    if (declarations.getLen(VarDecl) !== 1 || declarator.varKind() === VarKind.Const) return;
    const declaratorInit = declarator.init();
    if (!(declaratorInit !== null && isLiteral(declaratorInit, 0))) return;
    const indexName = declarator.pat().asIdent();
    if (indexName === null) return;
    const array = isLessThanLengthExpression(test, indexName);
    if (array === null) return;
    const isOxlint = cx.base.file.language.isOxlint;
    if (!isIncrement(update, indexName)) return;
    const indexVar = declarator.pat().symbol();
    if (indexVar === null) return;
    if (
      isOxlint &&
      (!oxlintChecksArray(array, indexVar) || isSomeAnd(declarator.init(), init => oxlintRejectsParentheses(init, test, update)))
    )
      return;
    if (isIndexOnlyUsedWithArray(body, indexVar, array)) {
      // oxlint reports everything between the parentheses.
      const reportSpan = isOxlint ? Span.new(init.span().start, update.span().end) : stmt.span();
      cx.report(reportSpan, PREFER_FOR_OF).calledWith(stmt).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_FOR_OF: Message = Message.new("preferForOf", "Expected a `for-of` loop instead of a `for` loop with this simple iteration.");

function isLiteral(e: Expr, value: number): boolean {
  "use inline";
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Number) {
    const n = kind.value;
    if (n === value) return true;
  }
  return false;
}

function isMatchingIdentifier(e: Expr, name: Name): boolean {
  return e.asIdent()?.eq2(name) === true;
}

/** Returns the `arr` in `name < arr.length`. */
function isLessThanLengthExpression(test: Expr, name: Name): Expr | null {
  const kind = test.kind();
  if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Lt)) return null;
  const { left, right } = kind;
  if (!isMatchingIdentifier(left, name)) return null;
  const rightKind = right.kind();
  let object: Expr;
  switch (rightKind.kind) {
    case ExprKindTag.Dot: {
      const obj = rightKind.obj;
      if (rightKind.name.name.is("length")) {
        object = obj;
        break;
      }
      return null;
    }
    case ExprKindTag.Index: {
      const { obj, index } = rightKind;
      if (test.file.language.isOxlint) {
        // oxlint also accepts `a["length"]`, but not `a[length]`.
        const kind = index.kind();
        if (kind.kind === ExprKindTag.String && kind.value.is("length")) object = obj;
        else if (kind.kind === ExprKindTag.Template && kind.value.asStatic()?.is("length") === true) object = obj;
        else return null;
        break;
      }
      const rightKindObj = rightKind.obj;
      if (rightKind.index.isIdent("length")) {
        object = rightKindObj;
        break;
      }
      return null;
    }
    default:
      return null;
  }
  // typescript-eslint has a `ChainExpression` there.
  return !right.isChainRoot() ? object : null;
}

/**
 * oxlint only checks a loop whose array is a name or a member expression that doesn't use the index: `a`, `a.b`,
 * `a[b]`.
 */
function oxlintChecksArray(array: Expr, indexVar: SemanticSymbol): boolean {
  if (!!array.isParenthesized()) return false;
  const tag = array.tag();
  if (!(tag === ExprTag.Ident || tag === ExprTag.Dot || tag === ExprTag.Index)) return false;
  const all = referenceList(indexVar.file).ofVariable(indexVar.index);
  const list = referenceList(indexVar.file).all.all();
  return !all.some(x => array.span().contains(new Reference(indexVar.file, list[x]).span()));
}

/**
 * True if a part of the loop header that oxlint matches is parenthesized. oxlint doesn't look through parentheses,
 * except around an assignment target.
 */
function oxlintRejectsParentheses(init: Expr, test: Expr, update: Expr): boolean {
  const assign = update.asAssign();
  const value = assign !== null ? assign[2] : null;
  const right = test.right();
  const parts: Lasting<(Expr | null)[]> = [
    init,
    test,
    test.left(),
    right,
    right !== null ? right.index() : null,
    update,
    value,
    value !== null ? value.left() : null,
    value !== null ? value.right() : null,
  ];
  const found = parts.some(item => {
    if (item === null) return false;
    return item.isParenthesized();
  });
  return found;
}

/** The kind of a node's parent in oxc's AST, as far as oxlint distinguishes them. */
const enum ParentKind {
  Delete,
  Update,
  /** An assignment to the node. */
  Assignment,
  /** `ArrayAssignmentTarget`, `ObjectAssignmentTarget` */
  Pattern,
  Member,
  Other,
}

/**
 * Returns the kind of `at`'s oxc parent, the parent itself, and whether `at` is assigned to there. `at` is an
 * expression or a property of a pattern.
 */
function oxcParent(at: Node): [ParentKind, Node, boolean] | null {
  const parent = nodeParent(at);
  if (at.kind === NodeKind.Expr && parent.kind === NodeKind.Expr) {
    const e = at.value;
    const parentExpr = parent.value;
    const kind = parentExpr.kind();
    switch (kind.kind) {
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Delete) return [ParentKind.Delete, parent, false];
        if (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) {
          return [ParentKind.Update, parent, true];
        }
        break;
      case ExprKindTag.Assign:
        if (kind.target.eq2(e) && !(parent.kind === NodeKind.Expr && parent.value.isAssignmentTarget())) {
          return [ParentKind.Assignment, parent, true];
        }
        return [ParentKind.Other, parent, kind.target.eq2(e)];
      case ExprKindTag.Array:
        if (parent.kind === NodeKind.Expr && parent.value.isAssignmentTarget()) return [ParentKind.Pattern, parent, true];
        break;
      case ExprKindTag.Spread:
        return [ParentKind.Other, parent, parent.kind === NodeKind.Expr && parent.value.isAssignmentTarget() && true];
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
        return [ParentKind.Member, parent, false];
    }
    return [ParentKind.Other, parent, false];
  }
  if (at.kind === NodeKind.Expr && parent.kind === NodeKind.Prop) {
    const e = at.value;
    const prop = parent.value;
    const it = prop.parent();
    if (it.kind === NodeKind.Expr && it.value.isAssignmentTarget()) {
      if (prop.kind() === PropKind.Shorthand) {
        // In oxc a shorthand property and its default are one node.
        return [ParentKind.Pattern, prop.parent(), true];
      }
      return [ParentKind.Other, parent, prop.value()?.eq2(e) === true];
    }
  }
  if (at.kind === NodeKind.Prop) return [ParentKind.Pattern, parent, true];
  return null;
}

/**
 * oxlint's test for an assignment to `member`, which looks at the two nearest ancestors. Parentheses count as
 * ancestors, except around an assignment target.
 */
function oxlintIsAssignee(member: Expr): boolean {
  let ancestorKinds: [ParentKind, ParentKind] = [ParentKind.Other, ParentKind.Other];
  const at: Node = { kind: NodeKind.Expr, value: member } as Node;
  let node = at;
  let parentheses: usize = 0;
  for (let i = 0; i < 2; i++) {
    const parentKind = oxcParent(node);
    if (parentKind === null) break;
    const [kind, parent, isAssignedTo] = parentKind;
    let holds = !isAssignedTo;
    if (holds) {
      if (node.kind === NodeKind.Expr && node.value.parens().length > parentheses) holds = true;
      else holds = false;
    }
    if (holds) {
      parentheses++;
      continue;
    }
    ancestorKinds = with2(ancestorKinds, i, kind);
    node = parent;
    parentheses = 0;
  }
  const [first, second]: [ParentKind, ParentKind] = ancestorKinds;
  return (
    !(first === ParentKind.Member || first === ParentKind.Other) ||
    (second === ParentKind.Pattern && (first as ParentKind) !== ParentKind.Member)
  );
}

function isIncrement(update: Expr, name: Name): boolean {
  const kind = update.kind();
  if (kind.kind === ExprKindTag.Unary && (kind.op === UnOp.PreInc || kind.op === UnOp.PostInc)) {
    return isMatchingIdentifier(kind.operand, name);
  }
  if (kind.kind === ExprKindTag.Assign) {
    const op = kind.op !== 255 ? (kind.op as BinOp) : null;
    const { target, value } = kind;
    if (isMatchingIdentifier(target, name)) {
      if (op !== null && op === BinOp.Add) return isLiteral(value, 1);
      if (op === null) {
        const kind = value.kind();
        if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) {
          const { left, right } = kind;
          return (isMatchingIdentifier(left, name) && isLiteral(right, 1)) || (isLiteral(left, 1) && isMatchingIdentifier(right, name));
        }
        return false;
      }
      return false;
    }
  }
  return false;
}

function isIndexOnlyUsedWithArray(body: Stmt, indexVar: SemanticSymbol, array: Expr): boolean {
  const body2 = body.span();
  const arrayText = array.text();
  const isOxlint = array.file.language.isOxlint;
  const all = referenceList(indexVar.file).ofVariable(indexVar.index);
  const list = referenceList(indexVar.file).all.all();
  const found = all.every(item => {
    const reference = new Reference(indexVar.file, list[item]);
    if (!body2.contains(reference.span())) return true;
    const id = reference.expr();
    if (id === null) return false;
    const parent = id.parent();
    if (parent.kind !== NodeKind.Expr) return false;
    const node = parent.value;
    const kind = node.kind();
    const x =
      kind.kind === ExprKindTag.Index && kind.index.eq2(id) && kind.obj.tag() !== ExprTag.This && isSame(kind.obj.text(), arrayText);
    return x && (isOxlint ? !id.isParenthesized() && !oxlintIsAssignee(node) : !isAssignee(node));
  });
  return found;
}
