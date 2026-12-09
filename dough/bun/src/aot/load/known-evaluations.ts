"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, trimAscii, trimAsciiStart } from "../../../rust/buf.ts";
import {
  type Bytes,
  bytesOf,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiBlank,
  isAsciiDigit,
  isText,
  startsWithText,
} from "../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../rust/core.ts";
import { lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { Vec, chunkByList, partitionPoint, pinned, reversePart, sortPart, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, int, letters, subarray } from "dough";
import { declares } from "./import-functions.ts";
import { Evaluator, TEXT_PER_SOURCE } from "./known-evaluations/evaluator.ts";
import { ScriptsScript, lastStatement, renameCommonjsNames } from "./known-evaluations/scripts.ts";
import { finishFile } from "./react-compiler/module-items.ts";
import { contains, indexOf, indexOfAny, split } from "../../bun-core/string/immutable.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import type { Rc } from "../../model/alloc/rcs/rc.ts";
import { describeRegexpSyntaxError } from "../../model/aot-interface/engine/shared.ts";
import { Split } from "../../model/core/slice/iter.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet, IntoIter } from "../../model/std/collections/hash/set.ts";
import {
  type Interner,
  KNOWN_Function,
  KNOWN_arguments,
  KNOWN_eval,
  OfU32,
  type SemaAtom,
  exports,
  globalThis,
  module,
  require,
} from "../../sema/atom.ts";
import { ConstantKind } from "../../sema/fold.ts";
import {
  BinOp,
  type CallId,
  Chain,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FnBodyKind,
  type FnId,
  FnKind,
  type ImportedConstant,
  type ImportedName,
  Keyword,
  KnownEvaluation,
  OfCallId,
  PatKindTag,
  StmtKindTag,
  TypeNodeKindTag,
  UnOp,
  arenaFewFromIterIn_ImportedNameHashSetIntoIterImportedName,
  callIdCmp,
  exprIdFrom,
  exprIdIsSome,
  exprIdSome,
  fileInExpr,
  fileInFromFile,
  fileInList,
  fileInTy,
  fileInWrittenTextEnd,
  paramIdFrom,
  stmtIdFrom,
} from "../../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../../sema/hir/expr-flags.ts";
import type { FileInGrowable, FileInInArena } from "../../sema/node.ts";
import { AppendedExpression } from "../../sema/parser/parser/index.ts";
import { parseAppendedExpressions } from "../../sema/parser/summarize/compile.ts";
import { TreeChange } from "../../sema/resolve/code-host.ts";

const MAX_NESTED_TEXTS: u32 = 8;

export class CodeBeside implements Value {
  constructor(
    readonly path: Bytes,
    readonly readFile: (a: Bytes) => Pinned<Buf> | null,
  ) {}
}

function evaluatingKindCmp(self: EvaluatingKind, other: EvaluatingKind): int {
  return orderOf(self, other);
}

export const enum EvaluatingKind {
  DirectEval,
  Function,
  IndirectEval,
}

export class EvaluatingCall implements Value {
  constructor(
    readonly call: CallId,
    readonly kind: EvaluatingKind,
    readonly functions: Pinned<Vec<FnId>>,
  ) {}
}

function findNamesOfEval(hir: Pinned<FileInInArena>): Pinned<HashSet<SemaAtom, typeof OfU32>> {
  const names = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  for (const decl of hir.varDecls) {
    if (!exprIdIsSome(decl.init)) continue;
    const kind = hir.pats[decl.pat].kind;
    if (kind.kind === PatKindTag.Ident) {
      const name = kind.value;
      if (isEvalItself(hir, decl.init)) names.insert(name);
    }
  }
  for (const expression of hir.exprs) {
    const kind = expression.kind;
    if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
      const { target, value } = kind;
      const kind2 = hir.exprs[target].kind;
      if (kind2.kind === ExprKindTag.Ident) {
        const name = kind2.value;
        if (isEvalItself(hir, value)) names.insert(name);
      }
    }
  }
  names.remove(KNOWN_eval);
  return names;
}

