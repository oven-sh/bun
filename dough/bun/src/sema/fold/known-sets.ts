"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { ThrownUsize, anyFrom } from "../../../rust/lists.ts";
import { Vec, filled, pinned, searchBy, vecCopied, vecOf } from "../../../rust/vec.ts";
import { bitsOf, letters, rawEquals, subarray, u64 } from "dough";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { type Interner, type SemaAtom, empty, length } from "../atom.ts";
import { type BoundInInArena, DeclKind, OfSymbolId, ParentKind, PatParentKind, type SymbolId, symbolIdCmp } from "../bind/index.ts";
import { BindingKind, BindingStability, BindingTag } from "../bind/runtime.ts";
import {
  type Constant,
  ConstantKind,
  DecisionKind,
  type Decisions,
  FoldedValueKind,
  applyBinary,
  applyTemplate,
  applyUnary,
  equalsConstant,
} from "../fold.ts";
import type { FoldInputs } from "./define-trie.ts";
import { DefineRootKind, DefineValueKind, LINK_FORM_DOT, RuntimeValueKind, StoredByMocksKind } from "./inputs.ts";
import {
  BinOp,
  Chain,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_EXPORT,
  type IdList,
  OfExprId,
  StmtKindTag,
  UnOp,
  atomFrom,
  exprIdCmp,
  exprIdFrom,
  exprIdSome,
  fileInBranches,
  fileInTemplateOf,
  fileInTemplateTexts,
} from "../hir.ts";
import {
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../hir/expr-flags.ts";
import { type FileInInArena, NodeDataKind } from "../node.ts";
import { newPositionSet, positionSetContains, positionSetInsert } from "../util.ts";

const MOST_VALUES_IN_A_KNOWN_SET: usize = 32;

const enum FoundKind {
  NotLookedAt,
  InProgress,
  Unknown,
  Values,
}
type Found =
  | { readonly kind: FoundKind.NotLookedAt }
  | { readonly kind: FoundKind.InProgress }
  | { readonly kind: FoundKind.Unknown }
  | { readonly kind: FoundKind.Values; readonly first: u32; readonly count: u32 };

const enum SourceKind {
  Unknown,
  Initializer,
  Element,
}
type Source =
  | { readonly kind: SourceKind.Unknown }
  | { readonly kind: SourceKind.Initializer; readonly value: ExprId }
  | { readonly kind: SourceKind.Element; readonly list: ExprId; readonly walked: ExprId };

const enum OriginKind {
  Initializer,
  ElementOf,
}
type Origin =
  { readonly kind: OriginKind.Initializer; readonly value: ExprId } | { readonly kind: OriginKind.ElementOf; readonly value: ExprId };

const enum AskedKind {
  Value,
  Elements,
}
type Asked = { readonly kind: AskedKind.Value; readonly value: ExprId } | { readonly kind: AskedKind.Elements; readonly value: ExprId };

function askedExpression(self: Asked): ExprId {
  return self.value;
}

const enum PartKind {
  Unknown,
  Constant,
  Asked,
}
type Part =
  | { readonly kind: PartKind.Unknown }
  | { readonly kind: PartKind.Constant; readonly value: Constant }
  | { readonly kind: PartKind.Asked; readonly value: Asked };

class Parts implements Value {
  constructor(
    readonly values: Inline<Pinned<Vec<Constant>>>,
    readonly ends: Inline<Pinned<Vec<usize>>>,
  ) {}

  static default(): Parts {
    "use inline";
    return new Parts(new Vec<Constant>(), new Vec<usize>());
  }

  push(this: Pinned<Parts>, values: Lasting<Constant[]>): void {
    "use inline";
    this.values.add(values);
    this.ends.push(this.values.length);
  }
}

export class ListHolders implements Value {
  constructor(
    public handedOn: Pinned<Vec<u64>> | null,
    public namedWithoutExpression: Pinned<Vec<u64>> | null,
  ) {}

  moved(): ListHolders {
    return new ListHolders(this.handedOn, this.namedWithoutExpression);
  }

  static default(): ListHolders {
    return new ListHolders(null, null);
  }

  isReachedWithoutMention(
    this: Pinned<ListHolders>,
    hir: Pinned<FileInInArena>,
    bound: Pinned<BoundInInArena>,
    variable: SymbolId,
  ): boolean {
    if (this.namedWithoutExpression === null) {
      const end = hir.exportSpecs.length;
      const list = hir.importEquals;
      const end2 = (list !== null ? list.all() : []).length;
      const all = bound.runtime.implicitReferences();
      const named = pinned(newPositionSet(bound.symbols.len()));
      for (let i = 0; i < end; i++) {
        const binding = bound.exportedBinding(i);
        if (binding.kind === BindingTag.Symbol) {
          const symbol = binding.value;
          positionSetInsert(named, symbol);
        }
      }
      for (let i = 0; i < end2; i++) {
        const binding = bound.entityRootBinding(i);
        if (binding.kind === BindingTag.Symbol) {
          const symbol = binding.value;
          positionSetInsert(named, symbol);
        }
      }
      for (const item of all) {
        const binding = item.binding;
        if (binding.kind === BindingTag.Symbol) {
          const symbol = binding.value;
          positionSetInsert(named, symbol);
        }
      }
      this.namedWithoutExpression = named;
    }
    const named = this.namedWithoutExpression;
    const all = bound.symbol(variable).decls;
    return positionSetContains(named, variable) || all.some(x => (bound.modifierFlags(hir, x) & FLAGS_EXPORT) !== 0);
  }

  isHandedOn(
    this: Pinned<ListHolders>,
    hir: Pinned<FileInInArena>,
    bound: Pinned<BoundInInArena>,
    join: () => SemaAtom | null,
    isDead: (a: ExprId) => boolean,
    holder: SymbolId,
  ): boolean {
    if (this.handedOn === null) {
      const join2 = join();
      const handedOn = pinned(newPositionSet(bound.symbols.len()));
      const all = hir.exprs;
      const count = all.length;
      for (let i = 0; i < count; i++) {
        const node = all[i];
        if (node.kind.kind === ExprKindTag.Ident) {
          const binding = bound.binding(i);
          if (binding.kind === BindingTag.Symbol) {
            const variable = binding.value;
            if (
              !positionSetContains(handedOn, variable) &&
              bound.isEvaluatedIdent(i) &&
              !isDead(i) &&
              !leavesListAsWritten(hir, bound, join2, i)
            )
              positionSetInsert(handedOn, variable);
          }
        }
      }
      this.handedOn = handedOn;
    }
    const handedOn = this.handedOn;
    return positionSetContains(handedOn, holder);
  }
}

function nameOfMethod(inputs: Pinned<FoldInputs>, atoms: Pinned<Interner>, class_: Bytes, method: Bytes): SemaAtom | null {
  const atomsMethod = atoms.intern(method);
  const root = inputs.root({ kind: DefineRootKind.Global, value: atoms.intern(class_) });
  if (root === null) return null;
  let path = root;
  const all: Lasting<u32[]> = [atoms.intern(letters("prototype")), atomsMethod];
  for (const name of all) {
    const child = inputs.child(path, name, LINK_FORM_DOT);
    if (child === null) return null;
    path = child;
  }
  const withValueOf = inputs.withValueOf(path);
  if (withValueOf === null) return null;
  const isFunction = withValueOf.kind === DefineValueKind.RuntimeValue && withValueOf.value === RuntimeValueKind.Function;
  return isFunction ? atomsMethod : null;
}

export function nameOfJoin(inputs: Pinned<FoldInputs>, atoms: Pinned<Interner>): SemaAtom | null {
  "use inline";
  return nameOfMethod(inputs, atoms, letters("Array"), letters("join"));
}

export function nameOfSplit(inputs: Pinned<FoldInputs>, atoms: Pinned<Interner>): SemaAtom | null {
  "use inline";
  return nameOfMethod(inputs, atoms, letters("String"), letters("split"));
}

export function nameOfReplace(inputs: Pinned<FoldInputs>, atoms: Pinned<Interner>): SemaAtom | null {
  "use inline";
  if (nameOfMethod(inputs, atoms, letters("RegExp"), letters("exec")) === null) return null;
  return nameOfMethod(inputs, atoms, letters("String"), letters("replace"));
}

export function isPrototypeOfPatternsLocked(inputs: Pinned<FoldInputs>, atoms: Pinned<Interner>): boolean {
  "use inline";
  return nameOfMethod(inputs, atoms, letters("RegExp"), letters("exec")) !== null;
}

function kindAt(hir: Pinned<FileInInArena>, e: ExprId): ExprKind | null {
  "use inline";
  return e < hir.exprs.length ? hir.exprs[e].kind : null;
}

export function outermostCast(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): ExprId {
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(e);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const above = parentOfExpr.value;
    if (fileInTypeAssertionOperand(hir, above) === null) break;
    e = above;
  }
  return e;
}

