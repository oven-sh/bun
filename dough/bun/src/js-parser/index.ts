"use on demand";
import { bytesOf64, orderOfBytes } from "../../rust/buf.ts";
import { type Bytes, bytesOf, isSame, isText, kept, startsWith } from "../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { aim, aimed } from "../../rust/pointers.ts";
import { wrappingMulUsize } from "../../rust/rare.ts";
import { Vec, mappedList, pinned, roomy, sortPart, vecOf } from "../../rust/vec.ts";
import { bitOf, ch, int, letters, u64, wrapU64 } from "dough";
import type { Ast } from "../ast/ast-result.ts";
import { CallUnwrap, type EString, Undefined } from "../ast/e.ts";
import { type Data, DataKind } from "../ast/expr.ts";
import { NamespaceAlias } from "../ast/g.ts";
import { type AstRef, type Loc, REF_NONE, refInnerIndex, refToNullable } from "../ast/index.ts";
import { slotCountsUnionMax, storeRefAsPtr } from "../ast/nodes.ts";
import { Kind as AstScopeKind, Member, type MembersIter, Scope, membersIter, membersIterNext, membersLen } from "../ast/scope.ts";
import { type AstSymbol, INVALID_NESTED_SCOPE_SLOT, Kind as AstSymbolKind, SlotNamespace } from "../ast/symbol.ts";
import { type TSNamespaceMember, type TSNamespaceScope, dataIsEnum } from "../ast/ts.ts";
import { astBox_NamespaceAlias } from "../bun-alloc/index.ts";
import { immutableCountChar, immutableLastIndexOfChar, split } from "../bun-core/string/immutable.ts";
import { type StringArrayHashMap, StringHashMap } from "../collections/array-hash-map.ts";
import { vecSlice } from "../collections/vec-ext.ts";
import { OfBytes3 } from "../common/manuals.ts";
import { copied5U32 } from "../common/members.ts";
import {
  GLOBAL_NO_SIDE_EFFECT_FUNCTION_CALLS_SAFE_FOR_TO_STRING,
  GLOBAL_NO_SIDE_EFFECT_PROPERTY_ACCESSES,
  lookupPureGlobalIdentifier,
  pureGlobalIdentifierValueValue,
} from "./defines-table.ts";
import { rangeOfIdentifier } from "./lexer.ts";
import { moduleScopeMut, newSymbol, pLog, recordUsageImpl, setMustNotBeRenamedThroughLinks } from "./p.ts";
import type { P } from "./parse/index.ts";
import { FindSymbolResult } from "./parser.ts";
import { Wyhash } from "../wyhash/index.ts";

function filled64U64(x: u64): Lasting<u64[]> {
  "use inline";
  return pinned(new Room64U64(new Array<u64>(64).fill(x))).all;
}

export function findSymbol<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT_, SCAN_ONLY>,
  loc: Loc,
  name: Bytes,
): FindSymbolResult {
  return findSymbolWithRecordUsage(self, loc, name, true);
}

