"use on demand";
"use among threads";
import { holdsFor } from "../../../../rust/core.ts";
import { ThrownUsize, anyFrom, positionFrom } from "../../../../rust/lists.ts";
import { defined } from "../../../../rust/pointers.ts";
import { Vec, filled, mappedList, pinned, roomy, searchBy, vecOf } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import "../../../model/rustc-hash.ts";
import "../../../model/std/collections/hash/map.ts";
import { KNOWN_Promise, KNOWN_default, KNOWN_then, KNOWN_undefined, type SemaAtom, atomIsNone } from "../../atom.ts";
import {
  type BoundInInArena,
  type Decl,
  DeclKind,
  type Parent,
  ParentKind,
  type SymbolId,
  getValueOfParent,
  symbolIdCmp,
} from "../../bind/index.ts";
import { BindingTag } from "../../bind/runtime.ts";
import type { FileAnalysis } from "../../file-analysis.ts";
import {
  BinOp,
  type CallId,
  Chain,
  type ExportSpecId,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_EXPORT,
  FLAGS_REST,
  FnKind,
  type ImportId,
  NameKind,
  type PatId,
  PatKindTag,
  type PatPropId,
  PropKeyKind,
  type Span,
  StmtKindTag,
  UnOp,
  type VarDeclId,
  VarKind,
  exportSpecIdFrom,
  exprIdFrom,
  exprIdIsNone,
  fileInBranches,
  importSpecIdFrom,
  paramIdFrom,
  patElemIdFrom,
  patPropIdFrom,
} from "../../hir.ts";
import { MemberKeyKind, fileInMemberKey, getValueOfMemberKey } from "../../hir/expr-flags.ts";
import { type ImportSite, type ImportSiteKind, ImportSiteKindTag, ImportSpecifierKind } from "../../import-sites.ts";
import type { FileInInArena } from "../../node.ts";
import {
  type Asked,
  AskedKind,
  BarrelShape,
  type ExportOrigin,
  ExportOriginKind,
  HolderUses,
  ImportUses,
  type MemberNames,
  SymbolSet,
  type WaitingSite,
} from "../code-barrels.ts";

export class ObjectReads implements Value {
  constructor(
    readonly names: Inline<Pinned<Vec<SemaAtom>>>,
    readonly holders: Inline<Pinned<Vec<SymbolId>>>,
    readonly namesOfBindings: Inline<Pinned<Vec<[SymbolId, SemaAtom]>>>,
  ) {}

  moved(): ObjectReads {
    return new ObjectReads(this.names.moved(), this.holders.moved(), this.namesOfBindings.moved());
  }

  become(this: Pinned<ObjectReads>, other: ObjectReads): void {
    this.names.become(other.names);
    this.holders.become(other.holders);
    this.namesOfBindings.become(other.namesOfBindings);
  }

  static default(): ObjectReads {
    "use inline";
    return new ObjectReads(new Vec<u32>(), new Vec<u32>(), new Vec<[u32, u32]>());
  }

  static ofName(name: SemaAtom): ObjectReads {
    "use inline";
    return new ObjectReads(vecOf([name]), new Vec<u32>(), new Vec<[u32, u32]>());
  }

  static ofHolder(holder: SymbolId): ObjectReads {
    "use inline";
    return new ObjectReads(new Vec<u32>(), vecOf([holder]), new Vec<[u32, u32]>());
  }

  add(this: Pinned<ObjectReads>, more: Pinned<ObjectReads>): void {
    "use inline";
    this.names.add(more.names.all());
    this.holders.add(more.holders.all());
    this.namesOfBindings.add(more.namesOfBindings.all());
  }
}

function isTypeSyntax(kind: ExprKind): boolean {
  "use inline";
  if (
    kind.kind === ExprKindTag.As ||
    kind.kind === ExprKindTag.Satisfies ||
    kind.kind === ExprKindTag.AsConst ||
    kind.kind === ExprKindTag.NonNull
  )
    return true;
  return false;
}

