"use on demand";
"use among threads";
import { holdsFor } from "../../../../../rust/core.ts";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import "../../../../model/rustc-hash.ts";
import { HashMap } from "../../../../model/std/collections/hash/map.ts";
import { KNOWN_default, type SemaAtom, atomIsSome } from "../../../atom.ts";
import {
  type BoundInInArena,
  type Decl,
  DeclKind,
  ParentKind,
  PatParentKind,
  type Redeclaration,
  SYM_FLAGS_EXPORT_VALUE,
  SYM_FLAGS_VALUE,
} from "../../../bind/index.ts";
import { BindingKind, BindingTag } from "../../../bind/runtime.ts";
import { DiagnosticClass } from "../diagnostic-class.ts";
import { isReached } from "./expressions.ts";
import { earlyErrorAt } from "./sink.ts";
import { isErasedSyntax } from "./syntax-class.ts";
import { checkLocalExportNames } from "./typescript-syntax.ts";
import { isLeftToLoader } from "../left-out-bodies.ts";
import { symbolsOfAliasDeclarations } from "../../errors-aliases.ts";
import { newDiagnosticForDeclarationName } from "../../errors-duplicates.ts";
import { rootDeclaration } from "../../errors-names-and-exports.ts";
import type { Checker } from "../../flow.ts";
import { checkerBound, checkerHir, exprsByKind } from "../../index.ts";
import { spanOfToken } from "../../related.ts";
import { ArgKind, addDiagnostic } from "../../sink.ts";
import { getErrorRangeForNode } from "../../spans.ts";
import {
  Chain,
  type ExprId,
  ExprKindTag,
  ExprTag,
  FLAGS_DEFAULT,
  StmtKindTag,
  UnOp,
  VarKind,
  exportSpecIdFrom,
  fileInIsInKnownEvaluation,
  fileInNamePos,
} from "../../../hir.ts";
import { fileInSkipTypeAssertions } from "../../../hir/expr-flags.ts";
import { type FileInInArena, declToNode } from "../../../node.ts";
import { type FileId, OfSym, type Sym } from "../../../program.ts";

export function checkRedeclarationEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  for (const entry of bound.runtime.earlyRedeclarations()) {
    const code =
      isDefaultExport(hir, entry.earlier) && isDefaultExport(hir, entry.later)
        ? 2528
        : isBlockScoped(hir, bound, entry.earlier) || isBlockScoped(hir, bound, entry.later)
          ? 2451
          : 2300;
    const diagnostic = newDiagnosticForDeclarationName(self, file, entry.later, code);
    if (diagnostic !== null) addDiagnostic(self, diagnostic.withClass(DiagnosticClass.EarlyError));
    else earlyErrorAt(self, [file, 0, 0], 2528, []);
  }
}

