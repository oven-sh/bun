"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { Ptr, boxed } from "../../rust/pointers.ts";
import { Vec } from "../../rust/vec.ts";
import { LOC_EMPTY, StmtDataKind as DataKind, StmtOrExprKind, storeRefAsPtr, storeRefFromBump } from "../ahead.ts";
import type { Expr } from "./expr.ts";
import type { Class as AstGClass, Decl, ExportStarAlias, Fn } from "./g.ts";
import type { AstRef, Loc } from "./index.ts";
import type { Case, Catch, ClauseItem, EnumValue, Finally, LocRef, StmtOrExpr } from "./nodes.ts";
import type { Data, Stmt } from "./stmt.ts";
import { alloc } from "../model/alloc/mimalloc-arena.ts";
import { append } from "../model/ast/stmt/data.ts";

export class ToTestOfIf extends Ptr<Expr> {
  constructor(private readonly it: Pinned<If>) {
    super();
  }

  get(): Expr {
    return this.it.test;
  }

  set(x: Expr): void {
    this.it.test = x;
  }
}

export class ToTestOfSwitch extends Ptr<Expr> {
  constructor(private readonly it: Pinned<Switch>) {
    super();
  }

  get(): Expr {
    return this.it.test;
  }

  set(x: Expr): void {
    this.it.test = x;
  }
}

export class ToValueOfSExpr extends Ptr<Expr> {
  constructor(private readonly it: Pinned<SExpr>) {
    super();
  }

  get(): Expr {
    return this.it.value;
  }

  set(x: Expr): void {
    this.it.value = x;
  }
}

export class ToValueOfThrow extends Ptr<Expr> {
  constructor(private readonly it: Pinned<Throw>) {
    super();
  }

  get(): Expr {
    return this.it.value;
  }

  set(x: Expr): void {
    this.it.value = x;
  }
}

export class Block implements Value {
  constructor(
    public stmts: Lasting<Stmt[]>,
    readonly closeBraceLoc: Loc,
  ) {}

  static default(): Block {
    return new Block([], LOC_EMPTY);
  }

  storeAlloc(this: Pinned<Block>): Data {
    return { kind: DataKind.SBlock, value: append<Pinned<Block>>(this) };
  }

  arenaAlloc(this: Pinned<Block>): Data {
    "use inline";
    // `StoreRef::from_bump` is the settled crate-wide arena-ref
    // convention (see its docs in nodes.rs); expr.rs
    // `arenaAlloc` does the same. No separate `&'bump` ref
    // type is planned.
    return { kind: DataKind.SBlock, value: storeRefFromBump<Pinned<Block>>(alloc(this)) };
  }
}

export class SExpr implements Value {
  constructor(
    public value: Expr,
    /**
     * This is set to true for automatically-generated expressions that should
     * not affect tree shaking. For example, calling a function from the runtime
     * that doesn't have externally-visible side effects.
     */
    public doesNotAffectTreeShaking: boolean,
  ) {}

  storeAlloc(this: Pinned<SExpr>): Data {
    return { kind: DataKind.SExpr, value: append<Pinned<SExpr>>(this) };
  }

  arenaAlloc(this: Pinned<SExpr>): Data {
    "use inline";
    // `StoreRef::from_bump` is the settled crate-wide arena-ref
    // convention (see its docs in nodes.rs); expr.rs
    // `arenaAlloc` does the same. No separate `&'bump` ref
    // type is planned.
    return { kind: DataKind.SExpr, value: storeRefFromBump<Pinned<SExpr>>(alloc(this)) };
  }
}

export class Comment implements Value {
  constructor(readonly text: Bytes) {}

  storeAlloc(): Data {
    "use inline";
    const box = boxed(this);
    return { kind: DataKind.SComment, value: box };
  }
}

export class Directive implements Value {
  constructor(readonly value: Bytes) {}

  storeAlloc(): Data {
    "use inline";
    const box = boxed(this);
    return { kind: DataKind.SDirective, value: box };
  }
}

export class ExportClause implements Value {
  constructor(
    public items: Lasting<Pinned<ClauseItem>[]>,
    public isSingleLine: boolean,
  ) {}

