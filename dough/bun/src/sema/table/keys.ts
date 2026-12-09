"use on demand";
"use among threads";
import { bitOf } from "dough";
import { isSameList } from "../../../rust/vec.ts";
import { boxTypesTypeIdsHash, optionSymAndBoxTypesTypeIdsEq, optionSymAndBoxTypesTypeIdsHash } from "../../common/answers.ts";
import type { FxHasher } from "../../model/rustc-hash.ts";
import type { SemaAtom } from "../atom.ts";
import type { TypeNodeId } from "../hir.ts";
import { isLocalNumber } from "../local.ts";
import type { Node } from "../node.ts";
import type { FileId, Sym } from "../program.ts";
import { Kind, MAPPER_ID_IDENTITY, type MapperId, type OwnStore, type TypeId } from "../types.ts";
import { type UtilWindow, windowOfFileIndex, windowOfMapper, windowOfType } from "../util.ts";

// The keys of `ByKey`.

export class FileKey {
  static eq(key: FileId, other: FileId): boolean {
    return key === other;
  }

  static clone(key: FileId): FileId {
    return key;
  }

  static hash(key: FileId, state: Pinned<FxHasher>): void {
    state.writeU32(key);
  }

  static window(key: FileId): UtilWindow {
    return windowOfFileIndex(key, 0);
  }

  static isLocal(key: FileId): boolean {
    return false;
  }

  static isBound(key: FileId, own: Pinned<OwnStore>): boolean {
    return own.isFileBound(key);
  }

  static isOfVisitedFile(key: FileId, own: Pinned<OwnStore>): boolean {
    return own.hasVisited(key);
  }
}

export class SymbolKey {
  static eq(key: Sym, other: Sym): boolean {
    return key.equals(other);
  }

  static clone(key: Sym): Sym {
    return key;
  }

  static hash(key: Sym, state: Pinned<FxHasher>): void {
    state.writeU32(key.file);
    state.writeU32(key.id);
  }

  static window(key: Sym): UtilWindow {
    return windowOfFileIndex(key.file, key.id);
  }

  static isLocal(key: Sym): boolean {
    return false;
  }

  static isBound(key: Sym, own: Pinned<OwnStore>): boolean {
    return own.isFileBound(key.file);
  }

  static isOfVisitedFile(key: Sym, own: Pinned<OwnStore>): boolean {
    return own.hasVisited(key.file);
  }
}

export class SymbolAndMapperKey {
  static eq(key: [Sym, MapperId], other: [Sym, MapperId]): boolean {
    return key[0].equals(other[0]) && key[1] === other[1];
  }

  static clone(key: [Sym, MapperId]): [Sym, MapperId] {
    return key;
  }

  static hash(key: [Sym, MapperId], state: Pinned<FxHasher>): void {
    SymbolKey.hash(key[0], state);
    state.writeU32(key[1]);
  }

  static window(key: [Sym, MapperId]): UtilWindow {
    return key[1] === MAPPER_ID_IDENTITY ? SymbolKey.window(key[0]) : windowOfMapper(key[1]);
  }

  static isLocal(key: [Sym, MapperId]): boolean {
    return isLocalNumber(key[1]);
  }

  static isBound(key: [Sym, MapperId], own: Pinned<OwnStore>): boolean {
    return own.hasUnimportedFiles() && (own.isFileBound(key[0].file) || own.isMapperBound(key[1]));
  }

  static isOfVisitedFile(key: [Sym, MapperId], own: Pinned<OwnStore>): boolean {
    return own.hasVisited(key[0].file) || own.isOfVisitedFile(Kind.Mapper, key[1]);
  }
}

class PairKey {
  static eq(key: [u32, u32], other: [u32, u32]): boolean {
    return key[0] === other[0] && key[1] === other[1];
  }

  static clone(key: [u32, u32]): [u32, u32] {
    return key;
  }

  static hash(key: [u32, u32], state: Pinned<FxHasher>): void {
    state.writeU32(key[0]);
    state.writeU32(key[1]);
  }
}

class FileAndIndexKey extends PairKey {
  static isLocal(key: [FileId, u32]): boolean {
    return false;
  }

  static isBound(key: [FileId, u32], own: Pinned<OwnStore>): boolean {
    return own.isFileBound(key[0]);
  }

  static isOfVisitedFile(key: [FileId, u32], own: Pinned<OwnStore>): boolean {
    return own.hasVisited(key[0]);
  }
}

export class NodeKey extends FileAndIndexKey {
  static window(key: [FileId, Node]): UtilWindow {
    return windowOfFileIndex(key[0], 0);
  }
}

export class TypeNodeKey extends FileAndIndexKey {
  static window(key: [FileId, TypeNodeId]): UtilWindow {
    return windowOfFileIndex(key[0], key[1]);
  }
}

class TwoIdsKey extends PairKey {
  static isLocal(key: [u32, u32]): boolean {
    return isLocalNumber(key[0] | key[1]);
  }
}

export class TypeAndAtomKey extends TwoIdsKey {
  static window(key: [TypeId, SemaAtom]): UtilWindow {
    return windowOfType(key[0]);
  }

  static isBound(key: [TypeId, SemaAtom], own: Pinned<OwnStore>): boolean {
    return own.hasUnimportedFiles() && own.isTypeBound(key[0]);
  }

  static isOfVisitedFile(key: [TypeId, SemaAtom], own: Pinned<OwnStore>): boolean {
    return own.isOfVisitedFile(Kind.Type, key[0]);
  }
}

