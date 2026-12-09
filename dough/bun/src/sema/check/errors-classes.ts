"use on demand";
"use among threads";
import { Buf, concat, stripPrefixBytes } from "../../../rust/buf.ts";
import { type Bytes, cut } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import {
  SymbolAtLocationKind,
  classSym,
  isPatternLiteral,
  symbolAtLocationAsBinderSymbol,
  symbolOfType,
  typeOfExpr,
  typeOfSymbol,
} from "../../ahead.ts";
import { immutableLastIndexOfChar } from "../../bun-core/string/immutable.ts";
import { SYMBOL_NAME_PREFIX, type SemaAtom, prototype } from "../atom.ts";
import { type Decl, DeclKind, MemberOwnerKind, SYM_FLAGS_CLASS } from "../bind/index.ts";
import { moduleOptions } from "./aot/compiled-file.ts";
import { declaredSig } from "./call.ts";
import { checkTypeNodeWorker } from "./check-source-file.ts";
import { declaredType, sigDecl, sigReturn, typeFromNode } from "./decl.ts";
import { enclosingClasses, orderOfProperty } from "./errors-access.ts";
import { skipOuterExpressions } from "./errors-misc.ts";
import { fullyQualifiedName } from "./errors-names-and-exports.ts";
import type { Checker } from "./flow.ts";
import {
  checkerBound,
  checkerHir,
  data,
  hasAnyFlag,
  hasTypeVariables,
  isDeferred,
  isErrorType,
  isObjectType,
  isStackLow,
  isTypeVariable,
} from "./index.ts";
import { instantiate, mapperFrom } from "./instantiate.ts";
import { isGeneric } from "./mapped.ts";
import { propToString } from "./print.ts";
import { distanceOfCandidate, runesOf } from "./regexp-scanner.ts";
import { baseConstraintOf, isAbstractSignature, isIdentical, mappedKeys, mappedNameType, mappedOrigin, mappedTypeParam } from "./relate.ts";
import {
  apparentType,
  baseConstructorTypeOfClass,
  baseTypes,
  checkerMembers,
  classDeclarationExtendsNull,
  declaredMemberName,
  getPropertyOfType,
  isMemberSymbol,
  isMixinConstructorType,
  propertyNameOfType,
  reduced,
  signatures,
  spanToReportBaseAt,
  standsBelowUndeclaredClass,
  superConstructorSigs,
  writtenName,
} from "./shape.ts";
import { type Arg, ArgKind, error, errorAt } from "./sink.ts";
import { endOfExpr, endOfParam, endOfTypeNode, errorRangeOfClass, errorRangeOfMember } from "./spans.ts";
import {
  type ClassId,
  type ExprId,
  ExprKindTag,
  FLAGS_ABSTRACT,
  FLAGS_AMBIENT,
  FLAGS_OVERRIDE,
  FLAGS_PARAMETER_PROPERTY,
  FLAGS_PRIVATE,
  FLAGS_STATIC,
  type Flags,
  FnBodyKind,
  type FnId,
  type InterfaceId,
  type MemberId,
  MemberKind,
  PARAM_ID_NONE,
  type ParamId,
  PatKindTag,
  type PropKey,
  PropKeyKind,
  type StmtId,
  StmtKindTag,
  TypeNodeKindTag,
  exprIdIsNone,
  exprIdIsSome,
  fileInFindModifier,
  fileInModifiersToFlags,
  fnIdIsSome,
  isDynamicName,
  isEntityNameExpression,
  memberIdFrom,
  paramIdFrom,
  paramIdIsNone,
  paramIdIsSome,
  stmtIdFrom,
  typeNodeIdFrom,
} from "../hir.ts";
import {
  type FileInInArena,
  Kind,
  NODE_NONE,
  type Node,
  NodeDataKind,
  Part,
  classIdToNode,
  exprIdToNode,
  fnIdToNode,
  kindIsFunctionLike,
  memberIdToNode,
  nodeIsSome,
  nodeToNode,
  nodeWith,
  stmtIdToNode,
} from "../node.ts";
import type { FileId, Sym } from "../program.ts";
import { type Prop, PropSourceKind, type SigId, TYPE_ID_ERROR, TYPE_ID_OBJECT, TypeDataKind, type TypeId } from "../types.ts";
import { listDeref } from "../util.ts";