  static default(): ExportClause {
    return new ExportClause([], false);
  }

  static wrapRef(ptr: Pinned<ExportClause>): Data {
    return { kind: DataKind.SExportClause, value: ptr };
  }

  storeAlloc(this: Pinned<ExportClause>): Data {
    return { kind: DataKind.SExportClause, value: append<Pinned<ExportClause>>(this) };
  }
}

export class SEmpty implements Value {
  storeAlloc(): Data {
    return { kind: DataKind.SEmpty, value: this };
  }
}

export class ExportStar implements Value {
  constructor(
    public namespaceRef: AstRef,
    readonly alias: ExportStarAlias | null,
    readonly importRecordIndex: u32,
  ) {}

  storeAlloc(this: Pinned<ExportStar>): Data {
    return { kind: DataKind.SExportStar, value: append<Pinned<ExportStar>>(this) };
  }
}

/** This is an "export = value;" statement in TypeScript */
export class ExportEquals implements Value {
  constructor(public value: Expr) {}

  storeAlloc(this: Pinned<ExportEquals>): Data {
    return { kind: DataKind.SExportEquals, value: append<Pinned<ExportEquals>>(this) };
  }
}

export class Label implements Value {
  constructor(
    public name: LocRef,
    public stmt: Stmt,
  ) {}

  storeAlloc(this: Pinned<Label>): Data {
    return { kind: DataKind.SLabel, value: append<Pinned<Label>>(this) };
  }
}

/** This is a stand-in for a TypeScript type declaration */
export class TypeScript implements Value {
  static default(): TypeScript {
    return new TypeScript();
  }

  storeAlloc(): Data {
    return { kind: DataKind.STypeScript, value: this };
  }
}

export class Debugger implements Value {
  static default(): Debugger {
    return new Debugger();
  }

  storeAlloc(): Data {
    return { kind: DataKind.SDebugger, value: this };
  }
}

export class ExportFrom implements Value {
  constructor(
    public items: Lasting<Pinned<ClauseItem>[]>,
    public namespaceRef: AstRef,
    readonly importRecordIndex: u32,
    public isSingleLine: boolean,
  ) {}

  storeAlloc(this: Pinned<ExportFrom>): Data {
    return { kind: DataKind.SExportFrom, value: append<Pinned<ExportFrom>>(this) };
  }
}

export class ExportDefault implements Value {
  constructor(
    public defaultName: LocRef,
    public value: StmtOrExpr,
  ) {}

  canBeMoved(this: Pinned<ExportDefault>): boolean {
    const x = this.value;
    if (x.kind === StmtOrExprKind.Expr) return x.value.canBeMoved();
    const data = x.value.data;
    if (data.kind === DataKind.SClass) {
      const class_ = data.value;
      return storeRefAsPtr<Pinned<Class>>(class_)!.class_.canBeMoved();
    }
    if (data.kind === DataKind.SFunction) return true;
    return false;
  }

  storeAlloc(this: Pinned<ExportDefault>): Data {
    return { kind: DataKind.SExportDefault, value: append<Pinned<ExportDefault>>(this) };
  }

  arenaAlloc(this: Pinned<ExportDefault>): Data {
    "use inline";
    // `StoreRef::from_bump` is the settled crate-wide arena-ref
    // convention (see its docs in nodes.rs); expr.rs
    // `arenaAlloc` does the same. No separate `&'bump` ref
    // type is planned.
    return { kind: DataKind.SExportDefault, value: storeRefFromBump<Pinned<ExportDefault>>(alloc(this)) };
  }
}

export class Enum implements Value {
  constructor(
    readonly name: LocRef,
    public arg: AstRef,
    readonly values: Lasting<Pinned<EnumValue>[]>,
    readonly isExport: boolean,
  ) {}

  storeAlloc(this: Pinned<Enum>): Data {
    return { kind: DataKind.SEnum, value: append<Pinned<Enum>>(this) };
  }
}

export class Namespace implements Value {
  constructor(
    readonly name: LocRef,
    public arg: AstRef,
    readonly stmts: Lasting<Stmt[]>,
    readonly isExport: boolean,
  ) {}

