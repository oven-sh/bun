"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Vec, pinned, reversePart } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { contains, containsChar, split } from "../../bun-core/string/immutable.ts";
import { u32Cmp } from "../../common/answers.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet, IntoIter } from "../../model/std/collections/hash/set.ts";
import { type SemaAtom, URL, meta_dir, meta_dirname, meta_filename, path, url } from "../atom.ts";
import { OfSymbolId, ParentKind, type SymbolId } from "../bind/index.ts";
import { BindingInitializerKind, BindingTag, CommonJsVariable } from "../bind/runtime.ts";
import { type Constant, ConstantKind, FoldedValueKind, getValueOfConstant, getValueOfFoldedValue } from "../fold.ts";
import { Passes, findMembersBelowModule } from "../fold/string-affixes.ts";
import {
  BinOp,
  type Call,
  type CallId,
  type ExprId,
  ExprKindTag,
  PatKindTag,
  PropKeyKind,
  StmtKindTag,
  atomFrom,
  exprIdFrom,
  fileInTemplateTexts,
} from "../hir.ts";
import {
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../hir/expr-flags.ts";
import { fileInRuntimePropertyKey } from "../hir/runtime-syntax.ts";
import { NamedPath, type ScanInputs } from "../import-sites.ts";
import { namesOwnUrl } from "./alternatives.ts";
import { followInitializedBindings, isFreeCommonJs, isFreeName } from "./call-sites.ts";
import { type TextsOfFile, findConstant, isBunFunction, isFsFunction, opensForReadingOnly, skipToCalled } from "./changed-files.ts";
import { isExported } from "./parameters.ts";
import { sharedSortUnstable } from "../util.ts";

const MODULES_OF_DATABASES: [Bytes, Bytes] = [letters("bun:sqlite"), letters("node:sqlite")];

const COLLECT_CANDIDATES_TABLE: Lasting<Bytes[]> = [MODULES_OF_DATABASES[0], MODULES_OF_DATABASES[1]];

const MODULES_OF_PROCESSES: [Bytes, Bytes] = [letters("child_process"), letters("node:child_process")];

const STARTS_PROCESS_TABLE: Lasting<Bytes[]> = [MODULES_OF_PROCESSES[0], MODULES_OF_PROCESSES[1]];

const STARTS_PROCESS_SPAWN_ETC: Lasting<Bytes[]> = [letters("spawn"), letters("spawnSync")];

const MODULES_OF_PROMISES: [Bytes, Bytes] = [letters("util"), letters("node:util")];

const STARTS_PROCESS_TABLE_3: Lasting<Bytes[]> = [MODULES_OF_PROMISES[0], MODULES_OF_PROMISES[1]];

const LONGEST_CHAIN: usize = 6;

export class Candidate implements Value {
  constructor(
    readonly operand: ExprId,
    readonly callee: ExprId | null,
    readonly isNamedByArguments: boolean,
    readonly isNeededOnDisk: boolean,
  ) {}

  findArgument(): [ExprId, ExprId | null] | null {
    "use inline";
    const isArgument = !this.isNamedByArguments && !this.isNeededOnDisk;
    return isArgument ? [this.operand, this.callee] : null;
  }
}

export function collectCandidates(
  inputs: Pinned<ScanInputs>,
  e: ExprId,
  candidates: Pinned<Vec<Candidate>>,
  created: Pinned<Vec<ExprId>>,
): void {
  const hir = inputs.hir;
  const kind = hir.exprs[e].kind;
  let call: Call;
  matched: {
    switch (kind.kind) {
      case ExprKindTag.Call: {
        const call2 = kind.value;
        call = hir.calls[call2];
        break matched;
      }
      case ExprKindTag.New: {
        const call2 = kind.value;
        call = hir.calls[call2];
        break matched;
      }
      case ExprKindTag.TaggedTemplate: {
        const call = kind.value;
        const call2 = hir.calls[call];
        const callee = skipToCalled(hir, call2.callee);
        const range = call2.args.range();
        const all = hir.ids;
        const [from, to] = range;
        if (anyFrom(from, to, i => leadsToOwnFolder(inputs, exprIdFrom(all[i]), LONGEST_CHAIN)) && isShell(inputs, callee)) {
          const range = call2.args.range();
          const ids = hir.ids;
          const [rangeFrom, rangeTo] = range;
          for (let i = rangeFrom; i < rangeTo; i++) {
            const operand = exprIdFrom(ids[i]);
            if (!leadsToOwnFolder(inputs, operand, LONGEST_CHAIN)) continue;
            candidates.push(new Candidate(operand, callee, /* isNamedByArguments */ false, /* isNeededOnDisk */ true));
          }
        }
        return;
      }
      case ExprKindTag.Dot:
        if (!isOwnPathName(kind.name)) return;
        break;
      case ExprKindTag.Ident:
      case ExprKindTag.Template:
        break;
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Add) break;
        return;
      default:
        return;
    }
    if (isHandedOn(inputs, e) && leadsToOwnFolder(inputs, e, LONGEST_CHAIN)) {
      const callee: ExprId | null = null as u32 | null;
      candidates.push(new Candidate(/* operand */ e, callee, /* isNamedByArguments */ false, /* isNeededOnDisk */ false));
    }
    return;
  }
  let namesOwnFolder: boolean = false;
  const range = call.args.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const argument = exprIdFrom(all[i]);
    const more = leadsToOwnFolder(inputs, argument, LONGEST_CHAIN);
    namesOwnFolder ||= more;
  }
  if (!namesOwnFolder && !leadsToOwnFolder(inputs, e, LONGEST_CHAIN)) return;
  const callee = skipToCalled(hir, fileInSkipTypeAssertions(hir, call.callee));
  if (isPathFunction(inputs, callee)) {
    if (isHandedOn(inputs, e)) {
      const callee: ExprId | null = null as u32 | null;
      candidates.push(new Candidate(/* operand */ e, callee, /* isNamedByArguments */ false, /* isNeededOnDisk */ false));
    }
    return;
  }
  if (needsPathsOnDisk(inputs, callee)) {
    const range = call.args.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    for (let i = rangeFrom; i < to; i++) {
      const operand = exprIdFrom(ids[i]);
      if (!leadsToOwnFolder(inputs, operand, LONGEST_CHAIN)) continue;
      candidates.push(new Candidate(operand, callee, /* isNamedByArguments */ false, /* isNeededOnDisk */ true));
    }
    return;
  }
  if (hir.exprs[e].kind.kind === ExprKindTag.New && namesFunctionOf(inputs, callee, [letters("node:sqlite")])) {
    const [from2, to]: [usize, usize] = call.args.range();
    const range = call.args.range();
    const ids = hir.ids;
    const [rangeFrom, rangeTo] = range;
    const from3 = rangeFrom + 1;
    if (opensForReadingOnly(inputs, from3 < rangeTo ? exprIdFrom(ids[from3]) : null)) {
      const range = call.args.range();
      const ids2 = hir.ids;
      const [rangeFrom, to] = range;
      const count = Math.min(to - rangeFrom, 1);
      for (let i = 0; i < count; i++) {
        const operand = exprIdFrom(ids2[rangeFrom + i]);
        if (!leadsToOwnFolder(inputs, operand, LONGEST_CHAIN)) continue;
        candidates.push(new Candidate(operand, callee, /* isNamedByArguments */ false, /* isNeededOnDisk */ true));
      }
      return;
    }
  }
  if (hir.exprs[e].kind.kind === ExprKindTag.New && namesFunctionOf(inputs, callee, COLLECT_CANDIDATES_TABLE)) {
    const [from2, to]: [usize, usize] = call.args.range();
    const range = call.args.range();
    const ids = hir.ids;
    const [rangeFrom, rangeTo] = range;
    const from3 = rangeFrom + 1;
    if (!opensForReadingOnly(inputs, from3 < rangeTo ? exprIdFrom(ids[from3]) : null)) {
      const [from2, to]: [usize, usize] = call.args.range();
      const range = call.args.range();
      const ids2 = hir.ids;
      const [rangeFrom, to2] = range;
      if (rangeFrom < to2) created.push(exprIdFrom(ids2[rangeFrom]));
    }
  }
  const callRange = call.args.range();
  const ids = hir.ids;
  const [callRangeFrom, callRangeTo] = callRange;
  for (let i = callRangeFrom; i < callRangeTo; i++) {
    const argument = exprIdFrom(ids[i]);
    if (leadsToOwnFolder(inputs, argument, LONGEST_CHAIN)) {
      const callee2: ExprId | null = callee;
      candidates.push(new Candidate(/* operand */ argument, callee2, /* isNamedByArguments */ false, /* isNeededOnDisk */ false));
    }
  }
  if (namesOwnFolder) candidates.push(new Candidate(/* operand */ e, callee, /* isNamedByArguments */ true, /* isNeededOnDisk */ false));
}

