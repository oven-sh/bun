"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, endsWithText, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { USIZE_MAX, holdsFor } from "../../../rust/core.ts";
import { lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { Vec, mappedList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { containsChar, immutableLastIndexOfChar, split } from "../../bun-core/string/immutable.ts";
import { pushWtf8 } from "../../bun-core/string/immutable/wtf8-text.ts";
import { RSplit, Split } from "../../model/core/slice/iter.ts";
import "../../model/rustc-hash.ts";
import type { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { KNOWN_default, type SemaAtom, global, globalThis, join, meta_dir, meta_dirname, node_path, path, resolve } from "../atom.ts";
import { type BoundInInArena, DeclKind, type OfSymbolId, type SymbolId, symbolIdIsNone } from "../bind/index.ts";
import { BindingInitializerKind, BindingTag, CommonJsVariable, equalsBinding } from "../bind/runtime.ts";
import { type Constant, ConstantKind } from "../fold.ts";
import { type EvaluateValue, type Primitive, PrimitiveKind, ValueKind } from "./evaluate.ts";
import { folderFolded } from "./folder.ts";
import { findLoaderName, isReplacedByDefine } from "./folder-commonjs.ts";
import { findConstInitializer, hasStaticLookup } from "./folder-names.ts";
import { collectAddends } from "./folder-operators.ts";
import type { Folder } from "./known-to-bun-run.ts";
import {
  BinOp,
  type Call,
  Chain,
  type ExprId,
  ExprKindTag,
  FnBodyKind,
  type FnId,
  type IdList,
  OfExprId,
  type PropId,
  PropKeyKind,
  PropKind,
  StmtKindTag,
  atomFrom,
  equalsPropKey,
  exprIdCmp,
  exprIdFrom,
  exprIdIsSome,
  fileInBranches,
  fileInIdAt,
  fileInTemplateTexts,
  paramIdFrom,
  propIdFrom,
} from "../hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../hir/expr-flags.ts";
import { fileInRuntimePropertyKey } from "../hir/runtime-syntax.ts";
import { ImportSiteKindTag, type ImportSpecifier, ImportSpecifierKind } from "../import-sites.ts";
import { callSiteArguments, callSiteKind, isProcess } from "../import-sites/call-sites.ts";
import { ENCODERS } from "../import-sites/encoders.ts";
import { findImportedExport, namesOwnFile, settledSymbol } from "../import-sites/made-requires.ts";
import type { FileInInArena } from "../node.ts";

const enum PartKind {
  Known,
  Expr,
  LastPathSegment,
  Unknown,
}
type Part =
  | { readonly kind: PartKind.Known; readonly value: Primitive }
  | { readonly kind: PartKind.Expr; readonly value: ExprId }
  | { readonly kind: PartKind.LastPathSegment; readonly value: ExprId }
  | { readonly kind: PartKind.Unknown };

const enum ExpansionKind {
  Known,
  Parts,
  Alternatives,
  OwnDirectory,
  Unknown,
}
type Expansion =
  | { readonly kind: ExpansionKind.Known; readonly value: Primitive }
  | { readonly kind: ExpansionKind.Parts; readonly value: Pinned<Vec<Part>> }
  | { readonly kind: ExpansionKind.Alternatives; readonly value: Pinned<Vec<ExprId>> }
  | { readonly kind: ExpansionKind.OwnDirectory }
  | { readonly kind: ExpansionKind.Unknown };

const enum Nesting {
  Outermost,
  InAlternative,
}

class Affix implements Value {
  constructor(
    readonly text: Pinned<Buf>,
    readonly isWholeValue: boolean,
    readonly startsAtOwnDirectory: boolean,
  ) {}
}

class SharedPrefix implements Value {
  constructor(
    readonly text: Inline<Pinned<Buf>>,
    public shortestWholeValue: usize | null,
  ) {}

  moved(): SharedPrefix {
    return new SharedPrefix(this.text.moved(), this.shortestWholeValue);
  }
}

export function findSpecifier(self: Pinned<Folder>, argument: ExprId): ImportSpecifier {
  const value = folderFolded(self, argument).value;
  if (value.kind === ValueKind.Known) {
    const value2 = value.value;
    const constant = self.evaluator.toConstant(value2);
    if (constant.kind === ConstantKind.String) {
      const text = constant.value;
      return { kind: ImportSpecifierKind.Constant, value: text };
    }
    return { kind: ImportSpecifierKind.Unknown };
  }
  const prefix = collectPrefix(self, argument, Nesting.Outermost);
  if (prefix.isWholeValue) return { kind: ImportSpecifierKind.Constant, value: self.atoms.intern(prefix.text.bytes()) };
  const remainingBytes = self.evaluator.maxStringBytes - prefix.text.length;
  const suffix = collectSuffix(self, argument, remainingBytes, Nesting.Outermost);
  trimLeadSurrogateAtEnd(prefix.text);
  trimTrailSurrogateAtStart(suffix.text);
  if (prefix.text.length === 0 && suffix.text.length === 0) return { kind: ImportSpecifierKind.Unknown };
  return {
    kind: ImportSpecifierKind.Pattern,
    prefix: self.atoms.intern(prefix.text.bytes()),
    suffix: self.atoms.intern(suffix.text.bytes()),
  };
}

export function startsAtOwnDirectory(self: Pinned<Folder>, argument: ExprId): boolean {
  return collectPrefix(self, argument, Nesting.Outermost).startsAtOwnDirectory;
}

export function notePathWrittenFromOwnDirectory(self: Pinned<Folder>, e: ExprId, end: SemaAtom): void {
  if (!endsInNameWithExtension(self.atoms.bytes(end))) return;
  const path = collectPrefix(self, e, Nesting.Outermost);
  if (path.isWholeValue && path.startsAtOwnDirectory) {
    const path2 = self.atoms.intern(path.text.bytes());
    self.pathsWrittenFromOwnDirectory.push([e, path2]);
  }
}

export function startsWithWholePathMadeByCall(self: Pinned<Folder>, argument: ExprId): boolean {
  const hir = self.hir;
  let start: ExprId = argument;
  let isJoined: boolean = false;
  for (;;) {
    start = fileInSkipTypeAssertions(hir, start);
    const kind = hir.exprs[start].kind;
    let firstPart: ExprId | null;
    switch (kind.kind) {
      case ExprKindTag.Ident:
        if (namesOwnDirectory(self, start)) return isJoined;
        firstPart = findConstInitializer(self, start);
        break;
      case ExprKindTag.Dot:
        if (namesOwnDirectory(self, start)) return isJoined;
        firstPart = null;
        break;
      case ExprKindTag.Template: {
        const exprs = kind.exprs;
        fileInTemplateTexts(hir, exprs);
        const range = fileInTemplateTexts(hir, exprs).range();
        const ids = hir.ids;
        const [rangeFrom, to] = range;
        const firstText = rangeFrom < to ? atomFrom(ids[rangeFrom]) : null;
        const isFirst = firstText === null || self.atoms.bytes(firstText).length === 0;
        const exprsRange = exprs.range();
        const ids2 = hir.ids;
        const [exprsRangeFrom, exprsRangeTo] = exprsRange;
        firstPart = exprsRangeFrom < exprsRangeTo && isFirst ? exprIdFrom(ids2[exprsRangeFrom]) : null;
        break;
      }
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Add) {
          const list = pinned(collectAddends(self, start));
          firstPart = list.length > 0 ? list.room[0] : null;
          break;
        }
        firstPart = null;
        break;
      case ExprKindTag.Call: {
        const call = kind.value;
        if (isDirnameOfOwnFile(self, hir.calls[call]) || asksForWorkingDirectory(self, hir.calls[call])) return true;
        const call2 = kind.value;
        const function_ = findPathJoiningCall(self, hir.calls[call2]);
        if (function_ !== null && function_ === resolve) return true;
        if (function_ !== null) {
          isJoined = true;
          const list = hir.calls[call2].args;
          const range = hir.calls[call2].args.range();
          const ids = hir.ids;
          const [rangeFrom, to] = range;
          firstPart = rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
        } else {
          firstPart = null;
        }
        break;
      }
      default:
        firstPart = null;
    }
    if (firstPart === null) return false;
    start = firstPart;
  }
}

function asksForWorkingDirectory(self: Pinned<Folder>, call: Call): boolean {
  const { hir, bound } = self;
  if (!(call.chain === Chain.No && call.args.len === 0)) return false;
  const key = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, call.callee));
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    if (isText(self.atoms.bytes(name), "cwd") && isProcess(hir, bound, object, [globalThis, global])) return true;
  }
  return false;
}

