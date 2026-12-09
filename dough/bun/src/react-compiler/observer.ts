"use on demand";
"use among threads";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { orderOf } from "../../rust/core.ts";
import { Vec, mappedList, pinned, roomy, sortPart } from "../../rust/vec.ts";
import { u64 } from "dough";
import type { Dot } from "../ast/e.ts";
import { DataKind as AstExprDataKind, type Expr } from "../ast/expr.ts";
import type { Arg } from "../ast/g.ts";
import type { ImportRecord } from "../ast/import-record.ts";
import { type AstRef, type ImportKind, type Loc, OfU64, refEq, refInnerIndex } from "../ast/index.ts";
import { storeRefAsPtr } from "../ast/nodes.ts";
import type { Import } from "../ast/s.ts";
import type { Scope } from "../ast/scope.ts";
import { DataKind as AstStmtDataKind, type Stmt } from "../ast/stmt.ts";
import type { AstSymbol } from "../ast/symbol.ts";
import "../model/rustc-hash.ts";
import { HashMap } from "../model/std/collections/hash/map.ts";
import { LocalKey } from "../model/std/thread/local.ts";
import type { CompilerError } from "./diagnostics/index.ts";
import { Host, type JsxImportKind } from "./program.ts";

export abstract class Observer {
  abstract functionCompiled(a: Pinned<CompiledFunction>): void;
  abstract importsAdded(a: Lasting<AddedImport[]>): void;
  abstract compilationFailed(a: Pinned<CompilerError>): void;
}

const AT_FIRST: Pinned<Observation> | null = null;

let OBSERVER_CURRENT_HERE: PerThread<Pinned<LocalKey<Pinned<Observation> | null>> | null> = null;

function CURRENT(): Pinned<LocalKey<Pinned<Observation> | null>> {
  return (OBSERVER_CURRENT_HERE ??= pinned(new LocalKey<Pinned<Observation> | null>(AT_FIRST)));
}

export class RecordingHostAsHost_5 extends Host {
  constructor(readonly it: Pinned<RecordingHost>) {
    super();
  }

  symbols(): Lasting<Pinned<AstSymbol>[]> {
    return this.it.symbols();
  }

  moduleScope(): Pinned<Scope> {
    return this.it.moduleScope();
  }

  importRecords(): Lasting<Pinned<ImportRecord>[]> {
    return this.it.importRecords();
  }

  typeCasts(): Lasting<[i32, i32][]> {
    return this.it.typeCasts();
  }

  targetsWithDefaults(): Lasting<[i32, i32][]> {
    return this.it.targetsWithDefaults();
  }

  parentheses(): Lasting<[i32, i32][]> {
    return this.it.parentheses();
  }

  namespaceOfImportItem(a: u64): u64 | null {
    return this.it.namespaceOfImportItem(a);
  }

  isRawTemplate(a: u64): boolean {
    return this.it.isRawTemplate(a);
  }

  isModuleLevel(a: u64): boolean {
    return this.it.isModuleLevel(a);
  }

  refName(a: u64): Bytes {
    return this.it.refName(a);
  }

  scopeForLoc(a: i32): Pinned<Scope> | null {
    return this.it.scopeForLoc(a);
  }

  jsxImport(a: JsxImportKind): u64 {
    return this.it.jsxImport(a);
  }

  jsxImportKind(a: u64): JsxImportKind | null {
    return this.it.jsxImportKind(a);
  }

  isJsxDev(): boolean {
    return this.it.isJsxDev();
  }

  isJsxClassic(): boolean {
    return this.it.isJsxClassic();
  }

  jsxClassicFactory(a: i32): Expr {
    return this.it.jsxClassicFactory(a);
  }

  newGenerated(a: Bytes): u64 {
    return this.it.newGenerated(a);
  }

  newLocal(a: Bytes): u64 {
    return this.it.newLocal(a);
  }

  newImportItem(a: Bytes): u64 {
    return this.it.newImportItem(a);
  }

  runtimeSentinel(a: boolean): u64 {
    return this.it.runtimeSentinel(a);
  }

  globalRef(a: Bytes): u64 {
    return this.it.globalRef(a);
  }

  recordUsage(a: u64): void {
    this.it.recordUsage(a);
  }

  recordImportPropertyUse(a: Expr, b: Bytes): boolean {
    return this.it.recordImportPropertyUse(a, b);
  }

