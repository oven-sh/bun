"use on demand";
"use among threads";
import { concat, stripPrefix, stripSuffixBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, startsWith } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, mappedList, pinned, roomy } from "../../../../rust/vec.ts";
import { letters, subarray, u64 } from "dough";
import {
  AliasTargetKind,
  CHECK_FLAGS_CONTAINS_PRIVATE,
  CHECK_FLAGS_CONTAINS_PROTECTED,
  CHECK_FLAGS_HAS_LITERAL_TYPE,
  CHECK_FLAGS_HAS_NON_UNIFORM_TYPE,
  CHECK_FLAGS_INSTANTIATED,
  CHECK_FLAGS_MAPPED,
  CHECK_FLAGS_READONLY,
  CHECK_FLAGS_READ_PARTIAL,
  CHECK_FLAGS_REVERSE_MAPPED,
  CHECK_FLAGS_STRIP_OPTIONAL,
  CHECK_FLAGS_SYNTHETIC_METHOD,
  CHECK_FLAGS_SYNTHETIC_PROPERTY,
  CHECK_FLAGS_WRITE_PARTIAL,
  NodeRef,
  SYMBOL_FLAGS_CLASS,
  SYMBOL_FLAGS_FUNCTION,
  SYMBOL_FLAGS_FUNCTION_SCOPED_VARIABLE,
  SYMBOL_FLAGS_METHOD,
  SYMBOL_FLAGS_OBJECT_LITERAL,
  SYMBOL_FLAGS_OPTIONAL,
  SYMBOL_FLAGS_PROPERTY,
  SYMBOL_FLAGS_PROTOTYPE,
  SYMBOL_FLAGS_SIGNATURE,
  SYMBOL_FLAGS_TRANSIENT,
  SYMBOL_FLAGS_TYPE_ALIAS,
  SYMBOL_FLAGS_TYPE_LITERAL,
  SignatureInfo,
  SymbolInfo,
  SymbolOp,
  SymbolTable,
  TypePredicateData,
  TypePredicateKind,
  instantiationOfMember,
  propertyOfAlias,
  resolveAlias,
  servicesIndexInfosOfType,
  symbolFlagsFrom,
  typeOfParam,
  typeOfSymbol,
  typeOfThisParameter,
} from "../../../ahead.ts";
import { partsHashOne, u32Hash } from "../../../common/answers.ts";
import type { OfFileIdAndExprId, OfTypeOpAndU32, OfU32AndVocabularySignatureKind } from "../../../common/manuals.ts";
import { alloc } from "../../../model/alloc/mimalloc-arena.ts";
import { type FxHasher } from "../../../model/rustc-hash.ts";
import type { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import {
  ATOM_NONE,
  PRIVATE_NAME_PREFIX,
  type SemaAtom,
  anonymous_function,
  atomIsSome,
  call_signature,
  computed,
  construct_signature,
  constructor_declaration,
  index_signature,
  missing,
  object_literal,
  prototype,
  type_literal,
  writtenName,
} from "../../atom.ts";
import {
  type Decl,
  DeclKind,
  type OfBindDecl,
  SYM_FLAGS_ACCESSOR,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_CLASS_MEMBER,
  SYM_FLAGS_MERGED,
  SYM_FLAGS_METHOD,
  SYM_FLAGS_MODULE,
  SYM_FLAGS_TRANSIENT,
  type SymbolId,
  getValueOfDecl,
  symbolIdSome,
} from "../../bind/index.ts";
import {
  declaredType,
  defaultConstructBaseSig,
  sigDecl,
  sigParams,
  sigPredicate,
  sigReturn,
  sigThisParameter,
  sigTypeParams,
} from "../decl.ts";
import type { Checker } from "../flow.ts";
import { atoms, checkerHir, checkerTypes, removeMissingType } from "../index.ts";
import { compose, instantiate } from "../instantiate.ts";
import { declarationsOfMember } from "../late-bound.ts";
import { mapperOfProp } from "../mapped.ts";
import { reducedApparentTypeAsObject } from "../relate.ts";
import { MANY, type ManyChildren, servicesList, servicesList2, servicesValid } from "../services.ts";
import { servicesSymbolAtLocation } from "./symbol-at-location.ts";
import { servicesTypeAtLocation } from "./type-at-location.ts";
import type { OfNodeRef, SignatureKind, SymbolFlags, SymbolRef, TypeFlags, TypeOp } from "./vocabulary.ts";
import {
  checkerMembers,
  declarationsOfProperty,
  declaredMemberName,
  flagsOfProperty,
  getPropertyOfType,
  isMemberSymbol,
  typeOfProp,
  typeOfPropertyOfType,
  valueDeclarationOfProp,
  valueDeclarationOfProperty,
} from "../shape.ts";
import {
  type ExprId,
  FLAGS_ABSTRACT,
  FLAGS_OPTIONAL,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_READONLY,
  type Flags,
  type FnId,
  type MemberId,
  ModuleNameKind,
  type ParamId,
  type PropId,
  type PropKind,
  exprIdIsSome,
} from "../../hir.ts";
import { Kind, type Node, type OfSemaNodeNode, declToNode, fnIdToNode, paramIdToNode } from "../../node.ts";
import type { FileId, Sym } from "../../program.ts";
import {
  MAPPER_ID_IDENTITY,
  type MapperId,
  type OfSigId,
  OfTypesProp,
  type OfTypesTypeId,
  PROP_FLAGS_ABSTRACT,
  PROP_FLAGS_ACCESSOR,
  PROP_FLAGS_HAS_LITERAL_TYPE,
  PROP_FLAGS_HAS_NON_UNIFORM_TYPE,
  PROP_FLAGS_METHOD,
  PROP_FLAGS_OPTIONAL,
  PROP_FLAGS_PRIVATE,
  PROP_FLAGS_PROTECTED,
  PROP_FLAGS_READONLY,
  PROP_FLAGS_READ_PARTIAL,
  PROP_FLAGS_WRITE_PARTIAL,
  Prop,
  type PropFlags,
  type PropSource,
  PropSourceKind,
  type SigId,
  type SigParam,
  TYPE_ID_BLANK,
  TYPE_ID_ERROR,
  type TypeId,
  equalsPropSource,
  propSourceHash_729,
} from "../../types.ts";
import { listDeref } from "../../util.ts";

const FLAGS_OF_LITERAL_MEMBER_TABLE: Inline<Lasting<u32[]>, 6> = [4, 4, 4, 8192, 32768, 65536];

function equalsKey(key: Key, key2: Key): boolean {
  switch (key.kind) {
    case KeyKind.Symbol:
      return key2.kind === KeyKind.Symbol && key.value.equals(key2.value);
    case KeyKind.Instantiated:
      return key2.kind === KeyKind.Instantiated && key.first.equals(key2.first) && key.second === key2.second;
    case KeyKind.Property:
      return (
        key2.kind === KeyKind.Property && equalsPropSource(key.first, key2.first) && key.second === key2.second && key.third === key2.third
      );
    case KeyKind.Index:
      return (
        key2.kind === KeyKind.Index && key.first === key2.first && key.second[0] === key2.second[0] && key.second[1] === key2.second[1]
      );
    case KeyKind.ThisParameter:
      return key2.kind === KeyKind.ThisParameter && key.first === key2.first && key.second === key2.second;
    case KeyKind.Anonymous:
      return key2.kind === KeyKind.Anonymous && key.first === key2.first && key.second === key2.second;
    case KeyKind.LiteralMember:
      return key2.kind === KeyKind.LiteralMember && key.first === key2.first && key.second === key2.second;
    case KeyKind.Parameter:
      return key2.kind === KeyKind.Parameter && key.first === key2.first && key.second === key2.second;
    case KeyKind.Prototype:
      return key2.kind === KeyKind.Prototype && key.value.equals(key2.value);
    case KeyKind.SyntheticDefault:
      return key2.kind === KeyKind.SyntheticDefault && key.value.equals(key2.value);
    case KeyKind.Undeclared:
      return key2.kind === KeyKind.Undeclared && key.value === key2.value;
    case KeyKind.Unique:
      return key2.kind === KeyKind.Unique && key.value === key2.value;
  }
}

function keyEq(self: Key, other: Key): boolean {
  return equalsKey(self, other);
}

function keyHash_7(self: Key, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case KeyKind.Symbol:
      self.value.hash2(state);
      return;
    case KeyKind.Instantiated: {
      const { first: self0, second: self1 } = self;
      self0.hash2(state);
      u32Hash(self1, state);
      return;
    }
    case KeyKind.Property: {
      const { first: self0, second: self1, third: self2 } = self;
      propSourceHash_729(self0, state);
      u32Hash(self1, state);
      u32Hash(self2, state);
      return;
    }
    case KeyKind.Index: {
      const { first: self0, second: self1 } = self;
      u32Hash(self0, state);
      u32Hash(self1[0], state);
      u32Hash(self1[1], state);
      return;
    }
    case KeyKind.ThisParameter: {
      const { first: self0, second: self1 } = self;
      u32Hash(self0, state);
      u32Hash(self1, state);
      return;
    }
    case KeyKind.Anonymous: {
      const { first: self0, second: self1 } = self;
      u32Hash(self0, state);
      u32Hash(self1, state);
      return;
    }
    case KeyKind.LiteralMember: {
      const { first: self0, second: self1 } = self;
      u32Hash(self0, state);
      u32Hash(self1, state);
      return;
    }
    case KeyKind.Parameter: {
      const { first: self0, second: self1 } = self;
      u32Hash(self0, state);
      state.writeU32(self1);
      return;
    }
    case KeyKind.Prototype:
      self.value.hash2(state);
      return;
    case KeyKind.SyntheticDefault:
      self.value.hash2(state);
      return;
    case KeyKind.Undeclared: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case KeyKind.Unique: {
      const self0 = self.value;
      state.writeU32(self0);
      return;
    }
  }
}