export class TypeAndMapperKey extends TwoIdsKey {
  static window(key: [TypeId, MapperId]): UtilWindow {
    return windowOfMapper(key[1]);
  }

  static isBound(key: [TypeId, MapperId], own: Pinned<OwnStore>): boolean {
    return own.hasUnimportedFiles() && (own.isTypeBound(key[0]) || own.isMapperBound(key[1]));
  }

  static isOfVisitedFile(key: [TypeId, MapperId], own: Pinned<OwnStore>): boolean {
    return own.isOfVisitedFile(Kind.Type, key[0]) || own.isOfVisitedFile(Kind.Mapper, key[1]);
  }
}

export class TwoMappersKey extends TwoIdsKey {
  static window(key: [MapperId, MapperId]): UtilWindow {
    return windowOfMapper(Math.max(key[0], key[1]));
  }

  static isBound(key: [MapperId, MapperId], own: Pinned<OwnStore>): boolean {
    return own.hasUnimportedFiles() && (own.isMapperBound(key[0]) || own.isMapperBound(key[1]));
  }

  static isOfVisitedFile(key: [MapperId, MapperId], own: Pinned<OwnStore>): boolean {
    return own.isOfVisitedFile(Kind.Mapper, key[0]) || own.isOfVisitedFile(Kind.Mapper, key[1]);
  }
}

class TripleKey {
  static eq(key: [u32, u32, u32], other: [u32, u32, u32]): boolean {
    return key[0] === other[0] && key[1] === other[1] && key[2] === other[2];
  }

  static clone(key: [u32, u32, u32]): [u32, u32, u32] {
    return key;
  }

  static hash(key: [u32, u32, u32], state: Pinned<FxHasher>): void {
    state.writeU32(key[0]);
    state.writeU32(key[1]);
    state.writeU32(key[2]);
  }
}

export class TypeNodeAndMapperKey extends TripleKey {
  static window(key: [FileId, TypeNodeId, MapperId]): UtilWindow {
    return key[2] === MAPPER_ID_IDENTITY ? windowOfFileIndex(key[0], key[1]) : windowOfMapper(key[2]);
  }

  static isLocal(key: [FileId, TypeNodeId, MapperId]): boolean {
    return isLocalNumber(key[2]);
  }

  static isBound(key: [FileId, TypeNodeId, MapperId], own: Pinned<OwnStore>): boolean {
    return own.hasUnimportedFiles() && (own.isFileBound(key[0]) || own.isMapperBound(key[2]));
  }

  static isOfVisitedFile(key: [FileId, TypeNodeId, MapperId], own: Pinned<OwnStore>): boolean {
    return own.hasVisited(key[0]) || own.isOfVisitedFile(Kind.Mapper, key[2]);
  }
}

export class ThreeTypesKey extends TripleKey {
  static window(key: [TypeId, TypeId, TypeId]): UtilWindow {
    return windowOfType(Math.max(key[0], key[1], key[2]));
  }

  static isLocal(key: [TypeId, TypeId, TypeId]): boolean {
    return isLocalNumber(key[0] | key[1] | key[2]);
  }

  static isBound(key: [TypeId, TypeId, TypeId], own: Pinned<OwnStore>): boolean {
    return own.hasUnimportedFiles() && (own.isTypeBound(key[0]) || own.isTypeBound(key[1]) || own.isTypeBound(key[2]));
  }

  static isOfVisitedFile(key: [TypeId, TypeId, TypeId], own: Pinned<OwnStore>): boolean {
    return own.isOfVisitedFile(Kind.Type, key[0]) || own.isOfVisitedFile(Kind.Type, key[1]) || own.isOfVisitedFile(Kind.Type, key[2]);
  }
}

/** The members, `noConstraintReduction` and the alias. */
export type Intersection = [Lasting<TypeId[]>, boolean, [Sym, Lasting<TypeId[]>] | null];

function hasType(key: Intersection, test: (ty: TypeId) => boolean): boolean {
  "use inline";
  const alias = key[2];
  return key[0].some(test) || (alias !== null && alias[1].some(test));
}

export class IntersectionKey {
  static eq(key: Intersection, other: Intersection): boolean {
    return (
      isSameList<TypeId>(key[0], other[0], (x, y) => x === y) && key[1] === other[1] && optionSymAndBoxTypesTypeIdsEq(key[2], other[2])
    );
  }

  /** The lists of a key don't change. */
  static clone(key: Intersection): Intersection {
    return key;
  }

  static hash(key: Intersection, state: Pinned<FxHasher>): void {
    boxTypesTypeIdsHash(key[0], state);
    state.writeU8(bitOf(key[1]));
    optionSymAndBoxTypesTypeIdsHash(key[2], state);
  }

  static window(key: Intersection): UtilWindow {
    let youngest: TypeId = 0;
    for (const ty of key[0]) youngest = Math.max(youngest, ty);
    return windowOfType(youngest);
  }

  static isLocal(key: Intersection): boolean {
    return hasType(key, isLocalNumber);
  }

  static isBound(key: Intersection, own: Pinned<OwnStore>): boolean {
    const alias = key[2];
    return own.hasUnimportedFiles() && (hasType(key, ty => own.isTypeBound(ty)) || (alias !== null && own.isFileBound(alias[0].file)));
  }

  static isOfVisitedFile(key: Intersection, own: Pinned<OwnStore>): boolean {
    const alias = key[2];
    return hasType(key, ty => own.isOfVisitedFile(Kind.Type, ty)) || (alias !== null && own.hasVisited(alias[0].file));
  }
}
