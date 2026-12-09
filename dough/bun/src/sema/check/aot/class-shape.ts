"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { anyFrom, positionFrom } from "../../../../rust/lists.ts";
import { type One, boxed, oneOf } from "../../../../rust/pointers.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { classSym, returnTypeOfFn, typeOfExpr, typeOfParam, typeOfSymbol } from "../../../ahead.ts";
import { boolAndU32AndExprIdCmpOrd2, boxU8sCmp } from "../../../common/answers.ts";
import { OfAnswersMemberNameAndBoolean, OfAnswersMemberNameAndObjectMemberKind, OfU32AndStorePlace } from "../../../common/manuals.ts";
import { type FxHasher } from "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet, Iter } from "../../../model/std/collections/hash/set.ts";
import { KNOWN_get, KNOWN_set, OfU32, type SemaAtom } from "../../atom.ts";
import { isLegacyDecoratedMember } from "../../bind/decorator-metadata.ts";
import {
  type BoundInInArena,
  type Decl,
  DeclKind,
  FnOwnerKind,
  ParentKind,
  type SymbolId,
  symbolIdIsNone,
  symbolIdSome,
} from "../../bind/index.ts";
import {
  type ClassDeclaration,
  ClassDeclarationKind,
  ClassMember,
  type ClassMemberSource,
  ClassMemberSourceKind,
  ClassRef,
  ClassShape,
  FunctionRef,
  GaveUp,
  MemberForm,
  type MemberName,
  ObjectMemberKind,
  OfAnswersMemberName,
  PositionTypes,
  ThrownGaveUp,
} from "./answers.ts";
import {
  type BindingStore,
  BindingStoreKindTag,
  type DefinedName,
  StoreForm,
  type StoreIndex,
  type ThisOwner,
  ThisOwnerKind,
  type WrittenStores,
  findPrototypeObjectHeldBy,
  findStoredFunction,
  isPrototypeProperty,
  storeIndex,
  writtenStores,
} from "./class-stores.ts";
import {
  initializersAtPath,
  isHeldByNameOrReturned,
  isNamedByNew,
  isUsedLikeConstructor,
  methodsCalledOffNewObjects,
} from "./constructor-evidence.ts";
import type { Queries } from "./inferred-from-use.ts";
import { memberName, symbolMemberName } from "./member-types.ts";
import { ask, askWritten, atomBytes, files, list, resolved } from "./queries.ts";
import { compiledClass } from "./trust.ts";
import { computeWrittenType } from "./written-type.ts";
import { declaredType } from "../decl.ts";
import { checkerBound, checkerHir, widenLiteral } from "../index.ts";
import { getPropertyOfType, typeOfProp } from "../shape.ts";
import {
  type ClassId,
  type ExprId,
  ExprKindTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_OPTIONAL,
  FLAGS_PARAMETER_PROPERTY,
  FLAGS_STATIC,
  type FnId,
  FnKind,
  type Func,
  type MemberId,
  MemberKind,
  ModifierKindTag,
  PatKindTag,
  PropKeyKind,
  type TypeNodeId,
  exprIdSome,
  hasBody,
  memberIdFrom,
  modifierIdFrom,
  paramIdFrom,
  paramIdSome,
} from "../../hir.ts";
import { fileInMemberKey, fileInSkipTypeAssertions } from "../../hir/expr-flags.ts";
import { fileInRuntimeMemberKey, fileInRuntimeMemberKind, fileInRuntimePropertyKey } from "../../hir/runtime-syntax.ts";
import type { FileInInArena } from "../../node.ts";
import type { FileId, Sym } from "../../program.ts";
import { TYPE_ID_ANY, type TypeId } from "../../types.ts";
import { listDeref, sharedSortUnstableByKey } from "../../util.ts";

export function storePlaceEq(self: StorePlace, other: StorePlace): boolean {
  return self === other;
}

/** A method that stores so many fields beside those of the constructor fills its objects: `init`, `reset`. */
const FEWEST_FIELDS_OF_INITIALIZER: usize = 4;

