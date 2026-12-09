"use on demand";
"use among threads";
import { Vec, pinned } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { type ResolvedBuiltins, ResolvedKind } from "../builtins/resolve.ts";
import { isOfExpect } from "../builtins/table/by-name.ts";
import {
  BUILTIN_FLAGS_EVALUATES_TEXT,
  BUILTIN_FLAGS_IS_CLOSED_TO_OTHER_NAMES,
  BUILTIN_FLAGS_IS_GLOBAL_OBJECT,
  BUILTIN_FLAGS_IS_LOCKED_OBJECT,
} from "../builtins/table/entries.ts";
import { BuiltinId, builtinIdCmp } from "../../codegen/aot-builtin-ids.ts";
import { canonicalId, hasFlag } from "../../codegen/aot-builtin-table.ts";
import { DeclKind, ParentKind, symbolIdIsSome } from "../../sema/bind/index.ts";
import { FoldedValueKind } from "../../sema/fold.ts";
import {
  BinOp,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  PatKindTag,
  PropKeyKind,
  type StmtId,
  StmtKindTag,
  type VarDeclId,
  patPropIdFrom,
} from "../../sema/hir.ts";
import { fileInSkipTypeAssertions, fileInTypeAssertionOperand } from "../../sema/hir/expr-flags.ts";
import type { FinishedFile } from "../../sema/resolve/code-host.ts";
import { sharedSortUnstable } from "../../sema/util.ts";

function objectHeldAt(place: BuiltinId): BuiltinId {
  "use inline";
  if (hasFlag(place, BUILTIN_FLAGS_IS_GLOBAL_OBJECT)) return BuiltinId.GlobalThis;
  return canonicalId(place);
}

function takesNoNames(holder: BuiltinId): boolean {
  "use inline";
  return hasFlag(holder, BUILTIN_FLAGS_IS_LOCKED_OBJECT) || hasFlag(holder, BUILTIN_FLAGS_IS_CLOSED_TO_OTHER_NAMES);
}

function evaluatesText(id: BuiltinId): boolean {
  "use inline";
  return hasFlag(id, BUILTIN_FLAGS_EVALUATES_TEXT) || hasFlag(canonicalId(id), BUILTIN_FLAGS_EVALUATES_TEXT);
}

export function findOutermostAssertion(request: Pinned<FinishedFile>, value: ExprId): ExprId {
  const { hir, bound } = request;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(value);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    if (fileInTypeAssertionOperand(hir, parent) !== value) break;
    value = parent;
  }
  return value;
}

function findWhereValueStands(request: Pinned<FinishedFile>, value: ExprId): ExprId {
  const { hir, bound } = request;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(value);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    if (fileInTypeAssertionOperand(hir, parent) !== value) {
      const kind = hir.exprs[parent].kind;
      if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma && kind.right === value)) break;
    }
    value = parent;
  }
  return value;
}

function isKnownConstant(request: Pinned<FinishedFile>, value: ExprId): boolean {
  const { hir, analysis } = request;
  const value2 = fileInSkipTypeAssertions(hir, value);
  const constant = analysis.decisions.constant(hir, value2);
  if (constant.kind === FoldedValueKind.Constant || constant.kind === FoldedValueKind.ConstantOutsideDeadZone) return true;
  return false;
}

function isTestedOrDropped(request: Pinned<FinishedFile>, statement: StmtId, value: ExprId): boolean {
  const kind = request.hir.stmts[statement].kind;
  switch (kind.kind) {
    case StmtKindTag.Expr:
      return true;
    case StmtKindTag.If:
      return kind.test === value;
    case StmtKindTag.While:
      return kind.test === value;
    case StmtKindTag.DoWhile:
      return kind.test === value;
    case StmtKindTag.For:
      return kind.test === value;
    default:
      return false;
  }
}

