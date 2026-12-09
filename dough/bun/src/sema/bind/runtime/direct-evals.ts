"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters, u64 } from "dough";
import { contains } from "../../../bun-core/string/immutable.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { type Intern, KNOWN_eval, type SemaAtom } from "../../atom.ts";
import {
  type BoundInGrowable,
  OfBindScopeId,
  ParentKind,
  type ScopeId,
  type ScopeKind,
  ScopeKindTag,
  scopeIdIsNone,
  scopeIdIsSome,
} from "../index.ts";
import { hasBit, insertBit } from "./bits.ts";
import { type RuntimeScopes, isVarScope } from "./declarations.ts";
import { isAmongParameters } from "./queries.ts";
import { findOutermostCast } from "./stores.ts";
import type { TypeOnlyCode } from "./type-only-code.ts";
import {
  type CallId,
  Chain,
  type ExprId,
  ExprKindTag,
  type FnId,
  StmtKindTag,
  exprIdFrom,
  exprIdSome,
  fileInIsSettledEval,
  fileInKnownEvaluationsOf,
} from "../../hir.ts";
import { fileInSkipTypeAssertions } from "../../hir/expr-flags.ts";
import type { FileInInArena } from "../../node.ts";

export class DirectEval implements Value {
  constructor(
    readonly call: ExprId,
    readonly scope: ScopeId,
    readonly isSloppy: boolean,
  ) {}
}

/** The string that the call evaluates, if the file spells it. */
function findEvaluatedLiteral(hir: Pinned<FileInInArena>, call: ExprId): SemaAtom | null {
  const kind = hir.exprs[call].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const site = kind.value;
  const range = hir.calls[site].args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom >= to) return null;
  const first = exprIdFrom(ids[rangeFrom]);
  const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, first)].kind;
  if (kind2.kind === ExprKindTag.String) return kind2.value;
  return null;
}

/** A nested eval declares variables too, and an escape spells a name in another way. */
function mayDeclare(text: Bytes, name: Bytes): boolean {
  "use inline";
  return contains(text, name) || contains(text, letters("eval")) || contains(text, letters("\\"));
}

export function findDirectEvals(
  hir: Pinned<FileInInArena>,
  bound: BoundInGrowable,
  idents: Lasting<[ExprId, ScopeId][]>,
  scopes: Pinned<RuntimeScopes>,
  typeOnly: TypeOnlyCode,
): Vec<DirectEval> {
  const directEvals = pinned(new Vec<DirectEval>());
  for (const [ident, scope] of idents) {
    const kind = hir.exprs[ident].kind;
    if (!(kind.kind === ExprKindTag.Ident && kind.value === KNOWN_eval) || typeOnly.hasExpr(ident, scope)) continue;
    const call = findCallOfName(hir, bound, ident);
    if (call !== null) {
      const kind = hir.exprs[call].kind;
      if (!(kind.kind === ExprKindTag.Call && fileInIsSettledEval(hir, kind.value)))
        directEvals.push(new DirectEval(call, scope, !hasBit(scopes.strictScopes.all(), scope)));
    }
  }
  return directEvals.moved();
}

export function findCallOfName(hir: Pinned<FileInInArena>, bound: BoundInGrowable, ident: ExprId): ExprId | null {
  const callee = findOutermostCast(hir, bound, ident);
  const parentOfExpr = bound.parentOfExpr(callee);
  if (parentOfExpr.kind !== ParentKind.Expr) return null;
  const parent = parentOfExpr.value;
  const exprId = exprIdSome(parent);
  if (exprId === null) return null;
  const kind = hir.exprs[exprId].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const c = kind.value;
  const call = hir.calls[c];
  return call.callee === callee && call.chain === Chain.No ? parent : null;
}

export class DynamicScopes implements Value {
  constructor(
    readonly scopes: Inline<Pinned<Vec<u64>>>,
    readonly parameterEvalScopes: Inline<Pinned<Vec<u64>>>,
    /** What the evals that declare variables in a scope evaluate, where the file spells all of it. */
    readonly literals: Inline<Pinned<HashMap<ScopeId, Pinned<Vec<SemaAtom>>, typeof OfBindScopeId>>>,
    /** The evals that run at most once in an activation, by the scope that they declare variables in. */
    readonly onlyEvals: Inline<Pinned<HashMap<ScopeId, CallId, typeof OfBindScopeId>>>,
  ) {}

  moved(): DynamicScopes {
    return new DynamicScopes(this.scopes.moved(), this.parameterEvalScopes.moved(), this.literals.moved(), this.onlyEvals.moved());
  }

  static default(): DynamicScopes {
    "use inline";
    return new DynamicScopes(
      /* scopes */ new Vec<u64>(),
      /* parameterEvalScopes */ new Vec<u64>(),
      /* literals */ HashMap.default2(OfBindScopeId),
      /* onlyEvals */ HashMap.default2(OfBindScopeId),
    );
  }

