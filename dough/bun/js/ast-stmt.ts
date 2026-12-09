"use on demand";
import { bytesOf } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import {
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
  SFor,
  SForIn,
  SForOf,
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
} from "./ast-s.ts";
import { locDefault } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { Expr, ExprTag } from "./ast-expr.ts";

const BYTES_S_BLOCK = bytesOf("s_block");
const BYTES_S_BREAK = bytesOf("s_break");
const BYTES_S_CLASS = bytesOf("s_class");
const BYTES_S_COMMENT = bytesOf("s_comment");
const BYTES_S_CONTINUE = bytesOf("s_continue");
const BYTES_S_DIRECTIVE = bytesOf("s_directive");
const BYTES_S_DO_WHILE = bytesOf("s_do_while");
const BYTES_S_ENUM = bytesOf("s_enum");
const BYTES_S_EXPORT_CLAUSE = bytesOf("s_export_clause");
const BYTES_S_EXPORT_DEFAULT = bytesOf("s_export_default");
const BYTES_S_EXPORT_EQUALS = bytesOf("s_export_equals");
const BYTES_S_EXPORT_FROM = bytesOf("s_export_from");
const BYTES_S_EXPORT_STAR = bytesOf("s_export_star");
const BYTES_S_EXPR = bytesOf("s_expr");
const BYTES_S_FOR_IN = bytesOf("s_for_in");
const BYTES_S_FOR_OF = bytesOf("s_for_of");
const BYTES_S_FOR = bytesOf("s_for");
const BYTES_S_FUNCTION = bytesOf("s_function");
const BYTES_S_IF = bytesOf("s_if");
const BYTES_S_IMPORT = bytesOf("s_import");
const BYTES_S_LABEL = bytesOf("s_label");
const BYTES_S_LOCAL = bytesOf("s_local");
const BYTES_S_NAMESPACE = bytesOf("s_namespace");
const BYTES_S_RETURN = bytesOf("s_return");
const BYTES_S_SWITCH = bytesOf("s_switch");
const BYTES_S_THROW = bytesOf("s_throw");
const BYTES_S_TRY = bytesOf("s_try");
const BYTES_S_WHILE = bytesOf("s_while");
const BYTES_S_WITH = bytesOf("s_with");
const BYTES_S_TYPE_SCRIPT = bytesOf("s_type_script");
const BYTES_S_EMPTY = bytesOf("s_empty");
const BYTES_S_DEBUGGER = bytesOf("s_debugger");
const BYTES_S_LAZY_EXPORT = bytesOf("s_lazy_export");

export class Stmt implements Value {
  constructor(
    readonly loc: Loc,
    readonly data: StmtData,
  ) {}

  static assign(a: Expr, b: Expr): Stmt {
    return new Stmt(a.loc, { kind: StmtTag.SExpr, value: new SExpr(Expr.assign(a, b), false) });
  }

  isSuperCall(): boolean {
    const data = this.data;
    if (data.kind === StmtTag.SExpr) {
      const sExpr = data.value;
      const data2 = sExpr.value.data;
      if (data2.kind === ExprTag.ECall) {
        const eCall = data2.value;
        const data3 = eCall.target.data;
        if (data3.kind === ExprTag.ESuper) return true;
        return false;
      }
    }
    return false;
  }

  isMissingExpr(): boolean {
    const data = this.data;
    if (data.kind === StmtTag.SExpr) {
      const sExpr = data.value;
      const data2 = sExpr.value.data;
      if (data2.kind === ExprTag.EMissing) return true;
      return false;
    }
    return false;
  }

  static empty(): Stmt {
    return new Stmt(locDefault(), { kind: StmtTag.SEmpty });
  }

  toEmpty(): Stmt {
    return new Stmt(this.loc, { kind: StmtTag.SEmpty });
  }

  withData(data: StmtData): Stmt {
    return new Stmt(this.loc, data);
  }
}