export function findSymbolWithRecordUsage<TYPESCRIPT_ extends boolean, SCAN_ONLY extends boolean, RECORD_USAGE extends Exact<boolean>>(
  self: P<TYPESCRIPT_, SCAN_ONLY>,
  loc: Loc,
  name: Bytes,
  recordUsage: RECORD_USAGE,
): FindSymbolResult {
  // Every `break 'brk` below assigns `declareLoc` first; the one
  // early-`return` builds its own `FindSymbolResult` without reading it.
  let isInsideWithScope: boolean = false;
  let scopeUse: boolean = true;
  // This function can show up in profiling.
  // That's part of why we do this.
  // Instead of rehashing `name` for every scope, we do it just once.
  const hash = Scope.getMemberHash(name);
  let declareLoc: i32;
  let ref_: AstRef;
  block: {
    // `Scope.parent` is an arena-backref `Option<StoreRef<Scope>>`; walk via the
    // safe `StoreRef` wrapper (Deref) instead of a raw-ptr loop.
    let current: Pinned<Scope> | null = self.currentScope;
    let didForbidArguments: boolean = false;
    for (;;) {
      if (current === null) break;
      // Track if we're inside a "with" statement body
      if (storeRefAsPtr<Pinned<Scope>>(current)!.kind === AstScopeKind.With) isInsideWithScope = true;
      // Forbid referencing "arguments" inside class bodies
      if (storeRefAsPtr<Pinned<Scope>>(current)!.forbidArguments && !didForbidArguments && isText(name, "arguments")) {
        const r = rangeOfIdentifier(self.source, loc);
        pLog(self).addRangeErrorFmt(self.source, r, `Cannot access "${asUtf8(name)}" here`);
        didForbidArguments = true;
      }
      // Is the symbol a member of this scope?
      const member = storeRefAsPtr<Pinned<Scope>>(current)!.getMemberWithHash(name, hash);
      if (member !== null) {
        declareLoc = member.loc;
        // Unbound globals live in the module scope.
        scopeUse =
          self.trackScopeUses &&
          (storeRefAsPtr<Pinned<Scope>>(current)!.parent !== null ||
            self.symbols.room[refInnerIndex(member.ref_)].kind !== AstSymbolKind.Unbound);
        ref_ = member.ref_;
        break block;
      }
      // Is the symbol a member of this scope's TypeScript namespace?
      // `scope.tsNamespace` is only assigned behind `IS_TYPESCRIPT_ENABLED`
      // guards, so the probe is dead for JS inputs — gate it so the
      // load+branch fold away in the `TYPESCRIPT == false` monomorphization.
      if (self.typescript) {
        const tsNamespace = storeRefAsPtr<Pinned<Scope>>(current)!.tsNamespace;
        if (tsNamespace !== null) {
          const tsNamespace2 = tsNamespace as Pinned<TSNamespaceScope>;
          const ts = storeRefAsPtr<Pinned<TSNamespaceScope>>(tsNamespace2)!;
          const exported = storeRefAsPtr<Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>>>(ts.exportedMembers)!;
          const member = exported.get(name);
          if (member !== null) {
            if (dataIsEnum(member.data) === ts.isEnumScope) {
              declareLoc = member.loc;
              // If this is an identifier from a sibling TypeScript namespace, then we're
              // going to have to generate a property access instead of a simple reference.
              // Lazily-generate an identifier that represents this property access.
              // Split into get-then-insert so the &mut self borrow
              // (self.new_symbol) does not overlap the map borrow.
              const existing = ts.propertyAccesses.get(name);
              if (existing !== null) {
                ref_ = existing;
                break block;
              }
              const argRef = ts.argRef;
              const newRef = newSymbol(self, AstSymbolKind.Other, name);
              // Re-borrow ts_namespace mutably after &mut self.
              const tsMut = storeRefAsPtr<Pinned<TSNamespaceScope>>(tsNamespace2)!;
              tsMut.propertyAccesses.insert(name, newRef);
              const next = astBox_NamespaceAlias(
                new NamespaceAlias(
                  /* namespaceRef */ argRef,
                  /* alias */ name,
                  /* wasOriginallyPropertyAccess */ false,
                  /* importRecordIndex */ 0xffffffff,
                ),
              );
              self.symbols.room[refInnerIndex(newRef)].namespaceAlias = next;
              ref_ = newRef;
              break block;
            }
          }
        }
      }
      current = storeRefAsPtr<Pinned<Scope>>(current)!.parent;
    }
    // Allocate an "unbound" symbol
    if (!recordUsage) return new FindSymbolResult(REF_NONE, loc, isInsideWithScope);
    const gpe = moduleScopeMut(self).getOrPutMemberWithHash(name, hash);
    // I don't think this happens?
    if (gpe.foundExisting) {
      const existing = aimed<Member>(gpe.valuePtr);
      declareLoc = existing.loc;
      ref_ = existing.ref_;
      break block;
    }
    // gpe borrows self.module_scope while self.new_symbol needs &mut self.
    // Drop gpe, allocate, then re-insert.
    const newRef = newSymbol(self, AstSymbolKind.Unbound, name);
    if (self.options.features.injectJestGlobals) self.jest.didDeclareUnbound(name, newRef);
    const next = new Member(newRef, loc);
    const membersgetorput = moduleScopeMut(self).getOrPutMemberWithHash(name, hash);
    aim<Member>(membersgetorput.valuePtr, next);
    declareLoc = loc;
    scopeUse = false;
    ref_ = newRef;
    break block;
  }
  // If we had to pass through a "with" statement body to get to the symbol
  // declaration, then this reference could potentially also refer to a
  // property on the target object of the "with" statement. We must not rename
  // it or we risk changing the behavior of the code.
  if (isInsideWithScope) setMustNotBeRenamedThroughLinks(self, ref_);
  // Track how many times we've referenced this symbol
  if (recordUsage) recordUsageImpl(self, ref_, scopeUse);
  return new FindSymbolResult(ref_, declareLoc, isInsideWithScope);
}

