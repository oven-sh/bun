"use on demand";
import { type Bytes, bytesOf, isSame, kept } from "../../rust/bytes.ts";
import { positionFrom } from "../../rust/lists.ts";
import { type Aim, Ptr, aim } from "../../rust/pointers.ts";
import { letters, u64 } from "dough";
import { CLAUSE_ITEM_DEFAULT_ALIAS, IMPORTS_ALL_AT_HAND, StringArrayHashMap, refDefault, refToNullable } from "../ahead.ts";
import type { Expr } from "./expr.ts";
import type { AstRef } from "./index.ts";

class ToDollarDollarTypeofOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.dollarDollarTypeof;
  }

  set(x: u64): void {
    this.it.dollarDollarTypeof = x;
  }
}

class To__EARLYRETURNSENTINELOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__EARLYRETURNSENTINEL;
  }

  set(x: u64): void {
    this.it.__EARLYRETURNSENTINEL = x;
  }
}

class To__MEMOCACHESENTINELOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__MEMOCACHESENTINEL;
  }

  set(x: u64): void {
    this.it.__MEMOCACHESENTINEL = x;
  }
}

class To__callDisposeOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__callDispose;
  }

  set(x: u64): void {
    this.it.__callDispose = x;
  }
}

class To__decorateElementOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__decorateElement;
  }

  set(x: u64): void {
    this.it.__decorateElement = x;
  }
}

class To__decoratorMetadataOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__decoratorMetadata;
  }

  set(x: u64): void {
    this.it.__decoratorMetadata = x;
  }
}

class To__decoratorStartOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__decoratorStart;
  }

  set(x: u64): void {
    this.it.__decoratorStart = x;
  }
}

class To__exportDefaultOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__exportDefault;
  }

  set(x: u64): void {
    this.it.__exportDefault = x;
  }
}

class To__exportOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__export;
  }

  set(x: u64): void {
    this.it.__export = x;
  }
}

class To__exportValueOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__exportValue;
  }

  set(x: u64): void {
    this.it.__exportValue = x;
  }
}

class To__jsonParseOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__jsonParse;
  }

  set(x: u64): void {
    this.it.__jsonParse = x;
  }
}

class To__legacyDecorateClassTSOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__legacyDecorateClassTS;
  }

  set(x: u64): void {
    this.it.__legacyDecorateClassTS = x;
  }
}

class To__legacyDecorateParamTSOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__legacyDecorateParamTS;
  }

  set(x: u64): void {
    this.it.__legacyDecorateParamTS = x;
  }
}

class To__legacyMetadataTSOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__legacyMetadataTS;
  }

  set(x: u64): void {
    this.it.__legacyMetadataTS = x;
  }
}

class To__mergeOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__merge;
  }

  set(x: u64): void {
    this.it.__merge = x;
  }
}

class To__nameOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__name;
  }

  set(x: u64): void {
    this.it.__name = x;
  }
}

class To__privateAddOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__privateAdd;
  }

  set(x: u64): void {
    this.it.__privateAdd = x;
  }
}

class To__privateGetOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__privateGet;
  }

  set(x: u64): void {
    this.it.__privateGet = x;
  }
}

class To__privateInOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__privateIn;
  }

  set(x: u64): void {
    this.it.__privateIn = x;
  }
}

class To__privateMethodOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__privateMethod;
  }

  set(x: u64): void {
    this.it.__privateMethod = x;
  }
}

class To__privateSetOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__privateSet;
  }

  set(x: u64): void {
    this.it.__privateSet = x;
  }
}

class To__promiseAllOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__promiseAll;
  }

  set(x: u64): void {
    this.it.__promiseAll = x;
  }
}

class To__publicFieldOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__publicField;
  }

  set(x: u64): void {
    this.it.__publicField = x;
  }
}

class To__rawTemplateOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__rawTemplate;
  }

  set(x: u64): void {
    this.it.__rawTemplate = x;
  }
}

class To__reExportOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__reExport;
  }

  set(x: u64): void {
    this.it.__reExport = x;
  }
}

class To__requireOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__require;
  }

  set(x: u64): void {
    this.it.__require = x;
  }
}

class To__runInitializersOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__runInitializers;
  }

  set(x: u64): void {
    this.it.__runInitializers = x;
  }
}

class To__usingOfImports extends Ptr<u64> {
  constructor(private readonly it: Pinned<Imports>) {
    super();
  }