function isOwnPathName(name: SemaAtom): boolean {
  "use inline";
  if (name === meta_dir || name === meta_dirname || name === meta_filename || name === path || name === url) return true;
  return false;
}

export function findDatabaseRead(inputs: Pinned<ScanInputs>, e: ExprId): ExprId | null {
  const hir = inputs.hir;
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.New) return null;
  const call = kind.value;
  const range = hir.calls[call].args.range();
  const all = hir.ids;
  const [from, to] = range;
  let arguments_ = subarray(all, from, to);
  const left = arguments_;
  if (left.length > 0) arguments_ = subarray(left, 1);
  if (left.length === 0) return null;
  const path = left[0];
  const left2 = arguments_;
  if (left2.length > 0) arguments_ = subarray(left2, 1);
  const readsAlone = opensForReadingOnly(inputs, left2.length > 0 ? left2[0] : null);
  const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
  return readsAlone && namesFunctionOf(inputs, callee, [letters("bun:sqlite")]) ? path : null;
}

function isHandedOn(inputs: Pinned<ScanInputs>, e: ExprId): boolean {
  const { hir, bound } = inputs;
  let e2: ExprId = e;
  for (let i = 0; i < LONGEST_CHAIN; i++) {
    const parentOfExpr = bound.parentOfExpr(e2);
    let above: ExprId;
    switch (parentOfExpr.kind) {
      case ParentKind.Expr:
        above = parentOfExpr.value;
        break;
      case ParentKind.VarInit: {
        const declaration = parentOfExpr.value;
        const pattern = hir.varDecls[declaration].pat;
        if (hir.pats[pattern].kind.kind !== PatKindTag.Ident) return false;
        const initializedBinding = bound.initializedBinding(pattern);
        return initializedBinding.kind === BindingTag.Symbol && isExported(hir, bound, initializedBinding.value);
      }
      case ParentKind.Stmt: {
        const statement = parentOfExpr.value;
        if (hir.stmts[statement].kind.kind === StmtKindTag.Return) return true;
        return false;
      }
      case ParentKind.None:
        return false;
      default:
        return true;
    }
    const kind = hir.exprs[above].kind;
    switch (kind.kind) {
      case ExprKindTag.Array:
        return true;
      case ExprKindTag.Assign:
        if (kind.op === 255) return kind.value === e2;
        break;
      case ExprKindTag.Cond:
        e2 = above;
        continue;
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Or || kind.op === BinOp.And || kind.op === BinOp.Nullish) {
          e2 = above;
          continue;
        }
        break;
    }
    if (fileInTypeAssertionOperand(hir, above) !== null) {
      e2 = above;
      continue;
    }
    return false;
  }
  return true;
}

