"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { isSame, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { type Aim, aim, aimed, boxed, oneOf } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, mappedList, partitionPoint, pinned, roomy, sortPart, vecCopied, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters, subarray, swap } from "dough";
import {
  AccessKeyKind,
  SymbolAtLocationKind,
  classSym,
  exprIdToNode,
  getPropertyOfType,
  instantiationOfMember,
  intersection,
  positionInProgramOrder,
  symbolOfType,
  typeOfSymbol,
} from "../../ahead.ts";
import { ThrownU32 } from "../../common/records.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Rc } from "../../model/alloc/rcs/rc.ts";
import { Held } from "../../model/held.ts";
import "../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { ATOM_NONE, OfU32, type SemaAtom, prototype } from "../atom.ts";
import {
  ClassOwnerKind,
  type Decl,
  DeclKind,
  FnOwnerKind,
  MemberOwnerKind,
  SYM_FLAGS_ACCESSOR,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_CLASS_MEMBER,
  SYM_FLAGS_METHOD,
  SYM_FLAGS_PROPERTY,
  SYM_FLAGS_TRANSIENT,
  type SymFlags,
  getValueOfDecl,
  symbolIdIsSome,
} from "../bind/index.ts";
import { moduleOptions } from "./aot/compiled-file.ts";
import { declaredType, localTypeParamsOfSymbol, typeFromNode } from "./decl.ts";
import { getDeclarationModifierFlagsFromSymbolEx, getPropertyOfObjectType } from "./errors-access.ts";
import { takesThisArgument } from "./errors-assign.ts";
import { isValidBaseType } from "./errors-classes.ts";
import { declarationNameStart, isCheckedNoLaterThan } from "./errors-duplicates.ts";
import { reportsSemanticErrors } from "./errors-js.ts";
import { type Line, addLines, sourceText } from "./explain.ts";
import { checkTypeAssignableTo, checkTypeAssignableToEx, relationLinesWithRelated, tryIsTypeRelatedTo } from "./explain-relation.ts";
import type { Checker } from "./flow.ts";
import { atoms, checkerBound, checkerFlags, checkerHir, data, intern, isAny, isObjectType, regular, synth } from "./index.ts";
import { instantiate, instantiateProp } from "./instantiate.ts";
import { propToString, typeNamesForErrorDisplay, typeToString } from "./print.ts";
import {
  Relation,
  constituents,
  isAssignable,
  isEmptyAnonymousObjectType,
  isIdentical,
  isIntersection,
  isPropertyApplicableToIndex,
  typeOfPropAsRead,
} from "./relate.ts";
import { declaredHere, spanOfToken } from "./related.ts";
import {
  apparentType,
  baseConstructorTypeOfClass,
  baseTypes,
  checkerMembers,
  classOfThisProperty,
  declarationsOfProperty,
  declaredMemberName,
  declaredProperties,
  flagsOfProperty,
  isApplicableIndexType,
  isPrototypeOfClass,
  isStaticPrivateName,
  membersAmong,
  propRef,
  reduced,
  resolveDeclaredMembers,
  structured,
  structuredMembers,
  symbolOfMember,
  thisArgumentForBaseType,
  typeOfProp,
  typeWithThisArgument,
  valueDeclarationOfProp,
} from "./shape.ts";
import {
  type Arg,
  ArgKind,
  Reported,
  addDiagnostic,
  error,
  errorAt,
  newDiagnostic,
  newDiagnosticChain,
  numberText,
  sinkHeld,
} from "./sink.ts";
import { endOfMemberName, endOfNameAt, errorRangeOfClass, errorRangeOfMember, getErrorRangeForNode } from "./spans.ts";
import {
  type ClassId,
  type ExprId,
  ExprKindTag,
  FLAGS_ABSTRACT,
  FLAGS_DEFINITE,
  FLAGS_LITERAL_NAME,
  FLAGS_OPTIONAL,
  FLAGS_PRIVATE,
  FLAGS_STATIC,
  type Flags,
  FnBodyKind,
  type InterfaceId,
  type MemberId,
  MemberKind,
  type ParamId,
  PropKeyKind,
  type Span,
  exprIdIsNone,
  exprIdIsSome,
  isDynamicName,
  memberIdFrom,
  typeNodeIdFrom,
} from "../hir.ts";
import { type Node, declToNode, interfaceIdToNode, memberIdToNode, nodeToNode, paramIdToNode } from "../node.ts";
import { type FileId, OfFileId, type Sym, ThrownSym, fileIdCmp } from "../program.ts";
import {
  IndexInfo,
  MAPPER_ID_IDENTITY,
  type MapperId,
  OBJECT,
  OfTypesTypeId,
  OriginKind,
  PROP_FLAGS_OPTIONAL,
  PROP_FLAGS_PRIVATE,
  PROP_FLAGS_PROTECTED,
  PROP_FLAGS_READONLY,
  Prop,
  type PropFlags,
  PropSourceKind,
  Shape,
  TYPE_ID_BLANK,
  ThrownPropSource,
  TypeDataKind,
  type TypeId,
  equalsPropSource,
} from "../types.ts";
import { listDefault, listDeref } from "../util.ts";

/** The arguments `checkIndexConstraints` passes on. */
class IndexConstraints implements Value {
  constructor(
    public file: FileId,
    /** `t` */
    readonly ty: TypeId,
    /** `getIndexInfosOfType(t)` */
    readonly infos: Lasting<IndexInfo[]>,
    /** The members declared directly in the declarations of `t.symbol`, in ascending order. */
    readonly locals: Lasting<[FileId, Span<MemberId>][]>,
    /** `interfaceDeclaration`, for a property and an index signature that come from different base interfaces. */
    readonly interface_: [Node, Sym] | null,
  ) {}

  /** `localIndexDeclaration` */
  localIndex(this: Pinned<IndexConstraints>, c: Checker, info: IndexInfo): [FileId, Node] | null {
    const declaration = info.declaration;
    if (declaration === null) return null;
    const [f, m] = declaration;
    return isLocal(this.locals, f, m) ? [f, checkerHir(c, f).node<MemberId>(m, memberIdToNode)] : null;
  }
}

/** What `Checker.singleProp` finds. */
class SingleProp implements Value {
  constructor(
    /** `singleProp` */
    readonly prop: Pinned<Prop>,
    /** The intersection's property is a clone of `singleProp`, one per intersection. */
    readonly mergedInstantiations: boolean,
    /** `getTargetSymbol(singleProp)` */
    readonly target: Pinned<Prop>,
    /** For a member of a generic class or interface, `instantiationOfMember`. */
    readonly instantiation: TypeId | null,
  ) {}
}

/** `getParentOfSymbol(getSymbolOfDeclaration(m)) == t.symbol`. `locals` is `IndexConstraints.locals`. */
function isLocal(locals: Lasting<[FileId, Span<MemberId>][]>, f: FileId, m: MemberId): boolean {
  const next = partitionPoint(locals, 0, locals.length, ([local, span]) => {
    return (orderOf(local, f) || orderOf(span.start, m)) <= 0;
  });
  if (!(next !== 0 && locals[next - 1][0] === f)) return false;
  const pair = locals[next - 1][1].range();
  return m >= pair[0] && m < pair[1];
}

/**
 * Where the properties of a type are declared. Each file reports what stands in it, so the check in one file must not
 * look at all the properties.
 */
export class LocalProperties implements Value {
  constructor(
    /** `IndexConstraints.locals` */
    readonly locals: Inline<Pinned<Vec<[FileId, Span<MemberId>]>>>,
    /** `localPropDeclaration` of each property of the shape. */
    readonly declarations: Inline<Pinned<Vec<[FileId, Node] | null>>>,
    /** The properties that have one in a file, and those that have none, as indices. */
    readonly inFile: Inline<Pinned<HashMap<FileId, Pinned<Vec<u32>>, typeof OfFileId>>>,
    readonly nowhere: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): LocalProperties {
    return new LocalProperties(this.locals.moved(), this.declarations.moved(), this.inFile.moved(), this.nowhere.moved());
  }
}

/**
 * The facts about all the declarations of an interface that the check of one of them needs. An interface can have a
 * declaration in every file, so the check of one declaration must not look at all the others.
 */
export class InterfaceDeclarations implements Value {
  constructor(
    /** `ast.GetDeclarationOfKind(t.symbol, ast.KindInterfaceDeclaration)` */
    readonly first: [FileId, InterfaceId] | null,
    /** The first in program order among the files whose semantic errors are reported. */
    readonly firstChecked: [FileId, InterfaceId] | null,
    /** The first in program order in each file. */
    readonly firstInFile: Pinned<HashMap<FileId, InterfaceId, typeof OfFileId>>,
  ) {}
}

