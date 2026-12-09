"use on demand";
"use among threads";
import { isText } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { boxed, identityOf } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { letters, u64 } from "dough";
import { storeStrEq_267 } from "../../ast/nodes.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import {
  OfIdentifierIdAndBoolean,
  OfMaybeRefRefAccessRefTypeAndMaybeRefRefAccess,
  OfMaybeRefRefAccessTypeAndMaybeRefRefAccessTyp,
} from "../../common/manuals.ts";
import { Rc } from "../../model/alloc/rcs/rc.ts";
import { isSafeToRecurse } from "../../model/core/util.ts";
import { fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import {
  CompilerDiagnostic,
  CompilerDiagnosticDetailKind,
  ErrorCategory,
  type SourceLocation,
  ThrownCompilerDiagnostic,
} from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdBitSet, IdMap } from "../hir/id-map.ts";
import {
  type AliasingEffect,
  AliasingEffectKind,
  type BasicBlock,
  type HirFunction,
  type Identifier,
  type IdentifierId,
  type InstructionValue,
  InstructionValueKind,
  type LValue,
  type LoweredFunction,
  OfIdentifierId,
  type Place,
  PrimitiveValueKind,
  PropertyLiteralKind,
  TerminalKind,
  type Type,
  UnaryOperator,
  getChildrenOfInstructionValue,
  getChildrenOfInstructionValue_2,
  identifierIdHash,
  isRefOrRefValue,
  isRefValueType,
  isUseRefType,
  paramPatternPlace,
} from "../hir/index.ts";
import { HookKind } from "../hir/object-shape.ts";
import { operands, patternOperands, terminalOperands } from "../hir/visitors.ts";

function cloneRefAccessRefType(refAccessRefType: RefAccessRefType): RefAccessRefType {
  switch (refAccessRefType.kind) {
    case RefAccessRefTypeKind.Ref:
      return { kind: RefAccessRefTypeKind.Ref, refId: refAccessRefType.refId };
    case RefAccessRefTypeKind.RefValue:
      return { kind: RefAccessRefTypeKind.RefValue, loc: refAccessRefType.loc, refId: refAccessRefType.refId };
    case RefAccessRefTypeKind.Structure: {
      const rc = refAccessRefType.value;
      const fnType = refAccessRefType.fnType;
      return {
        kind: RefAccessRefTypeKind.Structure,
        value: rc !== null ? Rc.another(rc.it) : null,
        fnType: fnType !== null ? fnType.clone() : null,
      };
    }
  }
}

function cloneRefAccessType(refAccessType: RefAccessType): RefAccessType {
  switch (refAccessType.kind) {
    case RefAccessTypeKind.None:
      return { kind: RefAccessTypeKind.None };
    case RefAccessTypeKind.Nullable:
      return { kind: RefAccessTypeKind.Nullable };
    case RefAccessTypeKind.Guard:
      return { kind: RefAccessTypeKind.Guard, refId: refAccessType.refId };
    case RefAccessTypeKind.Ref:
      return { kind: RefAccessTypeKind.Ref, refId: refAccessType.refId };
    case RefAccessTypeKind.RefValue:
      return { kind: RefAccessTypeKind.RefValue, loc: refAccessType.loc, refId: refAccessType.refId };
    case RefAccessTypeKind.Structure: {
      const rc = refAccessType.value;
      const fnType = refAccessType.fnType;
      return {
        kind: RefAccessTypeKind.Structure,
        value: rc !== null ? Rc.another(rc.it) : null,
        fnType: fnType !== null ? fnType.clone() : null,
      };
    }
  }
}

const ERROR_DESCRIPTION: string =
  "React refs are values that are not needed for rendering. Refs should only be accessed outside of render, such as in event handlers or effects. Accessing a ref value (the `current` property) during render can cause your component not to update as expected (https://react.dev/reference/react/useRef)";

/**
 * Corresponds to TS `RefAccessType`.
 *
 * PartialEq matches the TS `tyEqual` semantics: Ref ignores ref_id,
 * RefValue compares loc but ignores ref_id. This is critical for fixpoint
 * convergence — join creates fresh ref_ids, and comparing them would
 * prevent the environment from stabilizing.
 */
export const enum RefAccessTypeKind {
  None,
  Nullable,
  Guard,
  Ref,
  RefValue,
  Structure,
}
export type RefAccessType =
  | { readonly kind: RefAccessTypeKind.None }
  | { readonly kind: RefAccessTypeKind.Nullable }
  | { readonly kind: RefAccessTypeKind.Guard; readonly refId: u32 }
  | { readonly kind: RefAccessTypeKind.Ref; readonly refId: u32 }
  | { readonly kind: RefAccessTypeKind.RefValue; readonly loc: SourceLocation | null; readonly refId: u32 | null }
  | {
      readonly kind: RefAccessTypeKind.Structure;
      readonly value: Pinned<Rc<RefAccessRefType, Gc<Ref<RefAccessRefType>>>> | null;
      readonly fnType: RefFnType | null;
    };

function refAccessTypeEq(self: RefAccessType, other: RefAccessType): boolean {
  "use inline";
  const a = refAccessTypeView(self);
  const b = refAccessTypeView(other);
  if (a.kind === ViewKind.Structure && b.kind === ViewKind.Structure) return areEqual(a, b);
  return areEqualLeaves(a, b);
}

/**
 * Corresponds to TS `RefAccessRefType` — the subset of `RefAccessType` that can appear
 * inside `Structure.value` and be joined via `joinRefAccessRefTypes`.
 *
 * PartialEq mirrors RefAccessType: Ref ignores ref_id, RefValue compares
 * loc only.
 */
export const enum RefAccessRefTypeKind {
  Ref,
  RefValue,
  Structure,
}
export type RefAccessRefType =
  | { readonly kind: RefAccessRefTypeKind.Ref; readonly refId: u32 }
  | { readonly kind: RefAccessRefTypeKind.RefValue; readonly loc: SourceLocation | null; readonly refId: u32 | null }
  | {
      readonly kind: RefAccessRefTypeKind.Structure;
      readonly value: Pinned<Rc<RefAccessRefType, Gc<Ref<RefAccessRefType>>>> | null;
      readonly fnType: RefFnType | null;
    };

class RefFnType implements Value {
  constructor(
    readonly readRefEffect: boolean,
    /** Where the first error in the function is, and whether that is about an update. */
    readonly access: [SourceLocation, boolean] | null,
    readonly returnType: Pinned<Rc<RefAccessType, Gc<Ref<RefAccessType>>>>,
  ) {}

  clone(): RefFnType {
    return new RefFnType(this.readRefEffect, this.access, Rc.another(this.returnType.it));
  }
}

/** Either of the two types. */
const enum ViewKind {
  None,
  Nullable,
  Guard,
  Ref,
  RefValue,
  Structure,
}
type ValidateNoRefAccessInRenderView =
  | { readonly kind: ViewKind.None }
  | { readonly kind: ViewKind.Nullable }
  | { readonly kind: ViewKind.Guard; readonly value: u32 }
  | { readonly kind: ViewKind.Ref; readonly value: u32 }
  | { readonly kind: ViewKind.RefValue; readonly first: SourceLocation | null; readonly second: u32 | null }
  | {
      readonly kind: ViewKind.Structure;
      readonly first: Pinned<Rc<RefAccessRefType, Gc<Ref<RefAccessRefType>>>> | null;
      readonly second: RefFnType | null;
    };

function refAccessTypeView(self: RefAccessType): ValidateNoRefAccessInRenderView {
  switch (self.kind) {
    case RefAccessTypeKind.None:
      return { kind: ViewKind.None };
    case RefAccessTypeKind.Nullable:
      return { kind: ViewKind.Nullable };
    case RefAccessTypeKind.Guard:
      return { kind: ViewKind.Guard, value: self.refId };
    case RefAccessTypeKind.Ref:
      return { kind: ViewKind.Ref, value: self.refId };
    case RefAccessTypeKind.RefValue:
      return { kind: ViewKind.RefValue, first: self.loc, second: self.refId };
    case RefAccessTypeKind.Structure:
      return { kind: ViewKind.Structure, first: self.value, second: self.fnType };
  }
}

