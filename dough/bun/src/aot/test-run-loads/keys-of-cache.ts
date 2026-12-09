"use on demand";
"use among threads";
import { type Bytes, endsWith, isSame, isText, startsWith } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import type { ResolvedBuiltins } from "../builtins/resolve.ts";
import { type KeyOfModuleCache, KeyOfModuleCacheKind } from "../builtins/resolve/module-cache.ts";
import { findEntryThatRequireLooksFor } from "../load/contents/load-names.ts";
import { type FileOfKey, FileOfKeyKind, type LoadsOfFile, WhyEveryFile } from "./index.ts";
import { type RuntimeModule, runtimeModuleRegistryId } from "../../codegen/aot-builtin-ids.ts";
import { u32Cmp } from "../../common/answers.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import { BUN_ALIASES } from "../../resolve-builtins/hardcoded-module.ts";
import type { Interner, SemaAtom } from "../../sema/atom.ts";
import { type BoundInInArena, ParentKind, type SymbolId } from "../../sema/bind/index.ts";
import { BindingInitializerKind, BindingTag, equalsBinding } from "../../sema/bind/runtime.ts";
import { ConstantKind, FoldedValueKind, getValueOfConstant, getValueOfFoldedValue } from "../../sema/fold.ts";
import { findExportOfPathModule } from "../../sema/fold/string-affixes.ts";
import { BinOp, type ExprId, ExprKindTag, type StmtId, StmtKindTag, exprIdIsSome, fileInIdAt, stmtIdIsSome } from "../../sema/hir.ts";
import {
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../../sema/hir/expr-flags.ts";
import { ImportSiteKindTag, type ImportSpecifier, ImportSpecifierKind, equalsImportSiteKind } from "../../sema/import-sites.ts";
import { type FileInInArena, NodeDataKind } from "../../sema/node.ts";
import { byteRangeOfNode } from "../../sema/program/code-file.ts";
import { ComputedResolutionKind, SiteResolutionKind } from "../../sema/resolve/code.ts";
import type { FinishedFile } from "../../sema/resolve/code-host.ts";
import { sharedSortUnstableByKey } from "../../sema/util.ts";

function findFileOfKey(request: Pinned<FinishedFile>, key: KeyOfModuleCache): FileOfKey | null {
  const { hir, bound, analysis } = request;
  if (key.kind === KeyOfModuleCacheKind.Text) {
    const path = key.value;
    return { kind: FileOfKeyKind.Path, value: path };
  }
  const key2 = key.value;
  let key3: ExprId = fileInSkipTypeAssertions(hir, key2);
  const followed = pinned(new Vec<u32>(64));
  for (;;) {
    const constant = analysis.decisions.constant(hir, key3);
    if (
      (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String) ||
      (constant.kind === FoldedValueKind.ConstantOutsideDeadZone && constant.value.kind === ConstantKind.String)
    ) {
      const path = getValueOfConstant(getValueOfFoldedValue(constant));
      return { kind: FileOfKeyKind.Path, value: path };
    }
    const site = analysis.importSiteOfCall(key3);
    if (site !== null && equalsImportSiteKind(analysis.importSites[site].kind, { kind: ImportSiteKindTag.RequireResolve, value: key3 })) {
      return { kind: FileOfKeyKind.Site, value: site >>> 0 };
    }
    const binding = bound.binding(key3);
    if (binding.kind !== BindingTag.Symbol) return null;
    const symbol = binding.value;
    if (!bound.isEvaluatedIdent(key3) || !bound.isStableBinding(symbol) || followed.all().includes(symbol)) return null;
    followed.push(symbol);
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    if (bindingInitializer.kind !== BindingInitializerKind.Expression) return null;
    const initializer = bindingInitializer.value;
    key3 = fileInSkipTypeAssertions(hir, initializer);
  }
}

export const enum TextOfRunKind {
  Text,
  PathOfSite,
  Dirname,
  Concatenation,
  Separator,
}
export type TextOfRun =
  | { readonly kind: TextOfRunKind.Text; readonly value: SemaAtom }
  | { readonly kind: TextOfRunKind.PathOfSite; readonly value: u32 }
  | { readonly kind: TextOfRunKind.Dirname; readonly value: Gc<Ref<TextOfRun>> }
  | { readonly kind: TextOfRunKind.Concatenation; readonly value: Gc<Ref<[TextOfRun, TextOfRun]>> }
  | { readonly kind: TextOfRunKind.Separator };

function findTextOfRun(request: Pinned<FinishedFile>, text: ExprId, ledHere: Lasting<SymbolId[]>): TextOfRun | null {
  const { hir, bound, atoms } = request;
  if (!isSafeToRecurse(init())) return null;
  let text2: ExprId = fileInSkipTypeAssertions(hir, text);
  const followed = pinned(vecOf(ledHere.slice()));
  for (;;) {
    const fileOfKey = findFileOfKey(request, { kind: KeyOfModuleCacheKind.Computed, value: text2 });
    if (fileOfKey !== null && fileOfKey.kind === FileOfKeyKind.Path) {
      const known = fileOfKey.value;
      return { kind: TextOfRunKind.Text, value: known };
    }
    if (fileOfKey !== null && fileOfKey.kind === FileOfKeyKind.Site) {
      const site = fileOfKey.value;
      return { kind: TextOfRunKind.PathOfSite, value: site };
    }
    const exportOfPath = (named: ExprId): Bytes | null => {
      const exportOfPathModule = findExportOfPathModule(hir, bound, named);
      return exportOfPathModule !== null ? atoms.bytes(exportOfPathModule) : null;
    };
    const kind = hir.exprs[text2].kind;
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) {
      const { left, right } = kind;
      const textOfRun = findTextOfRun(request, left, followed.all());
      if (textOfRun === null) return null;
      const text = findTextOfRun(request, right, followed.all());
      if (text === null) return null;
      return { kind: TextOfRunKind.Concatenation, value: boxed<[TextOfRun, TextOfRun]>([textOfRun, text]) };
    }
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      if (hir.calls[call].args.len === 1) {
        const exportOfPath2 = exportOfPath(hir.calls[call].callee);
        if (exportOfPath2 !== null && isText(exportOfPath2, "dirname")) {
          const of2 = findTextOfRun(request, fileInIdAt(hir, hir.calls[call].args, 0), followed.all());
          if (of2 === null) return null;
          return { kind: TextOfRunKind.Dirname, value: boxed<TextOfRun>(of2) };
        }
      }
    }
    const exportOfPath2 = exportOfPath(text2);
    if (exportOfPath2 !== null && isText(exportOfPath2, "sep")) return { kind: TextOfRunKind.Separator };
    const binding = bound.binding(text2);
    if (binding.kind !== BindingTag.Symbol) return null;
    const symbol = binding.value;
    if (!bound.isEvaluatedIdent(text2) || !bound.isStableBinding(symbol) || followed.all().includes(symbol)) return null;
    followed.push(symbol);
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    if (bindingInitializer.kind !== BindingInitializerKind.Expression) return null;
    const initializer = bindingInitializer.value;
    text2 = fileInSkipTypeAssertions(hir, initializer);
  }
}

