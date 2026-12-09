"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd } from "../../../../rust/core.ts";
import { bitOf } from "dough";
import type { Class } from "../../ast/decl.ts";
import { Expr, type ExprKind, ExprKindTag, getValueOfExprKind_7 } from "../../ast/expr.ts";
import { nodeAsExpr, nodeFile } from "../../ast/node.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject, optionsStr } from "../../options.ts";
import { getInnerExpression, staticPropertyName } from "../../oxlint/ast-util.ts";
import { isInRootScope } from "../../oxlint/import.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Scope, nodeScope, topLevelScope } from "../../semantic/index.ts";
import { fileNameOf, mentionsBit } from "../../source.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isMemberExpression } from "../../utils/ast-utils.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const EXPORTS_OR_MODULE_BITS: Lasting<u32[]> = bitsOfNames(["exports", "module"]);

/** Forbid CommonJS `require` calls and `module.exports` or `exports.*`. */
export class NoCommonjs implements Value {
  constructor(
    readonly allowPrimitiveModules: boolean,
    readonly allowRequire: boolean,
    readonly allowConditionalRequire: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-commonjs", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Dot, ExprTag.Index, ExprTag.Call]).withStmts([StmtTag.Interface]).classes();
  }

  static new(options: Lasting<Json[]>): NoCommonjs {
    const isLegacy = optionsStr(options, 0) === "allow-primitive-modules";
    const options2 = optionsObject(options, 0);
    return new NoCommonjs(
      isLegacy || objectBoolOr(options2, "allowPrimitiveModules", false),
      objectBoolOr(options2, "allowRequire", false),
      objectBoolOr(options2, "allowConditionalRequire", true),
    );
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    // Also `module`, because `mentionsAny` doesn't see private names like the one in `module.#exports`.
    if (EXPORTS_OR_MODULE_BITS.some(x => mentionsBit(file, x))) {
      on = on.withExprs([ExprTag.Dot, ExprTag.Index]);
      // In oxlint's AST the name after `implements`, or after an interface's `extends`, is a type name.
      if (!file.language.isOxlint) on = on.withStmts([StmtTag.Interface]).classes();
    }
    if (!this.allowRequire && mentionsBit(file, REQUIRE_BIT)) on = on.withExprs([ExprTag.Call]);
    return on.copy();
  }

