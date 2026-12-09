"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { letters, u64 } from "dough";
import {
  checkerUnion,
  classSym,
  intersection,
  isAssignableToKind,
  isNeverChecked,
  literalTypeFromPropertyName,
  typeOfExpr,
  typeOfSymbol,
} from "../../ahead.ts";
import { arenaBoxEmpty } from "../../bun-alloc/index.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { FnOwnerKind, MemberOwnerKind, symbolIdIsSome, tableIdIsSome } from "../bind/index.ts";
import { DiagnosticClass, diagnosticClassEarlyErrorIf } from "./aot/diagnostic-class.ts";
import {
  type CallLike,
  CallLikeKind,
  ExpectsReturn,
  ResolvedCall,
  effectiveCallArguments,
  resolveCall,
  typeOfSignature,
  withReturnType,
} from "./call.ts";
import { checkComputedPropertyName, checkExpression } from "./check-source-file.ts";
import {
  declaredType,
  identityMapperForFns,
  minArgs,
  sigDecl,
  sigOfDeclaration,
  sigParams,
  sigParamsWithFirst,
  sigReturn,
} from "./decl.ts";
import { startInsideParentheses, startOf } from "./errors.ts";
import { invocationError, isUntypedFunctionCall, thisArgumentOfCall } from "./errors-call.ts";
import { isBinderDiagnostic } from "./errors-statements.ts";
import { sourceText } from "./explain.ts";
import { checkTypeAssignableTo } from "./explain-relation.ts";
import type { Checker } from "./flow.ts";
import {
  atoms,
  checkerBound,
  checkerHir,
  checkerTypes,
  getGlobalType,
  globalRefChecked,
  internKey,
  isAny,
  isErrorType,
  isSymbolLike,
  numberLiteral,
  rejectDecoratorBehindBarrier,
  stringLiteral,
  synth,
} from "./index.ts";
import { parameterCount } from "./relate.ts";
import { apparentType, declaredMemberName, propRef, signatures, typeOfMemberDeclaration, typeOfProp, writtenName } from "./shape.ts";
import { ArgKind, Reported, errorAt, noteReported } from "./sink.ts";
import { endOfExpr, skipTriviaFrom, startOfTokenBefore } from "./spans.ts";
import {
  Chain,
  type ClassId,
  type DecoratorOwner,
  DecoratorOwnerKind,
  type ExprId,
  ExprKindTag,
  FLAGS_ACCESSOR,
  FLAGS_REST,
  FLAGS_STATIC,
  type MemberId,
  MemberKind,
  PropKeyKind,
  equalsDecoratorOwner,
  fileInIsInWith,
  isParenthesized as hirIsParenthesized,
  memberIdFrom,
  paramIdFrom,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import { Kind, memberIdToNode } from "../node.ts";
import type { FileId } from "../program.ts";
import {
  MAPPER_ID_IDENTITY,
  Prop,
  PropSourceKind,
  Shape,
  type SigId,
  SigParam,
  SynthSig,
  TYPE_ID_ANY,
  TYPE_ID_BLANK,
  TYPE_ID_ERROR,
  TYPE_ID_FALSE,
  TYPE_ID_NEVER,
  TYPE_ID_STRING,
  TYPE_ID_SYMBOL,
  TYPE_ID_TRUE,
  TYPE_ID_UNDEFINED,
  TYPE_ID_UNKNOWN,
  TYPE_ID_VOID,
  type TypeId,
  TypeKeyKind,
} from "../types.ts";
import { listDeref } from "../util.ts";
import { anyFrom, lastPositionFrom } from "../../../rust/lists.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { newStored } from "./task.ts";

/** The source span of a decorator. */
export class DecoratorSpan implements Value {
  constructor(
    /** Its `@`. */
    readonly atSign: u32,
    /** Start of its expression, including the opening parenthesis if it's parenthesized. */
    readonly start: u32,
    /** End of the expression, which is also the end of the decorator. */
    readonly end: u32,
    readonly isParenthesized: boolean,
  ) {}
}

/** The source span of the part of a decorator that the grammar of decorators doesn't allow. */
export class InvalidDecoratorSyntax implements Value {
  constructor(
    readonly from: u32,
    readonly to: u32,
  ) {}
}

/** A decorator whose call is being resolved, or whose return type is being checked. */
export class DecoratorInProgress implements Value {
  constructor(
    public file: FileId,
    public decorator: ExprId,
    /** The height of `stack` where it began. */
    public height: usize,
    /** `links.resolvedSignature`. `null` for `resolvingSignature`. */
    public resolved: ResolvedCall | null,
    /** What the resolutions of it behind its own have reported. `null` if there was none. */
    public reportedByNested: Pinned<Records<Reported>> | null,
  ) {}

  moved(): DecoratorInProgress {
    return new DecoratorInProgress(this.file, this.decorator, this.height, this.resolved, this.reportedByNested);
  }

  become(this: Pinned<DecoratorInProgress>, other: DecoratorInProgress): void {
    this.file = other.file;
    this.decorator = other.decorator;
    this.height = other.height;
    this.resolved = other.resolved;
    this.reportedByNested = other.reportedByNested;
  }
}

function classOfDecorated(self: Checker, file: FileId, owner: DecoratorOwner): [ClassId, MemberId | null] | null {
  const bound = checkerBound(self, file);
  switch (owner.kind) {
    case DecoratorOwnerKind.Class:
      return [owner.value, null];
    case DecoratorOwnerKind.Member: {
      const m = owner.value;
      const item = bound.memberOwner[m];
      const classId: [ClassId, MemberId | null] | null = item.kind === MemberOwnerKind.Class ? [item.value, m] : null;
      return classId;
    }
    case DecoratorOwnerKind.Param: {
      const p = owner.value;
      const boundOwner = bound.fns[bound.paramFn[p]].owner;
      if (boundOwner.kind === FnOwnerKind.Member) {
        const m = boundOwner.value;
        const x = bound.memberOwner[m];
        const classId: [ClassId, MemberId | null] | null = x.kind === MemberOwnerKind.Class ? [x.value, m] : null;
        return classId;
      }
      return null;
    }
  }
}

/** `newCallSignature` */
function syntheticSignature(self: Checker, this_: TypeId | null, params: Lasting<[Bytes, TypeId][]>, ret: TypeId): SigId {
  const types2 = checkerTypes(self);
  const typeParams = arenaBoxEmpty<TypeId>();
  const count = params.length;
  const list = pinned(roomy<SigParam>(count));
  for (const param of params) {
    const name = atoms(self).intern(param[0]);
    const ty = param[1];
    list.push(new SigParam(name, ty, /* optional */ false, /* rest */ false, /* isRequiredRest */ false, /* declaration */ null));
  }
  return types2.internSynthSig(
    new SynthSig(typeParams, /* params */ list.all(), ret, this_, /* of */ arenaBoxEmpty<SigId>(), /* isUnion */ true),
  );
}

/** `newFunctionType` */
function newFunctionType(self: Checker, this_: TypeId | null, params: Lasting<[Bytes, TypeId][]>, ret: TypeId): TypeId {
  "use inline";
  const signature = syntheticSignature(self, this_, params, ret);
  return typeOfSignature(self, signature, false);
}

/** `tryCreateTypeReference` for the global type `name`, whose resolver has `reportErrors`. */
function tryCreateTypeReference(self: Checker, name: Bytes, typeArguments: Lasting<TypeId[]>): TypeId {
  const name2 = atoms(self).intern(name);
  const target = getGlobalType(self, name2, typeArguments.length);
  if (target !== null) return internKey(self, { kind: TypeKeyKind.Ref, target, args: typeArguments });
  return TYPE_ID_UNKNOWN;
}

/** `newTypedPropertyDescriptorType` */
function newTypedPropertyDescriptorType(self: Checker, propertyType: TypeId): TypeId {
  "use inline";
  const name = atoms(self).intern(letters("TypedPropertyDescriptor"));
  return globalRefChecked(self, name, [propertyType]);
}

/** `getParentTypeOfClassElement` */
function getParentTypeOfClassElement(self: Checker, file: FileId, class_: ClassId, node: MemberId): TypeId {
  const classSymbol = classSym(self, file, class_);
  if ((checkerHir(self, file).members[node].flags & FLAGS_STATIC) !== 0) return typeOfSymbol(self, classSymbol);
  return declaredType(self, classSymbol);
}

/**
 * `getTypeOfNode(node)`, i.e. `getTypeOfSymbol(getSymbolOfDeclaration(node))`. Returns a method's function type,
 * or a property's or accessor's value type. `this` isn't substituted.
 */
function typeOfDecoratedMember(self: Checker, file: FileId, class_: ClassId, m: MemberId): TypeId {
  const holder = getParentTypeOfClassElement(self, file, class_, m);
  // `declareSymbolEx`: a declaration rejected by the symbol that already has its name gets its own symbol.
  if (!checkerBound(self, file).isMemberNotInTable(m)) {
    const key = checkerHir(self, file).members[m].key;
    const name = declaredMemberName(self, file, key);
    if (name !== null) {
      const ref = propRef(self, holder, name);
      if (ref !== null) {
        const prop = ref[0];
        return typeOfProp(self, prop, MAPPER_ID_IDENTITY);
      }
    }
  }
  return typeOfMemberDeclaration(self, file, m);
}

/**
 * The function type of just this method declaration, ignoring the method's other declarations:
 * `getOrCreateTypeFromSignature(getSignatureFromDeclaration(node))`.
 */
function typeOfMethodDeclaration(self: Checker, file: FileId, m: MemberId): TypeId {
  const bound = checkerBound(self, file);
  const func = checkerHir(self, file).members[m].func;
  const symbol = bound.symbolOfFunction(checkerHir(self, file), func);
  // The type of the symbol also has its exports.
  if (symbolIdIsSome(symbol) && tableIdIsSome(bound.symbol(symbol).exports)) {
    // Nothing substitutes the outer type parameters of what is decorated, so an instantiation is the same type.
    const shape = pinned(Shape.newIn());
    shape.call.push(sigOfDeclaration(self, file, func));
    shape.hasNoInstantiableSymbol = true;
    return synth(self, shape);
  }
  const parentScope = bound.scopes[bound.fns[func].scope].parent;
  const mapper = identityMapperForFns(self, file, parentScope, [[file, func]]);
  return internKey(self, { kind: TypeKeyKind.Fns, decls: [[file, func]], mapper });
}

/**
 * `getDecoratorCallSignature`. Returns `null` if the target can't be decorated, and where `links.decoratorSignature` still is
 * `anySignature`, because what is asked for needs the type of the class.
 */
export function decoratorCallSignature(self: Checker, file: FileId, owner: DecoratorOwner): SigId | null {
  if (self.decoratorSignaturesInProgress.all().some(other => other[0] === file && equalsDecoratorOwner(other[1], owner))) return null;
  self.decoratorSignaturesInProgress.push([file, owner]);
  const signature: SigId | null = checkerHir(self, file).legacyDecorators
    ? getLegacyDecoratorCallSignature(self, file, owner)
    : getEsDecoratorCallSignature(self, file, owner);
  self.decoratorSignaturesInProgress.length > 0 ? self.decoratorSignaturesInProgress.pop() : null;
  return signature;
}

/** `getLegacyDecoratorCallSignature` */
function getLegacyDecoratorCallSignature(self: Checker, file: FileId, owner: DecoratorOwner): SigId | null {
  const classId = classOfDecorated(self, file, owner);
  if (classId === null) return null;
  const [class_, member] = classId;
  const hir = checkerHir(self, file);
  if (owner.kind === DecoratorOwnerKind.Class) {
    const classSymbol = classSym(self, file, class_);
    const targetType = typeOfSymbol(self, classSymbol);
    const returnType = checkerUnion(self, [targetType, TYPE_ID_VOID]);
    return syntheticSignature(self, null, [[letters("target"), targetType]], returnType);
  }
  if (owner.kind === DecoratorOwnerKind.Param && member !== null) {
    const p = owner.value;
    const kind = hir.members[member].kind;
    if (kind === MemberKind.Constructor || kind === MemberKind.Method || kind === MemberKind.Setter) {
      // `params` doesn't include a `this` parameter.
      const index = (p - hir.fns[hir.members[member].func].params.start) >>> 0;
      let targetType: u32;
      let keyType: u32;
      if (hir.members[member].kind === MemberKind.Constructor) {
        const classSymbol = classSym(self, file, class_);
        targetType = typeOfSymbol(self, classSymbol);
        keyType = TYPE_ID_UNDEFINED;
      } else {
        targetType = getParentTypeOfClassElement(self, file, class_, member);
        keyType = getClassElementPropertyKeyType(self, file, member);
      }
      const indexType = numberLiteral(self, index, false);
      return syntheticSignature(
        self,
        null,
        [
          [letters("target"), targetType],
          [letters("propertyKey"), keyType],
          [letters("parameterIndex"), indexType],
        ],
        TYPE_ID_VOID,
      );
    }
  }
  if (owner.kind === DecoratorOwnerKind.Member && member !== null) {
    const kind = hir.members[member].kind;
    if (kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter || kind === MemberKind.Property) {
      const targetType = getParentTypeOfClassElement(self, file, class_, member);
      const keyType = getClassElementPropertyKeyType(self, file, member);
      const isPropertyDeclaration = hir.members[member].kind === MemberKind.Property;
      if (isPropertyDeclaration && (hir.members[member].flags & FLAGS_ACCESSOR) === 0)
        return syntheticSignature(
          self,
          null,
          [
            [letters("target"), targetType],
            [letters("propertyKey"), keyType],
          ],
          TYPE_ID_VOID,
        );
      const propertyType = typeOfDecoratedMember(self, file, class_, member);
      const descriptorType = newTypedPropertyDescriptorType(self, propertyType);
      const returnType = isPropertyDeclaration ? TYPE_ID_VOID : checkerUnion(self, [descriptorType, TYPE_ID_VOID]);
      return syntheticSignature(
        self,
        null,
        [
          [letters("target"), targetType],
          [letters("propertyKey"), keyType],
          [letters("descriptor"), descriptorType],
        ],
        returnType,
      );
    }
  }
  return null;
}

/** `getClassElementPropertyKeyType` */
function getClassElementPropertyKeyType(self: Checker, file: FileId, element: MemberId): TypeId {
  const hir = checkerHir(self, file);
  const name = hir.withName(hir.node<MemberId>(element, memberIdToNode));
  const withKind = hir.withKind(name);
  if (withKind === Kind.Identifier || withKind === Kind.NumericLiteral || withKind === Kind.StringLiteral)
    return stringLiteral(self, hir.withText(name), false);
  if (withKind === Kind.ComputedPropertyName) {
    const key = hir.members[element].key;
    if (key.kind === PropKeyKind.Computed) {
      const expression = key.value;
      const nameType = checkComputedPropertyName(self, file, expression);
      const isSymbol = isAssignableToKind(self, nameType, isSymbolLike, TYPE_ID_SYMBOL, false);
      if (isSymbol) return nameType;
      // `["a"]`, `[0]`
      return TYPE_ID_STRING;
    }
    return TYPE_ID_STRING;
  }
  return TYPE_ID_ERROR;
}

/** `getESDecoratorCallSignature` */
function getEsDecoratorCallSignature(self: Checker, file: FileId, owner: DecoratorOwner): SigId | null {
  const classId = classOfDecorated(self, file, owner);
  if (classId === null) return null;
  const [class_, member] = classId;
  const hir = checkerHir(self, file);
  if (owner.kind === DecoratorOwnerKind.Class) {
    const classSymbol = classSym(self, file, class_);
    const targetType = typeOfSymbol(self, classSymbol);
    // `newClassDecoratorContextType`
    const contextType = tryCreateTypeReference(self, letters("ClassDecoratorContext"), [targetType]);
    return newEsDecoratorCallSignature(self, targetType, contextType, targetType);
  }
  if (owner.kind === DecoratorOwnerKind.Member && member !== null) {
    const kind = hir.members[member].kind;
    if (kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter) {
      const valueType =
        hir.members[member].kind === MemberKind.Method
          ? typeOfMethodDeclaration(self, file, member)
          : typeOfDecoratedMember(self, file, class_, member);
      const thisType = getParentTypeOfClassElement(self, file, class_, member);
      // `newGetterFunctionType`
      // `newSetterFunctionType`
      const kind2 = hir.members[member].kind;
      const targetType =
        kind2 === MemberKind.Getter
          ? newFunctionType(self, null, [], valueType)
          : kind2 === MemberKind.Setter
            ? newFunctionType(self, null, [[letters("value"), valueType]], TYPE_ID_VOID)
            : valueType;
      const contextType = newClassMemberDecoratorContextTypeForNode(self, file, member, thisType, valueType);
      return newEsDecoratorCallSignature(self, targetType, contextType, targetType);
    }
  }
  if (owner.kind === DecoratorOwnerKind.Member && member !== null && hir.members[member].kind === MemberKind.Property) {
    const valueType = typeOfDecoratedMember(self, file, class_, member);
    const thisType = getParentTypeOfClassElement(self, file, class_, member);
    let targetType: u32;
    let returnType: u32;
    if ((hir.members[member].flags & FLAGS_ACCESSOR) !== 0) {
      targetType = tryCreateTypeReference(self, letters("ClassAccessorDecoratorTarget"), [thisType, valueType]);
      returnType = tryCreateTypeReference(self, letters("ClassAccessorDecoratorResult"), [thisType, valueType]);
    } else {
      // `newClassFieldDecoratorInitializerMutatorType`
      const value: [[Bytes, TypeId]] = [[letters("value"), valueType]];
      targetType = TYPE_ID_UNDEFINED;
      returnType = newFunctionType(self, thisType, [value[0]], valueType);
    }
    const contextType = newClassMemberDecoratorContextTypeForNode(self, file, member, thisType, valueType);
    return newEsDecoratorCallSignature(self, targetType, contextType, returnType);
  }
  return null;
}

/** `getClassMemberDecoratorContextOverrideType` */
function getClassMemberDecoratorContextOverrideType(self: Checker, nameType: TypeId, isPrivate: boolean, isStatic: boolean): TypeId {
  const all: Lasting<[Bytes, u32][]> = [
    [letters("name"), nameType],
    [letters("private"), isPrivate ? TYPE_ID_TRUE : TYPE_ID_FALSE],
    [letters("static"), isStatic ? TYPE_ID_TRUE : TYPE_ID_FALSE],
  ];
  const vec = pinned(new Vec<Pinned<Prop>>());
  vec.reserve(3);
  for (const item of all) {
    vec.push(
      new Prop(
        /* name */ atoms(self).intern(item[0]),
        /* flags */ 0,
        { kind: PropSourceKind.Type, value: item[1] },
        MAPPER_ID_IDENTITY,
        /* nameType */ TYPE_ID_BLANK,
      ),
    );
  }
  const base = pinned(Shape.newIn());
  return synth(
    self,
    new Shape(
      base.symbolDeclaredAt,
      base.symbol,
      /* props */ vec.moved(),
      base.call.moved(),
      base.construct.moved(),
      base.index.moved(),
      base.literal,
      base.isRegular,
      base.containsWideningType,
      base.isJsLiteral,
      base.isObjectRestType,
      base.instantiationExpression,
      base.instantiationTarget,
      base.defaultOf,
      base.createdFrom,
      base.spreadRank,
      base.propertiesOf,
      base.singleSignatureArguments,
      base.hasNoInstantiableSymbol,
      base.patternAt,
      base.constructedBy,
      base.mapper,
    ),
  );
}

/** `newClassMemberDecoratorContextTypeForNode` */
function newClassMemberDecoratorContextTypeForNode(
  self: Checker,
  file: FileId,
  node: MemberId,
  thisType: TypeId,
  valueType: TypeId,
): TypeId {
  const hir = checkerHir(self, file);
  const member = hir.members[node];
  const isStatic = (member.flags & FLAGS_STATIC) !== 0;
  const [key, nameKind] = hir.keyOf(hir.node<MemberId>(node, memberIdToNode));
  const isPrivate = key.kind === PropKeyKind.Private;
  let nameType: TypeId;
  if (key.kind === PropKeyKind.Private) {
    const name = key.value;
    // `#x` as written in the source, without the part that distinguishes it from other classes' `#x`.
    const text = atoms(self).intern(writtenName(self, name));
    nameType = stringLiteral(self, text, false);
  } else {
    nameType = literalTypeFromPropertyName(self, file, key, nameKind, member.namePos) ?? TYPE_ID_NEVER;
  }
  const kind = member.kind;
  let context: Bytes;
  matched: {
    switch (kind) {
      case MemberKind.Method:
        context = letters("ClassMethodDecoratorContext");
        break matched;
      case MemberKind.Getter:
        context = letters("ClassGetterDecoratorContext");
        break matched;
      case MemberKind.Setter:
        context = letters("ClassSetterDecoratorContext");
        break matched;
    }
    if ((member.flags & FLAGS_ACCESSOR) !== 0) {
      context = letters("ClassAccessorDecoratorContext");
      break matched;
    }
    context = letters("ClassFieldDecoratorContext");
  }
  const contextType = tryCreateTypeReference(self, context, [thisType, valueType]);
  const overrideType = getClassMemberDecoratorContextOverrideType(self, nameType, isPrivate, isStatic);
  return intersection(self, [contextType, overrideType]);
}

/** `newESDecoratorCallSignature` */
function newEsDecoratorCallSignature(self: Checker, target: TypeId, context: TypeId, nonOptionalReturnType: TypeId): SigId {
  "use inline";
  const returnType = checkerUnion(self, [nonOptionalReturnType, TYPE_ID_VOID]);
  return syntheticSignature(
    self,
    null,
    [
      [letters("target"), target],
      [letters("context"), context],
    ],
    returnType,
  );
}

/** `getDecoratorArgumentCount` */
export function decoratorArgumentCount(self: Checker, file: FileId, owner: DecoratorOwner, params: Lasting<SigParam[]>): usize {
  const hir = checkerHir(self, file);
  if (!hir.legacyDecorators) return Math.min(Math.max(parameterCount(self, params), 1), 2);
  switch (owner.kind) {
    case DecoratorOwnerKind.Class:
      return 1;
    case DecoratorOwnerKind.Param:
      return 3;
    case DecoratorOwnerKind.Member: {
      const m = owner.value;
      if (hir.members[m].kind === MemberKind.Property) {
        if ((hir.members[m].flags & FLAGS_ACCESSOR) !== 0) return 3;
        return 2;
      }
      if (params.length <= 2) return 2;
      return 3;
    }
  }
}

/** The span of the decorator whose expression is `e`. */
export function decoratorPosition(self: Checker, file: FileId, e: ExprId): DecoratorSpan {
  const start = startOf(self, file, e);
  const atSign = startOfTokenBefore(cowDeref_U8s(checkerHir(self, file).text), start, letters("@"));
  return new DecoratorSpan(
    atSign ?? start,
    start,
    endOfExpr(self, file, e),
    /* isParenthesized */ start !== startInsideParentheses(self, file, e),
  );
}

export function reportDecorators(checker: Checker, file: FileId): void {
  const hir = checkerHir(checker, file);
  const bound = checkerBound(checker, file);
  // `checkDecorators` never visits decorators on a missing declaration or on a `this` parameter.
  const list = hir.strayDecorators;
  const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
  for (const [start, end] of all) {
    checker.neverChecked.push([start, end]);
    checker.reported.retain(d => d.start < start || d.start >= end || d.byEmit || isBinderDiagnostic(d.code));
  }
  const decorators = hir.decorators;
  const end = (decorators !== null ? decorators.all() : []).length;
  for (let i = 0; i < end; i++) {
    const list = hir.decorators;
    const [owner, e]: [DecoratorOwner, u32] = (list !== null ? list.all() : [])[i];
    // `checkWithStatement` doesn't check the body.
    if (bound.isUnchecked(e) || (fileInIsInWith(hir, hir.exprs[e].pos) && isNeverChecked(checker, hir.exprs[e].pos))) continue;
    const decoratorSpan = decoratorPosition(checker, file, e);
    const atSign = decoratorSpan.atSign;
    // `checkGrammarModifiers` reports a decorator in an invalid position, and then nothing else is reported
    // between it and the declaration.
    const rejectedDecorators = bound.rejectedDecorators;
    if ((rejectedDecorators !== null ? rejectedDecorators.all() : []).includes(e)) {
      let end: u32;
      switch (owner.kind) {
        case DecoratorOwnerKind.Class: {
          const c = owner.value;
          end = hir.classes[c].namePos;
          break;
        }
        case DecoratorOwnerKind.Member: {
          const m = owner.value;
          end = hir.members[m].namePos;
          break;
        }
        case DecoratorOwnerKind.Param: {
          const p = owner.value;
          end = hir.pats[hir.params[p].pat].pos;
          break;
        }
      }
      const end22 = end;
      checker.neverChecked.push([(atSign + 1) >>> 0, end22]);
      checker.reported.retain(d => d.start <= atSign || d.start >= end22 || d.byEmit || isBinderDiagnostic(d.code));
      continue;
    }
    // `checkClassDeclaration`, on the first decorator of the class.
    if (hir.legacyDecorators && !hir.hasParseDiagnostics) {
      const decoratorOwner = owner;
      if (decoratorOwner.kind === DecoratorOwnerKind.Class) {
        const class_ = decoratorOwner.value;
        const list = hir.decorators;
        const decoratorOwners: Lasting<[DecoratorOwner, u32][]> = list !== null ? list.all() : [];
        const result: [DecoratorOwner, u32] | null = decoratorOwners.find(item => equalsDecoratorOwner(item[0], owner)) ?? null;
        if (result !== null && result[1] === e) {
          const self = hir.classes[class_].members;
          const from = self.start;
          const end = (self.start + self.len) >>> 0;
          let holds: boolean = false;
          for (let i2 = from; i2 < end; i2++) {
            const m = memberIdFrom(i2);
            if ((hir.members[m].flags & FLAGS_STATIC) !== 0 && hir.members[m].key.kind === PropKeyKind.Private) {
              holds = true;
              break;
            }
          }
          if (holds)
            errorAt(checker, [file, atSign, decoratorSpan.end], 18036, []).class_ = DiagnosticClass.TypeScriptGrammar as DiagnosticClass;
        }
      }
    }
    if (!hir.hasParseDiagnostics && !decoratorSpan.isParenthesized) {
      const invalid = invalidSyntaxInDecorator(checker, file, e);
      if (invalid !== null) {
        const diagnostic = errorAt(checker, [file, decoratorSpan.start, decoratorSpan.end], 1497, []);
        diagnostic.class_ = diagnosticClassEarlyErrorIf(!hir.legacyDecorators, DiagnosticClass.TypeScriptGrammar);
        diagnostic.addRelatedInfo(Reported.bare([file, invalid.from, invalid.to], 1498));
      }
    }
    // The errors of a visit that isn't kept are lost, and the class isn't visited again if a nested visit was kept.
    const since = checker.reported.length;
    checkDecorator(checker, file, owner, e);
    if (checker.reported.length > since) {
      const again2 = pinned(checker.reported.splitOff(since));
      const reporteds = again2.all();
      const new_ = pinned(new Records<Reported>());
      for (const reported of reporteds) {
        if (!!checker.reported.all().some(x => x.file === reported.file && x.start === reported.start && x.code === reported.code))
          continue;
        new_.push(reported);
      }
      checker.reported.add(new_.all());
    }
  }
}

/**
 * Returns the span of `checkGrammarDecorator`'s `errorNode`: the first part of `e` that isn't a name, `a.b.c`, or
 * a call of either. For a `?.` it's the token, not the node containing it.
 */
export function invalidSyntaxInDecorator(self: Checker, file: FileId, e: ExprId): InvalidDecoratorSyntax | null {
  const hir = checkerHir(self, file);
  // Reads the source text, so it's only computed for the reported node.
  let node: ExprId = e;
  let canHaveCall: boolean = true;
  let found: InvalidDecoratorSyntax | null = null;
  for (;;) {
    if (node !== e && hirIsParenthesized(hir, node)) {
      return new InvalidDecoratorSyntax(startOf(self, file, node), endOfExpr(self, file, node));
    }
    const kind = fileInCheckedKind(hir, node);
    switch (kind.kind) {
      case ExprKindTag.Instantiation:
        node = kind.expr;
        break;
      case ExprKindTag.NonNull:
        node = kind.value;
        break;
      case ExprKindTag.Call: {
        const c = kind.value;
        if (!canHaveCall) found = new InvalidDecoratorSyntax(startOf(self, file, node), endOfExpr(self, file, node));
        if (hir.calls[c].chain === Chain.Start) {
          const from = skipTriviaFrom(self, file, endOfExpr(self, file, hir.calls[c].callee));
          found = new InvalidDecoratorSyntax(from, (from + 2) >>> 0);
        }
        node = hir.calls[c].callee;
        canHaveCall = false;
        break;
      }
      case ExprKindTag.Dot: {
        const obj = kind.obj;
        if (kind.chain === Chain.Start) {
          const from = skipTriviaFrom(self, file, endOfExpr(self, file, obj));
          found = new InvalidDecoratorSyntax(from, (from + 2) >>> 0);
        }
        node = obj;
        canHaveCall = false;
        break;
      }
      case ExprKindTag.Ident:
        return found;
      default:
        return new InvalidDecoratorSyntax(startOf(self, file, node), endOfExpr(self, file, node));
    }
  }
}

/** `checkDecorator` */
export function checkDecorator(self: Checker, file: FileId, owner: DecoratorOwner, e: ExprId): void {
  const reported: Pinned<Records<Reported>> | null = self.p.decoratorDiagnostics.get(self.task, [file, e]);
  if (reported !== null) {
    reportDecoratorAgain(self, recordsOver<Reported>(recordsMade<Reported>(reported.length, i => pinned(reported.room[i].clone()))));
    return;
  }
  const all: Lasting<DecoratorInProgress[]> = self.decoratorsInProgress.all();
  const outer = lastPositionFrom(0, all.length, i => {
    const it = all[i];
    return it.file === file && it.decorator === e;
  });
  if (outer === null)
    self.decoratorsInProgress.push(
      new DecoratorInProgress(file, /* decorator */ e, /* height */ self.stack.length, /* resolved */ null, /* reportedByNested */ null),
    );
  const at = outer ?? self.decoratorsInProgress.length - 1;
  const since = self.reported.length;
  const serial = self.work;
  const item = self.decoratorsInProgress.room[at];
  const { height, resolved: known } = item;
  if (outer !== null && known === null && rejectDecoratorBehindBarrier(self, height)) return;
  let resolved: ResolvedCall | null = known;
  if (known === null) {
    // `getResolvedSignature` resets the resolution stack only the first time.
    const resolutionStart = self.resolutionStart;
    if (outer === null) self.resolutionStart = self.stack.length;
    const outerErrors = self.callResolutionErrors;
    self.callResolutionErrors = null as Pinned<Records<Reported>> | null;
    const own: ResolvedCall | null = resolveDecorator(self, file, owner, e);
    self.callResolutionErrors = outerErrors;
    self.resolutionStart = resolutionStart;
    // "this inner resolution sets the resolvedSignature first"
    const assigned = self.decoratorsInProgress.room[at].resolved;
    resolved = assigned ?? own;
    if (assigned === null && assignsLinksSince(self, serial)) self.decoratorsInProgress.room[at].resolved = resolved;
  }
  const resolved2: ResolvedCall | null = resolved;
  if (resolved2 !== null) checkReturnTypeOfDecorator(self, file, owner, e, resolved2);
  if (outer !== null) {
    if (known === null && assignsLinksSince(self, serial)) {
      const reported = pinned(
        recordsOver<Reported>(recordsMade<Reported>(self.reported.length - since, i => pinned(self.reported.room[since + i].clone()))),
      );
      if (self.decoratorsInProgress.room[at].reportedByNested === null)
        self.decoratorsInProgress.room[at].reportedByNested = new Records<Reported>();
      self.decoratorsInProgress.room[at].reportedByNested!.add(reported.all());
    }
    return;
  }
  const decoratorInProgress: Pinned<DecoratorInProgress> | null =
    self.decoratorsInProgress.length > 0 ? self.decoratorsInProgress.pop() : null;
  const nested: Pinned<Records<Reported>> | null = decoratorInProgress !== null ? decoratorInProgress.reportedByNested : null;
  const isInCycle =
    nested !== null ||
    self.decoratorsInProgress.length !== 0 ||
    (self.frames.length > 0 && self.frames.room[self.frames.length - 1].marks.tainted);
  if (!isInCycle || !assignsLinksSince(self, serial)) return;
  storeDecorator(self, file, e, since, nested ?? pinned(new Records<Reported>()));
}

/** False if a loop, a limit, a rejected query or a request that TypeScript doesn't make has changed the result. */
export function assignsLinksSince(self: Checker, serial: u64): boolean {
  "use inline";
  return self.rejectedAt < serial && self.limitAt < serial && !self.isInFlowLoop() && self.eager.length <= self.loopValues.length;
}

/** `links.resolvedSignature` of a decorator is assigned in a cycle as well, and its errors aren't reported again. */
function storeDecorator(self: Checker, file: FileId, e: ExprId, since: usize, nested: Pinned<Records<Reported>>): void {
  "use cold";
  self.task.stopWritingImmediately();
  for (const item of nested.all()) {
    if (!anyFrom(0, self.reported.length - since, i => self.reported.room[since + i].equals(item))) self.reported.push(item);
  }
  const reported = pinned(
    recordsOver<Reported>(recordsMade<Reported>(self.reported.length - since, i => pinned(self.reported.room[since + i].clone()))),
  );
  if (reported.length !== 0) noteReported(self);
  self.p.decoratorDiagnostics.insert(self.task, [file, e], reported, newStored());
}

function reportDecoratorAgain(self: Checker, reported: Pinned<Records<Reported>>): void {
  "use cold";
  if (reported.length !== 0) {
    noteReported(self);
    self.reported.add(reported.all());
  }
}

/** Replaces `links.resolvedSignature` of a decorator that's being resolved. Returns what it was. */
export function replaceResolvedDecorator(self: Checker, file: FileId, e: ExprId, resolved: ResolvedCall | null): ResolvedCall | null {
  const all: Lasting<DecoratorInProgress[]> = self.decoratorsInProgress.all();
  let found: Pinned<DecoratorInProgress> | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const it = all[i];
    if (it.file === file && it.decorator === e) {
      found = it;
      break;
    }
  }
  const known: Pinned<DecoratorInProgress> | null = found;
  if (known === null) return null;
  const old = known.resolved;
  known.resolved = resolved;
  return old;
}

