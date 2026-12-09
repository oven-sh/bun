"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { latin1 } from "dough";
import { type ResolvedBuiltins, ResolvedKind } from "../../builtins/resolve.ts";
import { DirectiveKind as SyntaxDirectiveKind, IntrinsicKind } from "../../builtins/table/syntax.ts";
import { type FunctionVisibility, functionVisibilityFromName } from "../../../codegen/aot-schema.ts";
import type { Interner } from "../../../sema/atom.ts";
import type { FileAnalysis } from "../../../sema/file-analysis.ts";
import { FoldedValueKind } from "../../../sema/fold.ts";
import {
  type ExportId,
  type ExprId,
  ExprKindTag,
  FLAGS_AMBIENT,
  FLAGS_CONST,
  FLAGS_TYPE_ONLY,
  type FnId,
  PatKindTag,
  type StmtId,
  StmtKindTag,
  type VarDeclId,
  VarKind,
  exportSpecIdFrom,
  hasBody,
  stmtIdFrom,
  varDeclIdFrom,
} from "../../../sema/hir.ts";
import { type ImportSiteKind, ImportSiteKindTag } from "../../../sema/import-sites.ts";
import type { FileInInArena } from "../../../sema/node.ts";

class LibrarySource implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly analysis: Pinned<FileAnalysis>,
    readonly builtins: Pinned<ResolvedBuiltins>,
    readonly atoms: Pinned<Interner>,
  ) {}

  classifyLibraryStatement(statement: StmtId): LibraryStatement {
    const hir = this.hir;
    const kind = hir.stmts[statement].kind;
    let isErased: boolean;
    switch (kind.kind) {
      case StmtKindTag.Fn: {
        const function_ = kind.value;
        const func = hir.fns[function_];
        if (hasBody(func) && (func.flags & FLAGS_AMBIENT) === 0) return { kind: LibraryStatementKind.Function, value: function_ };
        isErased = true;
        break;
      }
      case StmtKindTag.Expr: {
        const expression = kind.value;
        const directive = this.findDirective(expression);
        if (directive !== null) return { kind: LibraryStatementKind.Directive };
        return { kind: LibraryStatementKind.TopLevelCode };
      }
      case StmtKindTag.Empty:
      case StmtKindTag.Directive:
      case StmtKindTag.Interface:
      case StmtKindTag.TypeAlias:
        isErased = true;
        break;
      case StmtKindTag.Import: {
        const import_ = kind.value;
        isErased = !this.hasImportSite({ kind: ImportSiteKindTag.Import, value: import_ });
        break;
      }
      case StmtKindTag.ImportEquals: {
        const declaration = kind.value;
        const list = hir.importEquals;
        isErased = ((list !== null ? list.all() : [])[declaration].flags & (FLAGS_AMBIENT | FLAGS_TYPE_ONLY)) !== 0;
        break;
      }
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        isErased = this.isTypeOnlyExport(export_);
        break;
      }
      case StmtKindTag.ExportStar:
        isErased = !this.hasImportSite({ kind: ImportSiteKindTag.ExportStar, value: statement });
        break;
      case StmtKindTag.Var: {
        const declarations = kind.value;
        const from = declarations.start;
        const end = (declarations.start + declarations.len) >>> 0;
        isErased = allFrom(from, end, i => this.declaresNothingAtRunTime(varDeclIdFrom(i)));
        break;
      }
      case StmtKindTag.Class: {
        const class_ = kind.value;
        isErased = (hir.classes[class_].flags & FLAGS_AMBIENT) !== 0;
        break;
      }
      case StmtKindTag.Enum: {
        const declaration = kind.value;
        const list = hir.enums;
        isErased = ((list !== null ? list.all() : [])[declaration].flags & (FLAGS_AMBIENT | FLAGS_CONST)) !== 0;
        break;
      }
      case StmtKindTag.Module: {
        const declaration = kind.value;
        const list = hir.modules;
        isErased = ((list !== null ? list.all() : [])[declaration].flags & FLAGS_AMBIENT) >>> 0 === FLAGS_AMBIENT;
        break;
      }
      default:
        isErased = false;
    }
    if (isErased) return { kind: LibraryStatementKind.Erased };
    return { kind: LibraryStatementKind.TopLevelCode };
  }

  declaresNothingAtRunTime(declaration: VarDeclId): boolean {
    const hir = this.hir;
    const node = hir.varDecls[declaration];
    if ((node.flags & FLAGS_AMBIENT) !== 0) return true;
    const isNamedConst = node.kind === VarKind.Const && hir.pats[node.pat].kind.kind === PatKindTag.Ident;
    const initializer = this.analysis.decisions.constant(hir, node.init);
    if (initializer.kind === FoldedValueKind.Constant) return isNamedConst;
    return false;
  }

  hasImportSite(kind: ImportSiteKind): boolean {
    return this.analysis.importSiteIndex(kind) !== null;
  }

  isTypeOnlyExport(export_: ExportId): boolean {
    const hir = this.hir;
    const clause = hir.exports[export_];
    if (!!this.hasImportSite({ kind: ImportSiteKindTag.ExportFrom, value: export_ })) return false;
    if (clause.typeOnly) return true;
    const from = clause.items.start;
    const end = (clause.items.start + clause.items.len) >>> 0;
    return allFrom(from, end, i => hir.exportSpecs[exportSpecIdFrom(i)].typeOnly);
  }

  findDirective(expression: ExprId): Directive | null {
    const hir = this.hir;
    const kind2 = hir.exprs[expression].kind;
    let name: u32;
    let text: u32 | null;
    if (kind2.kind === ExprKindTag.Assign && kind2.op === 255) {
      const { target, value } = kind2;
      const kind = hir.exprs[value].kind;
      if (kind.kind !== ExprKindTag.String) return null;
      const text2 = kind.value;
      name = target;
      text = text2;
    } else {
      name = expression;
      text = null;
    }
    const ofExpr = this.builtins.ofExpr(name);
    if (!(ofExpr !== null && ofExpr.kind === ResolvedKind.Intrinsic && ofExpr.value.kind === IntrinsicKind.Directive)) return null;
    const kind = ofExpr.value.value;
    switch (kind) {
      case SyntaxDirectiveKind.Visibility:
        if (text !== null) return parseVisibility(this.atoms.bytes(text)) !== null ? { kind: DirectiveKind.Visibility } : null;
        if (text === null) return null;
        unreachable();
      case SyntaxDirectiveKind.OverriddenName:
        if (text !== null) return { kind: DirectiveKind.OverriddenName };
        if (text === null) return null;
        unreachable();
      case SyntaxDirectiveKind.LinkTimeConstant:
        if (text === null) return { kind: DirectiveKind.LinkTimeConstant };
        if (text !== null) return null;
        unreachable();
      case SyntaxDirectiveKind.AlwaysInline:
        if (text === null) return { kind: DirectiveKind.AlwaysInline };
        if (text !== null) return null;
        unreachable();
      case SyntaxDirectiveKind.Getter:
        if (text === null) return { kind: DirectiveKind.Getter };
        if (text !== null) return null;
        unreachable();
      case SyntaxDirectiveKind.Constructor:
        if (text === null) return { kind: DirectiveKind.Constructor };
        if (text !== null) return null;
        unreachable();
      default:
        if (text === null) return { kind: DirectiveKind.NakedConstructor };
        if (text !== null) return null;
        unreachable();
    }
  }
}

