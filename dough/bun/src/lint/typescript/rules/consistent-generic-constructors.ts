"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { OfSemanticScopeAndNameName } from "../../../common/manuals.ts";
import { KeyKindTag, type Member, type Param } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import type { VarDecl } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerRemove } from "../../fix.ts";
import { objectBoolOr, objectOf, optionsStr } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, PRESETS_STYLISTIC } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Scope } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { commentsIn, skipTrivia } from "../../tokens/index.ts";
import { isReferenceToGlobal } from "./no-wrapper-object-types.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { ExprTag, FLAGS_ABSTRACT, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Enforce specifying generic type arguments on type annotation or constructor name of a
 * constructor call.
 */
export class ConsistentGenericConstructors implements Value {
  constructor(readonly prefersTypeAnnotation: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("consistent-generic-constructors", Kind.Suggestion).withFixable(Fixable.Code).withPresets(PRESETS_STYLISTIC);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(options: Lasting<Json[]>): ConsistentGenericConstructors {
    "use inline";
    return new ConsistentGenericConstructors(optionsStr(options, 0) === "type-annotation");
  }

  start(given: File): Pinned<HashMap<[Scope, Name], boolean, typeof OfSemanticScopeAndNameName>> | null {
    return HashMap.default2(OfSemanticScopeAndNameName);
  }

  onExpr(
    rhs: Expr,
    cx: Pinned<Cx<ConsistentGenericConstructors, Pinned<HashMap<[Scope, Name], boolean, typeof OfSemanticScopeAndNameName>>>>,
  ): void {
    const call = rhs.asNew();
    if (call === null) return;
    const callee = call.callee();
    const calleeName = callee.asIdent();
    if (calleeName === null) return;
    // For oxlint `(A)` isn't a name.
    if (callee.isParenthesized() && cx.base.file.language.isOxlint) return;
    if (call.typeArgs().isEmpty(TypeNode) === this.prefersTypeAnnotation) return;
    const owner = ownerOf(rhs);
    if (owner === null) return;
    const typeArgs = call.typeArgs().angleBracketsSpan();
    if (typeArgs !== null) {
      if (ownerTy(owner) !== null) return;
      // oxlint points at the type arguments.
      const reportSpan = cx.base.file.language.isOxlint ? typeArgs : ownerSpan(owner, rhs);
      const gone = pinned(
        cx.report(reportSpan, PREFER_TYPE_ANNOTATION).fix((fixer: File): [Pinned<Fix>, Pinned<Fix>] => {
          const annotation = pinned(Buf.ofText(": "));
          annotation.add(callee.text());
          annotation.add(slice(fixer, typeArgs));
          return [pinned(fixerRemove(fixer, typeArgs)), fixerInsertAfter(fixer, Span.empty(ownerEndOfName(owner, fixer)), annotation)];
        }),
      );
      gone.drop();
      return;
    }
    const lhs = ownerTy(owner);
    if (lhs === null) return;
    const kind = lhs.kind();
    if (kind.kind !== TypeKindTag.Ref) return;
    const { name, args } = kind;
    // For oxlint `(A<B>)` isn't a reference.
    if (lhs.isParenthesized() && cx.base.file.language.isOxlint) return;
    const ident = name.asIdent();
    if (ident === null) return;
    const typeName = ident.name;
    if (
      !typeName.eq2(calleeName) ||
      args.isEmpty(TypeNode) ||
      (typeName.isAny(BUILT_IN_ARRAYS) && isReferenceToGlobal(typeName, lhs, cx.state)) ||
      objectBoolOr(objectOf(cx.base.file.language.parserOptions), "isolatedDeclarations", false)
    )
      return;
    const typeArgs2 = args.angleBracketsSpan();
    if (typeArgs2 === null) return;
    // oxlint points at the annotation.
    const reportSpan = cx.base.file.language.isOxlint ? lhs.annotationSpan() : ownerSpan(owner, rhs);
    const gone = pinned(
      cx.report(reportSpan, PREFER_CONSTRUCTOR).fix((fixer: File): [Pinned<Fix>, Pinned<Fix>] => {
        const annotation = lhs.annotationSpan();
        const text = pinned(new Buf());
        const iterator = pinned(commentsIn(fixer, annotation));
        for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
          if (!typeArgs2.contains(comment.span())) text.add(comment.text());
        }
        text.add(slice(fixer, typeArgs2));
        const afterCallee = skipTrivia(fixer.hir.text, callee.span().end);
        if (!(afterCallee < fixer.hir.text.length && fixer.hir.text[afterCallee] === ch("("))) text.addShort(0x2928n, 2);
        return [pinned(fixerRemove(fixer, annotation)), fixerInsertAfter(fixer, callee, text)];
      }),
    );
    gone.drop();
  }
}