/** A symbol's identity. */
export const enum KeyKind {
  /** `getMergedSymbol` of a binder symbol. */
  Symbol,
  /** The copy `instantiateSymbol` makes of this member for this type's member table. */
  Instantiated,
  /** A property without a binder symbol, as read with this mapper. */
  Property,
  /** `IndexInfo.indexSymbol` of this type's index signature. */
  Index,
  /** `signature.thisParameter` of this function. */
  ThisParameter,
  /** `__object`, `__type`, `__function`: the symbol that only this node declares. */
  Anonymous,
  /**
   * The symbol this object literal member declares. The property of the literal's type is a
   * different symbol, created by `checkObjectLiteral`.
   */
  LiteralMember,
  /** `signature.parameters[index]` */
  Parameter,
  /** This class's `prototype`. */
  Prototype,
  /** The `default` that `createDefaultPropertyWrapperForModule` creates for this module. */
  SyntheticDefault,
  /**
   * A symbol without declarations, identified by its name: `arguments`, `require`, a type name
   * that doesn't resolve.
   */
  Undeclared,
  /** A symbol that's equal only to itself. */
  Unique,
}
export type Key =
  | { readonly kind: KeyKind.Symbol; readonly value: Sym }
  | { readonly kind: KeyKind.Instantiated; readonly first: Sym; readonly second: TypeId }
  | { readonly kind: KeyKind.Property; readonly first: PropSource; readonly second: SemaAtom; readonly third: MapperId }
  | { readonly kind: KeyKind.Index; readonly first: TypeId; readonly second: [FileId, MemberId] }
  | { readonly kind: KeyKind.ThisParameter; readonly first: FileId; readonly second: FnId }
  | { readonly kind: KeyKind.Anonymous; readonly first: FileId; readonly second: Node }
  | { readonly kind: KeyKind.LiteralMember; readonly first: FileId; readonly second: PropId }
  | { readonly kind: KeyKind.Parameter; readonly first: SigId; readonly second: u32 }
  | { readonly kind: KeyKind.Prototype; readonly value: Sym }
  | { readonly kind: KeyKind.SyntheticDefault; readonly value: Sym }
  | { readonly kind: KeyKind.Undeclared; readonly value: SemaAtom }
  | { readonly kind: KeyKind.Unique; readonly value: u32 };

export class Entry implements Value {
  constructor(
    public key: Key,
    /** The property it was found as, and the mapper to read it with. */
    public prop: [Pinned<Prop>, MapperId] | null,
    /**
     * `symbol.name` where it differs from the key's name: for a late-bound member or a type name
     * that doesn't resolve.
     */
    public name: SemaAtom,
    /** Cached results of `symbolInfo` and `declarations`. */
    public info: SymbolInfo | null,
    public declarations: Lasting<NodeRef[]> | null,
  ) {}

  moved(): Entry {
    return new Entry(this.key, this.prop, this.name, this.info, this.declarations);
  }

  become(this: Pinned<Entry>, other: Entry): void {
    this.key = other.key;
    this.prop = other.prop;
    this.name = other.name;
    this.info = other.info;
    this.declarations = other.declarations;
  }
}

/** `removeFileExtension` */
function removeFileExtension(path: Bytes): Bytes {
  let found: Bytes | null = null;
  for (const item of EXTENSIONS_TO_REMOVE) {
    const rest = stripSuffixBytes(path, item);
    if (rest !== null) {
      found = rest;
      break;
    }
  }
  return found ?? path;
}

const EXTENSIONS_TO_REMOVE: Lasting<Bytes[]> = [
  letters(".d.ts"),
  letters(".d.mts"),
  letters(".d.cts"),
  letters(".mjs"),
  letters(".mts"),
  letters(".cjs"),
  letters(".cts"),
  letters(".ts"),
  letters(".js"),
  letters(".tsx"),
  letters(".jsx"),
  letters(".json"),
];

function flagsOfLiteralMember(kind: PropKind): SymbolFlags {
  return FLAGS_OF_LITERAL_MEMBER_TABLE[kind];
}

