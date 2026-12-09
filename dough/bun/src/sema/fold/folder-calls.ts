"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, cut, startsWithText } from "../../../rust/bytes.ts";
import { usizeOfFloat } from "../../../rust/formatting.ts";
import { isAscii } from "../../../rust/highway.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, letters, subarray } from "dough";
import { containsChar, indexOf } from "../../bun-core/string/immutable.ts";
import "../../model/rustc-hash.ts";
import { type SemaAtom, charCodeAt, empty, join } from "../atom.ts";
import { symbolIdIsNone } from "../bind/index.ts";
import { BindingTag, equalsBinding } from "../bind/runtime.ts";
import { type Constant, ConstantKind, DecisionKind, MadeByCall, ThrownFoldError, sliceIn } from "../fold.ts";
import { type EvaluateValue, PrimitiveKind, ValueKind, valueFrom } from "./evaluate.ts";
import { findFeatureFlag } from "./feature-flags.ts";
import { Effects, FOLDED_UNKNOWN, Folded, conditionsInsert, decide, effectsCmp, folderFolded } from "./folder.ts";
import { isEnumMemberWrittenInPlace } from "./folder-enums.ts";
import { findConstInitializer, foldShortCircuit } from "./folder-names.ts";
import { collectAddends } from "./folder-operators.ts";
import { findKnownConstruction, knownConstructionIsLiteral } from "./known-constructors.ts";
import { nameOfJoin, nameOfReplace, nameOfSplit } from "./known-sets.ts";
import type { Folder } from "./known-to-bun-run.ts";
import { findSpecifier, startsAtOwnDirectory, startsWithWholePathMadeByCall } from "./string-affixes.ts";
import { type Call, Chain, type ExprId, ExprKindTag, type IdList, exprIdFrom } from "../hir.ts";
import { type DataValue, DataValueKind } from "../hir-from-data.ts";
import {
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../hir/expr-flags.ts";
import { ImportSpecifierKind } from "../import-sites.ts";
import { callSiteArguments, mayConstructWorker } from "../import-sites/call-sites.ts";

export function foldCall(self: Pinned<Folder>, e: ExprId, call: Call): Folded {
  const callee = fileInSkipTypeAssertions(self.hir, call.callee);
  if (call.chain === Chain.No && isFeatureCallee(self, callee) && !self.inputs.featuresAreUnknown) return foldFeatureCall(self, e);
  const findCode = (folder: Pinned<Folder>): number | null => findCharCodeInWrittenText(folder, call);
  const key = fileInMemberKey(self.hir, callee);
  if (key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === charCodeAt) {
    const code = self.holdsUnderMinifySyntax(findCode);
    if (code !== null) {
      if (findCode(self) === null) self.markFoldedUnderMinifySyntaxAlone(e);
      return decide(self, e, { kind: DecisionKind.Constant, value: { kind: ConstantKind.Number, value: code } });
    }
  }
  const calleeState = self.pathStates.get(call.callee);
  const isDropped = calleeState !== null && calleeState.isDropped;
  if (!(isDropped && calleeState !== null && self.inputs.isUserDefined(calleeState))) self.markFoldedByBuildAlone(e);
  if (isDropped) return decide(self, e, { kind: DecisionKind.Constant, value: { kind: ConstantKind.Undefined } });
  if (call.chain !== Chain.No) {
    const folded = foldShortCircuit(self, e, call.callee, call.chain);
    if (folded !== null) return folded;
  }
  const given = callSiteArguments(self.hir, self.bound, e);
  if (given !== null) recordSpecifier(self, given);
  const kind = self.hir.exprs[callee].kind;
  if (!(kind.kind === ExprKindTag.Dot && kind.chain === Chain.No)) return FOLDED_UNKNOWN;
  const { obj, name } = kind;
  if (call.chain !== Chain.No) return FOLDED_UNKNOWN;
  if (call.args.len === 1) {
    const pieces = splitWrittenText(self, call, obj, name);
    if (pieces !== null) return decide(self, e, { kind: DecisionKind.Data, value: pieces });
  }
  if (key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === join) {
    const joined = foldJoinOfConstants(self, call, key[0]);
    if (joined !== null) {
      const { value: x, effects: x2 } = joined;
      if (x.kind === ValueKind.Known && x2 === Effects.None) {
        const text = x.value;
        const text2 = self.evaluator.toConstant(text);
        return decide(self, e, { kind: DecisionKind.Constant, value: text2 });
      }
      return joined;
    }
  }
  if ((call.args.len as usize) !== 2) return FOLDED_UNKNOWN;
  return foldReplaceAtEndOfText(self, call, obj, name) ?? FOLDED_UNKNOWN;
}

function findCharCodeInWrittenText(self: Pinned<Folder>, call: Call): number | null {
  const hir = self.hir;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, call.callee)].kind;
  if (kind.kind !== ExprKindTag.Dot) return null;
  const obj = kind.obj;
  const range = call.args.range();
  const all = hir.ids;
  const [from, to] = range;
  let arguments_ = subarray(all, from, to);
  const left = arguments_;
  if (left.length > 0) arguments_ = subarray(left, 1);
  const leftIndex = left.length > 0 ? left[0] : null;
  const left2 = arguments_;
  if (left2.length > 0) arguments_ = subarray(left2, 1);
  if (!(leftIndex !== null && left2.length === 0)) return null;
  if (isEnumMemberWrittenInPlace(self, obj)) return null;
  const value = folderFolded(self, obj).value;
  let constant: Constant | null = null;
  if (value.kind === ValueKind.Known) {
    const value2 = value.value;
    if (self.isLiteralToBunRun(obj)) constant = self.evaluator.toConstant(value2);
  }
  if (constant === null) return null;
  const value2 = folderFolded(self, leftIndex).value;
  let constant2: Constant | null = null;
  if (value2.kind === ValueKind.Known) {
    const value = value2.value;
    if (self.isLiteralToBunRun(leftIndex)) constant2 = self.evaluator.toConstant(value);
  }
  if (constant2 === null) return null;
  if (!(constant.kind === ConstantKind.String && constant2.kind === ConstantKind.Number)) return null;
  const text = constant.value;
  const index = constant2.value;
  const isKeptInOnePiece = self.isKeptInOnePiece(obj, text);
  let firstPiece: SemaAtom;
  if (isKeptInOnePiece) {
    firstPiece = text;
  } else {
    const list = pinned(collectAddends(self, fileInSkipTypeAssertions(hir, obj)));
    const kind = hir.exprs[list.room[0]].kind;
    if (kind.kind === ExprKindTag.String && kind.value !== empty) firstPiece = kind.value;
    else return null;
  }
  const bytes = self.atoms.bytes(firstPiece);
  const isInside = index % 1 === 0 && index >= 0 && index < bytes.length;
  return isInside && isAscii(bytes) ? (bytes[usizeOfFloat(index)] as number) : null;
}

