"use on demand";
"use among threads";
import { unreachable } from "../../../rust/core.ts";
import { aim } from "../../../rust/pointers.ts";
import type { SignatureLinks } from "../../model/sema/check/signature-links.ts";
import { type Predicate, deriveReturnType, deriveTypePredicate, isInstantiating, isOptionalCallSignatureOf } from "./decl.ts";
import type { Checker } from "./flow.ts";
import { QueryKind, checkerTypes, isInFlight, treesOfAnyFile } from "./index.ts";
import { deriveSettled, isMapperIdle, isTypeNodeSettled } from "./links.ts";
import type { Stored } from "./task.ts";
import { type FnId, TypeNodeKindTag, typeNodeIdIsNone, typeNodeIdIsSome } from "../hir.ts";
import type { FileId } from "../program.ts";
import { type MapperId, SigDataKind, type SigId, TYPE_ID_BLANK, type TypeId, typeIdPack, typeIdUnpack } from "../types.ts";

/** A `Packed` type, or 0 if the return type isn't cached. */
const RETURN_TYPE: usize = 0;

/**
 * 0 if the type predicate isn't cached, 1 if the signature doesn't have one, otherwise 2 + its index in
 * `SignatureLinks.typePredicates`.
 */
const TYPE_PREDICATE: usize = 1;

/** Resets it to `SignatureLinks.default()` but keeps the allocations. */
export function signatureLinksClear(self: Pinned<SignatureLinks>): void {
  "use inline";
  const { own, pages, published, typePredicates } = self;
  own.length = 0;
  pages.length = 0;
  published.length = 0;
  typePredicates.length = 0;
}

function signatureLinksCacheReturnType(self: Pinned<SignatureLinks>, sig: SigId, ty: TypeId, given: Stored): void {
  "use inline";
  const next = typeIdPack(ty);
  const to = self.cellMut(sig, RETURN_TYPE);
  aim<u32>(to, next);
}

/** Returns `null` if the type predicate isn't cached. */
function signatureLinksTypePredicate(self: Pinned<SignatureLinks>, sig: SigId): Predicate | null | undefined {
  "use inline";
  const at = self.cell(sig, TYPE_PREDICATE);
  if (at === 0) return undefined;
  if (at === 1) return null;
  return self.typePredicates.room[at - 2];
}

function signatureLinksCacheTypePredicate(self: Pinned<SignatureLinks>, sig: SigId, predicate: Predicate | null, given: Stored): void {
  "use inline";
  let raw: u32;
  if (predicate === null) {
    raw = 1;
  } else {
    self.typePredicates.push(predicate);
    raw = self.typePredicates.length + 1;
  }
  const to = self.cellMut(sig, TYPE_PREDICATE);
  aim<u32>(to, raw);
}

/** Where `deriveReturnType` reads a signature's return type from. */
const enum ReturnTypeSourceKind {
  /** `Program.resolvedReturnTypes` */
  Signature,
  /** `Program.fnReturnTypes`, instantiated with the mapper, which maps every type parameter to itself. */
  Declaration,
  /** The signature's record, or a class's declared type. Not cached. */
  Other,
}
type ReturnTypeSource =
  | { readonly kind: ReturnTypeSourceKind.Signature }
  | { readonly kind: ReturnTypeSourceKind.Declaration; readonly first: FileId; readonly second: FnId; readonly third: MapperId }
  | { readonly kind: ReturnTypeSourceKind.Other };

/** Returns `signature.resolvedReturnType` if it's cached and safe to read now. */
export function cachedReturnType(self: Checker, sig: SigId): TypeId | null {
  "use inline";
  const raw = self.signatureLinks.cell(sig, RETURN_TYPE);
  if (raw === 0 || self.indexInfosInInstantiation.length !== 0) return null;
  const returnType = typeIdUnpack(raw);
  return returnType;
}

function returnTypeSource(self: Checker, sig: SigId): ReturnTypeSource {
  const sig2 = checkerTypes(self).sig(sig);
  switch (sig2.kind) {
    case SigDataKind.Synth:
      if (sig2.value.ret === TYPE_ID_BLANK) {
        const of = sig2.value.of;
        if (of.length > 1) return { kind: ReturnTypeSourceKind.Signature };
      }
      break;
    case SigDataKind.WithReturn:
      if (sig2.ret === TYPE_ID_BLANK && isOptionalCallSignatureOf(self, sig2.sig)) return { kind: ReturnTypeSourceKind.Signature };
      break;
    case SigDataKind.Decl:
      if (isInstantiating(self, sig2.mapper)) return { kind: ReturnTypeSourceKind.Signature };
      return { kind: ReturnTypeSourceKind.Declaration, first: sig2.file, second: sig2.func, third: sig2.mapper };
  }
  return { kind: ReturnTypeSourceKind.Other };
}

