"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Vec, partitionPoint, pinned, searchBy } from "../../../../rust/vec.ts";
import { subarray, u64 } from "dough";
import { FromFrom, type Tag } from "../../../ast/stmt.ts";
import { partsHashOne, u32Hash } from "../../../common/answers.ts";
import { OfU32, OfU32AndU323, OfU32AndWriterNodeShape } from "../../../common/manuals.ts";
import type { FxHasher } from "../../../model/rustc-hash.ts";
import { sortByU32, sortByU64 } from "../../../model/sort-by-number.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { SymbolOrigin } from "../../../react-compiler/observer.ts";
import type { SemaAtom } from "../../../sema/atom.ts";
import {
  type CaseId,
  EMPTY_ID_LIST,
  type ExprId,
  ExprKindTag,
  FN_ID_NONE,
  FnBodyKind,
  type FnId,
  type IdList,
  type ModuleId,
  type StmtId,
  StmtKindTag,
  type TextRange,
  exprIdIsSome,
  listAtIsEmpty,
  stmtIdFrom,
  stmtIdIsSome,
  varDeclIdIsSome,
} from "../../../sema/hir.ts";
import type { FileInGrowable } from "../../../sema/node.ts";
import { numberOfPair } from "../../../sort-by-number/index.ts";

const NEW_TABLE_9: Inline<Lasting<NodeShape[]>, 39> = [
  4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 0, 4, 4, 3, 4, 2, 2, 0, 1, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4,
];

export function equalsListHolder(listHolder: ListHolder, listHolder2: ListHolder): boolean {
  switch (listHolder.kind) {
    case ListHolderKind.Block:
      return listHolder2.kind === ListHolderKind.Block && listHolder.value === listHolder2.value;
    case ListHolderKind.Case:
      return listHolder2.kind === ListHolderKind.Case && listHolder.value === listHolder2.value;
    case ListHolderKind.Function:
      return listHolder2.kind === ListHolderKind.Function && listHolder.value === listHolder2.value;
    case ListHolderKind.Namespace:
      return listHolder2.kind === ListHolderKind.Namespace && listHolder.value === listHolder2.value;
  }
}

export function listHolderEq(self: ListHolder, other: ListHolder): boolean {
  return equalsListHolder(self, other);
}

export function nodeShapeEq(self: NodeShape, other: NodeShape): boolean {
  return self === other;
}

export function unsupportedNodeStatement(tag: Tag): string {
  return FromFrom(tag);
}

export class FunctionContext implements Value {
  constructor(
    readonly names: Inline<Pinned<HashMap<u32, [SemaAtom, SymbolOrigin], typeof OfU32>>>,
    readonly importPaths: Inline<Pinned<Vec<Bytes>>>,
    readonly usedRanges: Inline<Pinned<HashMap<[u32, NodeShape], usize, typeof OfU32AndWriterNodeShape>>>,
    public hasUnknownSymbol: boolean,
    public fallbackPosition: u32,
    public lastPosition: u32,
    public isStrict: boolean,
    public isStrictBySyntax: boolean,
  ) {}

  moved(): FunctionContext {
    return new FunctionContext(
      this.names.moved(),
      this.importPaths.moved(),
      this.usedRanges.moved(),
      this.hasUnknownSymbol,
      this.fallbackPosition,
      this.lastPosition,
      this.isStrict,
      this.isStrictBySyntax,
    );
  }

  become(this: Pinned<FunctionContext>, other: FunctionContext): void {
    this.names.become(other.names);
    this.importPaths.become(other.importPaths);
    this.usedRanges.become(other.usedRanges);
    this.hasUnknownSymbol = other.hasUnknownSymbol;
    this.fallbackPosition = other.fallbackPosition;
    this.lastPosition = other.lastPosition;
    this.isStrict = other.isStrict;
    this.isStrictBySyntax = other.isStrictBySyntax;
  }

  static default(): Pinned<FunctionContext> {
    "use inline";
    return new FunctionContext(
      /* names */ HashMap.default2(OfU32),
      /* importPaths */ new Vec<Bytes>(),
      /* usedRanges */ HashMap.default2(OfU32AndWriterNodeShape),
      /* hasUnknownSymbol */ false,
      /* fallbackPosition */ 0,
      /* lastPosition */ 0,
      /* isStrict */ false,
      /* isStrictBySyntax */ false,
    );
  }
}