export function checkClassHeritage(self: Checker, file: FileId, c: ClassId): void {
  const hir = checkerHir(self, file);
  const class_ = hir.classes[c];
  const sym = classSym(self, file, c);
  const classType = declaredType(self, sym);
  const nameOrNode = errorRangeOfClass(self, file, c)[0];
  const this_ = intern(self, new Held({ kind: TypeDataKind.ThisParam, value: sym }));
  if (exprIdIsSome(class_.extends_)) {
    const all = listDeref<TypeId>(baseTypes(self, sym));
    if (all.length > 0) {
      const base = all[0];
      const withThis = unrelatedWithThisArgument(self, classType, base, this_, false);
      if (withThis !== null) {
        checkerMembers(self, classType);
        issueMemberSpecificError(self, file, c, withThis, 2415);
      } else {
        // The static side is checked only if the instance side has no error.
        const staticType = typeOfSymbol(self, sym);
        const baseConstructor = baseConstructorTypeOfClass(self, sym);
        const staticBase = apparentType(self, baseConstructor);
        if (!isAssignableToTypeWithoutSignatures(self, staticType, staticBase))
          reportStaticSide(self, [file, nameOrNode, 0], staticType, staticBase);
      }
      checkKindsOfPropertyMemberOverrides(self, file, c, sym, classType, base);
    }
  }
  const range = class_.implements_.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const node = typeNodeIdFrom(all[i]);
    const implemented = typeFromNode(self, file, node);
    const implemented2 = reduced(self, implemented);
    if (isAny(self, implemented2)) continue;
    // `isValidBaseType`: a type that can't be implemented isn't compared. That error is reported with the other
    // class checks.
    if (!isValidBaseType(self, implemented2)) continue;
    const symbolAtLocation = symbolOfType(self, implemented2);
    const isClass =
      symbolAtLocation !== null &&
      symbolAtLocation.kind === SymbolAtLocationKind.Symbol &&
      (self.files.flags(symbolAtLocation.value) & SYM_FLAGS_CLASS) !== 0;
    const withThis = unrelatedWithThisArgument(self, classType, implemented2, this_, false);
    if (withThis !== null) {
      const genericDiag = isClass ? 2720 : 2420;
      // A limit that they reach is reported at the class, not at the member that needs them.
      checkerMembers(self, classType);
      issueMemberSpecificError(self, file, c, withThis, genericDiag);
    }
  }
  const locals = pinned(membersOfDeclarations(self, sym));
  checkIndexConstraints(self, file, classType, locals.all(), false, null);
  const staticType = typeOfSymbol(self, sym);
  checkIndexConstraints(self, file, staticType, locals.all(), true, null);
}

/** The members whose `getParentOfSymbol` is `sym`: those of the class and of every interface merged with it. */
function membersOfDeclarations(self: Checker, sym: Sym): Vec<[FileId, Span<MemberId>]> {
  const members = pinned(new Vec<[u32, Span<MemberId>]>(64));
  const all = listDeref<[FileId, Decl]>(self.files.declsOf(sym));
  for (const [f, d] of all) {
    if (d.kind === DeclKind.Interface) {
      const id = d.value;
      members.push([f, checkerHir(self, f).interfaces[id].members]);
    } else if (d.kind === DeclKind.Class) {
      const c = d.value;
      members.push([f, checkerHir(self, f).classes[c].members]);
    }
  }
  return members.moved();
}

/**
 * True if `source` is assignable to `getTypeWithoutSignatures(ty)`. A source is related to an intersection if it's
 * related to each member (`typeRelatedToEachType`) and has the properties of the whole (`propertiesRelatedTo`).
 * tsgo runs the comparison once, with an `errorNode`. That run is `reportStaticSide`.
 */
function isAssignableToTypeWithoutSignatures(self: Checker, source: TypeId, ty: TypeId): boolean {
  if (!isIntersection(self, ty)) {
    const target = typeWithoutSignatures(self, ty);
    return isAssignableOnTrial(self, source, target);
  }
  for (const member of constituents(self, ty)) {
    const target = typeWithoutSignatures(self, member);
    if (!isAssignableOnTrial(self, source, target)) return false;
  }
  const properties = typeOfProperties(self, ty);
  return isAssignableOnTrial(self, source, properties);
}

/** See `tryIsTypeRelatedTo`. Nothing is reported, and an overflow counts as unrelated. */
function isAssignableOnTrial(self: Checker, source: TypeId, target: TypeId): boolean {
  const isTypeRelatedTo = tryIsTypeRelatedTo(self, source, target, Relation.Assignable, true);
  const y = true as boolean | ThrownU32;
  return isTypeRelatedTo instanceof ThrownU32
    ? y instanceof ThrownU32 && isTypeRelatedTo.error === y.error
    : !(y instanceof ThrownU32) && isTypeRelatedTo === y;
}

/** 2417: `checkTypeAssignableTo(staticType, getTypeWithoutSignatures(staticBaseType), ..)` failed. */
function reportStaticSide(self: Checker, at: [FileId, u32, u32], staticType: TypeId, staticBase: TypeId): void {
  const members = pinned(membersOfTypeWithoutSignatures(self, staticBase));
  const all = members.all();
  const printed2 = pinned(new Vec<u32>(64));
  printed2.reserve(all.length);
  for (const item of all) printed2.push(item[1]);
  const printed = printed2.length === 1 ? printed2.room[0] : intersection(self, printed2.all());
  const [heir, base]: [Pinned<Buf>, Pinned<Buf>] = typeNamesForErrorDisplay(self, staticType, printed);
  // `typeRelatedToEachType` reports the first member that the source isn't related to. If it's related to each,
  // `propertiesRelatedTo` compares with the intersection's properties.
  let unrelated: [TypeId, TypeId] | null = null;
  if (members.length > 1) {
    for (const member of members.all()) {
      if (!isAssignableOnTrial(self, staticType, member[0])) {
        unrelated = member;
        break;
      }
    }
  }
  const x = unrelated;
  let target: u32;
  let displayType: u32;
  let head: u32 | null;
  let level: u32;
  if (x !== null) {
    const [bare, displayType2] = x;
    target = bare;
    displayType = displayType2;
    head = null;
    level = 1;
  } else if (x === null && members.length === 1) {
    const bare = members.room[0][0];
    const membersDisplayType = members.room[0][1];
    target = bare;
    displayType = membersDisplayType;
    head = 2417;
    level = 0;
  } else {
    target = typeOfProperties(self, staticBase);
    displayType = printed;
    head = 2417;
    level = 0;
  }
  const [lines, related]: [Pinned<Vec<Line>>, Pinned<Records<Reported>>] = relationLinesWithRelated(self, staticType, target, head, level);
  // `r.overflow`: that's the whole diagnostic, and it's about the two types passed in.
  if (lines.length > 0 && lines.room[0].code === 2859) {
    const types: Arg = { kind: ArgKind.Type, value: staticType };
    const types2: Arg = { kind: ArgKind.Type, value: printed };
    const diagnostic = pinned(newDiagnostic(self, at, 2859, [types, types2]));
    addDiagnostic(self, diagnostic);
    return;
  }
  // tsgo's type has the symbol of `displayType` and is printed like it. `target` has no symbol.
  const from = pinned(typeToString(self, target));
  const to = typeNamesForErrorDisplay(self, staticType, displayType)[1];
  // `reportRelationError` and `reportUnmatchedProperty` print with `getTypeNamesForErrorDisplay`, whose enclosing
  // declaration is a class expression. The other lines print with `TypeToString`.
  const plain = pinned(typeToString(self, displayType));
  const lines2 = lines.all();
  const from2 = bitOf(head !== null);
  const reasons = pinned(new Vec<Line>());
  reasons.reserve(Math.max(lines2.length - from2, 0));
  for (let i = from2; i < lines2.length; i++) reasons.push(lines2[i]);
  const reasonsLines = reasons.all();
  for (let i = 0; i < reasonsLines.length; i++) {
    if (reasonsLines[i].args.some(x => isSame(x, from.bytes()))) {
      const code = reasonsLines[i].code;
      let to2: Pinned<Buf>;
      switch (code) {
        case 2322:
        case 2375:
        case 2719:
        case 2739:
        case 2740:
        case 2741:
          to2 = to;
          break;
        default:
          to2 = plain;
      }
      const args = reasonsLines[i].args;
      const vec = pinned(new Vec<Pinned<Buf>>());
      vec.reserve(args.length);
      for (const arg of args) vec.push(isSame(arg, from.bytes()) ? to2.clone() : Buf.of(arg));
      const next = sinkHeld(vec);
      reasonsLines[i] = reasonsLines[i].withArgs(next);
    }
  }
  const diagnostic = pinned(Reported.new(at, 2417, sinkHeld(vecOf<Pinned<Buf>>([heir, base]))));
  addLines(diagnostic.messageChain, reasons);
  diagnostic.relatedInformation.become(related);
  addDiagnostic(self, diagnostic);
}