  storeAlloc(this: Pinned<Namespace>): Data {
    return { kind: DataKind.SNamespace, value: append<Pinned<Namespace>>(this) };
  }
}

export class SFunction implements Value {
  constructor(readonly func: Inline<Pinned<Fn>>) {}

  storeAlloc(this: Pinned<SFunction>): Data {
    return { kind: DataKind.SFunction, value: append<Pinned<SFunction>>(this) };
  }
}

export class Class implements Value {
  constructor(
    readonly class_: Inline<Pinned<AstGClass>>,
    public isExport: boolean,
  ) {}

  storeAlloc(this: Pinned<Class>): Data {
    return { kind: DataKind.SClass, value: append<Pinned<Class>>(this) };
  }
}

export class If implements Value {
  constructor(
    public test: Expr,
    public yes: Stmt,
    public no: Stmt | null,
    /** Where the `else` of `no` is. `Loc.EMPTY` in an `if` that the parser did not make. */
    public elseLoc: Loc,
  ) {}

  storeAlloc(this: Pinned<If>): Data {
    return { kind: DataKind.SIf, value: append<Pinned<If>>(this) };
  }
}

export class For implements Value {
  constructor(
    /** May be a SConst, SLet, SVar, or SExpr */
    public init: Stmt | null,
    public test: Expr | null,
    public update: Expr | null,
    public body: Stmt,
  ) {}

  storeAlloc(this: Pinned<For>): Data {
    return { kind: DataKind.SFor, value: append<Pinned<For>>(this) };
  }
}

export class ForIn implements Value {
  constructor(
    /** May be a SConst, SLet, SVar, or SExpr */
    public init: Stmt,
    public value: Expr,
    public body: Stmt,
  ) {}

  storeAlloc(this: Pinned<ForIn>): Data {
    return { kind: DataKind.SForIn, value: append<Pinned<ForIn>>(this) };
  }
}

export class ForOf implements Value {
  constructor(
    public isAwait: boolean,
    /** May be a SConst, SLet, SVar, or SExpr */
    public init: Stmt,
    public value: Expr,
    public body: Stmt,
  ) {}

  storeAlloc(this: Pinned<ForOf>): Data {
    return { kind: DataKind.SForOf, value: append<Pinned<ForOf>>(this) };
  }
}

export class DoWhile implements Value {
  constructor(
    public body: Stmt,
    public test: Expr,
  ) {}

  storeAlloc(this: Pinned<DoWhile>): Data {
    return { kind: DataKind.SDoWhile, value: append<Pinned<DoWhile>>(this) };
  }
}

export class While implements Value {
  constructor(
    public test: Expr,
    public body: Stmt,
  ) {}

  storeAlloc(this: Pinned<While>): Data {
    return { kind: DataKind.SWhile, value: append<Pinned<While>>(this) };
  }
}

export class With implements Value {
  constructor(
    public value: Expr,
    public body: Stmt,
    public bodyLoc: Loc,
  ) {}

  storeAlloc(this: Pinned<With>): Data {
    return { kind: DataKind.SWith, value: append<Pinned<With>>(this) };
  }
}

export class Try implements Value {
  constructor(
    public bodyLoc: Loc,
    public body: Lasting<Stmt[]>,
    public catch_: Pinned<Catch> | null,
    public finally_: Pinned<Finally> | null,
  ) {}

  storeAlloc(this: Pinned<Try>): Data {
    return { kind: DataKind.STry, value: append<Pinned<Try>>(this) };
  }
}

export class Switch implements Value {
  constructor(
    public test: Expr,
    public bodyLoc: Loc,
    readonly cases: Lasting<Pinned<Case>[]>,
  ) {}