export class Services implements Value {
  constructor(
    readonly c: Checker,
    readonly file: FileId,
    readonly symbols: Inline<Pinned<Records<Entry>>>,
    readonly symbolIds: Inline<Pinned<HashMap<Key, SymbolRef, typeof OfSymbolsKey>>>,
    /** Cached results of `propertiesOfType` and `signatureInfo`. */
    readonly properties: Inline<Pinned<HashMap<TypeId, Lasting<SymbolRef[]>, typeof OfTypesTypeId>>>,
    readonly signatures: Inline<Pinned<HashMap<SigId, SignatureInfo, typeof OfSigId>>>,
    /**
     * Cached results of `typeAtLocation`. Many rules query the same node, and some query one node from each of its
     * many children.
     */
    readonly typesAt: Inline<Pinned<HashMap<NodeRef, TypeId, typeof OfNodeRef>>>,
    /**
     * Cached results of `typeOp` for unions and intersections with many constituents, which it
     * iterates over.
     */
    readonly opsOnMany: Inline<Pinned<HashMap<[TypeOp, TypeId], TypeId | null, typeof OfTypeOpAndU32>>>,
    /** Cached results of `flagsOfConstituents` for unions with many constituents. */
    readonly flagsOfMany: Inline<Pinned<HashMap<TypeId, TypeFlags, typeof OfTypesTypeId>>>,
    /**
     * Cached results of `signaturesOfType` for types with many signatures. A new list for every call of a heavily
     * overloaded function would take memory proportional to calls times overloads.
     */
    readonly manySignatures: Inline<Pinned<HashMap<[TypeId, SignatureKind], Lasting<SigId[]>, typeof OfU32AndVocabularySignatureKind>>>,
    /** The contextual types of object and array literals with many properties or elements. */
    readonly expectedOfMany: Inline<Pinned<HashMap<[FileId, ExprId], TypeId, typeof OfFileIdAndExprId>>>,
    /**
     * Cached results of `nodeChildren` for nodes with many children. A new list each time a class member requests the
     * heritage clauses would take memory quadratic in the number of members.
     */
    readonly children: Inline<Pinned<HashMap<NodeRef, Lasting<Node[]>, typeof OfNodeRef>>>,
    /** Cached results of `all_super_type_nodes`. */
    readonly superTypeNodes: Inline<Pinned<HashMap<NodeRef, Lasting<Node[]>, typeof OfNodeRef>>>,
    /** The nodes of `file` with many children that `nameAt` has visited. `null` if the children aren't sorted. */
    readonly manyChildren: Inline<Pinned<HashMap<Node, ManyChildren | null, typeof OfSemaNodeNode>>>,
    /** `Checker.symbolsOfDeclarations` of `file`. */
    public symbolsOfDeclarations: Pinned<HashMap<Decl, SymbolId, typeof OfBindDecl>> | null,
    readonly readLibrary: ((a: Bytes, b: (a: Bytes) => void) => void) | null,
    /**
     * The checker's list, restored on drop so that queries don't change it for the files the task
     * checks next.
     */
    readonly flowAnalysisWasDisabled: Inline<Pinned<Vec<FileId>>>,
  ) {}

  internSymbol(this: Pinned<Services>, key: Key, prop: [Pinned<Prop>, MapperId] | null): SymbolRef {
    const equalsSymbolsKey2 = this.symbolIds.lookUp(key);
    if (equalsSymbolsKey2 !== undefined) {
      const id = equalsSymbolsKey2;
      if (id < this.symbols.length) {
        const entry = this.symbols.room[id];
        if (entry.prop === null) {
          entry.prop = prop;
          entry.info = null;
        }
      }
      return id;
    }
    const id = this.symbols.length;
    this.symbols.push(new Entry(key, prop, /* name */ ATOM_NONE, /* info */ null, /* declarations */ null));
    this.symbolIds.insertVec(key, id);
    return id;
  }

  /** The ref for `symbol`, or for the symbol it's merged into. */
  symbol(this: Pinned<Services>, symbol: Sym): SymbolRef {
    "use inline";
    const symbol2 = this.c.files.canonical(symbol);
    return this.internSymbol({ kind: KeyKind.Symbol, value: symbol2 }, null);
  }

  /** `internSymbol`, then sets the symbol's name to `name`. */
  namedSymbol(this: Pinned<Services>, key: Key, name: SemaAtom): SymbolRef {
    "use inline";
    const id = this.internSymbol(key, null);
    if (id < this.symbols.length) {
      const entry = this.symbols.room[id];
      entry.name = name;
      entry.info = null;
    }
    return id;
  }

  uniqueSymbol(this: Pinned<Services>): SymbolRef {
    "use inline";
    const key: Key = { kind: KeyKind.Unique, value: this.symbols.length };
    return this.internSymbol(key, null);
  }

  /** The ref for property `prop`. `mapper` is the mapper it was found with. */
  symbolOfProp(this: Pinned<Services>, prop: Pinned<Prop>, mapper: MapperId): SymbolRef {
    const source = prop.source;
    let key: Key;
    if (source.kind === PropSourceKind.Symbol) {
      const symbol = source.value;
      const symbol2 = this.c.files.canonical(symbol);
      const composed = compose(this.c, prop.mapper, mapper);
      const instantiation = instantiationOfMember(this.c, symbol2, composed);
      if (instantiation !== null) key = { kind: KeyKind.Instantiated, first: symbol2, second: instantiation };
      else key = { kind: KeyKind.Symbol, value: symbol2 };
    } else {
      const own = mapperOfProp(this.c, prop);
      key = { kind: KeyKind.Property, first: source, second: prop.name, third: compose(this.c, own, mapper) };
    }
    return this.internSymbol(key, [prop, mapper]);
  }

  entry(this: Pinned<Services>, symbol: SymbolRef): [Key, [Pinned<Prop>, MapperId] | null] | null {
    "use inline";
    if (symbol < this.symbols.length) {
      const entry = this.symbols.room[symbol];
      return [entry.key, entry.prop];
    }
    return null;
  }

  /** The binder symbol, if `symbol` is one. */
  symOf(this: Pinned<Services>, symbol: SymbolRef): Sym | null {
    const entry = this.entry(symbol);
    if (entry === null) return null;
    const key = entry[0];
    if (key.kind === KeyKind.Symbol || key.kind === KeyKind.Instantiated) {
      const keySymbol = key.kind === KeyKind.Symbol ? key.value : key.kind === KeyKind.Instantiated ? key.first : unreachable();
      return keySymbol;
    }
    return null;
  }