function isFollowedFromDeclaration(
  request: Pinned<FinishedFile>,
  builtins: Pinned<ResolvedBuiltins>,
  declaration: VarDeclId,
  isWholeInitializer: boolean,
): boolean {
  const { hir, bound } = request;
  const pattern = hir.varDecls[declaration].pat;
  if (!isWholeInitializer) return false;
  const kind = hir.pats[pattern].kind;
  let holds: boolean;
  switch (kind.kind) {
    case PatKindTag.Ident: {
      const holder = bound.declaredSymbol({ kind: DeclKind.Var, value: pattern });
      holds = symbolIdIsSome(holder) && builtins.ofSymbol(holder) !== null;
      break;
    }
    case PatKindTag.Object: {
      const properties = kind.value;
      const from = properties.start;
      const end = (properties.start + properties.len) >>> 0;
      let found: boolean = true;
      for (let i = from; i < end; i++) {
        const property = patPropIdFrom(i);
        if (!(!hir.patProps[property].isRest && hir.patProps[property].key.kind === PropKeyKind.Name)) {
          found = false;
          break;
        }
      }
      holds = found;
      break;
    }
    case PatKindTag.Array:
    case PatKindTag.Missing:
      holds = false;
      break;
  }
  return holds;
}

function goesOutOfSight(request: Pinned<FinishedFile>, builtins: Pinned<ResolvedBuiltins>, mention: ExprId): boolean {
  const { hir, bound } = request;
  let value: ExprId = mention;
  let isWhole: boolean = true;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(value);
    let user: ExprId;
    switch (parentOfExpr.kind) {
      case ParentKind.Expr:
        user = parentOfExpr.value;
        break;
      case ParentKind.Stmt: {
        const statement = parentOfExpr.value;
        return !isTestedOrDropped(request, statement, value);
      }
      case ParentKind.VarInit: {
        const declaration = parentOfExpr.value;
        return !isFollowedFromDeclaration(request, builtins, declaration, isWhole);
      }
      default:
        return true;
    }
    const kind = hir.exprs[user].kind;
    matched: {
      if (fileInTypeAssertionOperand(hir, user) === value) break matched;
      switch (kind.kind) {
        case ExprKindTag.Binary:
          switch (kind.op) {
            case BinOp.And:
              if (kind.left === value) return false;
              isWhole = false;
              break matched;
            case BinOp.Or:
            case BinOp.Nullish:
              isWhole = false;
              break matched;
            case BinOp.Comma:
              if (kind.right === value) {
                isWhole = false;
                break matched;
              }
              break;
          }
          return false;
        case ExprKindTag.Cond:
          if (kind.test !== value) {
            isWhole = false;
            break matched;
          }
          return false;
        case ExprKindTag.Index: {
          const { obj, index } = kind;
          if (obj === value) return !isKnownConstant(request, index);
          return false;
        }
        case ExprKindTag.Call: {
          const call = kind.value;
          if (hir.calls[call].callee === value) return false;
          break;
        }
        case ExprKindTag.New: {
          const call = kind.value;
          if (hir.calls[call].callee === value) return false;
          break;
        }
        case ExprKindTag.TaggedTemplate: {
          const call = kind.value;
          if (hir.calls[call].callee === value) return false;
          break;
        }
        case ExprKindTag.Assign:
          if (kind.target === value) return false;
          break;
        case ExprKindTag.Unary:
        case ExprKindTag.Dot:
        case ExprKindTag.Template:
          return false;
      }
      return true;
    }
    value = user;
  }
}

export class ObjectsOutOfSight implements Value {
  constructor(
    readonly request: Pinned<FinishedFile>,
    readonly builtins: Pinned<ResolvedBuiltins>,
    public evaluatesUnknownText: boolean,
    public evaluatesUnknownTextAmongItsNames: boolean,
    readonly closedHolders: Inline<Pinned<Vec<BuiltinId>>>,
  ) {}

