"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, kept } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd, unreachable } from "../../../../rust/core.ts";
import { Vec, isSameList, pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { type Func, Member, type Param } from "../../ast/decl.ts";
import { ExprKindTag } from "../../ast/expr.ts";
import { type List, body, slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAncestors, nodeFile } from "../../ast/node.ts";
import { PatTag } from "../../ast/pat.ts";
import { Stmt, StmtKindTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode, TypeTag } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBool as lintOptionsObjectBool, objectBoolOr, objectHas, objectStrings, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On, PRESETS_STRICT } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { estreeTypeName } from "../../utils/estree-compat.ts";
import { hasOverloadSignatures } from "../../utils/ts-utils/member-access.ts";
import { ExprTag, FLAGS_DEFAULT, FLAGS_EXPORT, type Flags, FnKind, Keyword } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `void` type outside of generic or return types. */
export class NoInvalidVoidType implements Value {
  constructor(
    readonly allowsThisParameter: boolean,
    readonly generics: Generics,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-invalid-void-type", Kind.Problem).withPresets(PRESETS_STRICT);
  }

  static get ON(): Pinned<On> {
    return On.new().withTypes([TypeTag.Keyword]);
  }

  /** `ty` is an argument of the type or the class `name`. */
  checkGenericTypeArgument(ty: TypeNode, name: Span | null, cx: Pinned<Cx<NoInvalidVoidType, Pinned<AncestorMemo<Node>>>>): void {
    const generics = this.generics;
    switch (generics.kind) {
      case GenericsKind.Allowed:
        return;
      case GenericsKind.Forbidden:
        cx.report(ty, this.allowsThisParameter ? INVALID_VOID_NOT_RETURN_OR_THIS_PARAM : INVALID_VOID_NOT_RETURN).drop();
        return;
      case GenericsKind.Only: {
        const allowed = generics.value;
        if (name === null) return;
        const nameText = slice(cx.base.file, name);
        const all = allowed.all();
        let found: boolean = false;
        for (const item of all) {
          const vec = pinned(new Vec<u8>());
          for (const item of nameText) {
            if (item === ch(" ")) continue;
            vec.push(item);
          }
          const vec2 = pinned(new Vec<u8>());
          vec2.reserve(item.length);
          for (const item2 of item) vec2.push(item2);
          if (isSameList(vec.all(), vec2.all(), (x, y) => x === y)) {
            found = true;
            break;
          }
        }
        if (!found) {
          const report = pinned(cx.report(ty, INVALID_VOID_FOR_GENERIC));
          const buf = pinned(new Buf());
          for (const item of nameText) {
            if (item === ch(" ")) continue;
            buf.push(item);
          }
          report.data("generic", buf).drop();
          return;
        }
        return;
      }
    }
    unreachable();
  }

  /** True if `void` is valid as `parent`'s type annotation or type argument. */
  isValidIn(parent: Node): boolean {
    const asTypeArgument = this.generics.kind === GenericsKind.Allowed;
    switch (parent.kind) {
      case NodeKind.Func:
        // A return type.
        return true;
      case NodeKind.Param: {
        const param = parent.value;
        // It's invalid as an identifier's annotation, but valid on any other pattern.
        return param.isRest() || param.pat().tag() !== PatTag.Ident;
      }
      case NodeKind.VarDecl: {
        const declaration = parent.value;
        return declaration.pat().tag() !== PatTag.Ident;
      }
      case NodeKind.Member: {
        const typeName = estreeTypeName(parent);
        if (typeName === "TSAbstractPropertyDefinition" || typeName === "TSAbstractAccessorProperty") return true;
        return false;
      }
      case NodeKind.Class:
        return asTypeArgument;
      case NodeKind.Expr: {
        const kind = parent.value.kind();
        if (
          kind.kind === ExprKindTag.New ||
          kind.kind === ExprKindTag.TaggedTemplate ||
          kind.kind === ExprKindTag.Instantiation ||
          kind.kind === ExprKindTag.Jsx
        )
          return asTypeArgument;
        return false;
      }
      case NodeKind.Type:
        switch (parent.value.kind().kind) {
          case TypeKindTag.Predicate:
            return true;
          case TypeKindTag.Ref:
          case TypeKindTag.Heritage:
          case TypeKindTag.Import:
          case TypeKindTag.Typeof:
            return asTypeArgument;
          default:
            return false;
        }
        break;
      default:
        return false;
    }
  }