  start(given: File): State | null {
    return State.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoCommonjs, State>>): void {
    "use inline";
    const tag = e.tag();
    if (tag === ExprTag.Dot || tag === ExprTag.Index) {
      this.checkMember(e, cx);
      return;
    }
    if (tag === ExprTag.Call) this.checkCall(e, cx);
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoCommonjs, State>>): void {
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.Interface) {
      const interface_ = kind.value;
      for (const ty of interface_.extends().each(TypeNode)) checkHeritage(ty, cx);
    }
  }

  onClass(class_: Class, cx: Pinned<Cx<NoCommonjs, State>>): void {
    for (const ty of class_.implements().each(TypeNode)) checkHeritage(ty, cx);
  }

  allowPrimitive(member: Expr): boolean {
    if (!(this.allowPrimitiveModules && !member.isChainRoot())) return false;
    const it = nodeAsExpr(member.parent());
    const exprKind: [ExprKind, boolean] | null = it !== null ? [it.kind(), it.isAssignmentTarget()] : null;
    return (
      exprKind !== null &&
      exprKind[0].kind === ExprKindTag.Assign &&
      !exprKind[1] &&
      getValueOfExprKind_7(exprKind[0]).tag() !== ExprTag.Object
    );
  }

  checkMember(member: Expr, cx: Pinned<Cx<NoCommonjs, State>>): void {
    const object = member.object();
    if (object === null) return;
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint looks through TypeScript wrappers such as `as` and `!`.
    const object2 = isOxlint ? getInnerExpression(object) : object;
    const isModule = object2.isIdent("module");
    if ((!isModule && !object2.isIdent("exports")) || !isMemberExpression(member)) return;
    if (!isOxlint) {
      const isReported = isModule
        ? isPropertyNamedExports(member) && !this.allowPrimitive(member)
        : !declaresExports(nodeScope({ kind: NodeKind.Expr, value: member }));
      if (isReported) cx.report(member, EXPORT_MESSAGE).drop();
      return;
    }
    // oxlint also accepts a property name written as a string, puts the name in the message, and checks whether
    // anything around the member creates a scope.
    const propertyName = staticPropertyName(member);
    if (propertyName === null) return;
    if (!isModule && !isInRootScope({ kind: NodeKind.Expr, value: member }, cx.state.rootScope)) return;
    if (!isModule) {
      cx.report(member, OXLINT).data("name", "export").data("actual", propertyName).drop();
      return;
    }
    if (!propertyName.is("exports")) return;
    if (!this.allowPrimitiveModules) cx.report(member, OXLINT).data("name", "export").data("actual", propertyName).drop();
    const memberGrandparent = grandparent(member);
    let isReportedAgain: boolean;
    switch (memberGrandparent.kind) {
      case GrandparentKind.AssignmentStatement: {
        const right = memberGrandparent.value;
        isReportedAgain =
          right.isParenthesized() ||
          holdsFor(right.tag(), tag => !(tag === ExprTag.Fn || tag === ExprTag.String || tag === ExprTag.Template));
        break;
      }
      case GrandparentKind.Assignment: {
        const right = memberGrandparent.value;
        isReportedAgain = right.tag() === ExprTag.Object;
        break;
      }
      case GrandparentKind.Other:
        isReportedAgain = true;
        break;
    }
    if (isReportedAgain) cx.report(member, OXLINT).data("name", "export").data("actual", propertyName).drop();
  }

  checkCall(e: Expr, cx: Pinned<Cx<NoCommonjs, State>>): void {
    const call = e.asCall();
    if (call === null) return;
    const callee = call.callee();
    const arguments_ = call.args();
    const isOxlint = cx.base.file.language.isOxlint;
    const path = arguments_.first(Expr);
    if (!(path !== null && arguments_.getLen(Expr) === 1 && callee.isIdent("require"))) return;
    // upstream's `isLiteralString`
    const kind = path.kind();
    const isLiteralString =
      kind.kind === ExprKindTag.String ? true : kind.kind === ExprKindTag.Template ? kind.value.getExprs().isEmpty(Expr) : false;
    // oxlint's AST keeps parentheses as nodes.
    if (!isLiteralString || (isOxlint && (callee.isParenthesized() || path.isParenthesized()))) return;
    // oxlint only checks this if the option is set, for any kind of file, and a block counts as a scope.
    const isAtTheTop = isOxlint
      ? !this.allowConditionalRequire || isInRootScope({ kind: NodeKind.Expr, value: e }, cx.state.rootScope)
      : nodeScope({ kind: NodeKind.Expr, value: e }).variableScope().isTopLevelOfModule();
    if (
      !isAtTheTop ||
      (this.allowConditionalRequire &&
        cx.state.conditional.find({ kind: NodeKind.Expr, value: e }, (given: Node, parent: Node): true | null => {
          let holds: boolean;
          if (parent.kind === NodeKind.Stmt) {
            const stmt = parent.value;
            const tag = stmt.tag();
            if (tag === StmtTag.If || tag === StmtTag.Try) holds = true;
            else holds = false;
          } else if (parent.kind === NodeKind.Expr) {
            const e = parent.value;
            holds =
              e.tag() === ExprTag.Cond ||
              isSomeAnd(e.binaryOp(), binaryOp => binaryOp === BinOp.And || binaryOp === BinOp.Or || binaryOp === BinOp.Nullish);
          } else {
            holds = false;
          }
          return holds ? true : null;
        }) !== null)
    ) {
      return;
    }
    if (!isOxlint) {
      cx.report(callee, IMPORT_MESSAGE).drop();
      return;
    }
    if (topLevelScope(cx.base.file).get("require") === null) {
      // oxlint ignores a `require` that the file declares, and reports the call.
      cx.report(e, OXLINT).data("name", "import").data("actual", "require").drop();
    }
  }
}

const EXPORT_MESSAGE: Message = Message.new("", 'Expected "export" or "export default"');
const IMPORT_MESSAGE: Message = Message.new("", 'Expected "import" instead of "require()"');
const OXLINT: Message = Message.new("", "Expected {{name}} instead of {{actual}}");