function refAccessRefTypeView(self: RefAccessRefType): ValidateNoRefAccessInRenderView {
  "use inline";
  switch (self.kind) {
    case RefAccessRefTypeKind.Ref:
      return { kind: ViewKind.Ref, value: self.refId };
    case RefAccessRefTypeKind.RefValue:
      return { kind: ViewKind.RefValue, first: self.loc, second: self.refId };
    case RefAccessRefTypeKind.Structure:
      return { kind: ViewKind.Structure, first: self.value, second: self.fnType };
  }
}

/** TS `tyEqual`, where not both are a `Structure`. */
function areEqualLeaves(a: ValidateNoRefAccessInRenderView, b: ValidateNoRefAccessInRenderView): boolean {
  switch (a.kind) {
    case ViewKind.None:
      return b.kind === ViewKind.None;
    case ViewKind.Nullable:
      return b.kind === ViewKind.Nullable;
    case ViewKind.Ref:
      return b.kind === ViewKind.Ref;
    case ViewKind.Guard:
      return b.kind === ViewKind.Guard && a.value === b.value;
    case ViewKind.RefValue:
      if (b.kind === ViewKind.RefValue) {
        const a2 = a.first;
        const b2 = b.first;
        return a2 === null || b2 === null ? a2 === null && b2 === null : a2.equals(b2);
      }
      break;
  }
  return false;
}

/** TS `tyEqual` */
function areEqual(a: ValidateNoRefAccessInRenderView, b: ValidateNoRefAccessInRenderView): boolean {
  const others = pinned(new Vec<[ValidateNoRefAccessInRenderView, ValidateNoRefAccessInRenderView]>(200));
  for (;;) {
    if (a.kind === ViewKind.Structure && b.kind === ViewKind.Structure) {
      const { first: aValue, second: aFn } = a;
      const { first: bValue, second: bFn } = b;
      if (!(aValue === null && bValue === null) && !(aValue !== null && bValue !== null && aValue.it === bValue.it)) {
        if (aValue !== null && bValue !== null) {
          others.push([refAccessRefTypeView(aValue.it.value.value), refAccessRefTypeView(bValue.it.value.value)]);
        } else {
          return false;
        }
      }
      if (!(aFn === null && bFn === null)) {
        if (aFn !== null && bFn !== null && aFn.readRefEffect !== bFn.readRefEffect) return false;
        if (!(aFn !== null && bFn !== null && aFn.returnType.it === bFn.returnType.it)) {
          if (aFn !== null && bFn !== null) {
            others.push([refAccessTypeView(aFn.returnType.it.value.value), refAccessTypeView(bFn.returnType.it.value.value)]);
          } else {
            return false;
          }
        }
      }
    } else if (!areEqualLeaves(a, b)) {
      return false;
    }
    const next = others.length > 0 ? others.pop() : null;
    if (next !== null) {
      const [lhs, nextLhs] = next;
      a = lhs;
      b = nextLhs;
    } else {
      return true;
    }
  }
}

/** The one can stand for the other: the ids are the same too, and what they hold is shared. */
function isTheSame(a: ValidateNoRefAccessInRenderView, b: ValidateNoRefAccessInRenderView): boolean {
  switch (a.kind) {
    case ViewKind.None:
      return b.kind === ViewKind.None;
    case ViewKind.Nullable:
      return b.kind === ViewKind.Nullable;
    case ViewKind.Guard:
      return b.kind === ViewKind.Guard && a.value === b.value;
    case ViewKind.Ref:
      return b.kind === ViewKind.Ref && a.value === b.value;
    case ViewKind.RefValue:
      if (b.kind === ViewKind.RefValue) {
        const { first: aLoc, second: a2 } = a;
        const { first: bLoc, second: b2 } = b;
        return (aLoc === null || bLoc === null ? aLoc === null && bLoc === null : aLoc.equals(bLoc)) && a2 === b2;
      }
      break;
    case ViewKind.Structure:
      if (b.kind === ViewKind.Structure) {
        const { first: aValue, second: aFn } = a;
        const { first: bValue, second: bFn } = b;
        const isSameValue = (aValue === null && bValue === null) || (aValue !== null && bValue !== null && aValue.it === bValue.it);
        return (
          isSameValue &&
          ((aFn === null && bFn === null) ||
            (aFn !== null && bFn !== null && aFn.readRefEffect === bFn.readRefEffect && aFn.returnType.it === bFn.returnType.it))
        );
      }
      break;
  }
  return false;
}

/**
 * `joined`, which comes from `a` and `b`, behind a pointer: theirs, if it came out as one of them. Then the next
 * join with it, and `==`, see that by the pointer and do not go down.
 */
function validateNoRefAccessInRenderKept<T>(
  joined: T,
  a: Pinned<Rc<T, Gc<Ref<T>>>>,
  b: Pinned<Rc<T, Gc<Ref<T>>>>,
  view: (refAccessRefType: T) => ValidateNoRefAccessInRenderView,
): Pinned<Rc<T, Gc<Ref<T>>>> {
  if (isTheSame(view(joined), view(b.it.value.value))) return Rc.another(b.it);
  if (isTheSame(view(joined), view(a.it.value.value))) return Rc.another(a.it);
  return Rc.of<T, Gc<Ref<T>>>(boxed(joined));
}

/** Try to convert a `RefAccessType` to a `RefAccessRefType` (the Ref/RefValue/Structure subset). */
function refAccessTypeToRefType(self: RefAccessType): RefAccessRefType | null {
  switch (self.kind) {
    case RefAccessTypeKind.Ref:
      return { kind: RefAccessRefTypeKind.Ref, refId: self.refId };
    case RefAccessTypeKind.RefValue:
      return { kind: RefAccessRefTypeKind.RefValue, loc: self.loc, refId: self.refId };
    case RefAccessTypeKind.Structure: {
      const { value, fnType } = self;
      return {
        kind: RefAccessRefTypeKind.Structure,
        value: value !== null ? Rc.another(value.it) : null,
        fnType: fnType !== null ? fnType.clone() : null,
      };
    }
    default:
      return null;
  }
}

/** Convert a `RefAccessRefType` back to a `RefAccessType`. */
function refAccessTypeFromRefType(refType: RefAccessRefType): RefAccessType {
  switch (refType.kind) {
    case RefAccessRefTypeKind.Ref:
      return { kind: RefAccessTypeKind.Ref, refId: refType.refId };
    case RefAccessRefTypeKind.RefValue:
      return { kind: RefAccessTypeKind.RefValue, loc: refType.loc, refId: refType.refId };
    case RefAccessRefTypeKind.Structure: {
      const { value, fnType } = refType;
      return {
        kind: RefAccessTypeKind.Structure,
        value: value !== null ? Rc.another(value.it) : null,
        fnType: fnType !== null ? fnType.clone() : null,
      };
    }
  }
}

class Joins implements Value {
  constructor(
    /** `EnvironmentConfig.joinedRefValuesKeepTheirPlace` */
    readonly keepsPlace: boolean,
    readonly stack: StackCheck,
    public isOutOfStack: boolean,
    /** How many ids were made. The next one. */
    public newIds: u32,
    readonly values: Inline<
      Pinned<
        HashMap<
          [Gc<Ref<RefAccessRefType>> | null, Gc<Ref<RefAccessRefType>> | null],
          [
            [Pinned<Rc<RefAccessRefType, Gc<Ref<RefAccessRefType>>>>, Pinned<Rc<RefAccessRefType, Gc<Ref<RefAccessRefType>>>>],
            Pinned<Rc<RefAccessRefType, Gc<Ref<RefAccessRefType>>>>,
          ],
          typeof OfMaybeRefRefAccessRefTypeAndMaybeRefRefAccess
        >
      >
    >,
    readonly returned: Inline<
      Pinned<
        HashMap<
          [Gc<Ref<RefAccessType>> | null, Gc<Ref<RefAccessType>> | null],
          [
            [Pinned<Rc<RefAccessType, Gc<Ref<RefAccessType>>>>, Pinned<Rc<RefAccessType, Gc<Ref<RefAccessType>>>>],
            Pinned<Rc<RefAccessType, Gc<Ref<RefAccessType>>>>,
          ],
          typeof OfMaybeRefRefAccessTypeAndMaybeRefRefAccessTyp
        >
      >
    >,
  ) {}