  report(ty: TypeNode, isInUnion: boolean, cx: Pinned<Cx<NoInvalidVoidType, Pinned<AncestorMemo<Node>>>>): void {
    const allowsGenerics = this.generics.kind !== GenericsKind.Forbidden;
    const gone = pinned(
      cx.report(
        ty,
        allowsGenerics && this.allowsThisParameter
          ? INVALID_VOID_NOT_RETURN_OR_THIS_PARAM_OR_GENERIC
          : allowsGenerics && !this.allowsThisParameter && isInUnion
            ? INVALID_VOID_UNION_CONSTITUENT
            : allowsGenerics && !this.allowsThisParameter
              ? INVALID_VOID_NOT_RETURN_OR_GENERIC
              : !allowsGenerics && this.allowsThisParameter
                ? INVALID_VOID_NOT_RETURN_OR_THIS_PARAM
                : INVALID_VOID_NOT_RETURN,
      ),
    );
    gone.drop();
  }

  /**
   * oxlint's rule. It lists the positions where `void` is valid. Everything else is invalid, including anything in
   * parentheses.
   */
  checkAsOxlint(ty: TypeNode, cx: Pinned<Cx<NoInvalidVoidType, Pinned<AncestorMemo<Node>>>>): void {
    const parent = ty.parent();
    matched: {
      if (ty.isParenthesized()) break matched;
      switch (parent.kind) {
        case NodeKind.Type: {
          const reference = parent.value;
          if (reference.tag() === TypeTag.Ref) {
            const ref = reference.asRef();
            const name = ref !== null ? ref[0].span() : null;
            this.checkGenericTypeArgument(ty, name, cx);
            return;
          }
          const union = parent.value;
          const kind = union.kind();
          if (kind.kind === TypeKindTag.Union) {
            const members = kind.value;
            // Overloads only matter for the return type.
            let isValid2 = members.every(TypeNode, member => !!isValidUnionMember(member));
            if (!isValid2) {
              const functionDeclaration = parentFunctionDeclaration(parent, cx.state);
              done2: {
                if (functionDeclaration !== null && functionDeclaration.kind === NodeKind.Func) {
                  const func = functionDeclaration.value;
                  if (func.returnType()?.outerSpan().contains(union.span()) === true) {
                    const owner = func.owner();
                    if (
                      owner.kind === NodeKind.Member
                        ? oxlintMethodHasOverloadSignatures(owner.value)
                        : oxlintFunctionHasOverloadSignatures(func)
                    ) {
                      isValid2 = true;
                      break done2;
                    }
                  }
                }
                isValid2 = false;
              }
            }
            if (isValid2) return;
            this.report(ty, true, cx);
            return;
          }
          break matched;
        }
        case NodeKind.Class: {
          const class_ = parent.value;
          const extends2 = class_.extends();
          this.checkGenericTypeArgument(ty, extends2 !== null ? extends2.outerSpan() : null, cx);
          return;
        }
        case NodeKind.Expr:
          if (parent.value.tag() === ExprTag.New && this.generics.kind !== GenericsKind.Only) {
            this.checkGenericTypeArgument(ty, null, cx);
            return;
          }
          break;
        case NodeKind.TypeParam: {
          const param = parent.value;
          if (this.generics.kind !== GenericsKind.Forbidden) {
            if (param.default()?.eq(ty) !== true) cx.report(ty, INVALID_VOID_NOT_RETURN_OR_GENERIC).drop();
            return;
          }
          break;
        }
        case NodeKind.Param: {
          const param = parent.value;
          if (this.allowsThisParameter && isThisParameter(param)) return;
          break;
        }
        case NodeKind.Func: {
          const func = parent.value;
          if (func.kind() !== FnKind.IndexSignature) return;
          break;
        }
      }
    }
    this.report(ty, false, cx);
  }

  static new(options: Lasting<Json[]>): NoInvalidVoidType {
    const object = optionsObject(options, 0);
    const key = "allowInGenericTypeArguments";
    const allowsThisParameter = objectBoolOr(object, "allowAsThisParameter", false);
    const objectBool = lintOptionsObjectBool(object, key);
    let generics: Generics;
    if (objectBool !== null && !objectBool) {
      generics = { kind: GenericsKind.Forbidden };
    } else if (objectBool === null && objectHas(object, key)) {
      const all = objectStrings(object, key).all();
      const vec = pinned(new Vec<Bytes>());
      vec.reserve(all.length);
      for (const item of all) {
        const buf = pinned(new Buf());
        for (let i = 0; i < item.length; i++) {
          const charCodeAt = item.charCodeAt(i);
          if (charCodeAt === ch(" ")) continue;
          buf.push(charCodeAt);
        }
        vec.push(kept(buf.bytes()));
      }
      generics = { kind: GenericsKind.Only, value: vec };
    } else {
      generics = { kind: GenericsKind.Allowed };
    }
    return new NoInvalidVoidType(allowsThisParameter, generics);
  }

