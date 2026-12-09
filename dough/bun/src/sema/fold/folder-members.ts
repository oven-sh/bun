"use on demand";
"use among threads";
import { cut } from "../../../rust/bytes.ts";
import { numberFract, usizeOfFloat } from "../../../rust/formatting.ts";
import { isAscii } from "../../../rust/highway.ts";
import { checkedAddUsize } from "../../../rust/integers.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { wtf8LenUtf16 } from "../../bun-core/string/immutable/wtf8-text.ts";
import "../../model/rustc-hash.ts";
import { __proto__, length as atomLength } from "../atom.ts";
import { type Constant, ConstantKind } from "../fold.ts";
import { ValueKind, valueFrom } from "./evaluate.ts";
import { Effects, FOLDED_UNKNOWN, Folded, copyCondition, effectsCmp, folderFolded } from "./folder.ts";
import { isAssignmentTarget, isConstantReadBehindItsDeclaration, isDeleteOperand } from "./folder-names.ts";
import type { Folder } from "./known-to-bun-run.ts";
import { isRemovedIfUnusedByBunRun } from "./removed-by-bun-run.ts";
import {
  Chain,
  type ExprId,
  ExprKindTag,
  type IdList,
  NameKind,
  type PropId,
  PropKeyKind,
  PropKind,
  type Span,
  equalsPropKey,
  exprIdFrom,
  fileInIdAt,
} from "../hir.ts";
import { type MemberKey, MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions } from "../hir/expr-flags.ts";
import { positionSetInsert } from "../util.ts";

export function foldReadOutOfLiteral(self: Pinned<Folder>, access: ExprId, chain: Chain): Folded {
  const hir = self.hir;
  const exprId = fileInMemberKey(hir, access);
  if (exprId === null) return FOLDED_UNKNOWN;
  const [object, key] = exprId;
  const written = findWrittenInPlace(self, object);
  const kind = hir.exprs[written].kind;
  const isSpelledOut =
    kind.kind === ExprKindTag.Array || kind.kind === ExprKindTag.Object || folderFolded(self, object).value.kind === ValueKind.Known;
  const isRead = isSpelledOut && chain !== Chain.Continue && !isAssignmentTarget(self, access) && !isDeleteOperand(self, access);
  if (!isRead) return FOLDED_UNKNOWN;
  const kind2 = hir.exprs[written].kind;
  if (kind2.kind === ExprKindTag.Array) return foldItemRead(self, access, written, kind2.value, key);
  if (kind2.kind === ExprKindTag.Object) {
    const properties = kind2.value;
    return foldOnlyPropertyRead(self, access, properties, key);
  }
  return foldMemberOfText(self, access, object, key);
}

function findWrittenInPlace(self: Pinned<Folder>, e: ExprId): ExprId {
  const e2 = fileInSkipTypeAssertions(self.hir, e);
  return self.writtenInPlace.getOr(e2, e2);
}

function findIndex(self: Pinned<Folder>, key: MemberKey): [usize, ExprId] | null {
  if (key.kind !== MemberKeyKind.Computed) return null;
  const index = key.value;
  const value = folderFolded(self, index).value;
  if (value.kind !== ValueKind.Known) return null;
  const value2 = value.value;
  const constant = self.evaluator.toConstant(value2);
  if (constant.kind === ConstantKind.Number) {
    const number = constant.value;
    if (number >= 0 && numberFract(+number) === 0) return [usizeOfFloat(number), index];
  }
  return null;
}

function foldItemRead(self: Pinned<Folder>, access: ExprId, list: ExprId, items: IdList<ExprId>, key: MemberKey): Folded {
  const hir = self.hir;
  const exprId = findIndex(self, key);
  if (exprId === null) return FOLDED_UNKNOWN;
  const [position, index] = exprId;
  let holds: boolean = position < items.len;
  if (holds) {
    const range = items.range();
    const all = hir.ids;
    const [from, to] = range;
    holds = !anyFrom(from, to, i => {
      const item = exprIdFrom(all[i]);
      return hir.exprs[item].kind.kind === ExprKindTag.Spread;
    });
  }
  const isReplaced = holds && (items.len === 1 || isRemovedIfUnusedByBunRun(self, list));
  if (isReplaced) return putInPlace(self, access, fileInIdAt(hir, items, position), index);
  return FOLDED_UNKNOWN;
}

function foldOnlyPropertyRead(self: Pinned<Folder>, access: ExprId, properties: Span<PropId>, key: MemberKey): Folded {
  const len = properties.len;
  if (!(key.kind === MemberKeyKind.Name && len === 1)) return FOLDED_UNKNOWN;
  const name = key.value;
  const property = self.hir.props[properties.at(0)];
  const holds =
    property.kind === PropKind.Init && (property.nameKind === NameKind.Identifier || property.nameKind === NameKind.StringLiteral);
  const isReplaced = holds && equalsPropKey(property.key, { kind: PropKeyKind.Name, value: name }) && name !== __proto__;
  if (isReplaced) return putInPlace(self, access, property.value, null);
  return FOLDED_UNKNOWN;
}