export function storePlaceHash_25(self: StorePlace, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

export const enum StorePlace {
  Instance,
  Prototype,
  Class,
}

export class StoreCandidate implements Value {
  constructor(
    readonly name: SemaAtom,
    readonly kind: ObjectMemberKind,
    readonly place: StorePlace,
    readonly store: ExprId,
    readonly value: ExprId,
    readonly form: StoreForm,
    readonly isInEveryConstruction: boolean,
    readonly defined: MemberForm,
    readonly isStoredByCallee: boolean,
    readonly birth: u32,
  ) {}

  source(): ClassMemberSource {
    switch (this.place) {
      case StorePlace.Instance:
        return { kind: ClassMemberSourceKind.ThisStore, value: this.store };
      case StorePlace.Prototype:
        return { kind: ClassMemberSourceKind.PrototypeStore, value: this.store };
      default:
        return { kind: ClassMemberSourceKind.StaticStore, value: this.store };
    }
  }

  isOfConstructorFunction(): boolean {
    "use inline";
    switch (this.place) {
      case StorePlace.Instance:
        return this.form === StoreForm.Plain;
      case StorePlace.Prototype:
        return true;
      default:
        return false;
    }
  }
}

class StoreCandidates implements Value {
  constructor(
    readonly stores: Pinned<Vec<StoreCandidate>>,
    readonly prototypeAccessorNames: Pinned<HashSet<SemaAtom, typeof OfU32>>,
    /** What is defined under them is not seen: an accessor may stand in the place of the field. */
    readonly namesDefinedOnPrototype: Pinned<HashSet<SemaAtom, typeof OfU32>>,
  ) {}
}

class ComputedNames implements Value {
  constructor(public hasInstanceName: boolean) {}

  moved(): ComputedNames {
    return new ComputedNames(this.hasInstanceName);
  }

  static default(): ComputedNames {
    return new ComputedNames(false);
  }
}

export function computeClassShape(self: Pinned<Queries>, class_: ClassRef): ClassShape {
  const declaration: ClassDeclaration = { kind: ClassDeclarationKind.Class, value: class_ };
  const { file, class_: class2 } = class_;
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const members = pinned(new Vec<ClassMember>());
  addParameterProperties(self, file, class2, members);
  const computed = pinned(addWrittenMembers(self, file, class2, members));
  let namesStoredInPrototype: Pinned<Vec<MemberName>> = new Vec<MemberName>();
  if (bound.runtime.isComputed()) {
    const index = storeIndex(self, file);
    const candidates = storeCandidates(
      hir,
      bound,
      index,
      [
        { kind: ThisOwnerKind.Instance, value: class2 },
        { kind: ThisOwnerKind.Static, value: class2 },
      ],
      symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Class, value: class2 })),
      symbolIdSome(bound.innerClassSymbol(class2)),
    );
    moveStoresOfSetters(hir, class2, candidates.stores);
    namesStoredInPrototype = queriesNamesStoredInPrototype(self, candidates);
    addStores(self, file, members, candidates);
  }
  const box = boxed<ClassShape>(
    new ClassShape(declaration, list(self, members.all()), list<MemberName>(self, namesStoredInPrototype.all()), computed.hasInstanceName),
  );
  return box.value;
}

export function computeConstructorFunctionShape(self: Pinned<Queries>, function_: FunctionRef): ClassShape | null {
  const declaration: ClassDeclaration = { kind: ClassDeclarationKind.Function, value: function_ };
  const { file, function_: function2 } = function_;
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  if (!canBeConstructorFunction(hir.fns[function2]) || !bound.runtime.isComputed()) return null;
  const written = writtenStores(self.c, file);
  if (isWrittenAsMethod(hir, bound, written, function2)) return null;
  const index = storeIndex(self, file);
  const candidates = storeCandidates(
    hir,
    bound,
    index,
    [{ kind: ThisOwnerKind.Function, value: function2 }],
    symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Fn, value: function2 })),
    null,
  );
  const callees = pinned(initializersAtPath(self, new FunctionRef(file, function2)));
  // `function State() {}`: methods such as `init` fill its objects.
  const all = candidates.stores.all();
  const set = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  for (const value of all) {
    if (value.place !== StorePlace.Instance) continue;
    set.insert(value.name);
  }
  if (callees.length === 0) {
    const calledOffNewObjects: Lasting<SemaAtom[]> = set.all.length === 0 ? [] : methodsCalledOffNewObjects(self, file);
    for (const method of candidates.stores.all()) {
      if (method.place !== StorePlace.Prototype) continue;
      const fnId = findStoredFunction(hir, bound, method.value);
      if (fnId === null) continue;
      // `this.state = new State(); this.state.init(..)`
      const thisStoresOf = index.thisStoresOf({ kind: ThisOwnerKind.Function, value: fnId });
      let isInitializer = set.all.length === 0;
      if (!isInitializer) {
        let includes: boolean = calledOffNewObjects.includes(method.name);
        if (includes) {
          const set2 = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
          for (const item of thisStoresOf) {
            if (set.has(item.name)) continue;
            set2.insert(item.name);
          }
          includes = set2.all.length >= FEWEST_FIELDS_OF_INITIALIZER;
        }
        isInitializer = includes;
      }
      if (isInitializer) callees.push(fnId);
    }
  }
  for (const callee of callees.all()) {
    for (const item of index.thisStoresOf({ kind: ThisOwnerKind.Function, value: callee })) {
      candidates.stores.push(
        new StoreCandidate(
          item.name,
          ObjectMemberKind.Field,
          StorePlace.Instance,
          /* store */ item.assign,
          item.value,
          item.form,
          /* isInEveryConstruction */ false,
          item.defined,
          /* isStoredByCallee */ true,
          /* birth */ 0xffffffff,
        ),
      );
    }
  }
  const storesLikeConstructor = candidates.stores.all().some(x => x.isOfConstructorFunction());
  if (!storesLikeConstructor && !isNamedByNew(self, new FunctionRef(file, function2))) return null;
  const storesByItself = candidates.stores.all().some(x => x.isOfConstructorFunction() && !x.isStoredByCallee);
  if (!storesByItself) {
    const onlyHandsOn = new FunctionRef(file, function2);
    if (!isHeldByNameOrReturned(self, onlyHandsOn) || !isUsedLikeConstructor(self, onlyHandsOn)) return null;
  }
  const members = pinned(new Vec<ClassMember>());
  const namesStoredInPrototype = pinned(queriesNamesStoredInPrototype(self, candidates));
  addStores(self, file, members, candidates);
  const isConstructor = members.all().some(x => {
    const source = x.source;
    return source.kind === ClassMemberSourceKind.ThisStore || source.kind === ClassMemberSourceKind.PrototypeStore;
  });
  if (!isConstructor && storesLikeConstructor) return null;
  const box = boxed(
    new ClassShape(
      declaration,
      list(self, members.all()),
      list<MemberName>(self, namesStoredInPrototype.all()),
      /* hasComputedInstanceName */ false,
    ),
  );
  return box.value;
}