  moved(): Joins {
    return new Joins(this.keepsPlace, this.stack, this.isOutOfStack, this.newIds, this.values.moved(), this.returned.moved());
  }

  /** As `Environment.hasStack`, which `validateNoRefAccessInRender` tells in the end. */
  hasStack(this: Pinned<Joins>): boolean {
    "use inline";
    if (!isSafeToRecurse(this.stack)) this.isOutOfStack = true;
    return !this.isOutOfStack;
  }

  nextRefId(this: Pinned<Joins>): u32 {
    "use inline";
    const id = this.newIds;
    this.newIds = (id + 1) >>> 0;
    return id;
  }

  /**
   * `join(a, b)` behind a pointer. What types hold is shared, so that the same two meet again and again on the way
   * down: they are joined once. Not where that makes an id: each time it is another.
   */
  once<
    T,
    U extends {
      hashOne(self: [Gc<Ref<T>> | null, Gc<Ref<T>> | null]): u64;
      eq(self: [Gc<Ref<T>> | null, Gc<Ref<T>> | null], other: [Gc<Ref<T>> | null, Gc<Ref<T>> | null]): boolean;
    },
  >(
    this: Pinned<Joins>,
    joined: Pinned<
      HashMap<
        [Gc<Ref<T>> | null, Gc<Ref<T>> | null],
        [[Pinned<Rc<T, Gc<Ref<T>>>>, Pinned<Rc<T, Gc<Ref<T>>>>], Pinned<Rc<T, Gc<Ref<T>>>>],
        U
      >
    >,
    a: Pinned<Rc<T, Gc<Ref<T>>>>,
    b: Pinned<Rc<T, Gc<Ref<T>>>>,
    join: () => T,
    view: (refAccessRefType: T) => ValidateNoRefAccessInRenderView,
  ): Pinned<Rc<T, Gc<Ref<T>>>> {
    const state = fxBuildHasherBuildHasher();
    const all: Lasting<(Gc<Ref<T>> | null)[]> = [a.it.value, b.it.value];
    state.writeUsize(2);
    for (const item of all) state.writeUsize(identityOf(item));
    const x = joined.rows.places.find(state.finish(), i => {
      const parts = joined.rows.keys.room[i];
      return [parts[0], parts[1]][0] === a.it.value && [parts[0], parts[1]][1] === b.it.value;
    });
    if (x !== null) {
      const known = joined.rows.values.room[x][1];
      return Rc.another(known.it);
    }
    const newIds = this.newIds;
    const it = validateNoRefAccessInRenderKept(join(), a, b, view);
    if (newIds === this.newIds && this.hasStack()) {
      const of = Rc.another(a.it);
      const of2 = Rc.another(b.it);
      joined.insert([a.it.value, b.it.value], [[of, of2], Rc.another(it.it)]);
    }
    return it;
  }
}

function joinRefAccessRefTypes(a: RefAccessRefType, b: RefAccessRefType, joins: Pinned<Joins>): RefAccessRefType {
  if (!joins.hasStack()) return cloneRefAccessRefType(a);
  const keepsPlace = joins.keepsPlace;
  if (a.kind === RefAccessRefTypeKind.RefValue && b.kind === RefAccessRefTypeKind.RefValue) {
    const aId = a.refId;
    const bId = b.refId;
    if (aId === bId) return cloneRefAccessRefType(a);
    return { kind: RefAccessRefTypeKind.RefValue, loc: null, refId: null };
  }
  if (a.kind === RefAccessRefTypeKind.RefValue && keepsPlace) return cloneRefAccessRefType(a);
  if (b.kind === RefAccessRefTypeKind.RefValue && keepsPlace) return cloneRefAccessRefType(b);
  if (a.kind === RefAccessRefTypeKind.RefValue) return { kind: RefAccessRefTypeKind.RefValue, loc: null, refId: null };
  if (b.kind === RefAccessRefTypeKind.RefValue) return { kind: RefAccessRefTypeKind.RefValue, loc: null, refId: null };
  if (a.kind === RefAccessRefTypeKind.Ref && b.kind === RefAccessRefTypeKind.Ref) {
    const aId = a.refId;
    const bId = b.refId;
    if (aId === bId) return cloneRefAccessRefType(a);
    return { kind: RefAccessRefTypeKind.Ref, refId: joins.nextRefId() };
  }
  if (a.kind === RefAccessRefTypeKind.Ref || b.kind === RefAccessRefTypeKind.Ref) {
    return { kind: RefAccessRefTypeKind.Ref, refId: joins.nextRefId() };
  }
  if (!(a.kind === RefAccessRefTypeKind.Structure && b.kind === RefAccessRefTypeKind.Structure)) unreachable();
  const { value: aValue, fnType: aFn } = a;
  const { value: bValue, fnType: bFn } = b;
  let fnType: RefFnType | null;
  if (aFn === null || bFn === null) {
    const other = aFn === null ? bFn : bFn === null ? aFn : unreachable();
    fnType = other !== null ? other.clone() : null;
  } else {
    if (!(aFn !== null && bFn !== null)) unreachable();
    const readRefEffect = aFn.readRefEffect || bFn.readRefEffect;
    const access = aFn.access ?? bFn.access;
    let returnType: Pinned<Rc<RefAccessType, Gc<Ref<RefAccessType>>>>;
    if (aFn.returnType.it === bFn.returnType.it) {
      returnType = Rc.another(aFn.returnType.it);
    } else {
      const a = aFn.returnType;
      const b = bFn.returnType;
      returnType = joins.once(joins.returned, a, b, () => joinRefAccessTypes(a.it.value.value, b.it.value.value, joins), refAccessTypeView);
    }
    fnType = new RefFnType(readRefEffect, access, returnType);
  }
  let value: Pinned<Rc<RefAccessRefType, Gc<Ref<RefAccessRefType>>>> | null;
  if (aValue === null || bValue === null) {
    const other = aValue === null ? bValue : bValue === null ? aValue : unreachable();
    value = other !== null ? Rc.another(other.it) : null;
  } else if (aValue !== null && bValue !== null && aValue.it === bValue.it) {
    value = Rc.another(aValue.it);
  } else {
    if (!(aValue !== null && bValue !== null)) unreachable();
    value = joins.once(
      joins.values,
      aValue,
      bValue,
      () => joinRefAccessRefTypes(aValue.it.value.value, bValue.it.value.value, joins),
      refAccessRefTypeView,
    );
  }
  return { kind: RefAccessRefTypeKind.Structure, value, fnType };
}

function joinRefAccessTypes(a: RefAccessType, b: RefAccessType, joins: Pinned<Joins>): RefAccessType {
  if (a.kind === RefAccessTypeKind.None || b.kind === RefAccessTypeKind.None) {
    const other = a.kind === RefAccessTypeKind.None ? b : b.kind === RefAccessTypeKind.None ? a : unreachable();
    return cloneRefAccessType(other);
  }
  if (a.kind === RefAccessTypeKind.Guard && b.kind === RefAccessTypeKind.Guard) {
    const aId = a.refId;
    const bId = b.refId;
    if (aId === bId) return cloneRefAccessType(a);
    return { kind: RefAccessTypeKind.None };
  }
  if (
    (a.kind === RefAccessTypeKind.Guard && b.kind === RefAccessTypeKind.Nullable) ||
    (a.kind === RefAccessTypeKind.Nullable && b.kind === RefAccessTypeKind.Guard)
  ) {
    return { kind: RefAccessTypeKind.None };
  }
  if (a.kind === RefAccessTypeKind.Guard || b.kind === RefAccessTypeKind.Guard) {
    const other: RefAccessType = a.kind === RefAccessTypeKind.Guard ? b : b.kind === RefAccessTypeKind.Guard ? a : unreachable();
    return cloneRefAccessType(other);
  }
  if (a.kind === RefAccessTypeKind.Nullable || b.kind === RefAccessTypeKind.Nullable) {
    const other: RefAccessType = a.kind === RefAccessTypeKind.Nullable ? b : b.kind === RefAccessTypeKind.Nullable ? a : unreachable();
    return cloneRefAccessType(other);
  }
  const aRef = refAccessTypeToRefType(a);
  const bRef = refAccessTypeToRefType(b);
  if (aRef !== null && bRef !== null) return refAccessTypeFromRefType(joinRefAccessRefTypes(aRef, bRef, joins));
  if ((aRef !== null && bRef === null) || (aRef === null && bRef !== null)) {
    const r = aRef !== null && bRef === null ? aRef : aRef === null && bRef !== null ? bRef : unreachable();
    return refAccessTypeFromRefType(r);
  }
  return { kind: RefAccessTypeKind.None };
}