function expand(self: Pinned<Folder>, e: ExprId): Expansion {
  const hir = self.hir;
  const e2 = fileInSkipTypeAssertions(hir, e);
  const value = folderFolded(self, e2).value;
  if (value.kind === ValueKind.Known) return { kind: ExpansionKind.Known, value: value.value };
  const kind = hir.exprs[e2].kind;
  switch (kind.kind) {
    case ExprKindTag.Template:
      return expandTemplate(self, kind.exprs);
    case ExprKindTag.Binary:
      if (kind.op === BinOp.Add) return expandAddition(self, e2);
      break;
    case ExprKindTag.Ident: {
      if (namesOwnDirectory(self, e2)) return { kind: ExpansionKind.OwnDirectory };
      const initializer = findConstInitializer(self, e2);
      if (initializer !== null) {
        const kind = hir.exprs[fileInSkipTypeAssertions(hir, initializer)].kind;
        if (kind.kind === ExprKindTag.Call) {
          const call = kind.value;
          if (isDirnameOfOwnFile(self, hir.calls[call])) return { kind: ExpansionKind.OwnDirectory };
        }
        return { kind: ExpansionKind.Parts, value: pinned(vecOf([{ kind: PartKind.Expr, value: initializer }])) };
      }
      return { kind: ExpansionKind.Unknown };
    }
    case ExprKindTag.Dot:
      if (namesOwnDirectory(self, e2)) return { kind: ExpansionKind.OwnDirectory };
      break;
    case ExprKindTag.Call: {
      const call = kind.value;
      if (isDirnameOfOwnFile(self, hir.calls[call])) return { kind: ExpansionKind.OwnDirectory };
      const call2 = kind.value;
      return expandCall(self, hir.calls[call2]);
    }
    case ExprKindTag.Cond:
      return { kind: ExpansionKind.Alternatives, value: collectAlternatives(self, e2) };
  }
  return { kind: ExpansionKind.Unknown };
}

function namesOwnDirectory(self: Pinned<Folder>, e: ExprId): boolean {
  const hir = self.hir;
  const key = fileInMemberKey(hir, e);
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, object)].kind;
    const holds =
      kind.kind === ExprKindTag.ImportMeta &&
      (name === meta_dir || name === meta_dirname) &&
      holdsFor(hir.exprs[e].kind, kind => kind.kind === ExprKindTag.Dot && kind.chain === Chain.No);
    return holds && !isReplacedByDefine(self, e) && !self.bound.importMetaMayBeModified();
  }
  if (key !== null) return false;
  return findLoaderName(self, e) === CommonJsVariable.Dirname;
}

function isDirnameOfOwnFile(self: Pinned<Folder>, call: Call): boolean {
  const { hir, bound } = self;
  const function_ = findExportOfModule(hir, bound, call.callee, given => null, isPathSpecifier);
  return (
    call.chain === Chain.No && call.args.len === 1 && function_ === meta_dirname && namesOwnFile(hir, bound, fileInIdAt(hir, call.args, 0))
  );
}

