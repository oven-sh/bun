"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../../../rust/buf.ts";
import { type Bytes, endsWithText, isSame, isText, startsWithText } from "../../../../../rust/bytes.ts";
import { caught, orNull } from "../../../../../rust/core.ts";
import { Vec, pinned, vecOf } from "../../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { isUrlWithText } from "../../../module-keys.ts";
import type { FileContents } from "../../contents.ts";
import {
  Constructor,
  type ContentsScan,
  isAbsolute,
  readFileUrl,
  resolvePaths,
  sourcePathOf,
  withForwardSlashes,
  withSeparatorsOfProgram,
  workerBuiltins,
  writeFileUrl,
} from "../worker-entries.ts";
import { isHostPath } from "../../index.ts";
import { withSeparatorsOfHost } from "../../module-paths.ts";
import { ThrownRangeUsize } from "../../records.ts";
import { containsChar, immutableLastIndexOfChar, indexOfAny, split } from "../../../../bun-core/string/immutable.ts";
import type { BuiltinId, RuntimeModule } from "../../../../codegen/aot-builtin-ids.ts";
import { canonicalId } from "../../../../codegen/aot-builtin-table.ts";
import { CowKind } from "../../../../model/alloc/borrow.ts";
import { HashSet } from "../../../../model/std/collections/hash/set.ts";
import { toNative } from "../../../../paths/index.ts";
import { type SemaAtom, numberToString } from "../../../../sema/atom.ts";
import type { SymbolId } from "../../../../sema/bind/index.ts";
import { BindingInitializerKind, BindingTag, CommonJsVariable, equalsBinding } from "../../../../sema/bind/runtime.ts";
import { ConstantKind, FoldedValueKind, equalsFoldedValue } from "../../../../sema/fold.ts";
import {
  BinOp,
  type CallId,
  type ExprId,
  ExprKindTag,
  OfExprId,
  type PropId,
  PropKeyKind,
  PropKind,
  atomFrom,
  exprIdFrom,
  fileInBranches,
  fileInIdAt,
  fileInTemplateOf,
  fileInTemplateTexts,
  propIdFrom,
} from "../../../../sema/hir.ts";
import {
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTemplateParts,
  getValueOfMemberKey,
} from "../../../../sema/hir/expr-flags.ts";
import { type ImportSpecifier, ImportSpecifierKind } from "../../../../sema/import-sites.ts";
import { findValuesOfParameter } from "../../../../sema/import-sites/parameters.ts";
import { NodeDataKind } from "../../../../sema/node.ts";
import { parentDirectory } from "../../../../sema/resolve.ts";

function withoutSeparatorsOfRun(path: Pinned<Buf>, seesBackslashes: boolean): Buf {
  "use inline";
  if (seesBackslashes) return withForwardSlashes(path);
  return path.moved();
}

function joinPaths(parts: Lasting<Pinned<Buf>[]>): Pinned<Buf> | null {
  const written = pinned(new Vec<Bytes>());
  for (const part of parts) {
    if (part.length === 0) continue;
    written.push(part.bytes());
  }
  const joined = pinned(new Buf());
  let isFirst = true;
  for (const item of written.all()) {
    if (!isFirst) joined.push(ch("/"));
    isFirst = false;
    joined.add(item);
  }
  if (containsChar(joined.bytes(), ch("\\")) || containsChar(joined.bytes(), 0)) return null;
  let rootLength: usize;
  if (joined.length >= 1 && joined.room[0] === ch("/")) {
    rootLength = 1;
  } else {
    const path = joined.bytes();
    if (isAbsolute(path)) rootLength = 3;
    else rootLength = 0;
  }
  const segments = pinned(new Vec<Bytes>());
  const iterator = split(joined.room.subarray(rootLength, joined.length), letters("/"));
  for (let segment = iterator.iteratorNext(); segment !== null; segment = iterator.iteratorNext()) {
    if (!(segment.length === 0 || (segment.length === 1 && segment[0] === ch(".")))) {
      if (isText(segment, "..") && segments.length > 0 && !isText(segments.room[segments.length - 1], "..")) {
        if (segments.length > 0) segments.pop();
      } else if (!(isText(segment, "..") && rootLength > 0)) {
        segments.push(segment);
      }
    }
  }
  const path = pinned(Buf.of(joined.room.subarray(0, rootLength)));
  const buf = pinned(new Buf());
  let isFirst2 = true;
  for (const segment of segments.all()) {
    if (!isFirst2) buf.push(ch("/"));
    isFirst2 = false;
    buf.add(segment);
  }
  path.add(buf.bytes());
  if (path.length === 0) path.push(ch("."));
  if (endsWithText(joined.bytes(), "/") && !endsWithText(path.bytes(), "/")) path.push(ch("/"));
  return path;
}