export function findNamedPaths(
  inputs: Pinned<ScanInputs>,
  texts: Pinned<TextsOfFile>,
  candidate: Candidate,
  named: Pinned<Vec<NamedPath>>,
): void {
  const receiver = candidate.isNamedByArguments ? null : findReceiver(inputs, candidate);
  const isPassedToPackage = receiver !== null && comesFromPackage(inputs, receiver, LONGEST_CHAIN);
  const isNeededOnDisk = candidate.isNeededOnDisk || (receiver !== null && needsPathsOnDisk(inputs, receiver));
  const becomesWorkingFolder2 = isNeededOnDisk && becomesWorkingFolder(inputs, candidate);
  if (!candidate.isNamedByArguments) {
    const paths = becomesWorkingFolder2
      ? pinned(texts.findModuleRelativeReads(candidate.operand)).paths
      : pinned(texts.findFilesNamed(candidate.operand));
    for (const path of paths.all()) {
      named.push(new NamedPath(candidate.operand, candidate.callee, path, isPassedToPackage, isNeededOnDisk, becomesWorkingFolder2));
    }
    return;
  }
  const hir = inputs.hir;
  const kind = hir.exprs[candidate.operand].kind;
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return;
  const call = kind.value;
  const folders = pinned(new Vec<Pinned<Buf>>());
  const below = pinned(new Buf());
  const range = hir.calls[call].args.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const argument = exprIdFrom(all[i]);
    const argument2 = fileInSkipTypeAssertions(hir, argument);
    if (hir.exprs[argument2].kind.kind === ExprKindTag.Spread) return;
    const text = findText(inputs, argument2);
    if (text !== null) {
      if (!isRelativePath(text) || below.length + text.length > LONGEST_PATH) continue;
      if (below.length !== 0) below.push(ch("/"));
      below.add(text);
    } else if (folders.length === 0 && leadsToOwnFolder(inputs, argument2, LONGEST_CHAIN)) {
      const source = followInitializedBindings(hir, inputs.bound, argument2, argument2);
      if (namesOwnUrl(hir, inputs.bound, source)) {
        folders.push(Buf.ofText("."));
      } else {
        for (const path of pinned(texts.findModuleRelativeReads(argument2)).paths.all()) folders.push(Buf.of(inputs.atoms.bytes(path)));
      }
    }
  }
  if (below.length === 0) return;
  for (const folder of folders.all()) {
    const path = pinned(concat(folder.bytes(), letters("/"), below.bytes()));
    const operand = candidate.operand;
    const inputsPath = inputs.atoms.intern(path.bytes());
    named.push(new NamedPath(operand, candidate.callee, inputsPath, isPassedToPackage, isNeededOnDisk, becomesWorkingFolder2));
  }
}

