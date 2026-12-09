"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { u64 } from "dough";
import { u32Cmp } from "../../common/answers.ts";
import "../../model/rustc-hash.ts";
import type { SemaAtom } from "../atom.ts";
import { DeclKind, SYM_FLAGS_ENUM_MEMBER, SYM_FLAGS_NAMESPACE, type SymbolId } from "../bind/index.ts";
import { BindingTag } from "../bind/runtime.ts";
import { findLinkFollowedByTranspiler, isDeclaredAround, isMemberVisitedBefore } from "../check/aot/enum-constants.ts";
import { type Constant, ConstantKind } from "../fold.ts";
import { type TreeNode, TreeNodeTag, pushChildren } from "./children.ts";
import { ValueKind, valueFrom } from "./evaluate.ts";
import { Effects, Folded, foldAt, folderFolded } from "./folder.ts";
import { hasStaticLookup, isAssignmentTarget, isDeleteOperand } from "./folder-names.ts";
import type { Folder } from "./known-to-bun-run.ts";
import { BinOp, type EnumMemberId, type ExprId, ExprKindTag, enumMemberIdFrom, exprIdSome, fileInBranches } from "../hir.ts";
import { fileInMemberKey, fileInSkipTypeAssertions } from "../hir/expr-flags.ts";
import { BitsOfWord, newPositionSet, positionSetContains, positionSetInsert, sharedSortUnstable } from "../util.ts";

class MemberValue implements Value {
  constructor(
    readonly value: Constant,
    readonly needsMinifySyntax: boolean,
  ) {}
}

export class EnumMembers implements Value {
  constructor(
    readonly values: Inline<Pinned<Vec<MemberValue | null>>>,
    readonly foldedAhead: Inline<Pinned<Vec<u64>>>,
    readonly reads: Inline<Pinned<Vec<u64>>>,
    readonly readsOfResults: Inline<Pinned<Vec<u64>>>,
  ) {}

  become(this: Pinned<EnumMembers>, other: EnumMembers): void {
    this.values.become(other.values);
    this.foldedAhead.become(other.foldedAhead);
    this.reads.become(other.reads);
    this.readsOfResults.become(other.readsOfResults);
  }

  static none(): EnumMembers {
    "use inline";
    return new EnumMembers(
      /* values */ new Vec<MemberValue | null>(),
      /* foldedAhead */ newPositionSet(0),
      /* reads */ newPositionSet(0),
      /* readsOfResults */ newPositionSet(0),
    );
  }

  isFoldedAhead(this: Pinned<EnumMembers>, e: ExprId): boolean {
    "use inline";
    return this.values.length !== 0 && positionSetContains(this.foldedAhead, e);
  }
}

export function foldEnums(folderFolder: Pinned<Folder>): void {
  const hir = folderFolder.hir;
  const list = hir.enums;
  if ((list !== null ? list.all() : []).length === 0) return;
  const enumMembers = hir.enumMembers;
  folderFolder.enumMembers.become(
    new EnumMembers(
      /* values */ vecOf<MemberValue | null>(filled<MemberValue | null>((enumMembers !== null ? enumMembers.all() : []).length, null)),
      /* foldedAhead */ newPositionSet(hir.exprs.length),
      /* reads */ newPositionSet(hir.exprs.length),
      /* readsOfResults */ newPositionSet(hir.exprs.length),
    ),
  );
  const parts = pinned(new Vec<u32>());
  const enums = hir.enums;
  const end = (enums !== null ? enums.all() : []).length;
  for (let enumeration = 0; enumeration < end; enumeration++) {
    let next: MemberValue | null = new MemberValue({ kind: ConstantKind.Number, value: 0 }, false);
    const list = hir.enums;
    const self = (list !== null ? list.all() : [])[enumeration].members;
    const from = self.start;
    const end2 = (self.start + self.len) >>> 0;
    for (let i = from; i < end2; i++) {
      const member = enumMemberIdFrom(i);
      const list = hir.enumMembers;
      const initializer = exprIdSome((list !== null ? list.all() : [])[member].init);
      const found: MemberValue | null = initializer !== null ? foldInitializerAhead(folderFolder, initializer, parts) : next;
      if (found !== null) {
        const x: Constant = found.value;
        const memberValue: MemberValue | null =
          x.kind === ConstantKind.Number
            ? new MemberValue({ kind: ConstantKind.Number, value: x.value + 1 }, found.needsMinifySyntax)
            : null;
        next = memberValue;
      } else {
        next = null;
      }
      folderFolder.enumMembers.values.room[member] = found;
    }
  }
}

