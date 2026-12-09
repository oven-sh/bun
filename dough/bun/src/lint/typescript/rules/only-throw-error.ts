"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Vec } from "../../../../rust/vec.ts";
import { Param } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectArray, objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationKind,
  DeclarationTag,
  declarationIsCatchParameter,
  declarationKind_586,
  declarationNode,
  newDeclaration,
  variables,
} from "../../semantic/index.ts";
import { isThenable } from "../../types/tsutils.ts";
import { isErrorLike } from "../../types/utils/builtin-symbol-likes.ts";
import { isTypeAnyType, isTypeUnknownType } from "../../types/utils/predicates.ts";
import { parseCatchCall, parseThenCall } from "../../types/utils/promise-utils.ts";
import {
  type TypeOrValueSpecifier,
  parseTypeOrValueSpecifiers,
  typeMatchesSomeSpecifier,
} from "../../types/utils/type-or-value-specifier.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { TYPE_FLAGS_UNDEFINED } from "../../../sema/check/services/vocabulary.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow throwing non-`Error` values as exceptions. */
export class OnlyThrowError implements Value {
  constructor(
    readonly allow: Pinned<Vec<TypeOrValueSpecifier>>,
    readonly allowRethrowing: boolean,
    readonly allowThrowingAny: boolean,
    readonly allowThrowingUnknown: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("only-throw-error", Kind.Problem)
      .withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED)
      .getRequiresTypes()
      .withExtendsBaseRule("no-throw-literal");
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Throw]);
  }

  checkThrowArgument(statement: Stmt, cx: Pinned<Cx<OnlyThrowError>>): void {
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Throw) return;
    const node = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    if (!isOxlint && this.allowRethrowing && isRethrownError(node)) return;
    const ty = node.ty();
    if (ty.isUnresolved() || typeMatchesSomeSpecifier(ty, this.allow.all())) return;
    if (ty.hasFlags(TYPE_FLAGS_UNDEFINED)) {
      // tsgolint points at the statement.
      const reportSpan = isOxlint ? statement.span() : node.span();
      cx.report(reportSpan, UNDEF).claims(node).drop();
      return;
    }
    if (this.allowThrowingAny && isTypeAnyType(ty)) return;
    if (this.allowThrowingUnknown && isTypeUnknownType(ty)) return;
    // tsgolint checks this after the type, so a rethrown `undefined` is reported.
    if (isOxlint && this.allowRethrowing && isRethrownErrorTsgolint(node)) return;
    if (isErrorLike(ty)) return;
    if (isOxlint) {
      // tsgolint reports the `ParenthesizedExpression`.
      cx.report(node.outerSpan(), OBJECT).claims(node).drop();
      return;
    }
    cx.report(node, OBJECT).drop();
  }

  static new(options: Lasting<Json[]>): OnlyThrowError {
    const options2 = optionsObject(options, 0);
    return new OnlyThrowError(
      /* allow */ parseTypeOrValueSpecifiers(objectArray(options2, "allow")),
      /* allowRethrowing */ objectBoolOr(options2, "allowRethrowing", true),
      /* allowThrowingAny */ objectBoolOr(options2, "allowThrowingAny", true),
      /* allowThrowingUnknown */ objectBoolOr(options2, "allowThrowingUnknown", true),
    );
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<OnlyThrowError>>): void {
    this.checkThrowArgument(statement, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const OBJECT: Message = Message.new("object", "Expected an error object to be thrown.");
const UNDEF: Message = Message.new("undef", "Do not throw undefined.");

function isRethrownError(node: Expr): boolean {
  if (node.asIdent() === null) return false;
  const variable = node.symbol();
  if (variable === null) return false;
  const file = variable.file;
  const variable2 = variable.variable();
  const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
  let count = 0;
  for (const item of all) {
    const semanticDeclaration = newDeclaration(file, item);
    if (declarationKind_586(semanticDeclaration) === null) continue;
    if (declarationKind_586(semanticDeclaration) === DeclarationKind.Type) continue;
    count++;
  }
  if (count !== 1) return false;
  const variableFile = variable.file;
  const variable3 = variable.variable();
  const decls: Lasting<Decl[]> = variable3 !== null ? variables(variableFile).declarationsOf(variable3) : [];
  const file2 = variable.file;
  const variable4 = variable.variable();
  const decls2: Lasting<Decl[]> = variable4 !== null ? variables(file2).declarationsOf(variable4) : [];
  let def: Declaration | null = null;
  for (const item of decls2) {
    const semanticDeclaration = newDeclaration(file2, item);
    if (declarationKind_586(semanticDeclaration) === null) continue;
    def = semanticDeclaration;
    break;
  }
  if (def === null) return false;
  // try { /* ... */ } catch (x) { throw x; }
  if (declarationIsCatchParameter(def)) return true;
  // promise.catch(x => { throw x; })
  // promise.then(onFulfilled, x => { throw x; })
  const defNode = declarationNode(def);
  if (!(def.kind === DeclarationTag.Param && defNode !== null && defNode.kind === NodeKind.Func)) return false;
  const name = def.value;
  const func = defNode.value;
  const first = func.params().first(Param);
  const isFirstParameter = first !== null && first.pat().eq(name) && first.default() === null && !first.isRest();
  if (!func.isArrow() || !isFirstParameter) return false;
  const owner = func.owner();
  if (owner.kind !== NodeKind.Expr) return false;
  const arrow = owner.value;
  const parent = arrow.parent();
  if (parent.kind !== NodeKind.Expr) return false;
  const callExpression = parent.value;
  const call = parseCatchCall(callExpression);
  let handling: [Expr, Expr | null] | null;
  if (call !== null) {
    handling = [call.object, call.onRejected];
  } else {
    const call = parseThenCall(callExpression);
    handling = call !== null ? [call.object, call.onRejected] : null;
  }
  if (handling === null) return false;
  const [object, onRejected] = handling;
  return onRejected !== null && onRejected.eq2(arrow) && isThenable(node.file, object);
}

/** tsgolint's `isRethrownError`. Its tree has nodes for parentheses, and it uses the symbol's first declaration. */
function isRethrownErrorTsgolint(node: Expr): boolean {
  if (node.asIdent() === null || node.isParenthesized()) return false;
  const variable = node.symbol();
  if (variable === null) return false;
  const file = variable.file;
  const variable2 = variable.variable();
  const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
  let def: Declaration | null = null;
  for (const item of all) {
    const semanticDeclaration = newDeclaration(file, item);
    if (declarationKind_586(semanticDeclaration) !== null) {
      def = semanticDeclaration;
      break;
    }
  }
  if (def === null) return false;
  const defNode = declarationNode(def);
  if (def.kind === DeclarationTag.Var && defNode !== null && defNode.kind === NodeKind.VarDecl) {
    const name = def.value;
    const decl = defNode.value;
    // A name in `catch ({ a })` is declared by a `BindingElement`, not by the `CatchClause`.
    return declarationIsCatchParameter(def) && decl.pat().eq(name);
  }
  if (def.kind === DeclarationTag.Param && defNode !== null && defNode.kind === NodeKind.Func) {
    const name = def.value;
    const func = defNode.value;
    const first = func.params().first(Param);
    const isFirstParameter = first !== null && first.pat().eq(name) && !first.isRest();
    if (!func.isArrow() || !isFirstParameter) return false;
    const owner = func.owner();
    if (owner.kind !== NodeKind.Expr) return false;
    const arrow = owner.value;
    if (arrow.isParenthesized()) return false;
    const parent = arrow.parent();
    if (parent.kind !== NodeKind.Expr) return false;
    const callExpression = parent.value;
    const call = callExpression.asCall();
    if (call === null) return false;
    const callee = call.callee();
    if (callee.isParenthesized()) return false;
    // Only a `PropertyAccessExpression`: not `promise["catch"]`.
    const calleeKind = callee.kind();
    if (calleeKind.kind !== ExprKindTag.Dot) return false;
    const { obj, name: method } = calleeKind;
    const bytes = method.bytes();
    let isRejectionHandler: boolean;
    if (isText(bytes, "catch")) {
      const args = call.args().first(Expr);
      isRejectionHandler = args !== null && args.eq2(arrow);
    } else if (isText(bytes, "then")) {
      const args = call.args().get(1, Expr);
      isRejectionHandler =
        args !== null && args.eq2(arrow) && isSomeAnd(call.args().first(Expr), first => first.kind().kind !== ExprKindTag.Spread);
    } else {
      isRejectionHandler = false;
    }
    return isRejectionHandler && isThenable(node.file, obj);
  }
  return false;
}