function collectAlternatives(self: Pinned<Folder>, conditional: ExprId): Vec<ExprId> {
  const hir = self.hir;
  const alternatives = pinned(new Vec<u32>());
  const stack = pinned(vecOf<u32>([conditional]));
  while (stack.length > 0) {
    const e = stack.pop();
    const e2 = fileInSkipTypeAssertions(hir, e);
    const kind = hir.exprs[e2].kind;
    if (kind.kind === ExprKindTag.Cond) {
      const branches2 = fileInBranches(hir, kind.branches);
      const yes = branches2.yes;
      stack.pushAll(branches2.no, yes);
    } else {
      alternatives.push(e2);
    }
  }
  return alternatives.moved();
}

function expandTemplate(self: Pinned<Folder>, exprs: IdList<ExprId>): Expansion {
  const hir = self.hir;
  const range = fileInTemplateTexts(hir, exprs).range();
  const all = hir.ids;
  const [from, to] = range;
  const vec: Pinned<Vec<SemaAtom>> = new Vec<u32>();
  vec.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) vec.push(atomFrom(all[i]));
  let left = vec.all();
  const parts = pinned(roomy<Part>(2 * exprs.len + 1));
  let found: Part | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    found = { kind: PartKind.Known, value: { kind: PrimitiveKind.Constant, value: { kind: ConstantKind.String, value: left2[0] } } };
    break;
  }
  if (found !== null) parts.push(found);
  const exprsRange = exprs.range();
  const ids = hir.ids;
  const [exprsRangeFrom, exprsRangeTo] = exprsRange;
  let count = 0;
  while (count < exprsRangeTo - exprsRangeFrom) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const i = left2[0];
    const text: Part = {
      kind: PartKind.Known,
      value: { kind: PrimitiveKind.Constant, value: { kind: ConstantKind.String, value: i } },
    };
    const i2 = count++;
    const substitution = exprIdFrom(ids[exprsRangeFrom + i2]);
    parts.push({ kind: PartKind.Expr, value: substitution });
    parts.push(text);
  }
  return { kind: ExpansionKind.Parts, value: parts };
}

function expandAddition(self: Pinned<Folder>, outermost: ExprId): Expansion {
  const addends = pinned(collectAddends(self, outermost));
  const all = addends.all();
  const firstString = positionFrom(0, all.length, i => isSurelyString(self, all[i]));
  if (firstString === null) return { kind: ExpansionKind.Unknown };
  const leadingAddends = subarray(addends.room, 0, firstString);
  const concatenatedAddends = subarray(addends.room, firstString, addends.length);
  const parts = pinned(roomy<Part>(concatenatedAddends.length + 1));
  if (leadingAddends.length !== 0) {
    const list = mappedList<ExprId, EvaluateValue>(leadingAddends, item => folderFolded(self, item).value);
    const addAllWithin = self.evaluator.addAllWithin(self.evaluator.maxStringBytes, list.all());
    const part: Part =
      addAllWithin.kind === ValueKind.Known ? { kind: PartKind.Known, value: addAllWithin.value } : { kind: PartKind.Unknown };
    parts.push(part);
  }
  for (const concatenatedAddend of concatenatedAddends) parts.push({ kind: PartKind.Expr, value: concatenatedAddend });
  return { kind: ExpansionKind.Parts, value: parts };
}

function expandEncodedText(self: Pinned<Folder>, call: Call): Expansion | null {
  const hir = self.hir;
  const callee = fileInSkipTypeAssertions(hir, call.callee);
  const kind = hir.exprs[callee].kind;
  if (kind.kind !== ExprKindTag.Ident) return null;
  const name = kind.value;
  let found: [Bytes, (a: Bytes) => Pinned<Buf> | null] | null = null;
  for (const item of [ENCODERS[0], ENCODERS[1]] as const) {
    const all = self.atoms.bytes(name);
    if (isSame(item[0], all)) {
      found = item;
      break;
    }
  }
  const result: [Bytes, (a: Bytes) => Pinned<Buf> | null] | null = found;
  if (result === null) return null;
  const encode = result[1];
  const isGlobal = self.bound.binding(callee).kind === BindingTag.Free && hasStaticLookup(self, callee);
  if (!isGlobal || call.chain !== Chain.No) return null;
  const range = call.args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom >= to) return null;
  const text = collectPrefix(self, exprIdFrom(ids[rangeFrom]), Nesting.InAlternative);
  if (!text.isWholeValue) return null;
  const buf = encode(text.text.bytes());
  if (buf === null) return null;
  const encoded: Constant = { kind: ConstantKind.String, value: self.atoms.intern(buf.bytes()) };
  self.hasFollowedPathCall = true;
  return { kind: ExpansionKind.Known, value: { kind: PrimitiveKind.Constant, value: encoded } };
}

function expandCall(self: Pinned<Folder>, call: Call): Expansion {
  const encoded = expandEncodedText(self, call);
  if (encoded !== null) return encoded;
  const range = call.args.range();
  const ids = self.hir.ids;
  const [rangeFrom, to] = range;
  const lastArgument = rangeFrom < to ? exprIdFrom(ids[to - 1 - 0]) : null;
  const function_ = findPathJoiningCall(self, call);
  if (lastArgument !== null && function_ !== null) {
    const fromOwnDirectory = expandPathFromOwnDirectory(self, call, function_);
    if (fromOwnDirectory !== null) self.hasFollowedPathCall = true;
    return (
      fromOwnDirectory ?? {
        kind: ExpansionKind.Parts,
        value: pinned(vecOf([{ kind: PartKind.Unknown }, { kind: PartKind.LastPathSegment, value: lastArgument }])),
      }
    );
  }
  return { kind: ExpansionKind.Unknown };
}