/**
 * `getTypeWithoutSignatures(ty)`: the members of the intersection it returns, or just that type. Each is returned
 * both as the type to compare with (`typeWithoutSignatures`) and as a type that's printed like it.
 */
function membersOfTypeWithoutSignatures(self: Checker, ty: TypeId): Vec<[TypeId, TypeId]> {
  const types = isIntersection(self, ty) ? pinned(vecCopied(constituents(self, ty), 64)) : pinned(vecOf<u32>([ty]));
  const members = pinned(new Vec<[u32, u32]>(64));
  for (const t of types.all()) {
    const bare = typeWithoutSignatures(self, t);
    const resolved = checkerMembers(self, t);
    if (!(resolved !== null && bare !== t)) {
      members.push([t, t]);
      continue;
    }
    // The result has `t.symbol`, which the node builder uses to choose between `typeof C` and the members.
    const buffer = pinned(typeToString(self, t));
    let printed: TypeId;
    if (startsWithText(buffer.bytes(), "typeof ")) {
      printed = t;
    } else {
      const shape = pinned(Shape.newIn());
      // tsgo creates a new type on every call, so two with the same properties stay distinct.
      shape.spreadRank = members.length;
      const data2 = data(self, t);
      if (data2.it.kind === TypeDataKind.Anon && data2.it.origin.kind === OriginKind.ClassStatic) {
        const class_ = data2.it.origin.value;
        const decls = listDeref<[FileId, Decl]>(self.files.declsOf(class_));
        const fileId = decls.length > 0 ? decls[0] : null;
        if (fileId !== null && fileId[1].kind === DeclKind.Class) {
          const file = fileId[0];
          const c = getValueOfDecl(fileId[1]);
          const x = checkerBound(self, file).classOwner[c];
          if (x.kind === ClassOwnerKind.Expr) {
            const e = x.value;
            shape.symbolDeclaredAt = [file, checkerHir(self, file).exprs[e].pos, e];
          }
        }
      }
      for (const prop of resolved.resolved.shape.props) {
        const own = pinned(prop.cloneIn());
        instantiateProp(self, own, resolved.mapper);
        shape.props.push(own);
      }
      printed = synth(self, shape);
    }
    members.push([bare, printed]);
  }
  // `getIntersectionType` removes an empty object type that's next to another object type.
  if (members.length > 1) {
    const first = members.room[0];
    let kept = 0;
    for (let i = 0; i < members.length; i++) if (!isEmptyAnonymousObjectType(self, members.room[i][1])) swap(members.room, kept++, i);
    members.length = kept;
    if (members.length === 0) members.push(first);
  }
  return members.moved();
}

/** `getTypeWithoutSignatures` of a type that isn't an intersection. */
function typeWithoutSignatures(self: Checker, ty: TypeId): TypeId {
  const hasSignatures = (checkerFlags(self, ty) & OBJECT) !== 0 && checkerMembers(self, ty)?.hasSignatures() === true;
  if (hasSignatures) return typeOfProperties(self, ty);
  return ty;
}

/** An object type that has the properties of `ty` and nothing else. */
function typeOfProperties(self: Checker, ty: TypeId): TypeId {
  const members = checkerMembers(self, ty);
  if (members === null) return ty;
  const shape = pinned(Shape.newIn());
  for (const prop of members.resolved.shape.props) {
    // `propertiesRelatedTo` skips `prototype`. A static `#name` is neither inherited nor required
    // (`isStaticPrivateIdentifierProperty`). A property that `createUnionOrIntersectionProperty` synthesizes
    // from several isn't `SymbolFlagsPrototype`.
    if ((prop.name === prototype && prop.source.kind !== PropSourceKind.Intersected) || isStaticPrivateName(self, prop)) continue;
    // Kept as declared, because the origin of a private or protected property determines whether it's the same
    // property.
    const own = pinned(prop.cloneIn());
    instantiateProp(self, own, members.mapper);
    shape.props.push(own);
  }
  return synth(self, shape);
}

/**
 * `getTypeWithThisArgument` of `ty` and of `base`, with `this` for both. Returns `null` if the first is assignable
 * to the second. For `isTrial`, see `tryIsTypeRelatedTo`. If it's false, this is
 * `checkTypeAssignableTo(typeWithThis, baseWithThis, nil, nil)`.
 */
function unrelatedWithThisArgument(self: Checker, ty: TypeId, base: TypeId, this_: TypeId, isTrial: boolean): [TypeId, TypeId] | null {
  // `getTypeWithThisArgument` returns a type that isn't a reference unchanged. Deciding that is expensive
  // (`isThislessInterface`), and whether the two are related doesn't depend on it, so it's only evaluated once
  // they're found to be unrelated.
  const withThis: Lasting<u32[]> = [typeWithThisArgument(self, ty, this_), typeWithThisArgument(self, base, this_)];
  const source = withThis[0];
  const target = withThis[1];
  const isTypeRelatedTo = tryIsTypeRelatedTo(self, source, target, Relation.Assignable, isTrial);
  const y = true as boolean | ThrownU32;
  if (
    isTypeRelatedTo instanceof ThrownU32
      ? y instanceof ThrownU32 && isTypeRelatedTo.error === y.error
      : !(y instanceof ThrownU32) && isTypeRelatedTo === y
  )
    return null;
  const all: Lasting<u32[]> = [ty, base];
  for (let i = 0; i < 2; i++) {
    const plain = all[i];
    if (!takesThisArgument(self, plain)) withThis[i] = plain;
  }
  return [withThis[0], withThis[1]];
}

/** `issueMemberSpecificError` */
function issueMemberSpecificError(checker: Checker, file: FileId, c: ClassId, given: [TypeId, TypeId], broadDiag: u32): void {
  const [typeWithThis, baseWithThis] = given;
  const hir = checkerHir(checker, file);
  let issuedMemberError: boolean = false;
  const self = hir.classes[c].members;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  for (let i = from; i < end; i++) {
    const m = memberIdFrom(i);
    const member = hir.members[m];
    // The symbol of a constructor is `__constructor`, which is the name of no property.
    if ((member.flags & FLAGS_STATIC) !== 0 || member.kind === MemberKind.Constructor) continue;
    // `declaredProp.Name != ast.InternalSymbolNameComputed`
    const name = declaredMemberName(checker, file, member.key);
    if (name === null) continue;
    const propertyOfType = getPropertyOfType(checker, typeWithThis, name);
    const property = getPropertyOfType(checker, baseWithThis, name);
    if (!(propertyOfType !== null && property !== null)) continue;
    const prop = propertyOfType[0];
    const mapper = propertyOfType[1];
    const baseProp = property[0];
    const baseMapper = property[1];
    const actual = typeOfProp(checker, prop, mapper);
    const expected = typeOfProp(checker, baseProp, baseMapper);
    const at = member.namePos;
    const at2 = endOfMemberName(checker, file, m);
    const diags = pinned(new Records<Reported>());
    if (!checkTypeAssignableToEx(checker, actual, expected, [file, at, at2], null, diags)) {
      const declared = pinned(propToString(checker, prop));
      const args: Arg = { kind: ArgKind.Bytes, value: declared.bytes() };
      const args2: Arg = { kind: ArgKind.Type, value: typeWithThis };
      const args3: Arg = { kind: ArgKind.Type, value: baseWithThis };
      const all = diags.all();
      const reporteds = diags.all();
      const diagnostic = pinned(
        newDiagnosticChain(checker, 0 < reporteds.length ? reporteds[0].moved() : null, [file, at, at2], 2416, [args, args2, args3]),
      );
      addDiagnostic(checker, diagnostic);
      issuedMemberError = true;
    }
  }
  if (!issuedMemberError) {
    const [start, end]: [u32, u32] = errorRangeOfClass(checker, file, c);
    checkTypeAssignableTo(checker, typeWithThis, baseWithThis, [file, start, end], broadDiag);
  }
}

/** `prop.Declarations` */
function declarationsOfProp(self: Checker, prop: Pinned<Prop>): Vec<[FileId, Decl]> {
  const declarations = pinned(new Vec<[u32, Decl]>(64));
  for (const declared of declaredProperties([prop]).all()) {
    const source = declared.source;
    if (source.kind === PropSourceKind.Symbol) {
      const sym = source.value;
      declarations.add(listDeref(declarationsOfProperty(self, sym)));
    } else if (source.kind === PropSourceKind.Literal) {
      const { first: file, second: literalProp } = source;
      declarations.push([file, { kind: DeclKind.Property, value: literalProp }]);
    }
  }
  return declarations.moved();
}