function joinRefAccessTypesMany(types: Lasting<RefAccessType[]>, joins: Pinned<Joins>): RefAccessType {
  "use inline";
  let sum: RefAccessType = { kind: RefAccessTypeKind.None };
  for (const type2 of types) sum = joinRefAccessTypes(sum, type2, joins);
  return sum;
}

/** What `refTypeOfType` asks of the type of an identifier. */
const enum TypeKind {
  Ref,
  RefValue,
  Other,
}

function typeKindOf(ty: Type): TypeKind {
  if (isRefValueType(ty)) return TypeKind.RefValue;
  if (isUseRefType(ty)) return TypeKind.Ref;
  return TypeKind.Other;
}

class Env implements Value {
  constructor(
    readonly joins: Inline<Pinned<Joins>>,
    /** Whether the type of any identifier is that of a ref or of the value of one. */
    readonly hasRefTypes: boolean,
    /** By identifier. Empty if none is a ref's or a ref value's. */
    readonly typeKinds: Inline<Pinned<Vec<TypeKind>>>,
    /** Whether `data` holds anything that is reported: a ref, the value of one, a guard, a function that reads one. */
    public hasRefs: boolean,
    /** Whether `data` holds a guard. */
    public hasGuards: boolean,
    public changed: boolean,
    /** Counts the rounds of all functions. */
    public round: u32,
    /** By identifier in `data`: the round that read it last. */
    readonly readIn: Inline<Pinned<Vec<u32>>>,
    /** The latest of the rounds that had read what was changed afterwards. */
    public readBeforeChangeIn: u32,
    readonly data: Inline<Pinned<IdMap<IdentifierId, RefAccessType>>>,
    /** What was set to `null` and is not in `data`. Only `getOrTypeOf` tells that from what was never set. */
    readonly setToNone: Inline<Pinned<IdBitSet<IdentifierId>>>,
    /** By identifier: the one that stands for it in `data`. */
    readonly temporaries: Inline<Pinned<Vec<IdentifierId>>>,
  ) {}

  static new(env: Pinned<Environment>): Env {
    const hasRefTypes = env.types.all().some(x => isRefOrRefValue(x));
    const joins = pinned(
      new Joins(
        /* keepsPlace */ env.config.joinedRefValuesKeepTheirPlace,
        env.stack,
        /* isOutOfStack */ false,
        /* newIds */ 0,
        /* values */ HashMap.default2(OfMaybeRefRefAccessRefTypeAndMaybeRefRefAccess),
        /* returned */ HashMap.default2(OfMaybeRefRefAccessTypeAndMaybeRefRefAccessTyp),
      ),
    );
    let typeKinds: Pinned<Vec<TypeKind>>;
    if (hasRefTypes) {
      const identifiers = env.identifiers.all();
      const vec = pinned(new Vec<TypeKind>());
      vec.reserve(identifiers.length);
      for (const identifier of identifiers) vec.push(typeKindOf(env.types.room[identifier.type_]));
      typeKinds = vec;
    } else {
      typeKinds = new Vec<TypeKind>();
    }
    const x = pinned(vecOf(filled<u32>(env.identifiers.length, 0)));
    const end = env.identifiers.length;
    const vec = pinned(new Vec<u32>());
    vec.reserve(end);
    for (let item = 0; item < end; item++) vec.push(item);
    return new Env(
      joins.moved(),
      hasRefTypes,
      typeKinds.moved(),
      /* hasRefs */ false,
      /* hasGuards */ false,
      /* changed */ false,
      /* round */ 0,
      /* readIn */ x.moved(),
      /* readBeforeChangeIn */ 0,
      /* data */ IdMap.default2(),
      /* setToNone */ IdBitSet.default(),
      /* temporaries */ vec.moved(),
    );
  }

  define(this: Pinned<Env>, key: IdentifierId, value: IdentifierId): void {
    this.temporaries.room[key] = value;
  }

  resetChanged(this: Pinned<Env>): void {
    this.changed = false;
  }

  startRound(this: Pinned<Env>): u32 {
    "use inline";
    this.changed = false;
    this.round = (this.round + 1) >>> 0;
    return this.round;
  }

  /**
   * Whether another round after the one that began as `round` would change nothing: nothing was changed after
   * it was read, so it would read the same, and join it with what already has it. A join of refs makes a new id.
   */
  isSettledSince(this: Pinned<Env>, round: u32): boolean {
    return !this.hasRefs && this.readBeforeChangeIn < round;
  }

  /** Whether to look for what is reported. A debug build always looks, and asserts what it finds. */
  mayReport(this: Pinned<Env>): boolean {
    return this.hasRefs;
  }

  mayReportGuards(this: Pinned<Env>): boolean {
    return this.hasGuards;
  }

  temporary(this: Pinned<Env>, key: IdentifierId): IdentifierId {
    return this.temporaries.room[key];
  }

  get(this: Pinned<Env>, key: IdentifierId): RefAccessType | null {
    "use inline";
    const key2 = this.temporary(key);
    this.readIn.room[key2] = this.round;
    return this.data.get(key2);
  }

  /** `get` for what has no part in what is set: a validation, or whether to set at all. */
  peek(this: Pinned<Env>, key: IdentifierId): RefAccessType | null {
    return this.data.get(this.temporary(key));
  }

  /** `get(key) ?? refTypeOfType(place)` */
  getOrTypeOf(this: Pinned<Env>, key: IdentifierId, place: IdentifierId): RefAccessType {
    const ty = this.get(key);
    if (ty !== null) return cloneRefAccessType(ty);
    if (ty === null && this.setToNone.contains(this.temporary(key))) return { kind: RefAccessTypeKind.None };
    return this.refTypeOfType(place);
  }

  set(this: Pinned<Env>, key: IdentifierId, value: RefAccessType): void {
    "use inline";
    // Where no type is a ref's, nothing tells `null` from what was never set.
    if (this.hasRefTypes || value.kind !== RefAccessTypeKind.None) this.join(key, value);
  }

  join(this: Pinned<Env>, key: IdentifierId, value: RefAccessType): void {
    const operandId = this.temporary(key);
    const current = this.data.get(operandId);
    switch (value.kind) {
      case RefAccessTypeKind.None:
        // Joined with it, what is there stays.
        if (current === null) this.setToNone.insert(operandId);
        return;
      case RefAccessTypeKind.Nullable:
        break;
      case RefAccessTypeKind.Guard:
        this.hasRefs = true;
        this.hasGuards = true;
        break;
      case RefAccessTypeKind.Ref:
      case RefAccessTypeKind.RefValue:
        this.hasRefs = true;
        break;
      case RefAccessTypeKind.Structure: {
        const fnType = value.fnType;
        this.hasRefs ||= fnType !== null && fnType.readRefEffect;
        break;
      }
    }
    if (current !== null && isTheSame(refAccessTypeView(value), refAccessTypeView(current))) return;
    const widenedValue = joinRefAccessTypes(value, current ?? { kind: RefAccessTypeKind.None }, this.joins);
    if (
      !(current === null && refAccessTypeEq(widenedValue, { kind: RefAccessTypeKind.None })) &&
      (current !== null ? !refAccessTypeEq(current, widenedValue) : true)
    ) {
      // No change needed
      this.changed = true;
      const readIn = this.readIn.room[operandId];
      this.readBeforeChangeIn = Math.max(this.readBeforeChangeIn, readIn);
    }
    this.data.insert(operandId, widenedValue);
  }

  typeKind(this: Pinned<Env>, id: IdentifierId): TypeKind {
    "use inline";
    if (id < this.typeKinds.length) {
      const kind = this.typeKinds.room[id];
      return kind;
    }
    return TypeKind.Other;
  }