export function addForwardingFunctions(inputs: Pinned<ScanInputs>, texts: Pinned<TextsOfFile>, reading: Pinned<Vec<SymbolId>>): void {
  const { hir, bound } = inputs;
  const calls = pinned(HashMap.default2<SymbolId, Pinned<Vec<CallId>>, typeof OfSymbolId>(OfSymbolId));
  for (const written of hir.exprs) {
    const kind = written.kind;
    if (kind.kind !== ExprKindTag.Call) continue;
    const call = kind.value;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const kind2 = hir.exprs[callee].kind;
    const binding = bound.binding(callee);
    if (kind2.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) {
      const function_ = binding.value;
      const callIds = calls.getOrInsertWith(function_, () => new Vec<u32>());
      callIds.push(call);
    }
  }
  const all = reading.all();
  const set = pinned(HashSet.default2<SymbolId, typeof OfSymbolId>(OfSymbolId));
  for (const value of all) set.insert(value);
  const pending = pinned(reading.clone());
  while (pending.length > 0) {
    const function_ = pending.pop();
    const finish = calls.lookUp(function_);
    const all: Lasting<Pinned<Vec<u32>>[]> = finish !== undefined ? [finish] : [];
    for (const part of all) {
      for (const call of part.all()) {
        const range = hir.calls[call].args.range();
        const ids = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const argument = exprIdFrom(ids[i]);
          const open = pinned(texts.findModuleRelativeReads(argument)).openParameters;
          for (const item of open.all()) {
            const it = texts.findFunctionOf(item);
            if (it === null) continue;
            if (!set.insert(it)) continue;
            pending.push(it);
          }
        }
      }
    }
  }
  reversePart(set.all.room, 0, set.all.length);
  const iterator: Pinned<IntoIter<SymbolId>> = new IntoIter<SymbolId>(set.all.moved());
  const vec = pinned(new Vec<u32>());
  while (iterator.reversed.length > 0) {
    const next = iterator.reversed.pop();
    vec.push(next);
  }
  reading.become(vec);
  sharedSortUnstable<SymbolId>(reading.all(), u32Cmp);
}

