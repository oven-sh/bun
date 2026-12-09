"use on demand";
import { Ref, unreachable } from "../../rust/core.ts";
import { pinned } from "../../rust/vec.ts";
import { int } from "dough";
import type { Call } from "./e.ts";
import { type Data as AstExprData, DataKind as AstExprDataKind, Expr } from "./expr.ts";
import { type Loc, locDefault } from "./index.ts";
import { storeRefAsPtr } from "./nodes.ts";
import {
  type Block,
  type Break,
  type Class,
  type Comment,
  type Continue,
  type Debugger,
  type Directive,
  type DoWhile,
  type Enum,
  type ExportClause,
  type ExportDefault,
  type ExportEquals,
  type ExportFrom,
  type ExportStar,
  type For,
  type ForIn,
  type ForOf,
  type If,
  type Import,
  type Label,
  type Local,
  type Namespace,
  type Return,
  SEmpty,
  SExpr,
  type SFunction,
  type Switch,
  type Throw,
  type Try,
  type TypeScript,
  type While,
  type With,
} from "./s.ts";

export function getValueOfData(data: Data): Pinned<ExportClause> {
  switch (data.kind) {
    case DataKind.SExportClause:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_10(data: Data): Pinned<ForIn> {
  switch (data.kind) {
    case DataKind.SForIn:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_11(data: Data): Pinned<ForOf> {
  switch (data.kind) {
    case DataKind.SForOf:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_12(data: Data): Pinned<For> {
  switch (data.kind) {
    case DataKind.SFor:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_13(data: Data): Pinned<If> {
  switch (data.kind) {
    case DataKind.SIf:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_14(data: Data): Pinned<Label> {
  switch (data.kind) {
    case DataKind.SLabel:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_15(data: Data): Pinned<Return> {
  switch (data.kind) {
    case DataKind.SReturn:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_16(data: Data): Pinned<Switch> {
  switch (data.kind) {
    case DataKind.SSwitch:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_17(data: Data): Pinned<Throw> {
  switch (data.kind) {
    case DataKind.SThrow:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_18(data: Data): Pinned<Try> {
  switch (data.kind) {
    case DataKind.STry:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_19(data: Data): Pinned<While> {
  switch (data.kind) {
    case DataKind.SWhile:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_2(data: Data): Pinned<Import> {
  switch (data.kind) {
    case DataKind.SImport:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_20(data: Data): Pinned<With> {
  switch (data.kind) {
    case DataKind.SWith:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_21(data: Data): Pinned<ExportFrom> {
  switch (data.kind) {
    case DataKind.SExportFrom:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_3(data: Data): Pinned<SExpr> {
  switch (data.kind) {
    case DataKind.SExpr:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_4(data: Data): Pinned<SFunction> {
  switch (data.kind) {
    case DataKind.SFunction:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_5(data: Data): Pinned<Local> {
  switch (data.kind) {
    case DataKind.SLocal:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_6(data: Data): Pinned<Class> {
  switch (data.kind) {
    case DataKind.SClass:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_7(data: Data): Pinned<Block> {
  switch (data.kind) {
    case DataKind.SBlock:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_8(data: Data): Pinned<DoWhile> {
  switch (data.kind) {
    case DataKind.SDoWhile:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_9(data: Data): Pinned<ExportDefault> {
  switch (data.kind) {
    case DataKind.SExportDefault:
      return data.value;
    default:
      unreachable();
  }
}

export class Stmt implements Value {
  constructor(
    readonly loc: Loc,
    readonly data: Data,
  ) {}

  withData(value: Data): Stmt {
    "use inline";
    return new Stmt(this.loc, value);
  }

  static default(): Stmt {
    return Stmt.default2();
  }

  static assign(a: Expr, b: Expr): Stmt {
    "use inline";
    return Stmt.alloc(pinned(new SExpr(Expr.assign(a, b), false)), a.loc);
  }

  isSuperCall(): boolean {
    const data = this.data;
    if (data.kind === DataKind.SExpr) {
      const sExpr = data.value;
      const data2 = storeRefAsPtr<Pinned<SExpr>>(sExpr)!.value.data;
      if (data2.kind === AstExprDataKind.ECall) {
        const eCall = data2.value;
        if (storeRefAsPtr<Pinned<Call>>(eCall)!.target.data.kind === AstExprDataKind.ESuper) return true;
        return false;
      }
    }
    return false;
  }

  isMissingExpr(): boolean {
    const data = this.data;
    if (data.kind === DataKind.SExpr) {
      const sExpr = data.value;
      if (storeRefAsPtr<Pinned<SExpr>>(sExpr)!.value.data.kind === AstExprDataKind.EMissing) return true;
      return false;
    }
    return false;
  }

  static empty(): Stmt {
    return new Stmt(locDefault(), { kind: DataKind.SEmpty, value: NONE });
  }

  toEmpty(): Stmt {
    return new Stmt(this.loc, { kind: DataKind.SEmpty, value: NONE });
  }

  /**
   * Used to zero-init `loopBody` and bulk-fill stmt slices before
   * population.
   */
  static default2(): Stmt {
    return new Stmt(locDefault(), { kind: DataKind.SEmpty, value: NONE });
  }

  static init<T, TClass extends { wrapRef(ptr: T): Data }>(origData: T, loc: Loc, classOfT: TClass): Stmt {
    return new Stmt(loc, classOfT.wrapRef(origData));
  }

  static comptimeAlloc<T extends { storeAlloc(): Data }>(origData: T, loc: Loc): Stmt {
    return new Stmt(loc, origData.storeAlloc());
  }

  static allocateData<T extends { arenaAlloc(): Data }>(origData: T, loc: Loc): Stmt {
    return new Stmt(loc, origData.arenaAlloc());
  }

  static alloc<T extends { storeAlloc(): Data }>(origData: T, loc: Loc): Stmt {
    return Stmt.comptimeAlloc(origData, loc);
  }

  /**
   * When the lifetime of an Stmt.Data's pointer must exist longer than reset() is called, use this function.
   * Be careful to free the memory (or use an arena that does it for you)
   * Also, prefer Stmt.init or Stmt.alloc when possible. This will be slower.
   */
  static allocate<T extends { arenaAlloc(): Data }>(origData: T, loc: Loc): Stmt {
    return Stmt.allocateData(origData, loc);
  }

  static allocateExpr(expr: Expr): Stmt {
    "use inline";
    return Stmt.allocate(pinned(new SExpr(expr, false)), expr.loc);
  }
}

const NONE: SEmpty = new SEmpty();

export function FromFrom(tag: Tag): string {
  switch (tag) {
    case Tag.SBlock:
      return "s_block";
    case Tag.SBreak:
      return "s_break";
    case Tag.SClass:
      return "s_class";
    case Tag.SComment:
      return "s_comment";
    case Tag.SContinue:
      return "s_continue";
    case Tag.SDirective:
      return "s_directive";
    case Tag.SDoWhile:
      return "s_do_while";
    case Tag.SEnum:
      return "s_enum";
    case Tag.SExportClause:
      return "s_export_clause";
    case Tag.SExportDefault:
      return "s_export_default";
    case Tag.SExportEquals:
      return "s_export_equals";
    case Tag.SExportFrom:
      return "s_export_from";
    case Tag.SExportStar:
      return "s_export_star";
    case Tag.SExpr:
      return "s_expr";
    case Tag.SForIn:
      return "s_for_in";
    case Tag.SForOf:
      return "s_for_of";
    case Tag.SFor:
      return "s_for";
    case Tag.SFunction:
      return "s_function";
    case Tag.SIf:
      return "s_if";
    case Tag.SImport:
      return "s_import";
    case Tag.SLabel:
      return "s_label";
    case Tag.SLocal:
      return "s_local";
    case Tag.SNamespace:
      return "s_namespace";
    case Tag.SReturn:
      return "s_return";
    case Tag.SSwitch:
      return "s_switch";
    case Tag.SThrow:
      return "s_throw";
    case Tag.STry:
      return "s_try";
    case Tag.SWhile:
      return "s_while";
    case Tag.SWith:
      return "s_with";
    case Tag.STypeScript:
      return "s_type_script";
    case Tag.SEmpty:
      return "s_empty";
    case Tag.SDebugger:
      return "s_debugger";
    default:
      return "s_lazy_export";
  }
}

export const enum Tag {
  SBlock,
  SBreak,
  SClass,
  SComment,
  SContinue,
  SDirective,
  SDoWhile,
  SEnum,
  SExportClause,
  SExportDefault,
  SExportEquals,
  SExportFrom,
  SExportStar,
  SExpr,
  SForIn,
  SForOf,
  SFor,
  SFunction,
  SIf,
  SImport,
  SLabel,
  SLocal,
  SNamespace,
  SReturn,
  SSwitch,
  SThrow,
  STry,
  SWhile,
  SWith,
  STypeScript,
  SEmpty,
  SDebugger,
  SLazyExport,
}

export function tagIsExportLike(self: Tag): boolean {
  "use inline";
  switch (self) {
    case Tag.SExportClause:
    case Tag.SExportDefault:
    case Tag.SExportEquals:
    case Tag.SExportFrom:
    case Tag.SExportStar:
    case Tag.SEmpty:
      return true;
    default:
      return false;
  }
}

/** Data → discriminant projection. */
export function dataTag(self: Data): Tag {
  return self.kind as int;
}

export const enum DataKind {
  SBlock,
  SBreak,
  SClass,
  SComment,
  SContinue,
  SDirective,
  SDoWhile,
  SEnum,
  SExportClause,
  SExportDefault,
  SExportEquals,
  SExportFrom,
  SExportStar,
  SExpr,
  SForIn,
  SForOf,
  SFor,
  SFunction,
  SIf,
  SImport,
  SLabel,
  SLocal,
  SNamespace,
  SReturn,
  SSwitch,
  SThrow,
  STry,
  SWhile,
  SWith,
  STypeScript,
  SEmpty,
  SDebugger,
  SLazyExport,
}
export type Data =
  | { readonly kind: DataKind.SBlock; readonly value: Pinned<Block> }
  | { readonly kind: DataKind.SBreak; readonly value: Pinned<Break> }
  | { readonly kind: DataKind.SClass; readonly value: Pinned<Class> }
  | { readonly kind: DataKind.SComment; readonly value: Gc<Ref<Comment>> }
  | { readonly kind: DataKind.SContinue; readonly value: Pinned<Continue> }
  | { readonly kind: DataKind.SDirective; readonly value: Gc<Ref<Directive>> }
  | { readonly kind: DataKind.SDoWhile; readonly value: Pinned<DoWhile> }
  | { readonly kind: DataKind.SEnum; readonly value: Pinned<Enum> }
  | { readonly kind: DataKind.SExportClause; readonly value: Pinned<ExportClause> }
  | { readonly kind: DataKind.SExportDefault; readonly value: Pinned<ExportDefault> }
  | { readonly kind: DataKind.SExportEquals; readonly value: Pinned<ExportEquals> }
  | { readonly kind: DataKind.SExportFrom; readonly value: Pinned<ExportFrom> }
  | { readonly kind: DataKind.SExportStar; readonly value: Pinned<ExportStar> }
  | { readonly kind: DataKind.SExpr; readonly value: Pinned<SExpr> }
  | { readonly kind: DataKind.SForIn; readonly value: Pinned<ForIn> }
  | { readonly kind: DataKind.SForOf; readonly value: Pinned<ForOf> }
  | { readonly kind: DataKind.SFor; readonly value: Pinned<For> }
  | { readonly kind: DataKind.SFunction; readonly value: Pinned<SFunction> }
  | { readonly kind: DataKind.SIf; readonly value: Pinned<If> }
  | { readonly kind: DataKind.SImport; readonly value: Pinned<Import> }
  | { readonly kind: DataKind.SLabel; readonly value: Pinned<Label> }
  | { readonly kind: DataKind.SLocal; readonly value: Pinned<Local> }
  | { readonly kind: DataKind.SNamespace; readonly value: Pinned<Namespace> }
  | { readonly kind: DataKind.SReturn; readonly value: Pinned<Return> }
  | { readonly kind: DataKind.SSwitch; readonly value: Pinned<Switch> }
  | { readonly kind: DataKind.SThrow; readonly value: Pinned<Throw> }
  | { readonly kind: DataKind.STry; readonly value: Pinned<Try> }
  | { readonly kind: DataKind.SWhile; readonly value: Pinned<While> }
  | { readonly kind: DataKind.SWith; readonly value: Pinned<With> }
  | { readonly kind: DataKind.STypeScript; readonly value: TypeScript }
  | { readonly kind: DataKind.SEmpty; readonly value: SEmpty }
  | { readonly kind: DataKind.SDebugger; readonly value: Debugger }
  | { readonly kind: DataKind.SLazyExport; readonly value: Gc<Ref<AstExprData>> };

export function dataSClass(self: Data): Pinned<Class> | null {
  "use inline";
  if (self.kind === DataKind.SClass) return self.value;
  return null;
}

export function dataSClassMut(self: Ref<Data>): Pinned<Class> | null {
  "use inline";
  if (self.value.kind === DataKind.SClass) return storeRefAsPtr<Pinned<Class>>(getValueOfData_6(self.value))!;
  return null;
}

export function dataSExpr(self: Data): Pinned<SExpr> | null {
  "use inline";
  if (self.kind === DataKind.SExpr) return self.value;
  return null;
}

export function dataSExprMut(self: Ref<Data>): Pinned<SExpr> | null {
  "use inline";
  if (self.value.kind === DataKind.SExpr) return storeRefAsPtr<Pinned<SExpr>>(getValueOfData_3(self.value))!;
  return null;
}

export function dataSFunction(self: Data): Pinned<SFunction> | null {
  "use inline";
  if (self.kind === DataKind.SFunction) return self.value;
  return null;
}

export function dataSFunctionMut(self: Ref<Data>): Pinned<SFunction> | null {
  "use inline";
  if (self.value.kind === DataKind.SFunction) return storeRefAsPtr<Pinned<SFunction>>(getValueOfData_4(self.value))!;
  return null;
}

export function dataSImport(self: Data): Pinned<Import> | null {
  "use inline";
  if (self.kind === DataKind.SImport) return self.value;
  return null;
}

export function dataSLocalMut(self: Ref<Data>): Pinned<Local> | null {
  "use inline";
  if (self.value.kind === DataKind.SLocal) return storeRefAsPtr<Pinned<Local>>(getValueOfData_5(self.value))!;
  return null;
}
