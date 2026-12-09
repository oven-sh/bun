"use on demand";
"use among threads";
import { concat } from "../../../../rust/buf.ts";
import { orderOf } from "../../../../rust/core.ts";
import { Vec, partitionPoint, pinned, sortPart } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { describeRegexpSyntaxError } from "../../../model/aot-interface/engine/shared.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import {
  type Interner,
  KNOWN_arguments,
  KNOWN_eval,
  NAME_IN_GLOBAL_SCOPE,
  type SemaAtom,
  atomIsSome,
  exports,
  module,
  require,
} from "../../../sema/atom.ts";
import {
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FnBodyKind,
  type FnId,
  FnKind,
  type IdList,
  OfStmtId,
  PatKindTag,
  type StmtId,
  StmtKindTag,
  stmtIdFrom,
} from "../../../sema/hir.ts";
import type { FileInGrowable } from "../../../sema/node.ts";

export class ScriptsScript implements Value {
  constructor(
    readonly function_: FnId,
    readonly expressionsBefore: usize,
    readonly start: u32,
    readonly functions: Pinned<Vec<[u32, u32]>>,
  ) {}

  static find(file: FileInGrowable, expressionsBefore: usize, root: ExprId): ScriptsScript | null {
    const function_ = scriptsFunctionOf(file, root);
    if (function_ === null) return null;
    const start = file.fns.room[function_].start;
    const functions = pinned(new Vec<[u32, u32]>());
    const end = file.fns.length;
    for (let index = end - 1; index >= 0; index--) {
      if (file.fns.room[index].start < start) break;
      if (index !== function_) {
        const end = endOfFunction(file, index);
        if (end !== null) functions.push([file.fns.room[index].start, end]);
      }
    }
    sortPart(functions.room, 0, functions.length, (x, y) => {
      const x2 = x[0];
      const [x3, x4] = y;
      const x5 = x[1];
      return orderOf(x2, x3) || orderOf(x4, x5);
    });
    let end2: u32 = 0;
    functions.retain(it => {
      const isOutermost = it[0] >= end2;
      end2 = Math.max(end2, it[1]);
      return isOutermost;
    });
    return new ScriptsScript(function_, expressionsBefore, start, functions);
  }

  isToCompile(file: FileInGrowable, atoms: Pinned<Interner>, isResultUsed: boolean): boolean {
    const function_ = file.fns.room[this.function_];
    const body = function_.body;
    if (body.kind !== FnBodyKind.Block) return false;
    const statements = body.value;
    if (function_.kind !== FnKind.Expr || atomIsSome(function_.name) || !function_.params.isEmpty()) return false;
    if (isResultUsed) {
      const [from, to]: [usize, usize] = statements.range();
      const last = from < to ? stmtIdFrom(file.ids.room[to - 1 - 0]) : null;
      if (!(last !== null && file.stmts.room[last].kind.kind === StmtKindTag.Expr)) return false;
    }
    return this.hasPlainExpressions(file, atoms) && this.hasPlainDeclarations(file, statements);
  }