  get(): u64 {
    return this.it.__using;
  }

  set(x: u64): void {
    this.it.__using = x;
  }
}

export function cloneReplaceableExport(replaceableExport: ReplaceableExport): ReplaceableExport {
  switch (replaceableExport.kind) {
    case ReplaceableExportKind.Delete:
      return { kind: ReplaceableExportKind.Delete };
    case ReplaceableExportKind.Replace:
      return { kind: ReplaceableExportKind.Replace, value: replaceableExport.value };
    case ReplaceableExportKind.Inject:
      return { kind: ReplaceableExportKind.Inject, name: kept(replaceableExport.name), value: replaceableExport.value };
  }
}

export const enum ReplaceableExportKind {
  Delete,
  Replace,
  /**
   * Owns the name bytes (constructed from an owned slice in
   * `JSTranspiler`; the parser copies into its bump arena when consuming).
   */
  Inject,
}
export type ReplaceableExport =
  | { readonly kind: ReplaceableExportKind.Delete }
  | { readonly kind: ReplaceableExportKind.Replace; readonly value: Expr }
  | { readonly kind: ReplaceableExportKind.Inject; readonly name: Bytes; readonly value: Expr };

export function replaceableExportIsReplace(self: ReplaceableExport): boolean {
  "use inline";
  if (self.kind === ReplaceableExportKind.Replace) return true;
  return false;
}

export function replaceableExportInjectsDefault(self: ReplaceableExport): boolean {
  "use inline";
  if (self.kind === ReplaceableExportKind.Inject) {
    if (isSame(self.name, CLAUSE_ITEM_DEFAULT_ALIAS)) return true;
  }
  return false;
}

/**
 * Newtype (not a bare alias) so we can hang `getPtr` (which borrows
 * immutably) and expose a `.entries` accessor that satisfies the
 * `replaceExports.entries.len` shape used by `visitStmt`.
 */
export class ReplaceableExportMap implements Value {
  constructor(
    /**
     * Backing map. Named `entries` so `replaceExports.entries.len()`
     * resolves (`StringArrayHashMap` derefs to `ArrayHashMap`, which has
     * `.len()`).
     */
    readonly entries: Inline<Pinned<StringArrayHashMap<ReplaceableExport>>>,
  ) {}

  become(this: Pinned<ReplaceableExportMap>, other: ReplaceableExportMap): void {
    this.entries.become(other.entries);
  }

  moved(): ReplaceableExportMap {
    return new ReplaceableExportMap(this.entries.moved());
  }

  static default(): ReplaceableExportMap {
    return new ReplaceableExportMap(StringArrayHashMap.default2());
  }

  count(this: Pinned<ReplaceableExportMap>): usize {
    return this.entries.inner.count();
  }

  /**
   * Immutable lookup (`&V`); `getPtrMut` is the `&mut V` form. Call
   * sites in the visitor only read through it.
   */
  getPtr(this: Pinned<ReplaceableExportMap>, key: Bytes): ReplaceableExport | null {
    return this.entries.get(key);
  }

  contains(this: Pinned<ReplaceableExportMap>, key: Bytes): boolean {
    return this.entries.contains(key);
  }
}

export const enum ReactCompilerMode {
  Disabled,
  Client,
  Ssr,
}

export function reactCompilerModeIsEnabled(self: ReactCompilerMode): boolean {
  return self !== ReactCompilerMode.Disabled;
}

export function reactCompilerModeIsSsr(self: ReactCompilerMode): boolean {
  "use inline";
  if (self === ReactCompilerMode.Ssr) return true;
  return false;
}

export const enum ServerComponentsMode {
  /** Server components is disabled, strings "use client" and "use server" mean nothing. */
  None,
  /**
   * This is a server-side file outside of the SSR graph, but not a "use server" file.
   * - Handle functions with "use server", creating secret exports for them.
   */
  WrapAnonServerFunctions,
  /**
   * This is a "use client" file on the server, and separate_ssr_graph is off.
   * - Wrap all exports in a call to `registerClientReference`
   * - Ban "use server" functions???
   */
  WrapExportsForClientReference,
  /**
   * This is a "use server" file on the server
   * - Wrap all exports in a call to `registerServerReference`
   * - Ban "use server" functions, since this directive is already applied.
   */
  WrapExportsForServerReference,
  /**
   * This is a client side file.
   * - Ban "use server" functions since it is on the client-side
   */
  ClientSide,
}

