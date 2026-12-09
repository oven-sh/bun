"use on demand";
"use among threads";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, pinned, searchBy, sortPart } from "../../../rust/vec.ts";
import { u64 } from "dough";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { KNOWN_eval, OfU32, type SemaAtom, atomIsSome } from "../atom.ts";
import { type BoundInInArena, type Decl, DeclKind, ParentKind, type SymbolId, symbolIdIsNone, symbolIdIsSome } from "../bind/index.ts";
import { BindingTag, ImplicitReferenceKindTag } from "../bind/runtime.ts";
import type { Decisions } from "../fold.ts";
import {
  type Expr,
  type ExprId,
  ExprKindTag,
  FLAGS_AMBIENT,
  FLAGS_EXPORT,
  FLAGS_REPLACED_BODY,
  FLAGS_TYPE_ONLY,
  type ImportEquals,
  type ImportEqualsId,
  PatKindTag,
  TypeNodeKindTag,
  exportSpecIdFrom,
  exprIdCmp,
  fileInIsInKnownEvaluation,
  importSpecIdFrom,
} from "../hir.ts";
import { type FileInInArena, NodeDataKind } from "../node.ts";
import { BitsOfWord, newPositionSet, positionSetContains, positionSetInsert } from "../util.ts";

export class ImportUses implements Value {
  constructor(
    readonly isImport: Inline<Pinned<Vec<u64>>>,
    readonly usedLive: Inline<Pinned<Vec<u64>>>,
    readonly usedAnywhere: Inline<Pinned<Vec<u64>>>,
    readonly readLive: Inline<Pinned<Vec<u64>>>,
  ) {}

  moved(): ImportUses {
    return new ImportUses(this.isImport.moved(), this.usedLive.moved(), this.usedAnywhere.moved(), this.readLive.moved());
  }

  static new(symbolCount: usize): ImportUses {
    "use inline";
    return new ImportUses(
      /* isImport */ newPositionSet(symbolCount),
      /* usedLive */ newPositionSet(symbolCount),
      /* usedAnywhere */ newPositionSet(symbolCount),
      /* readLive */ newPositionSet(symbolCount),
    );
  }

  addUse(this: Pinned<ImportUses>, symbol: SymbolId, isLive: boolean): void {
    if (symbolIdIsNone(symbol) || !positionSetContains(this.isImport, symbol)) return;
    positionSetInsert(this.usedAnywhere, symbol);
    if (isLive) positionSetInsert(this.usedLive, symbol);
  }

  unusedSymbols(this: Pinned<ImportUses>): Vec<SymbolId> {
    const all = this.isImport.all();
    const vec = pinned(new Vec<u32>());
    for (let part = 0; part < all.length; part++) {
      const word = all[part];
      const iterator: Pinned<BitsOfWord> = new BitsOfWord(word);
      for (let next: usize | null = iterator.next(); next !== null; next = iterator.next()) {
        const position = part * 64 + next;
        if (positionSetContains(this.usedLive, position)) continue;
        vec.push(position >>> 0);
      }
    }
    return vec.moved();
  }

  symbolsUsedWithoutARead(this: Pinned<ImportUses>): Vec<SymbolId> {
    const all = this.usedLive.all();
    const vec = pinned(new Vec<u32>());
    for (let part = 0; part < all.length; part++) {
      const word = all[part];
      const iterator: Pinned<BitsOfWord> = new BitsOfWord(word);
      for (let next: usize | null = iterator.next(); next !== null; next = iterator.next()) {
        const position = part * 64 + next;
        if (positionSetContains(this.readLive, position)) continue;
        vec.push(position >>> 0);
      }
    }
    return vec.moved();
  }

  symbolsUsedOnlyInDeadCode(this: Pinned<ImportUses>): Vec<SymbolId> {
    const all = this.usedAnywhere.all();
    const vec = pinned(new Vec<u32>());
    for (let part = 0; part < all.length; part++) {
      const word = all[part];
      const iterator: Pinned<BitsOfWord> = new BitsOfWord(word);
      for (let next: usize | null = iterator.next(); next !== null; next = iterator.next()) {
        const position = part * 64 + next;
        if (positionSetContains(this.usedLive, position)) continue;
        vec.push(position >>> 0);
      }
    }
    return vec.moved();
  }
}

export function namesEval(e: Expr): boolean {
  "use inline";
  const kind = e.kind;
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    if (name === KNOWN_eval) return true;
  }
  return false;
}