function collectPartsKnownAhead(self: Pinned<Folder>, initializer: ExprId, parts: Pinned<Vec<ExprId>>): boolean {
  const hir = self.hir;
  parts.length = 0;
  const stack = pinned(vecOf<TreeNode>([{ kind: TreeNodeTag.Expr, value: initializer }]));
  while (stack.length > 0) {
    const node = stack.pop();
    if (node.kind !== TreeNodeTag.Expr) return false;
    const part = node.value;
    const kind = hir.exprs[part].kind;
    let isKnownAhead: boolean;
    switch (kind.kind) {
      case ExprKindTag.Ident: {
        const binding = self.bound.binding(part);
        switch (binding.kind) {
          case BindingTag.Free:
            isKnownAhead = true;
            break;
          case BindingTag.Symbol: {
            const symbol = binding.value;
            isKnownAhead = isEnumOrHoldsOne(self, symbol);
            break;
          }
          case BindingTag.Arguments:
          case BindingTag.CommonJs:
            isKnownAhead = false;
            break;
        }
        break;
      }
      case ExprKindTag.Null:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Number:
      case ExprKindTag.String:
      case ExprKindTag.BigInt:
      case ExprKindTag.Template:
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
      case ExprKindTag.Unary:
      case ExprKindTag.Binary:
      case ExprKindTag.Cond:
      case ExprKindTag.As:
      case ExprKindTag.Satisfies:
      case ExprKindTag.AsConst:
      case ExprKindTag.NonNull:
        isKnownAhead = true;
        break;
      default:
        isKnownAhead = false;
    }
    if (!isKnownAhead) return false;
    parts.push(part);
    pushChildren(hir, node, stack);
  }
  sharedSortUnstable<ExprId>(parts.all(), u32Cmp);
  return true;
}

function findEnumBehindParameterOfBlock(self: Pinned<Folder>, symbol: SymbolId): SymbolId {
  const bound = self.bound;
  const decls = bound.symbol(symbol).decls;
  if (decls.length === 1 && decls[0].kind === DeclKind.Enum) {
    const madeBy = decls[0];
    if (bound.containerParameter(bound.symbolScope(symbol)) === symbol) return bound.declaredSymbol(madeBy);
  }
  return symbol;
}

function isEnumOrHoldsOne(self: Pinned<Folder>, symbol: SymbolId): boolean {
  const bound = self.bound;
  const symbol2 = findEnumBehindParameterOfBlock(self, symbol);
  const boundSymbol = bound.exportedValue(symbol2);
  const flags = bound.symbol(boundSymbol).flags;
  return (flags & (SYM_FLAGS_NAMESPACE | SYM_FLAGS_ENUM_MEMBER)) !== 0;
}

function foldInitializerAhead(self: Pinned<Folder>, initializer: ExprId, parts: Pinned<Vec<ExprId>>): MemberValue | null {
  if (!collectPartsKnownAhead(self, initializer, parts)) return null;
  for (const part of parts.all()) {
    foldAt(self, part);
    positionSetInsert(self.enumMembers.foldedAhead, part);
  }
  const value = folderFolded(self, initializer).value;
  if (value.kind !== ValueKind.Known) return null;
  const value2 = value.value;
  const isWritten = self.holdsUnderMinifySyntax<boolean>(it => it.isFoldedByBunRun(initializer));
  const needsMinifySyntax = !self.isFoldedByBunRun(initializer);
  const constant = self.evaluator.toConstant(value2);
  if ((constant.kind === ConstantKind.Number || constant.kind === ConstantKind.String) && isWritten)
    return new MemberValue(constant, needsMinifySyntax);
  return null;
}