function queriesNamesStoredInPrototype(self: Pinned<Queries>, candidates: StoreCandidates): Vec<MemberName> {
  const all = candidates.stores.all();
  const iterator: Pinned<Iter<SemaAtom>> = new Iter<SemaAtom>(candidates.prototypeAccessorNames.all.all(), 0);
  const names = pinned(new Vec<u32>());
  for (const item of all) {
    if (item.place !== StorePlace.Prototype) continue;
    names.push(item.name);
  }
  for (let next: SemaAtom | null = iterator.next(); next !== null; next = iterator.next()) names.push(next);
  sharedSortUnstableByKey<SemaAtom, Bytes>(names.all(), given => atomBytes(self, given), boxU8sCmp);
  names.dedup((x, y) => x === y);
  return mappedList<u32, MemberName>(names.all(), item => memberName(self, item)).moved();
}

function addParameterProperties(queries: Pinned<Queries>, file: FileId, class_: ClassId, members: Pinned<Vec<ClassMember>>): void {
  const hir = checkerHir(queries.c, file);
  const self = hir.classes[class_].members;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  let constructor_: u32 | null = null;
  for (let i = from; i < end; i++) {
    const member = memberIdFrom(i);
    if (fileInRuntimeMemberKind(hir, member) === MemberKind.Constructor && hasBody(hir.fns[hir.members[member].func])) {
      constructor_ = member;
      break;
    }
  }
  if (constructor_ === null) return;
  const self2 = hir.fns[hir.members[constructor_].func].params;
  const fromStart = self2.start;
  const end2 = (self2.start + self2.len) >>> 0;
  for (let i = fromStart; i < end2; i++) {
    const parameter = paramIdFrom(i);
    const flags = hir.params[parameter].flags;
    if ((flags & FLAGS_PARAMETER_PROPERTY) === 0) continue;
    const kind = hir.pats[hir.params[parameter].pat].kind;
    if (kind.kind !== PatKindTag.Ident) continue;
    const name = kind.value;
    const types = declaredPosition(queries, file, hir.params[parameter].ty, queries2 => {
      const ty = typeOfParam(queries2.c, file, parameter);
      const resolved2 = resolved(queries2, ty);
      if (resolved2 instanceof ThrownGaveUp) return resolved2;
      return resolved2;
    });
    members.push(
      new ClassMember(
        memberName(queries, name),
        ObjectMemberKind.Field,
        { kind: ClassMemberSourceKind.ParameterProperty, value: parameter },
        types,
        /* isStatic */ false,
        /* isOptional */ (flags & FLAGS_OPTIONAL) !== 0,
      ),
    );
  }
}