function findStartOfKey(request: Pinned<FinishedFile>, key: ExprId): TextOfRun | null {
  const { hir, bound, atoms } = request;
  const binding = bound.binding(fileInSkipTypeAssertions(hir, key));
  if (binding.kind !== BindingTag.Symbol) return null;
  const name = binding.value;
  if (!bound.isStableBinding(name)) return null;
  const findInTest = (test: ExprId): TextOfRun | null => {
    const conjuncts = pinned(vecOf<u32>([test]));
    while (conjuncts.length > 0) {
      const conjunct = conjuncts.pop();
      const conjunct2 = fileInSkipTypeAssertions(hir, conjunct);
      const kind = hir.exprs[conjunct2].kind;
      if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.And) {
        const left = kind.left;
        conjuncts.pushAll(kind.right, left);
      } else if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        if (hir.calls[call].args.len === 1) {
          const key = fileInMemberKey(hir, hir.calls[call].callee);
          if (!(key !== null && key[1].kind === MemberKeyKind.Name)) continue;
          const asked = key[0];
          const method = getValueOfMemberKey(key[1]);
          if (
            isText(atoms.bytes(method), "startsWith") &&
            equalsBinding(bound.binding(fileInSkipTypeAssertions(hir, asked)), { kind: BindingTag.Symbol, value: name })
          ) {
            const start = findTextOfRun(request, fileInIdAt(hir, hir.calls[call].args, 0), []);
            if (start !== null) return start;
          }
        }
      }
    }
    return null;
  };
  let expression: ExprId = key;
  let stmtId: StmtId;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(expression);
    if (parentOfExpr.kind === ParentKind.Expr && exprIdIsSome(parentOfExpr.value)) {
      expression = parentOfExpr.value;
    } else {
      if (parentOfExpr.kind === ParentKind.Stmt) {
        const statement = parentOfExpr.value;
        if (stmtIdIsSome(statement)) {
          stmtId = statement;
          break;
        }
      }
      return null;
    }
  }
  let statement: StmtId = stmtId;
  for (;;) {
    const parentOfStmt = bound.parentOfStmt(statement);
    if (parentOfStmt.kind !== ParentKind.Stmt) break;
    const parent = parentOfStmt.value;
    if (!stmtIdIsSome(parent)) break;
    const kind = hir.stmts[parent].kind;
    if (kind.kind === StmtKindTag.If) {
      const test = kind.test;
      if (kind.yes === statement) {
        const start = findInTest(test);
        if (start !== null) return start;
      }
    }
    statement = parent;
  }
  return null;
}