  /**
   * Whether the code at `pos` is in a known text of the only eval that declares variables in `scope`. The text is an
   * expression, so that an activation has no variables of evals while the code runs.
   */
  isInOnlyEval(this: Pinned<DynamicScopes>, hir: Pinned<FileInInArena>, scope: ScopeId, pos: u32): boolean {
    const call = this.onlyEvals.lookUp(scope);
    if (call === undefined) return false;
    return fileInKnownEvaluationsOf(hir, call).some(x => !x.isInGlobalScope && pos >= x.start && pos < x.end);
  }

  /** `scope` has sloppy direct evals. */
  mayDeclare(this: Pinned<DynamicScopes>, atoms: Intern, scope: ScopeId, name: SemaAtom): boolean {
    const literals = this.literals.lookUp(scope);
    if (literals === undefined) return true;
    return literals.all().some(x => mayDeclare(atoms.bytes(x), atoms.bytes(name)));
  }
}

/** Whether a statement of `function` runs what is at `pos` again. */
function isInLoop(hir: Pinned<FileInInArena>, function_: FnId, pos: u32): boolean {
  const all = hir.stmts;
  let found: boolean = false;
  for (const item of all) {
    const kind = item.kind;
    let isLoop: boolean;
    switch (kind.kind) {
      case StmtKindTag.For:
      case StmtKindTag.While:
      case StmtKindTag.DoWhile:
      case StmtKindTag.ForOf:
      case StmtKindTag.ForIn:
        isLoop = true;
        break;
      default:
        isLoop = false;
    }
    if (isLoop && pos >= item.start && pos < item.loc.end && item.start > hir.fns[function_].start) {
      found = true;
      break;
    }
  }
  return found;
}

export function computeDynamicScopes(
  hir: Pinned<FileInInArena>,
  bound: BoundInGrowable,
  directEvals: Lasting<DirectEval[]>,
): DynamicScopes {
  const dynamic = pinned(DynamicScopes.default());
  const all = bound.scopes.all();
  for (let index = 0; index < all.length; index++) {
    const scope = all[index];
    if (scope.kind.kind === ScopeKindTag.With) insertBit(dynamic.scopes, index);
  }
  const unknown_ = pinned(HashSet.default2<ScopeId, typeof OfBindScopeId>(OfBindScopeId));
  const evalsByScope = pinned(HashMap.default2<ScopeId, [CallId, usize], typeof OfBindScopeId>(OfBindScopeId));
  for (const eval_ of directEvals) {
    if (!eval_.isSloppy) continue;
    const from: ScopeKind = { kind: ScopeKindTag.Block } as ScopeKind;
    let at: ScopeId = eval_.scope;
    let fromScopeKind = from;
    while (scopeIdIsSome(at) && !isVarScope(bound.scopes.room[at].kind)) {
      fromScopeKind = bound.scopes.room[at].kind;
      at = bound.scopes.room[at].parent;
    }
    if (scopeIdIsNone(at)) continue;
    const kind = bound.scopes.room[at].kind;
    const isAmongParameters2 =
      kind.kind === ScopeKindTag.Fn && isAmongParameters(hir, kind.value, fromScopeKind, hir.exprs[eval_.call].pos);
    if (isAmongParameters2) insertBit(dynamic.parameterEvalScopes, at);
    else insertBit(dynamic.scopes, at);
    const kind2 = hir.exprs[eval_.call].kind;
    if (kind2.kind === ExprKindTag.Call) {
      const call = kind2.value;
      const one = evalsByScope.findOrInsert(at, [call, 0]);
      evalsByScope.rows.values.room[one] = [evalsByScope.rows.values.room[one][0], evalsByScope.rows.values.room[one][1] + 1];
    }
    const text = findEvaluatedLiteral(hir, eval_.call);
    if (text !== null) {
      const atoms = dynamic.literals.getOrInsertWith(at, () => new Vec<u32>());
      atoms.push(text);
    } else {
      unknown_.insert(at);
    }
  }
  dynamic.literals.retain_2((scope, given) => !unknown_.has(scope));
  const iterator = pinned(evalsByScope.intoIter());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const scope = next[0];
    const call = next[1][0];
    const count = next[1][1];
    const kind = bound.scopes.room[scope].kind;
    if (kind.kind === ScopeKindTag.Fn) {
      const function_ = kind.value;
      if (
        count === 1 &&
        fileInKnownEvaluationsOf(hir, call).length !== 0 &&
        !isInLoop(hir, function_, hir.exprs[hir.calls[call].callee].pos)
      )
        dynamic.onlyEvals.insert(scope, call);
    }
  }
  return dynamic.moved();
}