export const NAMESPACE: Bytes = bytesOf("macro");

export const NAMESPACE_WITH_COLON: Bytes = bytesOf("macro:");

export function isMacroPath(str_: Bytes): boolean {
  return startsWith(str_, NAMESPACE_WITH_COLON);
}

export class MacroContext implements Value {
  constructor(
    /** A `Transpiler`, which this crate cannot name. */
    readonly transpiler: unknown,
    /** A structured clone, for every call. */
    readonly lastArgument: Bytes | null,
  ) {}

  static new(transpiler: unknown, lastArgument: Bytes | null): MacroContext {
    return new MacroContext(transpiler, lastArgument);
  }
}

export const enum ResultKind {
  AlreadyBundled,
  Cached,
  Ast,
}
export type Result =
  | { readonly kind: ResultKind.AlreadyBundled; readonly value: AlreadyBundled }
  | { readonly kind: ResultKind.Cached }
  | { readonly kind: ResultKind.Ast; readonly value: Pinned<Ast> };

export const enum AlreadyBundled {
  Bun,
  BunCjs,
  Bytecode,
  BytecodeCjs,
}

export class DotDefine implements Value {
  constructor(
    readonly parts: Inline<Pinned<Vec<Bytes>>>,
    readonly data: Inline<Pinned<DefineData>>,
  ) {}
}

/**
 * Bit-packed flags (LSB-first): 3 padding bits, `valueless`,
 * `canBeRemovedIfUnused`, `callCanBeUnwrappedIfUnused`
 * (`E.CallUnwrap`, 2 bits), `methodCallMustBeReplacedWithUndefined`.
 */
type Flags = u8;

const FLAGS_VALUELESS_SHIFT: u8 = 3;

const FLAGS_CAN_BE_REMOVED_SHIFT: u8 = 4;

const FLAGS_CALL_UNWRAP_SHIFT: u8 = 5;

const FLAGS_CALL_UNWRAP_MASK: u8 = 3 << FLAGS_CALL_UNWRAP_SHIFT;

const FLAGS_METHOD_CALL_UNDEF_SHIFT: u8 = 7;

function flagsValueless(self: Flags): boolean {
  "use inline";
  return ((self >> FLAGS_VALUELESS_SHIFT) & 1) !== 0;
}

function flagsSetValueless(self: Flags, v: boolean): Flags {
  "use inline";
  self = (self & (~(1 << FLAGS_VALUELESS_SHIFT) & 255)) | (bitOf(v) << FLAGS_VALUELESS_SHIFT);
  return self;
}

function flagsCanBeRemovedIfUnused(self: Flags): boolean {
  "use inline";
  return ((self >> FLAGS_CAN_BE_REMOVED_SHIFT) & 1) !== 0;
}

function flagsSetCanBeRemovedIfUnused(self: Flags, v: boolean): Flags {
  "use inline";
  self = (self & (~(1 << FLAGS_CAN_BE_REMOVED_SHIFT) & 255)) | (bitOf(v) << FLAGS_CAN_BE_REMOVED_SHIFT);
  return self;
}