function findImportSymbols(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, isImport: Pinned<Vec<u64>>): void {
  const end = hir.imports.length;
  for (let index = 0; index < end; index++) {
    if (!hir.imports[index].typeOnly) {
      const self = hir.imports[index].named;
      const from = self.start;
      const end = (self.start + self.len) >>> 0;
      const default_: Decl | null = atomIsSome(hir.imports[index].default_) ? { kind: DeclKind.ImportDefault, value: index } : null;
      const namespace: Decl | null = atomIsSome(hir.imports[index].namespace) ? { kind: DeclKind.ImportNamespace, value: index } : null;
      const all: Lasting<Decl[]> = default_ !== null ? [default_] : [];
      const decls: Lasting<Decl[]> = namespace !== null ? [namespace] : [];
      const vec = pinned(new Vec<Decl>());
      vec.add(all);
      vec.add(decls);
      for (let i = from; i < end; i++) vec.push({ kind: DeclKind.ImportSpec, value: importSpecIdFrom(i) });
      for (const symbol of vec.all()) {
        if (symbol.kind === DeclKind.ImportSpec && hir.importSpecs[symbol.value].typeOnly) continue;
        const boundSymbol = bound.declaredSymbol(symbol);
        if (!symbolIdIsSome(boundSymbol)) continue;
        positionSetInsert(isImport, boundSymbol);
      }
    }
  }
  const list = hir.importEquals;
  const all: Lasting<ImportEquals[]> = list !== null ? list.all() : [];
  for (let index = 0; index < all.length; index++) {
    const import_ = all[index];
    const decl: Decl = { kind: DeclKind.ImportEquals, value: index >>> 0 };
    const symbol = bound.declaredSymbol(decl);
    if (symbolIdIsSome(symbol) && (import_.flags & FLAGS_TYPE_ONLY) === 0) positionSetInsert(isImport, symbol);
  }
}

const enum AliasEvaluation {
  Never,
  WhenUsed,
  Always,
}

function aliasEvaluation(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, alias: ImportEqualsId): AliasEvaluation {
  const list = hir.importEquals;
  const import_ = (list !== null ? list.all() : [])[alias];
  if ((import_.flags & (FLAGS_TYPE_ONLY | FLAGS_AMBIENT)) !== 0) return AliasEvaluation.Never;
  const parentOfStmt = bound.parentOfStmt(import_.stmt);
  switch (parentOfStmt.kind) {
    case ParentKind.None:
      return AliasEvaluation.Never;
    case ParentKind.File:
      if ((import_.flags & FLAGS_EXPORT) === 0) return AliasEvaluation.WhenUsed;
      break;
    case ParentKind.Module: {
      const namespace = parentOfStmt.value;
      if (bound.makesNamespaceObject(hir, namespace)) return AliasEvaluation.Always;
      return AliasEvaluation.Never;
    }
  }
  return AliasEvaluation.Always;
}

function addEntityRootUses(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, uses: Pinned<ImportUses>): void {
  const liveAliases = pinned(new Vec<u32>());
  const list = hir.importEquals;
  const end = (list !== null ? list.all() : []).length;
  for (let index = 0; index < end; index++) {
    const symbol = bound.declaredSymbol({ kind: DeclKind.ImportEquals, value: index });
    const evaluation = aliasEvaluation(hir, bound, index);
    let isLive: boolean;
    switch (evaluation) {
      case AliasEvaluation.Never:
        continue;
      case AliasEvaluation.WhenUsed:
        isLive = symbolIdIsNone(symbol) || positionSetContains(uses.usedLive, symbol);
        break;
      default:
        isLive = true;
        break;
    }
    if (isLive) uses.addUse(symbol, true);
    const entityRootBinding = bound.entityRootBinding(index);
    if (entityRootBinding.kind !== BindingTag.Symbol) continue;
    const root = entityRootBinding.value;
    uses.addUse(root, false);
    if (isLive) liveAliases.push(index);
  }
  while (liveAliases.length > 0) {
    const alias = liveAliases.pop();
    const entityRootBinding = bound.entityRootBinding(alias);
    if (entityRootBinding.kind !== BindingTag.Symbol) continue;
    const root = entityRootBinding.value;
    if (!positionSetContains(uses.isImport, root) || positionSetContains(uses.usedLive, root)) continue;
    uses.addUse(root, true);
    for (const decl of bound.symbol(root).decls) {
      if (decl.kind === DeclKind.ImportEquals) {
        const newlyLive = decl.value;
        liveAliases.push(newlyLive);
      }
    }
  }
}

/**
 * What a function is written with before its body is replaced counts as dead code. Those expressions aren't bound, so
 * a name that the file also declares elsewhere is not a use.
 */