function notePartsOfKey(request: Pinned<FinishedFile>, key: ExprId, found: Pinned<LoadsOfFile>): boolean {
  const { analysis, atoms } = request;
  const texts = analysis.findKeyStoredInCache(key);
  if (texts === null) return false;
  const parts = pinned(new Vec<[u32, u32 | null]>(64));
  for (const text of analysis.alternativesOf(texts)) {
    switch (text.kind) {
      case ImportSpecifierKind.Constant: {
        const text2 = text.value;
        parts.push([text2, null]);
        break;
      }
      case ImportSpecifierKind.Pattern: {
        const { prefix, suffix } = text;
        if (atoms.bytes(prefix).length !== 0 || atoms.bytes(suffix).length !== 0) {
          parts.push([prefix, suffix]);
          break;
        }
        return false;
      }
      case ImportSpecifierKind.OneOf:
      case ImportSpecifierKind.Unknown:
        return false;
    }
  }
  found.partsOfKeysTakenOut.add(parts.all());
  return true;
}

function isStoredUnder(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, key: ExprId): boolean {
  const parentOfExpr = bound.parentOfExpr(key);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const entry = parentOfExpr.value;
  const kind = hir.exprs[entry].kind;
  if (!(kind.kind === ExprKindTag.Index && kind.index === key)) return false;
  let target: ExprId = entry;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(target);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    if (fileInTypeAssertionOperand(hir, parent) !== target) break;
    target = parent;
  }
  return bound.getAssignmentTarget(hir, target) !== null;
}