function isEvalItself(hir: Pinned<FileInInArena>, expression: ExprId): boolean {
  const expression2 = fileInSkipTypeAssertions(hir, expression);
  const kind = hir.exprs[expression2].kind;
  return (kind.kind === ExprKindTag.Ident && kind.value === KNOWN_eval) || isIndirectEval(hir, expression2);
}

function isIndirectEval(hir: Pinned<FileInInArena>, callee: ExprId): boolean {
  const kind = hir.exprs[callee].kind;
  if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma) return isEvalItself(hir, kind.right);
  if (kind.kind === ExprKindTag.Dot && kind.name === KNOWN_eval && kind.chain === Chain.No) {
    const obj = kind.obj;
    const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, obj)].kind;
    if (kind2.kind === ExprKindTag.Ident && kind2.value === globalThis) return true;
    return false;
  }
  return false;
}

function findEvaluatingCalls(hir: Pinned<FileInInArena>): Vec<EvaluatingCall> {
  const found = pinned(new Vec<[u32, u32, EvaluatingKind]>());
  const namesOfEval = findNamesOfEval(hir);
  for (const expression of hir.exprs) {
    const kind = expression.kind;
    let call: u32;
    let isNew: boolean;
    if (kind.kind === ExprKindTag.Call) {
      call = kind.value;
      isNew = false;
    } else if (kind.kind === ExprKindTag.New) {
      call = kind.value;
      isNew = true;
    } else {
      continue;
    }
    if (hir.calls[call].chain !== Chain.No || hir.calls[call].args.isEmpty()) continue;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const kind2 = hir.exprs[callee].kind;
    switch (kind2.kind) {
      case ExprKindTag.Ident: {
        if (kind2.value === KNOWN_eval && !isNew) {
          found.push([expression.pos, call, EvaluatingKind.DirectEval]);
          continue;
        }
        if (kind2.value === KNOWN_Function) {
          found.push([expression.pos, call, EvaluatingKind.Function]);
          continue;
        }
        const name = kind2.value;
        if (!isNew) {
          if (namesOfEval.has(name)) {
            found.push([expression.pos, call, EvaluatingKind.IndirectEval]);
            continue;
          }
        }
        break;
      }
    }
    if (!isNew && isIndirectEval(hir, callee)) {
      found.push([expression.pos, call, EvaluatingKind.IndirectEval]);
      continue;
    }
  }
  const isOfFunction = (it: [u32, CallId, EvaluatingKind]): boolean => it[2] === EvaluatingKind.Function;
  if (found.all().some(x => isOfFunction(x)) && declares(hir, KNOWN_Function)) found.retain(it => !isOfFunction(it));
  if (found.length === 0) return new Vec<EvaluatingCall>();
  sortPart(found.room, 0, found.length, (x, y) => {
    return orderOf(x[0], y[0]) || callIdCmp(x[1], y[1]) || evaluatingKindCmp(x[2], y[2]);
  });
  const end = hir.fns.length;
  const ranges2 = pinned(new Vec<[u32, u32, u32]>());
  for (let item = 0; item < end; item++) {
    const f = (it: FnId): [u32, u32, FnId] | null => {
      const start = startOfCode(hir, it);
      const end = endOfBody(hir, it);
      if (end === null) return null;
      return [start, end, it];
    };
    const fnId = f(item);
    if (fnId === null) continue;
    ranges2.push(fnId);
  }
  sortPart(ranges2.room, 0, ranges2.length, (x, y) => {
    const x2 = x[0];
    const [x3, x4] = y;
    const x5 = x[1];
    return orderOf(x2, x3) || orderOf(x4, x5);
  });
  const all = ranges2.all();
  let ranges = vecOf(all).all();
  const open = pinned(new Vec<[u32, u32]>());
  const evaluatingKinds = found.all();
  const vec = pinned(new Vec<EvaluatingCall>());
  vec.reserve(evaluatingKinds.length);
  for (const [pos, call, kind] of evaluatingKinds) {
    for (;;) {
      const left = ranges;
      if (!(left.length > 0 && left[0][0] <= pos)) break;
      ranges = subarray(left, 1);
      const fnId: [u32, u32, FnId] | null = left[0];
      if (fnId === null) break;
      const [start, end, function_] = fnId;
      open.retain(outer => outer[0] > start);
      open.push([end, function_]);
    }
    open.retain(around => around[0] > pos);
    const all = open.all();
    const functions = pinned(new Vec<u32>());
    functions.reserve(all.length);
    for (const item of all) functions.push(item[1]);
    vec.push(new EvaluatingCall(call, kind, functions));
  }
  return vec.moved();
}

