"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isSame, isText, kept } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { ExportSpec, type Import, ImportSpec } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { type Pat, PatKindTag, PatProp } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBool, objectBoolOr, objectObject, objectOf, optionsObject as lintOptionsOptionsObject } from "../../options.ts";
import { getInnerExpression, plain, staticName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { numberToString } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import { type Json, JsonKind } from "../../../sema/json.ts";

const NAMED: u8 = 1;

const NAMESPACE: u8 = 2;

const DEFAULT_STYLE: u8 = 4;

const UNASSIGNED: u8 = 8;

class ModuleStylesOverride implements Value {
  constructor(
    readonly moduleName: Bytes,
    /**
     * The styles the override mentions, and the ones among them that it allows. `null` is `false`: the module isn't
     * checked.
     */
    readonly styles: [u8, u8] | null,
  ) {}
}

/** Enforce specific import styles per module. */
export class ImportStyle implements Value {
  constructor(
    /** The last entry for a module wins. */
    readonly styles: Pinned<Vec<ModuleStylesOverride>>,
    readonly extendDefaultStyles: boolean,
    readonly checkImport: boolean,
    readonly checkDynamicImport: boolean,
    readonly checkExportFrom: boolean,
    readonly checkRequire: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "import-style", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withStmts([StmtTag.Import, StmtTag.ExportStar, StmtTag.ExportNamed, StmtTag.Expr])
      .withExprs([ExprTag.ImportCall])
      .varDecls();
  }

  static new(options: Lasting<Json[]>): ImportStyle {
    const options2 = lintOptionsOptionsObject(options, 0);
    const all = objectObject(options2, "styles");
    const styles = pinned(new Vec<ModuleStylesOverride>());
    for (const item of all) {
      const f = ([moduleName, value]: [Pinned<Buf>, Json]): ModuleStylesOverride | null => {
        let styles: [u8, u8] | null;
        if (value.kind === JsonKind.Bool && !value.value) {
          styles = null;
        } else if (value.kind === JsonKind.Object) {
          const optionsObject = objectOf(value);
          const all: [[string, u8], [string, u8], [string, u8], [string, u8]] = [
            ["named", NAMED],
            ["namespace", NAMESPACE],
            ["default", DEFAULT_STYLE],
            ["unassigned", UNASSIGNED],
          ];
          let sum: [u8, u8] = [0, 0];
          for (const item of [all[0], all[1], all[2], all[3]] as const) {
            const [mentioned, allowed]: [u8, u8] = sum;
            const [key, style] = item;
            const isAllowed = objectBool(optionsObject, key);
            sum = isAllowed !== null ? [mentioned | style, isAllowed ? allowed | style : allowed] : [mentioned, allowed];
          }
          styles = sum;
        } else {
          return null;
        }
        return new ModuleStylesOverride(kept(moduleName.bytes()), styles);
      };
      const moduleStylesOverride = f(item);
      if (moduleStylesOverride === null) continue;
      styles.push(moduleStylesOverride);
    }
    return new ImportStyle(
      styles,
      /* extendDefaultStyles */ objectBoolOr(options2, "extendDefaultStyles", true),
      /* checkImport */ objectBoolOr(options2, "checkImport", true),
      /* checkDynamicImport */ objectBoolOr(options2, "checkDynamicImport", true),
      /* checkExportFrom */ objectBoolOr(options2, "checkExportFrom", false),
      /* checkRequire */ objectBoolOr(options2, "checkRequire", true),
    );
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    if (this.checkImport) on = on.withStmts([StmtTag.Import]);
    if (this.checkExportFrom) on = on.withStmts([StmtTag.ExportStar, StmtTag.ExportNamed]);
    const checksRequire = this.checkRequire && mentionsBit(file, REQUIRE_BIT);
    if (this.checkDynamicImport) on = on.withExprs([ExprTag.ImportCall]);
    if (checksRequire) on = on.withStmts([StmtTag.Expr]);
    if (checksRequire || (this.checkDynamicImport && file.hasExprs([ExprTag.ImportCall]))) on = on.varDecls();
    return on.copy();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<ImportStyle>>): void {
    switch (stmt.tag()) {
      case StmtTag.Import:
        this.import(stmt, cx);
        return;
      case StmtTag.ExportStar:
      case StmtTag.ExportNamed:
        this.exportFrom(stmt, cx);
        return;
      case StmtTag.Expr:
        this.unassignedRequire(stmt, cx);
        return;
      default:
        return;
    }
  }

  onExpr(e: Expr, cx: Pinned<Cx<ImportStyle>>): void {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.ImportCall) {
      const args = kind.args;
      if (!isAssignedDynamicImport(e)) {
        const argsExpr = args.first(Expr);
        const source = argsExpr !== null ? getModuleName(argsExpr) : null;
        if (source !== null) this.reportIfNeeded(e.span(), cowDeref_U8s(source), () => UNASSIGNED, false, cx);
      }
    }
  }

  onVarDecl(declarator: VarDecl, cx: Pinned<Cx<ImportStyle>>): void {
    const declaratorInit = declarator.init();
    const init = declaratorInit !== null ? plain(declaratorInit) : null;
    if (init === null) return;
    const kind = init.kind();
    let source: Cow<Bytes, Pinned<Buf>> | null;
    let isRequire: boolean;
    if (kind.kind === ExprKindTag.Await && this.checkDynamicImport) {
      const argument = kind.value;
      const expr = plain(argument);
      const exprKind = expr !== null ? expr.kind() : null;
      if (exprKind !== null && exprKind.kind === ExprKindTag.ImportCall) {
        const expr = exprKind.args.first(Expr);
        source = expr !== null ? getModuleName(expr) : null;
        isRequire = false;
      } else {
        return;
      }
    } else if (kind.kind === ExprKindTag.Call && this.checkRequire) {
      const callExpr = kind.value;
      source = getRequireModuleName(callExpr);
      isRequire = true;
    } else {
      return;
    }
    if (source !== null) {
      const actualStyles = (): u8 => getActualAssignmentTargetStyles(declarator.pat());
      this.reportIfNeeded(declarator.span(), cowDeref_U8s(source), actualStyles, isRequire, cx);
    }
  }

  import(stmt: Stmt, cx: Pinned<Cx<ImportStyle>>): void {
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.Import) {
      const importDecl = kind.value;
      const actualStyles = (): u8 => getActualImportDeclarationStyles(importDecl);
      this.reportIfNeeded(stmt.span(), importDecl.spec().bytes(), actualStyles, false, cx);
    }
  }

  exportFrom(stmt: Stmt, cx: Pinned<Cx<ImportStyle>>): void {
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.ExportStar && kind.spec !== null) {
      const source = kind.spec;
      this.reportIfNeeded(stmt.span(), source.bytes(), () => NAMESPACE, false, cx);
      return;
    }
    if (kind.kind === StmtKindTag.ExportNamed) {
      const exportDecl = kind.value;
      if (exportDecl.hasFrom()) {
        const actualStyles = (): u8 => {
          if (exportDecl.items().isEmpty(ExportSpec)) return UNASSIGNED;
          let sum: u8 = 0;
          for (const it of exportDecl.items().each(ExportSpec)) {
            sum |= !it.exported().isString() && it.exported().name.is("default") ? DEFAULT_STYLE : NAMED;
          }
          return sum;
        };
        const source = exportDecl.spec();
        if (source !== null) this.reportIfNeeded(stmt.span(), source.bytes(), actualStyles, false, cx);
      }
    }
  }

  unassignedRequire(statement: Stmt, cx: Pinned<Cx<ImportStyle>>): void {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Expr) {
      const e = kind.value;
      const expr = plain(e);
      const callExpr = expr !== null ? expr.asCall() : null;
      const source = callExpr !== null ? getRequireModuleName(callExpr) : null;
      if (source !== null) this.reportIfNeeded(e.span(), cowDeref_U8s(source), () => UNASSIGNED, true, cx);
    }
  }

  reportIfNeeded(span: Span, moduleName: Bytes, actualStyles: () => u8, isRequire: boolean, cx: Pinned<Cx<ImportStyle>>): void {
    const allowedStyles = this.allowedStyles(moduleName);
    if (allowedStyles === null) return;
    let allowedStyles2: u8 = allowedStyles;
    // `const path = require("path")` is CommonJS's equivalent of a default import.
    if (isRequire && (allowedStyles2 & DEFAULT_STYLE) !== 0) allowedStyles2 |= NAMESPACE;
    if ((actualStyles() & (~allowedStyles2 & 255)) !== 0) {
      cx.report(span, IMPORT_STYLE)
        .data("allowed_styles", formatForDiagnostic(allowedStyles2))
        .data<Pinned<Buf>>("module_name", Buf.of(moduleName))
        .drop();
    }
  }

  allowedStyles(moduleName: Bytes): u8 | null {
    const base: u8 | null = !this.extendDefaultStyles
      ? null
      : isText(moduleName, "chalk") || isText(moduleName, "node:path") || isText(moduleName, "path")
        ? DEFAULT_STYLE
        : isText(moduleName, "node:util") || isText(moduleName, "util")
          ? NAMED
          : null;
    const all = this.styles.all();
    let styleOverride: ModuleStylesOverride | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      if (isSame(item.moduleName, moduleName)) {
        styleOverride = item;
        break;
      }
    }
    let allowedStyles: u8;
    if (styleOverride !== null) {
      const styles = styleOverride.styles;
      if (styles === null) return null;
      const [mentioned, allowed] = styles;
      allowedStyles = ((base ?? 0) & (~mentioned & 255)) | allowed;
    } else {
      if (base === null) return null;
      allowedStyles = base;
    }
    return allowedStyles !== 0 ? allowedStyles : null;
  }

  start(given: File): true | null {
    return true;
  }
}