/** The results of `getBaseConstructorTypeOfClass` and `getBaseTypes` for a class with an `extends` clause. */
const enum ClassBaseKind {
  /** Undetermined. */
  Unknown,
  /** It has no `extends` clause, or no base types. */
  Nothing,
  /** `constructor` is the type of the expression after `extends`, and `base` is the first of its base types. */
  Is,
}
type ClassBase =
  | { readonly kind: ClassBaseKind.Unknown }
  | { readonly kind: ClassBaseKind.Nothing }
  | { readonly kind: ClassBaseKind.Is; readonly constructor_: TypeId; readonly base: TypeId };

/** The argument of `checkMemberForOverrideModifier`: a class member or a parameter property. */
class Overrider implements Value {
  constructor(
    readonly key: PropKey,
    readonly flags: Flags,
    /** The member, or the constructor that has the parameter. */
    readonly member: MemberId,
    /** `NONE` for a member. */
    readonly param: ParamId,
  ) {}
}

/**
 * The code `checkMemberForOverrideModifier` reports in a JavaScript file in place of `code`. The message mentions the
 * `@override` tag instead of the modifier. 4116 has no such variant.
 */
function jsOverrideCode(code: u32): u32 {
  "use inline";
  switch (code) {
    case 0x1010:
      return 4121;
    case 4113:
      return 4122;
    case 4114:
      return 4119;
    case 4115:
      return 4120;
    case 4117:
      return 4123;
    case 4127:
      return 0x1020;
    default:
      return code;
  }
}

/** `checkClassLikeDeclaration`, from `baseTypeNode` to the `implements` clauses. */
export function reportClassLikeDeclaration(self: Checker, file: FileId, c: ClassId, sym: Sym): void {
  const hir = checkerHir(self, file);
  const class_ = hir.classes[c];
  const base = baseOfClass(self, file, c, sym);
  if (base.kind === ClassBaseKind.Is) {
    const { constructor_, base: base2 } = base;
    const staticBaseType = apparentType(self, constructor_);
    checkBaseTypeAccessibility(self, file, c, staticBaseType);
    if (isTypeVariable(self, constructor_)) {
      const staticType = typeOfSymbol(self, sym);
      const own = signatures(self, staticType, true);
      const [start, end]: [u32, u32] = errorRangeOfClass(self, file, c);
      if (!isMixinConstructorType(self, listDeref<SigId>(own))) {
        errorAt(self, [file, start, end], 2545, []);
      } else {
        const holds =
          (class_.flags & FLAGS_ABSTRACT) === 0 &&
          listDeref<SigId>(signatures(self, constructor_, true)).some(x => isAbstractSignature(self, x));
        if (holds) errorAt(self, [file, start, end], 2797, []);
      }
    } else {
      const symbolAtLocation = symbolOfType(self, staticBaseType);
      if (!(
        symbolAtLocation !== null &&
        symbolAtLocation.kind === SymbolAtLocationKind.Symbol &&
        (self.files.flags(symbolAtLocation.value) & SYM_FLAGS_CLASS) !== 0
      )) {
        // A base constructor that isn't a class must return the same type from every construct signature.
        const returns = pinned(new Vec<u32>());
        for (const sig of superConstructorSigs(self, sym).all()) returns.push(sigReturn(self, sig));
        const allTheSame = returns.all().every(x => isIdentical(self, x, base2));
        if (!allTheSame) {
          const at = spanToReportBaseAt(self, file, c);
          if (at !== null) errorAt(self, at, 2510, []);
        }
      }
    }
  }
  checkMembersForOverrideModifier(self, file, c, sym, base);
  const range = class_.implements_.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const node = typeNodeIdFrom(all[i]);
    // `!IsEntityNameExpression(expr)`, whose type is the error type.
    const kind = hir.types[node].kind;
    if (kind.kind === TypeNodeKindTag.Heritage) {
      const end = endOfExpr(self, file, kind.expr);
      errorAt(self, [file, hir.types[node].pos, end], 2500, []);
    }
    // `checkTypeReferenceNode`. `checkSourceElement` doesn't visit the element, so `c.currentNode` stays the
    // class until the type arguments are visited.
    checkTypeNodeWorker(self, file, node);
    if (hir.types[node].kind.kind !== TypeNodeKindTag.Ref) continue;
    const implemented = typeFromNode(self, file, node);
    const implemented2 = reduced(self, implemented);
    if (isSettledBase(self, implemented2) && !isValidBaseType(self, implemented2)) {
      errorAt(self, [file, hir.types[node].pos, endOfTypeNode(self, file, node)], 2422, []);
    }
  }
}

