"use on demand";
"use among threads";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { u64 } from "dough";
import { EXPR_EMPTY, type Expr } from "../../ast/expr.ts";
import type { ImportRecord } from "../../ast/import-record.ts";
import { type AstRef, type ImportKind, type Loc, REF_NONE, refEq, refInnerIndex } from "../../ast/index.ts";
import { Scope } from "../../ast/scope.ts";
import type { AstSymbol } from "../../ast/symbol.ts";
import type { Converted } from "./convert.ts";
import {
  Host,
  JsxImportKind,
  globalRef,
  isJsxDev,
  isRawTemplate,
  namespaceOfImportItem,
  newImportItem,
  recordImportPropertyUse,
} from "../../react-compiler/program.ts";

export class LintHostAsHost_5 extends Host {
  constructor(readonly it: Pinned<LintHost>) {
    super();
  }

  symbols(): Lasting<Pinned<AstSymbol>[]> {
    return this.it.symbols();
  }

  moduleScope(): Pinned<Scope> {
    return this.it.moduleScope;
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
    return namespaceOfImportItem(this.it, a);
  }

  isRawTemplate(a: u64): boolean {
    return isRawTemplate(this.it, a);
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
    return isJsxDev(this.it);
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
    return newImportItem(this.it, a);
  }

  runtimeSentinel(a: boolean): u64 {
    return this.it.runtimeSentinel(a);
  }

  globalRef(a: Bytes): u64 {
    return globalRef(this.it, a);
  }

  recordUsage(a: u64): void {}

  recordImportPropertyUse(a: Expr, b: Bytes): boolean {
    return recordImportPropertyUse(this.it, a, b);
  }

  recordImportPropertyCall(a: u64, b: Bytes): void {}

  addImportRecord(a: Bytes, b: ImportKind): [u32, u64] {
    return this.it.addImportRecord(a, b);
  }
}

export class LintHost implements Value {
  constructor(
    readonly converted: Pinned<Converted>,
    /** Always empty. `Host.isModuleLevel` tells the compiler what's bound outside the function. */
    readonly moduleScope: Inline<Pinned<Scope>>,
  ) {}

  static new(converted: Pinned<Converted>, source: Bytes): LintHost {
    "use inline";
    return new LintHost(converted, Scope.EMPTY().moved());
  }

  symbols(this: Pinned<LintHost>): Lasting<Pinned<AstSymbol>[]> {
    return this.converted.symbols.all();
  }

  importRecords(this: Pinned<LintHost>): Lasting<Pinned<ImportRecord>[]> {
    return [];
  }

  typeCasts(this: Pinned<LintHost>): Lasting<[Loc, Loc][]> {
    return this.converted.casts.all();
  }

  targetsWithDefaults(this: Pinned<LintHost>): Lasting<[Loc, Loc][]> {
    return this.converted.defaults.all();
  }

  parentheses(this: Pinned<LintHost>): Lasting<[Loc, Loc][]> {
    return this.converted.parentheses.all();
  }

  isModuleLevel(this: Pinned<LintHost>, ref_: AstRef): boolean {
    "use inline";
    const at = refInnerIndex(ref_);
    const isOutside = at < this.converted.isOutside.length ? this.converted.isOutside.room[at] : null;
    return isOutside ?? true;
  }

  refName(this: Pinned<LintHost>, ref_: AstRef): Bytes {
    "use inline";
    const at = refInnerIndex(ref_);
    const symbol = at < this.converted.symbols.length ? this.converted.symbols.room[at] : null;
    return symbol !== null ? symbol.originalName : NOTHING;
  }

  scopeForLoc(this: Pinned<LintHost>, given: Loc): Pinned<Scope> | null {
    return null;
  }

  jsxImportKind(this: Pinned<LintHost>, ref_: AstRef): JsxImportKind | null {
    return refEq(ref_, this.converted.fragment) ? JsxImportKind.Fragment : null;
  }

  isJsxClassic(this: Pinned<LintHost>): boolean {
    return true;
  }

  jsxImport(this: Pinned<LintHost>, given: JsxImportKind): AstRef {
    return REF_NONE;
  }

  jsxClassicFactory(this: Pinned<LintHost>, given: Loc): Expr {
    return EXPR_EMPTY;
  }

  newGenerated(this: Pinned<LintHost>, given: Bytes): AstRef {
    return REF_NONE;
  }

  newLocal(this: Pinned<LintHost>, given: Bytes): AstRef {
    return REF_NONE;
  }

  runtimeSentinel(this: Pinned<LintHost>, given: boolean): AstRef {
    return REF_NONE;
  }

  addImportRecord(this: Pinned<LintHost>, given: Bytes, given2: ImportKind): [u32, AstRef] {
    return [0, REF_NONE];
  }
}