const IMPORT_STYLE: Message = Message.new("", "Use {{allowed_styles}} import for module `{{module_name}}`.");

/** `named`, `named or default`, `named, namespace, or default` */
function formatForDiagnostic(styles: u8): string {
  const all: [[u8, string], [u8, string], [u8, string], [u8, string]] = [
    [NAMED, "named"],
    [NAMESPACE, "namespace"],
    [DEFAULT_STYLE, "default"],
    [UNASSIGNED, "unassigned"],
  ];
  const parts = pinned(new Vec<string>(64));
  for (const item of [all[0], all[1], all[2], all[3]] as const) {
    if ((styles & item[0]) === 0) continue;
    parts.push(item[1]);
  }
  if (parts.length >= 2) {
    const last = parts.room[parts.length - 1];
    const allButLast = subarray(parts.room, 0, parts.length - 2);
    if (allButLast.length !== 0) {
      const to = parts.length - 1;
      return `${(to <= parts.length ? subarray(parts.room, 0, to) : []).join(", ")}, or ${last}`;
    }
  }
  return parts.all().join(" or ");
}

function getActualImportDeclarationStyles(importDecl: Import): u8 {
  let sum: u8 = 0;
  for (const it of importDecl.named().each(ImportSpec)) {
    sum |= !it.imported().isString() && it.imported().name.is("default") ? DEFAULT_STYLE : NAMED;
  }
  const styles = sum | (importDecl.default() !== null ? DEFAULT_STYLE : 0) | (importDecl.namespace() !== null ? NAMESPACE : 0);
  if (styles === 0) return UNASSIGNED;
  return styles;
}