function findRangesOfClasses(hir: Pinned<FileInInArena>): Vec<[u32, u32]> {
  const all = hir.stmts;
  const exprs = hir.exprs;
  const ranges = pinned(new Vec<[u32, u32]>());
  for (const item of all) {
    const kind = item.kind;
    const x: [u32, u32] | null = kind.kind === StmtKindTag.Class ? [hir.classes[kind.value].textStart, item.loc.end] : null;
    if (x === null) continue;
    ranges.push(x);
  }
  for (const expr of exprs) {
    const kind = expr.kind;
    const x: [u32, u32] | null = kind.kind === ExprKindTag.Class ? [hir.classes[kind.value].textStart, expr.end] : null;
    if (x === null) continue;
    ranges.push(x);
  }
  sortPart(ranges.room, 0, ranges.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    return orderOf(x2, x3) || orderOf(x4, x5);
  });
  ranges.dedupAt((i, k) => ranges.room[i][1] <= ranges.room[k][1]);
  return ranges.moved();
}

function knownEvaluationsIsWithin(ranges: Lasting<[u32, u32][]>, pos: u32): boolean {
  "use inline";
  const after = partitionPoint(ranges, 0, ranges.length, it => it[0] <= pos);
  return after > 0 && pos < ranges[after - 1][1];
}

export function startOfCode(hir: Pinned<FileInInArena>, function_: FnId): u32 {
  "use inline";
  if (hir.fns[function_].kind === FnKind.Arrow) return hir.fns[function_].start;
  return Math.max(hir.fns[function_].anchor, hir.fns[function_].start);
}

export function endOfBody(hir: Pinned<FileInInArena>, function_: FnId): u32 | null {
  const body = hir.fns[function_].body;
  switch (body.kind) {
    case FnBodyKind.None:
      return null;
    case FnBodyKind.Expr: {
      const expression = body.value;
      return hir.exprs[expression].end;
    }
    case FnBodyKind.Block: {
      const statements = body.value;
      const range = statements.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      if (rangeFrom < to) {
        const last = stmtIdFrom(ids[to - 1 - 0]);
        return hir.stmts[last].loc.end;
      }
      return endOfParameters(hir, function_);
    }
  }
}

function endOfParameters(hir: Pinned<FileInInArena>, function_: FnId): u32 | null {
  const self = hir.fns[function_].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  if (from >= end) return null;
  const last = paramIdFrom(end - 1 - 0);
  if (hir.fns[function_].kind === FnKind.Arrow) return hir.fns[function_].anchor;
  const default_ = exprIdSome(hir.params[last].default_);
  return Math.max(default_ !== null ? hir.exprs[default_].end : 0, hir.params[last].loc.end);
}

function textOfExpression(text: Bytes): Bytes | null {
  const isPart = (byte: u8): boolean => isAsciiAlphanumeric(byte) || byte === 95 || byte === 36;
  const length = positionFrom(0, text.length, i => !isPart(text[i]));
  if (length === null) return null;
  if (length === 0 || isAsciiDigit(text[0])) return null;
  const c = text[length];
  if (!(c === 46 || c === 40)) return null;
  if (isText(text.subarray(0, length), "function")) return null;
  const isBehind = (byte: u8): boolean => byte === ch(";") || isAsciiBlank(byte);
  const end = lastPositionFrom(0, text.length, i => !isBehind(text[i]));
  if (end === null) return null;
  return text.subarray(0, end + 1);
}

