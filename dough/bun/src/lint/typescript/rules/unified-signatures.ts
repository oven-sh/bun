"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../../rust/bytes.ts";
import { isSomeAnd, unreachable } from "../../../../rust/core.ts";
import { allFrom, anyFrom } from "../../../../rust/lists.ts";
import { Vec, pinned, reversePart, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, subarray, u64 } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { optionU32Cmp } from "../../../common/answers.ts";
import { type Class, type Func, type Key, KeyKindTag, Member, Param, TypeParam } from "../../ast/decl.ts";
import { type ExprKind, ExprKindTag } from "../../ast/expr.ts";
import { type Iter, type List, body, slice } from "../../ast/index.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { PatTag } from "../../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On, PRESETS_STRICT } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineOf } from "../../source.ts";
import type { Span } from "../../span.ts";
import { TokenKind, type TokensToken, commentsBefore } from "../../tokens/index.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashMap, Values } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { Keyword, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

function equalsOverloadInfo(overloadInfo: OverloadInfo, overloadInfo2: OverloadInfo): boolean {
  switch (overloadInfo.kind) {
    case OverloadInfoKind.Construct:
      return overloadInfo2.kind === OverloadInfoKind.Construct;
    case OverloadInfoKind.Call:
      return overloadInfo2.kind === OverloadInfoKind.Call;
    case OverloadInfoKind.PrivateIdentifier:
      return overloadInfo2.kind === OverloadInfoKind.PrivateIdentifier && overloadInfo.value.eq2(overloadInfo2.value);
    case OverloadInfoKind.Identifier:
      return overloadInfo2.kind === OverloadInfoKind.Identifier && overloadInfo.value.eq2(overloadInfo2.value);
    case OverloadInfoKind.Raw:
      return overloadInfo2.kind === OverloadInfoKind.Raw && isSame(overloadInfo.value, overloadInfo2.value);
    case OverloadInfoKind.Expression:
      return overloadInfo2.kind === OverloadInfoKind.Expression;
    case OverloadInfoKind.Function:
      return overloadInfo2.kind === OverloadInfoKind.Function && overloadInfo.value.eq2(overloadInfo2.value);
    case OverloadInfoKind.ExportDefaultDeclaration:
      return overloadInfo2.kind === OverloadInfoKind.ExportDefaultDeclaration;
  }
}

/** Disallow two overloads that could be unified into one with a union or an optional/rest parameter. */
export class UnifiedSignatures implements Value {
  constructor(
    readonly ignoreDifferentlyNamedParameters: boolean,
    readonly ignoreOverloadsWithDifferentJsdoc: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("unified-signatures", Kind.Suggestion).withPresets(PRESETS_STRICT).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().classes().withStmts([StmtTag.Interface, StmtTag.Module]).withTypes([TypeTag.Object]).finish();
  }

  signaturesCanBeUnified(a: SignaturesSignature, b: SignaturesSignature): boolean {
    if (this.ignoreDifferentlyNamedParameters) {
      const all = a.parameters.all();
      const params = b.parameters.all();
      const count = Math.min(all.length, params.length);
      let found: boolean = false;
      for (let i = 0; i < count; i++) {
        const a = all[i];
        const b = params[i];
        if (parameterType(a) === parameterType(b)) {
          const staticParameterName = getStaticParameterName(a);
          const parameterName = getStaticParameterName(b);
          if (
            !(staticParameterName === null || parameterName === null
              ? staticParameterName === null && parameterName === null
              : staticParameterName.eq2(parameterName))
          ) {
            found = true;
            break;
          }
        }
      }
      if (found) return false;
    }
    if (
      !(a.blockComment === null || b.blockComment === null
        ? a.blockComment === null && b.blockComment === null
        : isSame(a.blockComment, b.blockComment))
    )
      return false;
    const aFunc = a.func;
    const bFunc = b.func;
    // Must return the same type.
    // Must take the same type parameters.
    // If one uses a type parameter (from outside) and the other doesn't, they shouldn't be joined.
    let holds: boolean =
      typesAreEqual(aFunc.returnType(), bFunc.returnType()) &&
      aFunc.typeParams().getLen(TypeParam) === bFunc.typeParams().getLen(TypeParam);
    if (holds) {
      const iterator: Pinned<Iter<TypeParam>> = aFunc.typeParams().iter();
      const collect = bFunc.typeParams().collect(TypeParam).all();
      let found: boolean = true;
      let count = 0;
      for (let next: TypeParam | null = iterator.next(TypeParam); next !== null; next = iterator.next(TypeParam)) {
        if (count >= collect.length) break;
        const i = count++;
        if (!typeParametersAreEqual(next, collect[i])) {
          found = false;
          break;
        }
      }
      holds = found;
    }
    return holds && a.usesTypeParameter === b.usesTypeParameter;
  }