/** `getBaseConstructorTypeOfClass` and `getBaseTypes(classType)[0]` for the class `c` of `sym`. */
function baseOfClass(self: Checker, file: FileId, c: ClassId, sym: Sym): ClassBase {
  const class_ = checkerHir(self, file).classes[c];
  if (exprIdIsNone(class_.extends_)) return { kind: ClassBaseKind.Nothing };
  const constructor_ = baseConstructorTypeOfClass(self, sym);
  const all = listDeref<TypeId>(baseTypes(self, sym));
  if (all.length > 0) {
    const base = all[0];
    return { kind: ClassBaseKind.Is, constructor_, base };
  }
  const list = pinned(superConstructorSigs(self, sym));
  const returned = list.length > 0 ? sigReturn(self, list.room[0]) : TYPE_ID_ERROR;
  if (isErrorType(self, returned) || isSettledBase(self, returned)) return { kind: ClassBaseKind.Nothing };
  return { kind: ClassBaseKind.Unknown };
}

/**
 * `checkBaseTypeAccessibility`: TS2675. A class with a private constructor can only be extended inside its own
 * declaration.
 */
function checkBaseTypeAccessibility(self: Checker, file: FileId, c: ClassId, apparent: TypeId): void {
  const all = listDeref<SigId>(signatures(self, apparent, true));
  if (all.length === 0) return;
  const first = all[0];
  const declared = declaredSig(self, first);
  const hir = checkerHir(self, file);
  const decl = sigDecl(self, declared);
  if (decl !== null) {
    const [declaredIn, func] = decl;
    if ((checkerHir(self, declaredIn).fns[func].flags & FLAGS_PRIVATE) !== 0) {
      const errorsSmallSymbolAtLocation = symbolOfType(self, apparent);
      const symbol = errorsSmallSymbolAtLocation !== null ? symbolAtLocationAsBinderSymbol(errorsSmallSymbolAtLocation) : null;
      if (symbol !== null) {
        if (
          !enclosingClasses(self, file, hir.classes[c].extends_)
            .all()
            .some(x => classSym(self, file, x).equals(symbol))
        ) {
          // `t.symbol`. tsgo dereferences nil for a type that has none.
          // `GetClassLikeDeclarationOfSymbol(t.symbol)` is nil for an interface.
          const name = pinned(fullyQualifiedName(self, symbol, null));
          error<Node>(
            self,
            file,
            nodeWith(hir.node<ClassId>(c, classIdToNode), Part.Base),
            2675,
            [{ kind: ArgKind.Bytes, value: name.bytes() }],
            nodeToNode,
          );
        }
      }
    }
  }
}

/**
 * True if the resolution of `ty` is final: all of it is known, and it isn't deferred on type parameters that don't
 * exist.
 */
export function isSettledBase(self: Checker, ty: TypeId): boolean {
  "use inline";
  return hasTypeVariables(self, ty) || !isDeferred(self, ty);
}

/**
 * `isValidBaseType`: `any`, an object type with statically known members, or an intersection of such types. A type
 * that couldn't be resolved is accepted.
 */