function foldJoinOfConstants(self: Pinned<Folder>, call: Call, list: ExprId): Folded | null {
  const hir = self.hir;
  if (nameOfJoin(self.inputs, self.atoms) !== join) return null;
  const range = call.args.range();
  const all = hir.ids;
  const [from, to] = range;
  let arguments_ = subarray(all, from, to);
  const comma = valueFrom({ kind: ConstantKind.String, value: self.atoms.intern(letters(",")) });
  const left = arguments_;
  if (left.length > 0) arguments_ = subarray(left, 1);
  let separator: Folded;
  if (left.length === 0) {
    separator = Folded.new(comma, Effects.None);
  } else {
    const given = folderFolded(self, left[0]);
    const x = given.value;
    switch (x.kind) {
      case ValueKind.Known: {
        const text = x.value;
        if (self.evaluator.isString(text)) {
          separator = given;
          break;
        }
        if (x.value.kind === PrimitiveKind.Constant && x.value.value.kind === ConstantKind.Undefined) {
          separator = Folded.new(comma, given.effects);
          break;
        }
        return null;
      }
      case ValueKind.Unknown:
        return null;
    }
  }
  const left2 = arguments_;
  if (left2.length > 0) arguments_ = subarray(left2, 1);
  if (left2.length > 0) return null;
  const listAsWritten = findListAsWritten(self, list);
  if (listAsWritten === null) return null;
  const [items, effectsOfList] = listAsWritten;
  const parts = pinned(vecOf([valueFrom({ kind: ConstantKind.String, value: empty })]));
  const itemsRange = items.range();
  const ids = hir.ids;
  const [itemsRangeFrom, itemsRangeTo] = itemsRange;
  const count = itemsRangeTo - itemsRangeFrom;
  for (let index = 0; index < count; index++) {
    const item = exprIdFrom(ids[itemsRangeFrom + index]);
    const value = folderFolded(self, item).value;
    if (value.kind !== ValueKind.Known) return null;
    const element = value.value;
    if (index > 0) parts.push(separator.value);
    if (!self.evaluator.isNullish(element)) parts.push({ kind: ValueKind.Known, value: element });
  }
  const folderEffects = separator.effects;
  const effects = effectsCmp(folderEffects, effectsOfList) < 0 ? folderEffects : effectsOfList;
  return Folded.new(self.evaluator.addAllVec(parts), effects);
}