export class State implements Value {
  constructor(
    readonly rootScope: Pinned<AncestorMemo<true>>,
    /** Caches whether a node is inside an `if`, a `try`, a `? :` or an operand of `&&`, `||` or `??`. */
    readonly conditional: Pinned<AncestorMemo<true>>,
  ) {}

  static default(): State {
    "use inline";
    return new State(AncestorMemo.default(), AncestorMemo.default());
  }
}

/** The node two levels above a member expression in oxc's AST. */
const enum GrandparentKind {
  /** An expression statement that's an assignment, with the assignment's right side. */
  AssignmentStatement,
  /** An assignment, with its right side. */
  Assignment,
  Other,
}
type Grandparent =
  | { readonly kind: GrandparentKind.AssignmentStatement; readonly value: Expr }
  | { readonly kind: GrandparentKind.Assignment; readonly value: Expr }
  | { readonly kind: GrandparentKind.Other };

/**
 * Returns how many nodes oxc's AST has around `e` that aren't nodes here: a `ChainExpression`, and one per pair of
 * parentheses unless `e` is an assignment target.
 */
function wrappers(e: Expr): usize {
  const expr = nodeAsExpr(e.parent());
  const parent = expr !== null ? expr.kind() : null;
  const isTarget = parent !== null && parent.kind === ExprKindTag.Assign && parent.target.eq2(e);
  const isChainRoot = bitOf(e.isChainRoot());
  let x: usize;
  if (e.isParenthesized() && !isTarget) {
    const rest = e.parens();
    x = rest.length;
  } else {
    x = 0;
  }
  return isChainRoot + x;
}

function rightOfAssignment(node: Node): Expr | null {
  const expr = nodeAsExpr(node);
  const exprKind = expr !== null ? expr.kind() : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.Assign) return exprKind.value;
  return null;
}

function grandparent(member: Expr): Grandparent {
  const parent = member.parent();
  const memberWrappers = wrappers(member);
  if (memberWrappers === 1) {
    const right = rightOfAssignment(parent);
    return right !== null ? { kind: GrandparentKind.Assignment, value: right } : { kind: GrandparentKind.Other };
  }
  if (memberWrappers === 0 && parent.kind === NodeKind.Expr) {
    const e = parent.value;
    if (wrappers(e) === 0) {
      const above = e.parent();
      const right = rightOfAssignment(parent);
      if (above.kind === NodeKind.Stmt && right !== null) {
        const stmt = above.value;
        if (stmt.tag() === StmtTag.Expr) return { kind: GrandparentKind.AssignmentStatement, value: right };
      }
      const expr = rightOfAssignment(above);
      return expr !== null ? { kind: GrandparentKind.Assignment, value: expr } : { kind: GrandparentKind.Other };
    }
  }
  return { kind: GrandparentKind.Other };
}

/** `node.property.name === 'exports'`: true for an identifier, even in brackets, and for a private name. */
function isPropertyNamedExports(member: Expr): boolean {
  const kind = member.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const bytes = kind.name.bytes();
    if (isText(bytes, "exports") || isText(bytes, "#exports")) return true;
    return false;
  }
  if (kind.kind === ExprKindTag.Index) return kind.index.isIdent("exports");
  return false;
}

/** `scope.variables.some((variable) => variable.name === 'exports')` */
function declaresExports(scope: Scope): boolean {
  "use inline";
  return scope.variable(fileNameOf(nodeFile(scope.node()), "exports")) !== null;
}

/** `interface A extends exports.B`, `class A implements exports.B`: typescript-eslint has a `MemberExpression` there. */
function checkHeritage(ty: TypeNode, cx: Pinned<Cx<NoCommonjs, State>>): void {
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Ref) return;
  const name = kind.name;
  const object = name.get(0);
  const property = name.get(1);
  if (!(object !== null && property !== null)) return;
  const bytes = object.bytes();
  const isReported = isText(bytes, "module")
    ? property.name.is("exports")
    : isText(bytes, "exports") && !declaresExports(nodeScope({ kind: NodeKind.Type, value: ty }));
  if (isReported) cx.report(object.span().to(property.span()), EXPORT_MESSAGE).drop();
}