function getActualAssignmentTargetStyles(pattern: Pat): u8 {
  const kind = pattern.kind();
  if (kind.kind !== PatKindTag.Object) return NAMESPACE;
  const properties = kind.value;
  let sum: u8 = 0;
  for (const it of properties.each(PatProp)) {
    const key = it.key();
    const name = key !== null ? staticName(key) : null;
    sum = sum | (name !== null && name.is("default") ? DEFAULT_STYLE : NAMED);
  }
  if (sum === 0) return UNASSIGNED;
  return sum;
}

/** The text of `"a"`, `` `a${"b"}` ``, `"a" + "b"`. */
function getModuleName(expr: Expr): Cow<Bytes, Pinned<Buf>> | null {
  const value = getInnerExpression(expr).asString();
  if (value !== null) return { kind: CowKind.Borrowed, value: value.bytes() };
  const name = pinned(new Buf());
  const pending = pinned(new Vec<Expr>(96));
  pending.push(expr);
  for (;;) {
    const expr = pending.length > 0 ? pending.pop() : null;
    const expr2 = expr !== null ? getInnerExpression(expr) : null;
    if (expr2 === null) break;
    const kind = expr2.kind();
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) {
      const { left, right } = kind;
      pending.pushAll(right, left);
    } else if (!toJsString(expr2, name)) {
      return null;
    }
  }
  return { kind: CowKind.Owned, value: name };
}