function findFolder(path: Bytes): Bytes | null {
  if (!isAbsolute(path)) return null;
  const rootLength = startsWithText(path, "/") ? 1 : 3;
  let path2: Bytes;
  done: {
    if (path.length >= 1 && path[path.length - 1] === ch("/")) {
      const named = path.subarray(0, path.length - 1);
      if (named.length >= rootLength) {
        path2 = named;
        break done;
      }
    }
    path2 = path;
  }
  const last = immutableLastIndexOfChar(path2, ch("/"));
  if (last === null) return null;
  return path2.subarray(0, Math.max(last, rootLength));
}

/** Returns true if every value that the Worker can start from is code that the build knows. */
export function contentsScanAddCodeGivenToWorker(
  self: Pinned<ContentsScan>,
  argument: ExprId,
  options: ExprId | null,
  name: ImportSpecifier,
): boolean {
  const count = (found: Pinned<FileContents>): [usize, usize] => {
    const { urlsWithCode: urls, textsBehindObjectUrls: texts } = found;
    return [urls.length, texts.length];
  };
  const start = count(self.found);
  let isKnown = contentsScanAddCodeMadeOfKnownPaths(self, argument, options, name);
  const end = count(self.found);
  const result = caught(() => self.input.findPathAtRunTime(null), ThrownRangeUsize);
  if (!(result instanceof ThrownRangeUsize)) return isKnown;
  const [from, levelsThatMountMayHaveEnd] = result.error;
  for (let levels = from; levels < levelsThatMountMayHaveEnd; levels++) {
    self.levelsAboveRoot = levels as usize | null;
    const more = contentsScanAddCodeMadeOfKnownPaths(self, argument, options, name);
    isKnown ||= more;
    const found = self.found;
    const x = end[0];
    for (const item of found.urlsWithCode.splitOff(x).all()) {
      if (!!subarray(found.urlsWithCode.room, start[0], found.urlsWithCode.length).includes(item)) continue;
      found.codeByLevelsAboveRoot.push([levels, item, undefined]);
    }
    const endX = end[1];
    for (const item of found.textsBehindObjectUrls.splitOff(endX).all()) {
      if (
        !!subarray(found.textsBehindObjectUrls.room, start[1], found.textsBehindObjectUrls.length).some(
          other => other[0] === item[0] && other[1] === item[1],
        )
      )
        continue;
      found.codeByLevelsAboveRoot.push([levels, item[0], item[1]]);
    }
  }
  self.levelsAboveRoot = null;
  return isKnown;
}

function contentsScanAddCodeMadeOfKnownPaths(
  self: Pinned<ContentsScan>,
  argument: ExprId,
  options: ExprId | null,
  name: ImportSpecifier,
): boolean {
  const { analysis, atoms } = self.request;
  const isEvaluated = options !== null && contentsScanIsToldToEvaluate(self, options);
  const isConstant = name.kind === ImportSpecifierKind.Constant;
  const all = analysis.alternativesOf(name);
  const texts = pinned(new Vec<u32>());
  for (const item of all) {
    const atom = item.kind === ImportSpecifierKind.Constant ? item.value : null;
    if (atom === null) continue;
    texts.push(atom);
  }
  let isKnown: boolean = true;
  if (!isConstant) {
    for (const value of contentsScanFindValuesGiven(self, argument).all()) {
      const behindObjectUrl = isEvaluated ? null : contentsScanFindTextsBehindObjectUrl(self, value);
      if (behindObjectUrl !== null) {
        const [held, type] = behindObjectUrl;
        for (const item of held.all()) self.found.textsBehindObjectUrls.push([atoms.intern(item.bytes()), type]);
      } else {
        const text = contentsScanFindText(self, value, pinned(new Vec<u32>()));
        if (text !== null) texts.push(atoms.intern(text.bytes()));
        else isKnown = false;
      }
    }
  }
  for (const text of texts.all()) {
    if (isEvaluated) self.found.textsBehindObjectUrls.push([text, null]);
    else if (isUrlWithText(atoms.bytes(text))) self.found.urlsWithCode.push(text);
    else isKnown = false;
  }
  return isKnown;
}