  storeAlloc(this: Pinned<Switch>): Data {
    return { kind: DataKind.SSwitch, value: append<Pinned<Switch>>(this) };
  }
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
export class Import implements Value {
  constructor(
    /**
     * If this is a star import: This is a Ref for the namespace symbol. The Loc
     * for the symbol is StarLoc.
     *
     * Otherwise: This is an auto-generated Ref for the namespace representing
     * the imported file. In this case StarLoc is nil. The NamespaceRef is used
     * when converting this module to a CommonJS module.
     */
    public namespaceRef: AstRef,
    public defaultName: LocRef | null,
    public items: Lasting<Pinned<ClauseItem>[]>,
    public starNameLoc: Loc,
    public importRecordIndex: u32,
    public isSingleLine: boolean,
    /**
     * "import defer * as ns from 'path'" — the TC39 Deferred Module Evaluation
     * proposal. Only valid with a namespace import (`starNameLoc` is set,
     * `defaultName`/`items` are empty).
     */
    readonly phaseDefer: boolean,
  ) {}

  static wrapRef(ptr: Pinned<Import>): Data {
    return { kind: DataKind.SImport, value: ptr };
  }

  storeAlloc(this: Pinned<Import>): Data {
    return { kind: DataKind.SImport, value: append<Pinned<Import>>(this) };
  }
}

export class Return implements Value {
  constructor(public value: Expr | null) {}

  storeAlloc(this: Pinned<Return>): Data {
    return { kind: DataKind.SReturn, value: append<Pinned<Return>>(this) };
  }

  arenaAlloc(this: Pinned<Return>): Data {
    "use inline";
    // `StoreRef::from_bump` is the settled crate-wide arena-ref
    // convention (see its docs in nodes.rs); expr.rs
    // `arenaAlloc` does the same. No separate `&'bump` ref
    // type is planned.
    return { kind: DataKind.SReturn, value: storeRefFromBump<Pinned<Return>>(alloc(this)) };
  }
}

export class Throw implements Value {
  constructor(public value: Expr) {}

  storeAlloc(this: Pinned<Throw>): Data {
    return { kind: DataKind.SThrow, value: append<Pinned<Throw>>(this) };
  }
}

export class Local implements Value {
  constructor(
    public kind: Kind,
    readonly decls: Inline<Pinned<Vec<Pinned<Decl>>>>,
    public isExport: boolean,
    readonly origin: LocalOrigin,
  ) {}

  copy(): Local {
    return new Local(this.kind, this.decls.moved(), this.isExport, this.origin);
  }

  storeAlloc(this: Pinned<Local>): Data {
    return { kind: DataKind.SLocal, value: append<Pinned<Local>>(this) };
  }

  arenaAlloc(this: Pinned<Local>): Data {
    "use inline";
    // `StoreRef::from_bump` is the settled crate-wide arena-ref
    // convention (see its docs in nodes.rs); expr.rs
    // `arenaAlloc` does the same. No separate `&'bump` ref
    // type is planned.
    return { kind: DataKind.SLocal, value: storeRefFromBump<Pinned<Local>>(alloc(this)) };
  }

  canMergeWith(this: Pinned<Local>, other: Pinned<Local>): boolean {
    // Don't merge "using" / "await using" declarations. Merging them is
    // spec-compliant but matches esbuild's behavior of keeping them
    // separate, and avoids any downstream pass assuming one decl per
    // `using` statement.
    if (kindIsUsing(this.kind)) return false;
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

export function localOriginIsTsImportEquals(self: LocalOrigin): boolean {
  "use inline";
  if (self === LocalOrigin.TsImportEquals) return true;
  return false;
}

export function localOriginIsCommonjsExport(self: LocalOrigin): boolean {
  "use inline";
  if (self === LocalOrigin.CommonJsExport) return true;
  return false;
}

export const enum Kind {
  KVar,
  KLet,
  KConst,
  KUsing,
  KAwaitUsing,
}

export function kindIsUsing(self: Kind): boolean {
  "use inline";
  if (self === Kind.KUsing || self === Kind.KAwaitUsing) return true;
  return false;
}

export class Break implements Value {
  constructor(public label: LocRef | null) {}

  storeAlloc(this: Pinned<Break>): Data {
    return { kind: DataKind.SBreak, value: append<Pinned<Break>>(this) };
  }
}

export class Continue implements Value {
  constructor(public label: LocRef | null) {}

  storeAlloc(this: Pinned<Continue>): Data {
    return { kind: DataKind.SContinue, value: append<Pinned<Continue>>(this) };
  }
}