function flagsCallCanBeUnwrappedIfUnused(self: Flags): CallUnwrap {
  "use inline";
  // 2-bit field; `E.CallUnwrap` only has discriminants 0/1/2, so
  // an explicit match keeps bit-pattern 3 sound.
  const x = (self & FLAGS_CALL_UNWRAP_MASK) >> FLAGS_CALL_UNWRAP_SHIFT;
  if (x === 1) return CallUnwrap.IfUnused;
  if (x === 2) return CallUnwrap.IfUnusedAndToStringSafe;
  return CallUnwrap.Never;
}

function flagsSetCallCanBeUnwrappedIfUnused(self: Flags, v: CallUnwrap): Flags {
  "use inline";
  self = (self & (~FLAGS_CALL_UNWRAP_MASK & 255)) | ((v & 3) << FLAGS_CALL_UNWRAP_SHIFT);
  return self;
}

function flagsMethodCallMustBeReplacedWithUndefined(self: Flags): boolean {
  "use inline";
  return ((self >> FLAGS_METHOD_CALL_UNDEF_SHIFT) & 1) !== 0;
}

function flagsSetMethodCallMustBeReplacedWithUndefined(self: Flags, v: boolean): Flags {
  "use inline";
  self = (self & (~(1 << FLAGS_METHOD_CALL_UNDEF_SHIFT) & 255)) | (bitOf(v) << FLAGS_METHOD_CALL_UNDEF_SHIFT);
  return self;
}

export function newFlags(
  valueless: boolean,
  canBeRemovedIfUnused: boolean,
  callCanBeUnwrappedIfUnused: CallUnwrap,
  methodCallMustBeReplacedWithUndefined: boolean,
): Flags {
  let f: Flags = 0;
  f = flagsSetValueless(f, valueless);
  f = flagsSetCanBeRemovedIfUnused(f, canBeRemovedIfUnused);
  f = flagsSetCallCanBeUnwrappedIfUnused(f, callCanBeUnwrappedIfUnused);
  f = flagsSetMethodCallMustBeReplacedWithUndefined(f, methodCallMustBeReplacedWithUndefined);
  return f;
}

/** Threads share it only through the read-only `Box<Define>`, and the `StoreRef`s in `value` point into immutable, process-lifetime AST stores. */
export class DefineData implements Value {
  constructor(
    public value: Data,
    public originalName: Bytes | null,
    public flags: Flags,
  ) {}

  become(this: Pinned<DefineData>, other: DefineData): void {
    this.value = other.value;
    this.originalName = other.originalName;
    this.flags = other.flags;
  }

  moved(): DefineData {
    return new DefineData(this.value, this.originalName, this.flags);
  }

  clone(this: Pinned<DefineData>): DefineData {
    const originalName = this.originalName;
    return new DefineData(this.value, originalName !== null ? kept(originalName) : null, this.flags);
  }

  static init(options: Pinned<Options>): DefineData {
    "use inline";
    const originalName = options.originalName;
    return new DefineData(
      options.value,
      originalName !== null ? kept(originalName) : null,
      newFlags(
        options.valueless,
        options.canBeRemovedIfUnused,
        options.callCanBeUnwrappedIfUnused,
        options.methodCallMustBeReplacedWithUndefined,
      ),
    );
  }

  getOriginalName(this: Pinned<DefineData>): Bytes | null {
    "use inline";
    const name = this.originalName;
    if (name !== null && name.length !== 0) return name;
    return null;
  }

  /** True if accessing this value is known to not have any side effects. */
  canBeRemovedIfUnused(this: Pinned<DefineData>): boolean {
    return flagsCanBeRemovedIfUnused(this.flags);
  }

  /** True if a call to this value is known to not have any side effects. */
  callCanBeUnwrappedIfUnused(this: Pinned<DefineData>): CallUnwrap {
    "use inline";
    return flagsCallCanBeUnwrappedIfUnused(this.flags);
  }

  methodCallMustBeReplacedWithUndefined(this: Pinned<DefineData>): boolean {
    return flagsMethodCallMustBeReplacedWithUndefined(this.flags);
  }

  valueless(this: Pinned<DefineData>): boolean {
    return flagsValueless(this.flags);
  }

  static initBoolean(value: boolean): DefineData {
    let flags: Flags = 0;
    flags = flagsSetCanBeRemovedIfUnused(flags, true);
    return new DefineData({ kind: DataKind.EBoolean, value }, null, flags);
  }