function isOnlyRead(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, access: ExprId): boolean {
  const access2 = outermostCast(hir, bound, access);
  if (bound.getAssignmentTarget(hir, access2) !== null) return false;
  const parentOfExpr = bound.parentOfExpr(access2);
  if (parentOfExpr.kind !== ParentKind.Expr) return true;
  const user = parentOfExpr.value;
  const kind = kindAt(hir, user);
  if (
    (kind !== null && ((kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete) || kind.kind === ExprKindTag.TaggedTemplate)) ||
    kind === null
  )
    return false;
  if (kind !== null && kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    return hir.calls[call].callee !== access2;
  }
  return true;
}

function isCalled(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, access: ExprId): boolean {
  const callee = outermostCast(hir, bound, access);
  const parentOfExpr = bound.parentOfExpr(callee);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const user = parentOfExpr.value;
  const kind = kindAt(hir, user);
  if (kind !== null && kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    if (hir.calls[call].callee === callee && hir.calls[call].chain === Chain.No) return true;
  }
  return false;
}

function leavesListAsWritten(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, join: SemaAtom | null, mention: ExprId): boolean {
  const list = outermostCast(hir, bound, mention);
  const parentOfExpr = bound.parentOfExpr(list);
  if (parentOfExpr.kind === ParentKind.Stmt) {
    const walk = parentOfExpr.value;
    if (walk >= hir.stmts.length) return false;
    const walk2 = hir.stmts[walk];
    const kind = walk2.kind;
    return kind.kind === StmtKindTag.ForOf && !kind.isAwait && kind.expr === list;
  }
  if (parentOfExpr.kind === ParentKind.Expr) {
    const access = parentOfExpr.value;
    const kind = kindAt(hir, access);
    if (kind !== null && kind.kind === ExprKindTag.Index) return kind.obj === list && isOnlyRead(hir, bound, access);
    if (kind !== null && kind.kind === ExprKindTag.Dot && kind.obj !== list) return false;
    if (kind !== null && kind.kind === ExprKindTag.Dot) {
      const chain = kind.chain;
      const key = fileInMemberKey(hir, access);
      if (key !== null && key[1].kind === MemberKeyKind.Name) {
        const name = getValueOfMemberKey(key[1]);
        if (name === length) return isOnlyRead(hir, bound, access);
      }
      if (key !== null && key[1].kind === MemberKeyKind.Name) {
        const name = getValueOfMemberKey(key[1]);
        return join === name && chain === Chain.No && isCalled(hir, bound, access);
      }
      return false;
    }
    return false;
  }
  return false;
}