/**
 * `singleProp` of `createUnionOrIntersectionProperty`, where an intersection's members all have that symbol, or
 * instantiations of it that `compareProperties` finds equal.
 */
function checkerSingleProp(self: Checker, prop: Pinned<Prop>): SingleProp | null {
  const source = prop.source;
  if (source.kind !== PropSourceKind.Intersected) return null;
  const parts = source.second;
  if (parts.length === 0) return null;
  const singleProp = parts[0];
  const others = subarray(parts, 1);
  const symbolAndInstantiation: [Pinned<Prop>, TypeId | null] = targetSymbolAndInstantiation(self, singleProp);
  const target = symbolAndInstantiation[0];
  const instantiation: TypeId | null = symbolAndInstantiation[1];
  let mergedInstantiations: boolean = false;
  for (const other of others) {
    const symbolAndInstantiation: [Pinned<Prop>, TypeId | null] = targetSymbolAndInstantiation(self, other);
    const otherTarget = symbolAndInstantiation[0];
    const otherInstantiation: TypeId | null = symbolAndInstantiation[1];
    if (!equalsPropSource(otherTarget.source, target.source)) {
      const source = target.source;
      const otherTargetSource = otherTarget.source;
      if (!(source.kind === PropSourceKind.Intersected && otherTargetSource.kind === PropSourceKind.Intersected)) return null;
      const result = caught((): TypeId => identityOfTargetSymbol(self, otherTarget, other), ThrownPropSource);
      const result2 = caught((): TypeId => identityOfTargetSymbol(self, target, singleProp), ThrownPropSource);
      if (
        !(result instanceof ThrownPropSource
          ? result2 instanceof ThrownPropSource && equalsPropSource(result.error, result2.error)
          : !(result2 instanceof ThrownPropSource) && result === result2)
      )
        return null;
    }
    // `prop != singleProp`
    mergedInstantiations ||= otherInstantiation !== instantiation;
  }
  const ty = typeOfProp(self, singleProp, MAPPER_ID_IDENTITY);
  for (const other of others) {
    const other2 = typeOfProp(self, other, MAPPER_ID_IDENTITY);
    if (other2 !== ty && regular(self, other2) !== regular(self, ty)) return null;
  }
  return new SingleProp(singleProp, mergedInstantiations, target, instantiation);
}

/** `getTargetSymbol` */
function targetSymbol(self: Checker, prop: Pinned<Prop>): Pinned<Prop> {
  "use inline";
  const single: SingleProp | null = checkerSingleProp(self, prop);
  if (single !== null && !single.mergedInstantiations) return single.target;
  return prop;
}

/**
 * What identifies `target`, the target symbol of `prop`. An intersection's property is one symbol per instantiation
 * of the intersection.
 */
function identityOfTargetSymbol(self: Checker, target: Pinned<Prop>, prop: Pinned<Prop>): TypeId {
  const source = target.source;
  if (source.kind !== PropSourceKind.Intersected) throw new ThrownPropSource(target.source);
  const whole = source.first;
  const containingType = instantiate(self, whole, target.mapper);
  return target === prop ? containingType : instantiate(self, containingType, prop.mapper);
}

/** What identifies `getTargetSymbol(prop)`, where the type that has `prop` has `mapper`. */
function targetSymbolIdentity(self: Checker, prop: Pinned<Prop>, mapper: MapperId): TypeId {
  const target = targetSymbol(self, prop);
  const containingType = identityOfTargetSymbol(self, target, prop);
  return instantiate(self, containingType, mapper);
}

/**
 * `prop.Flags&SymbolFlagsClassMember`. It has `SymbolFlagsMethod` for `CheckFlagsSyntheticMethod` too
 * (`isPrototypeProperty`).
 */
function kindsOfProp(self: Checker, prop: Pinned<Prop>): SymFlags {
  const source = prop.source;
  switch (source.kind) {
    case PropSourceKind.Symbol: {
      const sym = source.value;
      return (flagsOfProperty(self, sym) & SYM_FLAGS_CLASS_MEMBER) >>> 0;
    }
    case PropSourceKind.Literal: {
      const { first: file, second: literalProp } = source;
      // `checkObjectLiteral`: an accessor is the member's symbol. For any other member it creates a symbol with
      // `SymbolFlagsProperty | member.Flags`.
      const bound = checkerBound(self, file);
      const member = bound.symbolOfDeclaration({ kind: DeclKind.Property, value: literalProp });
      const flags = symbolIdIsSome(member) ? (bound.symbol(member).flags & SYM_FLAGS_CLASS_MEMBER) >>> 0 : 0;
      if ((flags & SYM_FLAGS_ACCESSOR) !== 0) return flags;
      return (flags | SYM_FLAGS_PROPERTY) >>> 0;
    }
    case PropSourceKind.Copy:
      if (source.third) {
        const of = source.second;
        // `createSymbolWithType`
        return kindsOfProp(self, of[0]);
      }
      if (!(source.third as boolean)) return SYM_FLAGS_PROPERTY;
      unreachable();
    case PropSourceKind.Intersected: {
      const parts = source.second;
      // `createUnionOrIntersectionProperty`: `propFlags` and `syntheticFlag`.
      const single: SingleProp | null = checkerSingleProp(self, prop);
      if (single !== null) return kindsOfProp(self, single.prop);
      let flags: SymFlags = 0;
      let isMethod: boolean = true;
      for (const part of parts) {
        const partKinds = kindsOfProp(self, part);
        const accessors = (partKinds & SYM_FLAGS_ACCESSOR) >>> 0;
        flags = (flags === 0 || flags === accessors) && accessors !== 0 ? accessors : SYM_FLAGS_PROPERTY;
        isMethod &&= (partKinds & SYM_FLAGS_METHOD) !== 0;
      }
      if (isMethod) return (flags | SYM_FLAGS_METHOD) >>> 0;
      return flags;
    }
    case PropSourceKind.Type:
    case PropSourceKind.Mapped:
    case PropSourceKind.ReverseMapped:
      return SYM_FLAGS_PROPERTY;
  }
}

/** `arePropertiesAbstractOrInterface` */
function arePropertiesAbstractOrInterface(self: Checker, base: Pinned<Prop>, baseDeclarationFlags: Flags): boolean {
  const declarations = pinned(declarationsOfProp(self, base));
  // `CheckFlagsSynthetic`
  const isSynthetic = base.source.kind === PropSourceKind.Intersected && checkerSingleProp(self, base) === null;
  if (isSynthetic) return declarations.all().some(x => isPropertyAbstractOrInterface(self, x, baseDeclarationFlags));
  return declarations.all().every(x => isPropertyAbstractOrInterface(self, x, baseDeclarationFlags));
}

/** `getTargetSymbol`, and, for a member of a generic class or interface, `instantiationOfMember`. */
function targetSymbolAndInstantiation(self: Checker, prop: Pinned<Prop>): [Pinned<Prop>, TypeId | null] {
  const single: SingleProp | null = checkerSingleProp(self, prop);
  let target: Pinned<Prop>;
  let instantiation: u32 | null;
  if (single !== null && !single.mergedInstantiations) {
    target = single.target;
    instantiation = single.instantiation;
  } else {
    target = prop;
    instantiation = null;
  }
  const source = target.source;
  if (source.kind !== PropSourceKind.Symbol) return [target, null];
  const symbol = source.value;
  const sym = self.files.parentOfSymbol(symbol);
  const isGeneric = sym !== null && pinned(localTypeParamsOfSymbol(self, sym)).length !== 0;
  const instantiation2: TypeId | null = !isGeneric
    ? null
    : instantiation !== null
      ? instantiate(self, instantiation, prop.mapper)
      : instantiationOfMember(self, symbol, prop.mapper);
  return [target, instantiation2];
}

/** `isPropertyAbstractOrInterface` */
function isPropertyAbstractOrInterface(self: Checker, given: [FileId, Decl], baseDeclarationFlags: Flags): boolean {
  const [file, declaration] = given;
  if (declaration.kind !== DeclKind.Member) return (baseDeclarationFlags & FLAGS_ABSTRACT) !== 0;
  const m = declaration.value;
  const member = checkerHir(self, file).members[m];
  const x = checkerBound(self, file).memberOwner[m];
  return (
    x.kind === MemberOwnerKind.Interface ||
    ((baseDeclarationFlags & FLAGS_ABSTRACT) !== 0 && (member.kind !== MemberKind.Property || exprIdIsNone(member.init)))
  );
}

