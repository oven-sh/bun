"use on demand";
import { type Bytes, isText } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { u64 } from "dough";
import type { EString } from "./e.ts";
import { type AstRef, type Loc, refEql } from "./index.ts";
import type { StringArrayHashMap } from "../collections/array-hash-map.ts";

function getValueOfMetadata(metadata: Metadata): u64 {
  switch (metadata.kind) {
    case MetadataKind.MIdentifier:
      return metadata.value;
    default:
      unreachable();
  }
}

/**
 * This is for TypeScript "enum" and "namespace" blocks. Each block can
 * potentially be instantiated multiple times. The exported members of each
 * block are merged into a single namespace while the non-exported code is
 * still scoped to just within that block:
 *
 *    let x = 1;
 *    namespace Foo {
 *      let x = 2;
 *      export let y = 3;
 *    }
 *    namespace Foo {
 *      console.log(x); // 1
 *      console.log(y); // 3
 *    }
 *
 * Doing this also works inside an enum:
 *
 *    enum Foo {
 *      A = 3,
 *      B = A + 1,
 *    }
 *    enum Foo {
 *      C = A + 2,
 *    }
 *    console.log(Foo.B) // 4
 *    console.log(Foo.C) // 5
 *
 * This is a form of identifier lookup that works differently than the
 * hierarchical scope-based identifier lookup in JavaScript. Lookup now needs
 * to search sibling scopes in addition to parent scopes. This is accomplished
 * by sharing the map of exported members between all matching sibling scopes.
 */
export class TSNamespaceScope implements Value {
  constructor(
    /**
     * This is specific to this namespace block. It's the argument of the
     * immediately-invoked function expression that the namespace block is
     * compiled into:
     *
     *   var ns;
     *   (function (ns2) {
     *     ns2.x = 123;
     *   })(ns || (ns = {}));
     *
     * This variable is "ns2" in the above example. It's the symbol to use when
     * generating property accesses off of this namespace when it's in scope.
     */
    public argRef: AstRef,
    /** This is shared between all sibling namespace blocks */
    readonly exportedMembers: Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>>,
    /**
     * This is a lazily-generated map of identifiers that actually represent
     * property accesses to this namespace's properties. For example:
     *
     *   namespace x {
     *     export let y = 123
     *   }
     *   namespace x {
     *     export let z = y
     *   }
     *
     * This should be compiled into the following code:
     *
     *   var x;
     *   (function(x2) {
     *     x2.y = 123;
     *   })(x || (x = {}));
     *   (function(x3) {
     *     x3.z = x3.y;
     *   })(x || (x = {}));
     *
     * When we try to find the symbol "y", we instead return one of these lazily
     * generated proxy symbols that represent the property access "x3.y". This
     * map is unique per namespace block because "x3" is the argument symbol that
     * is specific to that particular namespace block.
     */
    readonly propertyAccesses: Inline<Pinned<StringArrayHashMap<AstRef>>>,
    /**
     * Even though enums are like namespaces and both enums and namespaces allow
     * implicit references to properties of sibling scopes, they behave like
     * separate, er, namespaces. Implicit references only work namespace-to-
     * namespace and enum-to-enum. They do not work enum-to-namespace. And I'm
     * not sure what's supposed to happen for the namespace-to-enum case because
     * the compiler crashes: https://github.com/microsoft/TypeScript/issues/46891.
     * So basically these both work:
     *
     *   enum a { b = 1 }
     *   enum a { c = b }
     *
     *   namespace x { export let y = 1 }
     *   namespace x { export let z = y }
     *
     * This doesn't work:
     *
     *   enum a { b = 1 }
     *   namespace a { export let c = b }
     *
     * And this crashes the TypeScript compiler:
     *
     *   namespace a { export let b = 1 }
     *   enum a { c = b }
     *
     * Therefore we only allow enum/enum and namespace/namespace interactions.
     */
    readonly isEnumScope: boolean,
  ) {}
}

export class TSNamespaceMember implements Value {
  constructor(
    public loc: Loc,
    public data: Data,
  ) {}
}

export const enum DataKind {
  /** "namespace ns { export let it }" */
  Property,
  /** "namespace ns { export namespace it {} }" */
  Namespace,
  /** "enum ns { it }" */
  EnumNumber,
  /** "enum ns { it = 'it' }" */
  EnumString,
  /** "enum ns { it = something() }" */
  EnumProperty,
}
export type Data =
  | { readonly kind: DataKind.Property }
  | { readonly kind: DataKind.Namespace; readonly value: Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>> }
  | { readonly kind: DataKind.EnumNumber; readonly value: number }
  | { readonly kind: DataKind.EnumString; readonly value: Pinned<EString> }
  | { readonly kind: DataKind.EnumProperty };

export function dataIsEnum(self: Data): boolean {
  "use inline";
  if (self.kind === DataKind.EnumNumber || self.kind === DataKind.EnumString || self.kind === DataKind.EnumProperty) return true;
  return false;
}

export function metadataDefault(): Metadata {
  return { kind: MetadataKind.MNone };
}