export function nameOfStmtTag(x: StmtTag): Bytes {
  switch (x) {
    case StmtTag.SBlock:
      return BYTES_S_BLOCK;
    case StmtTag.SBreak:
      return BYTES_S_BREAK;
    case StmtTag.SClass:
      return BYTES_S_CLASS;
    case StmtTag.SComment:
      return BYTES_S_COMMENT;
    case StmtTag.SContinue:
      return BYTES_S_CONTINUE;
    case StmtTag.SDirective:
      return BYTES_S_DIRECTIVE;
    case StmtTag.SDoWhile:
      return BYTES_S_DO_WHILE;
    case StmtTag.SEnum:
      return BYTES_S_ENUM;
    case StmtTag.SExportClause:
      return BYTES_S_EXPORT_CLAUSE;
    case StmtTag.SExportDefault:
      return BYTES_S_EXPORT_DEFAULT;
    case StmtTag.SExportEquals:
      return BYTES_S_EXPORT_EQUALS;
    case StmtTag.SExportFrom:
      return BYTES_S_EXPORT_FROM;
    case StmtTag.SExportStar:
      return BYTES_S_EXPORT_STAR;
    case StmtTag.SExpr:
      return BYTES_S_EXPR;
    case StmtTag.SForIn:
      return BYTES_S_FOR_IN;
    case StmtTag.SForOf:
      return BYTES_S_FOR_OF;
    case StmtTag.SFor:
      return BYTES_S_FOR;
    case StmtTag.SFunction:
      return BYTES_S_FUNCTION;
    case StmtTag.SIf:
      return BYTES_S_IF;
    case StmtTag.SImport:
      return BYTES_S_IMPORT;
    case StmtTag.SLabel:
      return BYTES_S_LABEL;
    case StmtTag.SLocal:
      return BYTES_S_LOCAL;
    case StmtTag.SNamespace:
      return BYTES_S_NAMESPACE;
    case StmtTag.SReturn:
      return BYTES_S_RETURN;
    case StmtTag.SSwitch:
      return BYTES_S_SWITCH;
    case StmtTag.SThrow:
      return BYTES_S_THROW;
    case StmtTag.STry:
      return BYTES_S_TRY;
    case StmtTag.SWhile:
      return BYTES_S_WHILE;
    case StmtTag.SWith:
      return BYTES_S_WITH;
    case StmtTag.STypeScript:
      return BYTES_S_TYPE_SCRIPT;
    case StmtTag.SEmpty:
      return BYTES_S_EMPTY;
    case StmtTag.SDebugger:
      return BYTES_S_DEBUGGER;
    case StmtTag.SLazyExport:
      return BYTES_S_LAZY_EXPORT;
  }
}

export const enum StmtTag {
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

export function stmtTagIsExportLike(stmtTag: StmtTag): boolean {
  if (
    stmtTag === StmtTag.SExportClause ||
    stmtTag === StmtTag.SExportDefault ||
    stmtTag === StmtTag.SExportEquals ||
    stmtTag === StmtTag.SExportFrom ||
    stmtTag === StmtTag.SExportStar ||
    stmtTag === StmtTag.SEmpty
  )
    return true;
  return false;
}

export type StmtData =
  | { readonly kind: StmtTag.SBlock; readonly value: SBlock }
  | { readonly kind: StmtTag.SBreak; readonly value: SBreak }
  | { readonly kind: StmtTag.SClass; readonly value: SClass }
  | { readonly kind: StmtTag.SComment; readonly value: SComment }
  | { readonly kind: StmtTag.SContinue; readonly value: SContinue }
  | { readonly kind: StmtTag.SDirective; readonly value: SDirective }
  | { readonly kind: StmtTag.SDoWhile; readonly value: SDoWhile }
  | { readonly kind: StmtTag.SEnum; readonly value: SEnum }
  | { readonly kind: StmtTag.SExportClause; readonly value: SExportClause }
  | { readonly kind: StmtTag.SExportDefault; readonly value: SExportDefault }
  | { readonly kind: StmtTag.SExportEquals; readonly value: SExportEquals }
  | { readonly kind: StmtTag.SExportFrom; readonly value: SExportFrom }
  | { readonly kind: StmtTag.SExportStar; readonly value: SExportStar }
  | { readonly kind: StmtTag.SExpr; readonly value: SExpr }
  | { readonly kind: StmtTag.SForIn; readonly value: SForIn }
  | { readonly kind: StmtTag.SForOf; readonly value: SForOf }
  | { readonly kind: StmtTag.SFor; readonly value: SFor }
  | { readonly kind: StmtTag.SFunction; readonly value: SFunction }
  | { readonly kind: StmtTag.SIf; readonly value: SIf }
  | { readonly kind: StmtTag.SImport; readonly value: SImport }
  | { readonly kind: StmtTag.SLabel; readonly value: SLabel }
  | { readonly kind: StmtTag.SLocal; readonly value: SLocal }
  | { readonly kind: StmtTag.SNamespace; readonly value: SNamespace }
  | { readonly kind: StmtTag.SReturn; readonly value: SReturn }
  | { readonly kind: StmtTag.SSwitch; readonly value: SSwitch }
  | { readonly kind: StmtTag.SThrow; readonly value: SThrow }
  | { readonly kind: StmtTag.STry; readonly value: STry }
  | { readonly kind: StmtTag.SWhile; readonly value: SWhile }
  | { readonly kind: StmtTag.SWith; readonly value: SWith }
  | { readonly kind: StmtTag.STypeScript }
  | { readonly kind: StmtTag.SEmpty }
  | { readonly kind: StmtTag.SDebugger }
  | { readonly kind: StmtTag.SLazyExport };

export function stmtDataSClass(stmtData: StmtData): SClass | null {
  "use inline";
  if (stmtData.kind === StmtTag.SClass) {
    const v = stmtData.value;
    return v;
  }
  return null;
}

export function stmtDataSFunction(stmtData: StmtData): SFunction | null {
  "use inline";
  if (stmtData.kind === StmtTag.SFunction) {
    const v = stmtData.value;
    return v;
  }
  return null;
}