function findListAsWritten(self: Pinned<Folder>, written: ExprId): [IdList<ExprId>, Effects] | null {
  const { hir, bound } = self;
  const effectsOfCasts = effectsOfCastsAround(self, written);
  const inner = fileInSkipTypeAssertions(hir, written);
  const kind = hir.exprs[inner].kind;
  if (kind.kind === ExprKindTag.Array) {
    const items = kind.value;
    const range = items.range();
    const all = hir.ids;
    const [from, to] = range;
    let best: Effects | null = null;
    let top: Effects | null = null;
    for (let i = from; i < to; i++) {
      const folderEffects = folderFolded(self, exprIdFrom(all[i])).effects;
      if (top === null || effectsCmp(folderEffects, top) < 0) {
        best = folderEffects;
        top = folderEffects;
      }
    }
    const folderEffects = best ?? Effects.None;
    return [items, effectsCmp(folderEffects, effectsOfCasts) < 0 ? folderEffects : effectsOfCasts];
  }
  const kind2 = hir.exprs[inner].kind;
  const binding = bound.binding(inner);
  if (!(kind2.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol)) return null;
  const holder = binding.value;
  const constInitializer = findConstInitializer(self, inner);
  if (constInitializer === null) return null;
  const list = fileInSkipTypeAssertions(hir, constInitializer);
  const kind3 = hir.exprs[list].kind;
  if (kind3.kind !== ExprKindTag.Array) return null;
  const items = kind3.value;
  const holders = self.listHolders;
  const join = (): SemaAtom | null => nameOfJoin(self.inputs, self.atoms);
  let holds: boolean = bound.isEvaluatedIdent(inner) && !bound.isStoreTarget(inner) && !bound.isVisibleToEval(holder);
  if (holds) {
    const range = items.range();
    const all = hir.ids;
    const [from, to] = range;
    let best: Effects | null = null;
    let top: Effects | null = null;
    for (let i = from; i < to; i++) {
      const folderEffects = folderFolded(self, exprIdFrom(all[i])).effects;
      if (top === null || effectsCmp(folderEffects, top) < 0) {
        best = folderEffects;
        top = folderEffects;
      }
    }
    holds = effectsCmp(best ?? Effects.None, Effects.TypeTest) >= 0;
  }
  const staysAsWritten =
    holds && !holders.isReachedWithoutMention(hir, bound, holder) && !holders.isHandedOn(hir, bound, join, given => false, holder);
  return staysAsWritten ? [items, effectsCmp(Effects.DeadZoneCheck, effectsOfCasts) < 0 ? Effects.DeadZoneCheck : effectsOfCasts] : null;
}