function expandPathFromOwnDirectory(self: Pinned<Folder>, call: Call, function_: SemaAtom): Expansion | null {
  const isJoin = function_ === join;
  const range = call.args.range();
  const all = self.hir.ids;
  const [from, to] = range;
  let arguments_ = subarray(all, from, to);
  const left = arguments_;
  if (left.length > 0) arguments_ = subarray(left, 1);
  if (left.length === 0) return null;
  const first = left[0];
  if (expand(self, first).kind !== ExpansionKind.OwnDirectory) return null;
  const path = pinned(PathBelowFolder.default());
  let computed: ExprId | null = null;
  for (;;) {
    const left = arguments_;
    if (left.length === 0) break;
    arguments_ = subarray(left, 1);
    const argument = left[0];
    const value = folderFolded(self, argument).value;
    if (value.kind !== ValueKind.Known) {
      computed = argument as u32 | null;
      break;
    }
    const value2 = value.value;
    if (!self.evaluator.isString(value2)) return null;
    const text = pinned(new Buf());
    self.evaluator.pushText(text, value2);
    if (path.push(text.bytes(), isJoin) === null) return null;
  }
  if (computed !== null) {
    if (path.leavesFolder()) return null;
    const left = arguments_;
    if (left.length > 0) arguments_ = subarray(left, 1);
    if (left.length > 0) return null;
  }
  const written = pinned(path.write(new PathEnd(isJoin, computed !== null)));
  const written2: Constant = { kind: ConstantKind.String, value: self.atoms.intern(written.bytes()) };
  const parts = pinned(
    vecOf<Part>([
      { kind: PartKind.Expr, value: first },
      { kind: PartKind.Known, value: { kind: PrimitiveKind.Constant, value: written2 } },
    ]),
  );
  if (computed !== null) parts.push({ kind: PartKind.Expr, value: computed });
  return { kind: ExpansionKind.Parts, value: parts };
}

function isSurelyString(self: Pinned<Folder>, e: ExprId): boolean {
  const hir = self.hir;
  const visitedInitializers = pinned(HashSet.default2<ExprId, typeof OfExprId>(OfExprId));
  const stack = pinned(vecOf<u32>([e]));
  while (stack.length > 0) {
    const candidate = stack.pop();
    const candidate2 = fileInSkipTypeAssertions(hir, candidate);
    const value = folderFolded(self, candidate2).value;
    if (value.kind === ValueKind.Known) {
      const value2 = value.value;
      if (self.evaluator.isString(value2)) return true;
      continue;
    }
    const kind = hir.exprs[candidate2].kind;
    switch (kind.kind) {
      case ExprKindTag.Template:
        return true;
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Add) {
          stack.pushAll(kind.left, kind.right);
          break;
        }
        break;
      case ExprKindTag.Ident: {
        if (namesOwnDirectory(self, candidate2)) return true;
        const initializer = findConstInitializer(self, candidate2);
        if (initializer !== null && visitedInitializers.insert(initializer)) stack.push(initializer);
        break;
      }
      case ExprKindTag.Dot:
        if (namesOwnDirectory(self, candidate2)) return true;
        break;
      case ExprKindTag.Call: {
        const call = kind.value;
        if (findPathJoiningCall(self, hir.calls[call]) !== null) return true;
        break;
      }
      case ExprKindTag.Missing:
      case ExprKindTag.PrivateIdentifier:
      case ExprKindTag.This:
      case ExprKindTag.Super:
      case ExprKindTag.Null:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Number:
      case ExprKindTag.String:
      case ExprKindTag.BigInt:
      case ExprKindTag.Regex:
      case ExprKindTag.TaggedTemplate:
      case ExprKindTag.Array:
      case ExprKindTag.Object:
      case ExprKindTag.Fn:
      case ExprKindTag.Class:
      case ExprKindTag.Index:
      case ExprKindTag.New:
      case ExprKindTag.Unary:
      case ExprKindTag.Assign:
      case ExprKindTag.Cond:
      case ExprKindTag.Spread:
      case ExprKindTag.Await:
      case ExprKindTag.Yield:
      case ExprKindTag.As:
      case ExprKindTag.Satisfies:
      case ExprKindTag.AsConst:
      case ExprKindTag.NonNull:
      case ExprKindTag.Instantiation:
      case ExprKindTag.Jsx:
      case ExprKindTag.ImportCall:
      case ExprKindTag.ImportMeta:
      case ExprKindTag.NewTarget:
      case ExprKindTag.JsxText:
        break;
    }
  }
  return false;
}

function collectPrefix(self: Pinned<Folder>, root: ExprId, nesting: Nesting): Affix {
  const maxBytes = self.evaluator.maxStringBytes;
  const text = pinned(new Buf());
  const piece = pinned(new Buf());
  const stack = pinned(vecOf<Part>([{ kind: PartKind.Expr, value: root }]));
  let startsAtOwnDirectory: boolean = false;
  let isWholeValue: boolean;
  outer: for (;;) {
    const part = stack.length > 0 ? stack.pop() : null;
    if (part === null) {
      isWholeValue = true;
      break;
    }
    let value: Primitive;
    switch (part.kind) {
      case PartKind.Known:
        value = part.value;
        break;
      case PartKind.Expr: {
        const expansion = expand(self, part.value);
        switch (expansion.kind) {
          case ExpansionKind.Known:
            value = expansion.value;
            break;
          case ExpansionKind.Parts: {
            const parts = expansion.value;
            const all = parts.all();
            for (let i = all.length - 1; i >= 0; i--) stack.push(all[i]);
            continue;
          }
          case ExpansionKind.OwnDirectory:
            if (text.length === 0 && nesting === Nesting.Outermost) {
              text.push(ch("."));
              startsAtOwnDirectory = true;
              continue;
            }
            isWholeValue = false;
            break outer;
          case ExpansionKind.Alternatives: {
            const alternatives = expansion.value;
            const shared = pinned(collectSharedPrefix(self, alternatives.all(), nesting));
            if (text.length + shared.text.length > maxBytes) self.evaluator.noteOverLimit();
            else pushWtf8(text, shared.text.bytes());
            isWholeValue = false;
            break outer;
          }
          case ExpansionKind.Unknown:
            isWholeValue = false;
            break outer;
        }
        break;
      }
      case PartKind.LastPathSegment:
      case PartKind.Unknown:
        isWholeValue = false;
        break outer;
    }
    piece.length = 0;
    self.evaluator.pushText(piece, value);
    if (text.length + piece.length > maxBytes) {
      self.evaluator.noteOverLimit();
      isWholeValue = false;
      break;
    }
    pushWtf8(text, piece.bytes());
  }
  const isPathFromFolder = startsWithText(text.bytes(), "./") || (isWholeValue && isText(text.bytes(), "."));
  if (startsAtOwnDirectory && !isPathFromFolder) return new Affix(new Buf(), false, false);
  return new Affix(text, isWholeValue, startsAtOwnDirectory);
}