function addWrittenMembers(queries: Pinned<Queries>, file: FileId, class_: ClassId, members: Pinned<Vec<ClassMember>>): ComputedNames {
  const hir = checkerHir(queries.c, file);
  const computed = pinned(ComputedNames.default());
  const self = hir.classes[class_].members;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  for (let i = from; i < end; i++) {
    const id = memberIdFrom(i);
    const member = hir.members[id];
    const memberKey = fileInRuntimeMemberKey(hir, id);
    let name: SemaAtom;
    switch (memberKey.kind) {
      case PropKeyKind.None:
        continue;
      case PropKeyKind.Computed: {
        const key = memberKey.value;
        const isField = member.kind === MemberKind.Property && (member.flags & FLAGS_ACCESSOR) === 0;
        const atom = isField ? symbolMemberName(queries, file, key) : undefined;
        const name = atom !== undefined ? atom : null;
        if (name !== null) {
          const member = writtenMember(queries, new ClassRef(file, class_), id, name);
          if (member !== null) members.push(member);
        } else {
          computed.hasInstanceName ||= (member.flags & FLAGS_STATIC) === 0;
        }
        continue;
      }
      case PropKeyKind.Name:
        name = memberKey.value;
        break;
      case PropKeyKind.Private:
        name = memberKey.value;
        break;
    }
    const classMember = writtenMember(queries, new ClassRef(file, class_), id, name);
    if (classMember !== null) members.push(classMember);
  }
  return computed.moved();
}

function writtenMember(self: Pinned<Queries>, class_: ClassRef, id: MemberId, name: SemaAtom): ClassMember | null {
  const file = class_.file;
  const hir = checkerHir(self.c, file);
  const member = hir.members[id];
  const isStatic = (member.flags & FLAGS_STATIC) !== 0;
  const memberKind = member.kind;
  let kind: ObjectMemberKind;
  let types: PositionTypes;
  let isOptional: boolean;
  switch (memberKind) {
    case MemberKind.Property:
      kind = (member.flags & FLAGS_ACCESSOR) !== 0 ? ObjectMemberKind.GetterAndSetter : ObjectMemberKind.Field;
      types = declaredPosition(self, file, member.ty, queries => {
        const result = checkedMemberType(queries, class_, name, isStatic);
        if (result instanceof ThrownGaveUp) return result;
        return result;
      });
      isOptional = (member.flags & (FLAGS_OPTIONAL | FLAGS_AMBIENT | FLAGS_ABSTRACT)) !== 0;
      break;
    case MemberKind.Method:
      if (hasBody(hir.fns[member.func])) {
        let result: TypeId | ThrownGaveUp;
        {
          const result2 = ask<TypeId | ThrownGaveUp>(self, queries => {
            const memberType = checkedMemberType(queries, class_, name, isStatic);
            if (memberType instanceof ThrownGaveUp) return memberType;
            return memberType;
          });
          result = result2;
        }
        kind = ObjectMemberKind.Method;
        types = PositionTypes.unwritten(result);
        isOptional = false;
        break;
      }
      return null;
    case MemberKind.Getter:
      if (hasBody(hir.fns[member.func])) {
        kind = ObjectMemberKind.Getter;
        types = declaredPosition(self, file, hir.fns[member.func].ret, queries => {
          const ty = returnTypeOfFn(queries.c, file, member.func);
          const result = resolved(queries, ty);
          if (result instanceof ThrownGaveUp) return result;
          return result;
        });
        isOptional = false;
        break;
      }
      return null;
    case MemberKind.Setter:
      if (hasBody(hir.fns[member.func])) {
        const node = hir.fns[member.func].effectiveSetAccessorTypeAnnotationNode(hir);
        const value = paramIdSome(hir.fns[member.func].setAccessorValueParameter());
        const types2 = declaredPosition(self, file, node, queries => {
          if (value === null) return new ThrownGaveUp(GaveUp.ErrorType);
          const ty = typeOfParam(queries.c, file, value);
          const result = resolved(queries, ty);
          if (result instanceof ThrownGaveUp) return result;
          return result;
        });
        kind = ObjectMemberKind.Setter;
        types = types2;
        isOptional = false;
        break;
      }
      return null;
    default:
      return null;
  }
  return new ClassMember(memberName(self, name), kind, { kind: ClassMemberSourceKind.Member, value: id }, types, isStatic, isOptional);
}

function declaredPosition(
  self: Pinned<Queries>,
  file: FileId,
  node: TypeNodeId,
  checked: (a: Pinned<Queries>) => TypeId | ThrownGaveUp,
): PositionTypes {
  const written = askWritten(self, queries => computeWrittenType(queries, file, node));
  return new PositionTypes(written, ask<TypeId | ThrownGaveUp>(self, checked));
}