export function listHolderHash_55(self: ListHolder, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case ListHolderKind.Block: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case ListHolderKind.Case: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case ListHolderKind.Function: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case ListHolderKind.Namespace: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
  }
}

export const enum ListHolderKind {
  Block,
  Case,
  Function,
  Namespace,
}
export type ListHolder =
  | { readonly kind: ListHolderKind.Block; readonly value: StmtId }
  | { readonly kind: ListHolderKind.Case; readonly value: CaseId }
  | { readonly kind: ListHolderKind.Function; readonly value: FnId }
  | { readonly kind: ListHolderKind.Namespace; readonly value: ModuleId };

export const enum PlaceKind {
  BehindStatement,
  TestOfCase,
  ExpressionOfFunction,
  OnlyStatementOfLoop,
  Head,
}
export type Place =
  | { readonly kind: PlaceKind.BehindStatement; readonly first: ListHolder; readonly second: StmtId }
  | { readonly kind: PlaceKind.TestOfCase; readonly value: CaseId }
  | { readonly kind: PlaceKind.ExpressionOfFunction; readonly first: FnId; readonly second: ExprId }
  | { readonly kind: PlaceKind.OnlyStatementOfLoop; readonly first: StmtId; readonly second: StmtId }
  | { readonly kind: PlaceKind.Head; readonly value: FnId };

export class PlaceInFile implements Value {
  constructor(
    public start: u32,
    readonly end: u32,
    public place: Place,
    public around: u32,
  ) {}
}

const PLACES_NOTHING_AROUND: u32 = 0xffffffff;