export function serverComponentsModeIsServerSide(self: ServerComponentsMode): boolean {
  "use inline";
  if (self === ServerComponentsMode.WrapExportsForServerReference || self === ServerComponentsMode.WrapAnonServerFunctions) return true;
  return false;
}

export function serverComponentsModeWrapsExports(self: ServerComponentsMode): boolean {
  "use inline";
  if (self === ServerComponentsMode.WrapExportsForClientReference || self === ServerComponentsMode.WrapExportsForServerReference)
    return true;
  return false;
}

export class Imports implements Value {
  constructor(
    public __name: AstRef,
    public __require: AstRef,
    public __export: AstRef,
    public __reExport: AstRef,
    public __exportValue: AstRef,
    public __exportDefault: AstRef,
    public __merge: AstRef,
    public __legacyDecorateClassTS: AstRef,
    public __legacyDecorateParamTS: AstRef,
    public __legacyMetadataTS: AstRef,
    public __publicField: AstRef,
    public __privateIn: AstRef,
    public __privateGet: AstRef,
    public __privateAdd: AstRef,
    public __privateSet: AstRef,
    public __privateMethod: AstRef,
    public __decoratorStart: AstRef,
    public __decoratorMetadata: AstRef,
    public __runInitializers: AstRef,
    public __decorateElement: AstRef,
    /** The `$$typeof` runtime import (`$$typeof` is not a valid Rust identifier). */
    public dollarDollarTypeof: AstRef,
    public __using: AstRef,
    public __callDispose: AstRef,
    public __jsonParse: AstRef,
    public __promiseAll: AstRef,
    public __MEMOCACHESENTINEL: AstRef,
    public __EARLYRETURNSENTINEL: AstRef,
    public __rawTemplate: AstRef,
  ) {}

  moved(): Imports {
    return new Imports(
      this.__name,
      this.__require,
      this.__export,
      this.__reExport,
      this.__exportValue,
      this.__exportDefault,
      this.__merge,
      this.__legacyDecorateClassTS,
      this.__legacyDecorateParamTS,
      this.__legacyMetadataTS,
      this.__publicField,
      this.__privateIn,
      this.__privateGet,
      this.__privateAdd,
      this.__privateSet,
      this.__privateMethod,
      this.__decoratorStart,
      this.__decoratorMetadata,
      this.__runInitializers,
      this.__decorateElement,
      this.dollarDollarTypeof,
      this.__using,
      this.__callDispose,
      this.__jsonParse,
      this.__promiseAll,
      this.__MEMOCACHESENTINEL,
      this.__EARLYRETURNSENTINEL,
      this.__rawTemplate,
    );
  }

  become(this: Pinned<Imports>, other: Imports): void {
    this.__name = other.__name;
    this.__require = other.__require;
    this.__export = other.__export;
    this.__reExport = other.__reExport;
    this.__exportValue = other.__exportValue;
    this.__exportDefault = other.__exportDefault;
    this.__merge = other.__merge;
    this.__legacyDecorateClassTS = other.__legacyDecorateClassTS;
    this.__legacyDecorateParamTS = other.__legacyDecorateParamTS;
    this.__legacyMetadataTS = other.__legacyMetadataTS;
    this.__publicField = other.__publicField;
    this.__privateIn = other.__privateIn;
    this.__privateGet = other.__privateGet;
    this.__privateAdd = other.__privateAdd;
    this.__privateSet = other.__privateSet;
    this.__privateMethod = other.__privateMethod;
    this.__decoratorStart = other.__decoratorStart;
    this.__decoratorMetadata = other.__decoratorMetadata;
    this.__runInitializers = other.__runInitializers;
    this.__decorateElement = other.__decorateElement;
    this.dollarDollarTypeof = other.dollarDollarTypeof;
    this.__using = other.__using;
    this.__callDispose = other.__callDispose;
    this.__jsonParse = other.__jsonParse;
    this.__promiseAll = other.__promiseAll;
    this.__MEMOCACHESENTINEL = other.__MEMOCACHESENTINEL;
    this.__EARLYRETURNSENTINEL = other.__EARLYRETURNSENTINEL;
    this.__rawTemplate = other.__rawTemplate;
  }

