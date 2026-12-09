"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isSame, startsWithText } from "../../../../rust/bytes.ts";
import { type Func, type Key, KeyKindTag } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Ident, Name } from "../../ast/name.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx, IntoTextPutInto } from "../../context.ts";
import { objectBoolOr, optionsFirstObject, optionsStr } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type SpannedSpan, spannedSpan } from "../../span.ts";
import { getStaticPropertyName, isLiteral, isSpecificMemberAccess } from "../../utils/ast-utils.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { isIdentifierEs5, isIdentifierEs6 } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { FLAGS_ACCESSOR, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require function names to match the name of the variable or property to which they are assigned. */
export class FuncNameMatching implements Value {
  constructor(
    readonly isNever: boolean,
    readonly considerPropertyDescriptor: boolean,
    readonly includeModuleExports: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("func-name-matching", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  /** ESLint's `shouldWarn`. */
  shouldWarn(bytes: Bytes, bytes2: Bytes): boolean {
    return isSame(bytes, bytes2) === this.isNever;
  }

  report<U extends SpannedSpan, V extends IntoTextPutInto>(
    cx: Pinned<Cx<FuncNameMatching>>,
    node: U,
    name: V,
    funcName: Ident,
    isProp: boolean,
  ): void {
    const message =
      !this.isNever && isProp
        ? MATCH_PROPERTY
        : !this.isNever && !isProp
          ? MATCH_VARIABLE
          : this.isNever && isProp
            ? NOT_MATCH_PROPERTY
            : NOT_MATCH_VARIABLE;
    // oxlint reports at the function's name.
    const reportSpan = cx.base.file.language.isOxlint ? funcName.span() : spannedSpan(node);
    cx.report(reportSpan, message).data("name", name).data("funcName", funcName).drop();
  }

  checkAssignment(assignment: Expr, function_: Expr, funcName: Ident, cx: Pinned<Cx<FuncNameMatching>>): void {
    const assign = assignment.asAssign();
    if (assign === null) return;
    const target = assign[1];
    if (!assign[2].eq2(function_) || isAssignmentTarget(assignment)) return;
    const kind = target.kind();
    let isProp: boolean;
    switch (kind.kind) {
      case ExprKindTag.Ident:
        isProp = false;
        break;
      case ExprKindTag.Dot:
        isProp = true;
        break;
      case ExprKindTag.Index:
        if (isLiteral(kind.index)) {
          isProp = true;
          break;
        }
        return;
      default:
        return;
    }
    if (!this.includeModuleExports && isModuleExports(target)) return;
    const targetName = target.asIdent();
    const name: Cow<Bytes, Pinned<Buf>> | null =
      targetName !== null ? { kind: CowKind.Borrowed, value: targetName.bytes() } : getStaticPropertyName(target);
    // Upstream doesn't pass the ECMAScript version here.
    if (name !== null && isIdentifierEs5(cowDeref_U8s(name)) && this.shouldWarn(cowDeref_U8s(name), funcName.bytes())) {
      this.report(cx, assignment, name, funcName, isProp);
    }
  }

  /** `node` is a `Prop` or a `Member` whose value is the function. */
  checkProperty(node: Node, key: Key, funcName: Ident, cx: Pinned<Cx<FuncNameMatching>>): void {
    const kind = key.kind;
    if (kind.kind !== KeyKindTag.Ident) {
      const isIdentifier = cx.base.file.language.ecmaVersion >= 2015 ? isIdentifierEs6 : isIdentifierEs5;
      const value = stringLiteralKey(key, cx.base.file);
      if (value !== null && isIdentifier(value.bytes()) && this.shouldWarn(value.bytes(), funcName.bytes()))
        this.report<Node, Name>(cx, node, value, funcName, true);
      return;
    }
    const propertyName = kind.value;
    if (this.considerPropertyDescriptor && propertyName.is("value") && node.kind === NodeKind.Prop) {
      const prop = node.value;
      const parent = prop.parent();
      if (parent.kind === NodeKind.Expr) {
        const descriptor = parent.value;
        const owner = descriptor.parent();
        if (isPropertyCall(owner, "Object", "defineProperty") || isPropertyCall(owner, "Reflect", "defineProperty")) {
          const expr = nodeAsExpr(owner);
          const call = expr !== null ? expr.asCall() : null;
          const property = call !== null ? call.args().get(1, Expr) : null;
          const value = property !== null ? property.asString() : null;
          if (value !== null && this.shouldWarn(value.bytes(), funcName.bytes())) this.report<Node, Name>(cx, node, value, funcName, true);
          return;
        }
        if (owner.kind === NodeKind.Prop) {
          const outer = owner.value;
          if (!outer.isJsxAttribute()) {
            const parent = outer.parent();
            if (parent.kind === NodeKind.Expr) {
              const descriptors = parent.value;
              if (
                isPropertyCall(descriptors.parent(), "Object", "defineProperties") ||
                isPropertyCall(descriptors.parent(), "Object", "create")
              ) {
                // `key.name`, which is `undefined` for a key that isn't an identifier.
                const key = outer.key();
                const keyKind = key !== null ? key.kind : null;
                if (keyKind !== null && keyKind.kind === KeyKindTag.Ident) {
                  const name = keyKind.value;
                  if (this.shouldWarn(name.bytes(), funcName.bytes())) this.report<Node, Name>(cx, node, name, funcName, true);
                } else if (
                  keyKind !== null &&
                  (keyKind.kind === KeyKindTag.String || keyKind.kind === KeyKindTag.Number) &&
                  !this.isNever
                ) {
                  this.report<Node, string>(cx, node, "undefined", funcName, true);
                }
                return;
              }
            }
          }
        }
      }
    }
    if (this.shouldWarn(propertyName.bytes(), funcName.bytes())) this.report<Node, Name>(cx, node, propertyName, funcName, true);
  }

  static new(options: Lasting<Json[]>): FuncNameMatching {
    "use inline";
    const object = optionsFirstObject(options);
    return new FuncNameMatching(
      optionsStr(options, 0) === "never",
      objectBoolOr(object, "considerPropertyDescriptor", false),
      objectBoolOr(object, "includeCommonJSModuleExports", false),
    );
  }

  onFunc(func: Func, cx: Pinned<Cx<FuncNameMatching>>): void {
    "use inline";
    if (func.kind() === FnKind.Expr) {
      const funcName = func.getName();
      if (funcName !== null) this.checkFunction(func, funcName, cx);
    }
  }

  checkFunction(func: Func, funcName: Ident, cx: Pinned<Cx<FuncNameMatching>>): void {
    "use noinline";
    const owner = func.owner();
    if (owner.kind !== NodeKind.Expr) return;
    const function_ = owner.value;
    const parent = function_.parent();
    switch (parent.kind) {
      case NodeKind.VarDecl: {
        const declarator = parent.value;
        const name = declarator.pat().asIdent();
        if (name !== null && this.shouldWarn(name.bytes(), funcName.bytes())) {
          this.report(cx, declarator, name, funcName, false);
          return;
        }
        return;
      }
      case NodeKind.Expr: {
        const assignment = parent.value;
        this.checkAssignment(assignment, function_, funcName, cx);
        return;
      }
      case NodeKind.Prop: {
        const prop = parent.value;
        if (prop.value()?.eq2(function_) === true && !prop.isJsxAttribute()) {
          const key = prop.key();
          if (key !== null) {
            this.checkProperty({ kind: NodeKind.Prop, value: prop }, key, funcName, cx);
            return;
          }
        }
        return;
      }
      case NodeKind.Member: {
        const member = parent.value;
        if (member.init()?.eq2(function_) === true && (member.flags() & FLAGS_ACCESSOR) === 0) {
          const key = member.key();
          if (key !== null) {
            this.checkProperty({ kind: NodeKind.Member, value: member }, key, funcName, cx);
            return;
          }
        }
        return;
      }
      default:
        return;
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const MATCH_PROPERTY: Message = Message.new("matchProperty", "Function name `{{funcName}}` should match property name `{{name}}`.");
const MATCH_VARIABLE: Message = Message.new("matchVariable", "Function name `{{funcName}}` should match variable name `{{name}}`.");

const NOT_MATCH_PROPERTY: Message = Message.new(
  "notMatchProperty",
  "Function name `{{funcName}}` should not match property name `{{name}}`.",
);

const NOT_MATCH_VARIABLE: Message = Message.new(
  "notMatchVariable",
  "Function name `{{funcName}}` should not match variable name `{{name}}`.",
);

/** ESLint's `isModuleExports`: `module.exports` or `module["exports"]`. */
function isModuleExports(pattern: Expr): boolean {
  const kind = pattern.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    return obj.isIdent("module") && name.name.is("exports");
  }
  if (kind.kind === ExprKindTag.Index) {
    const { obj, index } = kind;
    return obj.isIdent("module") && index.asString()?.is("exports") === true;
  }
  return false;
}

/** ESLint's `isPropertyCall`: `node` is a call of `objectName.functionName`. */
function isPropertyCall(node: Node, objectName: string, functionName: string): boolean {
  const expr = nodeAsExpr(node);
  const call = expr !== null ? expr.asCall() : null;
  return call !== null && isSpecificMemberAccess(call.callee(), objectName, functionName);
}

/** Returns the value of a string literal key, computed or not. */
function stringLiteralKey(key: Key, file: File): Name | null {
  const kind = key.kind;
  switch (kind.kind) {
    case KeyKindTag.String:
      return kind.value;
    case KeyKindTag.ComputedString: {
      const value = kind.value;
      const isTemplate = startsWithText(slice(file, key.innerSpan(file)), "`");
      return !isTemplate ? value : null;
    }
    case KeyKindTag.Computed:
      return kind.value.asString();
    default:
      return null;
  }
}