/** `checkKindsOfPropertyMemberOverrides` */
function checkKindsOfPropertyMemberOverrides(self: Checker, file: FileId, c: ClassId, sym: Sym, classType: TypeId, baseType: TypeId): void {
  const hir = checkerHir(self, file);
  // `getPropertiesOfType`
  const apparentBase = apparentType(self, baseType);
  const baseMembers = checkerMembers(self, apparentBase);
  const ownMembers = checkerMembers(self, classType);
  if (!(baseMembers !== null && ownMembers !== null)) return;
  const propertyOrAccessor = SYM_FLAGS_PROPERTY | SYM_FLAGS_ACCESSOR;
  const missedProperties = pinned(new Vec<Pinned<Prop>>());
  outer: for (const baseProperty of baseMembers.resolved.shape.props) {
    const base = targetSymbol(self, baseProperty);
    if (isPrototypeOfClass(self, base)) continue;
    const derived = ownMembers.resolved.prop(base.name);
    if (derived === null) continue;
    const derived2 = targetSymbol(self, derived);
    const baseDeclarationFlags = getDeclarationModifierFlagsFromSymbolEx(self, base, false);
    if (equalsPropSource(derived2.source, base.source)) {
      // Inherited unchanged. An abstract member must be implemented, unless the class is abstract too.
      if ((baseDeclarationFlags & FLAGS_ABSTRACT) !== 0 && (hir.classes[c].flags & FLAGS_ABSTRACT) === 0) {
        for (const otherBaseType of listDeref<TypeId>(baseTypes(self, sym))) {
          if (otherBaseType !== baseType) {
            const propertyOfObjectType = getPropertyOfObjectType(self, otherBaseType, base.name);
            if (propertyOfObjectType !== null) {
              const baseSymbol = propertyOfObjectType[0];
              if (!equalsPropSource(targetSymbol(self, baseSymbol).source, base.source)) continue outer;
            }
          }
        }
        missedProperties.push(baseProperty);
      }
      continue;
    }
    const derivedDeclarationFlags = getDeclarationModifierFlagsFromSymbolEx(self, derived2, false);
    if (((baseDeclarationFlags | derivedDeclarationFlags) & FLAGS_PRIVATE) >>> 0 === FLAGS_PRIVATE) continue;
    const valueDeclaration = valueDeclarationOfProp(self, derived2);
    const baseFlags = kindsOfProp(self, base);
    const derivedFlags = kindsOfProp(self, derived2);
    const basePropertyFlags = (baseFlags & propertyOrAccessor) >>> 0;
    const derivedPropertyFlags = (derivedFlags & propertyOrAccessor) >>> 0;
    let code: u32;
    if (basePropertyFlags !== 0 && derivedPropertyFlags !== 0) {
      let isBinaryExpression: boolean = false;
      if (
        valueDeclaration !== null &&
        (valueDeclaration[1].kind === DeclKind.Expando || valueDeclaration[1].kind === DeclKind.ThisProperty)
      ) {
        const of = valueDeclaration[0];
        const e = getValueOfDecl(valueDeclaration[1]);
        if (checkerHir(self, of).exprs[e].kind.kind === ExprKindTag.Assign) isBinaryExpression = true;
      }
      // `CheckFlagsMapped`
      if (
        base.source.kind === PropSourceKind.Mapped ||
        isBinaryExpression ||
        arePropertiesAbstractOrInterface(self, base, baseDeclarationFlags)
      )
        continue;
      if (basePropertyFlags !== SYM_FLAGS_PROPERTY && derivedPropertyFlags === SYM_FLAGS_PROPERTY) {
        code = 2610;
      } else if (basePropertyFlags === SYM_FLAGS_PROPERTY && derivedPropertyFlags !== SYM_FLAGS_PROPERTY) {
        code = 2611;
      } else if (
        moduleOptions(self, file).reportsDefineForClassFields &&
        ((baseDeclarationFlags | derivedDeclarationFlags) & FLAGS_ABSTRACT) >>> 0 !== FLAGS_ABSTRACT &&
        isRedefinedWithoutInitializer(self, file, c, derived2, classType)
      ) {
        code = 2612;
      } else {
        continue;
      }
    } else if ((baseFlags & SYM_FLAGS_METHOD) !== 0) {
      if ((derivedFlags & (SYM_FLAGS_METHOD | SYM_FLAGS_PROPERTY)) !== 0) continue;
      code = 2423;
    } else if ((baseFlags & SYM_FLAGS_ACCESSOR) !== 0) {
      code = 2426;
    } else {
      code = 2425;
    }
    // The name of `derived.ValueDeclaration`, in whatever file it is. The diagnostics of a file that was
    // checked before this one have already been collected.
    if (valueDeclaration === null) continue;
    const [of, declaration] = valueDeclaration;
    const start = declarationNameStart(self, of, declaration);
    if (start === null) continue;
    if (!isCheckedNoLaterThan(self, file, of)) continue;
    const at = endOfNameAt(self, of, start);
    const name: Arg = { kind: ArgKind.Prop, value: base };
    const baseName: Arg = { kind: ArgKind.Type, value: baseType };
    const typeName: Arg = { kind: ArgKind.Type, value: classType };
    if (code === 2610 || code === 2611) errorAt(self, [of, start, at], code, [name, baseName, typeName]);
    else if (code === 2612) errorAt(self, [of, start, at], code, [name, baseName]);
    else errorAt(self, [of, start, at], code, [baseName, name, typeName]);
  }
  if (missedProperties.length !== 0) {
    const isExpression = checkerBound(self, file).classOwner[c].kind === ClassOwnerKind.Expr;
    const x = missedProperties.length;
    let code: u32;
    matched: {
      switch (x) {
        case 1:
          if (!isExpression) {
            code = 2515;
            break matched;
          }
          if (isExpression) {
            code = 2653;
            break matched;
          }
          break;
        case 2:
        case 3:
        case 4:
        case 5:
          if (!isExpression) {
            code = 2654;
            break matched;
          }
          if (isExpression) {
            code = 2656;
            break matched;
          }
          break;
      }
      if (!isExpression) {
        code = 2655;
        break matched;
      }
      if (isExpression) {
        code = 2650;
        break matched;
      }
      unreachable();
    }
    const props = missedProperties.all();
    const names = pinned(new Vec<Pinned<Buf>>());
    names.reserve(props.length);
    for (const prop of props) names.push(propToString(self, prop));
    const listed = names.length > 5 ? 4 : names.length;
    let list: Pinned<Buf>;
    if (names.length === 1) {
      const only = names.room[0];
      list = only.clone();
    } else {
      const vec = pinned(new Vec<Pinned<Buf>>());
      vec.reserve(listed);
      for (let i = 0; i < listed; i++) vec.push(concat(letters("'"), names.room[i].bytes(), letters("'")));
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const item of vec.all()) {
        if (!isFirst) buf.addShort(0x202cn, 2);
        isFirst = false;
        buf.add(item.bytes());
      }
      list = buf;
    }
    const args = pinned(new Vec<Pinned<Buf>>());
    if (!isExpression) args.push(typeToString(self, classType));
    const baseName = pinned(typeToString(self, baseType));
    if (names.length === 1) args.pushAll(list, baseName);
    else args.pushAll(baseName, list);
    if (names.length > 5) args.push(numberText(names.length - 4));
    addDiagnostic(self, Reported.new([file, errorRangeOfClass(self, file, c)[0], 0], code, sinkHeld(args)));
  }
}

/**
 * The end of `checkKindsOfPropertyMemberOverrides`, under `useDefineForClassFields`: true if a declaration of
 * `derived`, a property of the class `c`, has no initializer, so that it redefines the property, and the
 * constructor doesn't assign to it either.
 */