  recordImportPropertyCall(a: u64, b: Bytes): void {
    this.it.recordImportPropertyCall(a, b);
  }

  addImportRecord(a: Bytes, b: ImportKind): [u32, u64] {
    return this.it.addImportRecord(a, b);
  }
}

export const enum SymbolOriginKind {
  /** Declared in the file outside the function, or a global. */
  Source,
  /** `namespace.name`, which the parser rewrote to a synthetic import. */
  NamespaceMember,
  Local,
  Outlined,
  JsxImport,
  MemoCacheSentinel,
  EarlyReturnSentinel,
  ImportItem,
  ImportNamespace,
  /** `__rawTemplate` of the runtime, which the parser calls where a tagged template has text outside ASCII. */
  RawTemplate,
}
export type SymbolOrigin =
  | { readonly kind: SymbolOriginKind.Source }
  | { readonly kind: SymbolOriginKind.NamespaceMember; readonly value: AstRef }
  | { readonly kind: SymbolOriginKind.Local }
  | { readonly kind: SymbolOriginKind.Outlined }
  | { readonly kind: SymbolOriginKind.JsxImport; readonly value: JsxImportKind }
  | { readonly kind: SymbolOriginKind.MemoCacheSentinel }
  | { readonly kind: SymbolOriginKind.EarlyReturnSentinel }
  | { readonly kind: SymbolOriginKind.ImportItem }
  | { readonly kind: SymbolOriginKind.ImportNamespace }
  | { readonly kind: SymbolOriginKind.RawTemplate };

export class ObservedSymbol implements Value {
  constructor(
    readonly reference: AstRef,
    readonly name: Bytes,
    readonly origin: SymbolOrigin,
  ) {}
}

export class CompiledFunction implements Value {
  constructor(
    /** The `(` of a function. For an arrow function: the `{` of a block body, or the `=>` of an expression body. */
    public parametersLoc: Loc,
    readonly parameters: Lasting<Pinned<Arg>[]>,
    readonly flags: u8,
    readonly body: Lasting<Stmt[]>,
    /** One `S.Function` per function outlined from this one. */
    readonly outlined: Lasting<Stmt[]>,
    /** Every symbol referenced by `parameters`, `body` and `outlined`. */
    readonly symbols: Lasting<ObservedSymbol[]>,
    readonly importRecords: Lasting<Pinned<ImportRecord>[]>,
  ) {}
}

export class AddedImport implements Value {
  constructor(
    readonly path: Bytes,
    readonly imported: Bytes,
    readonly local: AstRef,
  ) {}
}

export class Observation implements Value {
  constructor(
    readonly observer: Observer,
    /** Symbols the compiler created through the host. Later functions in the file can reference them too. */
    readonly origins: Inline<Pinned<HashMap<AstRef, SymbolOrigin, typeof OfU64>>>,
    readonly importPaths: Inline<Pinned<Vec<[u32, Bytes]>>>,
  ) {}

  record(this: Pinned<Observation>, host: Host): RecordingHost {
    "use inline";
    return new RecordingHost(host, this.origins, this.importPaths, /* referenced */ new Vec<u64>());
  }

  reportFunction(this: Pinned<Observation>, host: Host, referenced: Pinned<Vec<AstRef>>, function_: Pinned<CompiledFunction>): void {
    sortPart(referenced.room, 0, referenced.length, (x, y) => {
      return orderOf(refInnerIndex(x), refInnerIndex(y));
    });
    referenced.dedup((x, y) => refEq(x, y));
    const origins = mappedList<u64, SymbolOrigin>(referenced.all(), item => this.originOf(host, item));
    const symbols = pinned(roomy<ObservedSymbol>(referenced.length));
    const all = referenced.all();
    const symbolOrigins = origins.all();
    const count = Math.min(all.length, symbolOrigins.length);
    for (let i = 0; i < count; i++) {
      const reference = all[i];
      const origin = symbolOrigins[i];
      symbols.push(new ObservedSymbol(reference, host.refName(reference), origin));
      if (origin.kind === SymbolOriginKind.NamespaceMember) {
        const namespace = origin.value;
        if (!referenced.all().some(other => refEq(other, namespace)) && !symbols.all().some(x => refEq(x.reference, namespace))) {
          symbols.push(new ObservedSymbol(namespace, host.refName(namespace), { kind: SymbolOriginKind.Source }));
        }
      }
    }
    this.observer.functionCompiled(
      new CompiledFunction(
        function_.parametersLoc,
        function_.parameters,
        function_.flags,
        function_.body,
        function_.outlined,
        symbols.all(),
        host.importRecords(),
      ),
    );
  }