export function lookAtKeys(request: Pinned<FinishedFile>, builtins: Pinned<ResolvedBuiltins>, found: Pinned<LoadsOfFile>): void {
  const { hir, bound, analysis } = request;
  const resolutions = request.resolutions;
  const isNameUnknown = (site: u32): boolean => {
    const resolution = resolutions[site];
    if (resolution.kind === SiteResolutionKind.Computed && resolution.value.kind === ComputedResolutionKind.All) return true;
    return false;
  };
  const all = builtins.keysTakenOutOfModuleCache;
  const keysOfEntriesHandedOn = builtins.keysOfEntriesHandedOn;
  const count = all.length;
  const count2 = count + keysOfEntriesHandedOn.length;
  for (let i = 0; i < count2; i++) {
    const keyOfModuleCache: [KeyOfModuleCache, WhyEveryFile] =
      i < count
        ? [all[i], WhyEveryFile.TakesOutUnderUnknownKey]
        : [keysOfEntriesHandedOn[i - count], WhyEveryFile.HandsEntryOnUnderUnknownKey];
    const [key, whyEveryFile] = keyOfModuleCache;
    const file = findFileOfKey(request, key);
    if (key.kind !== KeyOfModuleCacheKind.Computed) {
      if (file !== null) found.filesTakenOut.push(file);
      continue;
    }
    const written = key.value;
    if (file !== null && file.kind === FileOfKeyKind.Site && !isNameUnknown(file.value)) {
      const site = file.value;
      found.filesTakenOut.push({ kind: FileOfKeyKind.Site, value: site });
    } else if (file !== null && file.kind === FileOfKeyKind.Path) {
      const path = file.value;
      found.filesTakenOut.push({ kind: FileOfKeyKind.Path, value: path });
    } else {
      const at = byteRangeOfNode(hir, { kind: NodeDataKind.Expr, value: written })[0];
      const start = findStartOfKey(request, written);
      if (start !== null) {
        found.startsOfKeysTakenOut.push([start, at]);
      } else if (!notePartsOfKey(request, written, found)) {
        if (found.takesAnyFileOut === null) found.takesAnyFileOut = [whyEveryFile, at];
      }
    }
    if (!isStoredUnder(hir, bound, written)) continue;
    if (file !== null && file.kind === FileOfKeyKind.Path) continue;
    const texts: ImportSpecifier =
      file !== null && file.kind === FileOfKeyKind.Site
        ? analysis.importSites[file.value].specifier
        : (analysis.findKeyStoredInCache(written) ?? { kind: ImportSpecifierKind.Unknown });
    for (const text of analysis.alternativesOf(texts)) {
      switch (text.kind) {
        case ImportSpecifierKind.Constant: {
          const text2 = text.value;
          found.startsOfKeysStored.push([text2, null]);
          break;
        }
        case ImportSpecifierKind.Pattern: {
          const { prefix, suffix } = text;
          found.startsOfKeysStored.push([prefix, suffix]);
          break;
        }
        case ImportSpecifierKind.OneOf:
        case ImportSpecifierKind.Unknown:
          found.storesUnderKeyNobodyReads = true;
          break;
      }
    }
  }
}

function findModuleStoredUnder(key: Bytes): RuntimeModule | null {
  "use inline";
  const entryThatRequireLooksFor = findEntryThatRequireLooksFor(key);
  if (entryThatRequireLooksFor === null) return null;
  const [lookedUnder, module] = entryThatRequireLooksFor;
  return isSame(lookedUnder, key) ? module : null;
}

export function findLibraryModulesThatEntriesMayAnswer(
  atoms: Pinned<Interner>,
  keys: Lasting<[SemaAtom, SemaAtom | null][]>,
  isAnyKeyStored: boolean,
): Vec<RuntimeModule> {
  if (keys.length === 0 && !isAnyKeyStored) return new Vec<RuntimeModule>();
  const mayBe = (name: Bytes): boolean =>
    isAnyKeyStored ||
    keys.some(([start, end]) => {
      const atomsStart = atoms.bytes(start);
      const end2 = end !== null ? atoms.bytes(end) : null;
      return end2 === null
        ? isSame(name, atomsStart)
        : name.length >= atomsStart.length + end2.length && startsWith(name, atomsStart) && endsWith(name, end2);
    });
  const modules = pinned(new Vec<RuntimeModule>());
  for (const part of BUN_ALIASES) {
    for (const [item] of part) {
      if (!mayBe(item)) continue;
      const moduleStoredUnder = findModuleStoredUnder(item);
      if (moduleStoredUnder === null) continue;
      modules.push(moduleStoredUnder);
    }
  }
  sharedSortUnstableByKey<RuntimeModule, u32>(modules.all(), module => runtimeModuleRegistryId(module), u32Cmp);
  modules.dedup((x, y) => x === y);
  return modules.moved();
}