function findEnumMember(self: Pinned<Folder>, path: ExprId): EnumMemberId | null {
  const { hir, bound } = self;
  let first: ExprId = path;
  for (;;) {
    const key = fileInMemberKey(hir, first);
    if (key === null) break;
    const object = key[0];
    first = fileInSkipTypeAssertions(hir, object);
  }
  if (hir.exprs[first].kind.kind !== ExprKindTag.Ident) return null;
  const binding = bound.binding(first);
  if (binding.kind !== BindingTag.Symbol) return null;
  const found = binding.value;
  if (!isEnumOrHoldsOne(self, bound.exportedValue(found))) return null;
  const names = pinned(new Vec<u32>(64));
  let link: ExprId = path;
  while (fileInMemberKey(hir, link) !== null) {
    const bytesOf2 = (name: SemaAtom): Bytes => self.atoms.bytes(name);
    const linkFollowedByTranspiler = findLinkFollowedByTranspiler(hir, link, bytesOf2);
    if (linkFollowedByTranspiler === null) return null;
    const [object, name] = linkFollowedByTranspiler;
    names.push(name);
    link = fileInSkipTypeAssertions(hir, object);
  }
  return findEnumMemberBelow(self, first, found, names.all());
}

function findEnumMemberBelow(self: Pinned<Folder>, first: ExprId, symbol: SymbolId, names: Lasting<SemaAtom[]>): EnumMemberId | null {
  const { hir, bound } = self;
  const symbol2 = findEnumBehindParameterOfBlock(self, symbol);
  const root = bound.exportedValue(symbol2);
  if (!isEnumOrHoldsOne(self, root) || !hasStaticLookup(self, first)) return null;
  let found: SymbolId = root;
  for (let i = names.length - 1; i >= 0; i--) {
    const name = names[i];
    const holder = bound.symbol(found);
    if ((holder.flags & SYM_FLAGS_NAMESPACE) === 0) return null;
    const lookup = bound.lookup(holder.exports, name);
    if (lookup === null) return null;
    found = lookup;
  }
  const decls = bound.symbol(found).decls;
  const item = decls.length === 1 ? decls[0] : null;
  if (!(decls.length === 1 && item !== null && item.kind === DeclKind.EnumMember)) return null;
  const member = item.value;
  if (names.length !== 0 && !isDeclaredAround(hir, bound.symbol(root).decls, first)) return null;
  return bound.lastMadeEnumMember(member);
}

export function foldEnumMemberRead(self: Pinned<Folder>, read: ExprId): Folded | null {
  "use inline";
  if (self.enumMembers.values.length === 0) return null;
  const member = findEnumMember(self, read);
  if (member === null) return null;
  return foldReadOfEnumMember(self, read, member);
}

export function foldEnumMemberNamed(self: Pinned<Folder>, name: ExprId, symbol: SymbolId): Folded | null {
  "use inline";
  if (self.enumMembers.values.length === 0) return null;
  const member = findEnumMemberBelow(self, name, symbol, []);
  if (member === null) return null;
  return foldReadOfEnumMember(self, name, member);
}

function foldReadOfEnumMember(self: Pinned<Folder>, read: ExprId, member: EnumMemberId): Folded | null {
  const found = self.enumMembers.values.room[member];
  if (found === null) return null;
  if (isAssignmentTarget(self, read) || isDeleteOperand(self, read) || !isMemberVisitedBefore(self.hir, member, read)) return null;
  positionSetInsert(self.enumMembers.reads, read);
  if (found.needsMinifySyntax) {
    self.markFoldedByBuildAlone(read);
    self.markFoldedUnderMinifySyntaxIf(read, (given): boolean => true);
  }
  return Folded.new(valueFrom(found.value), Effects.LeftOutByBunRun);
}