  static new(request: Pinned<FinishedFile>, builtins: Pinned<ResolvedBuiltins>): Pinned<ObjectsOutOfSight> {
    "use inline";
    return new ObjectsOutOfSight(
      request,
      builtins,
      /* evaluatesUnknownText */ false,
      /* evaluatesUnknownTextAmongItsNames */ false,
      /* closedHolders */ new Vec<BuiltinId>(),
    );
  }

  isOfExpect(this: Pinned<ObjectsOutOfSight>, callee: ExprId): boolean {
    const hir = this.request.hir;
    let part: ExprId = callee;
    for (;;) {
      part = fileInSkipTypeAssertions(hir, part);
      const known = this.builtins.builtinOfExpression(part);
      if (known !== null) return isOfExpect(known);
      const kind = hir.exprs[part].kind;
      if (kind.kind === ExprKindTag.Dot) {
        part = kind.obj;
      } else if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        part = hir.calls[call].callee;
      } else {
        return false;
      }
    }
  }

  isCalledAsDirectEval(this: Pinned<ObjectsOutOfSight>, mention: ExprId): boolean {
    const bound = this.request.bound;
    const parentOfExpr = bound.parentOfExpr(findOutermostAssertion(this.request, mention));
    if (parentOfExpr.kind === ParentKind.Expr) {
      const user = parentOfExpr.value;
      return bound.evalScope(user) !== null;
    }
    return false;
  }

  mayEvaluateUnknownText(this: Pinned<ObjectsOutOfSight>, mention: ExprId, evaluator: BuiltinId): boolean {
    const request = this.request;
    const hir = this.request.hir;
    const callee = findWhereValueStands(request, mention);
    const parentOfExpr = request.bound.parentOfExpr(callee);
    if (parentOfExpr.kind !== ParentKind.Expr) return goesOutOfSight(request, this.builtins, mention);
    const user = parentOfExpr.value;
    const kind = hir.exprs[user].kind;
    if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return goesOutOfSight(request, this.builtins, mention);
    const call = kind.value;
    if (hir.calls[call].callee !== callee) return !this.isOfExpect(hir.calls[call].callee);
    const range = hir.calls[call].args.range();
    const all = hir.ids;
    const [from, to] = range;
    let operands = subarray(all, from, to);
    if (canonicalId(evaluator) === canonicalId(BuiltinId.Function)) {
      let found: boolean = true;
      for (;;) {
        const left = operands;
        if (left.length === 0) break;
        operands = subarray(left, 1);
        if (!isKnownConstant(request, left[0])) {
          found = false;
          break;
        }
      }
      return !found;
    }
    const left = operands;
    if (left.length > 0) operands = subarray(left, 1);
    return !(left.length === 0 || isKnownConstant(request, left[0]));
  }

  lookAt(this: Pinned<ObjectsOutOfSight>, expression: ExprId, kind: ExprKind): void {
    if (!(kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) return;
    const ofExpr = this.builtins.ofExpr(expression);
    const id =
      ofExpr !== null && ofExpr.kind === ResolvedKind.DynamicGlobal ? ofExpr.value.id : this.builtins.builtinOfExpression(expression);
    if (id === null) return;
    if (evaluatesText(id)) {
      const mayEvaluate = this.mayEvaluateUnknownText(expression, id);
      this.evaluatesUnknownText ||= mayEvaluate;
      const more = mayEvaluate && this.isCalledAsDirectEval(expression);
      this.evaluatesUnknownTextAmongItsNames ||= more;
    }
    const object = objectHeldAt(id);
    if (takesNoNames(object) && goesOutOfSight(this.request, this.builtins, expression)) this.closedHolders.push(object);
  }

  takeClosedHolders(this: Pinned<ObjectsOutOfSight>): Vec<BuiltinId> {
    const holders = pinned(this.closedHolders.taken());
    sharedSortUnstable<BuiltinId>(holders.all(), builtinIdCmp);
    holders.dedup((x, y) => x === y);
    return holders.moved();
  }
}