function effectsOfCastsAround(self: Pinned<Folder>, written: ExprId): Effects {
  let effects = Effects.None;
  for (;;) {
    const operand = fileInTypeAssertionOperand(self.hir, written);
    if (operand === null) break;
    if (!self.hir.isJs && self.hir.exprs[written].kind.kind === ExprKindTag.As) effects = Effects.TypeTest as Effects;
    written = operand;
  }
  return effects;
}

function splitWrittenText(self: Pinned<Folder>, call: Call, obj: ExprId, name: SemaAtom): DataValue | null {
  const range = call.args.range();
  const ids = self.hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom >= to) return null;
  const separator = exprIdFrom(ids[rangeFrom]);
  const text = writtenText(self, obj);
  if (text === null) return null;
  const separator2 = writtenText(self, separator);
  if (separator2 === null) return null;
  if (nameOfSplit(self.inputs, self.atoms) !== name) return null;
  if (separator2.length === 0 || !isUtf8(text) || !isUtf8(separator2)) return null;
  const pieces = pinned(new Vec<DataValue>());
  let rest = text;
  for (;;) {
    const found = indexOf(rest, separator2);
    if (found === null) break;
    pieces.push({ kind: DataValueKind.String, value: self.atoms.intern(cut(rest, 0, found)) });
    rest = cut(rest, found + separator2.length);
  }
  pieces.push({ kind: DataValueKind.String, value: self.atoms.intern(rest) });
  const list: DataValue = { kind: DataValueKind.Array, value: sliceIn<DataValue>(pieces.all()) };
  const box = boxed(list);
  return box.value;
}

function writtenText(self: Pinned<Folder>, e: ExprId): Bytes | null {
  const kind = self.hir.exprs[fileInSkipTypeAssertions(self.hir, e)].kind;
  if (kind.kind === ExprKindTag.String) {
    const text = kind.value;
    return self.atoms.bytes(text);
  }
  return null;
}

function foldReplaceAtEndOfText(self: Pinned<Folder>, call: Call, obj: ExprId, name: SemaAtom): Folded | null {
  const hir = self.hir;
  const range = call.args.range();
  const all = hir.ids;
  const [from, to] = range;
  let arguments_ = subarray(all, from, to);
  const left = arguments_;
  if (left.length > 0) arguments_ = subarray(left, 1);
  if (left.length === 0) return null;
  const leftPattern = left[0];
  const left2 = arguments_;
  if (left2.length > 0) arguments_ = subarray(left2, 1);
  if (left2.length === 0) return null;
  const replacement = left2[0];
  const kind = hir.exprs[leftPattern].kind;
  if (kind.kind !== ExprKindTag.Regex) return null;
  const { pattern, flags } = kind;
  const left3 = arguments_;
  if (left3.length > 0) arguments_ = subarray(left3, 1);
  if (left3.length > 0 || self.atoms.bytes(flags).length !== 0) return null;
  const text = foldedText(self, obj);
  if (text === null) return null;
  const replacement2 = foldedText(self, replacement);
  if (replacement2 === null) return null;
  if (nameOfReplace(self.inputs, self.atoms) !== name) return null;
  const inserted = pinned(new Buf());
  if (replacement2.kind !== ValueKind.Known) return null;
  const primitive = replacement2.value;
  self.evaluator.pushText(inserted, primitive);
  if (containsChar(inserted.bytes(), ch("$"))) return null;
  const bytes = self.atoms.bytes(pattern);
  let parts: [EvaluateValue, EvaluateValue];
  if (bytes.length === 1 && bytes[0] === ch("^")) parts = [replacement2, text];
  else if (bytes.length === 1 && bytes[0] === ch("$")) parts = [text, replacement2];
  else return null;
  return Folded.new(self.evaluator.addAll(parts), Effects.None);
}