/** `ToJsString` of `oxc_ecmascript`, for strings, templates, numbers, booleans, `null` and `void 0`. */
function toJsString(expr: Expr, out: Pinned<Buf>): boolean {
  const kind = expr.kind();
  let value: Name;
  switch (kind.kind) {
    case ExprKindTag.String:
      value = kind.value;
      break;
    case ExprKindTag.BigInt:
      value = kind.value;
      break;
    case ExprKindTag.Number:
      out.add(numberToString(kind.value).bytes());
      return true;
    case ExprKindTag.Null:
      out.addShort(0x6c6c756en, 4);
      return true;
    case ExprKindTag.True:
      out.addShort(0x65757274n, 4);
      return true;
    case ExprKindTag.False:
      out.addShort(0x65736c6166n, 5);
      return true;
    case ExprKindTag.Unary:
      if (kind.op === UnOp.Void) {
        out.addText("undefined");
        return true;
      }
      return false;
    case ExprKindTag.Template: {
      const template = kind.value;
      if (isSafeToRecurse(init())) {
        const end = template.quasiCount();
        for (let i = 0; i < end; i++) {
          const cooked = template.cooked(i);
          if (cooked === null) return false;
          out.add(cooked.bytes());
          const it = template.getExprs().get(i, Expr);
          if (it !== null && (it.isParenthesized() || !toJsString(it, out))) return false;
        }
        return true;
      }
      return false;
    }
    default:
      return false;
  }
  out.add(value.bytes());
  return true;
}

/** The `"a"` in `require("a")`. */
function getRequireModuleName(callExpr: Call): Cow<Bytes, Pinned<Buf>> | null {
  const argument = callExpr.args().first(Expr);
  if (!(argument !== null && callExpr.args().getLen(Expr) === 1 && argument.tag() !== ExprTag.Spread)) return null;
  const cow = getInnerExpression(callExpr.callee()).isIdent("require") ? getModuleName(argument) : undefined;
  if (cow === undefined) return null;
  return cow;
}

/** `const a = await import("b")`, which is checked as a declaration. */
function isAssignedDynamicImport(e: Expr): boolean {
  const expr = plain(e);
  const node = expr !== null ? expr.parent() : null;
  if (node !== null && node.kind === NodeKind.Expr) {
    const awaitExpr = node.value;
    if (awaitExpr.tag() === ExprTag.Await) {
      const expr = plain(awaitExpr);
      const node = expr !== null ? expr.parent() : null;
      if (node !== null && node.kind === NodeKind.VarDecl) return true;
    }
  }
  return false;
}