function isRedefinedWithoutInitializer(checker: Checker, file: FileId, c: ClassId, derived: Pinned<Prop>, classType: TypeId): boolean {
  const hir = checkerHir(checker, file);
  const declarations = pinned(declarationsOfProp(checker, derived));
  const members = pinned(membersAmong(declarations.all()));
  // `IsPropertyDeclaration`: of a class, not of an interface merged with it.
  const found =
    members.all().find(([f, m]) => {
      const member = checkerHir(checker, f).members[m];
      return (
        member.kind === MemberKind.Property &&
        exprIdIsNone(member.init) &&
        checkerBound(checker, f).memberOwner[m].kind === MemberOwnerKind.Class
      );
    }) ?? null;
  const uninitialized2 = found;
  if (uninitialized2 === null) return false;
  const [of, uninitialized] = uninitialized2;
  // `SymbolFlagsTransient`: the checker created the symbol. `cloneSymbol` sets the flag, and
  // `lateBindMember` created the symbol of a dynamic name.
  const source = derived.source;
  if (source.kind !== PropSourceKind.Symbol) return false;
  const symbol = source.value;
  let flags: boolean = (checker.files.flags(symbol) & SYM_FLAGS_TRANSIENT) !== 0;
  if (!flags) {
    const found = members.all().some(([f, m]) => {
      const key = checkerHir(checker, f).members[m].key;
      return key.kind === PropKeyKind.Computed && isDynamicName(checkerHir(checker, f), key.value);
    });
    flags = found;
  }
  let holds = flags;
  if (!holds) {
    holds = declarations.all().some(x => {
      const f = x[0];
      return checkerHir(checker, f).isAmbient(checkerHir(checker, f).node(x[1], declToNode));
    });
  }
  if (holds) return false;
  const member = checkerHir(checker, of).members[uninitialized];
  const isIdentifier2 =
    (member.flags & FLAGS_LITERAL_NAME) === 0 &&
    holdsFor(cowDeref_U8s(checkerHir(checker, of).text), it => !(member.namePos < it.length && it[member.namePos] === ch("[")));
  // `FindConstructorDeclaration`: the first one that has a body.
  const self = hir.classes[c].members;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  let constructor_: u32 | null = null;
  for (let i = from; i < end; i++) {
    const m = memberIdFrom(i);
    if (hir.members[m].kind === MemberKind.Constructor && hir.fns[hir.members[m].func].body.kind !== FnBodyKind.None) {
      constructor_ = m;
      break;
    }
  }
  const key = member.key;
  if (!(constructor_ !== null && key.kind === PropKeyKind.Name && isIdentifier2)) return true;
  const name = key.value;
  return (
    (member.flags & FLAGS_DEFINITE) !== 0 ||
    !checker.p.files.options.strictNullChecks ||
    !checker.isAssignedInConstructor(file, hir.members[constructor_].func, { kind: AccessKeyKind.Name, value: name }, classType)
  );
}

function interfaceDeclarations(self: Checker, sym: Sym): Pinned<Rc<InterfaceDeclarations, Gc<Ref<InterfaceDeclarations>>>> {
  const known = self.interfaceDeclarations.lookUp(sym);
  if (known !== undefined) {
    return Rc.another(known.it);
  }
  const decls = self.files.declsOf(sym);
  const all = listDeref<[FileId, Decl]>(decls);
  // `decls` is in merge order, where the scripts come before every `declare global`.
  let best: [u32, u32] | null = null;
  let top: [boolean, u32, u32] | null = null;
  for (const [f, d] of all) {
    const fileId: [FileId, InterfaceId] | null = d.kind === DeclKind.Interface ? [f, d.value] : null;
    if (fileId === null) continue;
    if (!reportsSemanticErrors(self, fileId[0])) continue;
    const f2 = fileId[0];
    const key = positionInProgramOrder(self, f2, checkerHir(self, f2).interfaces[fileId[1]].namePos);
    let holds: boolean;
    if (top === null) {
      holds = true;
    } else {
      const x = key[0];
      const topX = top[0];
      const keyX = key[1];
      const x2 = top[1];
      const x3 = key[2];
      const x4 = top[2];
      holds = (bitOf(x) - bitOf(topX) || orderOf(keyX, x2) || orderOf(x3, x4)) < 0;
    }
    if (holds) {
      best = fileId;
      top = key;
    }
  }
  const firstInFile = pinned(HashMap.default2<FileId, InterfaceId, typeof OfFileId>(OfFileId));
  for (const [f, d] of all) {
    const fileId: [FileId, InterfaceId] | null = d.kind === DeclKind.Interface ? [f, d.value] : null;
    if (fileId === null) continue;
    const [f2, id] = fileId;
    const entry = firstInFile.entry(f2);
    let interfaceId: Aim<InterfaceId>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      interfaceId = oneOf(it.rows.values.room, at);
    } else {
      const it = entry.value;
      const at = it.rows.add(it.hash, it.key, id);
      interfaceId = oneOf(it.rows.values.room, at);
    }
    const position = positionInProgramOrder(self, f2, checkerHir(self, f2).interfaces[id].namePos);
    const positionInProgramOrder2 = positionInProgramOrder(self, f2, checkerHir(self, f2).interfaces[aimed<u32>(interfaceId)].namePos);
    const x = position[0];
    const x2 = positionInProgramOrder2[0];
    const positionX = position[1];
    const x3 = positionInProgramOrder2[1];
    const x4 = position[2];
    const x5 = positionInProgramOrder2[2];
    if ((bitOf(x) - bitOf(x2) || orderOf(positionX, x3) || orderOf(x4, x5)) < 0) aim<u32>(interfaceId, id);
  }
  let found: [u32, u32] | null = null;
  for (const [f, d] of all) {
    const fileId: [FileId, InterfaceId] | null = d.kind === DeclKind.Interface ? [f, d.value] : null;
    if (fileId === null) continue;
    found = fileId;
    break;
  }
  const declarations = Rc.of<InterfaceDeclarations, Gc<Ref<InterfaceDeclarations>>>(
    boxed(new InterfaceDeclarations(found, best, firstInFile)),
  );
  self.interfaceDeclarations.insert(sym, Rc.another(declarations.it));
  return declarations;
}

export function checkInterfaceHeritage(self: Checker, file: FileId, i: InterfaceId): void {
  const sym = self.files.sym(file, checkerBound(self, file).interfaceSymbol[i]);
  const declarations = interfaceDeclarations(self, sym);
  // `interfaceChecked`: once per interface, at the first of its declarations that's checked.
  const isFirst =
    declarations.it.value.value.firstChecked !== null &&
    declarations.it.value.value.firstChecked[0] === file &&
    declarations.it.value.value.firstChecked[1] === i;
  const finish = declarations.it.value.value.firstInFile.lookUp(file);
  const isFirstInFile = finish !== undefined && finish === i;
  const interfaceDeclaration = declarations.it.value.value.first;
  const ty = declaredType(self, sym);
  const namePos = checkerHir(self, file).interfaces[i].namePos;
  const bases = baseTypes(self, sym);
  if (!isFirst && !isFirstInFile) return;
  if (isFirst) {
    const at = spanOfToken(self, file, namePos);
    const identical = checkInheritedPropertiesAreIdentical(self, sym, ty, listDeref<TypeId>(bases), at);
    self.identicalInheritedProperties.insert(sym, identical);
    if (!identical) return;
    for (const base of listDeref<TypeId>(bases)) {
      // `resolveBaseTypesOfInterface`: a type that can't be extended isn't a base type.
      if (!isValidBaseType(self, base)) continue;
      const this_ = thisArgumentForBaseType(self, sym, base);
      const unrelated = unrelatedWithThisArgument(self, ty, base, this_, true);
      if (unrelated !== null) {
        const [typeWithThis, baseWithThis] = unrelated;
        checkTypeAssignableTo(self, typeWithThis, baseWithThis, at, 2430);
      }
    }
  } else {
    const equals = self.identicalInheritedProperties.lookUp(sym);
    const identical =
      equals !== undefined ? holdsFor(equals, known => known) : checkInheritedPropertiesAreIdentical(self, sym, ty, listDeref(bases), null);
    self.identicalInheritedProperties.insert(sym, identical);
    if (!identical) return;
  }
  // `checkIndexConstraints` only reports what's in `file`, and nothing for a type without index signatures.
  if (!isFirstInFile) return;
  const tyMembers = checkerMembers(self, ty);
  if (tyMembers === null || structured(self, tyMembers).indexInfos().length === 0) return;
  const locals: Lasting<[FileId, Span<MemberId>][]> | ThrownSym = new ThrownSym(sym);
  // There's no `interfaceDeclaration` if a class has the same name, because the type is then the class's
  // (`ObjectFlagsInterface`).
  const isClass = (self.files.flags(sym) & SYM_FLAGS_CLASS) !== 0;
  const fallback: [Node, Sym] | null =
    interfaceDeclaration !== null && interfaceDeclaration[0] === file && !isClass
      ? [checkerHir(self, file).node<InterfaceId>(interfaceDeclaration[1], interfaceIdToNode), sym]
      : null;
  checkIndexConstraints(self, file, ty, locals, false, fallback);
}