  refTypeOfType(this: Pinned<Env>, id: IdentifierId): RefAccessType {
    switch (this.typeKind(id)) {
      case TypeKind.RefValue:
        return { kind: RefAccessTypeKind.RefValue, loc: null, refId: null };
      case TypeKind.Ref:
        return { kind: RefAccessTypeKind.Ref, refId: this.joins.nextRefId() };
      default:
        return { kind: RefAccessTypeKind.None };
    }
  }

  isRefType(this: Pinned<Env>, id: IdentifierId): boolean {
    "use inline";
    return this.typeKind(id) === TypeKind.Ref;
  }
}

function destructure(ty: RefAccessType): ValidateNoRefAccessInRenderView {
  if (!(ty.kind === RefAccessTypeKind.Structure && ty.value !== null)) return refAccessTypeView(ty);
  const inner = ty.value;
  let inner2 = inner.it.value.value;
  for (;;) {
    if (!(inner2.kind === RefAccessRefTypeKind.Structure && inner2.value !== null)) break;
    inner2 = inner2.value.it.value.value;
  }
  return refAccessRefTypeView(inner2);
}

/** TS `eachInstructionValueOperand` */
function eachOperand(value: InstructionValue, functions: Lasting<Pinned<HirFunction>[]>, visit: (a: Pinned<Place>) => void): void {
  "use inline";
  const iterator = pinned(operands(value, functions));
  for (let next = iterator.next(); next !== null; next = iterator.next()) visit(next);
}

/** The identifiers that are interpolated as JSX children. */
function collectInterpolatedAsJsx(func: Pinned<HirFunction>): IdBitSet<IdentifierId> {
  const interpolatedAsJsx = pinned(IdBitSet.default<IdentifierId>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      if ((x.kind === InstructionValueKind.JsxExpression && x.children !== null) || x.kind === InstructionValueKind.JsxFragment) {
        const children =
          x.kind === InstructionValueKind.JsxExpression && x.children !== null
            ? getChildrenOfInstructionValue(x)!
            : x.kind === InstructionValueKind.JsxFragment
              ? getChildrenOfInstructionValue_2(x)
              : unreachable();
        for (const item of children.all()) interpolatedAsJsx.insert(item.identifier);
      }
    }
  }
  return interpolatedAsJsx.moved();
}

function refAccessError(loc: SourceLocation | null, message: string): CompilerDiagnostic {
  "use cold";
  return CompilerDiagnostic.new(ErrorCategory.Refs, "Cannot access refs during render", ERROR_DESCRIPTION).withDetail({
    kind: CompilerDiagnosticDetailKind.Error,
    loc,
    message,
  });
}

const UPDATE: string = "Cannot update ref during render";

/** `access`: `RefFnType.access` of the function. A linter can say where that is. */
function functionAccessesRef(loc: SourceLocation | null, access: [SourceLocation, boolean] | null): CompilerDiagnostic {
  "use cold";
  const error = pinned(refAccessError(loc, "This function accesses a ref value"));
  if (access !== null) {
    const [access2, isUpdate] = access;
    return error.withDetail({
      kind: CompilerDiagnosticDetailKind.Error,
      loc: access2,
      message: isUpdate ? "The ref is updated here" : "The ref is accessed here",
    });
  }
  return error.moved();
}

function refAccessErrorWithInitHint(loc: SourceLocation | null): CompilerDiagnostic {
  "use cold";
  return refAccessError(loc, "Cannot access ref value during render").withDetail({
    kind: CompilerDiagnosticDetailKind.Hint,
    message: "To initialize a ref only once, check that the ref is null with the pattern `if (ref.current == null) { ref.current = ... }`",
  });
}

function validateNoDirectRefValueAccess(errors: Pinned<Records<CompilerDiagnostic>>, operand: Pinned<Place>, env: Pinned<Env>): void {
  const ty = env.peek(operand.identifier);
  const view = ty !== null ? destructure(ty) : null;
  if (view !== null && view.kind === ViewKind.RefValue) {
    const loc = view.first;
    errors.push(refAccessError(loc ?? operand.loc, "Cannot access ref value during render"));
  }
}

function validateNoRefValueAccess(errors: Pinned<Records<CompilerDiagnostic>>, env: Pinned<Env>, operand: Pinned<Place>): void {
  const ty = env.peek(operand.identifier);
  const view = ty !== null ? destructure(ty) : null;
  if (view !== null && view.kind === ViewKind.RefValue) {
    const loc = view.first;
    errors.push(refAccessError(loc ?? operand.loc, "Cannot access ref value during render"));
    return;
  }
  if (view !== null && view.kind === ViewKind.Structure && view.second !== null) {
    const fnType = view.second;
    if (fnType.readRefEffect) errors.push(refAccessError(operand.loc, "Cannot access ref value during render"));
  }
}

/**
 * Whether `validateNoRefPassedToFunction` reports it. What `validateNoDirectRefValueAccess` reports is
 * among that.
 */
function isReportedWhenPassed(env: Pinned<Env>, operand: Pinned<Place>): boolean {
  const ty = env.peek(operand.identifier);
  const view = ty !== null ? destructure(ty) : null;
  if (view !== null && (view.kind === ViewKind.RefValue || view.kind === ViewKind.Ref)) return true;
  if (view !== null && view.kind === ViewKind.Structure && view.second !== null) return view.second.readRefEffect;
  return false;
}

function validateNoRefPassedToFunction(
  errors: Pinned<Records<CompilerDiagnostic>>,
  env: Pinned<Env>,
  operand: Pinned<Place>,
  loc: SourceLocation | null,
): void {
  const ty = env.peek(operand.identifier);
  const view = ty !== null ? destructure(ty) : null;
  let errorLoc: SourceLocation | null;
  if (view !== null && view.kind === ViewKind.RefValue) {
    const refLoc = view.first;
    errorLoc = refLoc ?? loc;
  } else if (view !== null && view.kind === ViewKind.Ref) {
    errorLoc = loc;
  } else {
    if (view !== null && view.kind === ViewKind.Structure && view.second !== null && view.second.readRefEffect) errorLoc = loc;
    else return;
  }
  errors.push(refAccessError(errorLoc, "Passing a ref to a function may read its value during render"));
}

function validateNoRefUpdate(
  errors: Pinned<Records<CompilerDiagnostic>>,
  env: Pinned<Env>,
  operand: Pinned<Place>,
  loc: SourceLocation | null,
): void {
  const ty = env.peek(operand.identifier);
  const view = ty !== null ? destructure(ty) : null;
  let errorLoc: SourceLocation | null;
  if (view !== null && view.kind === ViewKind.RefValue) {
    const refLoc = view.first;
    errorLoc = refLoc ?? loc;
  } else if (view !== null && view.kind === ViewKind.Ref) {
    errorLoc = loc;
  } else {
    return;
  }
  errors.push(refAccessError(errorLoc, UPDATE));
}

function guardCheck(errors: Pinned<Records<CompilerDiagnostic>>, operand: Pinned<Place>, env: Pinned<Env>): void {
  const peek = env.peek(operand.identifier);
  if (peek !== null && peek.kind === RefAccessTypeKind.Guard) {
    errors.push(refAccessError(operand.loc, "Cannot access ref value during render"));
  }
}

export function validateNoRefAccessInRender(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  const refEnv = pinned(Env.new(env));
  collectTemporariesSidemap(func, refEnv);
  const errors = pinned(new Records<CompilerDiagnostic>());
  validateNoRefAccessInRenderImpl(func, env.identifiers.all(), env.types.all(), env.functions.all(), env, refEnv, errors);
  if (!refEnv.joins.hasStack()) env.ranOutOfStack();
  for (const error of errors.all()) env.recordDiagnostic(error);
}

function collectTemporariesSidemap(func: Pinned<HirFunction>, env: Pinned<Env>): void {
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      switch (x.kind) {
        case InstructionValueKind.LoadLocal: {
          const temp = env.temporary(x.place.identifier);
          env.define(instr.lvalue.identifier, temp);
          break;
        }
        case InstructionValueKind.StoreLocal: {
          const lvalue = x.lvalue;
          const temp = env.temporary(x.value.identifier);
          env.define(instr.lvalue.identifier, temp);
          env.define(lvalue.place.identifier, temp);
          break;
        }
        case InstructionValueKind.PropertyLoad: {
          const { object, property } = x;
          if (
            env.isRefType(object.identifier) &&
            property.kind === PropertyLiteralKind.String &&
            storeStrEq_267(property.value, letters("current"))
          )
            continue;
          const temp = env.temporary(object.identifier);
          env.define(instr.lvalue.identifier, temp);
          break;
        }
      }
    }
  }
}