function checkedMemberType(self: Pinned<Queries>, class_: ClassRef, name: SemaAtom, isStatic: boolean): TypeId | ThrownGaveUp {
  if (symbolIdIsNone(checkerBound(self.c, class_.file).classSymbol[class_.class_])) return new ThrownGaveUp(GaveUp.UnreachedNode);
  const symbol = classSym(self.c, class_.file, class_.class_);
  const receiver = isStatic ? typeOfSymbol(self.c, symbol) : declaredType(self.c, symbol);
  const receiver2 = resolved(self, receiver);
  if (receiver2 instanceof ThrownGaveUp) return receiver2;
  const propertyOfType = getPropertyOfType(self.c, receiver2, name);
  if (propertyOfType === null) return new ThrownGaveUp(GaveUp.Unresolved);
  const [prop, mapper] = propertyOfType;
  const ty = typeOfProp(self.c, prop, mapper);
  const tyResolved = resolved(self, ty);
  if (tyResolved instanceof ThrownGaveUp) return tyResolved;
  return tyResolved;
}

function addStores(self: Pinned<Queries>, file: FileId, members: Pinned<Vec<ClassMember>>, candidates: StoreCandidates): void {
  const { stores, prototypeAccessorNames, namesDefinedOnPrototype } = candidates;
  const all = members.all();
  const set = pinned(HashSet.default2<[MemberName, boolean], typeof OfAnswersMemberNameAndBoolean>(OfAnswersMemberNameAndBoolean));
  for (const item of all) set.insert([item.name, item.isStatic]);
  const addedAccessors = pinned(
    HashSet.default2<[MemberName, ObjectMemberKind], typeof OfAnswersMemberNameAndObjectMemberKind>(OfAnswersMemberNameAndObjectMemberKind),
  );
  const storeCandidates = stores.all();
  const set2 = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  for (const value of storeCandidates) {
    if (!value.isInEveryConstruction) continue;
    set2.insert(value.name);
  }
  const storesStoreCandidates = stores.all();
  const set3 = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  for (const value of storesStoreCandidates) {
    if (value.birth === 0xffffffff) continue;
    set3.insert(value.name);
  }
  const forms = pinned(formsOfInstanceFields(stores.all()));
  const storeCandidates2 = stores.all();
  const set4 = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  for (const value of storeCandidates2) {
    if (!(value.place === StorePlace.Prototype && value.kind === ObjectMemberKind.Method)) continue;
    set4.insert(value.name);
  }
  const hir = checkerHir(self.c, file);
  const onlyDeclared = pinned(HashMap.default2<MemberName, Pinned<Vec<usize>>, typeof OfAnswersMemberName>(OfAnswersMemberName));
  const classMembers = members.all();
  for (let i = classMembers.length - 1; i >= 0; i--) {
    const member = classMembers[i];
    const source = member.source;
    const isOnlyDeclared = source.kind === ClassMemberSourceKind.Member && (hir.members[source.value].flags & FLAGS_AMBIENT) !== 0;
    if (isOnlyDeclared && !member.isStatic && member.kind === ObjectMemberKind.Field) {
      const x = onlyDeclared.getOrInsertWith(member.name, () => new Vec<usize>());
      x.push(i);
    }
  }
  const valuesStored: Gc<Ref<Pinned<HashMap<[SemaAtom, StorePlace], ExprId, typeof OfU32AndStorePlace>> | null>> = new Ref<Pinned<
    HashMap<[SemaAtom, StorePlace], ExprId, typeof OfU32AndStorePlace>
  > | null>(null);
  for (const candidate of stores.all()) {
    const name = memberName(self, candidate.name);
    const isStatic = candidate.place === StorePlace.Class;
    if (candidate.place === StorePlace.Instance && candidate.kind === ObjectMemberKind.Field) {
      const list = onlyDeclared.lookUp(name);
      if (list !== undefined) {
        const place = list.length > 0 ? list.pop() : null;
        if (place !== null) {
          const one: One<ClassMember> | null = oneOf<ClassMember>(members.room, place);
          if (one !== null) {
            const member: One<ClassMember> = one;
            member[0] = member[0].withSource(candidate.source());
            const next = !set2.has(candidate.name);
            member[0] = member[0].withIsOptional(next);
            set3.has(candidate.name);
            continue;
          }
        }
      }
    }
    let isNew: boolean;
    if (isGetterOrSetter(candidate.kind)) {
      isNew = !set.has([name, isStatic]) && addedAccessors.insert([name, candidate.kind]);
    } else {
      let isAccessor2 = !isStatic;
      if (isAccessor2) {
        isAccessor2 = prototypeAccessorNames.has(candidate.name);
      }
      let hidesMethod = candidate.place === StorePlace.Instance;
      if (hidesMethod) {
        hidesMethod = set4.has(candidate.name);
      }
      isNew = !isAccessor2 && !hidesMethod && set.insert([name, isStatic]);
    }
    if (!isNew) continue;
    const value = findStoredValue(stores.all(), valuesStored, candidate);
    let checked: TypeId | ThrownGaveUp;
    if (value !== null && file === self.file) {
      const result = ask<TypeId | ThrownGaveUp>(self, queries => {
        const ty = typeOfExpr(queries.c, file, value);
        const ty2 = widenLiteral(queries.c, ty);
        const resolved2 = resolved(queries, ty2);
        if (resolved2 instanceof ThrownGaveUp) return resolved2;
        return resolved2;
      });
      checked = result;
    } else if (value !== null) {
      checked = new ThrownGaveUp(GaveUp.Unresolved);
    } else {
      checked = TYPE_ID_ANY;
    }
    let isAlwaysStored = candidate.place === StorePlace.Instance;
    if (isAlwaysStored) {
      isAlwaysStored = set2.has(candidate.name);
    }
    const kind = candidate.kind;
    const source = candidate.source();
    const types = PositionTypes.unwritten(checked);
    const isOptional = !isAlwaysStored;
    let holds = candidate.place === StorePlace.Instance;
    if (holds) {
      holds = set3.has(candidate.name);
    }
    let holds2 = candidate.place === StorePlace.Instance;
    if (holds2) {
      holds2 = namesDefinedOnPrototype.has(candidate.name);
    }
    const place = candidate.place;
    let memberForm: MemberForm;
    if (place === StorePlace.Instance) {
      const finish = forms.lookUp(candidate.name);
      memberForm = finish !== undefined ? finish : MemberForm.default();
    } else {
      memberForm = candidate.defined;
    }
    members.push(new ClassMember(name, kind, source, types, isStatic, isOptional));
  }
}