export function isValidBaseType(self: Checker, ty: TypeId): boolean {
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.TypeParam || tyData.it.kind === TypeDataKind.ThisParam) {
    const constraint = baseConstraintOf(self, ty);
    if (constraint !== null) return isValidBaseType(self, constraint);
  }
  const data2 = data(self, ty);
  if (data2.it.kind === TypeDataKind.Intersection) {
    const parts = data2.it.value;
    return parts.every(x => isValidBaseType(self, x));
  }
  return (isObjectType(self, ty) || ty === TYPE_ID_OBJECT || hasAnyFlag(self, ty)) && !isGenericMappedBase(self, ty);
}

/** `isGenericMappedType`: its constraint type or its name type is generic. */
function isGenericMappedBase(self: Checker, ty: TypeId): boolean {
  if (mappedOrigin(self, ty) === null) return false;
  if (isGeneric(self, ty)) return true;
  const name = mappedNameType(self, ty);
  if (name === null) return false;
  const param = mappedTypeParam(self, ty);
  const keys = mappedKeys(self, ty);
  const mapper = mapperFrom(self, [param], [keys]);
  const name2 = instantiate(self, name, mapper);
  return isGeneric(self, name2) && !isPatternLiteral(self, name2);
}

/** The end of `checkInterfaceDeclaration`: 2499. */
export function checkBasesOfInterface(self: Checker, file: FileId, i: InterfaceId): void {
  const hir = checkerHir(self, file);
  const range = hir.interfaces[i].extends_.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i2 = from; i2 < to; i2++) {
    const node = typeNodeIdFrom(all[i2]);
    const kind = hir.types[node].kind;
    if (kind.kind === TypeNodeKindTag.Error || kind.kind === TypeNodeKindTag.Heritage) {
      const kind2 = hir.types[node].kind;
      const end = kind2.kind === TypeNodeKindTag.Heritage ? endOfExpr(self, file, kind2.expr) : hir.types[node].end;
      errorAt(self, [file, hir.types[node].pos, end], 2499, []);
    }
  }
}

/** `checkMembersForOverrideModifier` */
function checkMembersForOverrideModifier(checker: Checker, file: FileId, c: ClassId, sym: Sym, base: ClassBase): void {
  const hir = checkerHir(checker, file);
  const class_ = hir.classes[c];
  // Otherwise only members with `override` are visited.
  const visitsAll = moduleOptions(checker, file).noImplicitOverride;
  const from = class_.members.start;
  const end = (class_.members.start + class_.members.len) >>> 0;
  for (let i = from; i < end; i++) {
    const m = memberIdFrom(i);
    const member = hir.members[m];
    // `ModifierFlags()`: the modifiers written before `static { }` are only in its list.
    const flags =
      member.kind === MemberKind.StaticBlock ? (member.flags | fileInModifiersToFlags(hir, member.modifiers)) >>> 0 : member.flags;
    if (!visitsAll && (flags & FLAGS_OVERRIDE) === 0) {
      let holds = member.kind !== MemberKind.Constructor;
      if (!holds) {
        holds = fnIdIsSome(member.func);
        if (holds) {
          const self = hir.fns[member.func].params;
          const fromStart = self.start;
          const end = (self.start + self.len) >>> 0;
          holds = !anyFrom(fromStart, end, i2 => (hir.params[paramIdFrom(i2)].flags & FLAGS_OVERRIDE) !== 0);
        }
      }
      if (holds) continue;
    }
    // `HasAmbientModifier`: the member itself has `declare`. Every member of an ambient class has
    // `Flags.AMBIENT`.
    if (fileInFindModifier(hir, member.modifiers, FLAGS_AMBIENT) !== null) continue;
    if (member.kind !== MemberKind.Constructor) {
      const overrider: Overrider = new Overrider(member.key, flags, /* member */ m, PARAM_ID_NONE);
      checkMemberForOverrideModifier(checker, file, c, sym, base, overrider);
      continue;
    }
    const self = hir.fns[member.func].params;
    const fromStart = self.start;
    const end2 = (self.start + self.len) >>> 0;
    for (let i2 = fromStart; i2 < end2; i2++) {
      const p = paramIdFrom(i2);
      const param = hir.params[p];
      if ((param.flags & FLAGS_PARAMETER_PROPERTY) === 0) continue;
      const kind = hir.pats[param.pat].kind;
      const key: PropKey = kind.kind === PatKindTag.Ident ? { kind: PropKeyKind.Name, value: kind.value } : { kind: PropKeyKind.None };
      const overrider: Overrider = new Overrider(key, param.flags, /* member */ m, /* param */ p);
      checkMemberForOverrideModifier(checker, file, c, sym, base, overrider);
    }
  }
}