function collectSharedPrefix(self: Pinned<Folder>, alternatives: Lasting<ExprId[]>, nesting: Nesting): SharedPrefix {
  const shared = pinned(new SharedPrefix(new Buf(), null));
  if (nesting !== Nesting.Outermost) return shared.moved();
  for (let index = 0; index < alternatives.length; index++) {
    const alternative = alternatives[index];
    const prefix = collectPrefix(self, alternative, Nesting.InAlternative);
    if (prefix.isWholeValue) {
      const shortest = shared.shortestWholeValue ?? USIZE_MAX;
      shared.shortestWholeValue = Math.min(shortest, prefix.text.length);
    }
    if (index === 0) shared.text.become(prefix.text);
    else shared.text.truncate(sharedPrefixLength(shared.text.bytes(), prefix.text.bytes()));
  }
  return shared.moved();
}

function collectSharedSuffix(self: Pinned<Folder>, alternatives: Lasting<ExprId[]>, maxBytes: usize, nesting: Nesting): Buf {
  if (nesting !== Nesting.Outermost) return new Buf();
  const prefix = pinned(collectSharedPrefix(self, alternatives, nesting));
  const length = prefix.shortestWholeValue;
  let maxLength: usize = length !== null ? length - prefix.text.length : USIZE_MAX;
  let shared: Pinned<Buf> = new Buf();
  for (let index = 0; index < alternatives.length; index++) {
    const alternative = alternatives[index];
    const suffix = collectSuffix(self, alternative, maxBytes, Nesting.InAlternative).text;
    const compared = index === 0 ? suffix : shared;
    maxLength = sharedSuffixLength(compared.bytes(), suffix.bytes(), maxLength);
    if (index === 0) shared = suffix;
  }
  shared.cut(0, shared.length - maxLength);
  return shared.moved();
}

function collectSuffix(self: Pinned<Folder>, root: ExprId, maxBytes: usize, nesting: Nesting): Affix {
  const pieces = pinned(new Vec<Pinned<Buf>>());
  let length: usize = 0;
  const segmentStarts = pinned(new Vec<usize>());
  const stack = pinned(vecOf<Part>([{ kind: PartKind.Expr, value: root }]));
  let isWholeValue: boolean;
  outer: for (;;) {
    const part = stack.length > 0 ? stack.pop() : null;
    if (part === null) {
      isWholeValue = true;
      break;
    }
    let value: Primitive;
    switch (part.kind) {
      case PartKind.Known:
        value = part.value;
        break;
      case PartKind.Expr: {
        const expansion = expand(self, part.value);
        switch (expansion.kind) {
          case ExpansionKind.Known:
            value = expansion.value;
            break;
          case ExpansionKind.Parts: {
            const parts = expansion.value;
            stack.add(parts.all());
            continue;
          }
          case ExpansionKind.Alternatives: {
            const alternatives = expansion.value;
            const remainingBytes = maxBytes - length;
            const piece = pinned(collectSharedSuffix(self, alternatives.all(), remainingBytes, nesting));
            if (segmentStarts.length !== 0) trimToLastSegment(piece);
            length += piece.length;
            pieces.push(piece);
            isWholeValue = false;
            break outer;
          }
          case ExpansionKind.OwnDirectory:
          case ExpansionKind.Unknown:
            isWholeValue = false;
            break outer;
        }
        break;
      }
      case PartKind.LastPathSegment: {
        const argument = part.value;
        segmentStarts.push(pieces.length);
        stack.push({ kind: PartKind.Expr, value: argument });
        continue;
      }
      case PartKind.Unknown:
        isWholeValue = false;
        break outer;
    }
    const piece = pinned(new Buf());
    self.evaluator.pushText(piece, value);
    const startsSegment = segmentStarts.length !== 0 && trimToLastSegment(piece);
    if (length + piece.length > maxBytes) {
      self.evaluator.noteOverLimit();
      isWholeValue = false;
      break;
    }
    length += piece.length;
    pieces.push(piece);
    if (startsSegment) {
      isWholeValue = false;
      break;
    }
  }
  discardDotSegments(pieces, segmentStarts);
  const text = pinned(new Buf(length));
  const all = pieces.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const piece = all[i];
    pushWtf8(text, piece.bytes());
  }
  return new Affix(text, isWholeValue, false);
}

function findPathJoiningCall(self: Pinned<Folder>, call: Call): SemaAtom | null {
  "use inline";
  if (call.chain === Chain.No) return folderFindPathJoiningFunction(self, call.callee);
  return null;
}

function folderFindPathJoiningFunction(self: Pinned<Folder>, callee: ExprId): SemaAtom | null {
  return findPathJoiningFunction(self.hir, self.bound, callee, argument => {
    const value = folderFolded(self, argument).value;
    if (value.kind === ValueKind.Known) {
      const specifier = value.value;
      return self.evaluator.toConstant(specifier);
    }
    return null;
  });
}

export function endsInNameWithExtension(text: Bytes): boolean {
  const name = pinned(new RSplit(new Split<u8, Bytes>(text, given => given === ch("/"), false))).value.nextBack() ?? text;
  const dot = immutableLastIndexOfChar(name, ch("."));
  if (dot !== null && dot !== 0 && dot + 1 !== name.length) return true;
  return false;
}

export class PathEnd implements Value {
  constructor(
    readonly isJoin: boolean,
    readonly isFollowed: boolean,
  ) {}
}