export function contentsScanIsToldToEvaluate(self: Pinned<ContentsScan>, options: ExprId): boolean {
  const { hir, analysis, atoms } = self.request;
  const id = self.findValueUnderName(options);
  const kind = hir.exprs[id].kind;
  if (kind.kind !== ExprKindTag.Object) return false;
  const properties = kind.value;
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  const all: Pinned<Vec<PropId>> = new Vec<u32>();
  all.reserve(Math.max(end - from, 0));
  for (let i = from; i < end; i++) all.push(propIdFrom(i));
  let left = all.all();
  let found: boolean = false;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    const property = hir.props[item];
    const { kind: x, key: x2 } = property;
    const isNamedEval = x === PropKind.Init && x2.kind === PropKeyKind.Name && isText(atoms.bytes(x2.value), "eval");
    if (
      isNamedEval &&
      equalsFoldedValue(analysis.decisions.constant(hir, property.value), {
        kind: FoldedValueKind.Constant,
        value: { kind: ConstantKind.Boolean, value: true },
      })
    ) {
      found = true;
      break;
    }
  }
  return found;
}

function contentsScanFindValuesGiven(self: Pinned<ContentsScan>, argument: ExprId): Vec<ExprId> {
  const { hir, analysis } = self.request;
  const values = pinned(new Vec<u32>());
  const followed = pinned(HashSet.default2<ExprId, typeof OfExprId>(OfExprId));
  const pending = pinned(vecOf<u32>([argument]));
  while (pending.length > 0) {
    const expression = pending.pop();
    const expression2 = fileInSkipTypeAssertions(hir, expression);
    if (analysis.decisions.isDeadExpr(expression2) || !followed.insert(expression2)) continue;
    if (self.findConstantText(expression2) !== null) {
      values.push(expression2);
      continue;
    }
    const kind = hir.exprs[expression2].kind;
    switch (kind.kind) {
      case ExprKindTag.Cond: {
        const branches2 = fileInBranches(hir, kind.branches);
        const yes = branches2.yes;
        pending.pushAll(branches2.no, yes);
        continue;
      }
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
          const left = kind.left;
          pending.pushAll(kind.right, left);
          continue;
        }
        if (kind.op === BinOp.And || kind.op === BinOp.Comma) {
          pending.push(kind.right);
          continue;
        }
        break;
      case ExprKindTag.Await: {
        const awaited = kind.value;
        pending.push(awaited);
        continue;
      }
      case ExprKindTag.Ident: {
        const symbol = self.findSymbolRead(expression2);
        const held: Pinned<Vec<ExprId>> | null = symbol !== null ? contentsScanFindValuesHeld(self, expression2, symbol) : null;
        if (held !== null && held.length !== 0) pending.add(held.all());
        else values.push(expression2);
        continue;
      }
    }
    values.push(expression2);
  }
  return values.moved();
}

function contentsScanFindValuesHeld(self: Pinned<ContentsScan>, name: ExprId, symbol: SymbolId): Vec<ExprId> {
  const { hir, bound, analysis } = self.request;
  if (bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: name }) !== null) return new Vec<u32>();
  const bindingInitializer = bound.bindingInitializer(hir, symbol);
  if (bindingInitializer.kind === BindingInitializerKind.Expression) {
    const value = bindingInitializer.value;
    if (bound.isStableBinding(symbol)) return vecOf<u32>([value]);
  }
  const passed = findValuesOfParameter(hir, bound, analysis.decisions, name);
  return passed !== null ? vecOf(passed.all().slice()) : new Vec<u32>();
}