  static initStaticString(str: Pinned<EString>): DefineData {
    let flags: Flags = 0;
    flags = flagsSetCanBeRemovedIfUnused(flags, true);
    return new DefineData({ kind: DataKind.EString, value: str }, null, flags);
  }

  static merge(a: Pinned<DefineData>, b: Pinned<DefineData>): DefineData {
    "use inline";
    // TODO: investigate if this is correct. This is what it was before.
    return new DefineData(
      b.value,
      b.originalName,
      newFlags(
        a.methodCallMustBeReplacedWithUndefined() || b.methodCallMustBeReplacedWithUndefined(),
        a.canBeRemovedIfUnused(),
        a.callCanBeUnwrappedIfUnused(),
        a.methodCallMustBeReplacedWithUndefined() || b.methodCallMustBeReplacedWithUndefined(),
      ),
    );
  }
}

/** Named-init shim. */
export class Options implements Value {
  constructor(
    public originalName: Bytes | null,
    readonly value: Data,
    readonly valueless: boolean,
    readonly canBeRemovedIfUnused: boolean,
    readonly callCanBeUnwrappedIfUnused: CallUnwrap,
    readonly methodCallMustBeReplacedWithUndefined: boolean,
  ) {}
}

export class Define implements Value {
  constructor(
    readonly identifiers: Inline<Pinned<StringHashMap<Pinned<DefineData>, Vec<Pinned<DefineData>>, typeof OfBytes3>>>,
    readonly dots: Inline<Pinned<StringHashMap<Pinned<Vec<Pinned<DotDefine>>>, Vec<Pinned<Vec<Pinned<DotDefine>>>>, typeof OfBytes3>>>,
    /**
     * Which `DotFilter::bit`s the keys of `dots` set. The visitor asks
     * about every property access; nearly all miss, and this says so
     * without hashing the name.
     */
    readonly dotsFilter: Inline<Lasting<u64[]>, 64>,
    readonly dropDebugger: boolean,
    /** `hashUserInputs` of this table's inputs, for the runtime transpiler cache key. */
    public userHash: u64 | null,
  ) {}

  moved(): Define {
    return new Define(this.identifiers.moved(), this.dots.moved(), this.dotsFilter.slice(), this.dropDebugger, this.userHash);
  }

  copy(): Define {
    return new Define(this.identifiers.moved(), this.dots.moved(), this.dotsFilter.slice(), this.dropDebugger, this.userHash);
  }

  static default(): Define {
    "use inline";
    return new Define(
      /* identifiers */ StringHashMap.default2(OfBytes3),
      /* dots */ StringHashMap.default2(OfBytes3),
      /* dotsFilter */ dotFilterDefault().slice(),
      /* dropDebugger */ false,
      /* userHash */ null,
    );
  }

  /** A table with only the globals that are known to have no side effects. */
  static withPureGlobals(dropDebugger: boolean, omitUnusedGlobalCalls: boolean): Pinned<Define> {
    const define = pinned(
      new Define(
        /* identifiers */ StringHashMap.default2(OfBytes3),
        /* dots */ StringHashMap.default2(OfBytes3),
        /* dotsFilter */ dotFilterDefault().slice(),
        dropDebugger,
        /* userHash */ null,
      ),
    );
    const valueDefine = pinned(
      DefineData.init(
        new Options(
          /* originalName */ null,
          { kind: DataKind.EUndefined, value: new Undefined() },
          /* valueless */ true,
          /* canBeRemovedIfUnused */ true,
          /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
          /* methodCallMustBeReplacedWithUndefined */ false,
        ),
      ),
    );
    for (const global of GLOBAL_NO_SIDE_EFFECT_PROPERTY_ACCESSES) define.insertGlobal(global, valueDefine);
    const toStringSafe = pinned(
      DefineData.init(
        new Options(
          /* originalName */ null,
          { kind: DataKind.EUndefined, value: new Undefined() },
          /* valueless */ true,
          /* canBeRemovedIfUnused */ true,
          /* callCanBeUnwrappedIfUnused */ CallUnwrap.IfUnusedAndToStringSafe,
          /* methodCallMustBeReplacedWithUndefined */ false,
        ),
      ),
    );
    const callDefine = omitUnusedGlobalCalls ? toStringSafe : valueDefine;
    for (const global of GLOBAL_NO_SIDE_EFFECT_FUNCTION_CALLS_SAFE_FOR_TO_STRING) define.insertGlobal(global, callDefine);
    return define;
  }