/** `checkInheritedPropertiesAreIdentical`. `typeNode` is where to report, if at all. */
function checkInheritedPropertiesAreIdentical(
  self: Checker,
  sym: Sym,
  ty: TypeId,
  bases: Lasting<TypeId[]>,
  typeNode: [FileId, u32, u32] | null,
): boolean {
  if (bases.length < 2) return true;
  // `resolveDeclaredMembers(t).declaredMembers`: a property it declares itself resolves any conflict. Don't call
  // `members(ty)` here. In tsgo a base type `M<t>` is the first to request those, in the loop below, which leaves
  // `t` without the members of `M<t>`.
  const all = pinned(resolveDeclaredMembers(self, sym)).props.all();
  const set = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  for (const item of all) set.insert(item.name);
  const access = PROP_FLAGS_PRIVATE | PROP_FLAGS_PROTECTED;
  const seen = pinned(HashMap.default2<SemaAtom, [TypeId, PropFlags, TypeId], typeof OfU32>(OfU32));
  // Of the private and protected properties.
  const targetSymbols = pinned(HashMap.default2<SemaAtom, TypeId | ThrownPropSource, typeof OfU32>(OfU32));
  // Each declaration lists what it extends. A base without a conflict has none when it comes again.
  const withoutConflict = pinned(HashSet.default2<TypeId, typeof OfTypesTypeId>(OfTypesTypeId));
  let identical: boolean = true;
  for (const declaredBase of bases) {
    // In each base, `this` is instantiated with the derived type's `this` type.
    const this_ = thisArgumentForBaseType(self, sym, declaredBase);
    const base = typeWithThisArgument(self, declaredBase, this_);
    if (withoutConflict.has(base)) continue;
    const members = checkerMembers(self, base);
    if (members === null) continue;
    let hasConflict: boolean = false;
    for (const prop of members.resolved.shape.props) {
      if (set.has(prop.name)) continue;
      const propType = typeOfPropAsRead(self, prop, members.mapper);
      const finish = seen.find(prop.name);
      if (finish === null) {
        if ((prop.flags & access) !== 0) {
          const target = caught((): TypeId => targetSymbolIdentity(self, prop, members.mapper), ThrownPropSource);
          targetSymbols.insert(prop.name, target);
        }
        seen.insert(prop.name, [propType, prop.flags, declaredBase]);
      } else {
        const other = seen.rows.values.room[finish][0];
        const flags = seen.rows.values.room[finish][1];
        const from = seen.rows.values.room[finish][2];
        // `isPropertyIdenticalTo`, `compareProperties`
        // Non-public properties are identical only if they have the same declaration. For the rest,
        // optionality is compared.
        const same = (flags & access) !== 0 ? PROP_FLAGS_READONLY : PROP_FLAGS_OPTIONAL | PROP_FLAGS_READONLY;
        let holds: boolean = (flags & access) >>> 0 === (prop.flags & access) >>> 0;
        if (holds) {
          let holds2: boolean = (flags & access) === 0;
          if (!holds2) {
            const typeId = targetSymbols.get(prop.name);
            const target = caught((): TypeId => targetSymbolIdentity(self, prop, members.mapper), ThrownPropSource);
            let holds: boolean = false;
            if (typeId !== null) {
              holds =
                typeId instanceof ThrownPropSource
                  ? target instanceof ThrownPropSource && equalsPropSource(typeId.error, target.error)
                  : !(target instanceof ThrownPropSource) && typeId === target;
            }
            holds2 = holds;
          }
          holds = holds2;
        }
        if (holds && (flags & same) >>> 0 === (prop.flags & same) >>> 0 && isIdentical(self, other, propType)) continue;
        if (typeNode === null) return false;
        identical = false;
        hasConflict = true;
        const first = pinned(typeToString(self, from));
        const second = pinned(typeToString(self, declaredBase));
        const name = pinned(propToString(self, prop));
        const args: Arg = { kind: ArgKind.Bytes, value: name.bytes() };
        const args2: Arg = { kind: ArgKind.Bytes, value: first.bytes() };
        const args3: Arg = { kind: ArgKind.Bytes, value: second.bytes() };
        const errorInfo = pinned(newDiagnostic(self, typeNode, 2319, [args, args2, args3]));
        const args4: Arg = { kind: ArgKind.Type, value: ty };
        const diagnostic = pinned(newDiagnosticChain(self, errorInfo, typeNode, 2320, [args4, args2, args3]));
        addDiagnostic(self, diagnostic);
      }
    }
    if (!hasConflict) withoutConflict.insert(base);
  }
  return identical;
}

/**
 * `checkIndexConstraints`. For `locals` and `interface`, see `IndexConstraints`. An interface is given instead of its
 * `membersOfDeclarations`, and what is found out about them is kept for its other files.
 */
export function checkIndexConstraints(
  self: Checker,
  file: FileId,
  ty: TypeId,
  locals: Lasting<[FileId, Span<MemberId>][]> | ThrownSym,
  isStatic: boolean,
  interface_: [Node, Sym] | null,
): void {
  const members = checkerMembers(self, ty);
  if (members === null) return;
  if (structured(self, members).indexInfos().length === 0) return;
  const all = structured(self, members).indexInfos();
  const infos = mappedList<IndexInfo, IndexInfo>(
    all,
    item =>
      new IndexInfo(
        item.key,
        instantiate(self, item.value, members.mapper),
        item.readonly,
        item.isEnumNumberIndexInfo,
        item.declaration,
        item.components,
      ),
  );
  // The static side of a class whose base constructor is a type variable is an intersection.
  const isObject = isObjectType(self, ty);
  // `getPropertiesOfObjectType(t)`
  const props: Lasting<Pinned<Prop>[]> = isObject ? members.resolved.shape.props : [];
  const finish = self.localProperties.find(ty);
  const kept =
    finish !== null &&
    locals instanceof ThrownSym &&
    self.localProperties.rows.values.room[finish].it.value.declarations.length === props.length
      ? self.localProperties.rows.values.room[finish]
      : null;
  let local: Pinned<Rc<Pinned<LocalProperties>, Pinned<LocalProperties>>>;
  if (kept !== null) {
    local = Rc.another(kept.it);
  } else {
    let found: Pinned<LocalProperties>;
    if (!(locals instanceof ThrownSym)) {
      found = findLocalProperties(self, locals, props);
    } else {
      const sym = locals.error;
      const locals2 = pinned(membersOfDeclarations(self, sym));
      found = findLocalProperties(self, locals2.all(), props);
    }
    const found2 = Rc.of<Pinned<LocalProperties>, Pinned<LocalProperties>>(found);
    if (locals instanceof ThrownSym) self.localProperties.insert(ty, Rc.another(found2.it));
    local = found2;
  }
  const local2 = local;
  const cx: Pinned<IndexConstraints> = new IndexConstraints(
    file,
    ty,
    infos.all(),
    isObject ? local2.it.value.locals.all() : [],
    interface_,
  );
  const finish2 = local2.it.value.inFile.lookUp(file);
  const reportedHere = finish2 !== undefined ? pinned(finish2.clone()) : pinned(new Vec<u32>());
  let holds = interface_ !== null;
  if (!holds) {
    holds = infos.all().some(x => {
      const localIndex = cx.localIndex(self, x);
      return localIndex !== null && localIndex[0] === file;
    });
  }
  if (holds) {
    reportedHere.add(local2.it.value.nowhere.all());
    sortPart(reportedHere.room, 0, reportedHere.length, (x, y) => orderOf(x, y));
  }
  for (const index of reportedHere.all()) {
    const prop = props[index];
    if (!(isStatic && prop.name === prototype)) {
      const propType = typeOfPropAsRead(self, prop, members.mapper);
      const declaration = local2.it.value.declarations.room[index];
      checkIndexConstraintForProperty(self, cx, prop, null, propType, declaration);
    }
  }
  // The members of a class whose names are only known at run time (`hasBindableName`). Each is a separate
  // property.
  const from = partitionPoint(local2.it.value.locals.room, 0, local2.it.value.locals.length, it => fileIdCmp(it[0], file) < 0);
  for (let i = from; i < local2.it.value.locals.length; i++) {
    const local = local2.it.value.locals.room[i];
    if (local[0] !== file) break;
    const [f, span] = local;
    const fromStart = span.start;
    const end = (span.start + span.len) >>> 0;
    for (let i2 = fromStart; i2 < end; i2++) {
      const m = memberIdFrom(i2);
      const member = checkerHir(self, f).members[m];
      const memberKey = member.key;
      if (memberKey.kind !== PropKeyKind.Computed) continue;
      const key = memberKey.value;
      const x = checkerBound(self, f).memberOwner[m];
      const holds =
        x.kind !== MemberOwnerKind.Class ||
        ((member.flags & FLAGS_STATIC) !== 0) !== isStatic ||
        holdsFor(
          member.kind,
          kind => !(kind === MemberKind.Property || kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter),
        );
      if (holds || declaredMemberName(self, f, member.key) !== null) continue;
      const nameType = self.getTypeOfExpression(f, key);
      const flags = (member.flags & FLAGS_OPTIONAL) !== 0 ? PROP_FLAGS_OPTIONAL : 0;
      const prop = pinned(
        new Prop(
          /* name */ ATOM_NONE,
          flags,
          { kind: PropSourceKind.Symbol, value: symbolOfMember(self, f, m) },
          MAPPER_ID_IDENTITY,
          /* nameType */ TYPE_ID_BLANK,
        ),
      );
      const propType = typeOfPropAsRead(self, prop, members.mapper);
      const declaration = localDeclarationOfProperty(self, cx.locals, prop);
      const nameType2: TypeId | null = nameType;
      checkIndexConstraintForProperty(self, cx, prop, nameType2, propType, declaration);
    }
  }
  if (infos.length > 1) {
    for (const check_ of infos.all()) checkIndexConstraintForIndexSignature(self, cx, check_);
  }
}