  static default(): Imports {
    "use inline";
    return new Imports(
      /* __name */ refDefault(),
      /* __require */ refDefault(),
      /* __export */ refDefault(),
      /* __reExport */ refDefault(),
      /* __exportValue */ refDefault(),
      /* __exportDefault */ refDefault(),
      /* __merge */ refDefault(),
      /* __legacyDecorateClassTS */ refDefault(),
      /* __legacyDecorateParamTS */ refDefault(),
      /* __legacyMetadataTS */ refDefault(),
      /* __publicField */ refDefault(),
      /* __privateIn */ refDefault(),
      /* __privateGet */ refDefault(),
      /* __privateAdd */ refDefault(),
      /* __privateSet */ refDefault(),
      /* __privateMethod */ refDefault(),
      /* __decoratorStart */ refDefault(),
      /* __decoratorMetadata */ refDefault(),
      /* __runInitializers */ refDefault(),
      /* __decorateElement */ refDefault(),
      /* dollarDollarTypeof */ refDefault(),
      /* __using */ refDefault(),
      /* __callDispose */ refDefault(),
      /* __jsonParse */ refDefault(),
      /* __promiseAll */ refDefault(),
      /* __MEMOCACHESENTINEL */ refDefault(),
      /* __EARLYRETURNSENTINEL */ refDefault(),
      /* __rawTemplate */ refDefault(),
    );
  }

  /** Index → field. */
  field(this: Pinned<Imports>, i: usize): AstRef | null {
    let r: AstRef;
    switch (i) {
      case 0:
        r = this.__name;
        break;
      case 1:
        r = this.__require;
        break;
      case 2:
        r = this.__export;
        break;
      case 3:
        r = this.__reExport;
        break;
      case 4:
        r = this.__exportValue;
        break;
      case 5:
        r = this.__exportDefault;
        break;
      case 6:
        r = this.__merge;
        break;
      case 7:
        r = this.__legacyDecorateClassTS;
        break;
      case 8:
        r = this.__legacyDecorateParamTS;
        break;
      case 9:
        r = this.__legacyMetadataTS;
        break;
      case 10:
        r = this.__publicField;
        break;
      case 11:
        r = this.__privateIn;
        break;
      case 12:
        r = this.__privateGet;
        break;
      case 13:
        r = this.__privateAdd;
        break;
      case 14:
        r = this.__privateSet;
        break;
      case 15:
        r = this.__privateMethod;
        break;
      case 16:
        r = this.__decoratorStart;
        break;
      case 17:
        r = this.__decoratorMetadata;
        break;
      case 18:
        r = this.__runInitializers;
        break;
      case 19:
        r = this.__decorateElement;
        break;
      case 20:
        r = this.dollarDollarTypeof;
        break;
      case 21:
        r = this.__using;
        break;
      case 22:
        r = this.__callDispose;
        break;
      case 23:
        r = this.__jsonParse;
        break;
      case 24:
        r = this.__promiseAll;
        break;
      case 25:
        r = this.__MEMOCACHESENTINEL;
        break;
      case 26:
        r = this.__EARLYRETURNSENTINEL;
        break;
      case 27:
        r = this.__rawTemplate;
        break;
      default:
        return null;
    }
    return refToNullable(r);
  }

  fieldMut(this: Pinned<Imports>, i: usize): Aim<AstRef> | null {
    switch (i) {
      case 0:
        return new To__nameOfImports(this);
      case 1:
        return new To__requireOfImports(this);
      case 2:
        return new To__exportOfImports(this);
      case 3:
        return new To__reExportOfImports(this);
      case 4:
        return new To__exportValueOfImports(this);
      case 5:
        return new To__exportDefaultOfImports(this);
      case 6:
        return new To__mergeOfImports(this);
      case 7:
        return new To__legacyDecorateClassTSOfImports(this);
      case 8:
        return new To__legacyDecorateParamTSOfImports(this);
      case 9:
        return new To__legacyMetadataTSOfImports(this);
      case 10:
        return new To__publicFieldOfImports(this);
      case 11:
        return new To__privateInOfImports(this);
      case 12:
        return new To__privateGetOfImports(this);
      case 13:
        return new To__privateAddOfImports(this);
      case 14:
        return new To__privateSetOfImports(this);
      case 15:
        return new To__privateMethodOfImports(this);
      case 16:
        return new To__decoratorStartOfImports(this);
      case 17:
        return new To__decoratorMetadataOfImports(this);
      case 18:
        return new To__runInitializersOfImports(this);
      case 19:
        return new To__decorateElementOfImports(this);
      case 20:
        return new ToDollarDollarTypeofOfImports(this);
      case 21:
        return new To__usingOfImports(this);
      case 22:
        return new To__callDisposeOfImports(this);
      case 23:
        return new To__jsonParseOfImports(this);
      case 24:
        return new To__promiseAllOfImports(this);
      case 25:
        return new To__MEMOCACHESENTINELOfImports(this);
      case 26:
        return new To__EARLYRETURNSENTINELOfImports(this);
      case 27:
        return new To__rawTemplateOfImports(this);
      default:
        return null;
    }
  }