export function newPlaces(file: FileInGrowable): Vec<Pinned<PlaceInFile>> {
  const places = pinned(new Vec<Pinned<PlaceInFile>>());
  const around = PLACES_NOTHING_AROUND;
  const add = (start: u32, end: u32, place: Place): void => {
    if (start < end) {
      places.push(new PlaceInFile(start, end, place, around));
      return;
    }
  };
  const end = file.stmts.length;
  const fileEnd = file.cases.length;
  const end2 = file.fns.length;
  const end3 = file.modules.length;
  {
    const all = pinned(new Vec<ListHolder>());
    for (let i = 0; i < end; i++) all.push({ kind: ListHolderKind.Block, value: i });
    for (let i = 0; i < fileEnd; i++) all.push({ kind: ListHolderKind.Case, value: i });
    for (let i = 0; i < end2; i++) all.push({ kind: ListHolderKind.Function, value: i });
    for (const holder of all.all()) {
      if (holder.kind === ListHolderKind.Case) {
        const case_ = holder.value;
        if (exprIdIsSome(file.cases.room[case_].test)) {
          const test = file.exprs.room[file.cases.room[case_].test];
          add(test.pos, test.end, { kind: PlaceKind.TestOfCase, value: case_ });
        }
      }
      const [from, to]: [usize, usize] = writerListOf(file, holder).range();
      for (let i = from; i < to; i++) {
        const statement = stmtIdFrom(file.ids.room[i]);
        const range = file.stmts.room[statement].loc;
        add(range.pos, range.end, { kind: PlaceKind.BehindStatement, first: holder, second: statement });
      }
    }
    for (let i = 0; i < end3; i++) {
      const holder: ListHolder = { kind: ListHolderKind.Namespace, value: i } as ListHolder;
      if (holder.kind === ListHolderKind.Case) {
        const case_ = holder.value;
        if (exprIdIsSome(file.cases.room[case_].test)) {
          const test = file.exprs.room[file.cases.room[case_].test];
          add(test.pos, test.end, { kind: PlaceKind.TestOfCase, value: case_ });
        }
      }
      const [from, to]: [usize, usize] = writerListOf(file, holder).range();
      for (let i2 = from; i2 < to; i2++) {
        const statement = stmtIdFrom(file.ids.room[i2]);
        const range = file.stmts.room[statement].loc;
        add(range.pos, range.end, { kind: PlaceKind.BehindStatement, first: holder, second: statement });
      }
    }
  }
  const all = file.fns.all();
  for (let index = 0; index < all.length; index++) {
    const function_ = all[index];
    const body = function_.body;
    if (body.kind === FnBodyKind.Expr) {
      const body2 = body.value;
      const place: Place = { kind: PlaceKind.ExpressionOfFunction, first: index >>> 0, second: body2 };
      add(file.exprs.room[body2].pos, file.exprs.room[body2].end, place);
    }
  }
  const stmts = file.stmts.all();
  for (let index = 0; index < stmts.length; index++) {
    const statement = stmts[index];
    const kind = statement.kind;
    if (kind.kind === StmtKindTag.For || kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) {
      const body = kind.body;
      if (file.stmts.room[body].kind.kind !== StmtKindTag.Block) {
        const place: Place = { kind: PlaceKind.OnlyStatementOfLoop, first: index >>> 0, second: body };
        add(file.stmts.room[body].loc.pos, file.stmts.room[body].loc.end, place);
      }
    }
  }
  const funcs = file.fns.all();
  for (let index = 0; index < funcs.length; index++) {
    const function_ = funcs[index];
    const body = function_.body;
    let end: u32;
    switch (body.kind) {
      case FnBodyKind.Expr: {
        const body2 = body.value;
        end = file.exprs.room[body2].pos;
        break;
      }
      case FnBodyKind.Block: {
        const starts = file.bodyStarts;
        const key = index >>> 0;
        const at = searchBy(starts.all(), x => {
          return orderOf(x[0], key);
        });
        end = !(at instanceof ThrownUsize) ? starts.room[at][1] : function_.start;
        break;
      }
      case FnBodyKind.None:
        end = function_.start;
        break;
    }
    add(function_.start, end, { kind: PlaceKind.Head, value: index >>> 0 });
  }
  for (const statement of file.stmts.all()) {
    const kind = statement.kind;
    switch (kind.kind) {
      case StmtKindTag.For: {
        const { init: head, body } = kind;
        if (stmtIdIsSome(head) && file.stmts.room[head].kind.kind === StmtKindTag.Var) {
          add(statement.loc.pos, file.stmts.room[body].loc.pos, { kind: PlaceKind.Head, value: FN_ID_NONE });
          continue;
        }
        break;
      }
      case StmtKindTag.ForIn: {
        const { left: head, body } = kind;
        if (stmtIdIsSome(head) && file.stmts.room[head].kind.kind === StmtKindTag.Var) {
          add(statement.loc.pos, file.stmts.room[body].loc.pos, { kind: PlaceKind.Head, value: FN_ID_NONE });
          continue;
        }
        break;
      }
      case StmtKindTag.ForOf: {
        const { left: head, body } = kind;
        if (stmtIdIsSome(head) && file.stmts.room[head].kind.kind === StmtKindTag.Var) {
          add(statement.loc.pos, file.stmts.room[body].loc.pos, { kind: PlaceKind.Head, value: FN_ID_NONE });
          continue;
        }
        break;
      }
      case StmtKindTag.Try: {
        const param = kind.param;
        if (varDeclIdIsSome(param)) {
          add(file.varDecls.room[param].loc.pos, file.varDecls.room[param].loc.end, { kind: PlaceKind.Head, value: FN_ID_NONE });
          continue;
        }
        break;
      }
    }
  }
  sortByU32(places.all(), place => place.start);
  const open = pinned(new Vec<u32>());
  const placesEnd = places.length;
  for (let index = 0; index < placesEnd; index++) {
    const start = places.room[index].start;
    while (open.length > 0 && places.room[open.room[open.length - 1]].end <= start) if (open.length > 0) open.pop();
    places.room[index].around = open.length > 0 ? open.room[open.length - 1] : PLACES_NOTHING_AROUND;
    open.push(index);
  }
  return places.moved();
}

export function placesFindInnermostAround(self: Pinned<Vec<Pinned<PlaceInFile>>>, function_: FnId, position: u32): usize | null {
  const behind = partitionPoint(self.room, 0, self.length, place => place.start <= position);
  if (behind < 1) return null;
  let at: usize = behind - 1;
  for (;;) {
    const found = self.room[at];
    const place = found.place;
    const isOwnHead = place.kind === PlaceKind.Head && place.value === function_;
    if (position < found.end && !isOwnHead) return at;
    if (found.around === PLACES_NOTHING_AROUND) return null;
    at = found.around;
  }
}