const enum DirectiveKind {
  Visibility,
  OverriddenName,
  LinkTimeConstant,
  AlwaysInline,
  Getter,
  Constructor,
  NakedConstructor,
}
type Directive =
  | { readonly kind: DirectiveKind.Visibility }
  | { readonly kind: DirectiveKind.OverriddenName }
  | { readonly kind: DirectiveKind.LinkTimeConstant }
  | { readonly kind: DirectiveKind.AlwaysInline }
  | { readonly kind: DirectiveKind.Getter }
  | { readonly kind: DirectiveKind.Constructor }
  | { readonly kind: DirectiveKind.NakedConstructor };

const enum LibraryStatementKind {
  Erased,
  Directive,
  Function,
  TopLevelCode,
}
type LibraryStatement =
  | { readonly kind: LibraryStatementKind.Erased }
  | { readonly kind: LibraryStatementKind.Directive }
  | { readonly kind: LibraryStatementKind.Function; readonly value: FnId }
  | { readonly kind: LibraryStatementKind.TopLevelCode };

export function collectLibraryFunctions(
  hir: Pinned<FileInInArena>,
  analysis: Pinned<FileAnalysis>,
  atoms: Pinned<Interner>,
  builtins: Pinned<ResolvedBuiltins>,
): Vec<[FnId, [u32, u32]]> {
  const source = new LibrarySource(hir, analysis, builtins, atoms);
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  const vec = pinned(new Vec<[u32, [u32, u32]]>());
  for (let i = from; i < to; i++) {
    const statement = stmtIdFrom(all[i]);
    if (source.analysis.decisions.isDeadStmt(statement)) continue;
    const classifyLibraryStatement = source.classifyLibraryStatement(statement);
    if (classifyLibraryStatement.kind !== LibraryStatementKind.Function) continue;
    const function_ = classifyLibraryStatement.value;
    const writtenAt = hir.stmts[statement].loc;
    const fnId: [FnId, [u32, u32]] | null = [function_, [writtenAt.pos, writtenAt.end]];
    if (fnId === null) continue;
    vec.push(fnId);
  }
  return vec.moved();
}

function parseVisibility(text: Bytes): FunctionVisibility | null {
  "use inline";
  if (!isUtf8(text)) return null;
  const name = latin1(text);
  return functionVisibilityFromName(name);
}