  compareSignatures(a: SignaturesSignature, b: SignaturesSignature): Unify | null {
    if (!this.signaturesCanBeUnified(a, b)) return null;
    if (a.parameters.length === b.parameters.length)
      return signaturesHaveSameAmountOfParameters(a.func, b.func, a.parameters.all(), b.parameters.all());
    return signaturesDifferByOptionalOrRestParameter(a.func, b.func, a.parameters.all(), b.parameters.all());
  }

  checkOverloads(overloads: Lasting<Func[]>, outer: Pinned<HashSet<Name, typeof OfNameName>>, cx: Pinned<Cx<UnifiedSignatures>>): void {
    const only = overloads.length === 2;
    const start = (other: Span): string => failureStringStart(cx.base.file, !only ? other : null);
    const signatures = pinned(new Vec<SignaturesSignature>(176));
    signatures.reserve(overloads.length);
    for (const overload of overloads) {
      const thisParam = overload.thisParam();
      const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
      const iterator: Pinned<Iter<Param>> = overload.params().intoIter();
      const parameters = pinned(new Vec<Param>(96));
      parameters.add(params);
      for (let next: Param | null = iterator.next(Param); next !== null; next = iterator.next(Param)) parameters.push(next);
      const usesTypeParameter = signatureUsesTypeParameter(parameters.all(), outer);
      const bytes: Bytes | null | undefined = this.ignoreOverloadsWithDifferentJsdoc ? getBlockCommentForNode(overload) : undefined;
      signatures.push(
        new SignaturesSignature(/* func */ overload, parameters, usesTypeParameter, /* blockComment */ bytes !== undefined ? bytes : null),
      );
    }
    const signatures2 = signatures.all();
    for (let i = 0; i < signatures2.length; i++) {
      const a = signatures2[i];
      const signatures3 = signatures.all();
      const from = i + 1;
      const vec = pinned(new Vec<SignaturesSignature>());
      vec.reserve(Math.max(signatures3.length - from, 0));
      for (let i2 = from; i2 < signatures3.length; i2++) vec.push(signatures3[i2]);
      this.compareWithLater(a, vec.all(), start, cx);
    }
  }

  compareWithLater(
    a: SignaturesSignature,
    later: Lasting<SignaturesSignature[]>,
    start: (a: Span) => string,
    cx: Pinned<Cx<UnifiedSignatures>>,
  ): void {
    for (const b of later) {
      const compareSignatures = this.compareSignatures(a, b);
      if (compareSignatures !== null) {
        if (compareSignatures !== null && compareSignatures.kind === UnifyKind.SingleParameterDifference) {
          const { p0: p, p1: p2 } = compareSignatures;
          const types = pinned(getUnifiedTypeText(getParameterTypeAnnotation(p), getParameterTypeAnnotation(p2)));
          const gone = pinned(
            cx
              .report(parameterSpan(p2), SINGLE_PARAMETER_DIFFERENCE)
              .data("failureStringStart", start(parameterSpan(p)))
              .data("types", types)
              .labelsWith(labels => {
                labels.push(parameterSpan(p), "with this overload parameter");
              }),
          );
          gone.drop();
        } else if (compareSignatures !== null && compareSignatures.kind === UnifyKind.ExtraParameter) {
          const { extraParameter, otherSignature } = compareSignatures;
          const message = isRestElement(extraParameter) ? OMITTING_REST_PARAMETER : OMITTING_SINGLE_PARAMETER;
          const gone = pinned(
            cx
              .report(parameterSpan(extraParameter), message)
              .data("failureStringStart", start(otherSignature.estreeSpan()))
              .labelsWith(labels => {
                const thisParam = otherSignature.thisParam();
                const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
                const iterator: Pinned<Iter<Param>> = otherSignature.params().intoIter();
                let anchorParameter: Param | null = null;
                outer2: {
                  for (let next: Param | null = iterator.nextBack(Param); next !== null; next = iterator.nextBack(Param)) {
                    anchorParameter = next;
                    break outer2;
                  }
                  for (let i = all.length - 1; i >= 0; i--) {
                    anchorParameter = all[i];
                    break outer2;
                  }
                }
                if (anchorParameter !== null) {
                  labels.push(parameterSpan(anchorParameter), "matching overload ends here");
                  return;
                }
              }),
          );
          gone.drop();
        } else {
          if (!(compareSignatures !== null && compareSignatures.kind === UnifyKind.AllParametersAreSame)) unreachable();
          const { signature0: signature, signature1: signature2 } = compareSignatures;
          const gone = pinned(
            cx
              .report(signature2.estreeSpan(), ALL_PARAMETERS_ARE_SAME)
              .data("failureStringStart", start(signature.estreeSpan()))
              .labelsWith(labels => {
                labels.push(signature.estreeSpan(), "with this overload signature");
              }),
          );
          gone.drop();
        }
      }
    }
  }