function beginsWithParenthesis(text: Bytes): boolean {
  let rest = text;
  for (;;) {
    rest = trimAsciiStart(rest);
    const comment = stripPrefix(rest, "//");
    if (comment !== null) {
      const end = indexOfAny(comment, letters("\n\r"));
      if (end === null) return false;
      rest = comment.subarray(end);
    } else {
      const comment = stripPrefix(rest, "/*");
      if (comment !== null) {
        const end = indexOf(comment, letters("*/"));
        if (end === null) return false;
        rest = comment.subarray(end + 2);
      } else {
        return rest.length > 0 && rest[0] === ch("(");
      }
    }
  }
}

function namesParameters(text: Bytes): boolean {
  const isPart = (given: u8): boolean => isAsciiAlphanumeric(given) || given === 95 || given === 36;
  const iterator = split(text, letters(","));
  let found: boolean = true;
  for (let name = iterator.iteratorNext(); name !== null; name = iterator.iteratorNext()) {
    const name2 = trimAscii(name);
    if (!(name2.length > 0 && !isAsciiDigit(name2[0]) && name2.every(x => isPart(x)))) {
      found = false;
      break;
    }
  }
  return found;
}

function textOfFunction(arguments_: Lasting<Pinned<Rc<Bytes, Bytes>>[]>): Pinned<Buf> | null {
  if (arguments_.length === 0) return null;
  const to = arguments_.length - 1;
  const body = arguments_[arguments_.length - 1];
  const parameters = subarray(arguments_, 0, to);
  if (parameters.length === 0 && !contains(body.it.value, letters("function")) && !contains(body.it.value, letters("=>"))) return null;
  if (!parameters.every(x => namesParameters(x.it.value))) return null;
  const parameters2 = pinned(new Buf());
  let isFirst = true;
  for (const parameter of parameters) {
    if (!isFirst) parameters2.push(ch(","));
    isFirst = false;
    parameters2.add(parameter.it.value);
  }
  return concat(letters("function anonymous("), parameters2.bytes(), letters("\n) {\n"), body.it.value, letters("\n}"));
}

class EvaluatedText implements Value {
  constructor(
    readonly call: CallId,
    readonly kind: EvaluatingKind,
    readonly arguments_: Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>>,
    readonly text: Pinned<Buf>,
    readonly isCall: boolean,
  ) {}
}

const FUNCTION_OF_SCRIPT: [Bytes, Bytes] = [letters("function () {"), letters("\n}")];

const FUNCTION_OF_CALL: Bytes = bytesOf("()=>");

function mayNameSource(text: Bytes): boolean {
  "use inline";
  return contains(text, letters("sourceURL=")) && (contains(text, letters("//#")) || contains(text, letters("//@")));
}

function mayHaveHtmlComment(text: Bytes): boolean {
  const lines = pinned(
    new Split<u8, Bytes>(
      text,
      it => {
        if (it === 10 || it === 13 || it === 168 || it === 169) return true;
        return false;
      },
      false,
    ),
  );
  if (!contains(text, letters("-->"))) return false;
  let found: boolean = false;
  for (let next = lines.next_2(); next !== null; next = lines.next_2()) {
    const line = trimAsciiStart(next);
    if (startsWithText(line, "-->") || (contains(line, letters("*/")) && contains(line, letters("-->")))) {
      found = true;
      break;
    }
  }
  return found;
}