const LONGEST_PATH: usize = 0x200;

function findText(inputs: Pinned<ScanInputs>, e: ExprId): Bytes | null {
  const constant = inputs.decisions.constant(inputs.hir, e);
  if (
    (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String) ||
    (constant.kind === FoldedValueKind.ConstantOutsideDeadZone && constant.value.kind === ConstantKind.String)
  ) {
    const text = getValueOfConstant(getValueOfFoldedValue(constant));
    return inputs.atoms.bytes(text);
  }
  return null;
}

export function isRelativePath(text: Bytes): boolean {
  return (
    text.length !== 0 &&
    text[0] !== ch("/") &&
    !contains(text, letters("://")) &&
    !text.some(x => x < ch(" ") || x === 42 || x === 63 || x === 35 || x === 60 || x === 62 || x === 124 || x === 34)
  );
}

const MODULES_OF_PATHS: Lasting<Bytes[]> = [
  letters("path"),
  letters("node:path"),
  letters("path/posix"),
  letters("node:path/posix"),
  letters("url"),
  letters("node:url"),
];

export function findPathsCreated(
  inputs: Pinned<ScanInputs>,
  texts: Pinned<TextsOfFile>,
  operand: ExprId,
  created: Pinned<Vec<SemaAtom>>,
): void {
  const hir = inputs.hir;
  if (!leadsToOwnFolder(inputs, operand, LONGEST_CHAIN)) return;
  const paths = pinned(texts.findFilesNamed(operand));
  if (paths.length !== 0) {
    created.add(paths.all());
    return;
  }
  const written = followInitializedBindings(hir, inputs.bound, operand, operand);
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, written)].kind;
  if (kind.kind !== ExprKindTag.Call) return;
  const call = kind.value;
  const range = hir.calls[call].args.range();
  const all = hir.ids;
  const [from, to] = range;
  const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
  vec.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) vec.push(exprIdFrom(all[i]));
  let arguments_ = vec.all();
  const left = arguments_;
  if (left.length > 0) arguments_ = subarray(left, 1);
  if (left.length === 0) return;
  const first = left[0];
  const below = pinned(new Vec<Bytes>());
  for (const item of arguments_) {
    const text = findText(inputs, fileInSkipTypeAssertions(hir, item));
    if (text === null) break;
    if (!isRelativePath(text)) continue;
    below.push(text);
  }
  for (const folder of pinned(texts.findModuleRelativeReads(first)).paths.all()) {
    const inputsFolder = inputs.atoms.bytes(folder);
    if (!isText(inputsFolder, ".") || below.length !== 0) {
      const vec = pinned(new Vec<Bytes>());
      vec.pushAll(inputsFolder);
      vec.add(below.all());
      const path = pinned(new Buf());
      let isFirst = true;
      for (const item of vec.all()) {
        if (!isFirst) path.push(ch("/"));
        isFirst = false;
        path.add(item);
      }
      created.push(inputs.atoms.intern(path.bytes()));
    }
  }
}