/** `checkMemberForOverrideModifier` */
function checkMemberForOverrideModifier(self: Checker, file: FileId, c: ClassId, sym: Sym, base: ClassBase, member: Overrider): void {
  const isJs = checkerHir(self, file).isJs;
  const hasOverride = (member.flags & FLAGS_OVERRIDE) !== 0;
  const noImplicitOverride = moduleOptions(self, file).noImplicitOverride;
  let constructor_: u32;
  let base2: u32;
  switch (base.kind) {
    case ClassBaseKind.Unknown:
      return;
    case ClassBaseKind.Nothing:
      if (hasOverride) {
        const classType = declaredType(self, sym);
        const at = spanOfOverrider(self, file, member);
        const code = 0x1010 as u32;
        errorAt(self, at, isJs ? jsOverrideCode(code) : code, [{ kind: ArgKind.Type, value: classType }]);
      }
      return;
    case ClassBaseKind.Is: {
      const { constructor_: constructor, base: base3 } = base;
      constructor_ = constructor;
      base2 = base3;
      break;
    }
  }
  if (hasOverride) {
    const key = member.key;
    if (key.kind === PropKeyKind.Computed) {
      const name = key.value;
      if (isNonBindableDynamicName(self, file, name)) {
        const at = spanOfOverrider(self, file, member);
        const code = 4127 as u32;
        errorAt(self, at, isJs ? jsOverrideCode(code) : code, []);
        return;
      }
    }
  }
  if (!hasOverride && !noImplicitOverride) return;
  const name = declaredMemberName(self, file, member.key);
  if (name === null) return;
  const isStatic = paramIdIsNone(member.param) && (member.flags & FLAGS_STATIC) !== 0;
  const thisType = isStatic ? typeOfSymbol(self, sym) : declaredType(self, sym);
  if (getPropertyOfType(self, thisType, name) === null) return;
  const baseType = isStatic ? constructor_ : base2;
  // A class's `#x` isn't its base class's `#x`.
  const key = member.key;
  let baseProp: Pinned<Prop> | null;
  if (key.kind === PropKeyKind.Private) {
    baseProp = null;
  } else {
    const propertyOfType = getPropertyOfType(self, baseType, name);
    baseProp = propertyOfType !== null ? propertyOfType[0] : null;
  }
  if (baseProp === null) {
    if (hasOverride && !standsBelowUndeclaredClass(self, sym)) {
      const at = spanOfOverrider(self, file, member);
      const suggestion = suggestedMember(self, baseType, name);
      if (suggestion !== null) {
        const suggestion2 = pinned(propToString(self, suggestion));
        const args: Arg = { kind: ArgKind.Type, value: base2 };
        const args2: Arg = { kind: ArgKind.Bytes, value: suggestion2.bytes() };
        const code = 4117 as u32;
        errorAt(self, at, isJs ? jsOverrideCode(code) : code, [args, args2]);
      } else {
        const code = 4113 as u32;
        errorAt(self, at, isJs ? jsOverrideCode(code) : code, [{ kind: ArgKind.Type, value: base2 }]);
      }
    }
    return;
  }
  if (hasOverride || (checkerHir(self, file).classes[c].flags & FLAGS_AMBIENT) !== 0) return;
  const declarations = declarationsOfBaseProperty(self, baseProp);
  if (!(declarations !== null && declarations[0])) return;
  const isAbstract = declarations[1];
  const at = spanOfOverrider(self, file, member);
  if (!isAbstract) {
    const must = paramIdIsSome(member.param) ? 4115 : 4114;
    errorAt(self, at, isJs ? jsOverrideCode(must) : must, [{ kind: ArgKind.Type, value: base2 }]);
    return;
  }
  if ((member.flags & FLAGS_ABSTRACT) !== 0) errorAt(self, at, 4116, [{ kind: ArgKind.Type, value: base2 }]);
}