  iter(this: Pinned<Imports>): ImportsIterator {
    return new ImportsIterator(0, this);
  }

  /**
   * Callers that know the key statically can read the field directly
   * (`!imports.__foo.isEmpty()`); this is the runtime-keyed equivalent.
   */
  contains(this: Pinned<Imports>, key: Bytes): boolean {
    "use inline";
    const position = positionFrom(0, 28, i => isSame(IMPORTS_ALL_AT_HAND[i], key));
    return (position !== null ? this.field(position) : null) !== null;
  }

  /**
   * Callers that know the key statically can assign the field directly;
   * this is the runtime-keyed equivalent.
   */
  put(this: Pinned<Imports>, key: Bytes, ref_: AstRef): void {
    const i = positionFrom(0, 28, i => isSame(IMPORTS_ALL_AT_HAND[i], key));
    if (i !== null) {
      const slot = this.fieldMut(i);
      if (slot !== null) aim<u64>(slot, ref_);
    }
  }

  /**
   * Callers that know the key statically can read the field directly;
   * this is the runtime-keyed equivalent.
   */
  at(this: Pinned<Imports>, key: Bytes): AstRef | null {
    "use inline";
    const position = positionFrom(0, 28, i => isSame(IMPORTS_ALL_AT_HAND[i], key));
    return position !== null ? this.field(position) : null;
  }

  /** Lookup by runtime index. */
  get(this: Pinned<Imports>, key: usize): AstRef | null {
    "use inline";
    if (key < 28) return this.field(key);
    return null;
  }
}

export const IMPORTS_ALL: Lasting<Bytes[]> = [
  letters("__name"),
  letters("__require"),
  letters("__export"),
  letters("__reExport"),
  letters("__exportValue"),
  letters("__exportDefault"),
  letters("__merge"),
  letters("__legacyDecorateClassTS"),
  letters("__legacyDecorateParamTS"),
  letters("__legacyMetadataTS"),
  letters("__publicField"),
  letters("__privateIn"),
  letters("__privateGet"),
  letters("__privateAdd"),
  letters("__privateSet"),
  letters("__privateMethod"),
  letters("__decoratorStart"),
  letters("__decoratorMetadata"),
  letters("__runInitializers"),
  letters("__decorateElement"),
  letters("$$typeof"),
  letters("__using"),
  letters("__callDispose"),
  letters("__jsonParse"),
  letters("__promiseAll"),
  letters("__MEMO_CACHE_SENTINEL"),
  letters("__EARLY_RETURN_SENTINEL"),
  letters("__rawTemplate"),
];

/**
 * When generating the list of runtime imports, we sort it for determinism.
 * This is a lookup table so we don't need to resort the strings each time
 */
export const IMPORTS_ALL_SORTED_INDEX: Lasting<usize[]> = [
  15, 25, 7, 24, 9, 8, 14, 11, 12, 13, 22, 18, 17, 16, 20, 19, 6, 5, 26, 4, 0, 27, 3, 10, 21, 2, 1, 23,
];

export const IMPORTS_NAME: Bytes = bytesOf("bun:wrap");

class ImportsIterator implements Value {
  constructor(
    public i: usize,
    readonly runtimeImports: Pinned<Imports>,
  ) {}

  next(this: Pinned<ImportsIterator>): ImportsIteratorEntry | null {
    "use inline";
    while (this.i < 28) {
      const t = this.i;
      this.i++;
      if (this.runtimeImports.field(t) !== null) return t;
    }
    return null;
  }
}

export type ImportsIteratorEntry = u16;