export function contentsScanFindText(self: Pinned<ContentsScan>, expression: ExprId, names: Pinned<Vec<SymbolId>>): Pinned<Buf> | null {
  const { hir, analysis, atoms } = self.request;
  const rightOperands = pinned(new Vec<u32>());
  let text: Pinned<Buf>;
  for (;;) {
    expression = fileInSkipTypeAssertions(hir, expression);
    const constant = analysis.decisions.constant(hir, expression);
    if (constant.kind === FoldedValueKind.Constant || constant.kind === FoldedValueKind.ConstantOutsideDeadZone) {
      const constant2 = constant.value;
      switch (constant2.kind) {
        case ConstantKind.String: {
          const text2 = constant2.value;
          text = Buf.of(atoms.bytes(text2));
          break;
        }
        case ConstantKind.Number: {
          const number = constant2.value;
          text = numberToString(number);
          break;
        }
        case ConstantKind.Boolean:
          text = Buf.ofText(String(constant2.value));
          break;
        case ConstantKind.Null:
          text = Buf.ofText("null");
          break;
        case ConstantKind.Undefined:
          text = Buf.ofText("undefined");
          break;
        case ConstantKind.BigInt:
          return null;
      }
      break;
    }
    const kind = hir.exprs[expression].kind;
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add)) {
      const textOfOperand = contentsScanFindTextOfOperand(self, expression, names);
      if (textOfOperand === null) return null;
      text = textOfOperand;
      break;
    }
    const left = kind.left;
    rightOperands.push(kind.right);
    expression = left;
  }
  while (rightOperands.length > 0) {
    const right = rightOperands.pop();
    const buf = contentsScanFindText(self, right, names);
    if (buf === null) return null;
    text.add(buf.bytes());
    buf.length = 0;
  }
  return text;
}

function contentsScanFindTextOfOperand(self: Pinned<ContentsScan>, expression: ExprId, names: Pinned<Vec<SymbolId>>): Pinned<Buf> | null {
  const { hir, atoms } = self.request;
  const kind = hir.exprs[expression].kind;
  switch (kind.kind) {
    case ExprKindTag.Template: {
      const exprs = kind.exprs;
      const range = fileInTemplateTexts(hir, exprs).range();
      const all = hir.ids;
      const [from, to] = range;
      const vec: Pinned<Vec<SemaAtom>> = new Vec<u32>();
      vec.reserve(Math.max(to - from, 0));
      for (let i = from; i < to; i++) vec.push(atomFrom(all[i]));
      let written = vec.all();
      const left = written;
      if (left.length > 0) written = subarray(left, 1);
      if (left.length === 0) return null;
      const text = pinned(Buf.of(atoms.bytes(left[0])));
      const exprsRange = exprs.range();
      const ids = hir.ids;
      const [exprsRangeFrom, exprsRangeTo] = exprsRange;
      const count = Math.min(exprsRangeTo - exprsRangeFrom, written.length);
      for (let i = 0; i < count; i++) {
        const substitution = exprIdFrom(ids[exprsRangeFrom + i]);
        const following = written[i];
        const buf = contentsScanFindText(self, substitution, names);
        if (buf === null) return null;
        text.add(buf.bytes());
        buf.length = 0;
        text.add(atoms.bytes(following));
      }
      return text;
    }
    case ExprKindTag.TaggedTemplate: {
      const tagged = kind.value;
      return contentsScanFindRawText(self, tagged, names);
    }
    case ExprKindTag.Ident:
      return contentsScanFindTextUnderName(self, expression, names);
    case ExprKindTag.Call: {
      const call = kind.value;
      return contentsScanFindTextOfCall(self, call, names);
    }
    case ExprKindTag.New: {
      const call = kind.value;
      return contentsScanFindHrefOfNewUrl(self, call, names);
    }
    case ExprKindTag.Dot:
    case ExprKindTag.Index:
      return contentsScanFindTextOfMember(self, expression, names);
    default:
      return null;
  }
}

function contentsScanFindRawText(self: Pinned<ContentsScan>, tagged: CallId, names: Pinned<Vec<SymbolId>>): Pinned<Buf> | null {
  const { hir, atoms } = self.request;
  const tag = contentsScanFindBuiltinNamed(self, hir.calls[tagged].callee);
  if (tag === null) return null;
  const rawTextMaker = workerBuiltins().rawTextMaker;
  if (rawTextMaker === null) return null;
  if (tag !== rawTextMaker) return null;
  let written = fileInTemplateParts(hir, fileInTemplateOf(hir, tagged));
  const left = written;
  if (left.length > 0) written = subarray(left, 1);
  if (left.length === 0) return null;
  const text = pinned(Buf.of(atoms.bytes(left[0].raw)));
  const range = hir.calls[tagged].args.range();
  const ids = hir.ids;
  const [from, to] = range;
  const count = Math.min(to - from, written.length);
  for (let i = 0; i < count; i++) {
    const substitution = exprIdFrom(ids[from + i]);
    const following = written[i];
    const buf = contentsScanFindText(self, substitution, names);
    if (buf === null) return null;
    text.add(buf.bytes());
    buf.length = 0;
    text.add(atoms.bytes(following.raw));
  }
  return text;
}