/** `localPropDeclaration`. `locals` is `IndexConstraints.locals`. */
function localDeclarationOfProperty(self: Checker, locals: Lasting<[FileId, Span<MemberId>][]>, prop: Pinned<Prop>): [FileId, Node] | null {
  const source = prop.source;
  const declarations = source.kind === PropSourceKind.Symbol ? declarationsOfProperty(self, source.value) : listDefault<[FileId, Decl]>();
  const all = listDeref<[FileId, Decl]>(declarations);
  let found: [u32, u32] | null = null;
  for (const item of all) {
    const f = (given: [FileId, Decl]): [FileId, Node] | null => {
      const givenF = given[0];
      const decl = given[1];
      switch (decl.kind) {
        case DeclKind.ParameterProperty: {
          const p = decl.value;
          const bound = checkerBound(self, givenF);
          const owner = bound.fns[bound.paramFn[p]].owner;
          return owner.kind === FnOwnerKind.Member && isLocal(locals, givenF, owner.value)
            ? [givenF, checkerHir(self, givenF).node<ParamId>(p, paramIdToNode)]
            : null;
        }
        case DeclKind.Member: {
          const m = decl.value;
          if (isLocal(locals, givenF, m)) return [givenF, checkerHir(self, givenF).node<MemberId>(m, memberIdToNode)];
          break;
        }
        case DeclKind.ThisProperty: {
          const e = decl.value;
          const class_ = classOfThisProperty(self, givenF, e);
          if (class_ === null) return null;
          const hir = checkerHir(self, givenF);
          const members = hir.classes[class_].members;
          return locals.some(other => other[0] === givenF && other[1].eq(members)) ? [givenF, hir.node<ExprId>(e, exprIdToNode)] : null;
        }
      }
      return null;
    };
    const fileId = f(item);
    if (fileId !== null) {
      found = fileId;
      break;
    }
  }
  return found;
}

function findLocalProperties(self: Checker, locals: Lasting<[FileId, Span<MemberId>][]>, props: Lasting<Pinned<Prop>[]>): LocalProperties {
  const locals2 = pinned(new Vec<[u32, Span<MemberId>]>(64));
  for (const local of locals) {
    if (local[1].isEmpty()) continue;
    locals2.push(local);
  }
  sortPart(locals2.room, 0, locals2.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const start = x[1].start;
    const start2 = y[1].start;
    return orderOf(x2, x3) || orderOf(start, start2);
  });
  const found = pinned(
    new LocalProperties(
      locals2.moved(),
      /* declarations */ roomy<[u32, u32] | null>(props.length),
      /* inFile */ HashMap.default2(OfFileId),
      /* nowhere */ new Vec<u32>(),
    ),
  );
  for (let index = 0; index < props.length; index++) {
    const prop = props[index];
    const declaration = localDeclarationOfProperty(self, found.locals.all(), prop);
    found.declarations.push(declaration);
    if (declaration !== null) {
      const file = declaration[0];
      const x = found.inFile.getOrInsertWith(file, () => new Vec<u32>());
      x.push(index >>> 0);
    } else {
      found.nowhere.push(index >>> 0);
    }
  }
  return found.moved();
}

/** `checkIndexConstraintForProperty`. `nameType` is `propNameType`, for a name only known at run time. */
function checkIndexConstraintForProperty(
  self: Checker,
  cx: Pinned<IndexConstraints>,
  prop: Pinned<Prop>,
  nameType: TypeId | null,
  propType: TypeId,
  localProp: [FileId, Node] | null,
): void {
  const isPrivate = nameType === null && atoms(self).isPrivateSymbolName(prop.name);
  if (isPrivate) return;
  for (const info of cx.infos) {
    const applies =
      nameType !== null ? isApplicableIndexType(self, nameType, info.key) : isPropertyApplicableToIndex(self, cx.ty, prop, info.key);
    if (!applies) continue;
    let errorNode: [FileId, Node] | null = localProp ?? cx.localIndex(self, info);
    // `getPropertyOfObjectType` doesn't find anything in an intersection.
    if (errorNode === null) {
      const interface2 = cx.interface_;
      if (interface2 !== null) {
        const [interface_, sym] = interface2;
        const all = listDeref<TypeId>(baseTypes(self, sym));
        let found: boolean = false;
        for (const item of all) {
          if (isObjectType(self, item) && propRef(self, item, prop.name) !== null) {
            const m = structuredMembers(self, item);
            if (m !== null && m.indexInfos().some(x => x.key === info.key)) {
              found = true;
              break;
            }
          }
        }
        if (!found) errorNode = [cx.file, interface_];
      }
    }
    if (!(errorNode !== null && errorNode[0] === cx.file)) continue;
    const fileIdErrorNode = errorNode[1];
    if (isAssignable(self, propType, info.value)) continue;
    // `propDeclaration`
    let related: Pinned<Reported> | null = null;
    const source = prop.source;
    const declarations =
      source.kind === PropSourceKind.Symbol && localProp === null
        ? declarationsOfProperty(self, source.value)
        : listDefault<[FileId, Decl]>();
    const decls = listDeref<[FileId, Decl]>(declarations);
    const declsFileId = decls.length > 0 ? decls[0] : null;
    if (declsFileId !== null && declsFileId[1].kind === DeclKind.Member) {
      const of = declsFileId[0];
      const m = getValueOfDecl(declsFileId[1]);
      const text = checkerHir(self, of).text;
      const member = checkerHir(self, of).members[m];
      if (
        member.key.kind === PropKeyKind.Computed ||
        holdsFor(cowDeref_U8s(text), it => member.namePos < it.length && it[member.namePos] === ch("["))
      ) {
        let declarationSpan: [FileId, u32, u32];
        if (cowDeref_U8s(text).length === 0) {
          declarationSpan = spanOfToken(self, of, member.namePos);
        } else {
          const [from, to]: [u32, u32] = errorRangeOfMember(self, of, m);
          declarationSpan = [of, from, to];
        }
        const name = pinned(propToString(self, prop));
        related = declaredHere(self, declarationSpan, name);
      }
    }
    const [start, end]: [u32, u32] = getErrorRangeForNode(self, cx.file, fileIdErrorNode);
    // `symbolToString`: a name only known at run time is printed as its source text.
    const name = nameType !== null ? pinned(sourceText(self, cx.file, start, end)) : pinned(propToString(self, prop));
    const key: Arg = { kind: ArgKind.Type, value: info.key };
    const value: Arg = { kind: ArgKind.Type, value: info.value };
    const args: Arg = { kind: ArgKind.Bytes, value: name.bytes() };
    const args2: Arg = { kind: ArgKind.Type, value: propType };
    const diagnostic = errorAt(self, [cx.file, start, end], 2411, [args, args2, key, value]);
    if (related !== null) diagnostic.relatedInformation.push(related);
  }
}

/** `checkIndexConstraintForIndexSignature` */
function checkIndexConstraintForIndexSignature(self: Checker, cx: Pinned<IndexConstraints>, check_: IndexInfo): void {
  for (const info of cx.infos) {
    if (info.key === check_.key || !isApplicableIndexType(self, check_.key, info.key)) continue;
    let errorNode: [FileId, Node] | null = cx.localIndex(self, check_) ?? cx.localIndex(self, info);
    if (errorNode === null) {
      const interface2 = cx.interface_;
      if (interface2 !== null) {
        const [interface_, sym] = interface2;
        const all = listDeref<TypeId>(baseTypes(self, sym));
        let found: boolean = false;
        for (const item of all) {
          const m = structuredMembers(self, item);
          if (m !== null) {
            const index = m.indexInfos();
            if (index.some(x => x.key === check_.key) && index.some(x => x.key === info.key)) {
              found = true;
              break;
            }
          }
        }
        if (!found) errorNode = [cx.file, interface_];
      }
    }
    const fileId = errorNode;
    if (fileId !== null && fileId[0] === cx.file) {
      const errorNode = fileId[1];
      if (!isAssignable(self, check_.value, info.value)) {
        const checked: Arg = { kind: ArgKind.Type, value: check_.value };
        const applicable: Arg = { kind: ArgKind.Type, value: info.value };
        const args: Arg = { kind: ArgKind.Type, value: check_.key };
        const args2: Arg = { kind: ArgKind.Type, value: info.key };
        error<Node>(self, cx.file, errorNode, 2413, [args, checked, args2, applicable], nodeToNode);
      }
    }
  }
}