export class PathBelowFolder implements Value {
  constructor(
    readonly segments: Inline<Pinned<Vec<Pinned<Buf>>>>,
    public endsWithSlash: boolean,
  ) {}

  static default(): PathBelowFolder {
    return new PathBelowFolder(new Vec<Pinned<Buf>>(), false);
  }

  push(this: Pinned<PathBelowFolder>, text: Bytes, isJoin: boolean): true | null {
    if ((!isJoin && startsWithText(text, "/")) || containsChar(text, ch("\\"))) return null;
    if (text.length !== 0) this.endsWithSlash = endsWithText(text, "/");
    const iterator = split(text, letters("/"));
    for (let segment = iterator.iteratorNext(); segment !== null; segment = iterator.iteratorNext()) {
      if (!(segment.length === 0 || (segment.length === 1 && segment[0] === ch(".")))) {
        if (isText(segment, "..") && this.segments.length > 0 && !isText(this.segments.room[this.segments.length - 1].bytes(), "..")) {
          if (this.segments.length > 0) this.segments.pop();
        } else {
          this.segments.push(Buf.of(segment));
        }
      }
    }
    return true;
  }

  leavesFolder(this: Pinned<PathBelowFolder>): boolean {
    "use inline";
    return this.segments.length > 0 && isText(this.segments.room[0].bytes(), "..");
  }

  write(this: Pinned<PathBelowFolder>, end: PathEnd): Buf {
    const written = pinned(new Buf());
    for (const segment of this.segments.all()) {
      written.push(ch("/"));
      written.add(segment.bytes());
    }
    if (end.isFollowed || (end.isJoin && this.endsWithSlash)) written.push(ch("/"));
    return written.moved();
  }
}

function findPathJoiningFunction(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  callee: ExprId,
  findConstant: (a: ExprId) => Constant | null,
): SemaAtom | null {
  const member = findExportOfModule(hir, bound, callee, findConstant, isPathSpecifier);
  return member !== null && (member === join || member === resolve) ? member : null;
}

export function findExportOfPathModule(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, named: ExprId): SemaAtom | null {
  const findWrittenText = (text: ExprId): Constant | null => {
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, text)].kind;
    if (kind.kind === ExprKindTag.String) {
      const text = kind.value;
      return { kind: ConstantKind.String, value: text };
    }
    return null;
  };
  return findExportOfModule(hir, bound, named, findWrittenText, isPathSpecifier);
}

export function findExportOfModule(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  callee: ExprId,
  findConstant: (a: ExprId) => Constant | null,
  isModule: (a: SemaAtom) => boolean,
): SemaAtom | null {
  "use inline";
  const passes = Passes.default();
  return findExportOfModuleWith(hir, bound, callee, findConstant, isModule, passes, null);
}

export function findExportOfModuleWith(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  callee: ExprId,
  findConstant: (a: ExprId) => Constant | null,
  isModule: (a: SemaAtom) => boolean,
  passes: Passes,
  known: Pinned<HashMap<SymbolId, Pinned<Vec<SemaAtom>> | null, typeof OfSymbolId>> | null,
): SemaAtom | null {
  const members = walkToModule(hir, bound, callee, findConstant, isModule, passes, known);
  if (members === null) return null;
  if (members.length === 1) {
    const member = members.room[0];
    return member;
  }
  return null;
}

/** What may stand between a name and the module that it comes from. */
export class Passes implements Value {
  constructor(
    readonly awaitedImports: boolean,
    /** Calls that are given the module, whatever they make of it: `__toESM(require("fs"))`. */
    readonly wrappers: boolean,
  ) {}

  static default(): Passes {
    return new Passes(false, false);
  }
}

export function findMembersBelowModule(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  callee: ExprId,
  findConstant: (a: ExprId) => Constant | null,
  isModule: (a: SemaAtom) => boolean,
  passes: Passes,
): Pinned<Vec<SemaAtom>> | null {
  return walkToModule(hir, bound, callee, findConstant, isModule, passes, null);
}

/** Whether `callee` is `function (mod) { return mod && mod.__esModule ? mod : { default: mod }; }`, as compilers write it. */
function wrapsAsDefault(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, callee: ExprId): boolean {
  const callee2 = fileInSkipTypeAssertions(hir, callee);
  const symbolId = settledSymbol(hir, bound, callee2);
  const initializer = symbolId !== null ? bound.bindingInitializer(hir, symbolId) : null;
  let function_: FnId | null;
  if (initializer !== null && initializer.kind === BindingInitializerKind.Function) {
    function_ = initializer.value;
  } else if (initializer !== null && initializer.kind === BindingInitializerKind.Expression) {
    const written = initializer.value;
    const written2 = fileInSkipTypeAssertions(hir, written);
    const kind = hir.exprs[written2].kind;
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Or) {
      const right = kind.right;
      const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, right)].kind;
      const fnId = kind2.kind === ExprKindTag.Fn ? kind2.value : null;
      function_ = fnId;
    } else {
      const kind = hir.exprs[fileInSkipTypeAssertions(hir, written2)].kind;
      const fnId = kind.kind === ExprKindTag.Fn ? kind.value : null;
      function_ = fnId;
    }
  } else {
    function_ = null;
  }
  return function_ !== null && returnsParameterAsDefault(hir, bound, function_);
}