export function isEnumMemberWrittenInPlace(self: Pinned<Folder>, e: ExprId): boolean {
  if (self.enumMembers.values.length === 0) return false;
  const hir = self.hir;
  let e2: ExprId = e;
  for (;;) {
    e2 = fileInSkipTypeAssertions(hir, e2);
    if (positionSetContains(self.enumMembers.reads, e2)) return true;
    const kind = hir.exprs[e2].kind;
    let inItsPlace: ExprId | null;
    switch (kind.kind) {
      case ExprKindTag.Cond: {
        const test = kind.test;
        const branches2 = fileInBranches(hir, kind.branches);
        const isTruthy = self.isTestTruthyInBunRun(test);
        const exprId = isTruthy !== null ? (isTruthy ? branches2.yes : branches2.no) : null;
        inItsPlace = exprId;
        break;
      }
      case ExprKindTag.Binary: {
        const { op, left, right } = kind;
        switch (op) {
          case BinOp.And: {
            const isTruthy = self.isTruthyInBunRun(left);
            inItsPlace = isTruthy !== null ? (isTruthy ? right : left) : null;
            break;
          }
          case BinOp.Or: {
            const isTruthy = self.isTruthyInBunRun(left);
            inItsPlace = isTruthy !== null ? (isTruthy ? left : right) : null;
            break;
          }
          case BinOp.Nullish: {
            const isNullish = self.isNullishInBunRun(left);
            inItsPlace = isNullish !== null ? (isNullish ? right : left) : null;
            break;
          }
          case BinOp.Comma:
            inItsPlace = right;
            break;
          default:
            inItsPlace = null;
        }
        break;
      }
      case ExprKindTag.Dot:
      case ExprKindTag.Index: {
        inItsPlace = self.writtenInPlace.get(e2);
        break;
      }
      default:
        inItsPlace = null;
    }
    if (inItsPlace !== null) e2 = inItsPlace;
    else return false;
  }
}

export function collectConstantsUnderMinifySyntax(self: Pinned<Folder>): Vec<u64> {
  const positionSet = pinned(newPositionSet(self.hir.exprs.length));
  self.holdsUnderMinifySyntax_3(folder => {
    const all = folder.foldedUnderMinifySyntax.all();
    for (let part = 0; part < all.length; part++) {
      const word = all[part];
      const iterator: Pinned<BitsOfWord> = new BitsOfWord(word);
      for (let next: usize | null = iterator.next(); next !== null; next = iterator.next()) {
        const index = part * 64 + next;
        if (!isEnumMemberWrittenInPlace(folder, index >>> 0)) positionSetInsert(positionSet, index);
      }
    }
  });
  return positionSet.moved();
}

export function noteConstantOfEnumMember(self: Pinned<Folder>, name: ExprId, initializer: ExprId): boolean {
  const effects = folderFolded(self, initializer).effects;
  const isBehindWhatIsLeftOut = effects === Effects.LeftOutUnderMinifySyntax || effects === Effects.LeftOutByBunRun;
  if (self.enumMembers.values.length === 0 || !isBehindWhatIsLeftOut) return false;
  if (self.holdsUnderMinifySyntax(it => isEnumMemberWrittenInPlace(it, initializer))) {
    positionSetInsert(self.enumMembers.reads, name);
    return true;
  }
  const members = self.enumMembers;
  const stack = pinned(vecOf<TreeNode>([{ kind: TreeNodeTag.Expr, value: initializer }]));
  while (stack.length > 0) {
    const node = stack.pop();
    if (node.kind === TreeNodeTag.Expr) {
      const part = node.value;
      if (positionSetContains(members.reads, part) || positionSetContains(members.readsOfResults, part)) {
        positionSetInsert(self.enumMembers.readsOfResults, name);
        return true;
      }
    }
    pushChildren(self.hir, node, stack);
  }
  return false;
}