function contentsScanFindTextUnderName(self: Pinned<ContentsScan>, name: ExprId, names: Pinned<Vec<SymbolId>>): Pinned<Buf> | null {
  const { hir, bound } = self.request;
  const binding = bound.binding(name);
  if (binding.kind === BindingTag.CommonJs) {
    const variable = binding.value;
    return contentsScanFindSourcePath(self, name, variable);
  }
  const separator = contentsScanFindSeparator(self, name);
  if (separator !== null) return separator;
  const symbol2 = self.findSymbolRead(name);
  if (symbol2 === null) return null;
  const isLookedUpAtRunTime = bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: name }) !== null;
  if (isLookedUpAtRunTime || !bound.isStableBinding(symbol2) || names.all().includes(symbol2)) return null;
  const bindingInitializer = bound.bindingInitializer(hir, symbol2);
  if (bindingInitializer.kind !== BindingInitializerKind.Expression) return null;
  const expression = bindingInitializer.value;
  names.push(symbol2);
  const text = contentsScanFindText(self, expression, names);
  if (names.length > 0) names.pop();
  return text;
}

export function contentsScanFindSourcePath(self: Pinned<ContentsScan>, name: ExprId, variable: CommonJsVariable): Pinned<Buf> | null {
  const { path, bound, analysis } = self.request;
  const isStored = bound.runtime.unboundNameStores().some(([target]) => {
    return equalsBinding(bound.binding(target), { kind: BindingTag.CommonJs, value: variable }) && !analysis.decisions.isDeadExpr(target);
  });
  const isLookedUpAtRunTime = bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: name }) !== null;
  if (isStored || isLookedUpAtRunTime || isHostPath(path)) return null;
  const file = pinned(sourcePathOf(path));
  switch (variable) {
    case CommonJsVariable.Filename:
      return file;
    case CommonJsVariable.Dirname: {
      const folder2 = findFolder(withSeparatorsOfProgram(file.bytes()).bytes());
      if (folder2 === null) return null;
      const folder = pinned(Buf.of(folder2));
      const native = toNative(folder.bytes());
      const buf: Pinned<Buf> = native.kind === CowKind.Borrowed ? Buf.of(native.value) : native.value;
      return buf;
    }
    default:
      return null;
  }
}

function contentsScanFindBuiltinNamed(self: Pinned<ContentsScan>, expression: ExprId): BuiltinId | null {
  const expression2 = fileInSkipTypeAssertions(self.request.hir, expression);
  const builtin = self.findBuiltinThatMayBeNamed(expression2);
  return builtin !== null ? canonicalId(builtin) : null;
}

function contentsScanFindExportOf(self: Pinned<ContentsScan>, module: RuntimeModule | null, expression: ExprId): Bytes | null {
  const expression2 = fileInSkipTypeAssertions(self.request.hir, expression);
  if (module === null) return null;
  const export_ = self.findExportNamed(expression2, module);
  if (export_ === null) return null;
  return self.request.atoms.bytes(export_);
}

function contentsScanFindSeparator(self: Pinned<ContentsScan>, expression: ExprId): Pinned<Buf> | null {
  const export_ = contentsScanFindExportOf(self, workerBuiltins().paths, expression);
  if (export_ === null) return null;
  if (isText(export_, "sep")) {
    const isWindows = self.input.seesBackslashes;
    if (isWindows === null) return null;
    return withSeparatorsOfHost(letters("/"), isWindows);
  }
  return null;
}

function contentsScanFindTextOfCall(self: Pinned<ContentsScan>, call: CallId, names: Pinned<Vec<SymbolId>>): Pinned<Buf> | null {
  const { hir, atoms } = self.request;
  const known = workerBuiltins();
  const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
  const builtin = contentsScanFindBuiltinNamed(self, callee);
  const all: Lasting<[BuiltinId | null, (a: Bytes) => Pinned<Buf> | null][]> = [known.encoders[0], known.encoders[1]];
  let found: [BuiltinId | null, (a: Bytes) => Pinned<Buf> | null] | null = null;
  for (const item of all) {
    if (builtin !== null && item[0] === builtin) {
      found = item;
      break;
    }
  }
  const encoder: [BuiltinId | null, (a: Bytes) => Pinned<Buf> | null] | null = found;
  if (encoder !== null) {
    const encode = encoder[1];
    const range = hir.calls[call].args.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    if (rangeFrom >= to) return null;
    const text = contentsScanFindText(self, exprIdFrom(ids[rangeFrom]), names);
    if (text === null) return null;
    return encode(text.bytes());
  }
  const function_ = contentsScanFindExportOf(self, known.paths, callee);
  if (function_ !== null) return contentsScanFindPathMade(self, function_, call, names);
  const function2 = contentsScanFindExportOf(self, known.urls, callee);
  if (function2 !== null) return contentsScanFindTextMadeOfUrl(self, function2, call, names);
  const key = fileInMemberKey(hir, callee);
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const url = key[0];
    const method = getValueOfMemberKey(key[1]);
    const bytes = atoms.bytes(method);
    if (isText(bytes, "toString") || isText(bytes, "toJSON")) return contentsScanFindHref(self, url, names);
  }
  return null;
}