  insertGlobal(this: Pinned<Define>, global: Lasting<Bytes[]>, valueDefine: Pinned<DefineData>): void {
    const key = global[global.length - 1];
    const parts = mappedList<Bytes, Bytes>(global, item => kept(item));
    dotFilterInsert(this.dotsFilter, key);
    const dotDefine = pinned(new DotDefine(parts.moved(), valueDefine.clone()));
    const existing = this.dots.inner.getMut(key);
    if (existing !== null) {
      existing.push(dotDefine);
      return;
    }
    this.dots.putAssumeCapacityVec(key, vecOf([dotDefine]));
  }

  /**
   * The dot defines whose last part is `name` (`NODE_ENV` for
   * `process.env.NODE_ENV`).
   */
  dotsFor(this: Pinned<Define>, name: Bytes): Pinned<Vec<Pinned<DotDefine>>> | null {
    "use inline";
    if (!dotFilterMayContain(this.dotsFilter, name)) return null;
    return this.dots.inner.get(name);
  }

  /** Order-independent, length-prefixed hash of the three inputs. `null` when all are empty. */
  static hashUserInputs(defines: Lasting<[Bytes, Bytes][]>, envDefines: Lasting<[Bytes, Bytes][]>, drop: Lasting<Bytes[]>): u64 | null {
    const defines2 = pinned(vecOf(defines.slice()));
    const envDefines2 = pinned(vecOf(envDefines.slice()));
    const drop2 = pinned(new Vec<Bytes>());
    for (const item of drop) {
      if (item.length === 0) continue;
      drop2.push(item);
    }
    if (defines2.length === 0 && envDefines2.length === 0 && drop2.length === 0) return null;
    sortPart(defines2.room, 0, defines2.length, (x, y) => orderOfBytes(x[0], y[0]) || orderOfBytes(x[1], y[1]));
    sortPart(envDefines2.room, 0, envDefines2.length, (x, y) => orderOfBytes(x[0], y[0]) || orderOfBytes(x[1], y[1]));
    sortPart(drop2.room, 0, drop2.length, (x, y) => orderOfBytes(x, y));
    drop2.dedup((x, y) => isSame(x, y));
    const hasher = Wyhash.init(0n);
    // Separate sections: `init` lets a later env pair override a user pair.
    const bytess: Lasting<Pinned<Vec<[Bytes, Bytes]>>[]> = [defines2, envDefines2];
    for (const pairs of bytess) {
      const bytes = bytesOf64(u64(pairs.length));
      hasher.update(bytesOf64(u64(bytes.length)));
      hasher.update(bytes);
      const pairsBytess = pairs.all();
      for (const [key, value] of pairsBytess) {
        hasher.update(bytesOf64(u64(key.length)));
        hasher.update(key);
        hasher.update(bytesOf64(u64(value.length)));
        hasher.update(value);
      }
    }
    const bytes = bytesOf64(u64(drop2.length));
    hasher.update(bytesOf64(u64(bytes.length)));
    hasher.update(bytes);
    for (const item of drop2.all()) {
      hasher.update(bytesOf64(u64(item.length)));
      hasher.update(item);
    }
    return hasher.final();
  }

  forIdentifier(this: Pinned<Define>, name: Bytes): Pinned<DefineData> | null {
    const data = this.identifiers.inner.get(name);
    if (data !== null) return data;
    const pureGlobalIdentifierValue = lookupPureGlobalIdentifier(name);
    return pureGlobalIdentifierValue !== null ? pureGlobalIdentifierValueValue(pureGlobalIdentifierValue) : null;
  }