function putInPlace(self: Pinned<Folder>, access: ExprId, part: ExprId, index: ExprId | null): Folded {
  const hir = self.hir;
  const folded =
    hir.exprs[part].kind.kind === ExprKindTag.Missing ? Folded.constant({ kind: ConstantKind.Undefined }) : folderFolded(self, part);
  const written = findWrittenInPlace(self, part);
  const kind = hir.exprs[written].kind;
  const isLiteral = kind.kind === ExprKindTag.Array || kind.kind === ExprKindTag.Object;
  if (!isLiteral && folded.value.kind === ValueKind.Unknown) return FOLDED_UNKNOWN;
  self.writtenInPlace.insert(access, written);
  copyCondition(self, access, part);
  noteWhoWritesInPlace(self, access, part, index);
  noteConditionToldInPlace(self, access, part, index);
  const effectsOfIndex = index !== null ? folderFolded(self, index).effects : Effects.None;
  const other = folded.effects;
  return Folded.new(folded.value, effectsCmp(effectsOfIndex, other) < 0 ? effectsOfIndex : other);
}

function noteWhoWritesInPlace(self: Pinned<Folder>, access: ExprId, part: ExprId, index: ExprId | null): void {
  const isWrittenInPlace = (folder: Pinned<Folder>): boolean =>
    folder.minifiesSyntax() && folder.isFoldedByBunRun(part) && (index === null || folder.isFoldedByBunRun(index));
  if (!isWrittenInPlace(self)) {
    self.markFoldedByBuildAlone(access);
    self.markFoldedUnderMinifySyntaxIf(access, isWrittenInPlace);
  }
}

function noteConditionToldInPlace(self: Pinned<Folder>, access: ExprId, part: ExprId, index: ExprId | null): void {
  const tellsCondition = (folder: Pinned<Folder>): boolean =>
    folder.minifiesSyntax() &&
    !folder.isFoldedByBunRun(part) &&
    folder.isTruthyInBunRun(part) !== null &&
    (index === null || folder.isFoldedByBunRun(index));
  if (tellsCondition(self)) {
    positionSetInsert(self.conditionsToldByShape, access);
    return;
  }
  if (self.holdsUnderMinifySyntax(tellsCondition)) positionSetInsert(self.conditionsToldUnderMinifySyntax, access);
}

function foldMemberOfText(self: Pinned<Folder>, access: ExprId, object: ExprId, key: MemberKey): Folded {
  const atoms = self.atoms;
  const objectFolded = folderFolded(self, object);
  if (objectFolded.value.kind !== ValueKind.Known) return FOLDED_UNKNOWN;
  const value = objectFolded.value.value;
  const effects = objectFolded.effects;
  const effects2 = effects === Effects.DeadZoneCheck && isConstantReadBehindItsDeclaration(self, object) ? Effects.None : effects;
  const constant = self.evaluator.toConstant(value);
  if (constant.kind !== ConstantKind.String) return FOLDED_UNKNOWN;
  const text = constant.value;
  const bytes = atoms.bytes(text);
  const isAscii2 = isAscii(bytes);
  const isInOnePiece = self.isKeptInOnePiece(object, text);
  let member: Constant;
  let index: u32 | null;
  if (key.kind === MemberKeyKind.Name && key.value === atomLength && (isAscii2 || isInOnePiece)) {
    const length = wtf8LenUtf16(bytes);
    member = { kind: ConstantKind.Number, value: length };
    index = null;
  } else if (key.kind === MemberKeyKind.Computed && isAscii2 && isInOnePiece) {
    const exprId = findIndex(self, key);
    let found: [Constant, ExprId | null] | null;
    if (exprId !== null) {
      const f = ([position, index]: [usize, ExprId]): [Constant, ExprId | null] | null => {
        const addUsize = checkedAddUsize(position, 1);
        if (addUsize === null) return null;
        if (!(position <= addUsize && addUsize <= bytes.length)) return null;
        const character = cut(bytes, position, addUsize);
        return [{ kind: ConstantKind.String, value: atoms.intern(character) }, index];
      };
      found = f(exprId);
    } else {
      found = null;
    }
    if (found !== null) {
      member = found[0];
      index = found[1];
    } else {
      return FOLDED_UNKNOWN;
    }
  } else {
    return FOLDED_UNKNOWN;
  }
  noteWhoWritesInPlace(self, access, object, index);
  const effectsOfIndex = index !== null ? folderFolded(self, index).effects : Effects.None;
  return Folded.new(valueFrom(member), effectsCmp(effectsOfIndex, effects2) < 0 ? effectsOfIndex : effects2);
}