  /** `symbol` as a property, synthesized from its declaration if it wasn't found as one. */
  propOf(this: Pinned<Services>, symbol: SymbolRef): [Pinned<Prop>, MapperId] | null {
    const entry = this.entry(symbol);
    if (entry === null) return null;
    const [key, prop] = entry;
    if (prop !== null) return prop;
    if (key.kind !== KeyKind.Symbol) return null;
    const sym = key.value;
    if (!isMemberSymbol(this.c, sym)) return null;
    const flags = flagsOfProperty(this.c, sym);
    let propFlags: PropFlags = 0;
    if ((flags & SYM_FLAGS_METHOD) !== 0) propFlags = (propFlags | PROP_FLAGS_METHOD) >>> 0;
    if ((flags & SYM_FLAGS_ACCESSOR) !== 0) propFlags = (propFlags | PROP_FLAGS_ACCESSOR) >>> 0;
    const valueDeclaration = valueDeclarationOfProperty(this.c, sym);
    let declared: Flags;
    if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
      const file = valueDeclaration[0];
      const member = getValueOfDecl(valueDeclaration[1]);
      declared = checkerHir(this.c, file).members[member].flags;
    } else if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.ParameterProperty) {
      const file = valueDeclaration[0];
      const parameter = getValueOfDecl(valueDeclaration[1]);
      declared = checkerHir(this.c, file).params[parameter].flags;
    } else {
      declared = 0;
    }
    const all: Lasting<[u32, u32][]> = [
      [FLAGS_OPTIONAL, PROP_FLAGS_OPTIONAL],
      [FLAGS_READONLY, PROP_FLAGS_READONLY],
      [FLAGS_PRIVATE, PROP_FLAGS_PRIVATE],
      [FLAGS_PROTECTED, PROP_FLAGS_PROTECTED],
      [FLAGS_ABSTRACT, PROP_FLAGS_ABSTRACT],
    ];
    for (const [flag, propFlag] of all) if ((declared & flag) >>> 0 === flag) propFlags = (propFlags | propFlag) >>> 0;
    const prop2 = alloc<Pinned<Prop>>(
      new Prop(
        this.c.files.symbol(sym).name,
        propFlags,
        { kind: PropSourceKind.Symbol, value: sym },
        MAPPER_ID_IDENTITY,
        /* nameType */ TYPE_ID_BLANK,
      ),
    );
    if (symbol < this.symbols.length) {
      const entry = this.symbols.room[symbol];
      entry.prop = [prop2, MAPPER_ID_IDENTITY];
      entry.info = null;
    }
    return [prop2, MAPPER_ID_IDENTITY];
  }

  /** `symbol.name`, spelled the way TypeScript spells it. */
  typescriptSymbolName(this: Pinned<Services>, name: SemaAtom): Bytes {
    if (name === anonymous_function) return letters("__function");
    if (name === object_literal) return letters("__object");
    if (name === type_literal) return letters("__type");
    if (name === computed) return letters("__computed");
    if (name === missing) return letters("__missing");
    if (name === constructor_declaration) return letters("__constructor");
    if (name === call_signature) return letters("__call");
    if (name === construct_signature) return letters("__new");
    if (name === index_signature) return letters("__index");
    const bytes = atoms(this.c).bytes(name);
    // `symbolName`: `#x`
    if (startsWith(bytes, PRIVATE_NAME_PREFIX)) return writtenName(bytes);
    if (bytes.length >= 1 && bytes[0] === 254) {
      const rest = cut(bytes, 1);
      return servicesList2(this, concat(letters("__"), rest).bytes());
    }
    return bytes;
  }

  symbolInfo(this: Pinned<Services>, symbol: SymbolRef): SymbolInfo {
    const known = symbol < this.symbols.length ? this.symbols.room[symbol].info : null;
    if (known !== null) return known;
    const info = this.symbolInfoUncached(symbol);
    if (symbol < this.symbols.length) {
      const entry = this.symbols.room[symbol];
      entry.info = info;
    }
    return info;
  }

  symbolInfoUncached(this: Pinned<Services>, symbol: SymbolRef): SymbolInfo {
    let info: SymbolInfo = new SymbolInfo(NOTHING, 0, 0);
    const entry = this.entry(symbol);
    if (entry === null) return info;
    const [key, prop] = entry;
    matched: {
      let sym: Sym;
      switch (key.kind) {
        case KeyKind.Symbol:
          sym = key.value;
          break;
        case KeyKind.Instantiated:
          sym = key.first;
          break;
        case KeyKind.Property: {
          const { first: source, second: name } = key;
          const next = name === 240 ? letters("__computed") : this.typescriptSymbolName(name);
          info = info.withName(next);
          info = info.withFlags(SYMBOL_FLAGS_PROPERTY);
          matched2: {
            switch (source.kind) {
              case PropSourceKind.Literal: {
                const { first: file, second: p } = source;
                const other = (flagsOfLiteralMember(checkerHir(this.c, file).props[p].kind) | SYMBOL_FLAGS_TRANSIENT) >>> 0;
                info = info.withFlags((info.flags | other) >>> 0);
                break matched2;
              }
              case PropSourceKind.Intersected:
                // `bindClassLikeDeclaration`
                info = info.withFlags((info.flags | SYMBOL_FLAGS_TRANSIENT) >>> 0);
                info = info.withCheckFlags((info.checkFlags | CHECK_FLAGS_SYNTHETIC_PROPERTY) >>> 0);
                break matched2;
              case PropSourceKind.Mapped: {
                const stripsOptional = source.second;
                info = info.withFlags((info.flags | SYMBOL_FLAGS_TRANSIENT) >>> 0);
                info = info.withCheckFlags((info.checkFlags | CHECK_FLAGS_MAPPED) >>> 0);
                if (stripsOptional) info = info.withCheckFlags((info.checkFlags | CHECK_FLAGS_STRIP_OPTIONAL) >>> 0);
                break matched2;
              }
              case PropSourceKind.ReverseMapped:
                info = info.withFlags((info.flags | SYMBOL_FLAGS_TRANSIENT) >>> 0);
                info = info.withCheckFlags((info.checkFlags | CHECK_FLAGS_REVERSE_MAPPED) >>> 0);
                break matched2;
              case PropSourceKind.Type:
                if (name === prototype) {
                  info = info.withFlags((info.flags | SYMBOL_FLAGS_PROTOTYPE) >>> 0);
                  break matched2;
                }
                break;
            }
            info = info.withFlags((info.flags | SYMBOL_FLAGS_TRANSIENT) >>> 0);
          }
          break matched;
        }
        case KeyKind.LiteralMember: {
          const { first: file, second: p } = key;
          const member = checkerHir(this.c, file).props[p];
          info = info.withFlags(flagsOfLiteralMember(member.kind));
          const name = declaredMemberName(this.c, file, member.key);
          const next = name !== null ? this.typescriptSymbolName(name) : letters("__computed");
          info = info.withName(next);
          break matched;
        }
        case KeyKind.Index:
          info = info.withName(letters("__index"));
          info = info.withFlags(SYMBOL_FLAGS_SIGNATURE | SYMBOL_FLAGS_TRANSIENT);
          break matched;
        case KeyKind.ThisParameter:
          info = info.withName(letters("this"));
          info = info.withFlags(SYMBOL_FLAGS_FUNCTION_SCOPED_VARIABLE);
          break matched;
        case KeyKind.Anonymous: {
          const { first: file, second: node } = key;
          let lhs: Bytes;
          let lhs2: u32;
          switch (checkerHir(this.c, file).withKind(node)) {
            case Kind.ObjectLiteralExpression:
            case Kind.JsxAttributes:
              lhs = letters("__object");
              lhs2 = SYMBOL_FLAGS_OBJECT_LITERAL;
              break;
            case Kind.ClassExpression:
              lhs = letters("__class");
              lhs2 = SYMBOL_FLAGS_CLASS;
              break;
            case Kind.FunctionExpression:
            case Kind.ArrowFunction:
              lhs = letters("__function");
              lhs2 = SYMBOL_FLAGS_FUNCTION;
              break;
            default:
              lhs = letters("__type");
              lhs2 = SYMBOL_FLAGS_TYPE_LITERAL;
          }
          info = info.withName(lhs);
          info = info.withFlags(lhs2);
          break matched;
        }
        case KeyKind.Parameter: {
          const { first: signature, second: index } = key;
          info = info.withFlags(SYMBOL_FLAGS_FUNCTION_SCOPED_VARIABLE);
          const all = listDeref<SigParam>(sigParams(this.c, signature));
          if (index < all.length) {
            const parameter = all[index];
            let bytes: Bytes;
            if (parameter.name === 240) {
              // `bindParameter`'s name for a parameter whose name is a pattern.
              bytes = servicesList2(this, bytesNear(`__${index}`));
            } else {
              const name = parameter.name;
              bytes = this.typescriptSymbolName(name);
            }
            info = info.withName(bytes);
            if (parameter.declaration === null) {
              info = info.withFlags((info.flags | SYMBOL_FLAGS_TRANSIENT) >>> 0);
              if (parameter.optional) info = info.withFlags((info.flags | SYMBOL_FLAGS_OPTIONAL) >>> 0);
            }
          }
          break matched;
        }
        case KeyKind.Prototype:
          info = info.withName(letters("prototype"));
          info = info.withFlags(SYMBOL_FLAGS_PROPERTY | SYMBOL_FLAGS_PROTOTYPE);
          break matched;
        case KeyKind.SyntheticDefault:
          info = info.withName(letters("default"));
          info = info.withFlags(SYMBOL_FLAGS_PROPERTY | SYMBOL_FLAGS_TRANSIENT);
          break matched;
        case KeyKind.Undeclared: {
          const name = key.value;
          const next = this.typescriptSymbolName(name);
          info = info.withName(next);
          break matched;
        }
        case KeyKind.Unique:
          info = info.withName(letters("__index"));
          info = info.withFlags(SYMBOL_FLAGS_SIGNATURE | SYMBOL_FLAGS_TRANSIENT);
          break matched;
      }
      const files = this.c.files;
      let atom: SemaAtom;
      done: {
        if (prop !== null) {
          const prop2 = prop[0];
          if (atomIsSome(prop2.name)) {
            // A late-bound member takes the property's name.
            atom = prop2.name;
            break done;
          }
        }
        atom = files.symbol(sym).name;
      }
      const next = this.typescriptSymbolName(atom);
      info = info.withName(next);
      const flags = prop !== null || isMemberSymbol(this.c, sym) ? flagsOfProperty(this.c, sym) : files.flags(sym);
      const next2 = symbolFlagsFrom(flags);
      info = info.withFlags(next2);
      if (sym.equals(files.prototypeSymbol)) info = info.withFlags((info.flags | SYMBOL_FLAGS_PROTOTYPE) >>> 0);
      if (key.kind === KeyKind.Instantiated) {
        info = info.withFlags((info.flags | SYMBOL_FLAGS_TRANSIENT) >>> 0);
        info = info.withCheckFlags((info.checkFlags | CHECK_FLAGS_INSTANTIATED) >>> 0);
      }
      const isLocal = sym.file === this.file && (flags & (SYM_FLAGS_MERGED | SYM_FLAGS_TRANSIENT)) === 0;
      const holds = isLocal && key.kind === KeyKind.Symbol;
      if (prop === null && this.isOptionalDeclaration(sym)) info = info.withFlags((info.flags | SYMBOL_FLAGS_OPTIONAL) >>> 0);
      if (info.name.length === 0 && (flags & SYM_FLAGS_CLASS) !== 0) info = info.withName(letters("__class"));
      // A module that's a file or is named by a string has its name in quotes.
      if ((flags & SYM_FLAGS_MODULE) !== 0) {
        const all = listDeref<[FileId, Decl]>(files.declsOf(sym));
        const fileId = all.length > 0 ? all[0] : null;
        if (fileId !== null && fileId[1].kind === DeclKind.File) {
          const file = fileId[0];
          const path = files.module(file).path.pretty;
          const path2 = removeFileExtension(path);
          info = info.withName(servicesList2(this, concat(letters('"'), path2, letters('"')).bytes()));
        } else if (fileId !== null && fileId[1].kind === DeclKind.Module) {
          const file = fileId[0];
          const module = getValueOfDecl(fileId[1]);
          const modules = checkerHir(this.c, file).modules;
          const moduleName = (modules !== null ? modules.all() : [])[module].name;
          if (moduleName.kind === ModuleNameKind.String)
            info = info.withName(servicesList2(this, concat(letters('"'), info.name, letters('"')).bytes()));
        }
      }
    }
    if (symbol < this.symbols.length && atomIsSome(this.symbols.room[symbol].name)) {
      const name = this.symbols.room[symbol].name;
      const next = this.typescriptSymbolName(name);
      info = info.withName(next);
      // `getUnresolvedSymbolForEntityName`
      if (key.kind === KeyKind.Undeclared) info = info.withFlags(SYMBOL_FLAGS_TYPE_ALIAS | SYMBOL_FLAGS_TRANSIENT);
    }
    if (prop !== null) {
      const prop2 = prop[0];
      const isDeclared2 =
        key.kind === KeyKind.Symbol ||
        key.kind === KeyKind.Instantiated ||
        key.kind === KeyKind.LiteralMember ||
        prop2.source.kind === PropSourceKind.Literal;
      if (!isDeclared2 && (prop2.flags & PROP_FLAGS_METHOD) !== 0) {
        // `createUnionOrIntersectionProperty` creates a property symbol even when the parts
        // are methods.
        if ((info.checkFlags & CHECK_FLAGS_SYNTHETIC_PROPERTY) !== 0) {
          info = info.withCheckFlags(((info.checkFlags & ~CHECK_FLAGS_SYNTHETIC_PROPERTY) | CHECK_FLAGS_SYNTHETIC_METHOD) >>> 0);
        } else {
          info = info.withFlags(((info.flags & ~SYMBOL_FLAGS_PROPERTY) | SYMBOL_FLAGS_METHOD) >>> 0);
        }
      }
      if ((prop2.flags & PROP_FLAGS_OPTIONAL) !== 0) info = info.withFlags((info.flags | SYMBOL_FLAGS_OPTIONAL) >>> 0);
      if ((info.flags & SYMBOL_FLAGS_TRANSIENT) !== 0) {
        const all: Lasting<[u32, u32][]> = [
          [PROP_FLAGS_READONLY, CHECK_FLAGS_READONLY],
          [PROP_FLAGS_READ_PARTIAL, CHECK_FLAGS_READ_PARTIAL],
          [PROP_FLAGS_WRITE_PARTIAL, CHECK_FLAGS_WRITE_PARTIAL],
          [PROP_FLAGS_HAS_NON_UNIFORM_TYPE, CHECK_FLAGS_HAS_NON_UNIFORM_TYPE],
          [PROP_FLAGS_HAS_LITERAL_TYPE, CHECK_FLAGS_HAS_LITERAL_TYPE],
          [PROP_FLAGS_PRIVATE, CHECK_FLAGS_CONTAINS_PRIVATE],
          [PROP_FLAGS_PROTECTED, CHECK_FLAGS_CONTAINS_PROTECTED],
        ];
        for (const [flag, checkFlag] of all) {
          if ((prop2.flags & flag) >>> 0 === flag) info = info.withCheckFlags((info.checkFlags | checkFlag) >>> 0);
        }
      }
    }
    return info;
  }

  /** True if the member or parameter property that declares `sym` has a `?`. */
  isOptionalDeclaration(this: Pinned<Services>, sym: Sym): boolean {
    const valueDeclaration = this.c.files.valueDeclaration(sym);
    if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
      const file = valueDeclaration[0];
      const member = getValueOfDecl(valueDeclaration[1]);
      return (checkerHir(this.c, file).members[member].flags & FLAGS_OPTIONAL) !== 0;
    }
    if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.ParameterProperty) {
      const file = valueDeclaration[0];
      const parameter = getValueOfDecl(valueDeclaration[1]);
      return (checkerHir(this.c, file).params[parameter].flags & FLAGS_OPTIONAL) !== 0;
    }
    return false;
  }

  nodeOfDeclaration(this: Pinned<Services>, given: [FileId, Decl]): NodeRef {
    const [file, decl] = given;
    return new NodeRef(file, checkerHir(this.c, file).node(decl, declToNode));
  }

  pushDeclarationsOfSym(this: Pinned<Services>, sym: Sym, out: Pinned<Vec<NodeRef>>): void {
    const files = this.c.files;
    const declarations = (files.flags(sym) & SYM_FLAGS_CLASS_MEMBER) !== 0 ? declarationsOfProperty(this.c, sym) : files.declsOf(sym);
    for (const declaration of listDeref<[FileId, Decl]>(declarations)) out.push(this.nodeOfDeclaration(declaration));
  }

  pushDeclarationsOfProp(this: Pinned<Services>, prop: Pinned<Prop>, depth: u32, out: Pinned<Vec<NodeRef>>): void {
    if (depth > 64) return;
    const source = prop.source;
    let parts: Lasting<Pinned<Prop>[]>;
    switch (source.kind) {
      case PropSourceKind.Literal: {
        const { first: file, second: property } = source;
        const declarations = declarationsOfMember(this.c, file, { kind: DeclKind.Property, value: property });
        for (const declaration of listDeref<[FileId, Decl]>(declarations)) out.push(this.nodeOfDeclaration(declaration));
        return;
      }
      case PropSourceKind.Symbol: {
        const symbol = source.value;
        this.pushDeclarationsOfSym(symbol, out);
        return;
      }
      case PropSourceKind.Intersected: {
        const parts = source.second;
        if (parts.length > MANY) {
          // `propSet` deduplicates the symbols.
          const seen = pinned(HashSet.default2<Pinned<Prop>, typeof OfTypesProp>(OfTypesProp));
          for (const part of parts) {
            if (!seen.insert(part)) continue;
            this.pushDeclarationsOfProp(part, (depth + 1) >>> 0, out);
          }
          return;
        }
        const sourceParts = source.second;
        for (let index = 0; index < sourceParts.length; index++) {
          const part = sourceParts[index];
          if (!subarray(sourceParts, 0, index).some(other => other.equals(part))) this.pushDeclarationsOfProp(part, (depth + 1) >>> 0, out);
        }
        return;
      }
      case PropSourceKind.Copy: {
        const sourceParts = source.second;
        parts = sourceParts;
        break;
      }
      case PropSourceKind.ReverseMapped: {
        const sourceParts = source.second;
        parts = sourceParts;
        break;
      }
      case PropSourceKind.Mapped:
        for (const part of prop.declaredByModifiersProperty()) this.pushDeclarationsOfProp(part, (depth + 1) >>> 0, out);
        return;
      case PropSourceKind.Type:
        return;
    }
    for (const part of parts) this.pushDeclarationsOfProp(part, (depth + 1) >>> 0, out);
  }

  declarations(this: Pinned<Services>, symbol: SymbolRef): Lasting<NodeRef[]> {
    const known = symbol < this.symbols.length ? this.symbols.room[symbol].declarations : null;
    if (known !== null) return known;
    const declarations = this.declarationsUncached(symbol);
    if (symbol < this.symbols.length) {
      const entry = this.symbols.room[symbol];
      entry.declarations = declarations;
    }
    return declarations;
  }

  declarationsUncached(this: Pinned<Services>, symbol: SymbolRef): Lasting<NodeRef[]> {
    const entry = this.entry(symbol);
    if (entry === null) return [];
    const [key, prop] = entry;
    const out = pinned(new Vec<NodeRef>(64));
    matched: {
      let sym: Sym;
      switch (key.kind) {
        case KeyKind.Symbol:
          sym = key.value;
          break;
        case KeyKind.Instantiated:
          sym = key.first;
          break;
        case KeyKind.Property:
        case KeyKind.LiteralMember:
          if (prop !== null) {
            const prop2 = prop[0];
            this.pushDeclarationsOfProp(prop2, 0, out);
          }
          break matched;
        case KeyKind.Index: {
          const file = key.second[0];
          const member = key.second[1];
          out.push(this.nodeOfDeclaration([file, { kind: DeclKind.Member, value: member }]));
          break matched;
        }
        case KeyKind.ThisParameter: {
          const { first: file, second: function_ } = key;
          const hir = checkerHir(this.c, file);
          out.push(new NodeRef(file, hir.node<ParamId>(hir.fns[function_].thisParam, paramIdToNode)));
          break matched;
        }
        case KeyKind.Anonymous: {
          const { first: file, second: node } = key;
          out.push(new NodeRef(file, node));
          break matched;
        }
        case KeyKind.Parameter: {
          const { first: signature, second: index } = key;
          const all = listDeref<SigParam>(sigParams(this.c, signature));
          const fileId = index < all.length ? all[index].declaration : null;
          if (fileId !== null) {
            const [file, parameter] = fileId;
            out.push(new NodeRef(file, checkerHir(this.c, file).node<ParamId>(parameter, paramIdToNode)));
          }
          break matched;
        }
        case KeyKind.Prototype:
        case KeyKind.SyntheticDefault:
        case KeyKind.Undeclared:
        case KeyKind.Unique:
          break matched;
      }
      this.pushDeclarationsOfSym(sym, out);
    }
    return servicesList(this, out.all());
  }

  valueDeclaration(this: Pinned<Services>, symbol: SymbolRef): NodeRef | null {
    const entry = this.entry(symbol);
    if (entry === null) return null;
    const [key, prop] = entry;
    let sym: Sym;
    switch (key.kind) {
      case KeyKind.Symbol:
        sym = key.value;
        break;
      case KeyKind.Instantiated:
        sym = key.first;
        break;
      case KeyKind.Property:
      case KeyKind.LiteralMember: {
        if (prop === null) return null;
        const declaration = valueDeclarationOfProp(this.c, prop[0]);
        if (declaration === null) return null;
        return this.nodeOfDeclaration(declaration);
      }
      case KeyKind.Index:
      case KeyKind.Prototype:
      case KeyKind.SyntheticDefault:
      case KeyKind.Undeclared:
      case KeyKind.Unique:
        return null;
      case KeyKind.ThisParameter:
      case KeyKind.Anonymous:
      case KeyKind.Parameter: {
        const all = this.declarations(symbol);
        return all.length > 0 ? all[0] : null;
      }
    }
    const declaration =
      (this.c.files.flags(sym) & SYM_FLAGS_CLASS_MEMBER) !== 0
        ? valueDeclarationOfProperty(this.c, sym)
        : this.c.files.valueDeclaration(sym);
    return declaration !== null ? this.nodeOfDeclaration(declaration) : null;
  }

  typeOfSymbol(this: Pinned<Services>, symbol: SymbolRef): TypeId {
    const entry = this.entry(symbol);
    if (entry === null) return TYPE_ID_ERROR;
    const key = entry[0];
    const propOf = this.propOf(symbol);
    if (propOf !== null) {
      const [prop, mapper] = propOf;
      return typeOfProp(this.c, prop, mapper);
    }
    switch (key.kind) {
      case KeyKind.Symbol: {
        const sym = key.value;
        return typeOfSymbol(this.c, sym);
      }
      case KeyKind.Instantiated: {
        const sym = key.first;
        return typeOfSymbol(this.c, sym);
      }
      case KeyKind.ThisParameter: {
        const { first: file, second: function_ } = key;
        return typeOfThisParameter(this.c, file, function_);
      }
      case KeyKind.Anonymous: {
        const { first: file, second: node } = key;
        return servicesTypeAtLocation(this, new NodeRef(file, node));
      }
      case KeyKind.Parameter: {
        const { first: signature, second: index } = key;
        const parameters = sigParams(this.c, signature);
        const all = listDeref<SigParam>(parameters);
        if (index >= all.length) return TYPE_ID_ERROR;
        const parameter = all[index];
        // The signature stores `getTypeOfParameter`, which adds `undefined` for an
        // initializer. The variable's type doesn't include it.
        const declaration = parameter.declaration;
        if (declaration !== null) {
          const [file, declaration2] = declaration;
          if (exprIdIsSome(checkerHir(this.c, file).params[declaration2].default_)) {
            const origin = checkerTypes(this.c).sigOrigin(signature);
            const decl = sigDecl(this.c, origin);
            const mapper = decl !== null ? decl[2] : MAPPER_ID_IDENTITY;
            const declared = typeOfParam(this.c, file, declaration2);
            return instantiate(this.c, declared, mapper);
          }
        }
        return parameter.ty;
      }
      case KeyKind.Prototype: {
        const class_ = key.value;
        return declaredType(this.c, class_);
      }
      case KeyKind.SyntheticDefault: {
        const module = key.value;
        const sym = this.c.files.moduleValue(module);
        return typeOfSymbol(this.c, sym);
      }
      case KeyKind.Index: {
        const { first: ty, second: declaration } = key;
        const infos = servicesIndexInfosOfType(this, ty);
        const node = this.nodeOfDeclaration([declaration[0], { kind: DeclKind.Member, value: declaration[1] }]);
        const result = infos.find(item => item.declaration !== null && item.declaration.equals(node)) ?? null;
        return result !== null ? result.ty : TYPE_ID_ERROR;
      }
      case KeyKind.Property:
      case KeyKind.LiteralMember:
      case KeyKind.Undeclared:
      case KeyKind.Unique:
        return TYPE_ID_ERROR;
    }
  }

  declaredTypeOfSymbol(this: Pinned<Services>, symbol: SymbolRef): TypeId {
    const sym = this.symOf(symbol);
    if (sym !== null) return declaredType(this.c, sym);
    return TYPE_ID_ERROR;
  }

  /**
   * `getTypeOfSymbolAtLocation`: if `node` is a reference to `symbol`, the narrowed type of
   * that reference. Otherwise `getNonMissingTypeOfSymbol`.
   */
  typeOfSymbolAtLocation(this: Pinned<Services>, symbol: SymbolRef, node: NodeRef): TypeId {
    const fileIn = servicesValid(this, node);
    if (fileIn !== null) {
      const [hir, at] = fileIn;
      // A property access's name represents the whole access.
      const withKind = hir.withKind(at);
      const withKind2 = hir.withKind(hir.parent(at));
      const reference =
        (withKind === Kind.Identifier || withKind === Kind.PrivateIdentifier) &&
        withKind2 === Kind.PropertyAccessExpression &&
        hir.withName(hir.parent(at)) === at
          ? hir.parent(at)
          : at;
      const withKind3 = hir.withKind(at);
      const isReference =
        (withKind3 === Kind.Identifier || withKind3 === Kind.PrivateIdentifier) &&
        hir.isExpressionNode(reference) &&
        !hir.isDeclarationName(at);
      const reference2 = new NodeRef(node.file, reference);
      if (isReference && servicesSymbolAtLocation(this, reference2) === symbol) return servicesTypeAtLocation(this, reference2);
      // The name of a declaration, which may be assigned a narrower type.
      if (hir.isDeclarationName(at) && servicesSymbolAtLocation(this, node) === symbol) return this.typeOfSymbol(symbol);
    }
    const ty = this.typeOfSymbol(symbol);
    const isOptional = (this.symbolInfo(symbol).flags & SYMBOL_FLAGS_OPTIONAL) !== 0;
    return removeMissingType(this.c, ty, isOptional);
  }

  symbolOp(this: Pinned<Services>, op: SymbolOp, symbol: SymbolRef): SymbolRef | null {
    const entry = this.entry(symbol);
    if (entry === null) return null;
    const key = entry[0];
    const files = this.c.files;
    if (op === SymbolOp.Merged) return symbol;
    if (op === SymbolOp.Aliased && key.kind === KeyKind.Symbol) {
      const sym = key.value;
      if ((files.flags(sym) & SYM_FLAGS_ALIAS) === 0) return null;
      const alias = resolveAlias(this.c, sym);
      switch (alias.kind) {
        case AliasTargetKind.Symbol: {
          const target = alias.value;
          return this.symbol(target);
        }
        case AliasTargetKind.Property: {
          const { first: owner, second: name } = alias;
          const propertyOfType = getPropertyOfType(this.c, owner, name);
          if (propertyOfType !== null) {
            const [prop, mapper] = propertyOfType;
            return this.symbolOfProp(prop, mapper);
          }
          return this.symbol(files.unknownSymbol);
        }
        case AliasTargetKind.Unknown:
          return this.symbol(files.unknownSymbol);
      }
      unreachable();
    }
    if (op === SymbolOp.ImmediateAliased && key.kind === KeyKind.Symbol) {
      const sym = key.value;
      if ((files.flags(sym) & SYM_FLAGS_ALIAS) === 0) return null;
      const target = files.aliasTarget(sym);
      if (target !== null) return this.symbol(target);
      const prop = propertyOfAlias(this.c, sym);
      if (prop === null) return null;
      return this.symbolOfProp(prop, MAPPER_ID_IDENTITY);
    }
    if (op === SymbolOp.ExportSymbol && key.kind === KeyKind.Symbol) {
      const sym = key.value;
      const exported = symbolIdSome(files.symbol(sym).exportSymbol);
      if (exported === null) return null;
      return this.symbol(files.sym(sym.file, exported));
    }
    return null;
  }

  symbolTable(this: Pinned<Services>, table: SymbolTable, symbol: SymbolRef): Lasting<SymbolRef[]> {
    const sym = this.symOf(symbol);
    if (sym === null) return [];
    const files = this.c.files;
    let symbols: Pinned<Vec<Sym>>;
    if (table === SymbolTable.ExportsOfModule) {
      const all = files.exportsOfModule(sym);
      const vec = pinned(new Vec<Sym>());
      vec.reserve(all.length);
      for (const item of all) vec.push(item[1]);
      symbols = vec;
    } else {
      const all = files.membersInTable(sym).all();
      const vec = pinned(new Vec<Sym>());
      vec.reserve(all.length);
      for (const item of all) vec.push(item[1]);
      symbols = vec;
    }
    const symbols2 = mappedList<Sym, u32>(symbols.all(), item => this.symbol(item));
    return servicesList<SymbolRef>(this, symbols2.all());
  }

  isUnknownSymbol(this: Pinned<Services>, symbol: SymbolRef): boolean {
    "use inline";
    return this.symOf(symbol)?.equals(this.c.files.unknownSymbol) === true;
  }

  propertiesOfType(this: Pinned<Services>, ty: TypeId): Lasting<SymbolRef[]> {
    const known = this.properties.lookUp(ty);
    if (known !== undefined) {
      return known;
    }
    const properties = this.propertiesOfTypeUncached(ty);
    this.properties.insertLasting(ty, properties);
    return properties;
  }

  propertiesOfTypeUncached(this: Pinned<Services>, ty: TypeId): Lasting<SymbolRef[]> {
    const ty2 = reducedApparentTypeAsObject(this.c, ty);
    const members = checkerMembers(this.c, ty2);
    if (members === null) return [];
    const shape = members.resolved.shape;
    const symbols = pinned(roomy<u32>(shape.props.length));
    for (const prop of shape.props) symbols.push(this.symbolOfProp(prop, members.mapper));
    return servicesList<SymbolRef>(this, symbols.all());
  }

  propertyOfType(this: Pinned<Services>, ty: TypeId, name: Bytes): SymbolRef | null {
    const name2 = this.propertyName(name);
    const property = getPropertyOfType(this.c, ty, name2);
    if (property === null) return null;
    const [prop, mapper] = property;
    return this.symbolOfProp(prop, mapper);
  }

  /**
   * The atom for a property name. `__@iterator` is the name of the property whose key is
   * `Symbol.iterator`. The name is interned, not looked up, because a late-bound member's name
   * doesn't exist as an atom until its type's members are resolved.
   */
  propertyName(this: Pinned<Services>, name: Bytes): SemaAtom {
    const symbol = stripPrefix(name, "__@");
    if (symbol !== null) return atoms(this.c).symbolName(symbol);
    return atoms(this.c).intern(name);
  }

  typeOfPropertyOfType(this: Pinned<Services>, ty: TypeId, name: Bytes): TypeId | null {
    "use inline";
    const name2 = this.propertyName(name);
    return typeOfPropertyOfType(this.c, ty, name2);
  }

  signatureInfo(this: Pinned<Services>, signature: SigId): SignatureInfo {
    const known = this.signatures.lookUp(signature);
    if (known !== undefined) {
      return known;
    }
    const info = this.signatureInfoUncached(signature);
    this.signatures.insert(signature, info);
    return info;
  }

  signatureInfoUncached(this: Pinned<Services>, signature: SigId): SignatureInfo {
    const parameters = sigParams(this.c, signature);
    const end = listDeref<SigParam>(parameters).length;
    const symbols = pinned(new Vec<u32>(64));
    symbols.reserve(end);
    for (let i = 0; i < end; i++) symbols.push(this.internSymbol({ kind: KeyKind.Parameter, first: signature, second: i }, null));
    const typeParameters = sigTypeParams(this.c, signature);
    // `getDefaultConstructSignatures` clones the signature of the base class.
    const origin = defaultConstructBaseSig(this.c, signature) ?? signature;
    const origin2 = checkerTypes(this.c).sigOrigin(origin);
    const decl = sigDecl(this.c, origin2);
    const declaration = decl !== null ? new NodeRef(decl[0], checkerHir(this.c, decl[0]).node<FnId>(decl[1], fnIdToNode)) : null;
    const thisParameter = sigThisParameter(this.c, signature);
    let thisParameter2: SymbolRef | null;
    if (thisParameter !== null) {
      const f = ([, declaring]: [TypeId, SigId]): SymbolRef | null => {
        const origin3 = checkerTypes(this.c).sigOrigin(declaring);
        const decl = sigDecl(this.c, origin3);
        if (decl === null) return null;
        const [file, function_] = decl;
        return this.internSymbol({ kind: KeyKind.ThisParameter, first: file, second: function_ }, null);
      };
      thisParameter2 = f(thisParameter);
    } else {
      thisParameter2 = null;
    }
    return new SignatureInfo(
      /* parameters */ servicesList<SymbolRef>(this, symbols.all()),
      servicesList(this, listDeref(typeParameters)),
      thisParameter2,
      declaration,
    );
  }

  returnTypeOfSignature(this: Pinned<Services>, signature: SigId): TypeId {
    return sigReturn(this.c, signature);
  }

  typePredicateOfSignature(this: Pinned<Services>, signature: SigId): TypePredicateData | null {
    const predicate = sigPredicate(this.c, signature);
    if (predicate === null) return null;
    const param = predicate.param;
    const kind =
      param === null && !predicate.asserts
        ? TypePredicateKind.This
        : param === null && predicate.asserts
          ? TypePredicateKind.AssertsThis
          : param !== null && !predicate.asserts
            ? TypePredicateKind.Identifier
            : TypePredicateKind.AssertsIdentifier;
    atoms(this.c).bytes(predicate.name);
    const predicateParam = predicate.param;
    return new TypePredicateData(
      kind,
      predicateParam !== null ? (predicateParam <= 0xffffffff ? predicateParam : null) : null,
      predicate.ty,
    );
  }
}

export class OfSymbolsKey {
  static hashOne(self: Key): u64 {
    "use inline";
    return partsHashOne<Key>(self, keyHash_7);
  }

  static eq(self: Key, other: Key): boolean {
    "use inline";
    return keyEq(self, other);
  }
}