  insert(this: Pinned<Define>, key: Bytes, value: Pinned<DefineData>): void {
    // If it has a dot, then it's a DotDefine. e.g. process.env.NODE_ENV
    const lastDot = immutableLastIndexOfChar(key, ch("."));
    if (lastDot !== null) {
      const tail = key.subarray(lastDot + 1);
      const remainder = key.subarray(0, lastDot);
      const count = immutableCountChar(remainder, ch(".")) + 1;
      const parts = pinned(roomy<Bytes>(count + 1));
      const iterator = split(remainder, letters("."));
      for (let iteratorSplit = iterator.iteratorNext(); iteratorSplit !== null; iteratorSplit = iterator.iteratorNext()) {
        parts.push(kept(iteratorSplit));
      }
      parts.push(kept(tail));
      dotFilterInsert(this.dotsFilter, tail);
      const existing = this.dots.inner.getMut(tail);
      if (existing !== null) {
        for (const part of existing.all()) {
          if (arePartsEqual(part.parts.all(), parts.all())) {
            part.data.become(DefineData.merge(part.data, value));
            return;
          }
        }
        existing.push(new DotDefine(parts.moved(), value.moved()));
        return;
      }
      this.dots.putAssumeCapacityVec(tail, vecOf([new DotDefine(parts.moved(), value.moved())]));
    } else {
      // e.g. IS_BROWSER
      this.identifiers.putAssumeCapacityVec(key, value);
    }
  }
}

function dotFilterDefault(): Lasting<u64[]> {
  return filled64U64(0n);
}

function dotFilterBit(name: Bytes): usize {
  "use inline";
  let first: usize;
  let last: usize;
  if (name.length === 0) {
    first = 0;
    last = 0;
  } else {
    const nameFirst = name[0];
    const nameLast = name.length >= 2 ? name[name.length - 1] : name.length === 1 ? name[0] : unreachable();
    first = nameFirst;
    last = nameLast;
  }
  return int(u64(wrappingMulUsize(name.length, 131)) ^ u64(wrappingMulUsize(first, 31)) ^ u64(wrappingMulUsize(last, 7))) & 0xfff;
}

function dotFilterInsert(self: Lasting<u64[]>, name: Bytes): void {
  const bit = dotFilterBit(name);
  self[Math.trunc(bit / 64)] |= wrapU64(1n << u64(bit % 64));
}

function dotFilterMayContain(self: Lasting<u64[]>, name: Bytes): boolean {
  const bit = dotFilterBit(name);
  return (self[Math.trunc(bit / 64)] & wrapU64(1n << u64(bit % 64))) !== 0n;
}

function arePartsEqual(a: Lasting<Bytes[]>, b: Lasting<Bytes[]>): boolean {
  "use inline";
  if (a.length !== b.length) return false;
  const end = a.length;
  for (let i = 0; i < end; i++) if (!isSame(a[i], b[i])) return false;
  return true;
}

export function assignNestedScopeSlots(moduleScope: Pinned<Scope>, symbols: Lasting<Pinned<AstSymbol>[]>): Lasting<u32[]> {
  const slotCounts: Lasting<u32[]> = [0, 0, 0, 0, 0];
  const sortedMembers = pinned(new Vec<u32>());
  // Temporarily set the nested scope slots of top-level symbols to valid so
  // they aren't renamed in nested scopes. This prevents us from accidentally
  // assigning nested scope slots to variables declared using "var" in a nested
  // scope that are actually hoisted up to the module scope to become a top-
  // level symbol.
  let iterator = membersIter(moduleScope.members);
  for (;;) {
    const ref = new Ref<MembersIter>(iterator);
    const result = membersIterNext(ref);
    iterator = ref.value;
    if (result === null) break;
    const member = result[1];
    symbols[refInnerIndex(member.ref_)].nestedScopeSlot = VALID_SLOT;
  }
  for (const ref_ of vecSlice<Vec<AstRef>, u64>(moduleScope.generated)) symbols[refInnerIndex(ref_)].nestedScopeSlot = VALID_SLOT;
  for (const child of vecSlice<Vec<Pinned<Scope>>, Pinned<Scope>>(moduleScope.children)) {
    // `StoreRef<Scope>: Deref<Target = Scope>` — safe arena-backed deref.
    slotCountsUnionMax(
      slotCounts,
      assignNestedScopeSlotsHelper(sortedMembers, storeRefAsPtr<Pinned<Scope>>(child)!, symbols, [0, 0, 0, 0, 0]),
    );
  }
  // Then set the nested scope slots of top-level symbols back to zero. Top-
  // level symbols are not supposed to have nested scope slots.
  let iterator2 = membersIter(moduleScope.members);
  for (;;) {
    const ref = new Ref<MembersIter>(iterator2);
    const result = membersIterNext(ref);
    iterator2 = ref.value;
    if (result === null) break;
    const member = result[1];
    symbols[refInnerIndex(member.ref_)].nestedScopeSlot = INVALID_NESTED_SCOPE_SLOT;
  }
  for (const ref_ of vecSlice<Vec<AstRef>, u64>(moduleScope.generated)) {
    symbols[refInnerIndex(ref_)].nestedScopeSlot = INVALID_NESTED_SCOPE_SLOT;
  }
  return copied5U32(slotCounts);
}

