import type { Bytes } from "../rust/bytes.ts";
import type { SymbolRef } from "./base/ref.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { Class, Decl, ExportStarAlias, Fn } from "./ast-g.ts";
import type { Loc } from "./ast.ts";
import { Expr } from "./ast-expr.ts";
import { Case, Catch, ClauseItem, EnumValue, Finally, LocRef, StmtOrExprKind } from "./ast-nodes.ts";
import type { StmtOrExpr } from "./ast-nodes.ts";
import { NO_STMTS } from "./tables.ts";

export class SBlock {
  constructor(
    public stmts: Fixed<Stmt>,
    readonly closeBraceLoc: Loc,
  ) {}

  static initial(): SBlock {
    return new SBlock(NO_STMTS, -1);
  }
}

export class SExpr {
  constructor(
    public value: Expr,
    /**
     * This is set to true for automatically-generated expressions that should
     * not affect tree shaking. For example, calling a function from the runtime
     * that doesn't have externally-visible side effects.
     */
    public doesNotAffectTreeShaking: boolean,
  ) {}
}

export class SComment {
  constructor(readonly text: Bytes) {}
}

export class SDirective {
  constructor(readonly value: Bytes) {}
}

export class SExportClause {
  constructor(
    public items: Fixed<ClauseItem>,
    readonly isSingleLine: boolean,
  ) {}
}

export class SExportStar {
  constructor(
    public namespaceRef: SymbolRef,
    readonly alias: ExportStarAlias | null,
    readonly importRecordIndex: u32,
  ) {}
}

/** This is an "export = value;" statement in TypeScript */
export class SExportEquals {
  constructor(public value: Expr) {}
}

export class SLabel {
  constructor(
    public name: LocRef,
    public stmt: Stmt,
  ) {}
}

export class SExportFrom {
  constructor(
    public items: Fixed<ClauseItem>,
    public namespaceRef: SymbolRef,
    readonly importRecordIndex: u32,
    readonly isSingleLine: boolean,
  ) {}
}

export class SExportDefault {
  constructor(
    public defaultName: LocRef,
    public value: StmtOrExpr,
  ) {}

  canBeMoved(): boolean {
    const value = this.value;
    if (value.kind === StmtOrExprKind.Expr) {
      const e = value.value;
      return e.canBeMoved();
    }
    const s = value.value;
    const data = s.data;
    if (data.kind === StmtTag.SClass) {
      const class_ = data.value;
      return class_.class_.canBeMoved();
    }
    if (data.kind === StmtTag.SFunction) return true;
    return false;
  }
}

export class SEnum {
  constructor(
    readonly name: LocRef,
    readonly arg: SymbolRef,
    readonly values: Fixed<EnumValue>,
    readonly isExport: boolean,
  ) {}
}

export class SNamespace {
  constructor(
    readonly name: LocRef,
    readonly arg: SymbolRef,
    readonly stmts: Fixed<Stmt>,
    readonly isExport: boolean,
  ) {}
}

export class SFunction {
  constructor(public func: Fn) {}
}

export class SClass {
  constructor(
    public class_: Class,
    public isExport: boolean,
  ) {}
}

export class SIf {
  constructor(
    public test: Expr,
    public yes: Stmt,
    public no: Stmt | null,
    /** Where the `else` of `no` is. `Loc::EMPTY` in an `if` that the parser did not make. */
    public elseLoc: Loc,
  ) {}
}

export class SFor {
  constructor(
    /** May be a SConst, SLet, SVar, or SExpr */
    public init: Stmt | null,
    public test: Expr | null,
    public update: Expr | null,
    public body: Stmt,
  ) {}
}

export class SForIn {
  constructor(
    /** May be a SConst, SLet, SVar, or SExpr */
    public init: Stmt,
    public value: Expr,
    public body: Stmt,
  ) {}
}

export class SForOf {
  constructor(
    readonly isAwait: boolean,
    /** May be a SConst, SLet, SVar, or SExpr */
    public init: Stmt,
    public value: Expr,
    public body: Stmt,
  ) {}
}