export const enum MetadataKind {
  MNone,
  MNever,
  MUnknown,
  MAny,
  MVoid,
  MNull,
  MUndefined,
  MFunction,
  MArray,
  MBoolean,
  MString,
  MObject,
  MNumber,
  MBigint,
  MSymbol,
  MPromise,
  MIdentifier,
  MDot,
}
export type Metadata =
  | { readonly kind: MetadataKind.MNone }
  | { readonly kind: MetadataKind.MNever }
  | { readonly kind: MetadataKind.MUnknown }
  | { readonly kind: MetadataKind.MAny }
  | { readonly kind: MetadataKind.MVoid }
  | { readonly kind: MetadataKind.MNull }
  | { readonly kind: MetadataKind.MUndefined }
  | { readonly kind: MetadataKind.MFunction }
  | { readonly kind: MetadataKind.MArray }
  | { readonly kind: MetadataKind.MBoolean }
  | { readonly kind: MetadataKind.MString }
  | { readonly kind: MetadataKind.MObject }
  | { readonly kind: MetadataKind.MNumber }
  | { readonly kind: MetadataKind.MBigint }
  | { readonly kind: MetadataKind.MSymbol }
  | { readonly kind: MetadataKind.MPromise }
  | { readonly kind: MetadataKind.MIdentifier; readonly value: AstRef }
  | { readonly kind: MetadataKind.MDot; readonly value: Lasting<AstRef[]> };

export const METADATA_DEFAULT: Metadata = { kind: MetadataKind.MNone };

/**
 * Return the final union type if possible, or return None to continue merging.
 *
 * If the current type is MNever, MNull, or MUndefined assign the current type
 * to MNone and return None to ensure it's always replaced by the next type.
 * `loadName`: closure form of `p.loadNameFromRef` to avoid coupling Metadata to P.
 */
export function metadataFinishUnion(self: Ref<Metadata>, loadName: (a: AstRef) => Bytes): Metadata | null {
  switch (self.value.kind) {
    case MetadataKind.MIdentifier:
      if (isText(loadName(getValueOfMetadata(self.value)), "Object")) return { kind: MetadataKind.MObject };
      return null;
    case MetadataKind.MUnknown:
    case MetadataKind.MAny:
    case MetadataKind.MObject:
      return { kind: MetadataKind.MObject };
    case MetadataKind.MNever:
    case MetadataKind.MNull:
    case MetadataKind.MUndefined:
      self.value = { kind: MetadataKind.MNone } as Metadata;
      return null;
    default:
      return null;
  }
}

export function metadataMergeUnion(self: Ref<Metadata>, left: Metadata): void {
  // always take the next value if left is MNone
  if (left.kind !== MetadataKind.MNone) {
    if (self.value.kind !== left.kind) {
      const x = self.value;
      self.value =
        x.kind === MetadataKind.MNever || x.kind === MetadataKind.MUndefined || x.kind === MetadataKind.MNull
          ? left
          : { kind: MetadataKind.MObject };
      return;
    }
    if ((self.value as Metadata).kind === MetadataKind.MIdentifier) {
      const r = getValueOfMetadata(self.value);
      if (left.kind === MetadataKind.MIdentifier && !refEql(r, left.value)) self.value = { kind: MetadataKind.MObject } as Metadata;
    }
  }
}

/**
 * Return the final intersection type if possible, or return None to continue merging.
 *
 * If the current type is MUnknown, MNull, or MUndefined assign the current type
 * to MNone and return None to ensure it's always replaced by the next type.
 */
export function metadataFinishIntersection(self: Ref<Metadata>, loadName: (a: AstRef) => Bytes): Metadata | null {
  switch (self.value.kind) {
    case MetadataKind.MIdentifier:
      if (isText(loadName(getValueOfMetadata(self.value)), "Object")) return { kind: MetadataKind.MObject };
      return null;
    case MetadataKind.MNever:
      // ensure MNever is the final type
      return { kind: MetadataKind.MNever };
    case MetadataKind.MAny:
    case MetadataKind.MObject:
      return { kind: MetadataKind.MObject };
    case MetadataKind.MUnknown:
    case MetadataKind.MNull:
    case MetadataKind.MUndefined:
      self.value = { kind: MetadataKind.MNone } as Metadata;
      return null;
    default:
      return null;
  }
}

export function metadataMergeIntersection(self: Ref<Metadata>, left: Metadata): void {
  if (left.kind !== MetadataKind.MNone) {
    if (self.value.kind !== left.kind) {
      // ensure MNever is the final type
      const x = self.value;
      self.value =
        x.kind === MetadataKind.MUnknown || x.kind === MetadataKind.MUndefined || x.kind === MetadataKind.MNull
          ? left
          : x.kind === MetadataKind.MNever
            ? { kind: MetadataKind.MNever }
            : { kind: MetadataKind.MObject };
      return;
    }
    if ((self.value as Metadata).kind === MetadataKind.MIdentifier) {
      const r = getValueOfMetadata(self.value);
      if (left.kind === MetadataKind.MIdentifier) {
        if (!refEql(r, left.value)) {
          self.value = { kind: MetadataKind.MObject } as Metadata;
          return;
        }
        return;
      }
      return;
    }
    return;
  }
  // make sure intersection of only MUnknown serializes to "undefined"
  // instead of "Object"
  if (self.value.kind === MetadataKind.MUnknown) self.value = { kind: MetadataKind.MUndefined } as Metadata;
}