function contentsScanFindPathMade(
  self: Pinned<ContentsScan>,
  function_: Bytes,
  call: CallId,
  names: Pinned<Vec<SymbolId>>,
): Pinned<Buf> | null {
  const hir = self.request.hir;
  const seesBackslashes = self.input.seesBackslashes;
  if (seesBackslashes === null) return null;
  const range = hir.calls[call].args.range();
  const all = hir.ids;
  const [from, to] = range;
  const parts = pinned(new Vec<Pinned<Buf>>());
  let found: boolean = true;
  for (let i = from; i < to; i++) {
    const f = (part: ExprId): Pinned<Buf> | null => {
      const part2 = contentsScanFindText(self, part, names);
      if (part2 === null) return null;
      return withoutSeparatorsOfRun(part2, seesBackslashes);
    };
    const buf = f(exprIdFrom(all[i]));
    if (buf !== null) parts.push(buf);
    if (buf === null) {
      found = false;
      break;
    }
  }
  if (!found) return null;
  let path: Pinned<Buf>;
  if (isText(function_, "join")) {
    const paths = joinPaths(parts.all());
    if (paths === null) return null;
    path = paths;
  } else if (isText(function_, "resolve")) {
    const paths = resolvePaths(parts.all());
    if (paths === null) return null;
    path = paths;
  } else if (isText(function_, "dirname") && parts.length === 1) {
    const partsPath = parts.room[0];
    const folder = findFolder(partsPath.bytes());
    if (folder === null) return null;
    path = Buf.of(folder);
  } else {
    return null;
  }
  return withSeparatorsOfHost(path.bytes(), seesBackslashes);
}

function contentsScanFindTextMadeOfUrl(
  self: Pinned<ContentsScan>,
  function_: Bytes,
  call: CallId,
  names: Pinned<Vec<SymbolId>>,
): Pinned<Buf> | null {
  const hir = self.request.hir;
  const seesBackslashes = self.input.seesBackslashes;
  if (seesBackslashes === null) return null;
  const range = hir.calls[call].args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom >= to) return null;
  const given = contentsScanFindText(self, exprIdFrom(ids[rangeFrom]), names);
  if (given === null) return null;
  if (isText(function_, "fileURLToPath")) {
    const path = readFileUrl(given.bytes());
    if (path === null) return null;
    return withSeparatorsOfHost(path.bytes(), seesBackslashes);
  }
  if (isText(function_, "pathToFileURL")) return writeFileUrl(withoutSeparatorsOfRun(given, seesBackslashes).bytes());
  return null;
}

function contentsScanFindHrefOfNewUrl(self: Pinned<ContentsScan>, call: CallId, names: Pinned<Vec<SymbolId>>): Pinned<Buf> | null {
  const hir = self.request.hir;
  if (self.findConstructorCalled(call) !== Constructor.Url) return null;
  const url = contentsScanFindUrlOfFileBeside(self, call);
  if (url !== null) return url;
  const range = hir.calls[call].args.range();
  const all = hir.ids;
  const [from, to] = range;
  let arguments_ = subarray(all, from, to);
  const left = arguments_;
  if (left.length > 0) arguments_ = subarray(left, 1);
  if (left.length === 0) return null;
  const text = contentsScanFindText(self, left[0], names);
  if (text === null) return null;
  const left2 = arguments_;
  if (left2.length > 0) arguments_ = subarray(left2, 1);
  if (left2.length > 0) {
    const base = left2[0];
    const base2 = contentsScanFindText(self, base, names);
    if (base2 === null) return null;
    return self.input.writeUrl(text.bytes(), base2.bytes());
  }
  return self.input.writeUrl(text.bytes(), null);
}