function isFunctionToCompile(
  file: FileInGrowable,
  atoms: Pinned<Interner>,
  expressionsBefore: usize,
  root: ExprId,
  isCall: boolean,
  otherNames: [SemaAtom, SemaAtom],
): boolean {
  const kind = file.exprs.room[root].kind;
  let function_: FnId;
  matched: {
    switch (kind.kind) {
      case ExprKindTag.Fn: {
        const function2 = kind.value;
        if (isCall) {
          const body = file.fns.room[function2].body;
          if (body.kind === FnBodyKind.Expr && file.exprs.room[body.value].kind.kind === ExprKindTag.Call) function_ = function2;
          else return false;
          break matched;
        }
        break;
      }
    }
    if (isCall) return false;
    switch (kind.kind) {
      case ExprKindTag.Fn:
        function_ = kind.value;
        break matched;
      case ExprKindTag.Assign:
        if (kind.op === 255) {
          const { target, value } = kind;
          let holder: ExprId = target;
          let names: i32 = 0;
          for (;;) {
            const kind = file.exprs.room[holder].kind;
            if (kind.kind !== ExprKindTag.Dot) break;
            holder = kind.obj;
            names = (names + 1) | 0;
          }
          const isPlace = names > 0 && file.exprs.room[holder].kind.kind === ExprKindTag.Ident;
          const fileKind = file.exprs.room[value].kind;
          if (fileKind.kind === ExprKindTag.Fn && isPlace) function_ = fileKind.value;
          else return false;
          break matched;
        }
        break;
    }
    return false;
  }
  const function2 = function_;
  const isArrow = file.fns.room[function2].kind === FnKind.Arrow;
  const isParameter = (name: SemaAtom): boolean => {
    const self = file.fns.room[function2].params;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    let found: boolean = false;
    for (let i = from; i < end; i++) {
      const it = paramIdFrom(i);
      const kind = file.pats.room[file.params.room[it].pat].kind;
      if (kind.kind === PatKindTag.Ident && kind.value === name) {
        found = true;
        break;
      }
    }
    return found;
  };
  const isCallTarget = (target: ExprId): boolean => {
    if (file.exprs.room[target].kind.kind === ExprKindTag.Call) return true;
    return false;
  };
  const first = file.exprs.room[root].pos;
  const last = file.exprs.room[root].end;
  const all = file.stmts.all();
  let found: boolean = false;
  for (let i = all.length - 1; i >= 0; i--) {
    const it = all[i];
    if (it.start < first) break;
    if (it.start >= last) continue;
    const kind = it.kind;
    if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) {
      const left = kind.left;
      const fileKind = file.stmts.room[left].kind;
      if (fileKind.kind === StmtKindTag.Expr && isCallTarget(fileKind.value)) {
        found = true;
        break;
      }
    }
  }
  if (found) return false;
  let holds: boolean = true;
  for (let i = expressionsBefore; i < file.exprs.length; i++) {
    const kind = file.exprs.room[i].kind;
    let holds2: boolean;
    switch (kind.kind) {
      case ExprKindTag.Assign:
        if (isCallTarget(kind.target)) {
          holds2 = false;
          break;
        }
        holds2 = true;
        break;
      case ExprKindTag.Unary:
        if (
          (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) &&
          isCallTarget(kind.operand)
        ) {
          holds2 = false;
          break;
        }
        holds2 = true;
        break;
      case ExprKindTag.Ident: {
        if (kind.value === KNOWN_eval) {
          holds2 = false;
          break;
        }
        if (kind.value === require || kind.value === module || kind.value === exports) {
          const name = kind.value;
          holds2 = isParameter(name);
          break;
        }
        const name = kind.value;
        if (name === otherNames[0] || name === otherNames[1]) {
          holds2 = false;
          break;
        }
        if (kind.value === KNOWN_arguments) {
          holds2 = !isArrow;
          break;
        }
        holds2 = true;
        break;
      }
      case ExprKindTag.Regex: {
        const { pattern, flags } = kind;
        holds2 = describeRegexpSyntaxError(atoms.bytes(pattern), atoms.bytes(flags)) === null;
        break;
      }
      case ExprKindTag.This:
      case ExprKindTag.NewTarget:
        holds2 = !isArrow;
        break;
      case ExprKindTag.Super:
        holds2 = false;
        break;
      default:
        holds2 = true;
    }
    if (!holds2) {
      holds = false;
      break;
    }
  }
  return holds;
}

function findUsedResults(file: FileInGrowable, calls: Lasting<EvaluatingCall[]>): Pinned<HashSet<CallId, typeof OfCallId>> {
  const set = pinned(HashSet.default2<CallId, typeof OfCallId>(OfCallId));
  for (const value of calls) {
    if (value.kind !== EvaluatingKind.IndirectEval) continue;
    set.insert(value.call);
  }
  if (set.all.length === 0) return set;
  for (const statement of file.stmts.all()) {
    const kind = statement.kind;
    if (kind.kind === StmtKindTag.Expr) {
      const expression = kind.value;
      const fileKind = file.exprs.room[expression].kind;
      if (fileKind.kind === ExprKindTag.Call) {
        const call = fileKind.value;
        set.remove(call);
      }
    }
  }
  return set;
}