export function computeClassOfBinding(queries: Pinned<Queries>, symbol: Sym): ClassRef | null {
  const class_ = compiledClass(queries, symbol);
  if (class_ === null) return null;
  const declarations = files(queries).declsOf(symbol);
  const hasOnlyClassMerges = listDeref<[FileId, Decl]>(declarations).every(x => canMergeWithClass(x[1]));
  const hir = checkerHir(queries.c, class_.file);
  const bound = checkerBound(queries.c, class_.file);
  const self = hir.classes[class_.class_].modifiers;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  const self2 = hir.classes[class_.class_].members;
  const fromStart = self2.start;
  const end2 = (self2.start + self2.len) >>> 0;
  const hasDecoratedConstructor = anyFrom(fromStart, end2, i => {
    const member = memberIdFrom(i);
    return hir.members[member].kind === MemberKind.Constructor && isLegacyDecoratedMember(hir, member);
  });
  const isDecorated =
    hasDecoratedConstructor ||
    anyFrom(from, end, i => {
      const modifier = modifierIdFrom(i);
      return hir.modifiers[modifier].kind.kind === ModifierKindTag.Decorator;
    });
  const isStable = bound.isStableBinding(bound.declaredSymbol({ kind: DeclKind.Class, value: class_.class_ }));
  return hasOnlyClassMerges && !isDecorated && isStable ? class_ : null;
}

function canMergeWithClass(decl: Decl): boolean {
  "use inline";
  if (decl.kind === DeclKind.Class || decl.kind === DeclKind.Interface || decl.kind === DeclKind.Module) return true;
  return false;
}

function canBeConstructorFunction(function_: Func): boolean {
  "use inline";
  const kind = function_.kind;
  if (kind === FnKind.Decl || kind === FnKind.Expr) return (function_.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) === 0;
  return false;
}

export function isPrototypeObject(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, object: ExprId): boolean {
  const object2 = fileInSkipTypeAssertions(hir, object);
  return isPrototypeProperty(hir, object2) || findPrototypeObjectHeldBy(hir, bound, object2) !== null;
}

function isStoredInto(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, value: ExprId, isPlace: (a: ExprId) => boolean): boolean {
  const parentOfExpr = bound.parentOfExpr(value);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const parent = parentOfExpr.value;
  const parent2 = exprIdSome(parent);
  if (parent2 === null) return false;
  const kind = hir.exprs[parent2].kind;
  if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
    const { target, value: stored } = kind;
    if (stored === value && isPlace(target)) return true;
  }
  return false;
}

function isWrittenAsMethod(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, written: WrittenStores, function_: FnId): boolean {
  const owner = bound.fns[function_].owner;
  if (owner.kind !== FnOwnerKind.Expr) return false;
  const expression = owner.value;
  const parentOfExpr = bound.parentOfExpr(expression);
  if (parentOfExpr.kind === ParentKind.Prop) {
    const property = parentOfExpr.value;
    const propertyKey = fileInRuntimePropertyKey(hir, property);
    const isAccessorOfDescriptor =
      propertyKey.kind === PropKeyKind.Name && (propertyKey.value === KNOWN_get || propertyKey.value === KNOWN_set);
    const literal = bound.propOwner[property];
    return (
      isAccessorOfDescriptor ||
      written.isNamedPrototypeLiteral(literal) ||
      isStoredInto(hir, bound, literal, place => isPrototypeProperty(hir, fileInSkipTypeAssertions(hir, place)))
    );
  }
  return isStoredInto(hir, bound, expression, place => {
    const key = fileInMemberKey(hir, place);
    if (key !== null) {
      const object = key[0];
      if (isPrototypeObject(hir, bound, object)) return true;
    }
    return false;
  });
}

