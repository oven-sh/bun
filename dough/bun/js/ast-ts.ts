import { isText } from "../rust/bytes.ts";
import { Ref } from "../rust/core.ts";
import { BytesMap } from "../rust/maps.ts";
import { isSameRef } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import type { Loc } from "./ast.ts";
import { EString } from "./ast-e-2.ts";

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
export class TSNamespaceScope {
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
    public argRef: SymbolRef,
    /** This is shared between all sibling namespace blocks */
    readonly exportedMembers: BytesMap<TSNamespaceMember>,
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
    readonly propertyAccesses: BytesMap<SymbolRef>,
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
    readonly loc: Loc,
    readonly data: TSMemberData,
  ) {}

  withData(data: TSMemberData): TSNamespaceMember {
    return new TSNamespaceMember(this.loc, data);
  }
}

export const enum TSMemberDataKind {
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
export type TSMemberData =
  | { readonly kind: TSMemberDataKind.Property }
  | { readonly kind: TSMemberDataKind.Namespace; readonly value: BytesMap<TSNamespaceMember> }
  | { readonly kind: TSMemberDataKind.EnumNumber; readonly value: number }
  | { readonly kind: TSMemberDataKind.EnumString; readonly value: EString }
  | { readonly kind: TSMemberDataKind.EnumProperty };

export function tSMemberDataIsEnum(tSMemberData: TSMemberData): boolean {
  if (
    tSMemberData.kind === TSMemberDataKind.EnumNumber ||
    tSMemberData.kind === TSMemberDataKind.EnumString ||
    tSMemberData.kind === TSMemberDataKind.EnumProperty
  )
    return true;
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
  | { readonly kind: MetadataKind.MIdentifier; readonly value: SymbolRef }
  | { readonly kind: MetadataKind.MDot; readonly value: Fixed<SymbolRef> };

export const METADATA_DEFAULT: Metadata = { kind: MetadataKind.MNone };

/**
 * Return the final union type if possible, or return None to continue merging.
 *
 * If the current type is MNever, MNull, or MUndefined assign the current type
 * to MNone and return None to ensure it's always replaced by the next type.
 * `load_name`: closure form of `p.load_name_from_ref` to avoid coupling Metadata to P.
 */
export function metadataFinishUnion(metadata: Ref<Metadata>, loadName: (a: SymbolRef) => View<Uint8Array>): Metadata | null {
  const it = metadata.value;
  switch (it.kind) {
    case MetadataKind.MIdentifier: {
      const r = it.value;
      if (isText(loadName(r), "Object")) return { kind: MetadataKind.MObject };
      return null;
    }
    case MetadataKind.MUnknown:
    case MetadataKind.MAny:
    case MetadataKind.MObject:
      return { kind: MetadataKind.MObject };
    case MetadataKind.MNever:
    case MetadataKind.MNull:
    case MetadataKind.MUndefined:
      metadata.value = { kind: MetadataKind.MNone };
      return null;
    default:
      return null;
  }
}

export function metadataMergeUnion(metadata: Metadata, left: Metadata): Metadata {
  if (left.kind === MetadataKind.MNone) return metadata;
  if (metadata.kind !== left.kind) {
    if (metadata.kind === MetadataKind.MNever || metadata.kind === MetadataKind.MUndefined || metadata.kind === MetadataKind.MNull) {
      metadata = left;
    } else {
      metadata = { kind: MetadataKind.MObject };
    }
    return metadata;
  }
  if (metadata.kind === MetadataKind.MIdentifier) {
    const r = metadata.value;
    const r2 = r;
    if (left.kind === MetadataKind.MIdentifier) {
      const l = left.value;
      if (!isSameRef(r2, l)) {
        metadata = { kind: MetadataKind.MObject };
        return metadata;
      }
      return metadata;
    }
    return metadata;
  }
  return metadata;
}

/**
 * Return the final intersection type if possible, or return None to continue merging.
 *
 * If the current type is MUnknown, MNull, or MUndefined assign the current type
 * to MNone and return None to ensure it's always replaced by the next type.
 */
export function metadataFinishIntersection(metadata: Ref<Metadata>, loadName: (a: SymbolRef) => View<Uint8Array>): Metadata | null {
  const it = metadata.value;
  switch (it.kind) {
    case MetadataKind.MIdentifier: {
      const r = it.value;
      if (isText(loadName(r), "Object")) return { kind: MetadataKind.MObject };
      return null;
    }
    case MetadataKind.MNever:
      return { kind: MetadataKind.MNever };
    case MetadataKind.MAny:
    case MetadataKind.MObject:
      return { kind: MetadataKind.MObject };
    case MetadataKind.MUnknown:
    case MetadataKind.MNull:
    case MetadataKind.MUndefined:
      metadata.value = { kind: MetadataKind.MNone };
      return null;
    default:
      return null;
  }
}

export function metadataMergeIntersection(metadata: Metadata, left: Metadata): Metadata {
  if (left.kind === MetadataKind.MNone) {
    if (metadata.kind === MetadataKind.MUnknown) {
      metadata = { kind: MetadataKind.MUndefined };
      return metadata;
    }
    return metadata;
  }
  if (metadata.kind !== left.kind) {
    if (metadata.kind === MetadataKind.MUnknown || metadata.kind === MetadataKind.MUndefined || metadata.kind === MetadataKind.MNull) {
      metadata = left;
    } else if (metadata.kind === MetadataKind.MNever) {
      metadata = { kind: MetadataKind.MNever };
    } else {
      metadata = { kind: MetadataKind.MObject };
    }
    return metadata;
  }
  if (metadata.kind === MetadataKind.MIdentifier) {
    const r = metadata.value;
    const r2 = r;
    if (left.kind === MetadataKind.MIdentifier) {
      const l = left.value;
      if (!isSameRef(r2, l)) {
        metadata = { kind: MetadataKind.MObject };
        return metadata;
      }
      return metadata;
    }
    return metadata;
  }
  return metadata;
}