const VALID_SLOT: u32 = 0;

function assignNestedScopeSlotsHelper(
  sortedMembers: Pinned<Vec<u32>>,
  scope: Pinned<Scope>,
  symbols: Lasting<Pinned<AstSymbol>[]>,
  slotToCopy: Lasting<u32[]>,
): Lasting<u32[]> {
  const slot = copied5U32(slotToCopy);
  // Sort member map keys for determinism
  sortedMembers.length = 0;
  sortedMembers.reserve(membersLen(scope.members));
  let iterator = membersIter(scope.members);
  for (;;) {
    const ref = new Ref<MembersIter>(iterator);
    const result = membersIterNext(ref);
    iterator = ref.value;
    if (result === null) break;
    const member = result[1];
    sortedMembers.push(refInnerIndex(member.ref_));
  }
  sortPart(sortedMembers.room, 0, sortedMembers.length, (x, y) => orderOf(x, y));
  // Assign slots for this scope's symbols. Only do this if the slot is
  // not already assigned. Nested scopes have copies of symbols from parent
  // scopes and we want to use the slot from the parent scope, not child scopes.
  for (const innerIndex of sortedMembers.all()) {
    const symbol = symbols[innerIndex];
    const ns = symbol.slotNamespace();
    if (ns !== SlotNamespace.MustNotBeRenamed && symbol.getNestedScopeSlot() === null) {
      symbol.nestedScopeSlot = slot[ns];
      slot[ns] = (slot[ns] + 1) >>> 0;
    }
  }
  for (const ref_ of vecSlice<Vec<AstRef>, u64>(scope.generated)) {
    const symbol = symbols[refInnerIndex(ref_)];
    const ns = symbol.slotNamespace();
    if (ns !== SlotNamespace.MustNotBeRenamed && symbol.getNestedScopeSlot() === null) {
      symbol.nestedScopeSlot = slot[ns];
      slot[ns] = (slot[ns] + 1) >>> 0;
    }
  }
  // Labels are always declared in a nested scope, so we don't need to check.
  const ref_ = refToNullable(scope.labelRef);
  if (ref_ !== null) {
    const symbol = symbols[refInnerIndex(ref_)];
    symbol.nestedScopeSlot = slot[SlotNamespace.Label];
    slot[SlotNamespace.Label] = (slot[SlotNamespace.Label] + 1) >>> 0;
  }
  // Assign slots for the symbols of child scopes
  const slotCounts = copied5U32(slot);
  for (const child of vecSlice<Vec<Pinned<Scope>>, Pinned<Scope>>(scope.children)) {
    // `StoreRef<Scope>: Deref<Target = Scope>` — safe arena-backed deref.
    slotCountsUnionMax(slotCounts, assignNestedScopeSlotsHelper(sortedMembers, storeRefAsPtr<Pinned<Scope>>(child)!, symbols, slot));
  }
  return copied5U32(slotCounts);
}

class Room64U64 implements Value {
  constructor(readonly all: Inline<Lasting<u64[]>, 64>) {}
}