export class Summary implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly analysis: Pinned<FileAnalysis>,
    readonly names: MemberNames,
    readonly uses: Inline<Pinned<ImportUses>>,
    readonly runsAllThatIsLoaded: boolean,
  ) {}

  withTypeSyntax(this: Pinned<Summary>, node: ExprId): [ExprId, Parent] {
    for (;;) {
      const parent = this.bound.parentOfExpr(node);
      if (parent.kind === ParentKind.Expr && isTypeSyntax(this.hir.exprs[parent.value].kind)) node = parent.value;
      else return [node, parent];
    }
  }

  withoutTypeSyntax(this: Pinned<Summary>, node: ExprId): ExprId {
    for (;;) {
      const kind = this.hir.exprs[node].kind;
      if (kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.Satisfies) node = kind.expr;
      else if (kind.kind === ExprKindTag.AsConst || kind.kind === ExprKindTag.NonNull) node = kind.value;
      else return node;
    }
  }

  isStatement(this: Pinned<Summary>, node: ExprId, parent: Parent): boolean {
    if (parent.kind === ParentKind.Stmt) {
      const statement = parent.value;
      const kind = this.hir.stmts[statement].kind;
      if (kind.kind === StmtKindTag.Expr && kind.value === node) return true;
      return false;
    }
    return false;
  }

  isNullOrUndefined(this: Pinned<Summary>, node: ExprId): boolean {
    const kind = this.hir.exprs[this.withoutTypeSyntax(node)].kind;
    if (kind.kind === ExprKindTag.Null) return true;
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      return name === KNOWN_undefined && this.bound.binding(this.withoutTypeSyntax(node)).kind === BindingTag.Free;
    }
    return false;
  }

  findOwnBinding(this: Pinned<Summary>, name: PatId): SymbolId | null {
    const kind = this.hir.pats[name].kind;
    const initializedBinding = this.bound.initializedBinding(name);
    if (kind.kind === PatKindTag.Ident && initializedBinding.kind === BindingTag.Symbol) {
      const symbol = initializedBinding.value;
      return this.bound.isStableBinding(symbol) ? symbol : null;
    }
    return null;
  }

  findReadsOfPattern(this: Pinned<Summary>, properties: Span<PatPropId>, keepsAll: boolean): Pinned<ObjectReads> | null {
    const hir = this.hir;
    const reads = pinned(ObjectReads.default());
    const seen = pinned(new Vec<u32>());
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    const last = from < end ? patPropIdFrom(end - 1 - 0) : null;
    const fromStart = properties.start;
    const end2 = (properties.start + properties.len) >>> 0;
    for (let i = fromStart; i < end2; i++) {
      const property = patPropIdFrom(i);
      const node = hir.patProps[property];
      if (node.isRest) {
        if (last !== property || keepsAll) return null;
        const ownBinding = this.findOwnBinding(node.value);
        if (ownBinding === null) return null;
        reads.holders.push(ownBinding);
        continue;
      }
      const { key: x, nameKind: x2 } = node;
      if (!(x.kind === PropKeyKind.Name && (x2 === NameKind.Identifier || x2 === NameKind.StringLiteral))) return null;
      const name = x.value;
      const binding = this.findOwnBinding(node.value);
      if (binding !== null && !keepsAll && exprIdIsNone(node.default_) && !seen.all().includes(name)) {
        reads.namesOfBindings.push([binding, name]);
      } else {
        reads.names.push(name);
      }
      seen.push(name);
    }
    return reads;
  }

  findReadsOfDeclaration(this: Pinned<Summary>, declaration: VarDeclId, isCopy: boolean): Pinned<ObjectReads> | null {
    const node = this.hir.varDecls[declaration];
    const isExported = (node.flags & FLAGS_EXPORT) !== 0;
    const kind = this.hir.pats[node.pat].kind;
    const nodeKind = node.kind;
    if (kind.kind === PatKindTag.Object && (nodeKind === VarKind.Var || nodeKind === VarKind.Let || nodeKind === VarKind.Const)) {
      const properties = kind.value;
      return this.findReadsOfPattern(properties, isExported);
    }
    if (kind.kind === PatKindTag.Ident && (nodeKind === VarKind.Let || nodeKind === VarKind.Const) && !isExported && !isCopy) {
      const ownBinding = this.findOwnBinding(node.pat);
      return ownBinding !== null ? ObjectReads.ofHolder(ownBinding) : null;
    }
    return null;
  }

  findReadsOfBindingPattern(this: Pinned<Summary>, pattern: PatId): Pinned<ObjectReads> | null {
    const kind = this.hir.pats[pattern].kind;
    switch (kind.kind) {
      case PatKindTag.Object: {
        const properties = kind.value;
        return this.findReadsOfPattern(properties, false);
      }
      case PatKindTag.Ident: {
        const ownBinding = this.findOwnBinding(pattern);
        return ownBinding !== null ? ObjectReads.ofHolder(ownBinding) : null;
      }
      case PatKindTag.Missing:
      case PatKindTag.Array:
        return null;
    }
  }

  findCallOf(this: Pinned<Summary>, callee: ExprId): [ExprId, CallId] | null {
    const parentOfExpr = this.bound.parentOfExpr(callee);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const parent = parentOfExpr.value;
    const kind = this.hir.exprs[parent].kind;
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      if (this.hir.calls[call].callee === callee) return [parent, call];
    }
    return null;
  }

  findThenParameter(this: Pinned<Summary>, member: ExprId): PatId | null | undefined {
    const hir = this.hir;
    const callOf = this.findCallOf(member);
    if (callOf === null) return undefined;
    const call = callOf[1];
    const range = hir.calls[call].args.range();
    const all = hir.ids;
    const [from, to] = range;
    let arguments_ = subarray(all, from, to);
    if (arguments_.length > 2) return undefined;
    const left = arguments_;
    if (left.length > 0) arguments_ = subarray(left, 1);
    if (left.length === 0) return undefined;
    const kind = hir.exprs[left[0]].kind;
    if (kind.kind !== ExprKindTag.Fn) return undefined;
    const callback = kind.value;
    const self = hir.fns[callback].params;
    const fromStart = self.start;
    const end = (self.start + self.len) >>> 0;
    if (hir.fns[callback].kind !== FnKind.Arrow || anyFrom(fromStart, end, i => (hir.params[paramIdFrom(i)].flags & FLAGS_REST) !== 0))
      return undefined;
    if (fromStart >= end) return null;
    const first = paramIdFrom(fromStart);
    return exprIdIsNone(hir.params[first].default_) ? hir.params[first].pat : undefined;
  }

  findReadsOfElement(this: Pinned<Summary>, pattern: PatId, place: usize): Pinned<ObjectReads> | null {
    const hir = this.hir;
    const kind = hir.pats[pattern].kind;
    if (kind.kind !== PatKindTag.Array) return null;
    const elements = kind.value;
    const from = elements.start;
    const end = (elements.start + elements.len) >>> 0;
    if (anyFrom(from, end, i => hir.patElems[patElemIdFrom(i)].isRest)) return null;
    const fromStart = elements.start;
    const end2 = (elements.start + elements.len) >>> 0;
    const from2 = fromStart + place;
    if (from2 >= end2) return ObjectReads.default();
    const element = patElemIdFrom(from2);
    if (!exprIdIsNone(hir.patElems[element].default_)) return null;
    switch (hir.pats[hir.patElems[element].pat].kind.kind) {
      case PatKindTag.Missing:
        return ObjectReads.default();
      case PatKindTag.Ident:
      case PatKindTag.Object:
        return this.findReadsOfBindingPattern(hir.patElems[element].pat);
      case PatKindTag.Array:
        return null;
    }
  }

  findReadsThroughPromiseAll(this: Pinned<Summary>, promise: ExprId, list: ExprId): Pinned<ObjectReads> | null {
    const { hir, bound } = this;
    const kind = hir.exprs[list].kind;
    if (kind.kind !== ExprKindTag.Array) return null;
    const items = kind.value;
    const range = items.range();
    const all = hir.ids;
    const [from, to] = range;
    if (
      anyFrom(from, to, i => {
        const item = exprIdFrom(all[i]);
        return hir.exprs[item].kind.kind === ExprKindTag.Spread;
      })
    ) {
      return null;
    }
    const itemsRange = items.range();
    const ids = hir.ids;
    const [itemsRangeFrom, itemsRangeTo] = itemsRange;
    const place = positionFrom(itemsRangeFrom, itemsRangeTo, i => exprIdFrom(ids[i]) === promise);
    if (place === null) return null;
    const parentOfExpr = bound.parentOfExpr(list);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const parentOfExprAll = parentOfExpr.value;
    const kind2 = hir.exprs[parentOfExprAll].kind;
    if (kind2.kind !== ExprKindTag.Call) return null;
    const call = kind2.value;
    const kind3 = hir.exprs[hir.calls[call].callee].kind;
    if (!(kind3.kind === ExprKindTag.Dot && kind3.chain === Chain.No)) return null;
    const { obj, name } = kind3;
    const holds =
      hir.calls[call].args.len !== 1 ||
      name !== this.names.all ||
      holdsFor(hir.exprs[obj].kind, kind => !(kind.kind === ExprKindTag.Ident && kind.value === KNOWN_Promise));
    if (holds || bound.binding(obj).kind !== BindingTag.Free) return null;
    const withTypeSyntax = this.withTypeSyntax(parentOfExprAll);
    if (withTypeSyntax[1].kind !== ParentKind.Expr) return null;
    const withTypeSyntaxAll = withTypeSyntax[0];
    const parent = getValueOfParent(withTypeSyntax[1]);
    const kind4 = hir.exprs[parent].kind;
    if (kind4.kind === ExprKindTag.Await) {
      const withTypeSyntax = this.withTypeSyntax(parent);
      if (withTypeSyntax[1].kind !== ParentKind.VarInit) return null;
      const declaration = getValueOfParent(withTypeSyntax[1]);
      const node = hir.varDecls[declaration];
      const kind = node.kind;
      if ((kind === VarKind.Let || kind === VarKind.Const) && (node.flags & FLAGS_EXPORT) === 0)
        return this.findReadsOfElement(node.pat, place);
      return null;
    }
    if (kind4.kind === ExprKindTag.Dot && kind4.chain === Chain.No) {
      const { obj, name } = kind4;
      if (obj === withTypeSyntaxAll && name === KNOWN_then) {
        const pattern = this.findThenParameter(parent);
        if (pattern === undefined) return null;
        if (pattern === null) return ObjectReads.default();
        return this.findReadsOfElement(pattern, place);
      }
    }
    return null;
  }

  findImport(this: Pinned<Summary>, local: SymbolId): ImportId | null {
    const { hir, bound } = this;
    const all = bound.symbol(local).decls;
    let found: u32 | null = null;
    for (const item of all) {
      const f = (given: Decl): ImportId | null => {
        let import_: ImportId;
        if (given.kind === DeclKind.ImportDefault || given.kind === DeclKind.ImportNamespace) {
          import_ = given.value;
        } else if (given.kind === DeclKind.ImportSpec) {
          const specifier = given.value;
          import_ = hir.importSpecs[specifier].import_;
        } else {
          return null;
        }
        return bound.declaredSymbol(given) === local ? import_ : null;
      };
      const importId = f(item);
      if (importId !== null) {
        found = importId;
        break;
      }
    }
    return found;
  }

  isConstantSite(this: Pinned<Summary>, kind: ImportSiteKind): boolean {
    const site = this.analysis.importSiteIndex(kind);
    return site !== null && this.analysis.importSites[site].specifier.kind === ImportSpecifierKind.Constant;
  }

  isImport(this: Pinned<Summary>, local: SymbolId, answers: Lasting<(boolean | null)[]>): boolean {
    "use inline";
    if (local < answers.length && answers[local] !== null) return answers[local]!!;
    if (local < answers.length) {
      answers[local] = this.findImport(local) !== null;
      return answers[local]!;
    }
    return this.findImport(local) !== null;
  }

  holdsObjectsOrNothing(this: Pinned<Summary>, value: ExprId): boolean {
    const hir = this.hir;
    const withoutTypeSyntax = this.withoutTypeSyntax(value);
    const kind = hir.exprs[withoutTypeSyntax].kind;
    switch (kind.kind) {
      case ExprKindTag.Cond: {
        const branches2 = fileInBranches(hir, kind.branches);
        return this.holdsObjectsOrNothing(branches2.yes) && this.holdsObjectsOrNothing(branches2.no);
      }
      case ExprKindTag.Call:
        return (
          this.isConstantSite({ kind: ImportSiteKindTag.Require, value: withoutTypeSyntax }) ||
          this.isConstantSite({ kind: ImportSiteKindTag.ImportMetaRequire, value: withoutTypeSyntax })
        );
      case ExprKindTag.Await: {
        const promise = kind.value;
        return this.isConstantSite({ kind: ImportSiteKindTag.ImportCall, value: this.withoutTypeSyntax(promise) });
      }
      default:
        return this.isNullOrUndefined(withoutTypeSyntax);
    }
  }

  hasValue(this: Pinned<Summary>, symbol: SymbolId): boolean {
    return (
      searchBy(this.analysis.unusedImportSymbols, x => symbolIdCmp(x, symbol)) instanceof ThrownUsize && this.bound.hasRuntimeValue(symbol)
    );
  }

  isOnlyRead(this: Pinned<Summary>, member: ExprId): boolean {
    const parentOfExpr = this.bound.parentOfExpr(member);
    if (parentOfExpr.kind !== ParentKind.Expr) return true;
    const parent = parentOfExpr.value;
    const kind = this.hir.exprs[parent].kind;
    if (kind.kind === ExprKindTag.Assign) return kind.target !== member;
    if (kind.kind === ExprKindTag.Unary) {
      switch (kind.op) {
        case UnOp.Delete:
        case UnOp.PreInc:
        case UnOp.PreDec:
        case UnOp.PostInc:
        case UnOp.PostDec:
          return false;
        default:
          return true;
      }
    } else {
      return true;
    }
  }

  findReadsOfBranch(this: Pinned<Summary>, conditional: ExprId): Pinned<ObjectReads> | null {
    const hir = this.hir;
    for (;;) {
      const withTypeSyntax = this.withTypeSyntax(conditional);
      if (withTypeSyntax[1].kind === ParentKind.Expr) {
        const node = withTypeSyntax[0];
        const parent = getValueOfParent(withTypeSyntax[1]);
        const kind = hir.exprs[parent].kind;
        if (kind.kind === ExprKindTag.Cond && kind.test !== node) conditional = parent;
        else return null;
      } else {
        if (withTypeSyntax[1].kind === ParentKind.VarInit) {
          const node = withTypeSyntax[0];
          const declaration = getValueOfParent(withTypeSyntax[1]);
          const isName = hir.pats[hir.varDecls[declaration].pat].kind.kind === PatKindTag.Ident;
          if (isName && this.holdsObjectsOrNothing(node)) return this.findReadsOfDeclaration(declaration, false);
          return null;
        }
        return null;
      }
    }
  }

  findMemberReadFrom(this: Pinned<Summary>, holder: ExprId): SemaAtom | null {
    "use inline";
    const withTypeSyntax = this.withTypeSyntax(holder);
    if (withTypeSyntax[1].kind === ParentKind.Expr) {
      const object = withTypeSyntax[0];
      const member = getValueOfParent(withTypeSyntax[1]);
      return this.findMemberRead(object, member);
    }
    return null;
  }

  forEachMention(this: Pinned<Summary>, then: (a: ExprId, b: SymbolId) => void): void {
    const { hir, bound } = this;
    const end = hir.exprs.length;
    for (let mention = 0; mention < end; mention++) {
      if (
        hir.exprs[mention].kind.kind === ExprKindTag.Ident &&
        bound.isEvaluatedIdent(mention) &&
        !this.analysis.decisions.isDeadExpr(mention)
      ) {
        const binding = bound.binding(mention);
        if (binding.kind === BindingTag.Symbol) {
          const symbol = binding.value;
          then(mention, symbol);
        }
      }
    }
  }

  findMemberRead(this: Pinned<Summary>, object: ExprId, member: ExprId): SemaAtom | null {
    const key = fileInMemberKey(this.hir, member);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const of = key[0];
      const name = getValueOfMemberKey(key[1]);
      if (of === object && this.isOnlyRead(member)) return name;
    }
    return null;
  }

  findReadsOfObject(this: Pinned<Summary>, object: ExprId, parent: Parent, isRequired: boolean): Pinned<ObjectReads> | null {
    const hir = this.hir;
    if (this.isStatement(object, parent)) return ObjectReads.default();
    if (parent.kind === ParentKind.VarInit) {
      const declaration = parent.value;
      return this.findReadsOfDeclaration(declaration, false);
    }
    if (parent.kind !== ParentKind.Expr) return null;
    const parent2 = parent.value;
    const kind = hir.exprs[parent2].kind;
    arm: {
      switch (kind.kind) {
        case ExprKindTag.Dot:
          if (kind.chain === Chain.No) break arm;
          break;
        case ExprKindTag.Index:
          if (kind.chain === Chain.No) break arm;
          break;
        case ExprKindTag.Cond:
          if (kind.test !== object) return this.findReadsOfBranch(parent2);
          break;
        case ExprKindTag.Await:
          if (isRequired) {
            const [awaited, parent] = this.withTypeSyntax(parent2);
            return this.isStatement(awaited, parent) ? ObjectReads.ofName(KNOWN_then) : null;
          }
          break;
      }
      return null;
    }
    const memberRead = this.findMemberRead(object, parent2);
    return memberRead !== null ? ObjectReads.ofName(memberRead) : null;
  }

  collectUses(this: Pinned<Summary>, isEveryImportFollowed: boolean): void {
    const { hir, bound } = this;
    const uses = pinned(ImportUses.default());
    const list = mappedList<ImportSite, Pinned<ObjectReads> | null>(this.analysis.importSites, item => this.findReadsOfSite(item));
    uses.readsOfSites.become(list);
    const objectReadss = uses.readsOfSites.all();
    const vec = pinned(new Vec<u32>());
    for (const part of objectReadss) {
      if (part === null) continue;
      for (const item of part.holders.clone().all()) vec.push(item);
    }
    let holders = vec;
    let holds = holders.length !== 0;
    if (!holds) {
      const found = objectReadss.some(item => {
        if (item === null) return false;
        return item.namesOfBindings.length !== 0;
      });
      holds = found;
    }
    const followsBindings = holds;
    if (!isEveryImportFollowed && !followsBindings && !hir.imports.some(x => !atomIsNone(x.namespace) && !x.typeOnly)) {
      this.uses.become(uses);
      return;
    }
    let isFirstPass: boolean = true;
    if (followsBindings) uses.mentioned.become(SymbolSet.forSymbolsOf(bound));
    const followed = pinned(SymbolSet.forSymbolsOf(bound));
    const importsKnown = pinned(vecOf<boolean | null>(filled<boolean | null>(bound.symbols.len(), null)));
    while (isFirstPass || holders.length !== 0) {
      for (const holder of holders.all()) {
        const holderUses = uses.holders.getOrInsertWith(holder, () => HolderUses.default());
        followed.set(holder, true);
      }
      const found = pinned(new Vec<u32>());
      this.forEachMention((mention, symbol) => {
        if (isFirstPass && followsBindings) uses.mentioned.set(symbol, true);
        if (followed.contains(symbol)) {
          const holderUses = uses.holders.getOrInsertWith(symbol, () => HolderUses.default());
          const reads = this.findReadsOfMention(mention);
          if (reads !== null) {
            found.add(reads.holders.all());
            holderUses.reads.add(reads);
            return;
          }
          holderUses.isUsedOtherwise = true;
          return;
        }
        if (isFirstPass && this.isImport(symbol, importsKnown.all())) {
          const name = this.findMemberReadFrom(mention);
          if (name !== null) {
            const atoms = uses.membersRead.getOrInsertWith(symbol, () => new Vec<u32>());
            atoms.push(name);
            return;
          }
          uses.usedOtherwise.insert(symbol);
          return;
        }
      });
      for (const holder of holders.all()) followed.set(holder, false);
      found.retain(holder => !uses.holders.has(holder));
      holders = found;
      isFirstPass = false;
    }
    const importEquals = hir.importEquals;
    const end = (importEquals !== null ? importEquals.all() : []).length;
    const implicitReferences = bound.runtime.implicitReferences();
    for (let i = 0; i < end; i++) {
      const binding = bound.entityRootBinding(i);
      if (binding.kind === BindingTag.Symbol) {
        const symbol = binding.value;
        uses.usedOtherwise.insert(symbol);
      }
    }
    for (const implicitReference of implicitReferences) {
      const binding = implicitReference.binding;
      if (binding.kind === BindingTag.Symbol) {
        const symbol = binding.value;
        uses.usedOtherwise.insert(symbol);
      }
    }
    const end2 = hir.exportSpecs.length;
    for (let specifier = 0; specifier < end2; specifier++) {
      if (!hir.exports[hir.exportSpecs[specifier].export_].hasModuleSpecifier) {
        const exportedBinding = bound.exportedBinding(specifier);
        if (exportedBinding.kind === BindingTag.Symbol) {
          const symbol = exportedBinding.value;
          uses.exported.insert(symbol);
        }
      }
    }
    this.uses.become(uses);
  }

  findReadsOfPromise(this: Pinned<Summary>, call: ExprId): Pinned<ObjectReads> | null {
    const hir = this.hir;
    const withTypeSyntax = this.withTypeSyntax(call);
    const [promise, parent] = withTypeSyntax;
    if (this.isStatement(promise, parent)) return ObjectReads.default();
    if (parent.kind !== ParentKind.Expr) return null;
    const parent2 = parent.value;
    const kind = hir.exprs[parent2].kind;
    switch (kind.kind) {
      case ExprKindTag.Await: {
        const [object, parent] = this.withTypeSyntax(parent2);
        return this.findReadsOfObject(object, parent, false);
      }
      case ExprKindTag.Dot: {
        if (kind.name === KNOWN_then) {
          const pattern = this.findThenParameter(parent2);
          if (pattern === undefined) return null;
          if (pattern === null) return ObjectReads.default();
          return this.findReadsOfBindingPattern(pattern);
        }
        const name = kind.name;
        if (name === this.names.catch_ || name === this.names.finally_) {
          const callOf = this.findCallOf(parent2);
          if (callOf === null) return null;
          const handled = callOf[0];
          const withTypeSyntax = this.withTypeSyntax(handled);
          let value: ExprId = withTypeSyntax[0];
          let parent: Parent = withTypeSyntax[1];
          if (parent.kind === ParentKind.Expr) {
            const awaited = parent.value;
            if (hir.exprs[awaited].kind.kind === ExprKindTag.Await) {
              const [lhs, withTypeSyntaxLhs] = this.withTypeSyntax(awaited);
              value = lhs;
              parent = withTypeSyntaxLhs;
            }
          }
          return this.isStatement(value, parent) ? ObjectReads.default() : null;
        }
        break;
      }
      case ExprKindTag.Array:
        return this.findReadsThroughPromiseAll(promise, parent2);
    }
    return null;
  }

  findReadsOfSite(this: Pinned<Summary>, site: ImportSite): Pinned<ObjectReads> | null {
    const kind = site.kind;
    if (kind.kind === ImportSiteKindTag.ImportCall) {
      const call = kind.value;
      return this.findReadsOfPromise(call);
    }
    if (kind.kind === ImportSiteKindTag.Require || kind.kind === ImportSiteKindTag.ImportMetaRequire) {
      const call = kind.value;
      const [object, parent] = this.withTypeSyntax(call);
      return this.findReadsOfObject(object, parent, true);
    }
    return null;
  }

  isEvaluated(this: Pinned<Summary>, symbol: SymbolId): boolean {
    if (this.uses.usedOtherwise.has(symbol)) return true;
    return this.uses.membersRead.has(symbol);
  }

  bindingsOf(this: Pinned<Summary>, import_: ImportId): Vec<[SymbolId, SemaAtom | null]> {
    const { hir, bound } = this;
    const node = hir.imports[import_];
    const bindings = pinned(roomy<[u32, u32 | null]>(node.named.len + 2));
    if (!atomIsNone(node.default_)) {
      const symbol = bound.declaredSymbol({ kind: DeclKind.ImportDefault, value: import_ });
      const imported: SemaAtom | null = KNOWN_default;
      if (this.hasValue(symbol)) bindings.push([symbol, imported]);
    }
    if (!atomIsNone(node.namespace)) {
      const symbol = bound.declaredSymbol({ kind: DeclKind.ImportNamespace, value: import_ });
      const imported: SemaAtom | null = null as u32 | null;
      if (this.hasValue(symbol)) bindings.push([symbol, imported]);
    }
    const from = node.named.start;
    const end = (node.named.start + node.named.len) >>> 0;
    for (let i = from; i < end; i++) {
      const specifier = importSpecIdFrom(i);
      if (!hir.importSpecs[specifier].typeOnly) {
        const symbol = bound.declaredSymbol({ kind: DeclKind.ImportSpec, value: specifier });
        const imported: SemaAtom | null = hir.importSpecs[specifier].imported;
        if (this.hasValue(symbol)) bindings.push([symbol, imported]);
      }
    }
    return bindings.moved();
  }

  findReadsOfMention(this: Pinned<Summary>, mention: ExprId): Pinned<ObjectReads> | null {
    const hir = this.hir;
    const [holder, parent] = this.withTypeSyntax(mention);
    let parent2: ExprId;
    switch (parent.kind) {
      case ParentKind.VarInit: {
        const declaration = parent.value;
        return this.findReadsOfDeclaration(declaration, true);
      }
      case ParentKind.Stmt: {
        const statement = parent.value;
        const kind = hir.stmts[statement].kind;
        const isTest = kind.kind === StmtKindTag.If && kind.test === holder;
        return isTest ? ObjectReads.default() : null;
      }
      case ParentKind.Expr:
        parent2 = parent.value;
        break;
      default:
        return null;
    }
    const kind = hir.exprs[parent2].kind;
    let isTest: boolean;
    matched: {
      arm: {
        switch (kind.kind) {
          case ExprKindTag.Dot:
            if (kind.chain === Chain.No || kind.chain === Chain.Start) break arm;
            break;
          case ExprKindTag.Index:
            if (kind.chain === Chain.No) break arm;
            break;
          case ExprKindTag.Unary: {
            const op = kind.op;
            if (op === UnOp.Not || op === UnOp.Typeof) isTest = true;
            else isTest = false;
            break matched;
          }
          case ExprKindTag.Binary: {
            const { op, left, right } = kind;
            switch (op) {
              case BinOp.And:
                isTest = left === holder;
                break;
              case BinOp.EqEq:
              case BinOp.NotEq:
              case BinOp.EqEqEq:
              case BinOp.NotEqEq:
                isTest = this.isNullOrUndefined(left === holder ? right : left);
                break;
              default:
                isTest = false;
            }
            break matched;
          }
          case ExprKindTag.Cond:
            isTest = kind.test === holder;
            break matched;
        }
        isTest = false;
        break matched;
      }
      const memberRead = this.findMemberRead(holder, parent2);
      return memberRead !== null ? ObjectReads.ofName(memberRead) : null;
    }
    return isTest ? ObjectReads.default() : null;
  }

  findMembersRead(this: Pinned<Summary>, symbol: SymbolId): Lasting<SemaAtom[]> | null {
    const uses = this.uses;
    if (uses.usedOtherwise.has(symbol)) return null;
    if (uses.exported.has(symbol)) return null;
    const finish = uses.membersRead.lookUp(symbol);
    return finish !== undefined ? finish.all() : [];
  }

  askedByImport(this: Pinned<Summary>, import_: ImportId): Asked {
    const followsMembers = !this.hir.imports[import_].isDeferred && !this.runsAllThatIsLoaded;
    const bindings = pinned(this.bindingsOf(import_));
    const names = pinned(roomy<u32>(bindings.length));
    const all = bindings.all();
    for (const [symbol, imported] of all) {
      if (imported !== null) {
        names.push(imported);
        continue;
      }
      const members = this.findMembersRead(symbol);
      if (members !== null && followsMembers) names.add(members);
      else return { kind: AskedKind.All };
    }
    return { kind: AskedKind.Names, value: names };
  }

  addNamesRead(this: Pinned<Summary>, reads: Pinned<ObjectReads>, names: Pinned<Vec<SemaAtom>>, followed: Pinned<Vec<SymbolId>>): boolean {
    const uses = this.uses;
    names.add(reads.names.all());
    for (const namesOfBinding of reads.namesOfBindings.all()) {
      const binding = namesOfBinding[0];
      if (!uses.mentioned.contains(binding)) {
        if (!uses.exported.has(binding)) {
          if (!uses.usedOtherwise.has(binding)) continue;
        }
      }
      names.push(namesOfBinding[1]);
    }
    const all = reads.holders.all();
    let found: boolean = true;
    for (const item of all) {
      if (!followed.all().includes(item)) {
        followed.push(item);
        let finish = !uses.exported.has(item);
        if (finish) {
          finish = !uses.usedOtherwise.has(item);
        }
        let holds = finish;
        if (holds) {
          const finish = uses.holders.find(item);
          holds =
            finish === null ||
            holdsFor(
              uses.holders.rows.values.room[finish],
              holder => !holder.isUsedOtherwise && this.addNamesRead(holder.reads, names, followed),
            );
        }
        if (!holds) {
          found = false;
          break;
        }
      }
    }
    return found;
  }

  askedByCall(this: Pinned<Summary>, site: usize, readByCall: SemaAtom): Asked {
    const reads = site < this.uses.readsOfSites.length ? this.uses.readsOfSites.room[site] : undefined;
    if (!(reads !== undefined && reads !== null)) return { kind: AskedKind.All };
    const names = pinned(vecOf<u32>([readByCall]));
    if (this.addNamesRead(reads, names, pinned(new Vec<u32>()))) return { kind: AskedKind.Names, value: names };
    return { kind: AskedKind.All };
  }

  askedBy(this: Pinned<Summary>, index: usize): Asked {
    const hir = this.hir;
    const kind = this.analysis.importSites[index].kind;
    switch (kind.kind) {
      case ImportSiteKindTag.Import: {
        const import_ = kind.value;
        return this.askedByImport(import_);
      }
      case ImportSiteKindTag.ExportFrom: {
        const export_ = kind.value;
        const self = hir.exports[export_].items;
        const from = self.start;
        const end = (self.start + self.len) >>> 0;
        const all = pinned(new Vec<u32>());
        for (let i = from; i < end; i++) {
          const exportSpec = hir.exportSpecs[exportSpecIdFrom(i)];
          if (exportSpec.typeOnly) continue;
          all.push(exportSpec.local);
        }
        return { kind: AskedKind.Names, value: all };
      }
      case ImportSiteKindTag.ImportCall:
        return this.askedByCall(index, KNOWN_then);
      case ImportSiteKindTag.Require:
      case ImportSiteKindTag.ImportMetaRequire:
        return this.askedByCall(index, this.names.moduleExports);
      default:
        return { kind: AskedKind.All };
    }
  }

  originOfSpecifier(this: Pinned<Summary>, specifier: ExportSpecId): ExportOrigin {
    const exportSpec = this.hir.exportSpecs[specifier];
    const export_ = this.hir.exports[exportSpec.export_];
    if (exportSpec.typeOnly || export_.typeOnly) return { kind: ExportOriginKind.NoValue };
    if (export_.hasModuleSpecifier) {
      return { kind: ExportOriginKind.Site, value: { kind: ImportSiteKindTag.ExportFrom, value: exportSpec.export_ } };
    }
    const exportedBinding = this.bound.exportedBinding(specifier);
    if (exportedBinding.kind === BindingTag.Symbol) {
      const local = exportedBinding.value;
      const import_ = this.findImport(local);
      if (import_ !== null) return { kind: ExportOriginKind.Site, value: { kind: ImportSiteKindTag.Import, value: import_ } };
      if (import_ === null && this.bound.hasRuntimeValue(local)) return { kind: ExportOriginKind.DefinedHere };
      return { kind: ExportOriginKind.NoValue };
    }
    return { kind: ExportOriginKind.NoValue };
  }

  originOfDeclaration(this: Pinned<Summary>, declaration: Decl): ExportOrigin {
    switch (declaration.kind) {
      case DeclKind.ExportSpec: {
        const specifier = declaration.value;
        return this.originOfSpecifier(specifier);
      }
      case DeclKind.ExportStarAs: {
        const statement = declaration.value;
        return { kind: ExportOriginKind.Site, value: { kind: ImportSiteKindTag.ExportStar, value: statement } };
      }
      case DeclKind.Var:
      case DeclKind.Fn:
      case DeclKind.Class:
      case DeclKind.Enum:
      case DeclKind.Module:
      case DeclKind.ImportEquals:
      case DeclKind.ExportExpr:
        if (this.bound.exportedVariable(declaration) !== null) return { kind: ExportOriginKind.DefinedHere };
        return { kind: ExportOriginKind.NoValue };
      default:
        return { kind: ExportOriginKind.NoValue };
    }
  }

  canWait(this: Pinned<Summary>, kind: ImportSiteKind): boolean {
    if (kind.kind === ImportSiteKindTag.ExportFrom || kind.kind === ImportSiteKindTag.ExportStar) return true;
    if (kind.kind === ImportSiteKindTag.Import) {
      const import_ = kind.value;
      const all = this.bindingsOf(import_).all();
      if (this.hir.imports[import_].isDeferred) return false;
      const found = all.every(([symbol]) => {
        return this.uses.exported.has(symbol) && !this.isEvaluated(symbol);
      });
      return found;
    }
    return false;
  }

  findBarrelShape(this: Pinned<Summary>, waitingSites: Lasting<(WaitingSite | null)[]>): BarrelShape | null {
    const bound = this.bound;
    const shape = BarrelShape.default();
    const placeOfSite = pinned(vecOf(filled<u32 | null | undefined>(waitingSites.length, undefined)));
    const all = bound.table(bound.symbol(bound.fileSymbol).exports);
    for (const [name, exported] of all) {
      let origin: ImportSiteKind | null = null;
      for (const declaration of bound.symbol(exported).decls) {
        const originOfDeclaration = this.originOfDeclaration(declaration);
        switch (originOfDeclaration.kind) {
          case ExportOriginKind.DefinedHere:
            return null;
          case ExportOriginKind.Site: {
            const kind = originOfDeclaration.value;
            origin = origin ?? kind;
            break;
          }
          case ExportOriginKind.NoValue:
            break;
        }
      }
      const origin2 = origin;
      if (origin2 === null) continue;
      const site = this.analysis.importSiteIndex(origin2);
      if (site === null) return null;
      if (placeOfSite.room[site] === undefined) {
        const f = (): u32 | null => {
          const waiting = waitingSites[site];
          if (!(waiting !== null && this.canWait(origin2))) return null;
          shape.canWait.push(waiting);
          return (shape.canWait.length - 1) >>> 0;
        };
        placeOfSite.room[site] = f();
      }
      const place = defined(placeOfSite.room[site]);
      if (place !== null) shape.exports.push([name, place]);
    }
    return shape.canWait.length !== 0 ? shape : null;
  }
}