function storeCandidates(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  index: StoreIndex,
  thisOwners: Lasting<ThisOwner[]>,
  outer: SymbolId | null,
  inner: SymbolId | null,
): StoreCandidates {
  const stores = pinned(new Vec<StoreCandidate>());
  for (const owner of thisOwners) {
    const place = owner.kind === ThisOwnerKind.Instance || owner.kind === ThisOwnerKind.Function ? StorePlace.Instance : StorePlace.Class;
    for (const item of index.thisStoresOf(owner)) {
      stores.push(
        new StoreCandidate(
          item.name,
          ObjectMemberKind.Field,
          place,
          /* store */ item.assign,
          item.value,
          item.form,
          item.isInEveryConstruction,
          item.defined,
          item.isStoredByCallee,
          item.birth,
        ),
      );
    }
  }
  const inner2 = inner !== null && outer !== inner ? inner : null;
  const all: Lasting<(u32 | null)[]> = [outer, inner2];
  const set = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  for (const part of thisOwners) {
    for (const value of index.namesDefinedOnPrototypeOf(part)) {
      if (value.isAccessor) continue;
      set.insert(value.name);
    }
  }
  const set2 = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  for (const part of all) {
    if (part === null) continue;
    for (const value of index.bindingStoresOf(part)) {
      const kind = value.kind;
      if (!(kind.kind === BindingStoreKindTag.Prototype && isGetterOrSetter(kind.value))) continue;
      set2.insert(value.name);
    }
  }
  for (const part of thisOwners) {
    for (const value of index.namesDefinedOnPrototypeOf(part)) {
      if (!value.isAccessor) continue;
      set2.insert(value.name);
    }
  }
  const isBindingStable = outer === null || bound.isStableBesideEvals(outer);
  if (isBindingStable) {
    for (const part of [outer, inner2] as const) {
      if (part === null) continue;
      for (const item of index.bindingStoresOf(part)) stores.push(bindingCandidate(item));
    }
  }
  sharedSortUnstableByKey(
    stores.all(),
    (candidate: StoreCandidate): [boolean, u32, ExprId] => [candidate.isStoredByCallee, hir.exprs[candidate.store].pos, candidate.store],
    boolAndU32AndExprIdCmpOrd2,
  );
  const boundStores = pinned(
    bound.moveInnerAssignmentsFirst(hir, stores, candidate => {
      const isOwn = candidate.place === StorePlace.Instance && !candidate.isStoredByCallee;
      return isOwn ? candidate.store : null;
    }),
  );
  for (const part of thisOwners) {
    for (const accessor of index.namesDefinedOnPrototypeOf(part)) {
      if (!accessor.isAccessor) continue;
      addStoresOfSetter(hir, index, accessor, boundStores);
    }
  }
  return new StoreCandidates(boundStores, set2, set);
}

/** The setter of a defined accessor runs in the place of the constructor's store under its name. */
function addStoresOfSetter(
  hir: Pinned<FileInInArena>,
  index: StoreIndex,
  accessor: DefinedName,
  stores: Pinned<Vec<StoreCandidate>>,
): void {
  const setter = accessor.setter;
  const all = stores.all();
  const place = positionFrom(0, all.length, i => {
    const store = all[i];
    return store.place === StorePlace.Instance && store.name === accessor.name && store.isInEveryConstruction;
  });
  if (!(setter !== null && place !== null)) return;
  const birth = hir.exprs[stores.room[place].store].pos;
  const thisStoresOf = index.thisStoresOf({ kind: ThisOwnerKind.Function, value: setter });
  const ofSetter = pinned(new Vec<StoreCandidate>());
  for (const item of thisStoresOf) {
    if (item.isStoredByCallee) continue;
    ofSetter.push(
      new StoreCandidate(
        item.name,
        ObjectMemberKind.Field,
        StorePlace.Instance,
        /* store */ item.assign,
        item.value,
        item.form,
        item.isInEveryConstruction,
        item.defined,
        /* isStoredByCallee */ false,
        item.isInEveryConstruction ? birth : 0xffffffff,
      ),
    );
  }
  stores.splice(place, place, vecOf(ofSetter.all().slice()));
}