  /**
   * `overloads` are the overloads directly in a file, a namespace, a class declaration, an interface or a type
   * literal. `outer` is the type parameters of the class or interface.
   */
  checkScope(overloads: Lasting<Overload[]>, outer: List<TypeParam> | null, cx: Pinned<Cx<UnifiedSignatures>>): void {
    const overloads2 = pinned(vecOf(overloads.slice()));
    let holds = !(overloads2.length > 16);
    if (holds) {
      const all = overloads2.all();
      holds = !anyFrom(0, all.length, i => {
        const it = all[i];
        return anyFrom(0, i, i2 => overloads2.room[i2].key.equals(it.key));
      });
    }
    if (holds) return;
    const byKey = pinned(HashMap.default2<OverloadKey, Pinned<Vec<Func>>, typeof OfOverloadKey>(OfOverloadKey));
    for (const overload of overloads2.all()) {
      const funcs = byKey.getOrInsertWith(overload.key, () => new Vec<Func>(64));
      funcs.push(overload.signature);
    }
    const outer2 = pinned(newOuterTypeParameters(outer));
    const iterator: Pinned<Values<OverloadKey, Pinned<Vec<Func>>, Pinned<Vec<Func>>>> = new Values<
      OverloadKey,
      Pinned<Vec<Func>>,
      Pinned<Vec<Func>>
    >(byKey.iter<Pinned<Vec<Func>>, Pinned<Vec<Func>>>());
    const all = pinned(new Vec<Pinned<Vec<Func>>>());
    for (;;) {
      const next = iterator.next<Pinned<Vec<Func>>, Pinned<Vec<Func>>>();
      if (next === null) break;
      if (next.length <= 1) continue;
      all.push(next);
    }
    sortSliceUnstableByKey<Pinned<Vec<Func>>, u32 | null>(all.all(), it => (it.length > 0 ? it.room[0].span().start : null), optionU32Cmp);
    for (const signatures of all.all()) this.checkOverloads(signatures.all(), outer2, cx);
  }

  static new(options: Lasting<Json[]>): UnifiedSignatures {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new UnifiedSignatures(
      objectBoolOr(options2, "ignoreDifferentlyNamedParameters", false),
      objectBoolOr(options2, "ignoreOverloadsWithDifferentJSDoc", false),
    );
  }