function returnsParameterAsDefault(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, function_: FnId): boolean {
  const function2 = hir.fns[function_];
  const fromStart = function2.params.start;
  const end = (function2.params.start + function2.params.len) >>> 0;
  if (fromStart >= end) return false;
  const parameter = paramIdFrom(fromStart);
  const boundParameter = bound.declaredSymbol({ kind: DeclKind.Param, value: hir.params[parameter].pat });
  if (symbolIdIsNone(boundParameter) || !bound.isStableBinding(boundParameter)) return false;
  const body = function2.body;
  let returned: ExprId;
  switch (body.kind) {
    case FnBodyKind.Expr:
      returned = body.value;
      break;
    case FnBodyKind.Block: {
      const statements = body.value;
      const range = statements.range();
      const all = hir.ids;
      const [rangeFrom, to] = range;
      let vecStatements = subarray(all, rangeFrom, to);
      const left = vecStatements;
      if (left.length > 0) vecStatements = subarray(left, 1);
      const stmtKind = left.length > 0 ? hir.stmts[left[0]].kind : null;
      const left2 = vecStatements;
      if (left2.length > 0) vecStatements = subarray(left2, 1);
      if (stmtKind !== null && stmtKind.kind === StmtKindTag.Return && left2.length === 0 && exprIdIsSome(stmtKind.value)) {
        returned = stmtKind.value;
      } else {
        return false;
      }
      break;
    }
    case FnBodyKind.None:
      return false;
  }
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, returned)].kind;
  if (kind.kind === ExprKindTag.Cond) {
    const branches2 = fileInBranches(hir, kind.branches);
    const { yes, no } = branches2;
    const e = fileInSkipTypeAssertions(hir, yes);
    let holds: boolean =
      hir.exprs[e].kind.kind === ExprKindTag.Ident && equalsBinding(bound.binding(e), { kind: BindingTag.Symbol, value: boundParameter });
    if (holds) {
      const kind = hir.exprs[fileInSkipTypeAssertions(hir, no)].kind;
      if (kind.kind !== ExprKindTag.Object) {
        holds = false;
      } else {
        const properties = kind.value;
        const fromStart = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        const all: Pinned<Vec<PropId>> = new Vec<u32>();
        all.reserve(Math.max(end - fromStart, 0));
        for (let i = fromStart; i < end; i++) all.push(propIdFrom(i));
        let allProperties = all.all();
        const left = allProperties;
        if (left.length > 0) allProperties = subarray(left, 1);
        const only = left.length > 0 ? left[0] : null;
        const left2 = allProperties;
        if (left2.length > 0) allProperties = subarray(left2, 1);
        done2: {
          if (only !== null && left2.length === 0) {
            if (
              hir.props[only].kind === PropKind.Init &&
              equalsPropKey(fileInRuntimePropertyKey(hir, only), { kind: PropKeyKind.Name, value: KNOWN_default })
            ) {
              const e = fileInSkipTypeAssertions(hir, hir.props[only].value);
              if (
                hir.exprs[e].kind.kind === ExprKindTag.Ident &&
                equalsBinding(bound.binding(e), { kind: BindingTag.Symbol, value: boundParameter })
              ) {
                holds = true;
                break done2;
              }
            }
          }
          holds = false;
        }
      }
    }
    if (holds) return true;
  }
  return false;
}

function walkToModule(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  callee: ExprId,
  findConstant: (a: ExprId) => Constant | null,
  isModule: (a: SemaAtom) => boolean,
  passes: Passes,
  known: Pinned<HashMap<SymbolId, Pinned<Vec<SemaAtom>> | null, typeof OfSymbolId>> | null,
): Pinned<Vec<SemaAtom>> | null {
  const pendingMembers = pinned(new Vec<u32>(64));
  const cameBy = pinned(new Vec<[u32, usize]>());
  let e: ExprId = callee;
  let isExport: boolean;
  outer: for (;;) {
    e = fileInSkipTypeAssertions(hir, e);
    const kind = hir.exprs[e].kind;
    arm: {
      switch (kind.kind) {
        case ExprKindTag.Dot:
          if (kind.chain === Chain.No) break arm;
          break;
        case ExprKindTag.Index:
          if (kind.chain === Chain.No) break arm;
          break;
        case ExprKindTag.Ident: {
          const symbol = settledSymbol(hir, bound, e);
          if (symbol === null) {
            isExport = false;
            break outer;
          }
          const initializer = bound.bindingInitializer(hir, symbol);
          const goesOn =
            initializer.kind === BindingInitializerKind.Expression && exprIdCmp(initializer.value, e) < 0
              ? true
              : initializer.kind === BindingInitializerKind.PatternProperty && exprIdCmp(initializer.source, e) < 0
                ? true
                : false;
          if (goesOn && known !== null) {
            const rest: Pinned<Vec<SemaAtom>> | null | undefined = known.lookUp(symbol);
            if (rest !== undefined && rest !== null) {
              pendingMembers.add(rest.all());
              isExport = true;
              break outer;
            }
            if (rest !== undefined && rest === null) {
              isExport = false;
              break outer;
            }
            cameBy.push([symbol, pendingMembers.length]);
          }
          matched2: {
            switch (initializer.kind) {
              case BindingInitializerKind.Expression: {
                const source = initializer.value;
                if (exprIdCmp(source, e) < 0) {
                  e = source;
                  break matched2;
                }
                break;
              }
              case BindingInitializerKind.PatternProperty: {
                const { source, path } = initializer;
                if (exprIdCmp(source, e) < 0) {
                  const all = path.all();
                  for (let i = all.length - 1; i >= 0; i--) pendingMembers.push(all[i]);
                  e = source;
                  break matched2;
                }
                break;
              }
              case BindingInitializerKind.Import: {
                const imported = findImportedExport(hir, bound, symbol);
                if (imported === null) {
                  isExport = false;
                  break outer;
                }
                const [specifier, export_] = imported;
                if (export_ !== null) pendingMembers.push(export_);
                isExport = isModule(specifier);
                break outer;
              }
            }
            isExport = false;
            break outer;
          }
          continue;
        }
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Comma) {
            e = kind.right;
            continue;
          }
          break;
        case ExprKindTag.Call: {
          const call = kind.value;
          if (isModuleRequest(hir, bound, e, hir.calls[call], findConstant, isModule)) {
            isExport = true;
            break outer;
          }
          const readsDefault = pendingMembers.length > 0 && pendingMembers.room[pendingMembers.length - 1] === KNOWN_default;
          const isWrapper = passes.wrappers || (readsDefault && wrapsAsDefault(hir, bound, hir.calls[call].callee));
          const range = hir.calls[call].args.range();
          const ids = hir.ids;
          const [rangeFrom, to] = range;
          done: {
            if (rangeFrom < to) {
              const wrapped = exprIdFrom(ids[rangeFrom]);
              if (isWrapper) {
                e = wrapped;
                break done;
              }
            }
            if (rangeFrom >= to && (passes.wrappers as boolean)) {
              // `const fs_default = n(require("fs")); fs_default().readFileSync`
              e = hir.calls[call].callee;
            } else {
              isExport = false;
              break outer;
            }
          }
          if (readsDefault) {
            if (pendingMembers.length > 0) pendingMembers.pop();
            cameBy.retain(it => it[1] <= pendingMembers.length);
          }
          continue;
        }
        case ExprKindTag.Await: {
          const awaited = kind.value;
          if (passes.awaitedImports) {
            const awaited2 = fileInSkipTypeAssertions(hir, awaited);
            const siteKind = callSiteKind(hir, bound, awaited2);
            let specifier: Constant | null;
            if (siteKind !== null && siteKind.kind === ImportSiteKindTag.ImportCall) {
              const arguments_ = callSiteArguments(hir, bound, awaited2);
              let exprId: ExprId | null;
              if (arguments_ !== null) {
                const range = arguments_.range();
                const ids = hir.ids;
                const [rangeFrom, to] = range;
                exprId = rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
              } else {
                exprId = null;
              }
              specifier = exprId !== null ? findConstant(exprId) : null;
            } else {
              specifier = null;
            }
            if (specifier !== null && specifier.kind === ConstantKind.String && isModule(specifier.value)) isExport = true;
            else isExport = false;
            break outer;
          }
          break;
        }
      }
      isExport = false;
      break;
    }
    const key = fileInMemberKey(hir, e);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const object = key[0];
      const name = getValueOfMemberKey(key[1]);
      pendingMembers.push(name);
      e = object;
    } else {
      isExport = false;
      break;
    }
  }
  if (known !== null) {
    const all = cameBy.all();
    for (const [symbol, pending] of all) {
      let rest: Pinned<Vec<SemaAtom>> | null;
      if (isExport) {
        const vec = pinned(new Vec<u32>(64));
        vec.reserve(Math.max(pendingMembers.length - pending, 0));
        for (let i = pending; i < pendingMembers.length; i++) vec.push(pendingMembers.room[i]);
        rest = vec;
      } else {
        rest = null;
      }
      known.insert_2(symbol, rest);
    }
  }
  return isExport ? pendingMembers : null;
}