export class SDoWhile {
  constructor(
    public body: Stmt,
    public test: Expr,
  ) {}
}

export class SWhile {
  constructor(
    public test: Expr,
    public body: Stmt,
  ) {}
}

export class SWith {
  constructor(
    public value: Expr,
    public body: Stmt,
    readonly bodyLoc: Loc,
  ) {}
}

export class STry {
  constructor(
    readonly bodyLoc: Loc,
    public body: Fixed<Stmt>,
    public catch_: Catch | null,
    public finally_: Finally | null,
  ) {}
}

export class SSwitch {
  constructor(
    public test: Expr,
    readonly bodyLoc: Loc,
    readonly cases: Fixed<Case>,
  ) {}
}

/**
 * This object represents all of these types of import statements:
 *
 *    import 'path'
 *    import {item1, item2} from 'path'
 *    import * as ns from 'path'
 *    import defaultItem, {item1, item2} from 'path'
 *    import defaultItem, * as ns from 'path'
 *    import defer * as ns from 'path'
 *
 * Many parts are optional and can be combined in different ways. The only
 * restriction is that you cannot have both a clause and a star namespace.
 */
export class SImport {
  constructor(
    /**
     * If this is a star import: This is a Ref for the namespace symbol. The Loc
     * for the symbol is StarLoc.
     *
     * Otherwise: This is an auto-generated Ref for the namespace representing
     * the imported file. In this case StarLoc is nil. The NamespaceRef is used
     * when converting this module to a CommonJS module.
     */
    public namespaceRef: SymbolRef,
    public defaultName: LocRef | null,
    public items: Fixed<ClauseItem>,
    public starNameLoc: Loc,
    public importRecordIndex: u32,
    public isSingleLine: boolean,
    /**
     * "import defer * as ns from 'path'" — the TC39 Deferred Module Evaluation
     * proposal. Only valid with a namespace import (`star_name_loc` is set,
     * `default_name`/`items` are empty).
     */
    readonly phaseDefer: boolean,
  ) {}
}

export class SReturn {
  constructor(public value: Expr | null) {}
}

export class SThrow {
  constructor(public value: Expr) {}
}

export class SLocal {
  constructor(
    public kind: LocalKind,
    public decls: Fixed<Decl>,
    public isExport: boolean,
    readonly origin: LocalOrigin,
  ) {}

  canMergeWith(other: SLocal): boolean {
    // Don't merge "using" / "await using" declarations. Merging them is
    // spec-compliant but matches esbuild's behavior of keeping them
    // separate, and avoids any downstream pass assuming one decl per
    // `using` statement.
    if (localKindIsUsing(this.kind)) return false;
    return (
      this.kind === other.kind &&
      this.isExport === other.isExport &&
      localOriginIsCommonjsExport(this.origin) === localOriginIsCommonjsExport(other.origin)
    );
  }
}

export const enum LocalOrigin {
  Normal,
  /** From TS `import x = ...`; dropped if unused (matches tsc). */
  TsImportEquals,
  /** From rewritten `exports.x = ...`. */
  CommonJsExport,
}

export function localOriginIsTsImportEquals(localOrigin: LocalOrigin): boolean {
  "use inline";
  if (localOrigin === LocalOrigin.TsImportEquals) return true;
  return false;
}

export function localOriginIsCommonjsExport(localOrigin: LocalOrigin): boolean {
  "use inline";
  if (localOrigin === LocalOrigin.CommonJsExport) return true;
  return false;
}

export function localKindDefault(): LocalKind {
  return LocalKind.KVar;
}

export const enum LocalKind {
  KVar,
  KLet,
  KConst,
  KUsing,
  KAwaitUsing,
}

export function localKindIsUsing(localKind: LocalKind): boolean {
  if (localKind === LocalKind.KUsing || localKind === LocalKind.KAwaitUsing) return true;
  return false;
}

export class SBreak {
  constructor(public label: LocRef | null) {}
}

export class SContinue {
  constructor(public label: LocRef | null) {}
}