  onClass(class_: Class, cx: Pinned<Cx<UnifiedSignatures>>): void {
    if (class_.owner().kind === NodeKind.Stmt) {
      const all = pinned(new Vec<Overload>());
      for (const member of class_.members().each(Member)) {
        const overload = overloadOfMember(member);
        if (overload === null) continue;
        all.push(overload);
      }
      this.checkScope(all.all(), class_.typeParams(), cx);
    }
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<UnifiedSignatures>>): void {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Interface) {
      const interface_ = kind.value;
      const all = pinned(new Vec<Overload>());
      for (const member of interface_.members().each(Member)) {
        const overload = overloadOfMember(member);
        if (overload === null) continue;
        all.push(overload);
      }
      this.checkScope(all.all(), interface_.typeParams(), cx);
      return;
    }
    if (kind.kind === StmtKindTag.Module) {
      const module = kind.value;
      const all = pinned(new Vec<Overload>());
      for (const stmt2 of module.innermost().body().each(Stmt)) {
        const overload = overloadOfStatement(stmt2);
        if (overload === null) continue;
        all.push(overload);
      }
      this.checkScope(all.all(), null, cx);
    }
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<UnifiedSignatures>>): void {
    const kind = ty.kind();
    if (kind.kind === TypeKindTag.Object) {
      const members = kind.value;
      const all = pinned(new Vec<Overload>());
      for (const member of members.each(Member)) {
        const overload = overloadOfMember(member);
        if (overload === null) continue;
        all.push(overload);
      }
      this.checkScope(all.all(), null, cx);
    }
  }

  finish(cx: Pinned<Cx<UnifiedSignatures>>): void {
    const all = pinned(new Vec<Overload>());
    for (const stmt of body(cx.base.file).each(Stmt)) {
      const overload = overloadOfStatement(stmt);
      if (overload === null) continue;
      all.push(overload);
    }
    this.checkScope(all.all(), null, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const ALL_PARAMETERS_ARE_SAME: Message = Message.new("allParametersAreSame", "{{failureStringStart}} with identical parameters.");

const OMITTING_REST_PARAMETER: Message = Message.new("omittingRestParameter", "{{failureStringStart}} with a rest parameter.");

const OMITTING_SINGLE_PARAMETER: Message = Message.new("omittingSingleParameter", "{{failureStringStart}} with an optional parameter.");

const SINGLE_PARAMETER_DIFFERENCE: Message = Message.new("singleParameterDifference", "{{failureStringStart}} taking `{{types}}`.");

const enum UnifyKind {
  ExtraParameter,
  AllParametersAreSame,
  SingleParameterDifference,
}
type Unify =
  | { readonly kind: UnifyKind.ExtraParameter; readonly extraParameter: Param; readonly otherSignature: Func }
  | { readonly kind: UnifyKind.AllParametersAreSame; readonly signature0: Func; readonly signature1: Func }
  | { readonly kind: UnifyKind.SingleParameterDifference; readonly p0: Param; readonly p1: Param };

/** The parts of upstream's `getOverloadKey`. Signatures with the same key are overloads. */
class OverloadKey implements Value {
  constructor(
    readonly isComputed: boolean,
    readonly isStatic: boolean,
    readonly info: OverloadInfo,
  ) {}

  equals(overloadKey: OverloadKey): boolean {
    return (
      this.isComputed === overloadKey.isComputed &&
      this.isStatic === overloadKey.isStatic &&
      equalsOverloadInfo(this.info, overloadKey.info)
    );
  }

  eq(other: OverloadKey): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    "use inline";
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  hash2(state: Pinned<FxHasher>): void {
    "use inline";
    state.writeU8(bitOf(this.isComputed));
    state.writeU8(bitOf(this.isStatic));
    overloadInfoHash(this.info, state);
  }
}

function overloadInfoHash(self: OverloadInfo, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case OverloadInfoKind.PrivateIdentifier:
      self.value.hash2(state);
      return;
    case OverloadInfoKind.Identifier:
      self.value.hash2(state);
      return;
    case OverloadInfoKind.Raw: {
      const self0 = self.value;
      state.writeUsize(self0.length);
      state.write(self0);
      return;
    }
    case OverloadInfoKind.Function:
      self.value.hash2(state);
      return;
    default:
      return;
  }
}

const enum OverloadInfoKind {
  /** `new ()` in an interface or a type literal. */
  Construct,
  /** `()` in an interface or a type literal. */
  Call,
  PrivateIdentifier,
  Identifier,
  /** A literal's source text. */
  Raw,
  /** Any other expression in brackets. Upstream has the same key for all of them. */
  Expression,
  Function,
  /** `export default function ()` */
  ExportDefaultDeclaration,
}
type OverloadInfo =
  | { readonly kind: OverloadInfoKind.Construct }
  | { readonly kind: OverloadInfoKind.Call }
  | { readonly kind: OverloadInfoKind.PrivateIdentifier; readonly value: Name }
  | { readonly kind: OverloadInfoKind.Identifier; readonly value: Name }
  | { readonly kind: OverloadInfoKind.Raw; readonly value: Bytes }
  | { readonly kind: OverloadInfoKind.Expression }
  | { readonly kind: OverloadInfoKind.Function; readonly value: Name }
  | { readonly kind: OverloadInfoKind.ExportDefaultDeclaration };

class Overload implements Value {
  constructor(
    readonly key: OverloadKey,
    readonly signature: Func,
  ) {}
}

/** A signature, with the facts that are needed each time it's compared with another overload. */
class SignaturesSignature implements Value {
  constructor(
    readonly func: Func,
    readonly parameters: Pinned<Vec<Param>>,
    /** Any of the outer type parameters are used in it. */
    readonly usesTypeParameter: boolean,
    /** With `ignoreOverloadsWithDifferentJSDoc`: the last block comment before its declaration. */
    readonly blockComment: Bytes | null,
  ) {}
}

function newOuterTypeParameters(list: List<TypeParam> | null): HashSet<Name, typeof OfNameName> {
  const all: Lasting<List<TypeParam>[]> = list !== null ? [list] : [];
  const set = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
  for (const part of all) {
    for (const typeParam of part.each(TypeParam)) {
      const value = typeParam.getName().name;
      set.insert(value);
    }
  }
  return set.moved();
}

function outerTypeParametersHas(self: Pinned<HashSet<Name, typeof OfNameName>>, name: Name): boolean {
  return self.has(name);
}

/** typescript-eslint's `getOverloadInfo` for the `key` of a method. */
function getOverloadInfo(key: Key, file: File): OverloadInfo {
  const kind = key.kind;
  switch (kind.kind) {
    case KeyKindTag.Private: {
      const name = kind.value;
      return { kind: OverloadInfoKind.PrivateIdentifier, value: name };
    }
    case KeyKindTag.Ident: {
      const name = kind.value;
      return { kind: OverloadInfoKind.Identifier, value: name };
    }
    case KeyKindTag.String:
    case KeyKindTag.Number:
    case KeyKindTag.ComputedNumber:
    case KeyKindTag.ComputedString: {
      const raw = slice(file, key.innerSpan(file));
      if (raw.length >= 1 && raw[0] === ch("`")) {
        // A template isn't a literal.
        return { kind: OverloadInfoKind.Expression };
      }
      return { kind: OverloadInfoKind.Raw, value: raw };
    }
    case KeyKindTag.Computed: {
      const e = kind.value;
      const kind2: ExprKind = e.kind();
      switch (kind2.kind) {
        case ExprKindTag.Ident: {
          const name = kind2.value;
          return { kind: OverloadInfoKind.Identifier, value: name };
        }
        case ExprKindTag.String:
        case ExprKindTag.Number:
        case ExprKindTag.BigInt:
        case ExprKindTag.True:
        case ExprKindTag.False:
        case ExprKindTag.Null:
        case ExprKindTag.Regex:
          return { kind: OverloadInfoKind.Raw, value: e.text() };
        default:
          return { kind: OverloadInfoKind.Expression };
      }
      break;
    }
  }
  unreachable();
}

/** A method without a body, or a signature. Accessors are excluded. */
function overloadOfMember(member: Member): Overload | null {
  const signature = member.func();
  if (!(signature !== null && !signature.hasBody())) return null;
  const file = member.file;
  let isComputed: boolean;
  let info: OverloadInfo;
  switch (member.kind()) {
    case MemberKind.ConstructSignature:
      isComputed = false;
      info = { kind: OverloadInfoKind.Construct };
      break;
    case MemberKind.CallSignature:
      isComputed = false;
      info = { kind: OverloadInfoKind.Call };
      break;
    case MemberKind.Constructor: {
      const keyword = member.constructorKeyword();
      if (keyword === null) return null;
      if (keyword.isString()) {
        isComputed = false;
        info = { kind: OverloadInfoKind.Raw, value: slice(file, keyword.span()) };
      } else {
        isComputed = false;
        info = { kind: OverloadInfoKind.Identifier, value: keyword.name };
      }
      break;
    }
    case MemberKind.Method: {
      const key = member.key();
      if (key === null) return null;
      isComputed = key.isComputed();
      info = getOverloadInfo(key, file);
      break;
    }
    default:
      return null;
  }
  const key = new OverloadKey(isComputed, member.isStatic(), info);
  return new Overload(key, signature);
}

/** A function declaration without a body: ESLint's `TSDeclareFunction`. */
function overloadOfStatement(statement: Stmt): Overload | null {
  const signature = statement.asFn();
  if (signature === null) return null;
  if (signature.hasBody()) return null;
  const name = signature.getName();
  const info: OverloadInfo =
    name !== null ? { kind: OverloadInfoKind.Function, value: name.name } : { kind: OverloadInfoKind.ExportDefaultDeclaration };
  const key = new OverloadKey(false, false, info);
  return new Overload(key, signature);
}

/** ESLint's `type` of a parameter. */
const enum ParameterType {
  TSParameterProperty,
  RestElement,
  AssignmentPattern,
  Identifier,
  ObjectPattern,
  ArrayPattern,
}

function parameterType(parameter: Param): ParameterType {
  if (parameter.isParameterProperty()) return ParameterType.TSParameterProperty;
  if (parameter.isRest()) return ParameterType.RestElement;
  if (parameter.default() !== null) return ParameterType.AssignmentPattern;
  switch (parameter.pat().tag()) {
    case PatTag.Object:
      return ParameterType.ObjectPattern;
    case PatTag.Array:
      return ParameterType.ArrayPattern;
    default:
      return ParameterType.Identifier;
  }
}

function isRestElement(parameter: Param): boolean {
  return parameterType(parameter) === ParameterType.RestElement;
}

/** The range of ESLint's node for a parameter. */
function parameterSpan(parameter: Param): Span {
  "use inline";
  if (parameter.isParameterProperty()) return parameter.span();
  return parameter.spanWithoutModifiers();
}

/**
 * typescript-eslint's `getParameterTypeAnnotation`. The annotation of `a: T = 1` belongs to the `a`, not to the
 * parameter's `AssignmentPattern`.
 */
function getParameterTypeAnnotation(parameter: Param): TypeNode | null {
  if (parameter.default() !== null) return null;
  return parameter.ty();
}

/** `parameter.optional`, which is likewise read from the `AssignmentPattern`. */
function isOptional(parameter: Param): boolean {
  return parameter.isOptional() && parameter.default() === null;
}

function getStaticParameterName(parameter: Param): Name | null {
  const parameterType2 = parameterType(parameter);
  if (parameterType2 === ParameterType.Identifier || parameterType2 === ParameterType.RestElement) return parameter.pat().asIdent();
  return null;
}

function isThisParam(parameter: Param | null): boolean {
  return (
    parameter !== null &&
    parameterType(parameter) === ParameterType.Identifier &&
    isSomeAnd(parameter.pat().asIdent(), ident => ident.is("this"))
  );
}

function isThisVoidParam(parameter: Param | null): boolean {
  if (!isThisParam(parameter)) return false;
  const typeNode = parameter !== null ? parameter.ty() : null;
  return typeNode !== null && typeNode.isKeyword(Keyword.Void);
}

function typesAreEqual(a: TypeNode | null, b: TypeNode | null): boolean {
  "use inline";
  if (a === null && b === null) return true;
  if (a !== null && b !== null) {
    return isSame(a.text(), b.text());
  }
  return false;
}

/** False if one is optional and the other isn't, or one is a rest parameter and the other isn't. */
function parametersHaveEqualSigils(a: Param, b: Param): boolean {
  "use inline";
  return isRestElement(a) === isRestElement(b) && isOptional(a) === isOptional(b);
}

function parametersAreEqual(a: Param, b: Param): boolean {
  return parametersHaveEqualSigils(a, b) && typesAreEqual(getParameterTypeAnnotation(a), getParameterTypeAnnotation(b));
}

/** True for optional/rest parameters. */
function parameterMayBeMissing(parameter: Param): boolean {
  "use inline";
  return isRestElement(parameter) || isOptional(parameter);
}

function typeParametersAreEqual(a: TypeParam, b: TypeParam): boolean {
  return a.getName().name.eq2(b.getName().name) && typesAreEqual(a.constraint(), b.constraint());
}

/** True if `ty` is one of `outer`, or an array, `keyof` or `readonly` of it, and so on. */
function typeContainsTypeParameter(ty: TypeNode, outer: Pinned<HashSet<Name, typeof OfNameName>>): boolean {
  for (;;) {
    const kind = ty.kind();
    switch (kind.kind) {
      case TypeKindTag.Ref: {
        const ident = kind.name.asIdent();
        return ident !== null && outerTypeParametersHas(outer, ident.name);
      }
      case TypeKindTag.Array:
        ty = kind.value;
        break;
      case TypeKindTag.Keyof:
        ty = kind.value;
        break;
      case TypeKindTag.Readonly:
        ty = kind.value;
        break;
      case TypeKindTag.Unique:
        ty = kind.value;
        break;
      case TypeKindTag.Mapped: {
        const mapped = kind.value;
        const inner = mapped.ty();
        if (inner !== null) {
          ty = inner;
        } else {
          return false;
        }
        break;
      }
      default:
        return false;
    }
  }
}

/** True if any of the outer type parameters are used in a signature. */
function signatureUsesTypeParameter(parameters: Lasting<Param[]>, outer: Pinned<HashSet<Name, typeof OfNameName>>): boolean {
  if (outer.all.length === 0) return false;
  const found = parameters.some(item => {
    const ty = getParameterTypeAnnotation(item);
    if (ty === null) return false;
    return typeContainsTypeParameter(ty, outer);
  });
  return found;
}

/** The last block comment before `signature`'s declaration. */
function getBlockCommentForNode(signature: Func): Bytes | null {
  const comments = pinned(commentsBefore(signature.file, signature.owner()));
  let found: TokensToken | null = null;
  for (let next = comments.nextBack(); next !== null; next = comments.nextBack()) {
    if (next.raw.kind === TokenKind.Block) {
      found = next;
      break;
    }
  }
  return found !== null ? found.commentValue() : null;
}

/**
 * Detect no difference, i.e. `a(x: number, y: string)` and `a(x: number, y: string)`,
 * or one param difference, i.e. `a(x: number, y: number, z: number)` and `a(x: number, y: string, z: number)`.
 */
function signaturesHaveSameAmountOfParameters(
  signature: Func,
  signature2: Func,
  types: Lasting<Param[]>,
  types2: Lasting<Param[]>,
): Unify | null {
  // exempt signatures with `this: void` from the rule
  if (isThisVoidParam(types.length > 0 ? types[0] : null) || isThisVoidParam(types2.length > 0 ? types2[0] : null)) return null;
  const count = Math.min(types.length, types2.length);
  const all = pinned(new Vec<[Param, Param]>());
  all.reserve(count);
  for (let i = 0; i < count; i++) {
    all.push([types[i], types2[i]]);
  }
  let pairs = all.all();
  let found: [Param, Param] | null = null;
  for (;;) {
    const left = pairs;
    if (left.length === 0) break;
    pairs = subarray(left, 1);
    const item = left[0];
    const [a, b] = item;
    if (!parametersAreEqual(a, b)) {
      found = item;
      break;
    }
  }
  if (found === null) {
    return { kind: UnifyKind.AllParametersAreSame, signature0: signature, signature1: signature2 };
  }
  const [a, b] = found;
  // If the remaining ones are equal, the signatures differ by just one parameter type
  let holds: boolean = true;
  for (;;) {
    const left = pairs;
    if (left.length === 0) break;
    pairs = subarray(left, 1);
    const item = left[0];
    if (!parametersAreEqual(item[0], item[1])) {
      holds = false;
      break;
    }
  }
  if (!holds) return null;
  // Can unify `a?: string` and `b?: number`. Can't unify `...args: string[]` and `...args: number[]`.
  return parametersHaveEqualSigils(a, b) && !isRestElement(a) ? { kind: UnifyKind.SingleParameterDifference, p0: a, p1: b } : null;
}

/** Detect `a(): void` and `a(x: number): void`. */
function signaturesDifferByOptionalOrRestParameter(a: Func, b: Func, sig: Lasting<Param[]>, sig2: Lasting<Param[]>): Unify | null {
  const minLength = Math.min(sig.length, sig2.length);
  let longer: Lasting<Param[]>;
  let shorter: Lasting<Param[]>;
  let shorterSig: Func;
  if (sig.length < sig2.length) {
    longer = sig2;
    shorter = sig;
    shorterSig = a;
  } else {
    longer = sig;
    shorter = sig2;
    shorterSig = b;
  }
  // If one signature has explicit this type and another doesn't, they can't be unified.
  if (isThisParam(sig.length > 0 ? sig[0] : null) !== isThisParam(sig2.length > 0 ? sig2[0] : null)) return null;
  // exempt signatures with `this: void` from the rule
  if (isThisVoidParam(sig.length > 0 ? sig[0] : null) || isThisVoidParam(sig2.length > 0 ? sig2[0] : null)) return null;
  // If one is has 2+ parameters more than the other, they must all be optional/rest.
  // Differ by optional parameters: f() and f(x), f() and f(x, ?y, ...z)
  // Not allowed: f() and f(x, y)
  const from = minLength + 1;
  if (!allFrom(from, longer.length, i => parameterMayBeMissing(longer[i]))) return null;
  const count = Math.min(sig.length, sig2.length);
  if (!allFrom(0, count, i => typesAreEqual(getParameterTypeAnnotation(sig[i]), getParameterTypeAnnotation(sig2[i])))) return null;
  if (shorter.length > 0 && isRestElement(shorter[shorter.length - 1])) return null;
  if (longer.length === 0) return null;
  return { kind: UnifyKind.ExtraParameter, extraParameter: longer[longer.length - 1], otherSignature: shorterSig };
}

class UnionMembers implements Value {
  constructor(readonly list: Inline<Pinned<Vec<TypeNode>>>) {}

  static default(): UnionMembers {
    return new UnionMembers(new Vec<TypeNode>(96));
  }

  /** Adds the members of `ty` whose text isn't in the list yet. */
  add(this: Pinned<UnionMembers>, ty: TypeNode): void {
    const stack = pinned(new Vec<TypeNode>(96));
    stack.push(ty);
    while (stack.length > 0) {
      const ty = stack.pop();
      const kind = ty.kind();
      if (kind.kind === TypeKindTag.Union) {
        const types = kind.value;
        const first = stack.length;
        for (const type2 of types.each(TypeNode)) {
          stack.push(type2);
        }
        reversePart(stack.room, first, stack.length);
        continue;
      }
      if (
        !this.list.all().some(x => {
          return isSame(x.text(), ty.text());
        })
      ) {
        this.list.push(ty);
      }
    }
  }
}

function addUnionMemberText(ty: TypeNode, text: Pinned<Buf>): void {
  const tag = ty.tag();
  const needsParentheses = tag === TypeTag.Cond || tag === TypeTag.Fn;
  if (needsParentheses) text.push(ch("("));
  text.add(ty.text());
  if (needsParentheses) {
    text.push(ch(")"));
  }
}

function getUnifiedTypeText(type2: TypeNode | null, type3: TypeNode | null): Buf {
  const text = pinned(new Buf());
  if (!(type2 !== null && type3 !== null)) {
    // One of the parameters has no type annotation.
    const ty = type2 ?? type3;
    if (ty !== null) addUnionMemberText(ty, text);
    return text.moved();
  }
  const members = pinned(UnionMembers.default());
  members.add(type2);
  members.add(type3);
  const all = members.list.all();
  for (let i = 0; i < all.length; i++) {
    const member = all[i];
    if (i > 0) text.addShort(0x207c20n, 3);
    addUnionMemberText(member, text);
  }
  return text.moved();
}

/** `other` is the other overload's location. With only 2 overloads there's no need to say which one it is. */
function failureStringStart(file: File, other: Span | null): string {
  // oxlint doesn't say which one it is.
  if (other === null) return "These overloads can be combined into one signature";
  if (other !== null && file.language.isOxlint) return "This overload can be combined with another overload into one signature";
  if (other === null) unreachable();
  return `This overload and the one on line ${lineOf(file, other.start)} can be combined into one signature`;
}

class OfOverloadKey {
  static hashOne(self: OverloadKey): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: OverloadKey, other: OverloadKey): boolean {
    "use inline";
    return self.eq(other);
  }
}
