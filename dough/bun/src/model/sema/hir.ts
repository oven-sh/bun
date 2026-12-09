"use on demand";
import type { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import type { Ref } from "../../../rust/core.ts";
import type { Records } from "../../../rust/records.ts";
import { Shelf, keptOnShelf } from "../../../rust/shelves.ts";
import { exactCopy, type Vec } from "../../../rust/vec.ts";
import { arenaBoxCopyFromSliceIn_HirClass } from "../../bun-alloc/index.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import type { SemaAtom } from "../../sema/atom.ts";
import type {
  BoundInGrowable,
  ClassOwner,
  Flow,
  FnInfo,
  MemberOwner,
  PatParent,
  Scope,
  StoredSymbol,
  SymbolId,
} from "../../sema/bind/index.ts";
import type {
  Alias,
  Call,
  Case,
  Class,
  Comment,
  Export,
  ExportSpec,
  Expr,
  Func,
  Import,
  ImportSpec,
  Interface,
  Member,
  Modifier,
  ModifierId,
  Name,
  Param,
  Pat,
  PatElem,
  PatProp,
  Prop,
  Span,
  SpecifierUse,
  Stmt,
  StmtId,
  TypeNode,
  TypeParam,
  VarDecl,
} from "../../sema/hir.ts";
import type { TemplatePart } from "../../sema/hir/expr-flags.ts";
import type { FileInGrowable } from "../../sema/node.ts";

export function makeOwnedIn(it: Ref<Lasting<[SemaAtom, SymbolId][]>>): void {
  it.value = exactCopy(it.value);
}

/** For each type of element, where the long lists of the files that a thread loads lie. */
export class Shelves {
  readonly shorts: Inline<Pinned<Shelf<u16>>> = new Shelf<u16>();
  readonly words: Inline<Pinned<Shelf<u32>>> = new Shelf<u32>();
  readonly pairs: Inline<Pinned<Shelf<[u32, u32]>>> = new Shelf<[u32, u32]>();
  readonly symbols: Inline<Pinned<Shelf<StoredSymbol>>> = new Shelf<StoredSymbol>();
  readonly aliases: Inline<Pinned<Shelf<Alias>>> = new Shelf<Alias>();
  readonly booleans: Inline<Pinned<Shelf<boolean>>> = new Shelf<boolean>();
  readonly calls: Inline<Pinned<Shelf<Call>>> = new Shelf<Call>();
  readonly cases: Inline<Pinned<Shelf<Case>>> = new Shelf<Case>();
  readonly classOwners: Inline<Pinned<Shelf<ClassOwner>>> = new Shelf<ClassOwner>();
  readonly comments: Inline<Pinned<Shelf<Comment>>> = new Shelf<Comment>();
  readonly entries: Inline<Pinned<Shelf<[u32, u32]>>> = new Shelf<[u32, u32]>();
  readonly exportSpecs: Inline<Pinned<Shelf<ExportSpec>>> = new Shelf<ExportSpec>();
  readonly exports: Inline<Pinned<Shelf<Export>>> = new Shelf<Export>();
  readonly exprs: Inline<Pinned<Shelf<Expr>>> = new Shelf<Expr>();
  readonly flows: Inline<Pinned<Shelf<Flow>>> = new Shelf<Flow>();
  readonly flowEdges: Inline<Pinned<Shelf<u32>>> = new Shelf<u32>();
  readonly fnInfos: Inline<Pinned<Shelf<FnInfo>>> = new Shelf<FnInfo>();
  readonly fns: Inline<Pinned<Shelf<Func>>> = new Shelf<Func>();
  readonly ids: Inline<Pinned<Shelf<u32>>> = new Shelf<u32>();
  readonly importSpecs: Inline<Pinned<Shelf<ImportSpec>>> = new Shelf<ImportSpec>();
  readonly imports: Inline<Pinned<Shelf<Import>>> = new Shelf<Import>();
  readonly interfaces: Inline<Pinned<Shelf<Interface>>> = new Shelf<Interface>();
  readonly longs: Inline<Pinned<Shelf<u64>>> = new Shelf<u64>();
  readonly memberOwners: Inline<Pinned<Shelf<MemberOwner>>> = new Shelf<MemberOwner>();
  readonly members: Inline<Pinned<Shelf<Member>>> = new Shelf<Member>();
  readonly modifierSpans: Inline<Pinned<Shelf<Span<ModifierId>>>> = new Shelf<Span<ModifierId>>();
  readonly modifierSpansOfStmts: Inline<Pinned<Shelf<[StmtId, Span<ModifierId>]>>> = new Shelf<[StmtId, Span<ModifierId>]>();
  readonly modifiers: Inline<Pinned<Shelf<Modifier>>> = new Shelf<Modifier>();
  readonly names: Inline<Pinned<Shelf<Name>>> = new Shelf<Name>();
  readonly numbers: Inline<Pinned<Shelf<number>>> = new Shelf<number>();
  readonly params: Inline<Pinned<Shelf<Param>>> = new Shelf<Param>();
  readonly patElems: Inline<Pinned<Shelf<PatElem>>> = new Shelf<PatElem>();
  readonly patParents: Inline<Pinned<Shelf<PatParent>>> = new Shelf<PatParent>();
  readonly patProps: Inline<Pinned<Shelf<PatProp>>> = new Shelf<PatProp>();
  readonly pats: Inline<Pinned<Shelf<Pat>>> = new Shelf<Pat>();
  readonly props: Inline<Pinned<Shelf<Prop>>> = new Shelf<Prop>();
  readonly scopes: Inline<Pinned<Shelf<Scope>>> = new Shelf<Scope>();
  readonly specifierUses: Inline<Pinned<Shelf<SpecifierUse>>> = new Shelf<SpecifierUse>();
  readonly stmts: Inline<Pinned<Shelf<Stmt>>> = new Shelf<Stmt>();
  readonly templateParts: Inline<Pinned<Shelf<TemplatePart>>> = new Shelf<TemplatePart>();
  readonly triples: Inline<Pinned<Shelf<[u32, u32, u32]>>> = new Shelf<[u32, u32, u32]>();
  readonly typeParams: Inline<Pinned<Shelf<TypeParam>>> = new Shelf<TypeParam>();
  readonly types: Inline<Pinned<Shelf<TypeNode>>> = new Shelf<TypeNode>();
  readonly varDecls: Inline<Pinned<Shelf<VarDecl>>> = new Shelf<VarDecl>();

  lendToParser(file: FileInGrowable, textLength: usize, isDeclarationFile: boolean): void {
    const kind = isDeclarationFile ? 1 : 0;
    this.exprs.lend(file.exprs, textLength, kind);
    this.stmts.lend(file.stmts, textLength, kind);
    this.types.lend(file.types, textLength, kind);
    this.fns.lend(file.fns, textLength, kind);
    this.members.lend(file.members, textLength, kind);
    this.props.lend(file.props, textLength, kind);
    this.params.lend(file.params, textLength, kind);
    this.pats.lend(file.pats, textLength, kind);
    this.patProps.lend(file.patProps, textLength, kind);
    this.varDecls.lend(file.varDecls, textLength, kind);
    this.calls.lend(file.calls, textLength, kind);
    this.names.lend(file.names, textLength, kind);
    this.modifiers.lend(file.modifiers, textLength, kind);
    this.ids.lend(file.ids, textLength, kind);
    this.typeParams.lend(file.typeParams, textLength, kind);
    this.numbers.lend(file.numbers, textLength, kind);
    this.importSpecs.lend(file.importSpecs, textLength, kind);
  }

  endLoansToParser(file: FileInGrowable): void {
    this.exprs.endLoan(file.exprs);
    this.stmts.endLoan(file.stmts);
    this.types.endLoan(file.types);
    this.fns.endLoan(file.fns);
    this.members.endLoan(file.members);
    this.props.endLoan(file.props);
    this.params.endLoan(file.params);
    this.pats.endLoan(file.pats);
    this.patProps.endLoan(file.patProps);
    this.varDecls.endLoan(file.varDecls);
    this.calls.endLoan(file.calls);
    this.names.endLoan(file.names);
    this.modifiers.endLoan(file.modifiers);
    this.ids.endLoan(file.ids);
    this.typeParams.endLoan(file.typeParams);
    this.numbers.endLoan(file.numbers);
    this.importSpecs.endLoan(file.importSpecs);
  }

  lendToBinder(bound: BoundInGrowable, nodes: usize, isDeclarationFile: boolean): void {
    const kind = isDeclarationFile ? 1 : 0;
    this.flows.lend(bound.flow, nodes, kind);
    this.flowEdges.lend(bound.flowEdges, nodes, kind);
    this.scopes.lend(bound.scopes, nodes, kind);
    this.entries.lend(bound.entries, nodes, kind);
  }

  endLoansToBinder(bound: BoundInGrowable): void {
    this.flows.endLoan(bound.flow);
    this.flowEdges.endLoan(bound.flowEdges);
    this.scopes.endLoan(bound.scopes);
    this.entries.endLoan(bound.entries);
  }
}

let shelvesHere: PerThread<Shelves | null> = null;

export const shelves = (): Shelves => (shelvesHere ??= new Shelves());

/** The long lists of a file, which go together. */
export class ListBlock implements Value {
  constructor(public hasLists: boolean) {}

  moved(): ListBlock {
    return new ListBlock(this.hasLists);
  }

  become(this: Pinned<ListBlock>, other: ListBlock): void {
    this.hasLists = other.hasLists;
  }

  static default(): ListBlock {
    return new ListBlock(false);
  }

  /** Copies `list` and clears it. It keeps its capacity. */
  take<T>(this: Pinned<ListBlock>, shelf: Pinned<Shelf<T>>, list: Pinned<Vec<T>>): Lasting<T[]> {
    if (list.length === 0) return [];
    this.hasLists = true;
    return shelf.contentsOf(list);
  }

  /** Of a list that was filled where it stays */
  adopt<T>(this: Pinned<ListBlock>, list: Pinned<Vec<T>>): Lasting<T[]> {
    const all = list.taken().all();
    this.hasLists ||= all.length !== 0;
    return all;
  }

  takeBytes(this: Pinned<ListBlock>, list: Pinned<Buf>): Bytes {
    if (list.length === 0) return OF_TEXT_TABLE;
    const exact = keptOnShelf(list.bytes());
    this.hasLists = true;
    list.length = 0;
    return exact;
  }

  takeClasses(this: Pinned<ListBlock>, list: Pinned<Records<Class>>): Lasting<Class[]> {
    if (list.length === 0) return [];
    const exact = arenaBoxCopyFromSliceIn_HirClass(list.all());
    this.hasLists = true;
    list.length = 0;
    return exact;
  }

  isEmpty(this: Pinned<ListBlock>): boolean {
    return !this.hasLists;
  }
}