function findReceiver(inputs: Pinned<ScanInputs>, candidate: Candidate): ExprId | null {
  const { hir, bound } = inputs;
  if (candidate.callee !== null) return candidate.callee;
  let e: ExprId = candidate.operand;
  for (let i = 0; i < LONGEST_CHAIN; i++) {
    const parentExpr: ExprId | null = bound.parentExpr(e);
    if (parentExpr === null) return null;
    e = parentExpr;
    const kind = hir.exprs[e].kind;
    let call: CallId;
    arm: {
      switch (kind.kind) {
        case ExprKindTag.Call:
          call = kind.value;
          break arm;
        case ExprKindTag.New:
          call = kind.value;
          break arm;
        case ExprKindTag.Object:
        case ExprKindTag.Array:
        case ExprKindTag.Spread:
        case ExprKindTag.Cond:
          continue;
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Or || kind.op === BinOp.And || kind.op === BinOp.Nullish) continue;
          break;
      }
      if (fileInTypeAssertionOperand(hir, e) !== null) continue;
      return null;
    }
    return hir.calls[call].callee;
  }
  return null;
}

function startsProcess(inputs: Pinned<ScanInputs>, callee: ExprId): boolean {
  const { hir, bound } = inputs;
  const callee2 = skipToCalled(hir, fileInSkipTypeAssertions(hir, callee));
  if (namesFunctionOf(inputs, callee2, STARTS_PROCESS_TABLE) || isBunFunction(inputs, callee2, STARTS_PROCESS_SPAWN_ETC)) return true;
  const made = followInitializedBindings(hir, bound, callee2, callee2);
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, made)].kind;
  if (kind.kind !== ExprKindTag.Call) return false;
  const call = kind.value;
  const call2 = hir.calls[call];
  const maker = skipToCalled(hir, fileInSkipTypeAssertions(hir, call2.callee));
  if (!namesFunctionOf(inputs, maker, STARTS_PROCESS_TABLE_3)) return false;
  const range = call2.args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  return rangeFrom < to && namesFunctionOf(inputs, exprIdFrom(ids[rangeFrom]), STARTS_PROCESS_TABLE);
}

function becomesWorkingFolder(inputs: Pinned<ScanInputs>, candidate: Candidate): boolean {
  const { hir, bound, atoms } = inputs;
  const callee = candidate.callee;
  if (callee !== null) return findShellCommand(inputs, callee) !== null;
  let e: ExprId = candidate.operand;
  for (let i = 0; i < LONGEST_CHAIN; i++) {
    const parentOfExpr = bound.parentOfExpr(e);
    if (parentOfExpr.kind === ParentKind.Expr) {
      e = parentOfExpr.value;
    } else {
      if (parentOfExpr.kind === ParentKind.Prop) {
        const property = parentOfExpr.value;
        const propertyKey = fileInRuntimePropertyKey(hir, property);
        if (propertyKey.kind === PropKeyKind.Name) {
          const name = propertyKey.value;
          if (isText(atoms.bytes(name), "cwd")) return true;
        }
        return false;
      }
      return false;
    }
    const kind = hir.exprs[e].kind;
    if (kind.kind === ExprKindTag.Array || kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New) return false;
  }
  return false;
}

function isShell(inputs: Pinned<ScanInputs>, callee: ExprId): boolean {
  return isBunFunction(inputs, callee, [letters("$")]);
}

function findShellCommand(inputs: Pinned<ScanInputs>, callee: ExprId): ExprId | null {
  const { hir, atoms } = inputs;
  const key = fileInMemberKey(hir, callee);
  if (key === null) return null;
  if (key[1].kind !== MemberKeyKind.Name) return null;
  const command = key[0];
  const method = getValueOfMemberKey(key[1]);
  const command2 = fileInSkipTypeAssertions(hir, command);
  const kind = hir.exprs[command2].kind;
  if (kind.kind !== ExprKindTag.TaggedTemplate) return null;
  const call = kind.value;
  const isCommand = isText(atoms.bytes(method), "cwd") && isShell(inputs, skipToCalled(hir, hir.calls[call].callee));
  return isCommand ? command2 : null;
}