function foldedText(self: Pinned<Folder>, e: ExprId): EvaluateValue | null {
  const folded = folderFolded(self, e);
  const { value: x, effects: x2 } = folded;
  if (x.kind === ValueKind.Known && x2 === Effects.None) {
    const primitive = x.value;
    if (self.evaluator.isString(primitive)) return folded.value;
  }
  return null;
}

export function foldImportCall(self: Pinned<Folder>, args: IdList<ExprId>): Folded {
  "use inline";
  recordSpecifier(self, args);
  return FOLDED_UNKNOWN;
}

export function foldConstruction(self: Pinned<Folder>, e: ExprId, call: Call): Folded {
  const hir = self.hir;
  const knownConstruction = findKnownConstruction(self, call);
  if (knownConstruction !== null && knownConstructionIsLiteral(knownConstruction)) {
    conditionsInsert(self.conditions, e, true);
    self.markFoldedUnderMinifySyntaxAlone(e);
  }
  const range = call.args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom < to) {
    const argument = exprIdFrom(ids[rangeFrom]);
    if (hir.exprs[argument].kind.kind !== ExprKindTag.String && mayConstructWorker(hir, self.bound, call.callee)) {
      const specifier = findSpecifier(self, argument);
      if (specifier.kind === ImportSpecifierKind.Constant) {
        const url = specifier.value;
        if (startsWithText(self.atoms.bytes(url), "data:")) self.specifiers.push([argument, specifier]);
      }
    }
  }
  return FOLDED_UNKNOWN;
}

function isFeatureCallee(self: Pinned<Folder>, callee: ExprId): boolean {
  if (symbolIdIsNone(self.featureSymbol)) return false;
  return (
    self.hir.exprs[callee].kind.kind === ExprKindTag.Ident &&
    equalsBinding(self.bound.binding(callee), { kind: BindingTag.Symbol, value: self.featureSymbol })
  );
}

function foldFeatureCall(self: Pinned<Folder>, e: ExprId): Folded {
  const flag = findFeatureFlag(self.hir, self.bound, self.atoms, e);
  let isEnabled: boolean;
  if (!(flag instanceof ThrownFoldError)) {
    isEnabled = self.inputs.hasFeature(flag);
  } else {
    const error = flag.error;
    self.callErrors.push([e, error]);
    isEnabled = false;
  }
  return decide(self, e, { kind: DecisionKind.Constant, value: { kind: ConstantKind.Boolean, value: isEnabled } });
}

function recordSpecifier(self: Pinned<Folder>, args: IdList<ExprId>): void {
  const range = args.range();
  const ids = self.hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom >= to) return;
  const argument = exprIdFrom(ids[rangeFrom]);
  if (self.hir.exprs[argument].kind.kind === ExprKindTag.String) return;
  self.hasFollowedPathCall = false;
  const specifier = findSpecifier(self, argument);
  const madeByCall: MadeByCall | null = startsWithWholePathMadeByCall(self, argument)
    ? MadeByCall.WholePath
    : self.hasFollowedPathCall
      ? MadeByCall.Part
      : null;
  if (madeByCall !== null) self.namesMadeByCalls.push([argument, madeByCall]);
  switch (specifier.kind) {
    case ImportSpecifierKind.Constant:
      if (self.hasFollowedPathCall) {
        self.pathsMadeByCalls.push(argument);
        break;
      }
      break;
    case ImportSpecifierKind.Pattern:
      break;
    case ImportSpecifierKind.OneOf:
    case ImportSpecifierKind.Unknown:
      return;
  }
  self.specifiers.push([argument, specifier]);
  if (startsAtOwnDirectory(self, argument)) self.pathsFromOwnDirectory.push(argument);
}