function returnLastValue(file: FileInGrowable, function_: ExprId): void {
  const last = lastStatement(file, function_);
  if (last === null) return;
  const kind = file.stmts.room[last].kind;
  if (kind.kind === StmtKindTag.Expr) {
    const value = kind.value;
    file.stmts.room[last] = file.stmts.room[last].withKind({ kind: StmtKindTag.Return, value });
  }
}

export function writeKnownEvaluations(
  atoms: Pinned<Interner>,
  hir: Pinned<FileInInArena>,
  isModule: boolean,
  beside: CodeBeside,
): TreeChange {
  const list = hir.knownEvaluations;
  if (
    (list !== null ? list.all() : []).length !== 0 ||
    hir.hasErrors ||
    hir.ranOutOfStack ||
    !(contains(cowDeref_U8s(hir.text), letters("eval")) || contains(cowDeref_U8s(hir.text), letters("Function")))
  )
    return TreeChange.Unchanged;
  let firstCall: CallId = 0;
  const importedConstants = hir.importedConstants;
  const all: Lasting<ImportedConstant[]> = importedConstants !== null ? importedConstants.all() : [];
  let sum: usize = 0;
  for (const item of all) {
    const x = item.value;
    const x2 = x.kind === ConstantKind.String ? atoms.bytes(x.value).length : 0;
    sum += x2;
  }
  let textAllowance: usize = (cowDeref_U8s(hir.text).length + sum) * TEXT_PER_SOURCE;
  let change = TreeChange.Unchanged;
  for (let i = 0; i < MAX_NESTED_TEXTS; i++) {
    const calls = pinned(findEvaluatingCalls(hir));
    if (calls.all().every(x => x.call < firstCall)) return change;
    const nextCall = hir.calls.length;
    const evaluator = Evaluator.new(hir, atoms, beside, calls.all(), firstCall, textAllowance);
    const [found, left]: [Pinned<Vec<[CallId, Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>>]>>, usize] = evaluator.findTexts(calls.all());
    const unknown_ = evaluator.intoUnknownImports();
    const list = hir.unknownImportsOfTexts;
    const importedNames: Lasting<ImportedName[]> = list !== null ? list.all() : [];
    for (const value of importedNames) unknown_.insert(value);
    reversePart(unknown_.all.room, 0, unknown_.all.length);
    hir.unknownImportsOfTexts = arenaFewFromIterIn_ImportedNameHashSetIntoIterImportedName(
      new IntoIter<ImportedName>(unknown_.all.moved()),
    );
    if (appendTexts(atoms, hir, isModule, calls.all(), found) === TreeChange.Unchanged) return change;
    change = TreeChange.Changed;
    firstCall = nextCall;
    textAllowance = left;
  }
  return change;
}