/** `resolveDecorator`. Returns `null` if `getEffectiveDecoratorArguments` gets no signature. */
function resolveDecorator(checker: Checker, file: FileId, owner: DecoratorOwner, e: ExprId): ResolvedCall | null {
  const anySignature: ResolvedCall | null = new ResolvedCall(null, TYPE_ID_ANY);
  checkExpression(checker, file, e);
  const hir = checkerHir(checker, file);
  const decoratorSpan = decoratorPosition(checker, file, e);
  const { atSign, start, end, isParenthesized } = decoratorSpan;
  const function_ = typeOfExpr(checker, file, e);
  const apparent = apparentType(checker, function_);
  // `resolveErrorCall`
  if (isErrorType(checker, apparent)) return anySignature;
  const sigs = signatures(checker, apparent, false);
  const constructs = listDeref<SigId>(signatures(checker, apparent, true)).length;
  if (isUntypedFunctionCall(checker, function_, apparent, listDeref<SigId>(sigs).length, constructs)) return anySignature;
  let head: u32;
  switch (owner.kind) {
    case DecoratorOwnerKind.Class:
      head = 1238;
      break;
    case DecoratorOwnerKind.Param:
      head = 1239;
      break;
    case DecoratorOwnerKind.Member: {
      const m = owner.value;
      if (hir.members[m].kind === MemberKind.Property) {
        head = 1240;
        break;
      }
      head = 1241;
      break;
    }
  }
  if (checker.decoratorSignaturesInProgress.all().some(other => other[0] === file && equalsDecoratorOwner(other[1], owner))) return null;
  // `isPotentiallyUncalledDecorator` uses the declared parameters, so a parameter of type `void` counts as
  // required.
  if (listDeref<SigId>(sigs).length !== 0 && !isParenthesized) {
    const all = listDeref<SigId>(sigs);
    let found: boolean = true;
    for (const item of all) {
      let holds: boolean;
      block: {
        // The type of a rest parameter isn't requested.
        const decl = sigDecl(checker, item);
        if (decl !== null) {
          const file = decl[0];
          const func = decl[1];
          const hir2 = checkerHir(checker, file);
          const self = hir2.fns[func].params;
          const from = self.start;
          const end = (self.start + self.len) >>> 0;
          if (anyFrom(from, end, i => (hir2.params[paramIdFrom(i)].flags & FLAGS_REST) !== 0)) {
            holds = false;
            break block;
          }
        }
        const params = sigParamsWithFirst(checker, item, 0);
        let args = minArgs(listDeref<SigParam>(params)) === 0;
        if (args) {
          const sigParams = listDeref<SigParam>(params);
          args = !(sigParams.length > 0 && sigParams[sigParams.length - 1].rest);
        }
        holds = args && listDeref<SigParam>(params).length < decoratorArgumentCount(checker, file, owner, listDeref<SigParam>(params));
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    if (found) {
      errorAt(checker, [file, atSign, end], 1329, [{ kind: ArgKind.Bytes, value: sourceText(checker, file, start, end).bytes() }]);
      return anySignature;
    }
  }
  if (listDeref<SigId>(sigs).length === 0) {
    invocationError(checker, [file, start, end], 2349, e, apparent, [false, false], head);
    return anySignature;
  }
  if (decoratorCallSignature(checker, file, owner) === null) return anySignature;
  const node: CallLike = { kind: CallLikeKind.Decorator, value: owner } as CallLike;
  const args = pinned(effectiveCallArguments(checker, file, e, node));
  const thisArg = thisArgumentOfCall(checker, file, e, node);
  const resolved = resolveCall(checker, file, e, node, listDeref<SigId>(sigs), [], args.all(), thisArg, ExpectsReturn.Yes, head);
  // A decorator has no entry in `calls`.
  const reported = checker.callResolutionErrors;
  checker.callResolutionErrors = null;
  if (reported !== null) checker.reported.add(reported.all());
  return resolved;
}

/** The part of `checkDecorator` behind `getResolvedSignature`. */
function checkReturnTypeOfDecorator(self: Checker, file: FileId, owner: DecoratorOwner, e: ExprId, resolved: ResolvedCall): void {
  const hir = checkerHir(self, file);
  const returned = withReturnType(self, resolved).ret;
  if (isAny(self, returned)) return;
  const expected = decoratorCallSignature(self, file, owner);
  if (expected === null) return;
  const expectedType = sigReturn(self, expected);
  const position = decoratorPosition(self, file, e);
  const { start, end } = position;
  let code: u32;
  if (owner.kind === DecoratorOwnerKind.Param) {
    code = 1271;
  } else {
    if (owner.kind === DecoratorOwnerKind.Member && hir.members[owner.value].kind === MemberKind.Property && hir.legacyDecorators) {
      code = 1271;
    } else {
      code = 1270;
    }
  }
  checkTypeAssignableTo(self, returned, expectedType, [file, start, end], code);
}