/** `GetErrorRangeForNode` for the argument of `checkMemberForOverrideModifier`. */
function spanOfOverrider(self: Checker, file: FileId, member: Overrider): [FileId, u32, u32] {
  if (paramIdIsSome(member.param)) {
    const start = checkerHir(self, file).params[member.param].pos;
    return [file, start, endOfParam(self, file, member.param)];
  }
  const [start, end]: [u32, u32] = errorRangeOfMember(self, file, member.member);
  return [file, start, end];
}

/** `isNonBindableDynamicName` for the computed name `[e]`. */
function isNonBindableDynamicName(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  if (!isDynamicName(hir, e)) return false;
  // `isLateBindableAST`
  if (!isEntityNameExpression(hir, e)) return true;
  const ty = typeOfExpr(self, file, e);
  // `isTypeUsableAsPropertyName`
  return propertyNameOfType(self, ty) === null;
}

/** `getSuggestedSymbolForNonexistentClassMember` */
function suggestedMember(self: Checker, ty: TypeId, name: SemaAtom): Pinned<Prop> | null {
  // `ast.SymbolName`: a private name is compared by its source text.
  const sourceName = writtenName(self, name);
  // A symbol-keyed member's name is compared like any other. In tsgo it's `\xFE@description@<symbol id>`
  // (`getESSymbolLikeTypeForNode`). Here the id is assumed to have two digits, the fewest it has in a program
  // with a default library.
  const described = stripPrefixBytes(sourceName, SYMBOL_NAME_PREFIX);
  let lateBound: Pinned<Buf> | null;
  if (described !== null) {
    const description = cut(described, 0, immutableLastIndexOfChar(described, ch("@")) ?? described.length);
    lateBound = concat(SYMBOL_NAME_PREFIX, description, letters("@00"));
  } else {
    lateBound = null;
  }
  const text = lateBound !== null ? lateBound.bytes() : sourceName;
  const ty2 = reduced(self, ty);
  const apparent = apparentType(self, ty2);
  const apparentMembers = checkerMembers(self, apparent);
  if (apparentMembers === null) return null;
  const candidates = pinned(new Vec<[[u8, [boolean, u32, u32]], Bytes, Pinned<Prop>]>());
  for (const prop of apparentMembers.resolved.shape.props) {
    // `getCandidateName`: an internal name is never suggested, and only `SymbolFlagsClassMember` counts, which
    // excludes the exports of a namespace merged with the class.
    const candidate = writtenName(self, prop.name);
    const holds =
      (candidate.length > 0 && (candidate[0] === 34 || candidate[0] === 254)) ||
      (prop.source.kind === PropSourceKind.Symbol && !isMemberSymbol(self, prop.source.value));
    if (holds) continue;
    candidates.push([orderOfProperty(self, prop), candidate, prop]);
  }
  // `compareSymbols` breaks ties between equally close candidates.
  const bytess = candidates.all();
  const nameRunes = pinned(runesOf(text));
  let bestDistance: number = Math.floor(+(nameRunes.length * 0.4)) + 0.9;
  let best: [[u8, [boolean, u32, u32]], Bytes, Pinned<Prop>] | null = null;
  for (const candidate of bytess) {
    const distance = distanceOfCandidate([text, nameRunes.all()], candidate[1], bestDistance);
    if (distance === null) continue;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    } else {
      let holds: boolean;
      if (best !== null) {
        const pair = candidate[0];
        const bytesPair = best[0];
        const x = pair[0];
        const bytesPairX = bytesPair[0];
        const pair2 = pair[1];
        const bytesPairPair = bytesPair[1];
        const x2 = pair2[0];
        const bytesPairPairX = bytesPairPair[0];
        const x3 = pair2[1];
        const x4 = bytesPairPair[1];
        const x5 = pair2[2];
        const x6 = bytesPairPair[2];
        holds = (orderOf(x, bytesPairX) || bitOf(x2) - bitOf(bytesPairPairX) || orderOf(x3, x4) || orderOf(x5, x6)) < 0;
      } else {
        holds = true;
      }
      if (holds) best = candidate;
    }
  }
  return best !== null ? best[2] : null;
}