  originOf(this: Pinned<Observation>, host: Host, reference: AstRef): SymbolOrigin {
    const origin = this.origins.lookUp(reference);
    if (origin !== undefined) {
      return origin;
    }
    const kind = host.jsxImportKind(reference);
    if (kind !== null) return { kind: SymbolOriginKind.JsxImport, value: kind };
    if (host.isRawTemplate(reference)) return { kind: SymbolOriginKind.RawTemplate };
    // The parser also lists `a` of `import { a }` and of `const { a } = require()` under a namespace, one that has
    // no name in the source.
    if (host.isModuleLevel(reference)) return { kind: SymbolOriginKind.Source };
    const namespace = host.namespaceOfImportItem(reference);
    if (namespace !== null && host.isModuleLevel(namespace)) return { kind: SymbolOriginKind.NamespaceMember, value: namespace };
    return { kind: SymbolOriginKind.Source };
  }

  reportImports(this: Pinned<Observation>, statements: Lasting<Stmt[]>): void {
    const imports = pinned(new Vec<AddedImport>());
    for (const statement of statements) {
      const data = statement.data;
      if (data.kind !== AstStmtDataKind.SImport) continue;
      const import_ = data.value;
      const index = storeRefAsPtr<Pinned<Import>>(import_)!.importRecordIndex;
      const result = this.importPaths.all().find(item => item[0] === index) ?? null;
      if (result === null) continue;
      const path = result[1];
      for (const item of storeRefAsPtr<Pinned<Import>>(import_)!.items) imports.push(new AddedImport(path, item.alias, item.name.ref_));
    }
    this.observer.importsAdded(imports.all());
  }

  reportFailure(this: Pinned<Observation>, error: Pinned<CompilerError>): void {
    this.observer.compilationFailed(error);
  }
}

/** Reports everything the compiler does on this thread to `observer` until `parse` returns. */
export function observe(observer: Observer, parse: () => boolean): boolean {
  const observation = pinned(new Observation(observer, HashMap.default2(OfU64), new Vec<[u32, Bytes]>()));
  const localkey = CURRENT();
  const old = localkey.value;
  localkey.value = observation;
  using restore = pinned(new Restore(old));
  return parse();
}

class Restore implements Value {
  constructor(public value: Pinned<Observation> | null) {}

  drop(this: Pinned<Restore>): void {
    "use inline";
    const localkey = CURRENT();
    localkey.value = this.value;
  }

  [Symbol.dispose](this: Pinned<Restore>): void {
    "use inline";
    this.drop();
  }
}

/** Clears `CURRENT` while `then` runs, so only one reference to the observation exists at a time. */
export function withObservation<R>(then: (a: Pinned<Observation> | null) => R): R {
  const localkey = CURRENT();
  const current = localkey.value;
  localkey.value = null;
  if (current === null) return then(null);
  const result = then(current);
  const localkey2 = CURRENT();
  localkey2.value = current;
  return result;
}

/** Forwards to the parser's host and records which symbols the compiler creates and references. */
export class RecordingHost implements Value {
  constructor(
    readonly host: Host,
    readonly origins: Pinned<HashMap<AstRef, SymbolOrigin, typeof OfU64>>,
    readonly importPaths: Pinned<Vec<[u32, Bytes]>>,
    readonly referenced: Inline<Pinned<Vec<AstRef>>>,
  ) {}

  add(this: Pinned<RecordingHost>, reference: AstRef, origin: SymbolOrigin): AstRef {
    "use inline";
    this.origins.insert(reference, origin);
    this.referenced.push(reference);
    return reference;
  }

  symbols(this: Pinned<RecordingHost>): Lasting<Pinned<AstSymbol>[]> {
    return this.host.symbols();
  }

  moduleScope(this: Pinned<RecordingHost>): Pinned<Scope> {
    return this.host.moduleScope();
  }

  importRecords(this: Pinned<RecordingHost>): Lasting<Pinned<ImportRecord>[]> {
    return this.host.importRecords();
  }

  typeCasts(this: Pinned<RecordingHost>): Lasting<[Loc, Loc][]> {
    return this.host.typeCasts();
  }