function contentsScanFindUrlOfFileBeside(self: Pinned<ContentsScan>, call: CallId): Pinned<Buf> | null {
  const fileNamedByOwnUrl = self.findFileNamedByOwnUrl(call);
  if (fileNamedByOwnUrl === null) return null;
  const name = fileNamedByOwnUrl[1];
  const name2 = self.request.atoms.bytes(name);
  const fileUrl = writeFileUrl(concat(letters("/"), name2).bytes());
  if (fileUrl === null) return null;
  const buffer = pinned(concat(letters("file:///"), name2));
  const isEscaped = !isSame(fileUrl.bytes(), buffer.bytes());
  if (isEscaped) return null;
  const path: Pinned<Buf> | null = orNull(() => self.input.findPathAtRunTime(self.levelsAboveRoot), ThrownRangeUsize);
  if (path === null) return null;
  const path2 = pinned(withSeparatorsOfProgram(path.bytes()));
  const folder = pinned(Buf.of(parentDirectory(path2.bytes())));
  const paths = resolvePaths([folder, Buf.of(name2)]);
  if (paths === null) return null;
  return writeFileUrl(paths.bytes());
}

function contentsScanFindHref(self: Pinned<ContentsScan>, url: ExprId, names: Pinned<Vec<SymbolId>>): Pinned<Buf> | null {
  const hir = self.request.hir;
  const id = self.findValueUnderName(url);
  const kind = hir.exprs[id].kind;
  let makesUrl: boolean;
  if (kind.kind === ExprKindTag.New) {
    const call = kind.value;
    makesUrl = self.findConstructorCalled(call) === Constructor.Url;
  } else if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    const function_ = contentsScanFindExportOf(self, workerBuiltins().urls, hir.calls[call].callee);
    makesUrl = function_ !== null && isText(function_, "pathToFileURL");
  } else {
    makesUrl = false;
  }
  const buf = makesUrl ? contentsScanFindText(self, url, names) : undefined;
  if (buf === undefined) return null;
  return buf;
}

function contentsScanFindTextOfMember(self: Pinned<ContentsScan>, member: ExprId, names: Pinned<Vec<SymbolId>>): Pinned<Buf> | null {
  const { hir, bound, atoms } = self.request;
  const separator = contentsScanFindSeparator(self, member);
  if (separator !== null) return separator;
  const key = fileInMemberKey(hir, member);
  if (key === null) return null;
  if (key[1].kind !== MemberKeyKind.Name) return null;
  const object = key[0];
  const name = getValueOfMemberKey(key[1]);
  const object2 = fileInSkipTypeAssertions(hir, object);
  const atomsName = atoms.bytes(name);
  if (hir.exprs[object2].kind.kind !== ExprKindTag.ImportMeta) {
    if (isText(atomsName, "href")) return contentsScanFindHref(self, object2, names);
    if (isText(atomsName, "pathname")) {
      const url = contentsScanFindHref(self, object2, names);
      if (url === null) return null;
      const written = stripPrefix(url.bytes(), "file://");
      if (written === null) return null;
      const isWhole = indexOfAny(written, letters("?#")) === null;
      return startsWithText(written, "/") && isWhole ? Buf.of(written) : null;
    }
    return null;
  }
  if (bound.importMetaMayBeModified()) return null;
  const path: Pinned<Buf> | null = orNull(() => self.input.findPathAtRunTime(self.levelsAboveRoot), ThrownRangeUsize);
  if (path === null) return null;
  const withSlashes = pinned(withSeparatorsOfProgram(path.bytes()));
  const seesBackslashes = !isSame(withSlashes.bytes(), path.bytes());
  if (isText(atomsName, "path") || isText(atomsName, "filename")) return path;
  if (isText(atomsName, "dir") || isText(atomsName, "dirname")) {
    const folder = parentDirectory(withSlashes.bytes());
    return withSeparatorsOfHost(folder, seesBackslashes);
  }
  if (isText(atomsName, "url")) return writeFileUrl(withSlashes.bytes());
  return null;
}