export function writerListOf(file: FileInGrowable, holder: ListHolder): IdList<StmtId> {
  switch (holder.kind) {
    case ListHolderKind.Block: {
      const block = holder.value;
      const kind = file.stmts.room[block].kind;
      if (kind.kind === StmtKindTag.Block) return kind.value;
      return EMPTY_ID_LIST;
    }
    case ListHolderKind.Case: {
      const case_ = holder.value;
      return file.cases.room[case_].body;
    }
    case ListHolderKind.Function: {
      const function_ = holder.value;
      const body = file.fns.room[function_].body;
      if (body.kind === FnBodyKind.Block) return body.value;
      return EMPTY_ID_LIST;
    }
    case ListHolderKind.Namespace: {
      const namespace = holder.value;
      return file.modules.room[namespace].body;
    }
  }
}

export function nodeShapeHash_221(self: NodeShape, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

export const enum NodeShape {
  Call,
  New,
  Member,
  Function,
  Other,
}

export function newSourceRanges(file: FileInGrowable): Vec<[u32, NodeShape, u32]> {
  const all = file.exprs.all();
  const ranges = pinned(new Vec<[u32, NodeShape, u32]>());
  ranges.reserve(all.length);
  for (const item of all) {
    const shape = NEW_TABLE_9[item.kind.kind];
    ranges.push([item.pos, shape, item.end]);
  }
  sortByU32<[u32, NodeShape, u32]>(ranges.all(), range => range[2]);
  sortByU64<[u32, NodeShape, u32]>(ranges.all(), range => numberOfPair(range[0], range[1]));
  return ranges.moved();
}

function sourceRangesNotBefore(self: Pinned<Vec<[u32, NodeShape, u32]>>, start: u32, shape: NodeShape): Lasting<[u32, NodeShape, u32][]> {
  const number = numberOfPair(start, shape);
  const first = partitionPoint(self.room, 0, self.length, range => numberOfPair(range[0], range[1]) < number);
  return subarray(self.room, first, self.length);
}

export function sourceRangesFirstStartingAt(
  self: Pinned<Vec<[u32, NodeShape, u32]>>,
  start: u32,
  shape: NodeShape,
): [u32, NodeShape, u32] | null {
  const all = sourceRangesNotBefore(self, start, shape);
  const first = all.length > 0 ? all[0] : null;
  return first !== null && first[0] === start && first[1] === shape ? first : null;
}

export function sourceRangesStartingAt(
  self: Pinned<Vec<[u32, NodeShape, u32]>>,
  start: u32,
  shape: NodeShape,
): Lasting<[u32, NodeShape, u32][]> {
  "use inline";
  const rest = sourceRangesNotBefore(self, start, shape);
  return subarray(
    rest,
    0,
    partitionPoint(rest, 0, rest.length, range => range[0] === start && range[1] === shape),
  );
}

export function topLevelStatementsByPosition(file: FileInGrowable): Vec<TextRange> {
  const [from, to]: [usize, usize] = file.body.range();
  const ranges = pinned(new Vec<TextRange>());
  ranges.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) ranges.push(file.stmts.room[stmtIdFrom(file.ids.room[i])].loc);
  sortByU32(ranges.all(), range => range.pos);
  return ranges.moved();
}

export function findWrittenTypeArguments(file: FileInGrowable): Pinned<HashMap<[u32, u32], u32, typeof OfU32AndU323>> {
  const found = pinned(HashMap.default2<[u32, u32], u32, typeof OfU32AndU323>(OfU32AndU323));
  for (const expression of file.exprs.all()) {
    const kind = expression.kind;
    if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.TaggedTemplate) {
      const call = kind.value;
      if (!listAtIsEmpty(file.calls.room[call].typeArgs)) found.insert([expression.pos, expression.end], file.calls.room[call].typeArgs);
    }
  }
  return found;
}

export class OfListHolder {
  static hashOne(self: ListHolder): u64 {
    "use inline";
    return partsHashOne<ListHolder>(self, listHolderHash_55);
  }

  static eq(self: ListHolder, other: ListHolder): boolean {
    "use inline";
    return listHolderEq(self, other);
  }
}
