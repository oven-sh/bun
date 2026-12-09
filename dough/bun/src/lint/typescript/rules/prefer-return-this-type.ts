"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { type Class, FnBodyKind, type Func, type Member } from "../../ast/decl.ts";
import { ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace2 } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On, PRESETS_STRICT_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { isUnionType } from "../../types/tsutils.ts";
import { EMPTY_ID_LIST, FLAGS_ABSTRACT, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce that `this` is used when only `this` type is returned. */
export class PreferReturnThisType implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("prefer-return-this-type", Kind.Suggestion)
      .withFixable(Fixable.Code)
      .withPresets(PRESETS_STRICT_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().getMembers();
  }

  static new(given: Lasting<Json[]>): PreferReturnThisType {
    return new PreferReturnThisType();
  }

  start(file: File): true | null {
    return file.hasClasses() ? true : null;
  }

  onMember(node: Member, cx: Pinned<Cx<PreferReturnThisType>>): void {
    const isOxlint = node.file.language.isOxlint;
    // tsgolint only listens to MethodDeclaration and PropertyDeclaration, abstract or not.
    if (!isOxlint && (node.flags() & FLAGS_ABSTRACT) !== 0) return;
    const kind = node.kind();
    let originalFunc: Func | null;
    switch (kind) {
      case MemberKind.Method:
        originalFunc = node.func();
        break;
      case MemberKind.Getter:
      case MemberKind.Setter:
      case MemberKind.Constructor:
        if (!isOxlint) {
          originalFunc = node.func();
          break;
        }
        originalFunc = null;
        break;
      case MemberKind.Property: {
        // tsgolint requires the initializer itself to be the function, not a ParenthesizedExpression.
        const init = node.init();
        const expr = init !== null && (!isOxlint || !init.isParenthesized()) ? init : null;
        originalFunc = expr !== null ? expr.asFn() : null;
        break;
      }
      default:
        originalFunc = null;
    }
    if (originalFunc === null) return;
    const returnType = originalFunc.returnType();
    if (returnType === null) return;
    const parent = node.parent();
    if (parent.kind !== NodeKind.Class) return;
    const originalClass = parent.value;
    const className = originalClass.getName();
    if (className === null) return;
    const found = tryGetNameInType(className.name, returnType, isOxlint);
    if (found === null) return;
    if (isFunctionReturningThis(originalFunc, originalClass, isOxlint)) {
      cx.report(found, USE_THIS_TYPE)
        .fix(fixer => pinned(fixerReplace2(fixer, found, "this")))
        .drop();
    }
  }
}

const USE_THIS_TYPE: Message = Message.new("useThisType", "Use `this` type instead.");

function tryGetNameInType(name: Name, typeNode: TypeNode, isOxlint: boolean): TypeNode | null {
  // tsgolint doesn't look into a ParenthesizedType.
  if (isOxlint && typeNode.isParenthesized()) return null;
  const kind = typeNode.kind();
  if (kind.kind === TypeKindTag.Ref) {
    const typeName = kind.name;
    return typeName.asIdent()?.name.eq2(name) === true ? typeNode : null;
  }
  if (kind.kind === TypeKindTag.Union) {
    const types = kind.value;
    let found: TypeNode | null = null;
    for (const type2 of types.each(TypeNode)) {
      const getNameInType = tryGetNameInType(name, type2, isOxlint);
      if (getNameInType !== null) {
        found = getNameInType;
        break;
      }
    }
    return found;
  }
  return null;
}

function isFunctionReturningThis(originalFunc: Func, originalClass: Class, isOxlint: boolean): boolean {
  if (originalFunc.thisParam() !== null) return false;
  const body = originalFunc.body();
  if (body.kind === FnBodyKind.None) return false;
  // For a class expression this is the constructor's type, which has no `this` type.
  const classType = originalClass.typeAtLocation();
  if (body.kind === FnBodyKind.Expr) {
    const body2 = body.value;
    return classType.thisType()?.eq2(body2.ty()) === true;
  }
  let hasReturnThis: boolean = false;
  const { file, id: at } = originalFunc;
  const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
  const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
  for (const id of ids) {
    const statement = Stmt.new(file, id);
    const kind = statement.kind();
    if (!(kind.kind === StmtKindTag.Return && kind.value !== null)) continue;
    const expr = kind.value;
    if (expr.kind().kind === ExprKindTag.This && !expr.isParenthesized()) {
      hasReturnThis = true;
      continue;
    }
    // In tsgolint a class expression's type isn't an InterfaceType, so only the `this` keyword counts.
    if (isOxlint && classType.thisType() === null) continue;
    const ty = expr.ty();
    if (classType.eq2(ty)) return false;
    if (classType.thisType()?.eq2(ty) === true) {
      hasReturnThis = true;
      continue;
    }
    if (!isOxlint && isUnionType(ty) && ty.types().contains(classType)) return false;
  }
  return hasReturnThis;
}