function validateNoRefAccessInRenderImpl(
  func: Pinned<HirFunction>,
  identifiers: Lasting<Identifier[]>,
  types: Lasting<Type[]>,
  functions: Lasting<Pinned<HirFunction>[]>,
  env: Pinned<Environment>,
  refEnv: Pinned<Env>,
  errors: Pinned<Records<CompilerDiagnostic>>,
): RefAccessType {
  if (!env.hasStack()) return { kind: RefAccessTypeKind.None };
  const returnValues = pinned(new Vec<RefAccessType>());
  // Process params
  for (const param of func.params.all()) {
    const place = paramPatternPlace(param);
    refEnv.set(place.identifier, refEnv.refTypeOfType(place.identifier));
  }
  let interpolatedAsJsx: Pinned<IdBitSet<IdentifierId>> | null = null;
  let isSettled: boolean = false;
  // Fixed-point iteration (up to 10 iterations)
  for (let iteration = 0; iteration < 10; iteration++) {
    if (iteration > 0 && !refEnv.changed) break;
    const round = refEnv.startRound();
    returnValues.length = 0;
    const safeBlocks = pinned(new Vec<[u32, u32]>());
    const keys = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
    const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
    const count = Math.min(keys.length, entriesValues.length);
    for (let i = 0; i < count; i++) {
      const block = entriesValues[i];
      safeBlocks.retain(([blockId]) => {
        return blockId !== block.id;
      });
      // Process phis
      for (const phi of block.phis.all()) {
        const entriesValues = phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>();
        let sum: RefAccessType = { kind: RefAccessTypeKind.None };
        for (const entriesValue of entriesValues) {
          const ty = refEnv.get(entriesValue.identifier);
          sum = ty !== null ? joinRefAccessTypes(sum, ty, refEnv.joins) : sum;
        }
        refEnv.set(phi.place.identifier, sum);
      }
      // Process instructions
      for (const instrId of block.instructions.all()) {
        const instr = func.instructions.room[instrId];
        const x = instr.value;
        matched: {
          let object: Pinned<Place>;
          let place: Pinned<Place>;
          let lvalue: Pinned<LValue>;
          let value: Pinned<Place>;
          let loweredFunc: LoweredFunction;
          let property: Pinned<Place>;
          let object2: Pinned<Place>;
          arm6: {
            arm5: {
              arm4: {
                arm3: {
                  arm2: {
                    arm: {
                      switch (x.kind) {
                        case InstructionValueKind.ComputedLoad:
                          object = x.object;
                          break arm;
                        case InstructionValueKind.PropertyLoad:
                          object = x.object;
                          break arm;
                        case InstructionValueKind.TypeCastExpression:
                          place = x.value;
                          break arm2;
                        case InstructionValueKind.LoadContext:
                          place = x.place;
                          break arm2;
                        case InstructionValueKind.LoadLocal:
                          place = x.place;
                          break arm2;
                        case InstructionValueKind.StoreContext: {
                          const { lvalue: lvalue2, value: value2 } = x;
                          lvalue = lvalue2;
                          value = value2;
                          break arm3;
                        }
                        case InstructionValueKind.StoreLocal: {
                          const { lvalue: lvalue2, value: value2 } = x;
                          lvalue = lvalue2;
                          value = value2;
                          break arm3;
                        }
                        case InstructionValueKind.Destructure: {
                          const { value, lvalue } = x;
                          const refAccessType = refEnv.get(value.identifier);
                          const lookupType =
                            refAccessType !== null && refAccessType.kind === RefAccessTypeKind.Structure && refAccessType.value !== null
                              ? refAccessTypeFromRefType(refAccessType.value.it.value.value)
                              : null;
                          // Otherwise each is set to `null`.
                          if (lookupType !== null || refEnv.hasRefTypes) {
                            const refAccessType = lookupType !== null ? cloneRefAccessType(lookupType) : null;
                            refEnv.set(instr.lvalue.identifier, refAccessType ?? refEnv.refTypeOfType(instr.lvalue.identifier));
                            const iterator = pinned(patternOperands(lvalue.pattern));
                            for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
                              const refAccessType = lookupType !== null ? cloneRefAccessType(lookupType) : null;
                              refEnv.set(operand.identifier, refAccessType ?? refEnv.refTypeOfType(operand.identifier));
                            }
                          }
                          break matched;
                        }
                        case InstructionValueKind.ObjectMethod:
                          loweredFunc = x.loweredFunc;
                          break arm4;
                        case InstructionValueKind.FunctionExpression:
                          loweredFunc = x.loweredFunc;
                          break arm4;
                        case InstructionValueKind.MethodCall:
                          property = x.property;
                          break arm5;
                        case InstructionValueKind.CallExpression:
                          property = x.callee;
                          break arm5;
                        case InstructionValueKind.ObjectExpression:
                        case InstructionValueKind.ArrayExpression: {
                          let refAccessType: RefAccessType = { kind: RefAccessTypeKind.None };
                          eachOperand(instr.value, functions, operand => {
                            if (refEnv.mayReport()) validateNoDirectRefValueAccess(errors, operand, refEnv);
                            const ty = refEnv.get(operand.identifier);
                            if (ty !== null) {
                              refAccessType = joinRefAccessTypes(refAccessType, ty, refEnv.joins);
                              return;
                            }
                          });
                          const refAccessType2 = refAccessType;
                          if (
                            refAccessType2.kind === RefAccessTypeKind.None ||
                            refAccessType2.kind === RefAccessTypeKind.Guard ||
                            refAccessType2.kind === RefAccessTypeKind.Nullable
                          ) {
                            refEnv.set(instr.lvalue.identifier, { kind: RefAccessTypeKind.None });
                          } else {
                            const peek = refEnv.peek(instr.lvalue.identifier);
                            const isKnown =
                              peek !== null &&
                              peek.kind === RefAccessTypeKind.Structure &&
                              peek.value !== null &&
                              isTheSame(refAccessRefTypeView(peek.value.it.value.value), refAccessTypeView(refAccessType));
                            // Joined with what another round has left, the same again gives that.
                            if (!isKnown) {
                              const refType = refAccessTypeToRefType(refAccessType);
                              refEnv.set(instr.lvalue.identifier, {
                                kind: RefAccessTypeKind.Structure,
                                value: refType !== null ? Rc.of<RefAccessRefType, Gc<Ref<RefAccessRefType>>>(boxed(refType)) : null,
                                fnType: null,
                              });
                            }
                          }
                          break matched;
                        }
                        case InstructionValueKind.PropertyDelete:
                          object2 = x.object;
                          break arm6;
                        case InstructionValueKind.PropertyStore:
                          object2 = x.object;
                          break arm6;
                        case InstructionValueKind.ComputedDelete:
                          object2 = x.object;
                          break arm6;
                        case InstructionValueKind.ComputedStore:
                          object2 = x.object;
                          break arm6;
                        case InstructionValueKind.StartMemoize:
                        case InstructionValueKind.FinishMemoize:
                          break matched;
                        case InstructionValueKind.LoadGlobal:
                          if (isText(x.binding.getName(), "undefined")) {
                            refEnv.set(instr.lvalue.identifier, { kind: RefAccessTypeKind.Nullable });
                          }
                          break matched;
                        case InstructionValueKind.Primitive: {
                          const x2 = x.value;
                          if (x2.kind === PrimitiveValueKind.Null || x2.kind === PrimitiveValueKind.Undefined) {
                            refEnv.set(instr.lvalue.identifier, { kind: RefAccessTypeKind.Nullable });
                          }
                          break matched;
                        }
                      }
                      if (!refEnv.mayReport()) break matched;
                      switch (x.kind) {
                        case InstructionValueKind.JsxExpression:
                        case InstructionValueKind.JsxFragment:
                          // The rest does nothing but with what is reported.
                          eachOperand(instr.value, functions, operand => {
                            validateNoDirectRefValueAccess(errors, operand, refEnv);
                          });
                          break matched;
                        case InstructionValueKind.UnaryExpression: {
                          const { operator, value } = x;
                          if (operator === UnaryOperator.Not) {
                            const refAccessType = refEnv.get(value.identifier);
                            if (
                              refAccessType !== null &&
                              refAccessType.kind === RefAccessTypeKind.RefValue &&
                              refAccessType.refId !== null
                            ) {
                              const refId = refAccessType.refId;
                              refEnv.set(instr.lvalue.identifier, { kind: RefAccessTypeKind.Guard, refId });
                              errors.push(refAccessErrorWithInitHint(value.loc));
                            } else {
                              validateNoRefValueAccess(errors, refEnv, value);
                            }
                          } else {
                            validateNoRefValueAccess(errors, refEnv, value);
                          }
                          break matched;
                        }
                        case InstructionValueKind.BinaryExpression: {
                          const { left, right } = x;
                          const leftType = refEnv.get(left.identifier);
                          const rightType = refEnv.get(right.identifier);
                          let nullish: boolean = false;
                          let foundRefId: u32 | null = null;
                          if (leftType !== null && leftType.kind === RefAccessTypeKind.RefValue && leftType.refId !== null) {
                            foundRefId = leftType.refId;
                          } else if (rightType !== null && rightType.kind === RefAccessTypeKind.RefValue && rightType.refId !== null) {
                            foundRefId = rightType.refId;
                          }
                          if (
                            (leftType !== null && leftType.kind === RefAccessTypeKind.Nullable) ||
                            (rightType !== null && rightType.kind === RefAccessTypeKind.Nullable)
                          )
                            nullish = true;
                          if (foundRefId !== null) {
                            if (nullish) {
                              refEnv.set(instr.lvalue.identifier, { kind: RefAccessTypeKind.Guard, refId: foundRefId });
                            } else {
                              validateNoRefValueAccess(errors, refEnv, left);
                              validateNoRefValueAccess(errors, refEnv, right);
                            }
                          } else {
                            validateNoRefValueAccess(errors, refEnv, left);
                            validateNoRefValueAccess(errors, refEnv, right);
                          }
                          break matched;
                        }
                      }
                      eachOperand(instr.value, functions, operand => {
                        validateNoRefValueAccess(errors, refEnv, operand);
                      });
                      break matched;
                    }
                    const instrX = instr.value;
                    if (instrX.kind === InstructionValueKind.ComputedLoad) validateNoDirectRefValueAccess(errors, instrX.property, refEnv);
                    const refAccessType = refEnv.get(object.identifier);
                    let lookupType: RefAccessType;
                    if (refAccessType !== null && refAccessType.kind === RefAccessTypeKind.Structure && refAccessType.value !== null) {
                      lookupType = refAccessTypeFromRefType(refAccessType.value.it.value.value);
                    } else if (refAccessType !== null && refAccessType.kind === RefAccessTypeKind.Ref) {
                      const refId = refAccessType.refId;
                      lookupType = { kind: RefAccessTypeKind.RefValue, loc: instr.loc, refId };
                    } else {
                      lookupType = refEnv.refTypeOfType(instr.lvalue.identifier);
                    }
                    refEnv.set(instr.lvalue.identifier, lookupType);
                    break matched;
                  }
                  refEnv.set(instr.lvalue.identifier, refEnv.getOrTypeOf(place.identifier, instr.lvalue.identifier));
                  break matched;
                }
                const places: Lasting<Pinned<Place>[]> = [lvalue.place, instr.lvalue];
                for (const place2 of places) refEnv.set(place2.identifier, refEnv.getOrTypeOf(value.identifier, place2.identifier));
                break matched;
              }
              const inner = functions[loweredFunc.func];
              const innerErrors = pinned(new Records<CompilerDiagnostic>());
              const result = validateNoRefAccessInRenderImpl(inner, identifiers, types, functions, env, refEnv, innerErrors);
              const compilerDiagnostics = innerErrors.all();
              let access: [SourceLocation, boolean] | null = null;
              outer4: for (const compilerDiagnostic of compilerDiagnostics) {
                for (const detail of compilerDiagnostic.details.all()) {
                  const sourceLocation: [SourceLocation, boolean] | null =
                    detail.kind === CompilerDiagnosticDetailKind.Error && detail.loc !== null
                      ? [detail.loc, detail.message !== null && detail.message === UPDATE]
                      : null;
                  if (sourceLocation !== null) {
                    access = sourceLocation;
                    break outer4;
                  }
                }
              }
              let returnType: RefAccessType;
              let readRefEffect: boolean;
              if (innerErrors.length === 0) {
                returnType = result;
                readRefEffect = false;
              } else {
                returnType = { kind: RefAccessTypeKind.None };
                readRefEffect = true;
              }
              const peek = refEnv.peek(instr.lvalue.identifier);
              let isKnown: boolean;
              if (
                peek !== null &&
                peek.kind === RefAccessTypeKind.Structure &&
                peek.fnType !== null &&
                peek.fnType.readRefEffect === readRefEffect &&
                isTheSame(refAccessTypeView(peek.fnType.returnType.it.value.value), refAccessTypeView(returnType))
              ) {
                isKnown = true;
              } else {
                isKnown = false;
              }
              // Joined with what another round has left, the same again gives that.
              if (!isKnown) {
                refEnv.set(instr.lvalue.identifier, {
                  kind: RefAccessTypeKind.Structure,
                  value: null,
                  fnType: new RefFnType(readRefEffect, access, Rc.of<RefAccessType, Gc<Ref<RefAccessType>>>(boxed(returnType))),
                });
              }
              break matched;
            }
            let returnType: RefAccessType = { kind: RefAccessTypeKind.None };
            let didError: boolean = false;
            const refAccessType = refEnv.get(property.identifier);
            if (refAccessType !== null && refAccessType.kind === RefAccessTypeKind.Structure && refAccessType.fnType !== null) {
              const fnTy = refAccessType.fnType;
              returnType = cloneRefAccessType(fnTy.returnType.it.value.value);
              if (fnTy.readRefEffect) {
                didError = true;
                errors.push(functionAccessesRef(property.loc, fnTy.access));
              }
            }
            if (!didError && refEnv.mayReport()) {
              const isRefLvalue = refEnv.isRefType(instr.lvalue.identifier);
              const calleeIdentifier = identifiers[property.identifier];
              const calleeType = types[calleeIdentifier.type_];
              let result: HookKind | null | undefined;
              try {
                result = env.getHookKindForType(calleeType);
              } catch (e) {
                if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
                result = undefined;
              }
              const hookKind = result !== undefined ? result : null;
              if (
                isRefLvalue ||
                (hookKind !== null &&
                  !(hookKind !== null && hookKind === HookKind.UseState) &&
                  !(hookKind !== null && hookKind === HookKind.UseReducer))
              ) {
                eachOperand(instr.value, functions, operand => {
                  validateNoDirectRefValueAccess(errors, operand, refEnv);
                });
              } else {
                if (interpolatedAsJsx === null) interpolatedAsJsx = collectInterpolatedAsJsx(func);
                if (interpolatedAsJsx.contains(instr.lvalue.identifier)) {
                  eachOperand(instr.value, functions, operand => {
                    validateNoRefValueAccess(errors, refEnv, operand);
                  });
                } else if (hookKind === null && instr.effects !== null) {
                  const visitedEffects = pinned(
                    HashSet.default2<[IdentifierId, boolean], typeof OfIdentifierIdAndBoolean>(OfIdentifierIdAndBoolean),
                  );
                  // A call with n arguments has about n * n effects.
                  let frozen: Pinned<HashSet<IdentifierId, typeof OfIdentifierId>> | null = null as Pinned<
                    HashSet<IdentifierId, typeof OfIdentifierId>
                  > | null;
                  for (const effect of instr.effects.all()) {
                    let place2: Pinned<Place>;
                    let refPassed: boolean | null;
                    switch (effect.kind) {
                      case AliasingEffectKind.Freeze:
                        place2 = effect.value;
                        refPassed = false;
                        break;
                      case AliasingEffectKind.Mutate:
                        place2 = effect.value;
                        refPassed = true;
                        break;
                      case AliasingEffectKind.MutateTransitive:
                        place2 = effect.value;
                        refPassed = true;
                        break;
                      case AliasingEffectKind.MutateConditionally:
                        place2 = effect.value;
                        refPassed = true;
                        break;
                      case AliasingEffectKind.MutateTransitiveConditionally:
                        place2 = effect.value;
                        refPassed = true;
                        break;
                      case AliasingEffectKind.Render:
                        place2 = effect.place;
                        refPassed = true;
                        break;
                      case AliasingEffectKind.Capture:
                        place2 = effect.from;
                        refPassed = true;
                        break;
                      case AliasingEffectKind.Alias:
                        place2 = effect.from;
                        refPassed = true;
                        break;
                      case AliasingEffectKind.MaybeAlias:
                        place2 = effect.from;
                        refPassed = true;
                        break;
                      case AliasingEffectKind.Assign:
                        place2 = effect.from;
                        refPassed = true;
                        break;
                      case AliasingEffectKind.CreateFrom:
                        place2 = effect.from;
                        refPassed = true;
                        break;
                      case AliasingEffectKind.ImmutableCapture:
                        place2 = effect.from;
                        refPassed = null;
                        break;
                      case AliasingEffectKind.Create:
                      case AliasingEffectKind.CreateFunction:
                      case AliasingEffectKind.Apply:
                      case AliasingEffectKind.Impure:
                      case AliasingEffectKind.MutateFrozen:
                      case AliasingEffectKind.MutateGlobal:
                        continue;
                    }
                    const place22 = place2;
                    if (!isReportedWhenPassed(refEnv, place22)) continue;
                    let refPassed2: boolean;
                    if (refPassed !== null) {
                      refPassed2 = refPassed;
                    } else {
                      if (frozen === null) {
                        const effects: Pinned<Vec<AliasingEffect>> | null = instr.effects;
                        const aliasingEffects: Lasting<Pinned<Vec<AliasingEffect>>[]> = effects !== null ? [effects] : [];
                        const set = pinned(HashSet.default2<IdentifierId, typeof OfIdentifierId>(OfIdentifierId));
                        for (const part of aliasingEffects) {
                          for (const aliasingEffect of part.all()) {
                            const identifierId = aliasingEffect.kind === AliasingEffectKind.Freeze ? aliasingEffect.value.identifier : null;
                            if (identifierId === null) continue;
                            set.insert(identifierId);
                          }
                        }
                        frozen = set;
                      }
                      const places = frozen.places;
                      const state = fxBuildHasherBuildHasher();
                      identifierIdHash(place22.identifier, state);
                      refPassed2 = places.find(state.finish(), i2 => frozen!.all.room[i2] === place22.identifier) === null;
                    }
                    if (visitedEffects.insert([place22.identifier, refPassed2])) {
                      if (refPassed2) validateNoRefPassedToFunction(errors, refEnv, place22, place22.loc);
                      else validateNoDirectRefValueAccess(errors, place22, refEnv);
                    }
                  }
                } else {
                  eachOperand(instr.value, functions, operand => {
                    validateNoRefPassedToFunction(errors, refEnv, operand, operand.loc);
                  });
                }
              }
            }
            refEnv.set(instr.lvalue.identifier, returnType);
            break matched;
          }
          const refAccessType = refEnv.get(object2.identifier);
          const target = refAccessType !== null ? cloneRefAccessType(refAccessType) : null;
          let foundSafe: boolean = false;
          if (instr.value.kind === InstructionValueKind.PropertyStore && target !== null && target.kind === RefAccessTypeKind.Ref) {
            const refId = target.refId;
            const all = safeBlocks.all();
            const pos = positionFrom(0, all.length, i2 => {
              const r = all[i2][1];
              return r === refId;
            });
            if (pos !== null) {
              safeBlocks.remove(pos);
              foundSafe = true;
            }
          }
          if (!foundSafe) validateNoRefUpdate(errors, refEnv, object2, instr.loc);
          const instrX = instr.value;
          if (instrX.kind === InstructionValueKind.ComputedDelete || instrX.kind === InstructionValueKind.ComputedStore) {
            validateNoRefValueAccess(errors, refEnv, instrX.property);
          }
          const x2 = instr.value;
          if (x2.kind === InstructionValueKind.ComputedStore || x2.kind === InstructionValueKind.PropertyStore) {
            const operand = x2.value;
            validateNoDirectRefValueAccess(errors, operand, refEnv);
            const refAccessType = refEnv.get(operand.identifier);
            const valueType = refAccessType !== null ? cloneRefAccessType(refAccessType) : null;
            if (valueType !== null && valueType.kind === RefAccessTypeKind.Structure) {
              let objectType: RefAccessType = valueType;
              if (target !== null) objectType = joinRefAccessTypes(objectType, target, refEnv.joins);
              refEnv.set(object2.identifier, objectType);
            }
          }
        }
        // Guard values are derived from ref.current, so they can only be used
        // in if statement targets
        if (refEnv.mayReportGuards()) {
          eachOperand(instr.value, functions, operand => {
            guardCheck(errors, operand, refEnv);
          });
        }
        if (!refEnv.hasRefTypes) continue;
        if (refEnv.isRefType(instr.lvalue.identifier)) {
          const refAccessType = refEnv.get(instr.lvalue.identifier);
          if (!(refAccessType !== null && refAccessType.kind === RefAccessTypeKind.Ref)) {
            const refEnvRefAccessType = refEnv.get(instr.lvalue.identifier);
            const existing: RefAccessType =
              refEnvRefAccessType !== null ? cloneRefAccessType(refEnvRefAccessType) : { kind: RefAccessTypeKind.None };
            refEnv.set(
              instr.lvalue.identifier,
              joinRefAccessTypes(existing, { kind: RefAccessTypeKind.Ref, refId: refEnv.joins.nextRefId() }, refEnv.joins),
            );
          }
        }
        if (refEnv.typeKind(instr.lvalue.identifier) === TypeKind.RefValue) {
          const refAccessType = refEnv.get(instr.lvalue.identifier);
          if (!(refAccessType !== null && refAccessType.kind === RefAccessTypeKind.RefValue)) {
            const refEnvRefAccessType = refEnv.get(instr.lvalue.identifier);
            const existing: RefAccessType =
              refEnvRefAccessType !== null ? cloneRefAccessType(refEnvRefAccessType) : { kind: RefAccessTypeKind.None };
            refEnv.set(
              instr.lvalue.identifier,
              joinRefAccessTypes(existing, { kind: RefAccessTypeKind.RefValue, loc: instr.loc, refId: null }, refEnv.joins),
            );
          }
        }
      }
      // Check if terminal is an `if` — push safe block for guard
      const terminal = block.terminal;
      if (terminal.kind === TerminalKind.If) {
        const { test, fallthrough } = terminal;
        const refAccessType = refEnv.get(test.identifier);
        if (refAccessType !== null && refAccessType.kind === RefAccessTypeKind.Guard) {
          const refId = refAccessType.refId;
          if (
            !safeBlocks.all().some(([, r]) => {
              return r === refId;
            })
          ) {
            safeBlocks.push([fallthrough, refId]);
          }
        }
      }
      const isReturn = block.terminal.kind === TerminalKind.Return;
      // Process terminal operands
      if (!isReturn && !refEnv.mayReport()) continue;
      const iterator = pinned(terminalOperands(block.terminal));
      for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
        if (!isReturn) {
          validateNoRefValueAccess(errors, refEnv, operand);
          if (block.terminal.kind !== TerminalKind.If) guardCheck(errors, operand, refEnv);
        } else {
          // Allow functions containing refs to be returned, but not direct ref values
          validateNoDirectRefValueAccess(errors, operand, refEnv);
          guardCheck(errors, operand, refEnv);
          const ty = refEnv.get(operand.identifier);
          if (ty !== null) returnValues.push(cloneRefAccessType(ty));
        }
      }
    }
    if (errors.length !== 0) return { kind: RefAccessTypeKind.None };
    // No round follows the last: that it changed something says that the environment did not converge.
    isSettled = iteration < 9 && refEnv.isSettledSince(round);
    if (isSettled) refEnv.resetChanged();
  }
  if (refEnv.changed) {
    errors.push(CompilerDiagnostic.new(ErrorCategory.Invariant, "Ref type environment did not converge", null));
    return { kind: RefAccessTypeKind.None };
  }
  return joinRefAccessTypesMany(returnValues.all(), refEnv.joins);
}