function needsPathsOnDisk(inputs: Pinned<ScanInputs>, callee: ExprId): boolean {
  const hir = inputs.hir;
  const called = skipToCalled(hir, fileInSkipTypeAssertions(hir, callee));
  return (
    startsProcess(inputs, callee) ||
    isBunFunction(inputs, called, [letters("build")]) ||
    isFsFunction(inputs, called, [letters("watch")]) ||
    findShellCommand(inputs, called) !== null
  );
}

function comesFromPackage(inputs: Pinned<ScanInputs>, e: ExprId, stepsLeft: usize): boolean {
  const { hir, bound, atoms } = inputs;
  const e2 = skipToCalled(hir, fileInSkipTypeAssertions(hir, e));
  if (stepsLeft < 1) return false;
  const stepsLeft2 = stepsLeft - 1;
  const isPackage = (specifier: SemaAtom): boolean => namesPackage(atoms.bytes(specifier));
  const findConstant2 = (e: ExprId): Constant | null => findConstant(inputs, e);
  const passes = new Passes(true, true);
  if (findMembersBelowModule(hir, bound, e2, findConstant2, isPackage, passes) !== null) return true;
  const kind = hir.exprs[e2].kind;
  let call: CallId;
  switch (kind.kind) {
    case ExprKindTag.Dot:
      return comesFromPackage(inputs, kind.obj, stepsLeft2);
    case ExprKindTag.Index:
      return comesFromPackage(inputs, kind.obj, stepsLeft2);
    case ExprKindTag.Call:
      call = kind.value;
      break;
    case ExprKindTag.New:
      call = kind.value;
      break;
    case ExprKindTag.Await: {
      const awaited = kind.value;
      return comesFromPackage(inputs, awaited, stepsLeft2);
    }
    case ExprKindTag.Ident: {
      const binding = bound.binding(e2);
      if (binding.kind === BindingTag.Symbol) {
        const symbol = binding.value;
        const bindingInitializer = bound.bindingInitializer(hir, symbol);
        if (
          bindingInitializer.kind === BindingInitializerKind.Expression ||
          bindingInitializer.kind === BindingInitializerKind.PatternProperty
        ) {
          const source =
            bindingInitializer.kind === BindingInitializerKind.Expression
              ? bindingInitializer.value
              : bindingInitializer.kind === BindingInitializerKind.PatternProperty
                ? bindingInitializer.source
                : unreachable();
          return comesFromPackage(inputs, source, stepsLeft2);
        }
        return false;
      }
      return false;
    }
    default:
      return false;
  }
  return comesFromPackage(inputs, hir.calls[call].callee, stepsLeft2);
}

function namesPackage(specifier: Bytes): boolean {
  const package_ = split(specifier, letters("/")).next();
  const holds = specifier.length !== 0 && !(specifier[0] === 46 || specifier[0] === 47 || specifier[0] === 35);
  return holds && !containsChar(specifier, ch(":")) && !(package_ !== null && BUILTIN_MODULES.some(other => isSame(other, package_)));
}

const BUILTIN_MODULES: Lasting<Bytes[]> = [
  letters("assert"),
  letters("async_hooks"),
  letters("buffer"),
  letters("bun"),
  letters("child_process"),
  letters("cluster"),
  letters("console"),
  letters("constants"),
  letters("crypto"),
  letters("dgram"),
  letters("diagnostics_channel"),
  letters("dns"),
  letters("domain"),
  letters("events"),
  letters("fs"),
  letters("http"),
  letters("http2"),
  letters("https"),
  letters("inspector"),
  letters("module"),
  letters("net"),
  letters("os"),
  letters("path"),
  letters("perf_hooks"),
  letters("process"),
  letters("punycode"),
  letters("querystring"),
  letters("readline"),
  letters("repl"),
  letters("stream"),
  letters("string_decoder"),
  letters("timers"),
  letters("tls"),
  letters("tty"),
  letters("url"),
  letters("util"),
  letters("v8"),
  letters("vm"),
  letters("worker_threads"),
  letters("zlib"),
];