/**
 * Returns whether `prop` has any declarations, and whether one of them is `abstract`. `null` if its origin isn't
 * recorded.
 */
function declarationsOfBaseProperty(self: Checker, prop: Pinned<Prop>): [boolean, boolean] | null {
  const source = prop.source;
  switch (source.kind) {
    case PropSourceKind.Symbol: {
      const sym = source.value;
      const found = listDeref<[FileId, Decl]>(self.files.declsOf(sym)).some(([f, d]) => {
        const decl = d;
        const holds =
          decl.kind === DeclKind.Member
            ? (checkerHir(self, f).members[decl.value].flags & FLAGS_ABSTRACT) !== 0
            : decl.kind === DeclKind.ParameterProperty
              ? (checkerHir(self, f).params[decl.value].flags & FLAGS_ABSTRACT) !== 0
              : false;
        return holds;
      });
      return [true, found];
    }
    case PropSourceKind.Literal:
      return [true, false];
    case PropSourceKind.Intersected:
    case PropSourceKind.Copy:
    case PropSourceKind.ReverseMapped:
    case PropSourceKind.Mapped: {
      // `addMemberForKeyTypeWorker`: `prop.Declarations = modifiersProp.Declarations`
      const source = prop.source;
      const parts =
        source.kind === PropSourceKind.Intersected || source.kind === PropSourceKind.Copy || source.kind === PropSourceKind.ReverseMapped
          ? source.second
          : prop.declaredByModifiersProperty();
      let isDeclared: boolean = false;
      let isAbstract: boolean = false;
      for (const part of parts) {
        const declarations = declarationsOfBaseProperty(self, part);
        if (declarations === null) return null;
        const [declared, abstract_] = declarations;
        isDeclared ||= declared;
        isAbstract ||= abstract_;
      }
      // A class's `prototype` is synthesized.
      return [isDeclared, isAbstract];
    }
    case PropSourceKind.Type:
      if (prop.name === prototype) return [false, false];
      break;
  }
  return null;
}

/**
 * The end of `checkConstructorDeclaration`: 2377 17005 2401 2376. When fields are initialized by assignments
 * emitted into the constructor, the assignments go directly after the `super` call. So that call must be a
 * top-level statement of the constructor, and the first that refers to `this`.
 */