export function checkImportRedeclarationEarlyErrors(self: Checker, file: FileId): void {
  if (checkerHir(self, file).isJs) return;
  const files = self.files;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const aliases = symbolsOfAliasDeclarations(self, file);
  const all = aliases.rows.keys.all();
  const syms = aliases.rows.values.all();
  const count = Math.min(all.length, syms.length);
  const list = bound.redeclarations;
  const redeclarations: Lasting<Redeclaration[]> = list !== null ? list.all() : [];
  const declarations = pinned(new Vec<[Decl, Sym]>());
  for (let i = 0; i < count; i++) declarations.push([all[i], syms[i]]);
  for (const redeclaration of redeclarations) declarations.push([redeclaration.decl, files.sym(file, redeclaration.symbol)]);
  const values = SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE;
  const firstOfTheFile = pinned(HashMap.default2<Sym, u32, typeof OfSym>(OfSym));
  const decls = declarations.all();
  for (const [decl, sym] of decls) {
    let isOfTheFile: boolean;
    if (decl.kind === DeclKind.ImportEquals) {
      isOfTheFile = !files.isTypeOnlyImportOrExportDeclaration(file, decl);
    } else {
      const it =
        (files.flags(sym) & values) !== 0 &&
        holdsFor(
          decl as Decl,
          decl2 =>
            !(decl2.kind === DeclKind.ImportDefault || decl2.kind === DeclKind.ImportNamespace || decl2.kind === DeclKind.ImportSpec),
        );
      isOfTheFile = it && !isErasedSyntax(self, file, hir.node<Decl>(decl, declToNode));
    }
    if (isOfTheFile) {
      const start = getErrorRangeForNode(self, file, hir.node<Decl>(decl, declToNode))[0];
      const x = firstOfTheFile.findOrInsert(sym, start);
      firstOfTheFile.rows.values.room[x] = Math.min(start, firstOfTheFile.rows.values.room[x]);
    }
  }
  const declarationsDecls = declarations.all();
  for (const [decl, sym] of declarationsDecls) {
    const decl2 = decl;
    if (!(
      (decl2.kind === DeclKind.ImportDefault || decl2.kind === DeclKind.ImportNamespace || decl2.kind === DeclKind.ImportSpec) &&
      !files.isTypeOnlyImportOrExportDeclaration(file, decl)
    ))
      continue;
    const first = firstOfTheFile.lookUp(sym);
    if (first === undefined) continue;
    const [start, end]: [u32, u32] = getErrorRangeForNode(self, file, hir.node<Decl>(decl, declToNode));
    if (first < start) earlyErrorAt(self, [file, start, end], 2440, [{ kind: ArgKind.Sym, value: sym }]);
  }
}

export function checkConstantAssignmentEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const isBundled = self.p.files.options.buildsExecutable && !isLeftToLoader(self, file);
  for (const store of bound.runtime.stores()) {
    const kind = hir.exprs[store.target].kind;
    if (kind.kind !== ExprKindTag.Ident) continue;
    const name = kind.value;
    if (fileInIsInKnownEvaluation(hir, hir.exprs[store.target].pos)) continue;
    const bindingKind = bound.bindingKind(store.symbol);
    let code: u32;
    switch (bindingKind) {
      case BindingKind.Const: {
        const decls = bound.symbol(store.symbol).decls;
        if (
          !decls.some(
            item =>
              !(item.kind === DeclKind.Var || item.kind === DeclKind.Require) || hir.pats[item.value].pos !== hir.pats[item.value].end,
          )
        )
          continue;
        code = 2588;
        break;
      }
      case BindingKind.Import:
        if (!isBundled) continue;
        code = 2632;
        break;
      default:
        continue;
    }
    earlyErrorAt(self, spanOfToken(self, file, hir.exprs[store.target].pos), code, [{ kind: ArgKind.Atom, value: name }]);
  }
}

export function checkNamespaceMemberAssignmentEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (self.p.files.options.allowsEsModuleMark || isLeftToLoader(self, file) || !hir.imports.some(x => atomIsSome(x.namespace))) return;
  const index = exprsByKind(self, file);
  const all = index.of(ExprTag.Dot);
  const indexAll = index.of(ExprTag.Index);
  const targets = pinned(new Vec<[u32, u32]>());
  for (const item of all) {
    if (!(isReached(bound, item) && bound.getAssignmentTarget(hir, item) !== null)) continue;
    targets.push([item, 2540]);
  }
  for (const item of indexAll) {
    if (!(isReached(bound, item) && bound.getAssignmentTarget(hir, item) !== null)) continue;
    targets.push([item, 2540]);
  }
  for (const e of index.of(ExprTag.Unary)) {
    const kind = hir.exprs[e].kind;
    if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete) {
      const operand = kind.operand;
      if (isReached(bound, e)) targets.push([fileInSkipTypeAssertions(hir, operand), 2704]);
    }
  }
  const targetsAll = targets.all();
  for (const [e, code] of targetsAll) {
    const f = (e: ExprId): [ExprId, SemaAtom] | null => {
      const kind = hir.exprs[e].kind;
      if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) return null;
      const { obj, chain } = kind;
      const obj2 = fileInSkipTypeAssertions(hir, obj);
      const kind2 = hir.exprs[obj2].kind;
      if (!(kind2.kind === ExprKindTag.Ident && chain === Chain.No)) return null;
      const name = kind2.value;
      const binding = bound.binding(obj2);
      if (binding.kind !== BindingTag.Symbol) return null;
      const symbol = binding.value;
      const declarations = bound.symbol(symbol).decls;
      return declarations.some(x => x.kind === DeclKind.ImportNamespace) ? [obj2, name] : null;
    };
    const exprId = f(e);
    if (exprId === null) continue;
    const [star, starName] = exprId;
    if (fileInIsInKnownEvaluation(hir, hir.exprs[e].pos)) continue;
    const kind = hir.exprs[e].kind;
    let at: u32;
    let name: u32 | null;
    if (kind.kind === ExprKindTag.Dot) {
      const name2 = kind.name;
      at = fileInNamePos(hir, e);
      name = name2;
    } else if (kind.kind === ExprKindTag.Index) {
      const index = kind.index;
      const kind2 = hir.exprs[index].kind;
      if (kind2.kind === ExprKindTag.String) {
        const name2 = kind2.value;
        at = hir.exprs[index].pos;
        name = name2;
      } else {
        at = hir.exprs[star].pos;
        name = null;
      }
    } else {
      continue;
    }
    const at2 = spanOfToken(self, file, at);
    if (name !== null && code === 2540) earlyErrorAt(self, at2, code, [{ kind: ArgKind.Atom, value: name }]);
    else if (name !== null) earlyErrorAt(self, at2, code, []);
    else earlyErrorAt(self, at2, 2632, [{ kind: ArgKind.Atom, value: starName }]);
  }
}

export function checkExportEarlyErrors(self: Checker, file: FileId): void {
  checkLocalExportNames(self, file);
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (!hir.isJs) return;
  for (const export_ of hir.exports) {
    if (export_.hasModuleSpecifier || export_.typeOnly || bound.parentOfStmt(export_.stmt).kind === ParentKind.None) continue;
    const from = export_.items.start;
    const end = (export_.items.start + export_.items.len) >>> 0;
    for (let i = from; i < end; i++) {
      const item = exportSpecIdFrom(i);
      const spec = hir.exportSpecs[item];
      if (spec.typeOnly) continue;
      if (bound.exportedBinding(item).kind === BindingTag.Free) {
        earlyErrorAt(self, [file, spec.localPos, 0], 2661, [{ kind: ArgKind.Atom, value: spec.local }]);
      }
    }
  }
}

function isDefaultExport(hir: Pinned<FileInInArena>, decl: Decl): boolean {
  switch (decl.kind) {
    case DeclKind.ExportExpr: {
      const s = decl.value;
      if (hir.stmts[s].kind.kind === StmtKindTag.ExportDefault) return true;
      return false;
    }
    case DeclKind.Fn: {
      const f = decl.value;
      return (hir.fns[f].flags & FLAGS_DEFAULT) !== 0;
    }
    case DeclKind.Class: {
      const c = decl.value;
      return (hir.classes[c].flags & FLAGS_DEFAULT) !== 0;
    }
    case DeclKind.ExportSpec: {
      const x = decl.value;
      return hir.exportSpecs[x].exported === KNOWN_default;
    }
    default:
      return false;
  }
}

function isBlockScoped(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, decl: Decl): boolean {
  if (decl.kind === DeclKind.Class) return true;
  if (decl.kind === DeclKind.Var || decl.kind === DeclKind.Require) {
    const pat = decl.value;
    const declaration = rootDeclaration(bound, pat);
    if (declaration.kind === PatParentKind.Var) {
      const d = declaration.value;
      if (hir.varDecls[d].kind !== VarKind.Var) return true;
    }
    return false;
  }
  return false;
}