function isPathFunction(inputs: Pinned<ScanInputs>, callee: ExprId): boolean {
  "use inline";
  return isFreeName(inputs.hir, inputs.bound, callee, [URL]) || namesFunctionOf(inputs, callee, MODULES_OF_PATHS);
}

function namesFunctionOf(inputs: Pinned<ScanInputs>, callee: ExprId, modules: Lasting<Bytes[]>): boolean {
  const { hir, bound, atoms } = inputs;
  const isModule = (specifier: SemaAtom): boolean => {
    const bytes = atoms.bytes(specifier);
    return modules.some(other => isSame(other, bytes));
  };
  const findConstant2 = (e: ExprId): Constant | null => findConstant(inputs, e);
  const passes = new Passes(true, true);
  return findMembersBelowModule(hir, bound, callee, findConstant2, isModule, passes) !== null;
}

export function mayLeadToOwnFolder(inputs: Pinned<ScanInputs>, e: ExprId): boolean {
  return leadsToOwnFolder(inputs, e, LONGEST_CHAIN);
}

function leadsToOwnFolder(inputs: Pinned<ScanInputs>, e: ExprId, stepsLeft: usize): boolean {
  const { hir, bound } = inputs;
  const e2 = fileInSkipTypeAssertions(hir, e);
  if (stepsLeft < 1) return false;
  const stepsLeft2 = stepsLeft - 1;
  const kind = hir.exprs[e2].kind;
  switch (kind.kind) {
    case ExprKindTag.Ident: {
      if (isFreeCommonJs(hir, bound, e2, CommonJsVariable.Dirname) || isFreeCommonJs(hir, bound, e2, CommonJsVariable.Filename))
        return true;
      const binding = bound.binding(e2);
      if (binding.kind === BindingTag.Symbol) {
        const symbol = binding.value;
        const bindingInitializer = bound.bindingInitializer(hir, symbol);
        if (
          bindingInitializer.kind === BindingInitializerKind.Expression &&
          leadsToOwnFolder(inputs, bindingInitializer.value, stepsLeft2)
        ) {
          return true;
        }
        return false;
      }
      return false;
    }
    case ExprKindTag.Dot: {
      const obj = fileInSkipTypeAssertions(hir, kind.obj);
      return hir.exprs[obj].kind.kind === ExprKindTag.ImportMeta || isFreeCommonJs(hir, bound, obj, CommonJsVariable.Module);
    }
    case ExprKindTag.Call: {
      const call = kind.value;
      const range = hir.calls[call].args.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      return rangeFrom < to && leadsToOwnFolder(inputs, exprIdFrom(ids[rangeFrom]), stepsLeft2);
    }
    case ExprKindTag.New: {
      const call = kind.value;
      const range = hir.calls[call].args.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      const from2 = rangeFrom + 1;
      return from2 < to && leadsToOwnFolder(inputs, exprIdFrom(ids[from2]), stepsLeft2);
    }
    case ExprKindTag.Template: {
      const exprs = kind.exprs;
      const range = fileInTemplateTexts(hir, exprs).range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      const startsWithText = rangeFrom < to && inputs.atoms.bytes(atomFrom(ids[rangeFrom])).length !== 0;
      if (startsWithText) return false;
      const exprsFrom = exprs.range()[0];
      const exprsRange = exprs.range();
      const ids2 = hir.ids;
      const [exprsRangeFrom, exprsRangeTo] = exprsRange;
      return exprsRangeFrom < exprsRangeTo && leadsToOwnFolder(inputs, exprIdFrom(ids2[exprsRangeFrom]), stepsLeft2);
    }
    case ExprKindTag.Binary:
      if (kind.op === BinOp.Add) return leadsToOwnFolder(inputs, kind.left, stepsLeft2);
      break;
  }
  return false;
}