const PREFER_CONSTRUCTOR: Message = Message.new(
  "preferConstructor",
  "The generic type arguments should be specified as part of the constructor type arguments.",
);

const PREFER_TYPE_ANNOTATION: Message = Message.new(
  "preferTypeAnnotation",
  "The generic type arguments should be specified as part of the type annotation.",
);

const BUILT_IN_ARRAYS: Lasting<string[]> = [
  "Float32Array",
  "Float64Array",
  "Int16Array",
  "Int32Array",
  "Int8Array",
  "Uint16Array",
  "Uint32Array",
  "Uint8Array",
  "Uint8ClampedArray",
];

/** The thing a `new` expression initializes. */
const enum OwnerKind {
  /** `VariableDeclarator` */
  Var,
  /** `PropertyDefinition`, `AccessorProperty` */
  Member,
  /** `:matches(FunctionDeclaration, FunctionExpression) > AssignmentPattern` */
  Param,
}
type Owner =
  | { readonly kind: OwnerKind.Var; readonly value: VarDecl }
  | { readonly kind: OwnerKind.Member; readonly value: Member }
  | { readonly kind: OwnerKind.Param; readonly value: Param };

function ownerOf(rhs: Expr): Owner | null {
  const isOxlint = rhs.file.language.isOxlint;
  // oxlint looks through `as`, `satisfies` and `!`.
  while (isOxlint) {
    const rhsParent = rhs.parent();
    if (rhsParent.kind !== NodeKind.Expr) break;
    const parent = rhsParent.value;
    if (!!parent.skipTypeWrappers().eq2(parent)) break;
    rhs = parent;
  }
  const parent = rhs.parent();
  switch (parent.kind) {
    case NodeKind.VarDecl: {
      const decl = parent.value;
      if (decl.init()?.eq2(rhs) === true) {
        // oxlint looks at every parameter.
        return { kind: OwnerKind.Var, value: decl };
      }
      break;
    }
    case NodeKind.Member: {
      const member = parent.value;
      if (member.init()?.eq2(rhs) === true && member.kind() === MemberKind.Property && (member.flags() & FLAGS_ABSTRACT) === 0) {
        return { kind: OwnerKind.Member, value: member };
      }
      break;
    }
    case NodeKind.Param: {
      const param = parent.value;
      if (
        param.default()?.eq2(rhs) === true &&
        (isOxlint || (!param.isParameterProperty() && isSomeAnd(param.func(), func => !func.isArrow() && func.hasBody())))
      ) {
        return { kind: OwnerKind.Param, value: param };
      }
      break;
    }
  }
  return null;
}

function ownerTy(self: Owner): TypeNode | null {
  switch (self.kind) {
    case OwnerKind.Var:
      return self.value.ty();
    case OwnerKind.Member:
      return self.value.ty();
    case OwnerKind.Param:
      return self.value.ty();
  }
}

function ownerSpan(self: Owner, rhs: Expr): Span {
  switch (self.kind) {
    case OwnerKind.Var:
      return self.value.span();
    case OwnerKind.Member:
      return self.value.span();
    case OwnerKind.Param: {
      const param = self.value;
      return Span.new(param.pat().span().start, rhs.outerSpan().end);
    }
  }
}

/** Returns where a type annotation goes. */
function ownerEndOfName(self: Owner, file: File): u32 {
  switch (self.kind) {
    case OwnerKind.Var:
      return self.value.pat().span().end;
    case OwnerKind.Param:
      return self.value.pat().span().end;
    case OwnerKind.Member: {
      const member = self.value;
      const key = member.key();
      if (key !== null) {
        const kind = key.kind;
        if (kind.kind === KeyKindTag.Computed) {
          const e = kind.value;
          // The token after the expression, as upstream.
          return (skipTrivia(file.hir.text, e.span().end) + 1) >>> 0;
        }
        return key.span(file).end;
      }
      return member.span().start;
    }
  }
}