  start(given: File): Pinned<AncestorMemo<Node>> | null {
    return AncestorMemo.default();
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<NoInvalidVoidType, Pinned<AncestorMemo<Node>>>>): void {
    if (!isVoid(ty)) return;
    if (cx.base.file.language.isOxlint) {
      this.checkAsOxlint(ty, cx);
      return;
    }
    const parent = ty.parent();
    const allowsGenerics = this.generics.kind !== GenericsKind.Forbidden;
    let isInUnion: boolean = false;
    switch (parent.kind) {
      case NodeKind.Type: {
        const reference = parent.value;
        if (reference.tag() === TypeTag.Ref && estreeTypeName(parent) === "TSTypeReference") {
          const ref = reference.asRef();
          const name = ref !== null ? ref[0].span() : null;
          this.checkGenericTypeArgument(ty, name, cx);
          return;
        }
        const union = parent.value;
        const kind = union.kind();
        if (kind.kind === TypeKindTag.Union) {
          const members = kind.value;
          isInUnion = true;
          const isValid =
            members.every(TypeNode, member => !!isValidUnionMember(member)) ||
            isSomeAnd(parentFunctionDeclaration(parent, cx.state), parentFunctionDeclaration2 =>
              hasOverloadSignatures(parentFunctionDeclaration2),
            );
          if (isValid) return;
        }
        break;
      }
      case NodeKind.TypeParam: {
        const param = parent.value;
        if (allowsGenerics) {
          // `<T = void>` is a use in a generic type. `<T extends void = void>` is not.
          const typeNode = param.default();
          if (typeNode !== null && isVoid(typeNode)) {
            if (param.default()?.eq(ty) !== true) cx.report(ty, INVALID_VOID_NOT_RETURN_OR_GENERIC).drop();
            return;
          }
        }
        break;
      }
      case NodeKind.Param: {
        const param = parent.value;
        if (this.allowsThisParameter && isThisParameter(param)) return;
        break;
      }
    }
    if (!this.isValidIn(parent)) this.report(ty, isInUnion, cx);
  }
}

/** `allowInGenericTypeArguments` */
const enum GenericsKind {
  Allowed,
  Forbidden,
  /** The names of the types that accept `void` as an argument, without spaces. */
  Only,
}
type Generics =
  | { readonly kind: GenericsKind.Allowed }
  | { readonly kind: GenericsKind.Forbidden }
  | { readonly kind: GenericsKind.Only; readonly value: Pinned<Vec<Bytes>> };

const INVALID_VOID_FOR_GENERIC: Message = Message.new("invalidVoidForGeneric", "{{ generic }} may not have void as a type argument.");
const INVALID_VOID_NOT_RETURN: Message = Message.new("invalidVoidNotReturn", "void is only valid as a return type.");

const INVALID_VOID_NOT_RETURN_OR_GENERIC: Message = Message.new(
  "invalidVoidNotReturnOrGeneric",
  "void is only valid as a return type or generic type argument.",
);

const INVALID_VOID_NOT_RETURN_OR_THIS_PARAM: Message = Message.new(
  "invalidVoidNotReturnOrThisParam",
  "void is only valid as return type or type of `this` parameter.",
);

const INVALID_VOID_NOT_RETURN_OR_THIS_PARAM_OR_GENERIC: Message = Message.new(
  "invalidVoidNotReturnOrThisParamOrGeneric",
  "void is only valid as a return type or generic type argument or the type of a `this` parameter.",
);

const INVALID_VOID_UNION_CONSTITUENT: Message = Message.new(
  "invalidVoidUnionConstituent",
  "void is not valid as a constituent in a union type",
);

function isVoid(ty: TypeNode): boolean {
  return ty.isKeyword(Keyword.Void);
}

function isThisParameter(param: Param): boolean {
  if (!!param.isRest()) return false;
  const ident = param.pat().asIdent();
  return ident !== null && ident.is("this");
}

/**
 * `void`, `never`, or any `T<.., void, ..>`, which is checked when its `void` is visited. For oxlint, only if
 * unparenthesized.
 */
function isValidUnionMember(member: TypeNode): boolean {
  const isOxlint = member.file.language.isOxlint;
  if (isOxlint && member.isParenthesized()) return false;
  const kind = member.kind();
  const holds =
    kind.kind === TypeKindTag.Keyword && (kind.value === Keyword.Void || kind.value === Keyword.Never)
      ? true
      : kind.kind === TypeKindTag.Ref
        ? kind.args.some(TypeNode, it => isVoid(it) && !(isOxlint && it.isParenthesized()))
        : false;
  return holds;
}

/**
 * typescript-eslint's `getParentFunctionDeclarationNode`: the innermost function declaration or class method around
 * `node` that has a body. For oxlint, the innermost non-arrow function with a body.
 */
