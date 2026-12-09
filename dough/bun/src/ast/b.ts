"use on demand";
import { unreachable } from "../../rust/core.ts";
import { refGetSymbol } from "./base.ts";
import { type Binding, Tag } from "./binding.ts";
import { type Expr, dataWriteToHasher } from "./expr.ts";
import type { AstRef, Loc } from "./index.ts";
import { type ArrayBinding, storeRefAsPtr, storeRefFromBump } from "./nodes.ts";
import type { AstSymbol } from "./symbol.ts";
import { update, writeAnyToHasher, writeAnyToHasher_WyhashBool, writeAnyToHasher_WyhashUsize } from "../bun-core/util.ts";
import { alloc } from "../model/alloc/mimalloc-arena.ts";
import type { Wyhash } from "../wyhash/index.ts";

export function getValueOfB(x: B): Pinned<Identifier> {
  switch (x.kind) {
    case BKind.BIdentifier:
      return x.value;
    default:
      unreachable();
  }
}

export function getValueOfB_2(x: B): Pinned<BArray> {
  switch (x.kind) {
    case BKind.BArray:
      return x.value;
    default:
      unreachable();
  }
}

export function getValueOfB_3(x: B): Pinned<BObject> {
  switch (x.kind) {
    case BKind.BObject:
      return x.value;
    default:
      unreachable();
  }
}

/** Data → discriminant projection. */
function bTag(self: B): Tag {
  "use inline";
  switch (self.kind) {
    case BKind.BIdentifier:
      return Tag.BIdentifier;
    case BKind.BArray:
      return Tag.BArray;
    case BKind.BObject:
      return Tag.BObject;
    case BKind.BMissing:
      return Tag.BMissing;
  }
}

/**
 * B is for Binding! Bindings are on the left side of variable
 * declarations (s_local), which is how destructuring assignments
 * are represented in memory. Consider a basic example.
 *
 * ```text
 * let hello = world;
 *     ^       ^
 *     |       E.Identifier
 *     B.Identifier
 * ```
 *
 * Bindings can be nested
 *
 * ```text
 *            B.Array
 *            | B.Identifier
 *            | |
 * let { foo: [ bar ] } = ...
 *     ----------------
 *     B.Object
 * ```
 */
export const enum BKind {
  BIdentifier,
  BArray,
  BObject,
  BMissing,
}
export type B =
  | { readonly kind: BKind.BIdentifier; readonly value: Pinned<Identifier> }
  | { readonly kind: BKind.BArray; readonly value: Pinned<BArray> }
  | { readonly kind: BKind.BObject; readonly value: Pinned<BObject> }
  | { readonly kind: BKind.BMissing; readonly value: Missing };

export function bDefault(): B {
  return { kind: BKind.BMissing, value: new Missing() };
}

export class Identifier implements Value {
  constructor(public ref: AstRef) {}

  allocIntoB(this: Pinned<Identifier>): B {
    "use inline";
    return { kind: BKind.BIdentifier, value: storeRefFromBump<Pinned<Identifier>>(alloc(this)) };
  }
}

export class Property implements Value {
  constructor(
    public flags: u8,
    public key: Expr,
    public value: Binding,
    public defaultValue: Expr | null,
  ) {}

  hasDefaultValueDefaultValue(this: Pinned<Property>): Expr | null {
    return this.defaultValue;
  }
}

export class BObject implements Value {
  constructor(
    public properties: Lasting<Pinned<Property>[]>,
    public isSingleLine: boolean,
    readonly closeBraceLoc: Loc,
  ) {}

  allocIntoB(this: Pinned<BObject>): B {
    "use inline";
    return { kind: BKind.BObject, value: storeRefFromBump<Pinned<BObject>>(alloc(this)) };
  }

  getProperties(this: Pinned<BObject>): Lasting<Pinned<Property>[]> {
    return this.properties;
  }

  propertiesMut(this: Pinned<BObject>): Lasting<Pinned<Property>[]> {
    return this.properties;
  }
}

export class BArray implements Value {
  constructor(
    public items: Lasting<Pinned<ArrayBinding>[]>,
    readonly hasSpread: boolean,
    public isSingleLine: boolean,
  ) {}

  allocIntoB(this: Pinned<BArray>): B {
    "use inline";
    return { kind: BKind.BArray, value: storeRefFromBump<Pinned<BArray>>(alloc(this)) };
  }

  getItems(this: Pinned<BArray>): Lasting<Pinned<ArrayBinding>[]> {
    return this.items;
  }

  itemsMut(this: Pinned<BArray>): Lasting<Pinned<ArrayBinding>[]> {
    return this.items;
  }
}

export class Missing implements Value {
  allocIntoB(): B {
    return { kind: BKind.BMissing, value: new Missing() };
  }
}

/**
 * This hash function is currently only used for React Fast Refresh transform.
 * This doesn't include the `isSingleLine` properties, as they only affect whitespace.
 */
export function bWriteToHasher(self: B, hasher: Pinned<Wyhash>, symbolTable: Lasting<Pinned<AstSymbol>[]>): void {
  // Each scalar is fed on its own: a tuple of them would have padding.
  switch (self.kind) {
    case BKind.BIdentifier: {
      const ref_ = storeRefAsPtr<Pinned<Identifier>>(self.value)!.ref;
      // `originalName` is an arena-owned slice valid for the
      // parser/AST arena that `symbolTable` borrows from.
      const originalName = refGetSymbol(ref_, symbolTable).originalName;
      writeAnyToHasher(hasher, bTag(self));
      writeAnyToHasher_WyhashUsize(hasher, originalName.length);
      update(hasher, originalName);
      return;
    }
    case BKind.BArray: {
      const array = self.value;
      writeAnyToHasher(hasher, bTag(self));
      writeAnyToHasher_WyhashBool(hasher, storeRefAsPtr<Pinned<BArray>>(array)!.hasSpread);
      writeAnyToHasher_WyhashUsize(hasher, storeRefAsPtr<Pinned<BArray>>(array)!.getItems().length);
      for (const item of storeRefAsPtr<Pinned<BArray>>(array)!.getItems()) {
        writeAnyToHasher_WyhashBool(hasher, item.defaultValue !== null);
        const default_ = item.defaultValue;
        if (default_ !== null) dataWriteToHasher(default_.data, hasher, symbolTable);
        bWriteToHasher(item.binding.data, hasher, symbolTable);
      }
      return;
    }
    case BKind.BObject: {
      const object = self.value;
      writeAnyToHasher(hasher, bTag(self));
      writeAnyToHasher_WyhashUsize(hasher, storeRefAsPtr<Pinned<BObject>>(object)!.getProperties().length);
      for (const property of storeRefAsPtr<Pinned<BObject>>(object)!.getProperties()) {
        writeAnyToHasher_WyhashBool(hasher, property.defaultValue !== null);
        writeAnyToHasher(hasher, property.flags);
        const default_ = property.defaultValue;
        if (default_ !== null) dataWriteToHasher(default_.data, hasher, symbolTable);
        dataWriteToHasher(property.key.data, hasher, symbolTable);
        bWriteToHasher(property.value.data, hasher, symbolTable);
      }
      return;
    }
    case BKind.BMissing:
      return;
  }
}