/** `constructor(x) { this.x = x; this.y = 0; }` runs `set x(value) { this._x = value; }`: `_x` is created ahead of `y`. */
function moveStoresOfSetters(hir: Pinned<FileInInArena>, class_: ClassId, stores: Pinned<Vec<StoreCandidate>>): void {
  const self = hir.classes[class_].members;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  for (let i = from; i < end; i++) {
    const id = memberIdFrom(i);
    const member = hir.members[id];
    const memberKey = fileInRuntimeMemberKey(hir, id);
    if (memberKey.kind !== PropKeyKind.Name) continue;
    const name = memberKey.value;
    if (member.kind !== MemberKind.Setter || (member.flags & FLAGS_STATIC) !== 0) continue;
    if (!stores.all().some(x => x.place === StorePlace.Instance && x.name === name && x.isInEveryConstruction)) continue;
    const storeCandidates = stores.taken().all();
    const yes = pinned(new Vec<StoreCandidate>());
    const no = pinned(new Vec<StoreCandidate>());
    for (const storeCandidate of storeCandidates) {
      const position = hir.exprs[storeCandidate.store].pos;
      if (storeCandidate.place === StorePlace.Instance && position >= member.start && position < member.loc.end) yes.push(storeCandidate);
      else no.push(storeCandidate);
    }
    const noStoreCandidates = no.all();
    const place = positionFrom(0, noStoreCandidates.length, i2 => {
      const store = noStoreCandidates[i2];
      return store.place === StorePlace.Instance && store.name === name && store.isInEveryConstruction;
    });
    stores.add(no.all());
    const place2 = place ?? stores.length;
    stores.splice(place2, place2, vecOf(yes.all().slice()));
  }
}

function bindingCandidate(store: BindingStore): StoreCandidate {
  const storeKind = store.kind;
  let kind: ObjectMemberKind;
  let place: StorePlace;
  if (storeKind.kind === BindingStoreKindTag.Static) {
    kind = ObjectMemberKind.Field;
    place = StorePlace.Class;
  } else {
    kind = storeKind.value;
    place = StorePlace.Prototype;
  }
  return new StoreCandidate(
    store.name,
    kind,
    place,
    store.source,
    store.value,
    store.form,
    /* isInEveryConstruction */ false,
    /* defined */ MemberForm.default(),
    /* isStoredByCallee */ false,
    /* birth */ 0xffffffff,
  );
}

function formsOfInstanceFields(stores: Lasting<StoreCandidate[]>): HashMap<SemaAtom, MemberForm, typeof OfU32> {
  const forms = pinned(HashMap.default2<SemaAtom, MemberForm, typeof OfU32>(OfU32));
  if (stores.every(x => x.defined.equals(MemberForm.default()))) return forms.moved();
  const births = pinned(HashMap.default2<SemaAtom, u32, typeof OfU32>(OfU32));
  for (const store of stores) {
    if (store.place !== StorePlace.Instance) continue;
    const x = births.findOrInsert(store.name, 0xffffffff);
    if (store.birth < births.rows.values.room[x]) {
      births.rows.values.room[x] = store.birth;
      forms.insert(store.name, store.defined);
    } else if (births.rows.values.room[x] === 0xffffffff) {
      const default_ = store.defined;
      const one = forms.findOrInsert(store.name, default_);
      if (!forms.rows.values.room[one].equals(store.defined)) forms.rows.values.room[one] = MemberForm.default();
    }
  }
  return forms.moved();
}

function findStoredValue(
  stores: Lasting<StoreCandidate[]>,
  valuesStored: Gc<Ref<Pinned<HashMap<[SemaAtom, StorePlace], ExprId, typeof OfU32AndStorePlace>> | null>>,
  candidate: StoreCandidate,
): ExprId | null {
  const form = candidate.form;
  if (form === StoreForm.Plain || form === StoreForm.Logical) return exprIdSome(candidate.value);
  if (valuesStored.value === null) {
    const firstOfEach = pinned(HashMap.default2<[SemaAtom, StorePlace], ExprId, typeof OfU32AndStorePlace>(OfU32AndStorePlace));
    for (const other of stores) {
      if (other.form !== StoreForm.Compound) {
        const default_ = other.value;
        firstOfEach.findOrInsert([other.name, other.place], default_);
      }
    }
    valuesStored.value = firstOfEach;
  }
  const firstOfEach = valuesStored.value;
  const { name: k, place: k2 } = candidate;
  return firstOfEach.get([k, k2]);
}

function isGetterOrSetter(kind: ObjectMemberKind): boolean {
  "use inline";
  if (kind === ObjectMemberKind.Getter || kind === ObjectMemberKind.Setter) return true;
  return false;
}
