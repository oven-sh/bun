import { ch } from "dough";
import { Parts, isSame, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { BytesMap } from "../rust/maps.ts";
import { innerIndex, refOrNull } from "./base/ref.ts";
import { addToFilter, mayBeInFilter } from "./by-hand.ts";
import { countOf } from "./base/text.ts";
import { INVALID_NESTED_SCOPE_SLOT, SlotNamespace, Sym } from "./ast-symbol.ts";
import {
  GLOBAL_NO_SIDE_EFFECT_FUNCTION_CALLS_SAFE_FOR_TO_STRING,
  GLOBAL_NO_SIDE_EFFECT_PROPERTY_ACCESSES,
} from "./parser-defines-table.ts";
import { Ast } from "./ast-result.ts";
import { CallUnwrap } from "./ast-e.ts";
import { ExprTag } from "./ast-expr.ts";
import type { ExprData } from "./ast-expr.ts";
import { slotCountsDefault, slotCountsUnionMax } from "./ast-nodes.ts";
import type { SlotCounts } from "./ast-nodes.ts";
import { Scope } from "./ast-scope.ts";

export const enum ParseResultKind {
  AlreadyBundled,
  Cached,
  Ast,
}
export type ParseResult =
  | { readonly kind: ParseResultKind.AlreadyBundled; readonly value: AlreadyBundled }
  | { readonly kind: ParseResultKind.Cached }
  | { readonly kind: ParseResultKind.Ast; readonly value: Ast };

export const enum AlreadyBundled {
  Bun,
  BunCjs,
  Bytecode,
  BytecodeCjs,
}

function defineFlagsDefault(): DefineFlags {
  return 0;
}

class DotDefine {
  constructor(
    readonly parts: Bytes[],
    public data: DefineData,
  ) {}
}

/**
 * Bit-packed flags (LSB-first): 3 padding bits, `valueless`,
 * `can_be_removed_if_unused`, `call_can_be_unwrapped_if_unused`
 * (`E.CallUnwrap`, 2 bits), `method_call_must_be_replaced_with_undefined`.
 */
type DefineFlags = u8;

const DEFINE_FLAGS_VALUELESS_SHIFT = 3;

const DEFINE_FLAGS_CAN_BE_REMOVED_SHIFT = 4;

const DEFINE_FLAGS_CALL_UNWRAP_SHIFT = 5;

const DEFINE_FLAGS_CALL_UNWRAP_MASK = (3 << DEFINE_FLAGS_CALL_UNWRAP_SHIFT) & 0xff;

const DEFINE_FLAGS_METHOD_CALL_UNDEF_SHIFT = 7;

function defineFlagsValueless(defineFlags: DefineFlags): boolean {
  "use inline";
  return ((defineFlags >> DEFINE_FLAGS_VALUELESS_SHIFT) & 1) !== 0;
}

function defineFlagsSetValueless(defineFlags: DefineFlags, v: boolean): DefineFlags {
  "use inline";
  return (defineFlags & (~((1 << DEFINE_FLAGS_VALUELESS_SHIFT) & 0xff) & 0xff)) | (((v ? 1 : 0) << DEFINE_FLAGS_VALUELESS_SHIFT) & 0xff);
}

function defineFlagsCanBeRemovedIfUnused(defineFlags: DefineFlags): boolean {
  "use inline";
  return ((defineFlags >> DEFINE_FLAGS_CAN_BE_REMOVED_SHIFT) & 1) !== 0;
}

function defineFlagsSetCanBeRemovedIfUnused(defineFlags: DefineFlags, v: boolean): DefineFlags {
  "use inline";
  return (
    (defineFlags & (~((1 << DEFINE_FLAGS_CAN_BE_REMOVED_SHIFT) & 0xff) & 0xff)) |
    (((v ? 1 : 0) << DEFINE_FLAGS_CAN_BE_REMOVED_SHIFT) & 0xff)
  );
}

function defineFlagsCallCanBeUnwrappedIfUnused(defineFlags: DefineFlags): CallUnwrap {
  "use inline";
  const it = (defineFlags & DEFINE_FLAGS_CALL_UNWRAP_MASK) >> DEFINE_FLAGS_CALL_UNWRAP_SHIFT;
  if (it === 1) return CallUnwrap.IfUnused;
  if (it === 2) return CallUnwrap.IfUnusedAndToStringSafe;
  return CallUnwrap.Never;
}

function defineFlagsSetCallCanBeUnwrappedIfUnused(defineFlags: DefineFlags, v: CallUnwrap): DefineFlags {
  "use inline";
  return (defineFlags & (~DEFINE_FLAGS_CALL_UNWRAP_MASK & 0xff)) | (((v & 3) << DEFINE_FLAGS_CALL_UNWRAP_SHIFT) & 0xff);
}

function defineFlagsMethodCallMustBeReplacedWithUndefined(defineFlags: DefineFlags): boolean {
  "use inline";
  return ((defineFlags >> DEFINE_FLAGS_METHOD_CALL_UNDEF_SHIFT) & 1) !== 0;
}

function defineFlagsSetMethodCallMustBeReplacedWithUndefined(defineFlags: DefineFlags, v: boolean): DefineFlags {
  "use inline";
  return (
    (defineFlags & (~((1 << DEFINE_FLAGS_METHOD_CALL_UNDEF_SHIFT) & 0xff) & 0xff)) |
    (((v ? 1 : 0) << DEFINE_FLAGS_METHOD_CALL_UNDEF_SHIFT) & 0xff)
  );
}

function defineFlagsCreate(
  valueless: boolean,
  canBeRemovedIfUnused: boolean,
  callCanBeUnwrappedIfUnused: CallUnwrap,
  methodCallMustBeReplacedWithUndefined: boolean,
): DefineFlags {
  let f: DefineFlags = 0;
  f = defineFlagsSetValueless(f, valueless);
  f = defineFlagsSetCanBeRemovedIfUnused(f, canBeRemovedIfUnused);
  f = defineFlagsSetCallCanBeUnwrappedIfUnused(f, callCanBeUnwrappedIfUnused);
  f = defineFlagsSetMethodCallMustBeReplacedWithUndefined(f, methodCallMustBeReplacedWithUndefined);
  return f;
}

/** Threads share it only through the read-only `Box<Define>`, and the `StoreRef`s in `value` point into immutable, process-lifetime AST stores. */
export class DefineData {
  constructor(
    readonly value: ExprData,
    readonly originalName: Bytes | null,
    readonly flags: DefineFlags,
  ) {}

  static init(options: DefineOptions): DefineData {
    return new DefineData(
      options.value,
      options.originalName !== null ? kept(options.originalName) : null,
      defineFlagsCreate(
        options.valueless,
        options.canBeRemovedIfUnused,
        options.callCanBeUnwrappedIfUnused,
        options.methodCallMustBeReplacedWithUndefined,
      ),
    );
  }

  getOriginalName(): Bytes | null {
    "use inline";
    const name = this.originalName;
    if (name !== null && name.length !== 0) return name;
    return null;
  }

  /** True if accessing this value is known to not have any side effects. */
  canBeRemovedIfUnused(): boolean {
    "use inline";
    return defineFlagsCanBeRemovedIfUnused(this.flags);
  }

  /** True if a call to this value is known to not have any side effects. */
  callCanBeUnwrappedIfUnused(): CallUnwrap {
    "use inline";
    return defineFlagsCallCanBeUnwrappedIfUnused(this.flags);
  }

  methodCallMustBeReplacedWithUndefined(): boolean {
    "use inline";
    return defineFlagsMethodCallMustBeReplacedWithUndefined(this.flags);
  }

  valueless(): boolean {
    "use inline";
    return defineFlagsValueless(this.flags);
  }

  static initBoolean(value: boolean): DefineData {
    let flags: DefineFlags = defineFlagsDefault();
    flags = defineFlagsSetCanBeRemovedIfUnused(flags, true);
    return new DefineData({ kind: ExprTag.EBoolean, value }, null, flags);
  }

  static merge(a: DefineData, b: DefineData): DefineData {
    return new DefineData(
      b.value,
      b.originalName,
      defineFlagsCreate(
        a.methodCallMustBeReplacedWithUndefined() || b.methodCallMustBeReplacedWithUndefined(),
        a.canBeRemovedIfUnused(),
        a.callCanBeUnwrappedIfUnused(),
        a.methodCallMustBeReplacedWithUndefined() || b.methodCallMustBeReplacedWithUndefined(),
      ),
    );
  }

  copy(): DefineData {
    return new DefineData(this.value, this.originalName, this.flags);
  }
}

/** Named-init shim. */
export class DefineOptions implements Value {
  constructor(
    readonly originalName: Bytes | null,
    readonly value: ExprData,
    readonly valueless: boolean,
    readonly canBeRemovedIfUnused: boolean,
    readonly callCanBeUnwrappedIfUnused: CallUnwrap,
    readonly methodCallMustBeReplacedWithUndefined: boolean,
  ) {}
}

export class Define {
  constructor(
    readonly identifiers: BytesMap<DefineData>,
    readonly dots: BytesMap<DotDefine[]>,
    /**
     * Which `DotFilter::bit`s the keys of `dots` set. The visitor asks
     * about every property access; nearly all miss, and this says so
     * without hashing the name.
     */
    readonly dotsFilter: Uint8Array,
    readonly dropDebugger: boolean,
  ) {}

  /** A table with only the globals that are known to have no side effects. */
  static withPureGlobals(dropDebugger: boolean, omitUnusedGlobalCalls: boolean): Define {
    const define = new Define(new BytesMap<DefineData>(), new BytesMap<DotDefine[]>(), new Uint8Array(4096), dropDebugger);
    const valueDefine = DefineData.init(new DefineOptions(null, { kind: ExprTag.EUndefined }, true, true, CallUnwrap.Never, false));
    for (const global of GLOBAL_NO_SIDE_EFFECT_PROPERTY_ACCESSES) define.insertGlobal(global, valueDefine);
    const toStringSafe = DefineData.init(
      new DefineOptions(null, { kind: ExprTag.EUndefined }, true, true, CallUnwrap.IfUnusedAndToStringSafe, false),
    );
    const callDefine = omitUnusedGlobalCalls ? toStringSafe : valueDefine;
    for (const global of GLOBAL_NO_SIDE_EFFECT_FUNCTION_CALLS_SAFE_FOR_TO_STRING) define.insertGlobal(global, callDefine);
    return define;
  }

  insertGlobal(global: Fixed<Bytes>, valueDefine: DefineData): void {
    const key = global[global.length - 1];
    const parts: Bytes[] = [];
    for (const x of global) parts.push(x);
    addToFilter(this.dotsFilter, key);
    const dotDefine = new DotDefine(parts, valueDefine.copy());
    const existing = this.dots.get(key);
    if (existing !== null) {
      existing.push(dotDefine);
      return;
    }
    this.dots.set(key, [dotDefine]);
  }

  /**
   * The dot defines whose last part is `name` (`NODE_ENV` for
   * `process.env.NODE_ENV`).
   */
  dotsFor(name: Uint8Array): View<DotDefine[]> | null {
    "use inline";
    if (!mayBeInFilter(this.dotsFilter, name)) return null;
    return this.dots.get(name);
  }

  insert(key: Bytes, value: DefineData): void {
    // If it has a dot, then it's a DotDefine. e.g. process.env.NODE_ENV
    const lastDot = key.lastIndexOf(ch("."));
    if (lastDot >= 0) {
      const tail = key.subarray(lastDot + 1, key.length);
      const remainder = key.subarray(0, lastDot);
      const count = countOf(remainder, ch(".")) + 1;
      const parts: Bytes[] = [];
      const items = new Parts(remainder, ".");
      for (;;) {
        const split = items.next();
        if (split === null) break;
        parts.push(kept(split));
      }
      parts.push(tail);
      addToFilter(this.dotsFilter, tail);
      const existing = this.dots.get(tail);
      if (existing !== null) {
        for (let i = 0; i < existing.length; i++) {
          const part = existing[i];
          if (arePartsEqual(part.parts, parts)) {
            part.data = DefineData.merge(part.data, value);
            return;
          }
        }
        existing.push(new DotDefine(parts, value));
        return;
      }
      this.dots.set(tail, [new DotDefine(parts, value)]);
    } else {
      // e.g. IS_BROWSER
      this.identifiers.set(key, value);
    }
  }
}

function arePartsEqual(a: Bytes[], b: Bytes[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!isSame(a[i], b[i])) return false;
  return true;
}

export function assignNestedScopeSlots(moduleScope: Scope, symbols: Sym[]): SlotCounts {
  const slotCounts = slotCountsDefault();
  const sortedMembers: u32[] = [];
  for (let each = moduleScope.members.first; each !== null; each = each.next) {
    const member = each.member;
    symbols[innerIndex(member.ref)].nestedScopeSlot = VALID_SLOT;
  }
  for (const ref of moduleScope.generated) symbols[innerIndex(ref)].nestedScopeSlot = VALID_SLOT;
  for (const child of moduleScope.children) {
    // `StoreRef<Scope>: Deref<Target = Scope>` — safe arena-backed deref.
    slotCountsUnionMax(slotCounts, assignNestedScopeSlotsHelper(sortedMembers, child, symbols, slotCountsDefault()));
  }
  // Then set the nested scope slots of top-level symbols back to zero. Top-
  // level symbols are not supposed to have nested scope slots.
  for (let each2 = moduleScope.members.first; each2 !== null; each2 = each2.next) {
    const member2 = each2.member;
    symbols[innerIndex(member2.ref)].nestedScopeSlot = INVALID_NESTED_SCOPE_SLOT;
  }
  for (const ref of moduleScope.generated) symbols[innerIndex(ref)].nestedScopeSlot = INVALID_NESTED_SCOPE_SLOT;
  return slotCounts;
}

const VALID_SLOT = 0;

function assignNestedScopeSlotsHelper(sortedMembers: u32[], scope: Scope, symbols: Sym[], slotToCopy: SlotCounts): SlotCounts {
  const slot: SlotCounts = new Uint32Array(5);
  slot.set(slotToCopy);
  // Sort member map keys for determinism
  sortedMembers.length = 0;
  for (let each = scope.members.first; each !== null; each = each.next) {
    const member = each.member;
    sortedMembers.push(innerIndex(member.ref));
  }
  sortedMembers.sort((a, b) => a - b);
  // Assign slots for this scope's symbols. Only do this if the slot is
  // not already assigned. Nested scopes have copies of symbols from parent
  // scopes and we want to use the slot from the parent scope, not child scopes.
  for (const innerIndex2 of sortedMembers) {
    const symbol = symbols[innerIndex2];
    const ns: SlotNamespace = symbol.slotNamespace();
    if (ns !== SlotNamespace.MustNotBeRenamed && symbol.getNestedScopeSlot() === null) {
      symbol.nestedScopeSlot = slot[ns];
      slot[ns]++;
    }
  }
  for (const ref of scope.generated) {
    const symbol = symbols[innerIndex(ref)];
    const ns: SlotNamespace = symbol.slotNamespace();
    if (ns !== SlotNamespace.MustNotBeRenamed && symbol.getNestedScopeSlot() === null) {
      symbol.nestedScopeSlot = slot[ns];
      slot[ns]++;
    }
  }
  // Labels are always declared in a nested scope, so we don't need to check.
  const ref = refOrNull(scope.labelRef);
  if (ref !== null) {
    const symbol = symbols[innerIndex(ref)];
    const ns: SlotNamespace = SlotNamespace.Label;
    symbol.nestedScopeSlot = slot[ns];
    slot[ns]++;
  }
  // Assign slots for the symbols of child scopes
  const slotCounts: SlotCounts = new Uint32Array(5);
  slotCounts.set(slot);
  for (const child of scope.children) {
    // `StoreRef<Scope>: Deref<Target = Scope>` — safe arena-backed deref.
    slotCountsUnionMax(slotCounts, assignNestedScopeSlotsHelper(sortedMembers, child, symbols, slot));
  }
  return slotCounts;
}