function addUsesInReplacedBodies(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, uses: Pinned<ImportUses>): void {
  if (!hir.fns.some(x => (x.flags & FLAGS_REPLACED_BODY) !== 0)) return;
  const all = uses.isImport.all();
  const map = pinned(HashMap.default2<SemaAtom, SymbolId, typeof OfU32>(OfU32));
  for (let part = 0; part < all.length; part++) {
    const word = all[part];
    const iterator: Pinned<BitsOfWord> = new BitsOfWord(word);
    for (let next: usize | null = iterator.next(); next !== null; next = iterator.next()) {
      const position = part * 64 + next;
      if (positionSetContains(uses.usedAnywhere, position)) continue;
      const symbol = position >>> 0;
      const k = bound.symbol(symbol).name;
      map.insert(k, symbol);
    }
  }
  const pats = hir.pats;
  const fns = hir.fns;
  for (const name of pats) {
    const kind = name.kind;
    const atom = kind.kind === PatKindTag.Ident ? kind.value : null;
    if (atom === null) continue;
    map.delete(atom);
  }
  for (const fn of fns) {
    const name = fn.name;
    map.delete(name);
  }
  for (const classe of hir.classes) {
    const name = classe.name;
    map.delete(name);
  }
  const operandsOfTypes = pinned(new Vec<u32>());
  for (const node of hir.types) {
    const kind = node.kind;
    if (kind.kind === TypeNodeKindTag.Typeof) {
      let operand: ExprId = kind.expr;
      for (;;) {
        const kind = hir.exprs[operand].kind;
        if (kind.kind !== ExprKindTag.Dot) break;
        operand = kind.obj;
      }
      operandsOfTypes.push(operand);
    }
  }
  sortPart(operandsOfTypes.room, 0, operandsOfTypes.length, (x, y) => exprIdCmp(x, y));
  const exprs = hir.exprs;
  const count = exprs.length;
  for (let i = 0; i < count; i++) {
    const node = exprs[i];
    const kind = node.kind;
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      const symbol = map.lookUp(name);
      if (symbol !== undefined) {
        if (bound.parentOfExpr(i).kind === ParentKind.None && searchBy(operandsOfTypes.all(), x => exprIdCmp(x, i)) instanceof ThrownUsize)
          uses.addUse(symbol, false);
      }
    }
  }
}

export function computeImportUses(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, decisions: Pinned<Decisions>): ImportUses {
  const uses = pinned(ImportUses.new(bound.symbols.len()));
  findImportSymbols(hir, bound, uses.isImport);
  const all = uses.isImport.all();
  const usesAll = uses.isImport.all();
  let found: usize | null = null;
  outer: for (let part = 0; part < usesAll.length; part++) {
    const word = usesAll[part];
    const iterator: Pinned<BitsOfWord> = new BitsOfWord(word);
    for (let next: usize | null = iterator.next(); next !== null; next = iterator.next()) {
      found = part * 64 + next;
      break outer;
    }
  }
  if (found === null) return uses.moved();
  const end = hir.exprs.length;
  for (let index = 0; index < end; index++) {
    if (bound.isEvaluatedIdent(index) && !fileInIsInKnownEvaluation(hir, hir.exprs[index].pos)) {
      const binding = bound.binding(index);
      if (binding.kind === BindingTag.Symbol) {
        const symbol = binding.value;
        const isLive = !decisions.isDeadExpr(index);
        uses.addUse(symbol, isLive);
        if (isLive) positionSetInsert(uses.readLive, symbol);
      }
    }
  }
  addUsesInReplacedBodies(hir, bound, uses);
  for (const export_ of hir.exports) {
    if (export_.typeOnly || export_.hasModuleSpecifier) continue;
    const from = export_.items.start;
    const end = (export_.items.start + export_.items.len) >>> 0;
    for (let i = from; i < end; i++) {
      const spec = exportSpecIdFrom(i);
      if (!hir.exportSpecs[spec].typeOnly) {
        const exportedBinding = bound.exportedBinding(spec);
        if (exportedBinding.kind === BindingTag.Symbol) {
          const symbol = exportedBinding.value;
          uses.addUse(symbol, true);
        }
      }
    }
  }
  for (const reference of bound.runtime.implicitReferences()) {
    const binding = reference.binding;
    if (binding.kind !== BindingTag.Symbol) continue;
    const symbol = binding.value;
    const kind = reference.kind;
    const isLive =
      !(
        kind.kind === ImplicitReferenceKindTag.JsxFactory ||
        kind.kind === ImplicitReferenceKindTag.JsxFragment ||
        kind.kind === ImplicitReferenceKindTag.DefinedPath
      ) || !(reference.node.kind === NodeDataKind.Expr && decisions.isDeadExpr(reference.node.value));
    uses.addUse(symbol, isLive);
  }
  addEntityRootUses(hir, bound, uses);
  return uses.moved();
}