  hasPlainExpressions(file: FileInGrowable, atoms: Pinned<Interner>): boolean {
    const worker = atoms.intern(letters("Worker"));
    const namesDeclared = pinned(this.findCommonjsNamesDeclared(file));
    const expressions = subarray(file.exprs.room, this.expressionsBefore, file.exprs.length);
    let found: boolean = true;
    for (const expression of expressions) {
      const kind = expression.kind;
      let holds: boolean;
      switch (kind.kind) {
        case ExprKindTag.Call: {
          const call = kind.value;
          const fileKind = file.exprs.room[file.calls.room[call].callee].kind;
          const isEval = fileKind.kind === ExprKindTag.Ident && fileKind.value === KNOWN_eval;
          holds = !isEval || this.isInFunction(expression.pos);
          break;
        }
        case ExprKindTag.Regex: {
          const { pattern, flags } = kind;
          holds = describeRegexpSyntaxError(atoms.bytes(pattern), atoms.bytes(flags)) === null;
          break;
        }
        case ExprKindTag.Ident: {
          const name = kind.value;
          holds = name !== worker && !namesDeclared.all().includes(name);
          break;
        }
        case ExprKindTag.ImportCall:
        case ExprKindTag.ImportMeta:
        case ExprKindTag.NewTarget:
        case ExprKindTag.Super:
          holds = false;
          break;
        default:
          holds = true;
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    return found;
  }

  findCommonjsNamesDeclared(file: FileInGrowable): Vec<SemaAtom> {
    const all = file.pats.all();
    const funcs = file.fns.all();
    const vec = pinned(new Vec<u32>());
    until: {
      for (let i = all.length - 1; i >= 0; i--) {
        const it = all[i];
        if (it.pos < this.start) break until;
        const kind = it.kind;
        const atom = kind.kind === PatKindTag.Ident ? kind.value : null;
        if (atom === null) continue;
        if (!(atom === COMMONJS_NAMES[0] || atom === COMMONJS_NAMES[1] || atom === COMMONJS_NAMES[2])) continue;
        vec.push(atom);
      }
    }
    until: {
      for (let i = funcs.length - 1; i >= 0; i--) {
        const func = funcs[i];
        if (func.start < this.start) break until;
        const name = func.name;
        if (!(name === COMMONJS_NAMES[0] || name === COMMONJS_NAMES[1] || name === COMMONJS_NAMES[2])) continue;
        vec.push(func.name);
      }
    }
    return vec.moved();
  }

  hasPlainDeclarations(file: FileInGrowable, statements: IdList<StmtId>): boolean {
    const all = file.stmts.all();
    const [from, to]: [usize, usize] = statements.range();
    const set = pinned(HashSet.default2<StmtId, typeof OfStmtId>(OfStmtId));
    for (let i = from; i < to; i++) {
      const value = stmtIdFrom(file.ids.room[i]);
      set.insert(value);
    }
    for (let i = all.length - 1; i >= 0; i--) {
      const statement = all[i];
      if (statement.loc.end <= this.start) break;
      const kind = statement.kind;
      if (kind.kind === StmtKindTag.Return && !this.isInFunction(statement.loc.pos)) return false;
      if (kind.kind === StmtKindTag.Fn) {
        const function_ = kind.value;
        const isDeclaredHere = !this.isInsideAnother(file, function_);
        if (isDeclaredHere) {
          if (!set.has(i >>> 0)) return false;
        }
        if (isDeclaredHere && isSpecial(file.fns.room[function_].name)) return false;
      }
    }
    const pats = file.pats.all();
    let found: boolean = true;
    for (let i = pats.length - 1; i >= 0; i--) {
      const it = pats[i];
      if (it.pos < this.start) break;
      const kind = it.kind;
      if (!(kind.kind !== PatKindTag.Ident || !isSpecial(kind.value) || this.isInFunction(it.pos))) {
        found = false;
        break;
      }
    }
    return found;
  }

  isInFunction(pos: u32): boolean {
    "use inline";
    const index = partitionPoint(this.functions.room, 0, this.functions.length, it => it[0] <= pos);
    return index >= 1 && pos < this.functions.room[index - 1][1];
  }

  isInsideAnother(file: FileInGrowable, function_: FnId): boolean {
    const start = file.fns.room[function_].start;
    const index = partitionPoint(this.functions.room, 0, this.functions.length, it => it[0] < start);
    return index >= 1 && start < this.functions.room[index - 1][1];
  }
}

const COMMONJS_NAMES: [SemaAtom, SemaAtom, SemaAtom] = [require, module, exports];

function scriptsFunctionOf(file: FileInGrowable, root: ExprId): FnId | null {
  "use inline";
  const kind = file.exprs.room[root].kind;
  if (kind.kind === ExprKindTag.Fn) return kind.value;
  return null;
}

export function lastStatement(file: FileInGrowable, root: ExprId): StmtId | null {
  const fnId = scriptsFunctionOf(file, root);
  if (fnId === null) return null;
  const body = file.fns.room[fnId].body;
  if (body.kind === FnBodyKind.Block) {
    const statements = body.value;
    const [from, to]: [usize, usize] = statements.range();
    return from < to ? stmtIdFrom(file.ids.room[to - 1 - 0]) : null;
  }
  return null;
}

function isSpecial(name: SemaAtom): boolean {
  "use inline";
  if (name === KNOWN_arguments || name === KNOWN_eval) return true;
  return false;
}

function endOfFunction(file: FileInGrowable, function_: FnId): u32 | null {
  const body = file.fns.room[function_].body;
  switch (body.kind) {
    case FnBodyKind.None:
      return null;
    case FnBodyKind.Expr: {
      const expression = body.value;
      return file.exprs.room[expression].end;
    }
    case FnBodyKind.Block: {
      const statements = body.value;
      const [from, to]: [usize, usize] = statements.range();
      const last = from < to ? stmtIdFrom(file.ids.room[to - 1 - 0]) : null;
      return last !== null ? file.stmts.room[last].loc.end : file.fns.room[function_].anchor;
    }
  }
}

export function renameCommonjsNames(file: FileInGrowable, atoms: Pinned<Interner>, first: ExprId, root: ExprId): void {
  for (let index = first; index < root; index++) {
    const kind = file.exprs.room[index].kind;
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      if (name === COMMONJS_NAMES[0] || name === COMMONJS_NAMES[1] || name === COMMONJS_NAMES[2]) {
        const text = pinned(concat(NAME_IN_GLOBAL_SCOPE, atoms.bytes(name)));
        const next: ExprKind = { kind: ExprKindTag.Ident, value: atoms.intern(text.bytes()) };
        file.exprs.room[index] = file.exprs.room[index].withKind(next);
      }
    }
  }
}