/** `sigReturn` on a cache miss. */
export function deriveAndCacheReturnType(self: Checker, sig: SigId): TypeId {
  "use noinline";
  const source = returnTypeSource(self, sig);
  if (source.kind === ReturnTypeSourceKind.Other) return deriveReturnType(self, sig);
  const typeId: [TypeId, Stored | null] = deriveSettled(
    self,
    c => deriveReturnType(c, sig),
    (c2, given) => {
      const returnTypeSource2 = source as ReturnTypeSource;
      switch (returnTypeSource2.kind) {
        case ReturnTypeSourceKind.Signature:
          return c2.p.resolvedReturnTypes.get(c2.task, sig) !== null && !isInFlight(c2, { kind: QueryKind.ReturnOfSignature, value: sig });
        case ReturnTypeSourceKind.Declaration: {
          const { first: file, second: func, third: mapper } = returnTypeSource2;
          return (
            c2.p.fnReturnTypes.get(c2.task, [file, func]) !== null &&
            !isInFlight(c2, { kind: QueryKind.Return, first: file, second: func }) &&
            isMapperIdle(c2, mapper)
          );
        }
        case ReturnTypeSourceKind.Other:
          return false;
      }
      unreachable();
    },
  );
  const ty = typeId[0];
  const stored: Stored | null = typeId[1];
  if (stored !== null) signatureLinksCacheReturnType(self.signatureLinks, sig, ty, stored);
  return ty;
}

/** Returns `signature.resolvedTypePredicate` if it's cached and safe to read now. */
export function cachedTypePredicate(self: Checker, sig: SigId): Predicate | null | undefined {
  "use inline";
  const predicateEntry = signatureLinksTypePredicate(self.signatureLinks, sig);
  if (predicateEntry === undefined) return undefined;
  if (self.indexInfosInInstantiation.length !== 0) return undefined;
  return predicateEntry;
}

/** `sigPredicate` on a cache miss. */
export function deriveAndCacheTypePredicate(self: Checker, sig: SigId): Predicate | null {
  "use noinline";
  // Every other kind of signature forwards to another signature, doesn't have a predicate, or combines several
  // predicates.
  const sig2 = checkerTypes(self).sig(sig);
  if (sig2.kind !== SigDataKind.Decl) return deriveTypePredicate(self, sig);
  const { file, func } = sig2;
  const settled = deriveSettled(
    self,
    c => deriveTypePredicate(c, sig),
    (c, given) => isTypePredicateSettled(c, file, func),
  );
  const [predicate, stored] = settled;
  if (stored !== null) signatureLinksCacheTypePredicate(self.signatureLinks, sig, predicate, stored);
  return predicate;
}

/**
 * True if the entries that `deriveTypePredicate` reads for a signature of `func` won't be overwritten. This
 * check must not create anything, so it can't recompute which mappers `instantiateResultOfSig` used. It
 * requires that no mapper is active instead.
 */
function isTypePredicateSettled(self: Checker, file: FileId, func: FnId): boolean {
  const hir = treesOfAnyFile(self, file).hir;
  const annotation = hir.fns[func].ret;
  let isDeclaredTypeSettled: boolean;
  if (typeNodeIdIsNone(annotation)) {
    isDeclaredTypeSettled = self.isInferredPredicateSettled(file, func);
  } else {
    const kind = hir.types[annotation].kind;
    if (kind.kind === TypeNodeKindTag.Predicate && typeNodeIdIsSome(kind.ty)) {
      isDeclaredTypeSettled = isTypeNodeSettled(self, file, kind.ty);
    } else {
      isDeclaredTypeSettled = true;
    }
  }
  return isDeclaredTypeSettled && self.activeMappers.isEmpty();
}

// From src/sema/check/signature_links.rs:
// Here a signature is a declaration plus a mapper, and each part is derived from them on every read. Deriving a part
// reads the signature's record, finds the function in its file, looks up an entry in a per-node table, and
// instantiates the result. `SignatureLinks` caches the derived part per signature, so the next read is a single load.