function appendTexts(
  atoms: Pinned<Interner>,
  hir: Pinned<FileInInArena>,
  isModule: boolean,
  calls: Lasting<EvaluatingCall[]>,
  found: Pinned<Vec<[CallId, Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>>]>>,
): TreeChange {
  const isStrictFile = hir.isStrict || isModule;
  const classes = pinned(findRangesOfClasses(hir));
  const set = pinned(HashSet.default2<CallId, typeof OfCallId>(OfCallId));
  for (const value of calls) {
    const innermost = value.functions.length > 0 ? value.functions.room[value.functions.length - 1] : null;
    if (!(
      isStrictFile ||
      (innermost !== null && hir.fns[innermost].isStrict) ||
      knownEvaluationsIsWithin(classes.all(), hir.exprs[hir.calls[value.call].callee].pos)
    ))
      continue;
    if (value.kind !== EvaluatingKind.DirectEval) continue;
    set.insert(value.call);
  }
  const map = pinned(HashMap.default2<CallId, EvaluatingKind, typeof OfCallId>(OfCallId));
  for (const call of calls) map.insert(call.call, call.kind);
  const texts = pinned(new Vec<EvaluatedText>());
  const all = found.all();
  for (const [call, arguments_] of all) {
    const kind = map.rows.values.room[map.find(call)!];
    let text: Pinned<Buf> | null;
    switch (kind) {
      case EvaluatingKind.Function:
        text = textOfFunction(arguments_.all());
        break;
      case EvaluatingKind.DirectEval: {
        if (beginsWithParenthesis(arguments_.room[0].it.value)) {
          text = Buf.of(arguments_.room[0].it.value);
          break;
        }
        const textOfExpression2 = textOfExpression(arguments_.room[0].it.value);
        text = textOfExpression2 !== null ? Buf.of(textOfExpression2) : null;
        break;
      }
      default:
        text = Buf.of(arguments_.room[0].it.value);
        break;
    }
    if (text === null) continue;
    const isCall = kind === EvaluatingKind.DirectEval && !beginsWithParenthesis(text.bytes()) && endsWithText(text.bytes(), ")");
    const isBreak = (byte: u8): boolean => {
      if (byte === 10 || byte === 13 || byte === 226) return true;
      return false;
    };
    let count = 0;
    for (const item of text.bytes()) {
      if (!isBreak(item)) continue;
      count++;
    }
    const knownEvaluations = hir.knownEvaluations;
    const number: usize = (knownEvaluations !== null ? knownEvaluations.all() : []).length + texts.length;
    const hasNumbers = number < 0x4000 && count + 1 < 0x10000;
    const isPlain2 = !mayHaveHtmlComment(text.bytes()) && !mayNameSource(text.bytes());
    if (hasNumbers && isPlain2) {
      const bytes = text.bytes();
      if (isUtf8(bytes)) texts.push(new EvaluatedText(call, kind, arguments_, text, isCall));
    }
  }
  if (texts.length === 0) return TreeChange.Unchanged;
  sortPart(texts.room, 0, texts.length, (x, y) => callIdCmp(x.call, y.call));
  const file = fileInFromFile(hir);
  const writtenEnd = fileInWrittenTextEnd(hir);
  const text = file.text;
  if (text.kind === CowKind.Borrowed) file.text = { kind: CowKind.Owned, value: pinned(Buf.of(text.value)) } as Cow<Bytes, Pinned<Buf>>;
  const x = file.text;
  if (x.kind === CowKind.Borrowed) unreachable();
  const it = x.value;
  const places = pinned(new Vec<[u32, u32]>());
  const evaluatedTexts = texts.all();
  const expressions = pinned(new Vec<AppendedExpression>());
  expressions.reserve(evaluatedTexts.length);
  for (const evaluatedText of evaluatedTexts) {
    const kind = evaluatedText.kind;
    let before: Bytes;
    let after: Bytes;
    matched: {
      switch (kind) {
        case EvaluatingKind.IndirectEval:
          before = FUNCTION_OF_SCRIPT[0];
          after = FUNCTION_OF_SCRIPT[1];
          break matched;
        case EvaluatingKind.DirectEval:
          if (evaluatedText.isCall) {
            before = FUNCTION_OF_CALL;
            after = OF_TEXT_TABLE;
            break matched;
          }
          break;
        default:
          break;
      }
      before = OF_TEXT_TABLE;
      after = OF_TEXT_TABLE;
    }
    it.push(10);
    const start = it.length >>> 0;
    it.add(before);
    const startOfText = it.length >>> 0;
    it.add(evaluatedText.text.bytes());
    places.push([startOfText, it.length >>> 0]);
    it.add(after);
    const end = it.length >>> 0;
    expressions.push(
      new AppendedExpression(
        start,
        end,
        /* isStrict */ set.has(evaluatedText.call),
        /* isInGlobalScope */ evaluatedText.kind === EvaluatingKind.IndirectEval,
      ),
    );
  }
  it.push(10);
  const used = findUsedResults(file, calls);
  const otherNames = atoms.intern(letters("Worker"));
  const atomsOtherNames = atoms.intern(letters("anonymous"));
  const isWanted = (file: FileInGrowable, expressionsBefore: usize, root: ExprId): boolean => {
    const index = partitionPoint(expressions.room, 0, expressions.length, it => it.start <= file.exprs.room[root].pos);
    if (index < 1) return false;
    const index2 = index - 1;
    if (texts.room[index2].kind === EvaluatingKind.IndirectEval) {
      const isResultUsed = used.has(texts.room[index2].call);
      const script = ScriptsScript.find(file, expressionsBefore, root);
      return script !== null && expressions.room[index2].end === file.exprs.room[root].end && script.isToCompile(file, atoms, isResultUsed);
    }
    const isCall = texts.room[index2].isCall;
    return isFunctionToCompile(file, atoms, expressionsBefore, root, isCall, [otherNames, atomsOtherNames]);
  };
  const [file2, parsed]: [FileInGrowable, Pinned<Vec<[ExprId, ExprId] | null>>] = parseAppendedExpressions(
    file,
    expressions.all(),
    atoms,
    isWanted,
  );
  const known = pinned(new Vec<KnownEvaluation>());
  const evaluatedTexts2 = texts.all();
  const appendedExpressions = expressions.all();
  const count = Math.min(evaluatedTexts2.length, appendedExpressions.length);
  const placesAll = places.all();
  const count2 = Math.min(count, placesAll.length);
  const parsedAll = parsed.all();
  const count3 = Math.min(count2, parsedAll.length);
  for (let i = 0; i < count3; i++) {
    const item = placesAll[i];
    const evaluated = evaluatedTexts2[i];
    const place = appendedExpressions[i];
    const [textStart, end] = item;
    const parsedAllItem = parsedAll[i];
    if (parsedAllItem === null) continue;
    const firstExpression = parsedAllItem[0];
    let function_: ExprId = parsedAllItem[1];
    const isInGlobalScope = evaluated.kind !== EvaluatingKind.DirectEval;
    if (isInGlobalScope && file2.exprs.room[function_].end !== place.end) continue;
    const isScript = evaluated.kind === EvaluatingKind.IndirectEval;
    if (isScript) {
      renameCommonjsNames(file2, atoms, firstExpression, function_);
      if (used.has(evaluated.call)) returnLastValue(file2, function_);
    }
    if (!file2.isJs) {
      const pos = file2.exprs.room[function_].pos;
      const end = file2.exprs.room[function_].end;
      const ty = fileInTy(file2, { kind: TypeNodeKindTag.Keyword, value: Keyword.Any }, pos, end);
      const kind: ExprKind = { kind: ExprKindTag.As, expr: function_, ty };
      function_ = fileInExpr(file2, kind, pos, end);
    }
    const rcs = evaluated.arguments_.all();
    const arguments_ = pinned(new Vec<u32>());
    arguments_.reserve(rcs.length);
    for (const rc of rcs) arguments_.push(atoms.intern(rc.it.value));
    known.push(
      new KnownEvaluation(
        evaluated.call,
        function_,
        fileInList(file2, arguments_.all()),
        (evaluated.isCall as boolean) ? place.start : textStart,
        end,
        textStart,
        isInGlobalScope,
        isScript,
      ),
    );
  }
  if (known.length === 0) return TreeChange.Unchanged;
  for (const group of chunkByList(known.all(), (a, b) => a.call === b.call)) {
    const call = group[0].call;
    const [from, to]: [usize, usize] = file2.calls.room[call].args.range();
    const arguments_ = pinned(new Vec<u32>());
    arguments_.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) arguments_.push(exprIdFrom(file2.ids.room[i]));
    for (const item of group) arguments_.push(item.function_);
    const next = fileInList(file2, arguments_.all());
    file2.calls.room[call] = file2.calls.room[call].withArgs(next);
  }
  file2.knownEvaluations.add(known.all());
  file2.sourceLen = writtenEnd;
  hir.become(finishFile(file2, atoms));
  return TreeChange.Changed;
}