function isModuleRequest(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  request: ExprId,
  call: Call,
  findConstant: (a: ExprId) => Constant | null,
  isModule: (a: SemaAtom) => boolean,
): boolean {
  const siteKind = callSiteKind(hir, bound, request);
  const returnsExports =
    siteKind !== null &&
    (siteKind.kind === ImportSiteKindTag.Require ||
      siteKind.kind === ImportSiteKindTag.ImportMetaRequire ||
      siteKind.kind === ImportSiteKindTag.GetBuiltinModule);
  const range = call.args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  const argument = rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
  if (!returnsExports) return false;
  const constant: Constant | null = argument !== null ? findConstant(argument) : null;
  return constant !== null && constant.kind === ConstantKind.String && isModule(constant.value);
}

function isPathSpecifier(specifier: SemaAtom): boolean {
  "use inline";
  return specifier === path || specifier === node_path;
}

function isSegmentBoundary(byte: u8): boolean {
  "use inline";
  if (byte === 47 || byte === 92 || byte === 58) return true;
  return false;
}

export function trimToLastSegment(text: Pinned<Buf>): boolean {
  const boundary = lastPositionFrom(0, text.length, i => isSegmentBoundary(text.room[i]));
  if (boundary !== null) {
    text.cut(0, boundary + 1);
    return true;
  }
  return false;
}

function discardDotSegments(pieces: Pinned<Vec<Pinned<Buf>>>, segmentStarts: Pinned<Vec<usize>>): void {
  while (segmentStarts.length > 0) {
    const start = segmentStarts.pop();
    let found: boolean = false;
    outer2: for (let i = start; i < pieces.length; i++) {
      for (const item of pieces.room[i].bytes()) {
        if (item !== ch(".")) {
          found = true;
          break outer2;
        }
      }
    }
    if (found) return;
    pieces.truncate(start);
  }
}

function isContinuationByte(byte: u8): boolean {
  return (byte & 192) === 128;
}

function sharedPrefixLength(first: Bytes, second: Bytes): usize {
  const count = Math.min(first.length, second.length);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const a = first[i];
    const b = second[i];
    if (a !== b) break;
    count2++;
  }
  let length: usize = count2;
  for (;;) {
    const next = length < first.length ? first[length] : null;
    if (!(next !== null && isContinuationByte(next))) {
      const next2: u8 | null = length < second.length ? second[length] : null;
      if (!(next2 !== null && isContinuationByte(next2))) break;
    }
    length--;
  }
  return length;
}

function sharedSuffixLength(first: Bytes, second: Bytes, maxLength: usize): usize {
  const count = Math.min(first.length, second.length);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const a = first[first.length - 1 - i];
    const b = second[second.length - 1 - i];
    if (a !== b) break;
    count2++;
  }
  let length: usize = Math.min(count2, maxLength);
  while (length > 0 && isContinuationByte(first[first.length - length])) length--;
  return length;
}

export function trimLeadSurrogateAtEnd(text: Pinned<Buf>): void {
  "use inline";
  if (text.length >= 3 && text.room[text.length - 3] === 237 && text.room[text.length - 2] >= 160 && text.room[text.length - 2] <= 175) {
    text.truncate(text.length - 3);
  }
}

export function trimTrailSurrogateAtStart(text: Pinned<Buf>): void {
  "use inline";
  if (text.length >= 3 && text.room[0] === 237 && text.room[1] >= 176 && text.room[1] <= 191) text.cut(0, 3);
}