function parentFunctionDeclaration(node: Node, known: Pinned<AncestorMemo<Node>>): Node | null {
  const isOxlint = nodeFile(node).language.isOxlint;
  return known.find(node, (given, ancestor) => {
    let holds: boolean;
    matched: {
      switch (ancestor.kind) {
        case NodeKind.Func: {
          const func = ancestor.value;
          if (isOxlint) {
            holds = func.hasBody() && holdsFor(func.kind(), kind => !(kind === FnKind.Arrow || kind === FnKind.StaticBlock));
            break matched;
          }
          break;
        }
      }
      if (isOxlint) {
        holds = false;
        break matched;
      }
      switch (ancestor.kind) {
        case NodeKind.Func: {
          const func = ancestor.value;
          holds = func.kind() === FnKind.Decl && func.hasBody();
          break matched;
        }
        case NodeKind.Member: {
          const member = ancestor.value;
          holds = estreeTypeName(ancestor) === "MethodDefinition" && member.func()?.hasBody() === true;
          break matched;
        }
      }
      holds = false;
    }
    return holds ? ancestor : null;
  });
}

/**
 * oxlint's `has_function_overload_signatures`: looks for a declaration without a body, with the same name and the same
 * kind of export, among `func`'s sibling statements or in the enclosing statement lists.
 */
function oxlintFunctionHasOverloadSignatures(func: Func): boolean {
  const owner = func.owner();
  const export_: Flags = owner.kind === NodeKind.Stmt ? (owner.value.flags() & EXPORT_DEFAULT) >>> 0 : 0;
  const funcName = func.getName();
  const name: Name | null = funcName !== null ? funcName.name : null;
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Func, value: func }));
  let found: boolean = false;
  for (let ancestor = iterator.next(); ancestor !== null; ancestor = iterator.next()) {
    let statements: List<Stmt> | null;
    switch (ancestor.kind) {
      case NodeKind.File: {
        const file = ancestor.value;
        statements = body(file);
        break;
      }
      case NodeKind.Func: {
        const outerFunction = ancestor.value;
        if (outerFunction.kind() !== FnKind.StaticBlock) {
          statements = outerFunction.bodyStatements();
          break;
        }
        statements = null;
        break;
      }
      case NodeKind.Stmt: {
        const statement = ancestor.value;
        const kind = statement.kind();
        if (kind.kind === StmtKindTag.Block) statements = kind.value;
        else if (kind.kind === StmtKindTag.Module) statements = kind.value.innermost().body();
        else statements = null;
        break;
      }
      default:
        statements = null;
    }
    if (statements !== null) {
      let holds: boolean = false;
      for (const statement of statements.each(Stmt)) {
        const other = statement.asFn();
        if (other !== null && !other.hasBody() && (statement.flags() & EXPORT_DEFAULT) >>> 0 === export_) {
          const other2 = other.getName();
          if (name !== null && other2 !== null ? name.eq2(other2.name) : name === null && other2 === null && export_ === EXPORT_DEFAULT) {
            holds = true;
            break;
          }
        }
      }
      if (holds) {
        found = true;
        break;
      }
    }
  }
  return found;
}

const EXPORT_DEFAULT: Flags = FLAGS_EXPORT | FLAGS_DEFAULT;

/**
 * oxlint's `has_method_overload_signatures`: looks for another method without a body whose key is written the same
 * way.
 */
function oxlintMethodHasOverloadSignatures(member: Member): boolean {
  const parent = member.parent();
  if (parent.kind !== NodeKind.Class) return false;
  const class_ = parent.value;
  const file = member.file;
  let found: boolean = false;
  for (const other of class_.members().each(Member)) {
    let holds: boolean = !other.eq(member) && isSomeAnd(other.func(), func => !func.hasBody()) && other.isStatic() === member.isStatic();
    if (holds) {
      const key = other.key();
      let bytes: Bytes | null;
      if (key !== null) {
        bytes = slice(file, key.innerSpan(file));
      } else {
        const constructorKeyword = other.constructorKeyword();
        bytes = constructorKeyword !== null ? slice(file, constructorKeyword.span()) : null;
      }
      const memberKey = member.key();
      let bytes2: Bytes | null;
      if (memberKey !== null) {
        bytes2 = slice(file, memberKey.innerSpan(file));
      } else {
        const constructorKeyword = member.constructorKeyword();
        bytes2 = constructorKeyword !== null ? slice(file, constructorKeyword.span()) : null;
      }
      if (bytes !== null && bytes2 !== null) {
        const all = pinned(new Vec<u8>());
        for (const byte of bytes) {
          if (byte === ch(" ")) continue;
          all.push(byte);
        }
        const vec = pinned(new Vec<u8>());
        for (const item of bytes2) {
          if (item === ch(" ")) continue;
          vec.push(item);
        }
        holds = isSameList(all.all(), vec.all(), (x, y) => x === y);
      } else {
        holds = false;
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}