export function checkSuperCallInConstructor(checker: Checker, file: FileId, m: MemberId): void {
  const hir = checkerHir(checker, file);
  const bound = checkerBound(checker, file);
  const func = hir.fns[hir.members[m].func];
  const funcBody = func.body;
  const item = bound.memberOwner[m];
  if (!(funcBody.kind === FnBodyKind.Block && item.kind === MemberOwnerKind.Class)) return;
  const body = funcBody.value;
  const c = item.value;
  if (exprIdIsNone(hir.classes[c].extends_)) return;
  const classExtendsNull = classDeclarationExtendsNull(checker, classSym(checker, file, c));
  const block = nodeWith(hir.node<FnId>(hir.members[m].func, fnIdToNode), Part.Body);
  const data = hir.data(findFirstSuperCall(checker, hir, block));
  if (data.kind !== NodeDataKind.Expr) {
    if (!classExtendsNull) error<MemberId>(checker, file, m, 2377, [], memberIdToNode);
    return;
  }
  const first = data.value;
  if (classExtendsNull) error<ExprId>(checker, file, first, 17005, [], exprIdToNode);
  if (moduleOptions(checker, file).emitStandardClassFields) return;
  // `isInstancePropertyWithInitializerOrPrivateIdentifierProperty`, or a parameter property.
  const self = hir.classes[c].members;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  let found: boolean = false;
  for (let i = from; i < end; i++) {
    const x = memberIdFrom(i);
    const member = hir.members[x];
    const kind = member.kind;
    let holds: boolean;
    if (kind === MemberKind.Property) {
      holds = member.key.kind === PropKeyKind.Private || ((member.flags & FLAGS_STATIC) === 0 && exprIdIsSome(member.init));
    } else if (kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter) {
      if (member.key.kind === PropKeyKind.Private) holds = true;
      else holds = false;
    } else {
      holds = false;
    }
    if (holds) {
      found = true;
      break;
    }
  }
  let hasToBeAtRootLevel = found;
  if (!hasToBeAtRootLevel) {
    const fromStart = func.params.start;
    const end = (func.params.start + func.params.len) >>> 0;
    hasToBeAtRootLevel = anyFrom(fromStart, end, i => (hir.params[paramIdFrom(i)].flags & FLAGS_PARAMETER_PROPERTY) !== 0);
  }
  if (!hasToBeAtRootLevel) return;
  // `superCallIsRootLevelInConstructor`
  const range = body.range();
  const all = hir.ids;
  const [rangeFrom, to] = range;
  let holds: boolean = false;
  for (let i = rangeFrom; i < to; i++) {
    const s = stmtIdFrom(all[i]);
    const kind = hir.stmts[s].kind;
    if (kind.kind === StmtKindTag.Expr && kind.value === first) {
      holds = true;
      break;
    }
  }
  if (!holds) {
    error<ExprId>(checker, file, first, 2401, [], exprIdToNode);
    return;
  }
  const bodyRange = body.range();
  const ids = hir.ids;
  const [bodyRangeFrom, bodyRangeTo] = bodyRange;
  for (let i = bodyRangeFrom; i < bodyRangeTo; i++) {
    const s = stmtIdFrom(ids[i]);
    const kind = hir.stmts[s].kind;
    if (kind.kind === StmtKindTag.Expr) {
      const e = skipOuterExpressions(checker, file, kind.value);
      const kind2 = hir.exprs[e].kind;
      if (kind2.kind === ExprKindTag.Call && hir.exprs[hir.calls[kind2.value].callee].kind.kind === ExprKindTag.Super) return;
    }
    if (nodeImmediatelyReferencesSuperOrThis(checker, hir, hir.node<StmtId>(s, stmtIdToNode))) break;
  }
  error<MemberId>(checker, file, m, 2376, [], memberIdToNode);
}

/** `findFirstSuperCall` */
function findFirstSuperCall(self: Checker, hir: Pinned<FileInInArena>, node: Node): Node {
  if (hir.withKind(node) === Kind.CallExpression && hir.withKind(hir.expression(node)) === Kind.SuperKeyword) return node;
  let semaNodeNode: Node = NODE_NONE;
  if (!kindIsFunctionLike(hir.withKind(node)) && !isStackLow(self)) {
    hir.forEachChild(node, child => {
      semaNodeNode = findFirstSuperCall(self, hir, child);
      return nodeIsSome(semaNodeNode);
    });
  }
  return semaNodeNode;
}

/** `nodeImmediatelyReferencesSuperOrThis` */
function nodeImmediatelyReferencesSuperOrThis(self: Checker, hir: Pinned<FileInInArena>, node: Node): boolean {
  switch (hir.withKind(node)) {
    case Kind.SuperKeyword:
    case Kind.ThisKeyword:
      return true;
    case Kind.ArrowFunction:
    case Kind.FunctionDeclaration:
    case Kind.FunctionExpression:
    case Kind.PropertyDeclaration:
      return false;
    case Kind.Block: {
      const withKind = hir.withKind(hir.parent(node));
      if (
        withKind === Kind.Constructor ||
        withKind === Kind.MethodDeclaration ||
        withKind === Kind.GetAccessor ||
        withKind === Kind.SetAccessor
      )
        return false;
      break;
    }
  }
  return !isStackLow(self) && hir.forEachChild(node, child => nodeImmediatelyReferencesSuperOrThis(self, hir, child));
}