export class KnownSets implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly decisions: Pinned<Decisions>,
    readonly inputs: Pinned<FoldInputs>,
    readonly atoms: Pinned<Interner>,
    readonly found: Inline<Pinned<HashMap<ExprId, Found, typeof OfExprId>>>,
    readonly sources: Inline<Pinned<HashMap<SymbolId, Source, typeof OfSymbolId>>>,
    readonly values: Inline<Pinned<Vec<Constant>>>,
    readonly waiting: Inline<Pinned<Vec<Asked>>>,
    readonly holders: Inline<Pinned<ListHolders>>,
  ) {}

  moved(): KnownSets {
    return new KnownSets(
      this.hir,
      this.bound,
      this.decisions,
      this.inputs,
      this.atoms,
      this.found.moved(),
      this.sources.moved(),
      this.values.moved(),
      this.waiting.moved(),
      this.holders.moved(),
    );
  }

  static new(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, decisions: Pinned<Decisions>, atoms: Pinned<Interner>): KnownSets {
    "use inline";
    return new KnownSets(
      hir,
      bound,
      decisions,
      /* inputs */ decisions.foldedWith,
      atoms,
      /* found */ HashMap.default2(OfExprId),
      /* sources */ HashMap.default2(OfSymbolId),
      /* values */ new Vec<Constant>(),
      /* waiting */ new Vec<Asked>(),
      ListHolders.default(),
    );
  }

  of(this: Pinned<KnownSets>, e: ExprId): Lasting<Constant[]> {
    const kind = this.kindOf(e);
    const holds = kind !== null && (kind.kind === ExprKindTag.Ident || combinesValues(kind));
    const isAsked =
      holds && this.bound.parentOfExpr(e).kind !== ParentKind.None && !this.decisions.isDeadExpr(e) && !this.isJoinedByParent(e);
    if (isAsked) {
      const part = this.part(e);
      if (part.kind === PartKind.Asked) {
        const asked = part.value;
        const found = this.find(asked);
        if (found.kind === FoundKind.Values) {
          const { first, count } = found;
          return subarray(this.values.room, first, first + count);
        }
      }
    }
    return [];
  }

  isJoinedByParent(this: Pinned<KnownSets>, e: ExprId): boolean {
    const parentOfExpr = this.bound.parentOfExpr(e);
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const above = parentOfExpr.value;
    const kindOf = this.kindOf(above);
    const kindOf2 = this.kindOf(e);
    if (
      kindOf !== null &&
      kindOf.kind === ExprKindTag.Binary &&
      kindOf.op === BinOp.Add &&
      kindOf2 !== null &&
      kindOf2.kind === ExprKindTag.Binary &&
      kindOf2.op === BinOp.Add
    ) {
      return kindOf.left === e;
    }
    if (kindOf !== null && kindOf.kind === ExprKindTag.TaggedTemplate && kindOf2 !== null && kindOf2.kind === ExprKindTag.Template) {
      const call = kindOf.value;
      return fileInTemplateOf(this.hir, call) === e;
    }
    return false;
  }

  kindOf(this: Pinned<KnownSets>, e: ExprId): ExprKind | null {
    "use inline";
    return e < this.hir.exprs.length ? this.hir.exprs[e].kind : null;
  }

  constantOf(this: Pinned<KnownSets>, e: ExprId): Constant | null {
    "use inline";
    const constant = this.decisions.constant(this.hir, e);
    if (constant.kind === FoldedValueKind.Constant || constant.kind === FoldedValueKind.ConstantOutsideDeadZone) {
      const constant2 = constant.value;
      return constant2;
    }
    return null;
  }

  isFollowed(this: Pinned<KnownSets>, written: ExprId): boolean {
    const kind = this.kindOf(fileInSkipTypeAssertions(this.hir, written));
    return kind !== null && (kind.kind === ExprKindTag.Ident || combinesValues(kind));
  }

  part(this: Pinned<KnownSets>, written: ExprId): Part {
    const e = fileInSkipTypeAssertions(this.hir, written);
    const constant = this.constantOf(e);
    if (constant !== null) return { kind: PartKind.Constant, value: constant };
    const kind = this.kindOf(e);
    if (kind !== null && kind.kind === ExprKindTag.Ident) {
      const sourceOfRead = this.sourceOfRead(e);
      switch (sourceOfRead.kind) {
        case SourceKind.Initializer: {
          const constant = this.constantOf(sourceOfRead.value);
          if (constant !== null) return { kind: PartKind.Constant, value: constant };
          return { kind: PartKind.Asked, value: { kind: AskedKind.Value, value: e } };
        }
        case SourceKind.Element:
          return { kind: PartKind.Asked, value: { kind: AskedKind.Value, value: e } };
        case SourceKind.Unknown:
          return { kind: PartKind.Unknown };
      }
      unreachable();
    }
    if (kind !== null && combinesValues(kind)) return { kind: PartKind.Asked, value: { kind: AskedKind.Value, value: e } };
    return { kind: PartKind.Unknown };
  }

  partOfSource(this: Pinned<KnownSets>, source: Source): Part {
    switch (source.kind) {
      case SourceKind.Initializer:
        return this.part(source.value);
      case SourceKind.Element:
        return { kind: PartKind.Asked, value: { kind: AskedKind.Elements, value: source.list } };
      case SourceKind.Unknown:
        return { kind: PartKind.Unknown };
    }
  }

  isPlainRead(this: Pinned<KnownSets>, name: ExprId): boolean {
    const bound = this.bound;
    return (
      bound.isEvaluatedIdent(name) &&
      !bound.isStoreTarget(name) &&
      bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: name }) === null
    );
  }

  sourceOfRead(this: Pinned<KnownSets>, read: ExprId): Source {
    const binding = this.bound.binding(read);
    if (binding.kind !== BindingTag.Symbol) return { kind: SourceKind.Unknown };
    const variable = binding.value;
    if (!this.isPlainRead(read)) return { kind: SourceKind.Unknown };
    const source = this.sourceOf(variable);
    if (source.kind === SourceKind.Initializer && exprIdCmp(source.value, read) < 0) return source;
    if (source.kind === SourceKind.Element && exprIdCmp(source.walked, read) < 0) return source;
    return { kind: SourceKind.Unknown };
  }

  sourceOf(this: Pinned<KnownSets>, variable: SymbolId): Source {
    const finish = this.sources.lookUp(variable);
    if (finish !== undefined) {
      const source = finish;
      return source;
    }
    const source = this.findSource(variable);
    this.sources.insert(variable, source);
    return source;
  }

  findSource(this: Pinned<KnownSets>, variable: SymbolId): Source {
    const origin = this.findOrigin(variable);
    if (origin !== null && origin.kind === OriginKind.Initializer) {
      const value = origin.value;
      if (this.constantOf(value) !== null || this.isFollowed(value)) return { kind: SourceKind.Initializer, value };
    }
    if (origin !== null && origin.kind === OriginKind.ElementOf) {
      const walked = origin.value;
      const list = this.findIteratedList(walked);
      if (list !== null) return { kind: SourceKind.Element, list, walked };
      return { kind: SourceKind.Unknown };
    }
    return { kind: SourceKind.Unknown };
  }

  findOrigin(this: Pinned<KnownSets>, variable: SymbolId): Origin | null {
    const { hir, bound } = this;
    const bindingKind = bound.bindingKind(variable);
    const holdsOneValue =
      (bindingKind === BindingKind.Const || bindingKind === BindingKind.Let) &&
      bound.bindingStability(variable) === BindingStability.Stable &&
      !bound.isVisibleToEval(variable) &&
      !this.isStoredByMocks(variable);
    if (!holdsOneValue) return null;
    const initializingDeclaration = bound.initializingDeclaration(variable);
    if (!(initializingDeclaration !== null && initializingDeclaration.kind === DeclKind.Var)) return null;
    const name = initializingDeclaration.value;
    const item = bound.patParent[name];
    if (item.kind !== PatParentKind.Var) return null;
    const declaration = item.value;
    const statement = bound.varStmt[declaration];
    const parentOfStmt = bound.parentOfStmt(statement);
    const above =
      parentOfStmt.kind === ParentKind.Stmt ? (parentOfStmt.value < hir.stmts.length ? hir.stmts[parentOfStmt.value].kind : null) : null;
    if (above !== null && above.kind === StmtKindTag.ForOf) {
      const left = above.left;
      const { expr, isAwait } = above;
      if (left === statement) return !isAwait ? { kind: OriginKind.ElementOf, value: expr } : null;
    }
    if (above !== null && above.kind === StmtKindTag.ForIn && above.left === statement) return null;
    const exprId = exprIdSome(hir.varDecls[declaration].init);
    return exprId !== null ? { kind: OriginKind.Initializer, value: exprId } : null;
  }

  isStoredByMocks(this: Pinned<KnownSets>, variable: SymbolId): boolean {
    const storedByMocks = this.inputs.storedByMocks;
    switch (storedByMocks.kind) {
      case StoredByMocksKind.Nothing:
        return false;
      case StoredByMocksKind.Variables: {
        const variables = storedByMocks.value;
        return !(searchBy(variables, x => symbolIdCmp(x, variable)) instanceof ThrownUsize);
      }
      case StoredByMocksKind.EveryExport:
        return this.isReachedWithoutMention(variable);
    }
  }

  isReachedWithoutMention(this: Pinned<KnownSets>, variable: SymbolId): boolean {
    return this.holders.isReachedWithoutMention(this.hir, this.bound, variable);
  }

  findIteratedList(this: Pinned<KnownSets>, walked: ExprId): ExprId | null {
    const { hir, bound } = this;
    const written = fileInSkipTypeAssertions(hir, walked);
    const kindOf = this.kindOf(written);
    if (kindOf !== null && kindOf.kind === ExprKindTag.Array) return written;
    const kindOf2 = this.kindOf(written);
    const binding = bound.binding(written);
    if (!(kindOf2 !== null && kindOf2.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol)) return null;
    const holder = binding.value;
    const origin = this.findOrigin(holder);
    if (!(origin !== null && origin.kind === OriginKind.Initializer)) return null;
    const exprId = origin.value;
    const list = fileInSkipTypeAssertions(hir, exprId);
    const kindOf3 = this.kindOf(list);
    const staysAsWritten =
      kindOf3 !== null &&
      kindOf3.kind === ExprKindTag.Array &&
      bound.bindingKind(holder) === BindingKind.Const &&
      this.isPlainRead(written) &&
      exprIdCmp(exprId, written) < 0 &&
      !this.isReachedWithoutMention(holder) &&
      !this.isHandedOn(holder);
    return staysAsWritten ? list : null;
  }

  isHandedOn(this: Pinned<KnownSets>, holder: SymbolId): boolean {
    return this.holders.isHandedOn(
      this.hir,
      this.bound,
      () => nameOfJoin(this.inputs, this.atoms),
      mention => this.decisions.isDeadExpr(mention),
      holder,
    );
  }

  foundFor(this: Pinned<KnownSets>, asked: Asked): Found {
    const exprId = askedExpression(asked);
    const found = this.found.get(exprId);
    return found ?? { kind: FoundKind.NotLookedAt };
  }

  find(this: Pinned<KnownSets>, asked: Asked): Found {
    this.waiting.push(asked);
    while (this.waiting.length > 0) {
      const top = this.waiting.room[this.waiting.length - 1];
      const at = askedExpression(top);
      switch (this.foundFor(top).kind) {
        case FoundKind.NotLookedAt:
          this.found.insert(at, { kind: FoundKind.InProgress });
          if (this.pushParts(top) === null) this.found.insert(at, { kind: FoundKind.Unknown });
          break;
        case FoundKind.InProgress: {
          if (this.waiting.length > 0) this.waiting.pop();
          const joined = this.joinParts(top);
          this.found.insert(at, joined);
          break;
        }
        case FoundKind.Unknown:
        case FoundKind.Values:
          if (this.waiting.length > 0) this.waiting.pop();
          break;
      }
    }
    return this.foundFor(asked);
  }

  push(this: Pinned<KnownSets>, part: Part): true | null {
    if (part.kind !== PartKind.Asked) return part.kind === PartKind.Constant ? true : null;
    const asked = part.value;
    switch (this.foundFor(asked).kind) {
      case FoundKind.NotLookedAt:
        this.waiting.push(asked);
        return true;
      case FoundKind.Values:
        return true;
      case FoundKind.InProgress:
      case FoundKind.Unknown:
        return null;
    }
  }

  pushOperand(this: Pinned<KnownSets>, written: ExprId): true | null {
    return this.push(this.part(written));
  }

  pushParts(this: Pinned<KnownSets>, asked: Asked): true | null {
    const { hir, decisions } = this;
    if (asked.kind === AskedKind.Elements) {
      const list = asked.value;
      const kind = hir.exprs[list].kind;
      if (kind.kind !== ExprKindTag.Array) return null;
      const range = kind.value.range();
      const all = hir.ids;
      const [from, to] = range;
      let found: boolean = true;
      for (let i = from; i < to; i++) {
        const item = exprIdFrom(all[i]);
        if (this.pushOperand(item) === null) {
          found = false;
          break;
        }
      }
      return found ? true : null;
    }
    const e = asked.value;
    const kind = hir.exprs[e].kind;
    if (decisions.decision(e).kind !== DecisionKind.Unknown) return null;
    switch (kind.kind) {
      case ExprKindTag.Cond: {
        const branches2 = fileInBranches(hir, kind.branches);
        const { yes, no } = branches2;
        let found: boolean = true;
        for (const item of [yes, no] as const) {
          if (decisions.isDeadExpr(item)) continue;
          if (this.pushOperand(item) === null) {
            found = false;
            break;
          }
        }
        return found ? true : null;
      }
      case ExprKindTag.Binary: {
        if (kind.op === BinOp.Add) {
          let leftmost: ExprId = e;
          for (;;) {
            const kind = hir.exprs[leftmost].kind;
            if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add)) break;
            const left = kind.left;
            if (this.pushOperand(kind.right) === null) return null;
            leftmost = left;
          }
          return this.pushOperand(leftmost);
        }
        const { left, right } = kind;
        if (this.pushOperand(left) === null) return null;
        if (!decisions.isDeadExpr(right)) this.pushOperand(right);
        return true;
      }
      case ExprKindTag.Template: {
        const range = kind.exprs.range();
        const all = hir.ids;
        const [from, to] = range;
        let found: boolean = true;
        for (let i = from; i < to; i++) {
          const substitution = exprIdFrom(all[i]);
          if (this.pushOperand(substitution) === null) {
            found = false;
            break;
          }
        }
        return found ? true : null;
      }
      case ExprKindTag.Ident: {
        const source = this.sourceOfRead(e);
        return this.push(this.partOfSource(source));
      }
    }
    return null;
  }

  joinParts(this: Pinned<KnownSets>, asked: Asked): Found {
    if (asked.kind === AskedKind.Value) {
      const read = asked.value;
      if (this.hir.exprs[read].kind.kind === ExprKindTag.Ident) return this.findValuesOfRead(read);
    }
    const first = this.values.length;
    if (this.addValuesOf(asked, first) === null || this.values.length === first) {
      this.values.truncate(first);
      return { kind: FoundKind.Unknown };
    }
    return { kind: FoundKind.Values, first, count: this.values.length - first };
  }

  findValuesOfRead(this: Pinned<KnownSets>, read: ExprId): Found {
    const source = this.sourceOfRead(read);
    const partOfSource = this.partOfSource(source);
    switch (partOfSource.kind) {
      case PartKind.Constant: {
        const constant = partOfSource.value;
        this.values.push(constant);
        return { kind: FoundKind.Values, first: this.values.length - 1, count: 1 };
      }
      case PartKind.Asked: {
        const found = this.foundFor(partOfSource.value);
        if (found.kind === FoundKind.Values) return found;
        return { kind: FoundKind.Unknown };
      }
      case PartKind.Unknown:
        return { kind: FoundKind.Unknown };
    }
  }

  valuesOf(this: Pinned<KnownSets>, written: ExprId): Pinned<Vec<Constant>> | null {
    const part = this.part(written);
    let asked: Asked;
    switch (part.kind) {
      case PartKind.Unknown:
        return null;
      case PartKind.Constant: {
        const constant = part.value;
        const vec = pinned(new Vec<Constant>(64));
        vec.push(constant);
        return vec;
      }
      case PartKind.Asked: {
        const partAsked = part.value;
        asked = partAsked;
        break;
      }
    }
    const foundFor = this.foundFor(asked);
    if (foundFor.kind === FoundKind.Values) {
      const { first, count } = foundFor;
      const values = subarray(this.values.room, first, first + count);
      return vecCopied<Constant>(values, 64);
    }
    return null;
  }

  addValuesOfPart(this: Pinned<KnownSets>, written: ExprId, first: usize): true | null {
    const valuesOf = this.valuesOf(written);
    if (valuesOf === null) return null;
    return valuesOf.all().every(item => addDistinct(this.values, first, item) !== null) ? true : null;
  }

  addValuesOf(this: Pinned<KnownSets>, asked: Asked, first: usize): true | null {
    const { hir, decisions } = this;
    if (asked.kind === AskedKind.Elements) {
      const list = asked.value;
      const kind = hir.exprs[list].kind;
      if (kind.kind !== ExprKindTag.Array) return null;
      const range = kind.value.range();
      const all = hir.ids;
      const [from, to] = range;
      let found: boolean = true;
      for (let i = from; i < to; i++) {
        const item = exprIdFrom(all[i]);
        if (this.addValuesOfPart(item, first) === null) {
          found = false;
          break;
        }
      }
      return found ? true : null;
    }
    const e = asked.value;
    const kind = hir.exprs[e].kind;
    switch (kind.kind) {
      case ExprKindTag.Cond: {
        const branches2 = fileInBranches(hir, kind.branches);
        const { yes, no } = branches2;
        let found: boolean = true;
        for (const item of [yes, no] as const) {
          if (decisions.isDeadExpr(item)) continue;
          if (this.addValuesOfPart(item, first) === null) {
            found = false;
            break;
          }
        }
        return found ? true : null;
      }
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Add) return this.addSums(e, first);
        return this.addResultsOfChoice(kind.op, kind.left, kind.right, first);
      case ExprKindTag.Template:
        return this.addTexts(kind.exprs, first);
      default:
        return null;
    }
  }

  isTruthy(this: Pinned<KnownSets>, value: Constant): boolean | null {
    "use inline";
    const unary = applyUnary(this.atoms, UnOp.Not, value);
    if (unary === null) return null;
    if (unary.kind === ConstantKind.Boolean) return !unary.value;
    return null;
  }

  addResultsOfChoice(this: Pinned<KnownSets>, op: BinOp, left: ExprId, right: ExprId, first: usize): true | null {
    let goesOnToRight: boolean = false;
    const valuesOf = this.valuesOf(left);
    if (valuesOf === null) return null;
    for (const value of valuesOf.all()) {
      let isResult: boolean;
      switch (op) {
        case BinOp.Or: {
          const isTruthy = this.isTruthy(value);
          if (isTruthy === null) return null;
          isResult = isTruthy;
          break;
        }
        case BinOp.And: {
          const isTruthy = this.isTruthy(value);
          if (isTruthy === null) return null;
          isResult = !isTruthy;
          break;
        }
        case BinOp.Nullish:
          isResult = !(value.kind === ConstantKind.Undefined || value.kind === ConstantKind.Null);
          break;
        default:
          return null;
      }
      if (isResult) {
        if (addDistinct(this.values, first, value) === null) return null;
      } else {
        goesOnToRight = true;
      }
    }
    if (goesOnToRight && !this.decisions.isDeadExpr(right)) return this.addValuesOfPart(right, first);
    return true;
  }

  addSums(this: Pinned<KnownSets>, outermost: ExprId, first: usize): true | null {
    const hir = this.hir;
    const addends = pinned(new Vec<u32>());
    let leftmost: ExprId = outermost;
    for (;;) {
      const kind = hir.exprs[leftmost].kind;
      if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add)) break;
      const left = kind.left;
      addends.push(kind.right);
      leftmost = left;
    }
    addends.push(leftmost);
    const parts = pinned(Parts.default());
    const all = addends.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const addend = all[i];
      const valuesOf = this.valuesOf(addend);
      if (valuesOf === null) return null;
      parts.push(valuesOf.all());
    }
    return this.addJoined(parts, first);
  }

  addTexts(this: Pinned<KnownSets>, substitutions: IdList<ExprId>, first: usize): true | null {
    const hir = this.hir;
    const range = fileInTemplateTexts(hir, substitutions).range();
    const all = hir.ids;
    const [from, to] = range;
    const vec: Pinned<Vec<SemaAtom>> = new Vec<u32>();
    vec.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) vec.push(atomFrom(all[i]));
    let texts = vec.all();
    const parts = pinned(Parts.default());
    const left = texts;
    if (left.length > 0) texts = subarray(left, 1);
    if (left.length === 0) return null;
    parts.push([{ kind: ConstantKind.String, value: left[0] }]);
    const substitutionsRange = substitutions.range();
    const ids = hir.ids;
    const [substitutionsRangeFrom, substitutionsRangeTo] = substitutionsRange;
    const count = Math.min(substitutionsRangeTo - substitutionsRangeFrom, texts.length);
    for (let i = 0; i < count; i++) {
      const substitution = exprIdFrom(ids[substitutionsRangeFrom + i]);
      const text = texts[i];
      const valuesOf = this.valuesOf(substitution);
      if (valuesOf === null) return null;
      parts.push(valuesOf.all());
      parts.push([{ kind: ConstantKind.String, value: text }]);
    }
    return this.addJoined(parts, first);
  }

  addJoined(this: Pinned<KnownSets>, parts: Pinned<Parts>, first: usize): true | null {
    if (parts.ends.length === 0) return null;
    let begin2: usize = parts.ends.room[0];
    let joined: Pinned<Vec<Constant>> = vecCopied(subarray(parts.values.room, 0, begin2));
    let longer: Pinned<Vec<Constant>> = new Vec<Constant>();
    let ends = subarray(parts.ends.room, 1, parts.ends.length);
    for (;;) {
      const left = ends;
      if (left.length > 0) ends = subarray(left, 1);
      if (left.length === 0) break;
      let end: usize = left[0];
      const isRun = end - begin2 === 1;
      while (isRun) {
        const left = ends;
        if (!(left.length > 0 && left[0] - end === 1)) break;
        ends = subarray(left, 1);
        const x: usize | null = left[0];
        if (x === null) break;
        end = x;
      }
      const next = subarray(parts.values.room, begin2, end);
      const step = isRun ? next.length : 1;
      for (const start of joined.all()) {
        const count = Math.trunc((next.length + step - 1) / step);
        for (let i = 0; i < count; i++) {
          const from = i * step;
          const to = Math.min(i * step + step, next.length);
          const tail = subarray(next, from, to);
          const append = this.append(start, tail);
          if (append === null) return null;
          if (addDistinct(longer, 0, append) === null) return null;
        }
      }
      const old = joined;
      joined = longer;
      longer = old;
      longer.length = 0;
      begin2 = end;
    }
    return joined.all().every(item => addDistinct(this.values, first, item) !== null) ? true : null;
  }

  append(this: Pinned<KnownSets>, start: Constant, run: Lasting<Constant[]>): Constant | null {
    const maxStringBytes = this.inputs.maxStringBytes;
    while (run.length > 0) {
      const next = run[0];
      const rest = subarray(run, 1);
      const constant = start;
      if (constant.kind === ConstantKind.String) {
        const text = constant.value;
        const texts = pinned(vecOf(filled<u32>(run.length + 1, empty)));
        texts.room[0] = text;
        return applyTemplate(this.atoms, texts.all(), run, maxStringBytes);
      }
      const binary = applyBinary(this.atoms, BinOp.Add, [start, next], maxStringBytes);
      if (binary === null) return null;
      start = binary;
      run = rest;
    }
    return start;
  }
}

function combinesValues(kind: ExprKind): boolean {
  switch (kind.kind) {
    case ExprKindTag.Cond:
      return true;
    case ExprKindTag.Template:
      return !kind.exprs.isEmpty();
    case ExprKindTag.Binary: {
      const op = kind.op;
      if (op === BinOp.Add || op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish) return true;
      return false;
    }
    default:
      return false;
  }
}

function isSameValue(left: Constant, right: Constant): boolean {
  if (left.kind === ConstantKind.Number && right.kind === ConstantKind.Number) {
    const left2 = left.value;
    const right2 = right.value;
    return bitsOf(left2) === bitsOf(right2) || (!rawEquals(left2, left2) && !rawEquals(right2, right2));
  }
  return equalsConstant(left, right);
}

function addDistinct(values: Pinned<Vec<Constant>>, first: usize, value: Constant): true | null {
  "use inline";
  if (anyFrom(first, values.length, i => isSameValue(values.room[i], value))) return true;
  if (values.length - first === MOST_VALUES_IN_A_KNOWN_SET) return null;
  values.push(value);
  return true;
}