function contentsScanFindTextsBehindObjectUrl(self: Pinned<ContentsScan>, url: ExprId): [Pinned<Vec<Pinned<Buf>>>, SemaAtom | null] | null {
  const hir = self.request.hir;
  const known = workerBuiltins();
  const id = self.findValueUnderName(url);
  const kind = hir.exprs[id].kind;
  let call: CallId;
  if (kind.kind === ExprKindTag.Call) {
    call = kind.value;
  } else if (kind.kind === ExprKindTag.New && self.findConstructorCalled(kind.value) === Constructor.Url) {
    const call2 = kind.value;
    const range = hir.calls[call2].args.range();
    const all = hir.ids;
    const [from, to] = range;
    let arguments_ = subarray(all, from, to);
    const left = arguments_;
    if (left.length > 0) arguments_ = subarray(left, 1);
    if (left.length === 0) return null;
    const left2 = arguments_;
    if (left2.length > 0) arguments_ = subarray(left2, 1);
    const written = left2.length === 0 ? left[0] : null;
    if (written === null) return null;
    const id = self.findValueUnderName(written);
    const kind2 = hir.exprs[id].kind;
    if (kind2.kind !== ExprKindTag.Call) return null;
    call = kind2.value;
  } else {
    return null;
  }
  const builtinNamed = contentsScanFindBuiltinNamed(self, hir.calls[call].callee);
  if (builtinNamed === null) return null;
  const objectUrlMaker = known.objectUrlMaker;
  if (objectUrlMaker === null) return null;
  if (builtinNamed !== objectUrlMaker) return null;
  const [from, to]: [usize, usize] = hir.calls[call].args.range();
  const range = hir.calls[call].args.range();
  const ids = hir.ids;
  const [rangeFrom, rangeTo] = range;
  if (rangeFrom >= rangeTo) return null;
  const blob = self.findValueUnderName(exprIdFrom(ids[rangeFrom]));
  const kind2 = hir.exprs[blob].kind;
  if (kind2.kind !== ExprKindTag.New) return null;
  const blob2 = kind2.value;
  const named = contentsScanFindBuiltinNamed(self, hir.calls[blob2].callee);
  if (named === null) return null;
  const blobConstructor = known.blobConstructor;
  if (blobConstructor === null) return null;
  if (named !== blobConstructor) return null;
  const range2 = hir.calls[blob2].args.range();
  const ids2 = hir.ids;
  const [from2, to2] = range2;
  const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
  vec.reserve(Math.max(to2 - from2, 0));
  for (let i = from2; i < to2; i++) vec.push(exprIdFrom(ids2[i]));
  let arguments_ = vec.all();
  const left = arguments_;
  if (left.length > 0) arguments_ = subarray(left, 1);
  if (left.length === 0) return null;
  const parts = fileInSkipTypeAssertions(hir, left[0]);
  const kind3 = hir.exprs[parts].kind;
  if (kind3.kind !== ExprKindTag.Array) return null;
  const parts2 = kind3.value;
  const left2 = arguments_;
  if (left2.length > 0) arguments_ = subarray(left2, 1);
  let type: SemaAtom | null;
  if (left2.length > 0) {
    const options = left2[0];
    const typeOfBlob = contentsScanFindTypeOfBlob(self, options);
    if (typeOfBlob === undefined) return null;
    type = typeOfBlob;
  } else {
    type = null;
  }
  if (parts2.len === 1) {
    const valuesGiven = contentsScanFindValuesGiven(self, fileInIdAt(hir, parts2, 0)).all();
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const item of valuesGiven) {
      const text = contentsScanFindText(self, item, pinned(new Vec<u32>()));
      if (text === null) continue;
      vec.push(text);
    }
    return [vec, type];
  }
  const contents = pinned(new Buf());
  const range3 = parts2.range();
  const ids3 = hir.ids;
  const [from3, to3] = range3;
  for (let i = from3; i < to3; i++) {
    const part = exprIdFrom(ids3[i]);
    const text = contentsScanFindText(self, part, pinned(new Vec<u32>()));
    if (text === null) return null;
    contents.add(text.bytes());
    text.length = 0;
  }
  return [vecOf([contents]), type];
}

function contentsScanFindTypeOfBlob(self: Pinned<ContentsScan>, options: ExprId): SemaAtom | null | undefined {
  const { hir, atoms } = self.request;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, options)].kind;
  if (kind.kind !== ExprKindTag.Object) return undefined;
  const properties = kind.value;
  let type: SemaAtom | null = null;
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  for (let i = from; i < end; i++) {
    const property = hir.props[propIdFrom(i)];
    const { kind: x, key: x2 } = property;
    if (!(x === PropKind.Init && x2.kind === PropKeyKind.Name)) return undefined;
    const name = x2.value;
    if (isText(atoms.bytes(name), "type")) {
      const constantText = self.findConstantText(property.value);
      if (constantText === null) return undefined;
      type = constantText;
    }
  }
  return type;
}
