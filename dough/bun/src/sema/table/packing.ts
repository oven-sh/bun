"use on demand";
"use among threads";
import { bitOf } from "dough";
import type { MapperId, OwnStore, SigId, TypeId } from "../types.ts";

/** A value in a cell is never 0. */
export type Packing<V> = {
  /** The bits that it needs, if several values share a cell. */
  readonly BITS: 0 | 1 | 2;
  pack(value: V): u32;
  unpack(raw: u32): V;
  /** See `Follow.isBound`. Only asked if `own.hasUnimportedFiles()`. */
  isBound(value: V, own: Pinned<OwnStore>): boolean;
};

export class AsMark {
  static get BITS(): 1 {
    return 1;
  }

  static pack(value: true): u32 {
    return 1;
  }

  static unpack(raw: u32): true {
    return true;
  }

  static isBound(value: true, own: Pinned<OwnStore>): boolean {
    return false;
  }
}

export class AsBoolean {
  static get BITS(): 2 {
    return 2;
  }

  static pack(value: boolean): u32 {
    return 1 + bitOf(value);
  }

  static unpack(raw: u32): boolean {
    return raw === 2;
  }

  static isBound(value: boolean, own: Pinned<OwnStore>): boolean {
    return false;
  }
}

/** Only for `ByKey`. */
export class AsByte {
  static isBound(value: u8, own: Pinned<OwnStore>): boolean {
    return false;
  }
}

/** Only for `ByKey`. */
export class AsIndex {
  static isBound(value: u32, own: Pinned<OwnStore>): boolean {
    return false;
  }
}

class InWholeCell {
  static get BITS(): 0 {
    return 0;
  }
}

class AsId extends InWholeCell {
  static pack(id: u32): u32 {
    return (id + 1) >>> 0;
  }

  static unpack(raw: u32): u32 {
    return (raw - 1) >>> 0;
  }
}

export class AsType extends AsId {
  static isBound(ty: TypeId, own: Pinned<OwnStore>): boolean {
    return own.isTypeBound(ty);
  }
}

export class AsMapper extends AsId {
  static isBound(mapper: MapperId, own: Pinned<OwnStore>): boolean {
    return own.isMapperBound(mapper);
  }
}

class AsMaybeId extends InWholeCell {
  static pack(id: u32 | null): u32 {
    return id !== null ? (id + 2) >>> 0 : 1;
  }

  static unpack(raw: u32): u32 | null {
    return raw !== 1 ? (raw - 2) >>> 0 : null;
  }
}

export class AsMaybeType extends AsMaybeId {
  static isBound(ty: TypeId | null, own: Pinned<OwnStore>): boolean {
    return ty !== null && own.isTypeBound(ty);
  }
}

export class AsMaybeSig extends AsMaybeId {
  static isBound(sig: SigId | null, own: Pinned<OwnStore>): boolean {
    return sig !== null && own.isSigBound(sig);
  }
}

export class AsTypeAndBoolean extends InWholeCell {
  static pack(value: [TypeId, boolean]): u32 {
    return ((AsId.pack(value[0]) << 1) | bitOf(value[1])) >>> 0;
  }

  static unpack(raw: u32): [TypeId, boolean] {
    return [AsId.unpack(raw >>> 1), (raw & 1) !== 0];
  }

  static isBound(value: [TypeId, boolean], own: Pinned<OwnStore>): boolean {
    return own.isTypeBound(value[0]);
  }
}

class AsMaybeIdAndBoolean extends InWholeCell {
  static pack(value: [u32 | null, boolean]): u32 {
    return ((AsMaybeId.pack(value[0]) << 1) | bitOf(value[1])) >>> 0;
  }

  static unpack(raw: u32): [u32 | null, boolean] {
    return [AsMaybeId.unpack(raw >>> 1), (raw & 1) !== 0];
  }
}

export class AsMaybeTypeAndBoolean extends AsMaybeIdAndBoolean {
  static isBound(value: [TypeId | null, boolean], own: Pinned<OwnStore>): boolean {
    return AsMaybeType.isBound(value[0], own);
  }
}

export class AsMaybeSigAndBoolean extends AsMaybeIdAndBoolean {
  static isBound(value: [SigId | null, boolean], own: Pinned<OwnStore>): boolean {
    return AsMaybeSig.isBound(value[0], own);
  }
}