  targetsWithDefaults(this: Pinned<RecordingHost>): Lasting<[Loc, Loc][]> {
    return this.host.targetsWithDefaults();
  }

  parentheses(this: Pinned<RecordingHost>): Lasting<[Loc, Loc][]> {
    return this.host.parentheses();
  }

  namespaceOfImportItem(this: Pinned<RecordingHost>, ref: AstRef): AstRef | null {
    return this.host.namespaceOfImportItem(ref);
  }

  isRawTemplate(this: Pinned<RecordingHost>, ref_: AstRef): boolean {
    return this.host.isRawTemplate(ref_);
  }

  isModuleLevel(this: Pinned<RecordingHost>, ref_: AstRef): boolean {
    return this.host.isModuleLevel(ref_);
  }

  refName(this: Pinned<RecordingHost>, ref_: AstRef): Bytes {
    return this.host.refName(ref_);
  }

  scopeForLoc(this: Pinned<RecordingHost>, loc: Loc): Pinned<Scope> | null {
    return this.host.scopeForLoc(loc);
  }

  jsxImport(this: Pinned<RecordingHost>, kind: JsxImportKind): AstRef {
    "use inline";
    const reference = this.host.jsxImport(kind);
    return this.add(reference, { kind: SymbolOriginKind.JsxImport, value: kind });
  }

  jsxImportKind(this: Pinned<RecordingHost>, ref_: AstRef): JsxImportKind | null {
    return this.host.jsxImportKind(ref_);
  }

  isJsxDev(this: Pinned<RecordingHost>): boolean {
    return this.host.isJsxDev();
  }

  isJsxClassic(this: Pinned<RecordingHost>): boolean {
    return this.host.isJsxClassic();
  }

  jsxClassicFactory(this: Pinned<RecordingHost>, loc: Loc): Expr {
    const factory = this.host.jsxClassicFactory(loc);
    let root = factory;
    for (;;) {
      const data = root.data;
      if (data.kind !== AstExprDataKind.EDot) break;
      const member = data.value;
      root = storeRefAsPtr<Pinned<Dot>>(member)!.target;
    }
    const data = root.data;
    if (data.kind === AstExprDataKind.EIdentifier || data.kind === AstExprDataKind.EImportIdentifier) {
      const ref_ = data.value;
      this.referenced.push(ref_);
    }
    return factory;
  }

  newGenerated(this: Pinned<RecordingHost>, name: Bytes): AstRef {
    "use inline";
    const reference = this.host.newGenerated(name);
    return this.add(reference, { kind: SymbolOriginKind.Outlined });
  }

  newLocal(this: Pinned<RecordingHost>, name: Bytes): AstRef {
    "use inline";
    const reference = this.host.newLocal(name);
    return this.add(reference, { kind: SymbolOriginKind.Local });
  }

  newImportItem(this: Pinned<RecordingHost>, name: Bytes): AstRef {
    "use inline";
    const reference = this.host.newImportItem(name);
    return this.add(reference, { kind: SymbolOriginKind.ImportItem });
  }

  runtimeSentinel(this: Pinned<RecordingHost>, early: boolean): AstRef {
    "use inline";
    const reference = this.host.runtimeSentinel(early);
    return this.add(reference, early ? { kind: SymbolOriginKind.EarlyReturnSentinel } : { kind: SymbolOriginKind.MemoCacheSentinel });
  }

  globalRef(this: Pinned<RecordingHost>, name: Bytes): AstRef {
    "use inline";
    const reference = this.host.globalRef(name);
    this.referenced.push(reference);
    return reference;
  }

  recordUsage(this: Pinned<RecordingHost>, ref_: AstRef): void {
    "use inline";
    this.referenced.push(ref_);
    this.host.recordUsage(ref_);
  }

  recordImportPropertyUse(this: Pinned<RecordingHost>, target: Expr, name: Bytes): boolean {
    return this.host.recordImportPropertyUse(target, name);
  }

  recordImportPropertyCall(this: Pinned<RecordingHost>, import_: AstRef, name: Bytes): void {
    this.host.recordImportPropertyCall(import_, name);
  }

  addImportRecord(this: Pinned<RecordingHost>, path: Bytes, kind: ImportKind): [u32, AstRef] {
    const [index, namespace] = this.host.addImportRecord(path, kind);
    this.importPaths.push([index, kept(path)]);
    return [index, this.add(namespace, { kind: SymbolOriginKind.ImportNamespace })];
  }
}
