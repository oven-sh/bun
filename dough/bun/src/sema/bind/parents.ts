"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { either } from "../../../rust/lists.ts";
import { Vec, type VecLike, pinned } from "../../../rust/vec.ts";
import { copyOver, subarray } from "dough";
import { u32Cmp } from "../../common/answers.ts";
import { Room64U32 } from "../../common/records.ts";
import type { Intern } from "../atom.ts";
import {
  type BindOptions,
  type BoundInGrowable,
  type ClassOwner,
  ClassOwnerKind,
  EXPRESSION_LOOP_HEADS,
  FLOW_ID_NONE,
  FnInfo,
  FnOwnerKind,
  LEN,
  type MemberOwner,
  MemberOwnerKind,
  NOT_REACHED,
  PATS,
  PATS_WITHOUT_PARENT,
  type PackedParent,
  type Parent,
  ParentKind,
  type PatParent,
  PatParentKind,
  type Recycled,
  SCOPE_ID_NONE,
  STMTS,
  type ScopeId,
  TYPES,
  UNREACHABLE,
  equalsClassOwner,
  fallBackToBinder,
  packedParentFrom,
  scopeIdFrom,
  scopeIdIsNone,
} from "./index.ts";
import {
  CLASS_ID_NONE,
  type CallId,
  Chain,
  type ClassId,
  EMPTY_ID_LIST,
  ENUM_ID_NONE,
  EXPR_ID_NONE,
  EXPR_TAG_COUNT,
  type Enum,
  type EnumId,
  type EnumMember,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FN_ID_NONE,
  FnBodyKind,
  type FnId,
  type IdList,
  type ImportEquals,
  type Jsx,
  type Mapped,
  ModifierKindTag,
  type Module,
  PatKindTag,
  type PropKey,
  PropKeyKind,
  PropKind,
  STMT_ID_NONE,
  Span,
  type StmtId,
  type StmtKind,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  type TupleElem,
  TupleMemberType,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParamId,
  type VarDecl,
  classIdIsSome,
  exprKindTag,
  fileInBranches,
  fileInBranches_Growable,
  fileInListAt,
  fileInListAt_GrowableTypeNodeId,
  fileInParamModifiers,
  fileInParamModifiers_Growable,
  fileInTemplateOf,
  fileInTemplateOf_Growable,
  fileInTypeArgsOfImportCall,
  fileInTypeArgsOfImportCall_Growable,
  patKindTag,
  stmtKindTag,
  typeNodeKindTag,
} from "../hir.ts";
import type { FileInGrowable, FileInInArena } from "../node.ts";
import { sharedSortUnstable } from "../util.ts";

function filled64U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room64U32(new Array<u32>(64).fill(x))).all;
}

function filled76U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room76U32(new Array<u32>(76).fill(x))).all;
}

function refill<T_, U extends { resize(length: usize, x: T_): void } & VecLike<T_> = Vec<T_>>(
  list: Pinned<U>,
  len: usize,
  value: T_,
): void {
  "use inline";
  list.length = 0;
  list.resize(len, value);
}

export const NO_FUNCTION: FnInfo = new FnInfo(
  { kind: FnOwnerKind.None },
  SCOPE_ID_NONE,
  /* enclosing */ FN_ID_NONE,
  /* returns */ EMPTY_ID_LIST,
  /* yields */ EMPTY_ID_LIST,
  /* end */ UNREACHABLE,
  /* exit */ FLOW_ID_NONE,
  /* containsThis */ false,
  /* isInConditionalType */ false,
  /* isContextSensitive */ null,
  /* mayInferParameterTypes */ true,
);

/**
 * The lists to fill in. Each is as long as the file's matching list and starts out with empty
 * entries.
 */
class Lists implements Value {
  constructor(
    public exprParent: Lasting<PackedParent[]>,
    readonly stmtParent: Lasting<PackedParent[]>,
    readonly patParent: Lasting<PatParent[]>,
    readonly propOwner: Lasting<ExprId[]>,
    readonly memberOwner: Lasting<MemberOwner[]>,
    readonly paramFn: Lasting<FnId[]>,
    readonly varStmt: Lasting<StmtId[]>,
    readonly caseStmt: Lasting<StmtId[]>,
    readonly classOwner: Lasting<ClassOwner[]>,
    readonly enumMemberOwner: Lasting<EnumId[]>,
    readonly fns: Lasting<FnInfo[]>,
    readonly typeQueryOperands: Pinned<Vec<ExprId>>,
    readonly classScope: Lasting<ScopeId[]>,
    readonly typeScope: Lasting<ScopeId[]>,
    readonly typeParamScope: Lasting<ScopeId[]>,
    /**
     * Lint only. `Bound.exprKinds` starts as all `NOT_REACHED`, `Bound.exprKindCounts` as all
     * zeros.
     */
    readonly exprKinds: Bytes,
    readonly exprKindCounts: Lasting<u32[]>,
    /** Lint only. `Bound.kindCounts` starts as all zeros. */
    readonly kindCounts: Lasting<u32[]>,
    /** Lint only. Receives the `return` statements, in the order of the file's statement list. */
    readonly returns: Pinned<Vec<u32>>,
  ) {}
}

/** Stored instead of the real scope for every node that `bind` reaches. */
const REACHED: ScopeId = 0;

/**
 * True if the file needs the full binder, because nodes that come from JSDoc comments are bound
 * where the comment is.
 */
function needsFullBinder(f: FileInGrowable): boolean {
  return f.isJs && f.jsdocComments.length !== 0;
}

/**
 * True if the file needs the full binder, because nodes that come from JSDoc comments are bound
 * where the comment is.
 */
function needsFullBinder_InArena(f: Pinned<FileInInArena>): boolean {
  "use inline";
  return f.isJs && (f.jsdocComments !== null ? f.jsdocComments.all() : []).length !== 0;
}

/**
 * `bind` for a formatter, which only needs each node's parent. Nothing is declared or resolved.
 * The result lives in `recycled`, as with `bindForLintIn`.
 *
 * Fills in `exprParent`, `stmtParent`, `patParent`, `propOwner`, `memberOwner`, `paramFn`,
 * `varStmt`, `caseStmt`, `classOwner`, `enumMemberOwner`, `typeQueryOperands` and the
 * `owner` of each entry in `fns`. The operand of a `typeof` type always gets `Parent.File`, where
 * `bind` gives it the enclosing function, namespace, class property or file. `classScope`,
 * `typeScope` and `typeParamScope` only have `REACHED` for each node that `bind` reaches. The few
 * files that need the binder get the full result of `bind`.
 */
export function bindForFormatIn(
  f: Pinned<FileInInArena>,
  options: BindOptions,
  atoms: Intern,
  recycled: Pinned<Recycled>,
): BoundInGrowable {
  if (fillIn(f, recycled.buffers().b, false)) return recycled.buffers().b;
  return fallBackToBinder(f, options, atoms, recycled);
}

/**
 * `bindForFormatIn` for a file that's still in the parser's growable lists. It doesn't read
 * anything that `File.finishNodes` computes. Returns `null` if the file needs the binder, which
 * takes a `File`. It isn't generic and is never inlined, so `fillIn` is compiled for it in this
 * crate, with this crate's options.
 */
export function tryBindForFormatIn(f: FileInGrowable, recycled: Pinned<Recycled>): BoundInGrowable | null {
  "use noinline";
  const buffers = recycled.buffers();
  const b = buffers.b;
  return fillIn_GrowableFalse(f, b) ? b : null;
}

/**
 * Fills in `b` as `bindForFormatIn` describes. With `LINT`, also fills in `exprKinds`,
 * `exprKindCounts` and `kindCounts`, and puts the `return` statements in `ids`, in the order of
 * the file's statement list. Returns false if the file needs the binder.
 */
function fillIn_GrowableFalse(f: FileInGrowable, b: BoundInGrowable): boolean {
  if (needsFullBinder(f) || !f.hasRoomForHandles()) return false;
  b.clear();
  refill<PackedParent>(b.exprParent, f.exprs.length, 0);
  refill<PackedParent>(b.stmtParent, f.stmts.length, 0);
  refill<PatParent>(b.patParent, f.pats.length, { kind: PatParentKind.None });
  refill<ExprId>(b.propOwner, f.props.length, EXPR_ID_NONE);
  refill<MemberOwner>(b.memberOwner, f.members.length, { kind: MemberOwnerKind.None });
  refill<FnId>(b.paramFn, f.params.length, FN_ID_NONE);
  refill<StmtId>(b.varStmt, f.varDecls.length, STMT_ID_NONE);
  refill<StmtId>(b.caseStmt, f.cases.length, STMT_ID_NONE);
  refill<ClassOwner>(b.classOwner, f.classes.length, { kind: ClassOwnerKind.Stmt, value: STMT_ID_NONE });
  refill<EnumId>(b.enumMemberOwner, f.enumMembers.length, ENUM_ID_NONE);
  refill(b.fns, f.fns.length, NO_FUNCTION);
  refill<ScopeId>(b.classScope, f.classes.length, SCOPE_ID_NONE);
  refill<ScopeId>(b.typeScope, f.types.length, SCOPE_ID_NONE);
  refill<ScopeId>(b.typeParamScope, f.typeParams.length, SCOPE_ID_NONE);
  return fill_GrowableFalse(f, listsOf(b)) && isDone(b);
}

/**
 * Fills in `b` as `bindForFormatIn` describes. With `LINT`, also fills in `exprKinds`,
 * `exprKindCounts` and `kindCounts`, and puts the `return` statements in `ids`, in the order of
 * the file's statement list. Returns false if the file needs the binder.
 */
export function fillIn<LINT extends Exact<boolean>>(f: Pinned<FileInInArena>, b: BoundInGrowable, lint: LINT): boolean {
  if (needsFullBinder_InArena(f) || !f.hasRoomForHandles()) return false;
  b.clear();
  if (lint) {
    refill<u8, Buf>(b.exprKinds, f.exprs.length, NOT_REACHED);
    refill<u32>(b.exprKindCounts, 2 * EXPR_TAG_COUNT, 0);
    refill<u32>(b.kindCounts, LEN, 0);
  }
  refill<PackedParent>(b.exprParent, f.exprs.length, 0);
  refill<PackedParent>(b.stmtParent, f.stmts.length, 0);
  refill<PatParent>(b.patParent, f.pats.length, { kind: PatParentKind.None });
  refill<ExprId>(b.propOwner, f.props.length, EXPR_ID_NONE);
  refill<MemberOwner>(b.memberOwner, f.members.length, { kind: MemberOwnerKind.None });
  refill<FnId>(b.paramFn, f.params.length, FN_ID_NONE);
  refill<StmtId>(b.varStmt, f.varDecls.length, STMT_ID_NONE);
  refill<StmtId>(b.caseStmt, f.cases.length, STMT_ID_NONE);
  refill<ClassOwner>(b.classOwner, f.classes.length, { kind: ClassOwnerKind.Stmt, value: STMT_ID_NONE });
  const list = f.enumMembers;
  refill<EnumId>(b.enumMemberOwner, (list !== null ? list.all() : []).length, ENUM_ID_NONE);
  refill(b.fns, f.fns.length, NO_FUNCTION);
  refill<ScopeId>(b.classScope, f.classes.length, SCOPE_ID_NONE);
  refill<ScopeId>(b.typeScope, f.types.length, SCOPE_ID_NONE);
  refill<ScopeId>(b.typeParamScope, f.typeParams.length, SCOPE_ID_NONE);
  return fill(f, pinned(listsOf(b)), lint) && isDone(b);
}

function listsOf(b: BoundInGrowable): Lists {
  "use inline";
  return new Lists(
    b.exprParent.all(),
    b.stmtParent.all(),
    b.patParent.all(),
    b.propOwner.all(),
    b.memberOwner.all(),
    b.paramFn.all(),
    b.varStmt.all(),
    b.caseStmt.all(),
    b.classOwner.all(),
    b.enumMemberOwner.all(),
    b.fns.all(),
    b.typeQueryOperands,
    b.classScope.all(),
    b.typeScope.all(),
    b.typeParamScope.all(),
    b.exprKinds.bytes(),
    b.exprKindCounts.all(),
    b.kindCounts.all(),
    /* returns */ b.ids,
  );
}

function isDone(b: BoundInGrowable): boolean {
  "use inline";
  sortAndDedup(b.typeQueryOperands);
  return everyNodeHasParent(
    b.exprParent.all(),
    b.stmtParent.all(),
    b.fns.all(),
    b.classOwner.all(),
    b.typeScope.all(),
    b.typeParamScope.all(),
  );
}

function sortAndDedup(typeQueryOperands: Pinned<Vec<ExprId>>): void {
  sharedSortUnstable<ExprId>(typeQueryOperands.all(), u32Cmp);
  typeQueryOperands.dedup((x, y) => x === y);
}

/**
 * Returns false if the file needs the binder. It also does if `everyNodeHasParent` is
 * false.
 */
function fill_GrowableFalse(f: FileInGrowable, lists: Pinned<Lists>): boolean {
  const exprParent = lists.exprParent;
  const stmtParent = lists.stmtParent;
  const patParent = lists.patParent;
  const propOwner = lists.propOwner;
  const memberOwner = lists.memberOwner;
  const paramFn = lists.paramFn;
  const varStmt = lists.varStmt;
  const caseStmt = lists.caseStmt;
  const classOwner = lists.classOwner;
  const enumMemberOwner = lists.enumMemberOwner;
  const fns = lists.fns;
  const typeQueryOperands = lists.typeQueryOperands;
  const classScope = lists.classScope;
  const typeScope = lists.typeScope;
  const typeParamScope = lists.typeParamScope;
  const exprKinds = lists.exprKinds;
  const exprKindCounts = lists.exprKindCounts;
  const kindCounts = lists.kindCounts;
  // Expressions go first so that the later passes overwrite them. The nodes that the parser
  // abandons are expressions, like the `A<T>` of `extends A<T>` and the `a = 1` of
  // `({ a = 1 }) => 0`, and their operands end up belonging to something that isn't an
  // expression. If two expressions claim an operand, the parser kept the one it created later.
  const counts = filled76U32(0);
  const all = f.exprs.all();
  for (let i = 0; i < all.length; i++) {
    const e = all[i];
    const id = i >>> 0;
    const me: Parent = { kind: ParentKind.Expr, value: id };
    // The rare `+ 1` kinds are fixed up in the match arms below (`link!`).
    const kind = (2 * exprKindTag(e.kind)) & 255;
    const kind2 = e.kind;
    let c: CallId;
    let operand: ExprId;
    let expr: ExprId;
    let ty: TypeNodeId;
    arm3: {
      arm2: {
        switch (kind2.kind) {
          case ExprKindTag.Missing:
          case ExprKindTag.Ident:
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
          case ExprKindTag.JsxText:
          case ExprKindTag.ImportMeta:
          case ExprKindTag.NewTarget:
            continue;
          case ExprKindTag.Dot: {
            const obj = kind2.obj;
            if (obj < exprParent.length) exprParent[obj] = packedParentFrom(me);
            continue;
          }
          case ExprKindTag.Index: {
            const { obj, index, chain } = kind2;
            if (false && (chain as Chain) !== Chain.No) {
              if (id < exprKinds.length) exprKinds[id] = (kind + 1) & 255;
              counts[kind] = (counts[kind] - 1) >>> 0;
              const at = kind + 1;
              counts[at] = (counts[at] + 1) >>> 0;
            }
            if (obj < exprParent.length) exprParent[obj] = packedParentFrom(me);
            if (index < exprParent.length) exprParent[index] = packedParentFrom(me);
            continue;
          }
          case ExprKindTag.Call:
            c = kind2.value;
            break;
          case ExprKindTag.New:
            c = kind2.value;
            break;
          case ExprKindTag.TaggedTemplate:
            c = kind2.value;
            break;
          case ExprKindTag.Template: {
            const [from, to]: [usize, usize] = kind2.exprs.range();
            for (let i2 = from; i2 < to; i2++) {
              const operand = scopeIdFrom(f.ids.room[i2]);
              if (operand < exprParent.length) exprParent[operand] = packedParentFrom(me);
            }
            continue;
          }
          case ExprKindTag.Array: {
            const [from, to]: [usize, usize] = kind2.value.range();
            for (let i2 = from; i2 < to; i2++) {
              const operand = scopeIdFrom(f.ids.room[i2]);
              if (operand < exprParent.length) exprParent[operand] = packedParentFrom(me);
            }
            continue;
          }
          case ExprKindTag.ImportCall: {
            const args = kind2.args;
            const [from, to]: [usize, usize] = args.range();
            for (let i2 = from; i2 < to; i2++) {
              const operand = scopeIdFrom(f.ids.room[i2]);
              if (operand < exprParent.length) exprParent[operand] = packedParentFrom(me);
            }
            if (f.importCallTypeArgs.length !== 0) {
              const [from2, to]: [usize, usize] = fileInTypeArgsOfImportCall_Growable(f, args).range();
              for (let i2 = from2; i2 < to; i2++) {
                const ty = scopeIdFrom(f.ids.room[i2]);
                if (ty < typeScope.length) typeScope[ty] = REACHED;
              }
            }
            continue;
          }
          case ExprKindTag.Object: {
            const props = kind2.value;
            const from = props.start;
            const end = (props.start + props.len) >>> 0;
            for (let i2 = from; i2 < end; i2++) {
              const p = scopeIdFrom(i2);
              if (p >= f.props.length) continue;
              const prop = f.props.room[p];
              if (p < propOwner.length) propOwner[p] = id;
              const at = prop.value;
              if (at < exprParent.length) exprParent[at] = packedParentFrom({ kind: ParentKind.Prop, value: p });
              const key = prop.key;
              if (key.kind === PropKeyKind.Computed) {
                const key2 = key.value;
                const kind = prop.kind;
                const namesAFunction = !(kind === PropKind.Init || kind === PropKind.Spread || kind === PropKind.Shorthand);
                if (key2 < exprParent.length) {
                  exprParent[key2] = packedParentFrom(
                    namesAFunction ? { kind: ParentKind.MethodKey, value: p } : { kind: ParentKind.PropKey, value: p },
                  );
                }
              }
            }
            continue;
          }
          case ExprKindTag.Fn: {
            const func = kind2.value;
            if (func < fns.length) fns[func] = fns[func].withOwner({ kind: FnOwnerKind.Expr, value: id });
            continue;
          }
          case ExprKindTag.Class: {
            const class_ = kind2.value;
            if (class_ < classOwner.length) classOwner[class_] = { kind: ClassOwnerKind.Expr, value: id } as ClassOwner;
            if (class_ < classScope.length) classScope[class_] = REACHED;
            continue;
          }
          case ExprKindTag.Binary: {
            const { left, right } = kind2;
            if (left < exprParent.length) exprParent[left] = packedParentFrom(me);
            if (right < exprParent.length) exprParent[right] = packedParentFrom(me);
            continue;
          }
          case ExprKindTag.Assign: {
            const { target, value } = kind2;
            if (target < exprParent.length) exprParent[target] = packedParentFrom(me);
            if (value < exprParent.length) exprParent[value] = packedParentFrom(me);
            continue;
          }
          case ExprKindTag.Cond: {
            const test = kind2.test;
            const branches2 = fileInBranches_Growable(f, kind2.branches);
            const { yes, no } = branches2;
            if (test < exprParent.length) exprParent[test] = packedParentFrom(me);
            if (yes < exprParent.length) exprParent[yes] = packedParentFrom(me);
            if (no < exprParent.length) exprParent[no] = packedParentFrom(me);
            continue;
          }
          case ExprKindTag.Unary:
            operand = kind2.operand;
            break arm2;
          case ExprKindTag.Spread:
            operand = kind2.value;
            break arm2;
          case ExprKindTag.Await:
            operand = kind2.value;
            break arm2;
          case ExprKindTag.AsConst:
            operand = kind2.value;
            break arm2;
          case ExprKindTag.NonNull:
            operand = kind2.value;
            break arm2;
          case ExprKindTag.Yield:
            operand = kind2.value;
            break arm2;
          case ExprKindTag.As: {
            const { expr: expr2, ty: ty2 } = kind2;
            expr = expr2;
            ty = ty2;
            break arm3;
          }
          case ExprKindTag.Satisfies: {
            const { expr: expr2, ty: ty2 } = kind2;
            expr = expr2;
            ty = ty2;
            break arm3;
          }
          case ExprKindTag.Instantiation: {
            const { expr, typeArgs } = kind2;
            if (expr < exprParent.length) exprParent[expr] = packedParentFrom(me);
            const [from, to]: [usize, usize] = fileInListAt_GrowableTypeNodeId(f, typeArgs).range();
            for (let i2 = from; i2 < to; i2++) {
              const ty = scopeIdFrom(f.ids.room[i2]);
              if (ty < typeScope.length) typeScope[ty] = REACHED;
            }
            continue;
          }
          case ExprKindTag.Jsx: {
            const jsx = kind2.value;
            if (jsx < f.jsx.length) {
              const jsx2 = f.jsx.room[jsx];
              const at = jsx2.tag;
              if (at < exprParent.length) exprParent[at] = packedParentFrom(me);
              const at2 = jsx2.closeTag;
              if (at2 < exprParent.length) exprParent[at2] = packedParentFrom(me);
              const [from, to]: [usize, usize] = jsx2.typeArgs.range();
              for (let i2 = from; i2 < to; i2++) {
                const ty = scopeIdFrom(f.ids.room[i2]);
                if (ty < typeScope.length) typeScope[ty] = REACHED;
              }
              const fromStart = jsx2.attrs.start;
              const end = (jsx2.attrs.start + jsx2.attrs.len) >>> 0;
              for (let i2 = fromStart; i2 < end; i2++) {
                const p = scopeIdFrom(i2);
                if (p >= f.props.length) continue;
                const prop = f.props.room[p];
                if (p < propOwner.length) propOwner[p] = id;
                const at = prop.value;
                if (at < exprParent.length) exprParent[at] = packedParentFrom({ kind: ParentKind.Prop, value: p });
                const key = prop.key;
                if (key.kind === PropKeyKind.Computed) {
                  const key2 = key.value;
                  const kind = prop.kind;
                  const namesAFunction = !(kind === PropKind.Init || kind === PropKind.Spread || kind === PropKind.Shorthand);
                  if (key2 < exprParent.length) {
                    exprParent[key2] = packedParentFrom(
                      namesAFunction ? { kind: ParentKind.MethodKey, value: p } : { kind: ParentKind.PropKey, value: p },
                    );
                  }
                }
              }
              const [from2, to2]: [usize, usize] = jsx2.children.range();
              for (let i2 = from2; i2 < to2; i2++) {
                const operand = scopeIdFrom(f.ids.room[i2]);
                if (operand < exprParent.length) exprParent[operand] = packedParentFrom(me);
              }
            }
            continue;
          }
        }
        if (c < f.calls.length) {
          const call = f.calls.room[c];
          if (e.kind.kind === ExprKindTag.Call) {
          }
          const at = call.callee;
          if (at < exprParent.length) exprParent[at] = packedParentFrom(me);
          if (e.kind.kind === ExprKindTag.TaggedTemplate) {
            const at = fileInTemplateOf_Growable(f, c);
            if (at < exprParent.length) exprParent[at] = packedParentFrom(me);
          }
          const [from, to]: [usize, usize] = call.args.range();
          for (let i2 = from; i2 < to; i2++) {
            const operand = scopeIdFrom(f.ids.room[i2]);
            if (operand < exprParent.length) exprParent[operand] = packedParentFrom(me);
          }
          const [from2, to2]: [usize, usize] = fileInListAt_GrowableTypeNodeId(f, call.typeArgs).range();
          for (let i2 = from2; i2 < to2; i2++) {
            const ty = scopeIdFrom(f.ids.room[i2]);
            if (ty < typeScope.length) typeScope[ty] = REACHED;
          }
        }
        continue;
      }
      if (operand < exprParent.length) exprParent[operand] = packedParentFrom(me);
      continue;
    }
    if (expr < exprParent.length) exprParent[expr] = packedParentFrom(me);
    if (ty < typeScope.length) typeScope[ty] = REACHED;
  }
  if (76 <= exprKindCounts.length) copyOver(subarray(exprKindCounts, 0, 76), 0, counts);
  const others = filled64U32(0);
  const typeNodes = f.types.all();
  for (let i = 0; i < typeNodes.length; i++) {
    const ty = typeNodes[i];
    const id = i >>> 0;
    const kind = ty.kind;
    let args: IdList<TypeNodeId>;
    let types: IdList<TypeNodeId>;
    let operand: TypeNodeId;
    arm3: {
      arm2: {
        switch (kind.kind) {
          case TypeNodeKindTag.Heritage:
            // This is an error. Its expression's parent is whatever contains the type.
            return false;
          case TypeNodeKindTag.Typeof: {
            const expr = kind.expr;
            const [from, to]: [usize, usize] = kind.args.range();
            for (let i2 = from; i2 < to; i2++) {
              const ty = scopeIdFrom(f.ids.room[i2]);
              if (ty < typeScope.length) typeScope[ty] = REACHED;
            }
            if (expr < exprParent.length) exprParent[expr] = packedParentFrom({ kind: ParentKind.File });
            let at: ExprId = expr;
            for (;;) {
              if (at >= f.exprs.length) break;
              const operand = f.exprs.room[at];
              typeQueryOperands.push(at);
              const kind = operand.kind;
              if (kind.kind !== ExprKindTag.Dot) break;
              at = kind.obj;
            }
            continue;
          }
          case TypeNodeKindTag.Fn: {
            const func = kind.value;
            if (func < fns.length) fns[func] = fns[func].withOwner({ kind: FnOwnerKind.Type, value: id });
            continue;
          }
          case TypeNodeKindTag.Object: {
            const members = kind.value;
            const from = members.start;
            const end = (members.start + members.len) >>> 0;
            for (let i2 = from; i2 < end; i2++) {
              const m = scopeIdFrom(i2);
              if (m < memberOwner.length) memberOwner[m] = { kind: MemberOwnerKind.TypeLiteral, value: id } as MemberOwner;
            }
            continue;
          }
          case TypeNodeKindTag.Mapped: {
            const mapped = kind.value;
            if (mapped < f.mapped.length) {
              const mapped2 = f.mapped.room[mapped];
              const self = Span.new<TypeParamId>(mapped2.param, 1);
              const from = self.start;
              const end = (self.start + self.len) >>> 0;
              for (let i2 = from; i2 < end; i2++) {
                const p = scopeIdFrom(i2);
                if (p < typeParamScope.length) typeParamScope[p] = REACHED;
                if (p < f.typeParams.length) {
                  const param = f.typeParams.room[p];
                  const at = param.constraint;
                  if (at < typeScope.length) typeScope[at] = REACHED;
                  const paramAt = param.default_;
                  if (paramAt < typeScope.length) typeScope[paramAt] = REACHED;
                }
              }
              const at = mapped2.nameTy;
              if (at < typeScope.length) typeScope[at] = REACHED;
              const at2 = mapped2.ty;
              if (at2 < typeScope.length) typeScope[at2] = REACHED;
              const fromStart = mapped2.members.start;
              const end2 = (mapped2.members.start + mapped2.members.len) >>> 0;
              for (let i2 = fromStart; i2 < end2; i2++) {
                const m = scopeIdFrom(i2);
                if (m < memberOwner.length) memberOwner[m] = { kind: MemberOwnerKind.TypeLiteral, value: id } as MemberOwner;
              }
            }
            continue;
          }
          case TypeNodeKindTag.Ref:
            args = kind.args;
            break;
          case TypeNodeKindTag.Import:
            args = kind.args;
            break;
          case TypeNodeKindTag.Template:
            types = kind.types;
            break arm2;
          case TypeNodeKindTag.Union:
            types = kind.value;
            break arm2;
          case TypeNodeKindTag.Intersection:
            types = kind.value;
            break arm2;
          case TypeNodeKindTag.Array:
            operand = kind.value;
            break arm3;
          case TypeNodeKindTag.Keyof:
            operand = kind.value;
            break arm3;
          case TypeNodeKindTag.Readonly:
            operand = kind.value;
            break arm3;
          case TypeNodeKindTag.Unique:
            operand = kind.value;
            break arm3;
          case TypeNodeKindTag.JSDoc:
            operand = kind.ty;
            break arm3;
          case TypeNodeKindTag.Predicate:
            operand = kind.ty;
            break arm3;
          case TypeNodeKindTag.Tuple: {
            const elements = kind.value;
            const from = elements.start;
            const end = (elements.start + elements.len) >>> 0;
            for (let i2 = from; i2 < end; i2++) {
              const e = scopeIdFrom(i2);
              // Whichever of `ty` and `written` contains the other.
              if (e < f.tupleElems.length) {
                const element = f.tupleElems.room[e];
                const at = element.memberType === TupleMemberType.Optional ? element.ty : element.written;
                if (at < typeScope.length) typeScope[at] = REACHED;
              }
            }
            continue;
          }
          case TypeNodeKindTag.Cond: {
            const { check_, extends_, yes, no } = kind;
            if (check_ < typeScope.length) typeScope[check_] = REACHED;
            if (extends_ < typeScope.length) typeScope[extends_] = REACHED;
            if (yes < typeScope.length) typeScope[yes] = REACHED;
            if (no < typeScope.length) typeScope[no] = REACHED;
            continue;
          }
          case TypeNodeKindTag.IndexedAccess: {
            const { obj, index } = kind;
            if (obj < typeScope.length) typeScope[obj] = REACHED;
            if (index < typeScope.length) typeScope[index] = REACHED;
            continue;
          }
          case TypeNodeKindTag.Infer: {
            const param = kind.value;
            // Only its constraint, not its default.
            if (param < typeParamScope.length) typeParamScope[param] = REACHED;
            const at = param < f.typeParams.length ? f.typeParams.room[param].constraint : TYPE_NODE_ID_NONE;
            if (at < typeScope.length) typeScope[at] = REACHED;
            continue;
          }
          case TypeNodeKindTag.Error:
          case TypeNodeKindTag.Keyword:
          case TypeNodeKindTag.StringLit:
          case TypeNodeKindTag.NumberLit:
          case TypeNodeKindTag.BigIntLit:
          case TypeNodeKindTag.BoolLit:
          case TypeNodeKindTag.UniqueSymbol:
            continue;
        }
        const [from, to]: [usize, usize] = args.range();
        for (let i2 = from; i2 < to; i2++) {
          const ty = scopeIdFrom(f.ids.room[i2]);
          if (ty < typeScope.length) typeScope[ty] = REACHED;
        }
        continue;
      }
      const [from, to]: [usize, usize] = types.range();
      for (let i2 = from; i2 < to; i2++) {
        const ty = scopeIdFrom(f.ids.room[i2]);
        if (ty < typeScope.length) typeScope[ty] = REACHED;
      }
      continue;
    }
    if (operand < typeScope.length) typeScope[operand] = REACHED;
  }
  for (const alias of f.aliases.all()) {
    const from = alias.typeParams.start;
    const end = (alias.typeParams.start + alias.typeParams.len) >>> 0;
    for (let i = from; i < end; i++) {
      const p = scopeIdFrom(i);
      if (p < typeParamScope.length) typeParamScope[p] = REACHED;
      if (p < f.typeParams.length) {
        const param = f.typeParams.room[p];
        const at = param.constraint;
        if (at < typeScope.length) typeScope[at] = REACHED;
        const paramAt = param.default_;
        if (paramAt < typeScope.length) typeScope[paramAt] = REACHED;
      }
    }
    const at = alias.ty;
    if (at < typeScope.length) typeScope[at] = REACHED;
  }
  const interfaces = f.interfaces.all();
  for (let i = 0; i < interfaces.length; i++) {
    const interface_ = interfaces[i];
    const from = interface_.typeParams.start;
    const end = (interface_.typeParams.start + interface_.typeParams.len) >>> 0;
    for (let i2 = from; i2 < end; i2++) {
      const p = scopeIdFrom(i2);
      if (p < typeParamScope.length) typeParamScope[p] = REACHED;
      if (p < f.typeParams.length) {
        const param = f.typeParams.room[p];
        const at = param.constraint;
        if (at < typeScope.length) typeScope[at] = REACHED;
        const paramAt = param.default_;
        if (paramAt < typeScope.length) typeScope[paramAt] = REACHED;
      }
    }
    const [from2, to]: [usize, usize] = interface_.extends_.range();
    for (let i2 = from2; i2 < to; i2++) {
      const ty = scopeIdFrom(f.ids.room[i2]);
      if (ty < typeScope.length) typeScope[ty] = REACHED;
    }
    const [from3, to2]: [usize, usize] = interface_.otherHeritage.range();
    for (let i2 = from3; i2 < to2; i2++) {
      const ty = scopeIdFrom(f.ids.room[i2]);
      if (ty < typeScope.length) typeScope[ty] = REACHED;
    }
    const fromStart = interface_.members.start;
    const end2 = (interface_.members.start + interface_.members.len) >>> 0;
    for (let i2 = fromStart; i2 < end2; i2++) {
      const m = scopeIdFrom(i2);
      if (m < memberOwner.length) memberOwner[m] = { kind: MemberOwnerKind.Interface, value: i >>> 0 } as MemberOwner;
    }
  }
  const classs = f.classes.all();
  for (let i = 0; i < classs.length; i++) {
    const class_ = classs[i];
    const id = i >>> 0;
    const from = class_.modifiers.start;
    const end = (class_.modifiers.start + class_.modifiers.len) >>> 0;
    for (let i2 = from; i2 < end; i2++) {
      const modifier = scopeIdFrom(i2);
      const modifier2 = modifier < f.modifiers.length ? f.modifiers.room[modifier] : null;
      if (modifier2 !== null && modifier2.kind.kind === ModifierKindTag.Decorator) {
        const e = modifier2.kind.value;
        if (e < exprParent.length) exprParent[e] = packedParentFrom({ kind: ParentKind.ClassDecorator, value: id });
      }
    }
    const at = class_.extends_;
    if (at < exprParent.length) exprParent[at] = packedParentFrom({ kind: ParentKind.ClassExtends, value: id });
    const [from2, to]: [usize, usize] = class_.otherExtends.range();
    for (let i2 = from2; i2 < to; i2++) {
      const other = scopeIdFrom(f.ids.room[i2]);
      if (other < exprParent.length) exprParent[other] = packedParentFrom({ kind: ParentKind.ClassExtends, value: id });
    }
    const fromStart = class_.typeParams.start;
    const end2 = (class_.typeParams.start + class_.typeParams.len) >>> 0;
    for (let i2 = fromStart; i2 < end2; i2++) {
      const p = scopeIdFrom(i2);
      if (p < typeParamScope.length) typeParamScope[p] = REACHED;
      if (p < f.typeParams.length) {
        const param = f.typeParams.room[p];
        const at = param.constraint;
        if (at < typeScope.length) typeScope[at] = REACHED;
        const paramAt = param.default_;
        if (paramAt < typeScope.length) typeScope[paramAt] = REACHED;
      }
    }
    const [from3, to2]: [usize, usize] = class_.extendsArgs.range();
    for (let i2 = from3; i2 < to2; i2++) {
      const ty = scopeIdFrom(f.ids.room[i2]);
      if (ty < typeScope.length) typeScope[ty] = REACHED;
    }
    const [from4, to3]: [usize, usize] = class_.implements_.range();
    for (let i2 = from4; i2 < to3; i2++) {
      const ty = scopeIdFrom(f.ids.room[i2]);
      if (ty < typeScope.length) typeScope[ty] = REACHED;
    }
    const [from5, to4]: [usize, usize] = class_.otherImplements.range();
    for (let i2 = from5; i2 < to4; i2++) {
      const ty = scopeIdFrom(f.ids.room[i2]);
      if (ty < typeScope.length) typeScope[ty] = REACHED;
    }
    const from6 = class_.members.start;
    const end3 = (class_.members.start + class_.members.len) >>> 0;
    for (let i2 = from6; i2 < end3; i2++) {
      const m = scopeIdFrom(i2);
      if (m < memberOwner.length) memberOwner[m] = { kind: MemberOwnerKind.Class, value: id } as MemberOwner;
    }
  }
  const members = f.members.all();
  for (let i = 0; i < members.length; i++) {
    const member = members[i];
    const id = i >>> 0;
    if (memberOwner[i].kind === MemberOwnerKind.Class) {
      const from = member.modifiers.start;
      const end = (member.modifiers.start + member.modifiers.len) >>> 0;
      for (let i2 = from; i2 < end; i2++) {
        const modifier = scopeIdFrom(i2);
        const modifier2 = modifier < f.modifiers.length ? f.modifiers.room[modifier] : null;
        if (modifier2 !== null && modifier2.kind.kind === ModifierKindTag.Decorator) {
          const e = modifier2.kind.value;
          if (e < exprParent.length) exprParent[e] = packedParentFrom({ kind: ParentKind.MemberDecorator, value: id });
        }
      }
    }
    const key = member.key;
    if (key.kind === PropKeyKind.Computed) {
      const key2 = key.value;
      if (key2 < exprParent.length) exprParent[key2] = packedParentFrom({ kind: ParentKind.MemberKey, value: id });
    }
    const at = member.func;
    if (at < fns.length) fns[at] = fns[at].withOwner({ kind: FnOwnerKind.Member, value: id });
    const memberAt = member.init;
    if (memberAt < exprParent.length) exprParent[memberAt] = packedParentFrom({ kind: ParentKind.MemberInit, value: id });
    const at2 = member.ty;
    if (at2 < typeScope.length) typeScope[at2] = REACHED;
  }
  const spans = f.modifiersOfStmts.all();
  for (const [id, modifiers] of spans) {
    if (id < f.stmts.length) {
      const s = f.stmts.room[id];
      if (s.kind.kind === StmtKindTag.Class) continue;
    }
    const from = modifiers.start;
    const end = (modifiers.start + modifiers.len) >>> 0;
    for (let i = from; i < end; i++) {
      const modifier = scopeIdFrom(i);
      const modifier2 = modifier < f.modifiers.length ? f.modifiers.room[modifier] : null;
      if (modifier2 !== null && modifier2.kind.kind === ModifierKindTag.Decorator) {
        const e = modifier2.kind.value;
        if (e < exprParent.length) exprParent[e] = packedParentFrom({ kind: ParentKind.Stmt, value: id });
      }
    }
  }
  const stmts = f.stmts.all();
  for (let i = 0; i < stmts.length; i++) {
    const s = stmts[i];
    const id = i >>> 0;
    const me: Parent = { kind: ParentKind.Stmt, value: id };
    const kind = s.kind as StmtKind;
    let e: ExprId;
    let test: ExprId;
    let body: StmtId;
    let left: StmtId;
    let expr: ExprId;
    let body2: StmtId;
    arm3: {
      arm2: {
        switch (kind.kind) {
          case StmtKindTag.Return: {
            const e = kind.value;
            if (e < exprParent.length) exprParent[e] = packedParentFrom(me);
            continue;
          }
          case StmtKindTag.Expr:
            e = kind.value;
            break;
          case StmtKindTag.Throw:
            e = kind.value;
            break;
          case StmtKindTag.ExportDefault:
            e = kind.value;
            break;
          case StmtKindTag.ExportAssign:
            e = kind.value;
            break;
          case StmtKindTag.Directive:
            e = kind.expr;
            break;
          case StmtKindTag.Var: {
            const declarations = kind.value;
            const from = declarations.start;
            const end = (declarations.start + declarations.len) >>> 0;
            for (let i2 = from; i2 < end; i2++) {
              const d = scopeIdFrom(i2);
              if (d < varStmt.length) varStmt[d] = id;
            }
            continue;
          }
          case StmtKindTag.Fn: {
            const func = kind.value;
            if (func < fns.length) fns[func] = fns[func].withOwner({ kind: FnOwnerKind.Stmt, value: id });
            continue;
          }
          case StmtKindTag.Class: {
            const class_ = kind.value;
            if (class_ < classOwner.length) classOwner[class_] = { kind: ClassOwnerKind.Stmt, value: id } as ClassOwner;
            if (class_ < classScope.length) classScope[class_] = REACHED;
            continue;
          }
          case StmtKindTag.If: {
            const { test, yes, no } = kind;
            if (test < exprParent.length) exprParent[test] = packedParentFrom(me);
            if (yes < stmtParent.length) stmtParent[yes] = packedParentFrom(me);
            if (no < stmtParent.length) stmtParent[no] = packedParentFrom(me);
            continue;
          }
          case StmtKindTag.While: {
            const { test: test2, body: body2 } = kind;
            test = test2;
            body = body2;
            break arm2;
          }
          case StmtKindTag.DoWhile: {
            const body2 = kind.body;
            test = kind.test;
            body = body2;
            break arm2;
          }
          case StmtKindTag.With: {
            const { object, body } = kind;
            if (object < exprParent.length) exprParent[object] = packedParentFrom(me);
            if (body < stmtParent.length) stmtParent[body] = packedParentFrom(me);
            continue;
          }
          case StmtKindTag.For: {
            const { init, test, update, body } = kind;
            if (test < exprParent.length) exprParent[test] = packedParentFrom(me);
            if (update < exprParent.length) exprParent[update] = packedParentFrom(me);
            if (init < stmtParent.length) stmtParent[init] = packedParentFrom(me);
            if (body < stmtParent.length) stmtParent[body] = packedParentFrom(me);
            continue;
          }
          case StmtKindTag.ForIn: {
            const { left: left2, expr: expr2, body } = kind;
            left = left2;
            expr = expr2;
            body2 = body;
            break arm3;
          }
          case StmtKindTag.ForOf: {
            const { left: left2, expr: expr2, body } = kind;
            left = left2;
            expr = expr2;
            body2 = body;
            break arm3;
          }
          case StmtKindTag.Block: {
            const [from, to]: [usize, usize] = kind.value.range();
            for (let i2 = from; i2 < to; i2++) {
              const inner = scopeIdFrom(f.ids.room[i2]);
              if (inner < stmtParent.length) stmtParent[inner] = packedParentFrom(me);
            }
            continue;
          }
          case StmtKindTag.Switch: {
            const { expr, cases } = kind;
            if (expr < exprParent.length) exprParent[expr] = packedParentFrom(me);
            const from = cases.start;
            const end = (cases.start + cases.len) >>> 0;
            for (let i2 = from; i2 < end; i2++) {
              const c = scopeIdFrom(i2);
              if (c < caseStmt.length) caseStmt[c] = id;
              if (c >= f.cases.length) continue;
              const case_ = f.cases.room[c];
              const at = case_.test;
              if (at < exprParent.length) exprParent[at] = packedParentFrom({ kind: ParentKind.Case, value: c });
              const [from2, to]: [usize, usize] = case_.body.range();
              for (let i3 = from2; i3 < to; i3++) {
                const inner = scopeIdFrom(f.ids.room[i3]);
                if (inner < stmtParent.length) stmtParent[inner] = packedParentFrom(me);
              }
            }
            continue;
          }
          case StmtKindTag.Try: {
            const { block, param, handler, finalizer } = kind;
            if (param < varStmt.length) varStmt[param] = id;
            if (block < stmtParent.length) stmtParent[block] = packedParentFrom(me);
            if (handler < stmtParent.length) stmtParent[handler] = packedParentFrom(me);
            if (finalizer < stmtParent.length) stmtParent[finalizer] = packedParentFrom(me);
            continue;
          }
          case StmtKindTag.Labeled: {
            const body = kind.body;
            if (body < stmtParent.length) stmtParent[body] = packedParentFrom(me);
            continue;
          }
          case StmtKindTag.ImportEquals: {
            const import_ = kind.value;
            if (import_ < f.importEquals.length) {
              const import2 = f.importEquals.room[import_];
              const at = import2.expression;
              if (at < exprParent.length) exprParent[at] = packedParentFrom(me);
            }
            continue;
          }
          case StmtKindTag.Empty:
          case StmtKindTag.Debugger:
          case StmtKindTag.Interface:
          case StmtKindTag.TypeAlias:
          case StmtKindTag.Enum:
          case StmtKindTag.Module:
          case StmtKindTag.Break:
          case StmtKindTag.Continue:
          case StmtKindTag.Import:
          case StmtKindTag.ExportNamed:
          case StmtKindTag.ExportStar:
          case StmtKindTag.ExportAsNamespace:
            continue;
        }
        if (e < exprParent.length) exprParent[e] = packedParentFrom(me);
        continue;
      }
      if (test < exprParent.length) exprParent[test] = packedParentFrom(me);
      if (body < stmtParent.length) stmtParent[body] = packedParentFrom(me);
      continue;
    }
    if (expr < exprParent.length) exprParent[expr] = packedParentFrom(me);
    if (left < stmtParent.length) stmtParent[left] = packedParentFrom(me);
    if (body2 < stmtParent.length) stmtParent[body2] = packedParentFrom(me);
  }
  const funcs = f.fns.all();
  for (let i = 0; i < funcs.length; i++) {
    const func = funcs[i];
    const id = i >>> 0;
    const at = func.thisParam;
    if (at < paramFn.length) paramFn[at] = id;
    const from = func.typeParams.start;
    const end = (func.typeParams.start + func.typeParams.len) >>> 0;
    for (let i2 = from; i2 < end; i2++) {
      const p = scopeIdFrom(i2);
      if (p < typeParamScope.length) typeParamScope[p] = REACHED;
      if (p < f.typeParams.length) {
        const param = f.typeParams.room[p];
        const at = param.constraint;
        if (at < typeScope.length) typeScope[at] = REACHED;
        const paramAt = param.default_;
        if (paramAt < typeScope.length) typeScope[paramAt] = REACHED;
      }
    }
    const funcAt = func.ret;
    if (funcAt < typeScope.length) typeScope[funcAt] = REACHED;
    const at2 = func.thisTy(f);
    if (at2 < typeScope.length) typeScope[at2] = REACHED;
    // Decorators on a class member's parameters are evaluated with the class.
    const owner = fns[i].owner;
    let class_: ClassId;
    if (owner.kind === FnOwnerKind.Member) {
      const m = owner.value;
      const memberOwner2 = m < memberOwner.length ? memberOwner[m] : null;
      if (memberOwner2 !== null && memberOwner2.kind === MemberOwnerKind.Class) class_ = memberOwner2.value;
      else class_ = CLASS_ID_NONE;
    } else {
      class_ = CLASS_ID_NONE;
    }
    const fromStart = func.params.start;
    const end2 = (func.params.start + func.params.len) >>> 0;
    for (let i2 = fromStart; i2 < end2; i2++) {
      const p = scopeIdFrom(i2);
      if (p >= f.params.length) continue;
      const param = f.params.room[p];
      if (p < paramFn.length) paramFn[p] = id;
      const at = param.pat;
      if (at < patParent.length) patParent[at] = { kind: PatParentKind.Param, value: p } as PatParent;
      // Marks the types and the type parameters that `bind` reaches from a node.
      const paramAt = param.ty;
      if (paramAt < typeScope.length) typeScope[paramAt] = REACHED;
      const at10 = param.default_;
      if (at10 < exprParent.length) exprParent[at10] = packedParentFrom({ kind: ParentKind.ParamDefault, value: p });
      const self = fileInParamModifiers_Growable(f, p);
      const from2 = self.start;
      const end = (self.start + self.len) >>> 0;
      for (let i3 = from2; i3 < end; i3++) {
        const modifier = scopeIdFrom(i3);
        const modifier2 = modifier < f.modifiers.length ? f.modifiers.room[modifier] : null;
        if (modifier2 !== null && modifier2.kind.kind === ModifierKindTag.Decorator) {
          const e = modifier2.kind.value;
          if (e < exprParent.length) {
            const some = classIdIsSome(class_);
            exprParent[e] = packedParentFrom(some ? { kind: ParentKind.ParamDecorator, value: p } : { kind: ParentKind.FnBody, value: id });
          }
        }
      }
    }
    const body = func.body;
    switch (body.kind) {
      case FnBodyKind.None:
        break;
      case FnBodyKind.Expr: {
        const e = body.value;
        if (e < exprParent.length) exprParent[e] = packedParentFrom({ kind: ParentKind.FnBody, value: id });
        break;
      }
      case FnBodyKind.Block: {
        const [from2, to]: [usize, usize] = body.value.range();
        for (let i2 = from2; i2 < to; i2++) {
          const s = scopeIdFrom(f.ids.room[i2]);
          if (s < stmtParent.length) stmtParent[s] = packedParentFrom({ kind: ParentKind.FnBody, value: id });
        }
        break;
      }
    }
  }
  fillVarDecls(f.varDecls.all(), exprParent, patParent, typeScope);
  const pats = f.pats.all();
  for (let i = 0; i < pats.length; i++) {
    const pat = pats[i];
    const id = i >>> 0;
    const kind = pat.kind;
    switch (kind.kind) {
      case PatKindTag.Missing:
      case PatKindTag.Ident:
        break;
      case PatKindTag.Object: {
        const props = kind.value;
        const from = props.start;
        const end = (props.start + props.len) >>> 0;
        for (let i2 = from; i2 < end; i2++) {
          const p = scopeIdFrom(i2);
          if (p >= f.patProps.length) continue;
          const prop = f.patProps.room[p];
          const key = prop.key as PropKey;
          if (key.kind === PropKeyKind.Computed) {
            const key2 = key.value;
            if (key2 < exprParent.length) exprParent[key2] = packedParentFrom({ kind: ParentKind.PatKey, value: p });
          }
          const at = prop.default_;
          if (at < exprParent.length) exprParent[at] = packedParentFrom({ kind: ParentKind.PatPropDefault, value: p });
          const propAt = prop.value;
          if (propAt < patParent.length) patParent[propAt] = { kind: PatParentKind.Prop, first: id, second: p } as PatParent;
        }
        break;
      }
      case PatKindTag.Array: {
        const elements = kind.value;
        const from = elements.start;
        const end = (elements.start + elements.len) >>> 0;
        for (let i2 = from; i2 < end; i2++) {
          const e = scopeIdFrom(i2);
          if (e >= f.patElems.length) continue;
          const element = f.patElems.room[e];
          const at = element.default_;
          if (at < exprParent.length) exprParent[at] = packedParentFrom({ kind: ParentKind.PatElemDefault, value: e });
          const elementAt = element.pat;
          if (elementAt < patParent.length) patParent[elementAt] = { kind: PatParentKind.Elem, first: id, second: e } as PatParent;
        }
        break;
      }
    }
  }
  const enums = f.enums.all();
  for (let i = 0; i < enums.length; i++) {
    const declaration = enums[i];
    const from = declaration.members.start;
    const end = (declaration.members.start + declaration.members.len) >>> 0;
    for (let i2 = from; i2 < end; i2++) {
      const m = scopeIdFrom(i2);
      if (m < enumMemberOwner.length) enumMemberOwner[m] = i >>> 0;
      if (m < f.enumMembers.length) {
        const member = f.enumMembers.room[m];
        const at = member.computedName;
        if (at < exprParent.length) exprParent[at] = packedParentFrom({ kind: ParentKind.EnumInit, value: m });
        const memberAt = member.init;
        if (memberAt < exprParent.length) exprParent[memberAt] = packedParentFrom({ kind: ParentKind.EnumInit, value: m });
      }
    }
  }
  const modules = f.modules.all();
  for (let i = 0; i < modules.length; i++) {
    const module = modules[i];
    const [from, to]: [usize, usize] = module.body.range();
    for (let i2 = from; i2 < to; i2++) {
      const s = scopeIdFrom(f.ids.room[i2]);
      if (s < stmtParent.length) stmtParent[s] = packedParentFrom({ kind: ParentKind.Module, value: i >>> 0 });
    }
  }
  const [from, to]: [usize, usize] = f.body.range();
  for (let i = from; i < to; i++) {
    const s = scopeIdFrom(f.ids.room[i]);
    if (s < stmtParent.length) stmtParent[s] = packedParentFrom({ kind: ParentKind.File });
  }
  const all2 = f.importAttributes.all();
  for (const [, attributes] of all2) {
    if (attributes < exprParent.length) exprParent[attributes] = packedParentFrom({ kind: ParentKind.File });
  }
  for (const specifier of f.specifierExpressions.all()) {
    // A `NONE` id is out of range, so it's skipped.
    if (specifier < exprParent.length) exprParent[specifier] = packedParentFrom({ kind: ParentKind.File });
  }
  if (64 <= kindCounts.length) copyOver(subarray(kindCounts, 0, 64), 0, others);
  return true;
}

/**
 * Returns false if the file needs the binder. It also does if `everyNodeHasParent` is
 * false.
 */
function fill<LINT extends Exact<boolean>>(f: Pinned<FileInInArena>, lists: Pinned<Lists>, lint: LINT): boolean {
  const exprParent = lists.exprParent;
  const stmtParent = lists.stmtParent;
  const patParent = lists.patParent;
  const propOwner = lists.propOwner;
  const memberOwner = lists.memberOwner;
  const paramFn = lists.paramFn;
  const varStmt = lists.varStmt;
  const caseStmt = lists.caseStmt;
  const classOwner = lists.classOwner;
  const enumMemberOwner = lists.enumMemberOwner;
  const fns = lists.fns;
  const typeQueryOperands = lists.typeQueryOperands;
  const classScope = lists.classScope;
  const typeScope = lists.typeScope;
  const typeParamScope = lists.typeParamScope;
  const exprKinds = lists.exprKinds;
  const exprKindCounts = lists.exprKindCounts;
  const kindCounts = lists.kindCounts;
  const returns = lists.returns;
  // Expressions go first so that the later passes overwrite them. The nodes that the parser
  // abandons are expressions, like the `A<T>` of `extends A<T>` and the `a = 1` of
  // `({ a = 1 }) => 0`, and their operands end up belonging to something that isn't an
  // expression. If two expressions claim an operand, the parser kept the one it created later.
  const counts = filled76U32(0);
  const all = f.exprs;
  for (let i = 0; i < all.length; i++) {
    const e = all[i];
    const id = i >>> 0;
    const me: Parent = { kind: ParentKind.Expr, value: id };
    // The rare `+ 1` kinds are fixed up in the match arms below (`link!`).
    const kind = (2 * exprKindTag(e.kind)) & 255;
    if (lint) {
      if (id < exprKinds.length) exprKinds[id] = kind;
      counts[kind] = (counts[kind] + 1) >>> 0;
    }
    const kind2 = e.kind;
    let c: CallId;
    let operand: ExprId;
    let expr: ExprId;
    let ty: TypeNodeId;
    arm3: {
      arm2: {
        switch (kind2.kind) {
          case ExprKindTag.Missing:
            if (lint) {
              if (id < exprKinds.length) exprKinds[id] = NOT_REACHED;
              counts[kind] = (counts[kind] - 1) >>> 0;
            }
            continue;
          case ExprKindTag.Ident:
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
          case ExprKindTag.JsxText:
          case ExprKindTag.ImportMeta:
          case ExprKindTag.NewTarget:
            continue;
          case ExprKindTag.Dot: {
            const { obj, chain } = kind2;
            if (lint && chain !== Chain.No) {
              if (id < exprKinds.length) exprKinds[id] = (kind + 1) & 255;
              counts[kind] = (counts[kind] - 1) >>> 0;
              const at = kind + 1;
              counts[at] = (counts[at] + 1) >>> 0;
            }
            if (obj < exprParent.length) exprParent[obj] = packedParentFrom(me);
            continue;
          }
          case ExprKindTag.Index: {
            const { obj, index, chain } = kind2;
            if (lint && (chain as Chain) !== Chain.No) {
              if (id < exprKinds.length) exprKinds[id] = (kind + 1) & 255;
              counts[kind] = (counts[kind] - 1) >>> 0;
              const at = kind + 1;
              counts[at] = (counts[at] + 1) >>> 0;
            }
            if (obj < exprParent.length) exprParent[obj] = packedParentFrom(me);
            if (index < exprParent.length) exprParent[index] = packedParentFrom(me);
            continue;
          }
          case ExprKindTag.Call:
            c = kind2.value;
            break;
          case ExprKindTag.New:
            c = kind2.value;
            break;
          case ExprKindTag.TaggedTemplate:
            c = kind2.value;
            break;
          case ExprKindTag.Template: {
            const range = kind2.exprs.range();
            const ids = f.ids;
            const [from, to] = range;
            for (let i2 = from; i2 < to; i2++) {
              const operand = scopeIdFrom(ids[i2]);
              if (operand < exprParent.length) exprParent[operand] = packedParentFrom(me);
            }
            continue;
          }
          case ExprKindTag.Array: {
            const range = kind2.value.range();
            const ids = f.ids;
            const [from, to] = range;
            for (let i2 = from; i2 < to; i2++) {
              const operand = scopeIdFrom(ids[i2]);
              if (operand < exprParent.length) exprParent[operand] = packedParentFrom(me);
            }
            continue;
          }
          case ExprKindTag.ImportCall: {
            const args = kind2.args;
            const range = args.range();
            const ids = f.ids;
            const [from, to] = range;
            for (let i2 = from; i2 < to; i2++) {
              const operand = scopeIdFrom(ids[i2]);
              if (operand < exprParent.length) exprParent[operand] = packedParentFrom(me);
            }
            const list = f.importCallTypeArgs;
            if ((list !== null ? list.all() : []).length !== 0) {
              const range = fileInTypeArgsOfImportCall(f, args).range();
              const ids = f.ids;
              const [rangeFrom, to] = range;
              for (let i2 = rangeFrom; i2 < to; i2++) {
                const ty = scopeIdFrom(ids[i2]);
                if (ty < typeScope.length) typeScope[ty] = REACHED;
              }
            }
            continue;
          }
          case ExprKindTag.Object: {
            const props = kind2.value;
            const from = props.start;
            const end = (props.start + props.len) >>> 0;
            for (let i2 = from; i2 < end; i2++) {
              const p = scopeIdFrom(i2);
              if (p >= f.props.length) continue;
              const prop = f.props[p];
              if (p < propOwner.length) propOwner[p] = id;
              const at = prop.value;
              if (at < exprParent.length) exprParent[at] = packedParentFrom({ kind: ParentKind.Prop, value: p });
              const key = prop.key;
              if (key.kind === PropKeyKind.Computed) {
                const key2 = key.value;
                const kind = prop.kind;
                const namesAFunction = !(kind === PropKind.Init || kind === PropKind.Spread || kind === PropKind.Shorthand);
                if (key2 < exprParent.length) {
                  exprParent[key2] = packedParentFrom(
                    namesAFunction ? { kind: ParentKind.MethodKey, value: p } : { kind: ParentKind.PropKey, value: p },
                  );
                }
              }
            }
            continue;
          }
          case ExprKindTag.Fn: {
            const func = kind2.value;
            if (func < fns.length) fns[func] = fns[func].withOwner({ kind: FnOwnerKind.Expr, value: id });
            continue;
          }
          case ExprKindTag.Class: {
            const class_ = kind2.value;
            if (class_ < classOwner.length) classOwner[class_] = { kind: ClassOwnerKind.Expr, value: id } as ClassOwner;
            if (class_ < classScope.length) classScope[class_] = REACHED;
            continue;
          }
          case ExprKindTag.Binary: {
            const { left, right } = kind2;
            if (left < exprParent.length) exprParent[left] = packedParentFrom(me);
            if (right < exprParent.length) exprParent[right] = packedParentFrom(me);
            continue;
          }
          case ExprKindTag.Assign: {
            const { target, value } = kind2;
            if (target < exprParent.length) exprParent[target] = packedParentFrom(me);
            if (value < exprParent.length) exprParent[value] = packedParentFrom(me);
            continue;
          }
          case ExprKindTag.Cond: {
            const test = kind2.test;
            const branches2 = fileInBranches(f, kind2.branches);
            const { yes, no } = branches2;
            if (test < exprParent.length) exprParent[test] = packedParentFrom(me);
            if (yes < exprParent.length) exprParent[yes] = packedParentFrom(me);
            if (no < exprParent.length) exprParent[no] = packedParentFrom(me);
            continue;
          }
          case ExprKindTag.Unary:
            operand = kind2.operand;
            break arm2;
          case ExprKindTag.Spread:
            operand = kind2.value;
            break arm2;
          case ExprKindTag.Await:
            operand = kind2.value;
            break arm2;
          case ExprKindTag.AsConst:
            operand = kind2.value;
            break arm2;
          case ExprKindTag.NonNull:
            operand = kind2.value;
            break arm2;
          case ExprKindTag.Yield:
            operand = kind2.value;
            break arm2;
          case ExprKindTag.As: {
            const { expr: expr2, ty: ty2 } = kind2;
            expr = expr2;
            ty = ty2;
            break arm3;
          }
          case ExprKindTag.Satisfies: {
            const { expr: expr2, ty: ty2 } = kind2;
            expr = expr2;
            ty = ty2;
            break arm3;
          }
          case ExprKindTag.Instantiation: {
            const { expr, typeArgs } = kind2;
            if (expr < exprParent.length) exprParent[expr] = packedParentFrom(me);
            const range = fileInListAt(f, typeArgs).range();
            const ids = f.ids;
            const [from, to] = range;
            for (let i2 = from; i2 < to; i2++) {
              const ty = scopeIdFrom(ids[i2]);
              if (ty < typeScope.length) typeScope[ty] = REACHED;
            }
            continue;
          }
          case ExprKindTag.Jsx: {
            const jsx = kind2.value;
            const list = f.jsx;
            const jsxs: Lasting<Jsx[]> = list !== null ? list.all() : [];
            if (jsx < jsxs.length) {
              const jsxsJsx = jsxs[jsx];
              const at = jsxsJsx.tag;
              if (at < exprParent.length) exprParent[at] = packedParentFrom(me);
              const jsxsJsxAt = jsxsJsx.closeTag;
              if (jsxsJsxAt < exprParent.length) exprParent[jsxsJsxAt] = packedParentFrom(me);
              const range = jsxsJsx.typeArgs.range();
              const ids = f.ids;
              const [from, to] = range;
              for (let i2 = from; i2 < to; i2++) {
                const ty = scopeIdFrom(ids[i2]);
                if (ty < typeScope.length) typeScope[ty] = REACHED;
              }
              const fromStart = jsxsJsx.attrs.start;
              const end = (jsxsJsx.attrs.start + jsxsJsx.attrs.len) >>> 0;
              for (let i2 = fromStart; i2 < end; i2++) {
                const p = scopeIdFrom(i2);
                if (p >= f.props.length) continue;
                const prop = f.props[p];
                if (p < propOwner.length) propOwner[p] = id;
                const at = prop.value;
                if (at < exprParent.length) exprParent[at] = packedParentFrom({ kind: ParentKind.Prop, value: p });
                const key = prop.key;
                if (key.kind === PropKeyKind.Computed) {
                  const key2 = key.value;
                  const kind = prop.kind;
                  const namesAFunction = !(kind === PropKind.Init || kind === PropKind.Spread || kind === PropKind.Shorthand);
                  if (key2 < exprParent.length) {
                    exprParent[key2] = packedParentFrom(
                      namesAFunction ? { kind: ParentKind.MethodKey, value: p } : { kind: ParentKind.PropKey, value: p },
                    );
                  }
                }
              }
              const jsxsJsxRange = jsxsJsx.children.range();
              const ids2 = f.ids;
              const [jsxsJsxRangeFrom, jsxsJsxRangeTo] = jsxsJsxRange;
              for (let i2 = jsxsJsxRangeFrom; i2 < jsxsJsxRangeTo; i2++) {
                const operand = scopeIdFrom(ids2[i2]);
                if (operand < exprParent.length) exprParent[operand] = packedParentFrom(me);
              }
            }
            continue;
          }
        }
        if (c < f.calls.length) {
          const call = f.calls[c];
          if (e.kind.kind === ExprKindTag.Call && lint && call.chain !== Chain.No) {
            if (id < exprKinds.length) exprKinds[id] = (kind + 1) & 255;
            counts[kind] = (counts[kind] - 1) >>> 0;
            const at = kind + 1;
            counts[at] = (counts[at] + 1) >>> 0;
          }
          const at = call.callee;
          if (at < exprParent.length) exprParent[at] = packedParentFrom(me);
          if ((e.kind as ExprKind).kind === ExprKindTag.TaggedTemplate) {
            const at = fileInTemplateOf(f, c);
            if (at < exprParent.length) exprParent[at] = packedParentFrom(me);
          }
          const range = call.args.range();
          const ids = f.ids;
          const [from, to] = range;
          for (let i2 = from; i2 < to; i2++) {
            const operand = scopeIdFrom(ids[i2]);
            if (operand < exprParent.length) exprParent[operand] = packedParentFrom(me);
          }
          const range2 = fileInListAt(f, call.typeArgs).range();
          const ids2 = f.ids;
          const [from2, to2] = range2;
          for (let i2 = from2; i2 < to2; i2++) {
            const ty = scopeIdFrom(ids2[i2]);
            if (ty < typeScope.length) typeScope[ty] = REACHED;
          }
        }
        continue;
      }
      if (operand < exprParent.length) exprParent[operand] = packedParentFrom(me);
      continue;
    }
    if (expr < exprParent.length) exprParent[expr] = packedParentFrom(me);
    if (ty < typeScope.length) typeScope[ty] = REACHED;
  }
  if (76 <= exprKindCounts.length) copyOver(subarray(exprKindCounts, 0, 76), 0, counts);
  const others = filled64U32(0);
  const types = f.types;
  for (let i = 0; i < types.length; i++) {
    const ty = types[i];
    const id = i >>> 0;
    if (lint) {
      const at = TYPES + typeNodeKindTag(ty.kind);
      others[at] = (others[at] + 1) >>> 0;
    }
    const kind = ty.kind;
    {
      let args: IdList<TypeNodeId>;
      let types: IdList<TypeNodeId>;
      let operand: TypeNodeId;
      arm3: {
        arm2: {
          switch (kind.kind) {
            case TypeNodeKindTag.Heritage:
              // This is an error. Its expression's parent is whatever contains the type.
              return false;
            case TypeNodeKindTag.Typeof: {
              const expr = kind.expr;
              const range = kind.args.range();
              const ids = f.ids;
              const [from, to] = range;
              for (let i2 = from; i2 < to; i2++) {
                const ty = scopeIdFrom(ids[i2]);
                if (ty < typeScope.length) typeScope[ty] = REACHED;
              }
              if (expr < exprParent.length) exprParent[expr] = packedParentFrom({ kind: ParentKind.File });
              let at: ExprId = expr;
              for (;;) {
                if (at >= f.exprs.length) break;
                const operand = f.exprs[at];
                typeQueryOperands.push(at);
                const kind = operand.kind;
                if (kind.kind !== ExprKindTag.Dot) break;
                at = kind.obj;
              }
              continue;
            }
            case TypeNodeKindTag.Fn: {
              const func = kind.value;
              if (func < fns.length) fns[func] = fns[func].withOwner({ kind: FnOwnerKind.Type, value: id });
              continue;
            }
            case TypeNodeKindTag.Object: {
              const members = kind.value;
              const from = members.start;
              const end = (members.start + members.len) >>> 0;
              for (let i2 = from; i2 < end; i2++) {
                const m = scopeIdFrom(i2);
                if (m < memberOwner.length) memberOwner[m] = { kind: MemberOwnerKind.TypeLiteral, value: id } as MemberOwner;
              }
              continue;
            }
            case TypeNodeKindTag.Mapped: {
              const mapped = kind.value;
              const list = f.mapped;
              const mappeds: Lasting<Mapped[]> = list !== null ? list.all() : [];
              if (mapped < mappeds.length) {
                const mappedsMapped = mappeds[mapped];
                const self = Span.new<TypeParamId>(mappedsMapped.param, 1);
                const from = self.start;
                const end = (self.start + self.len) >>> 0;
                for (let i2 = from; i2 < end; i2++) {
                  const p = scopeIdFrom(i2);
                  if (p < typeParamScope.length) typeParamScope[p] = REACHED;
                  if (p < f.typeParams.length) {
                    const param = f.typeParams[p];
                    const at = param.constraint;
                    if (at < typeScope.length) typeScope[at] = REACHED;
                    const paramAt = param.default_;
                    if (paramAt < typeScope.length) typeScope[paramAt] = REACHED;
                  }
                }
                const at = mappedsMapped.nameTy;
                if (at < typeScope.length) typeScope[at] = REACHED;
                const mappedsMappedAt = mappedsMapped.ty;
                if (mappedsMappedAt < typeScope.length) typeScope[mappedsMappedAt] = REACHED;
                const fromStart = mappedsMapped.members.start;
                const end2 = (mappedsMapped.members.start + mappedsMapped.members.len) >>> 0;
                for (let i2 = fromStart; i2 < end2; i2++) {
                  const m = scopeIdFrom(i2);
                  if (m < memberOwner.length) memberOwner[m] = { kind: MemberOwnerKind.TypeLiteral, value: id } as MemberOwner;
                }
              }
              continue;
            }
            case TypeNodeKindTag.Ref:
              args = kind.args;
              break;
            case TypeNodeKindTag.Import:
              args = kind.args;
              break;
            case TypeNodeKindTag.Template:
              types = kind.types;
              break arm2;
            case TypeNodeKindTag.Union:
              types = kind.value;
              break arm2;
            case TypeNodeKindTag.Intersection:
              types = kind.value;
              break arm2;
            case TypeNodeKindTag.Array:
              operand = kind.value;
              break arm3;
            case TypeNodeKindTag.Keyof:
              operand = kind.value;
              break arm3;
            case TypeNodeKindTag.Readonly:
              operand = kind.value;
              break arm3;
            case TypeNodeKindTag.Unique:
              operand = kind.value;
              break arm3;
            case TypeNodeKindTag.JSDoc:
              operand = kind.ty;
              break arm3;
            case TypeNodeKindTag.Predicate:
              operand = kind.ty;
              break arm3;
            case TypeNodeKindTag.Tuple: {
              const elements = kind.value;
              const from = elements.start;
              const end = (elements.start + elements.len) >>> 0;
              for (let i2 = from; i2 < end; i2++) {
                const e = scopeIdFrom(i2);
                // Whichever of `ty` and `written` contains the other.
                const list = f.tupleElems;
                const tupleElems: Lasting<TupleElem[]> = list !== null ? list.all() : [];
                if (e < tupleElems.length) {
                  const element = tupleElems[e];
                  const at = element.memberType === TupleMemberType.Optional ? element.ty : element.written;
                  if (at < typeScope.length) typeScope[at] = REACHED;
                }
              }
              continue;
            }
            case TypeNodeKindTag.Cond: {
              const { check_, extends_, yes, no } = kind;
              if (check_ < typeScope.length) typeScope[check_] = REACHED;
              if (extends_ < typeScope.length) typeScope[extends_] = REACHED;
              if (yes < typeScope.length) typeScope[yes] = REACHED;
              if (no < typeScope.length) typeScope[no] = REACHED;
              continue;
            }
            case TypeNodeKindTag.IndexedAccess: {
              const { obj, index } = kind;
              if (obj < typeScope.length) typeScope[obj] = REACHED;
              if (index < typeScope.length) typeScope[index] = REACHED;
              continue;
            }
            case TypeNodeKindTag.Infer: {
              const param = kind.value;
              // Only its constraint, not its default.
              if (param < typeParamScope.length) typeParamScope[param] = REACHED;
              const at = param < f.typeParams.length ? f.typeParams[param].constraint : TYPE_NODE_ID_NONE;
              if (at < typeScope.length) typeScope[at] = REACHED;
              continue;
            }
            case TypeNodeKindTag.Error:
            case TypeNodeKindTag.Keyword:
            case TypeNodeKindTag.StringLit:
            case TypeNodeKindTag.NumberLit:
            case TypeNodeKindTag.BigIntLit:
            case TypeNodeKindTag.BoolLit:
            case TypeNodeKindTag.UniqueSymbol:
              continue;
          }
          const range = args.range();
          const ids = f.ids;
          const [from, to] = range;
          for (let i2 = from; i2 < to; i2++) {
            const ty = scopeIdFrom(ids[i2]);
            if (ty < typeScope.length) typeScope[ty] = REACHED;
          }
          continue;
        }
        const range = types.range();
        const ids = f.ids;
        const [from, to] = range;
        for (let i2 = from; i2 < to; i2++) {
          const ty = scopeIdFrom(ids[i2]);
          if (ty < typeScope.length) typeScope[ty] = REACHED;
        }
        continue;
      }
      if (operand < typeScope.length) typeScope[operand] = REACHED;
    }
  }
  for (const alias of f.aliases) {
    const from = alias.typeParams.start;
    const end = (alias.typeParams.start + alias.typeParams.len) >>> 0;
    for (let i = from; i < end; i++) {
      const p = scopeIdFrom(i);
      if (p < typeParamScope.length) typeParamScope[p] = REACHED;
      if (p < f.typeParams.length) {
        const param = f.typeParams[p];
        const at = param.constraint;
        if (at < typeScope.length) typeScope[at] = REACHED;
        const paramAt = param.default_;
        if (paramAt < typeScope.length) typeScope[paramAt] = REACHED;
      }
    }
    const at = alias.ty;
    if (at < typeScope.length) typeScope[at] = REACHED;
  }
  const interfaces = f.interfaces;
  for (let i = 0; i < interfaces.length; i++) {
    const interface_ = interfaces[i];
    const from = interface_.typeParams.start;
    const end = (interface_.typeParams.start + interface_.typeParams.len) >>> 0;
    for (let i2 = from; i2 < end; i2++) {
      const p = scopeIdFrom(i2);
      if (p < typeParamScope.length) typeParamScope[p] = REACHED;
      if (p < f.typeParams.length) {
        const param = f.typeParams[p];
        const at = param.constraint;
        if (at < typeScope.length) typeScope[at] = REACHED;
        const paramAt = param.default_;
        if (paramAt < typeScope.length) typeScope[paramAt] = REACHED;
      }
    }
    const range = interface_.extends_.range();
    const ids = f.ids;
    const [rangeFrom, to] = range;
    for (let i2 = rangeFrom; i2 < to; i2++) {
      const ty = scopeIdFrom(ids[i2]);
      if (ty < typeScope.length) typeScope[ty] = REACHED;
    }
    const range2 = interface_.otherHeritage.range();
    const ids2 = f.ids;
    const [from2, to2] = range2;
    for (let i2 = from2; i2 < to2; i2++) {
      const ty = scopeIdFrom(ids2[i2]);
      if (ty < typeScope.length) typeScope[ty] = REACHED;
    }
    const fromStart = interface_.members.start;
    const end2 = (interface_.members.start + interface_.members.len) >>> 0;
    for (let i2 = fromStart; i2 < end2; i2++) {
      const m = scopeIdFrom(i2);
      if (m < memberOwner.length) memberOwner[m] = { kind: MemberOwnerKind.Interface, value: i >>> 0 } as MemberOwner;
    }
  }
  for (let i = 0; i < f.classes.length; i++) {
    const class_ = f.classes[i];
    const id = i >>> 0;
    const from = class_.modifiers.start;
    const end = (class_.modifiers.start + class_.modifiers.len) >>> 0;
    for (let i2 = from; i2 < end; i2++) {
      const modifier = scopeIdFrom(i2);
      const modifier2 = modifier < f.modifiers.length ? f.modifiers[modifier] : null;
      if (modifier2 !== null && modifier2.kind.kind === ModifierKindTag.Decorator) {
        const e = modifier2.kind.value;
        if (e < exprParent.length) exprParent[e] = packedParentFrom({ kind: ParentKind.ClassDecorator, value: id });
      }
    }
    const at = class_.extends_;
    if (at < exprParent.length) exprParent[at] = packedParentFrom({ kind: ParentKind.ClassExtends, value: id });
    const range = class_.otherExtends.range();
    const ids = f.ids;
    const [rangeFrom, to] = range;
    for (let i2 = rangeFrom; i2 < to; i2++) {
      const other = scopeIdFrom(ids[i2]);
      if (other < exprParent.length) exprParent[other] = packedParentFrom({ kind: ParentKind.ClassExtends, value: id });
    }
    const fromStart = class_.typeParams.start;
    const end2 = (class_.typeParams.start + class_.typeParams.len) >>> 0;
    for (let i2 = fromStart; i2 < end2; i2++) {
      const p = scopeIdFrom(i2);
      if (p < typeParamScope.length) typeParamScope[p] = REACHED;
      if (p < f.typeParams.length) {
        const param = f.typeParams[p];
        const at = param.constraint;
        if (at < typeScope.length) typeScope[at] = REACHED;
        const paramAt = param.default_;
        if (paramAt < typeScope.length) typeScope[paramAt] = REACHED;
      }
    }
    const range2 = class_.extendsArgs.range();
    const ids2 = f.ids;
    const [from2, to2] = range2;
    for (let i2 = from2; i2 < to2; i2++) {
      const ty = scopeIdFrom(ids2[i2]);
      if (ty < typeScope.length) typeScope[ty] = REACHED;
    }
    const range3 = class_.implements_.range();
    const ids3 = f.ids;
    const [from3, to3] = range3;
    for (let i2 = from3; i2 < to3; i2++) {
      const ty = scopeIdFrom(ids3[i2]);
      if (ty < typeScope.length) typeScope[ty] = REACHED;
    }
    const range4 = class_.otherImplements.range();
    const ids4 = f.ids;
    const [from4, to4] = range4;
    for (let i2 = from4; i2 < to4; i2++) {
      const ty = scopeIdFrom(ids4[i2]);
      if (ty < typeScope.length) typeScope[ty] = REACHED;
    }
    const from5 = class_.members.start;
    const end3 = (class_.members.start + class_.members.len) >>> 0;
    for (let i2 = from5; i2 < end3; i2++) {
      const m = scopeIdFrom(i2);
      if (m < memberOwner.length) memberOwner[m] = { kind: MemberOwnerKind.Class, value: id } as MemberOwner;
    }
  }
  const members = f.members;
  for (let i = 0; i < members.length; i++) {
    const member = members[i];
    const id = i >>> 0;
    if (memberOwner[i].kind === MemberOwnerKind.Class) {
      const from = member.modifiers.start;
      const end = (member.modifiers.start + member.modifiers.len) >>> 0;
      for (let i2 = from; i2 < end; i2++) {
        const modifier = scopeIdFrom(i2);
        const modifier2 = modifier < f.modifiers.length ? f.modifiers[modifier] : null;
        if (modifier2 !== null && modifier2.kind.kind === ModifierKindTag.Decorator) {
          const e = modifier2.kind.value;
          if (e < exprParent.length) exprParent[e] = packedParentFrom({ kind: ParentKind.MemberDecorator, value: id });
        }
      }
    }
    const key = member.key;
    if (key.kind === PropKeyKind.Computed) {
      const key2 = key.value;
      if (key2 < exprParent.length) exprParent[key2] = packedParentFrom({ kind: ParentKind.MemberKey, value: id });
    }
    const at = member.func;
    if (at < fns.length) fns[at] = fns[at].withOwner({ kind: FnOwnerKind.Member, value: id });
    const memberAt = member.init;
    if (memberAt < exprParent.length) exprParent[memberAt] = packedParentFrom({ kind: ParentKind.MemberInit, value: id });
    const at2 = member.ty;
    if (at2 < typeScope.length) typeScope[at2] = REACHED;
  }
  const modifiersOfStmts = f.modifiersOfStmts;
  for (const [id, modifiers] of modifiersOfStmts) {
    if (id < f.stmts.length) {
      const s = f.stmts[id];
      if (s.kind.kind === StmtKindTag.Class) continue;
    }
    const from = modifiers.start;
    const end = (modifiers.start + modifiers.len) >>> 0;
    for (let i = from; i < end; i++) {
      const modifier = scopeIdFrom(i);
      const modifier2 = modifier < f.modifiers.length ? f.modifiers[modifier] : null;
      if (modifier2 !== null && modifier2.kind.kind === ModifierKindTag.Decorator) {
        const e = modifier2.kind.value;
        if (e < exprParent.length) exprParent[e] = packedParentFrom({ kind: ParentKind.Stmt, value: id });
      }
    }
  }
  const stmts = f.stmts;
  for (let i = 0; i < stmts.length; i++) {
    const s = stmts[i];
    const id = i >>> 0;
    const me: Parent = { kind: ParentKind.Stmt, value: id };
    if (lint) {
      const at = STMTS + stmtKindTag(s.kind);
      others[at] = (others[at] + 1) >>> 0;
    }
    const kind = s.kind;
    let e: ExprId;
    let test: ExprId;
    let body: StmtId;
    let left: StmtId;
    let expr: ExprId;
    let body2: StmtId;
    arm3: {
      arm2: {
        switch (kind.kind) {
          case StmtKindTag.Return: {
            const e = kind.value;
            if (e < exprParent.length) exprParent[e] = packedParentFrom(me);
            if (lint) returns.push(id);
            continue;
          }
          case StmtKindTag.Expr:
            e = kind.value;
            break;
          case StmtKindTag.Throw:
            e = kind.value;
            break;
          case StmtKindTag.ExportDefault:
            e = kind.value;
            break;
          case StmtKindTag.ExportAssign:
            e = kind.value;
            break;
          case StmtKindTag.Directive:
            e = kind.expr;
            break;
          case StmtKindTag.Var: {
            const declarations = kind.value;
            const from = declarations.start;
            const end = (declarations.start + declarations.len) >>> 0;
            for (let i2 = from; i2 < end; i2++) {
              const d = scopeIdFrom(i2);
              if (d < varStmt.length) varStmt[d] = id;
            }
            continue;
          }
          case StmtKindTag.Fn: {
            const func = kind.value;
            if (func < fns.length) fns[func] = fns[func].withOwner({ kind: FnOwnerKind.Stmt, value: id });
            continue;
          }
          case StmtKindTag.Class: {
            const class_ = kind.value;
            if (class_ < classOwner.length) classOwner[class_] = { kind: ClassOwnerKind.Stmt, value: id } as ClassOwner;
            if (class_ < classScope.length) classScope[class_] = REACHED;
            continue;
          }
          case StmtKindTag.If: {
            const { test, yes, no } = kind;
            if (test < exprParent.length) exprParent[test] = packedParentFrom(me);
            if (yes < stmtParent.length) stmtParent[yes] = packedParentFrom(me);
            if (no < stmtParent.length) stmtParent[no] = packedParentFrom(me);
            continue;
          }
          case StmtKindTag.While: {
            const { test: test2, body: body2 } = kind;
            test = test2;
            body = body2;
            break arm2;
          }
          case StmtKindTag.DoWhile: {
            const body2 = kind.body;
            test = kind.test;
            body = body2;
            break arm2;
          }
          case StmtKindTag.With: {
            const { object, body } = kind;
            if (object < exprParent.length) exprParent[object] = packedParentFrom(me);
            if (body < stmtParent.length) stmtParent[body] = packedParentFrom(me);
            continue;
          }
          case StmtKindTag.For: {
            const { init, test, update, body } = kind;
            if (test < exprParent.length) exprParent[test] = packedParentFrom(me);
            if (update < exprParent.length) exprParent[update] = packedParentFrom(me);
            if (init < stmtParent.length) stmtParent[init] = packedParentFrom(me);
            if (body < stmtParent.length) stmtParent[body] = packedParentFrom(me);
            if (lint) {
              const stmt = init < f.stmts.length ? f.stmts[init] : null;
              if (stmt !== null && stmt.kind.kind === StmtKindTag.Expr)
                others[EXPRESSION_LOOP_HEADS] = (others[EXPRESSION_LOOP_HEADS] + 1) >>> 0;
            }
            continue;
          }
          case StmtKindTag.ForIn: {
            const { left: left2, expr: expr2, body } = kind;
            left = left2;
            expr = expr2;
            body2 = body;
            break arm3;
          }
          case StmtKindTag.ForOf: {
            const { left: left2, expr: expr2, body } = kind;
            left = left2;
            expr = expr2;
            body2 = body;
            break arm3;
          }
          case StmtKindTag.Block: {
            const range = kind.value.range();
            const ids = f.ids;
            const [from, to] = range;
            for (let i2 = from; i2 < to; i2++) {
              const inner = scopeIdFrom(ids[i2]);
              if (inner < stmtParent.length) stmtParent[inner] = packedParentFrom(me);
            }
            continue;
          }
          case StmtKindTag.Switch: {
            const { expr, cases } = kind;
            if (expr < exprParent.length) exprParent[expr] = packedParentFrom(me);
            const from = cases.start;
            const end = (cases.start + cases.len) >>> 0;
            for (let i2 = from; i2 < end; i2++) {
              const c = scopeIdFrom(i2);
              if (c < caseStmt.length) caseStmt[c] = id;
              if (c >= f.cases.length) continue;
              const case_ = f.cases[c];
              const at = case_.test;
              if (at < exprParent.length) exprParent[at] = packedParentFrom({ kind: ParentKind.Case, value: c });
              const range = case_.body.range();
              const ids = f.ids;
              const [rangeFrom, to] = range;
              for (let i3 = rangeFrom; i3 < to; i3++) {
                const inner = scopeIdFrom(ids[i3]);
                if (inner < stmtParent.length) stmtParent[inner] = packedParentFrom(me);
              }
            }
            continue;
          }
          case StmtKindTag.Try: {
            const { block, param, handler, finalizer } = kind;
            if (param < varStmt.length) varStmt[param] = id;
            if (block < stmtParent.length) stmtParent[block] = packedParentFrom(me);
            if (handler < stmtParent.length) stmtParent[handler] = packedParentFrom(me);
            if (finalizer < stmtParent.length) stmtParent[finalizer] = packedParentFrom(me);
            continue;
          }
          case StmtKindTag.Labeled: {
            const body = kind.body;
            if (body < stmtParent.length) stmtParent[body] = packedParentFrom(me);
            continue;
          }
          case StmtKindTag.ImportEquals: {
            const import_ = kind.value;
            const list = f.importEquals;
            const importEqualss: Lasting<ImportEquals[]> = list !== null ? list.all() : [];
            if (import_ < importEqualss.length) {
              const importEqualssImport = importEqualss[import_];
              const at = importEqualssImport.expression;
              if (at < exprParent.length) exprParent[at] = packedParentFrom(me);
            }
            continue;
          }
          case StmtKindTag.Empty:
          case StmtKindTag.Debugger:
          case StmtKindTag.Interface:
          case StmtKindTag.TypeAlias:
          case StmtKindTag.Enum:
          case StmtKindTag.Module:
          case StmtKindTag.Break:
          case StmtKindTag.Continue:
          case StmtKindTag.Import:
          case StmtKindTag.ExportNamed:
          case StmtKindTag.ExportStar:
          case StmtKindTag.ExportAsNamespace:
            continue;
        }
        if (e < exprParent.length) exprParent[e] = packedParentFrom(me);
        continue;
      }
      if (test < exprParent.length) exprParent[test] = packedParentFrom(me);
      if (body < stmtParent.length) stmtParent[body] = packedParentFrom(me);
      continue;
    }
    if (expr < exprParent.length) exprParent[expr] = packedParentFrom(me);
    if (left < stmtParent.length) stmtParent[left] = packedParentFrom(me);
    if (body2 < stmtParent.length) stmtParent[body2] = packedParentFrom(me);
    if (lint) {
      const stmt = left < f.stmts.length ? f.stmts[left] : null;
      if (stmt !== null && stmt.kind.kind === StmtKindTag.Expr) others[EXPRESSION_LOOP_HEADS] = (others[EXPRESSION_LOOP_HEADS] + 1) >>> 0;
    }
  }
  const fns2 = f.fns;
  for (let i = 0; i < fns2.length; i++) {
    const func = fns2[i];
    const id = i >>> 0;
    const at = func.thisParam;
    if (at < paramFn.length) paramFn[at] = id;
    const from = func.typeParams.start;
    const end = (func.typeParams.start + func.typeParams.len) >>> 0;
    for (let i2 = from; i2 < end; i2++) {
      const p = scopeIdFrom(i2);
      if (p < typeParamScope.length) typeParamScope[p] = REACHED;
      if (p < f.typeParams.length) {
        const param = f.typeParams[p];
        const at = param.constraint;
        if (at < typeScope.length) typeScope[at] = REACHED;
        const paramAt = param.default_;
        if (paramAt < typeScope.length) typeScope[paramAt] = REACHED;
      }
    }
    const funcAt = func.ret;
    if (funcAt < typeScope.length) typeScope[funcAt] = REACHED;
    const at2 = func.thisTy_2(f);
    if (at2 < typeScope.length) typeScope[at2] = REACHED;
    // Decorators on a class member's parameters are evaluated with the class.
    const owner = fns[i].owner;
    let class_: ClassId;
    if (owner.kind === FnOwnerKind.Member) {
      const m = owner.value;
      const memberOwner2 = m < memberOwner.length ? memberOwner[m] : null;
      if (memberOwner2 !== null && memberOwner2.kind === MemberOwnerKind.Class) class_ = memberOwner2.value;
      else class_ = CLASS_ID_NONE;
    } else {
      class_ = CLASS_ID_NONE;
    }
    const fromStart = func.params.start;
    const end2 = (func.params.start + func.params.len) >>> 0;
    for (let i2 = fromStart; i2 < end2; i2++) {
      const p = scopeIdFrom(i2);
      if (p >= f.params.length) continue;
      const param = f.params[p];
      if (p < paramFn.length) paramFn[p] = id;
      const at = param.pat;
      if (at < patParent.length) patParent[at] = { kind: PatParentKind.Param, value: p } as PatParent;
      // Marks the types and the type parameters that `bind` reaches from a node.
      const paramAt = param.ty;
      if (paramAt < typeScope.length) typeScope[paramAt] = REACHED;
      const at10 = param.default_;
      if (at10 < exprParent.length) exprParent[at10] = packedParentFrom({ kind: ParentKind.ParamDefault, value: p });
      const self = fileInParamModifiers(f, p);
      const from2 = self.start;
      const end = (self.start + self.len) >>> 0;
      for (let i3 = from2; i3 < end; i3++) {
        const modifier = scopeIdFrom(i3);
        const modifier2 = modifier < f.modifiers.length ? f.modifiers[modifier] : null;
        if (modifier2 !== null && modifier2.kind.kind === ModifierKindTag.Decorator) {
          const e = modifier2.kind.value;
          if (e < exprParent.length) {
            const some = classIdIsSome(class_);
            exprParent[e] = packedParentFrom(some ? { kind: ParentKind.ParamDecorator, value: p } : { kind: ParentKind.FnBody, value: id });
          }
        }
      }
    }
    const body = func.body;
    switch (body.kind) {
      case FnBodyKind.None:
        break;
      case FnBodyKind.Expr: {
        const e = body.value;
        if (e < exprParent.length) exprParent[e] = packedParentFrom({ kind: ParentKind.FnBody, value: id });
        break;
      }
      case FnBodyKind.Block: {
        const range = body.value.range();
        const ids = f.ids;
        const [rangeFrom, to] = range;
        for (let i2 = rangeFrom; i2 < to; i2++) {
          const s = scopeIdFrom(ids[i2]);
          if (s < stmtParent.length) stmtParent[s] = packedParentFrom({ kind: ParentKind.FnBody, value: id });
        }
        break;
      }
    }
  }
  fillVarDecls(f.varDecls, exprParent, patParent, typeScope);
  const pats = f.pats;
  for (let i = 0; i < pats.length; i++) {
    const pat = pats[i];
    const id = i >>> 0;
    if (lint) {
      const at = PATS + patKindTag(pat.kind);
      others[at] = (others[at] + 1) >>> 0;
    }
    const kind = pat.kind;
    switch (kind.kind) {
      case PatKindTag.Missing:
      case PatKindTag.Ident:
        break;
      case PatKindTag.Object: {
        const props = kind.value;
        const from = props.start;
        const end = (props.start + props.len) >>> 0;
        for (let i2 = from; i2 < end; i2++) {
          const p = scopeIdFrom(i2);
          if (p >= f.patProps.length) continue;
          const prop = f.patProps[p];
          const key = prop.key;
          if (key.kind === PropKeyKind.Computed) {
            const key2 = key.value;
            if (key2 < exprParent.length) exprParent[key2] = packedParentFrom({ kind: ParentKind.PatKey, value: p });
          }
          const at = prop.default_;
          if (at < exprParent.length) exprParent[at] = packedParentFrom({ kind: ParentKind.PatPropDefault, value: p });
          const propAt = prop.value;
          if (propAt < patParent.length) patParent[propAt] = { kind: PatParentKind.Prop, first: id, second: p } as PatParent;
        }
        break;
      }
      case PatKindTag.Array: {
        const elements = kind.value;
        const from = elements.start;
        const end = (elements.start + elements.len) >>> 0;
        for (let i2 = from; i2 < end; i2++) {
          const e = scopeIdFrom(i2);
          if (e >= f.patElems.length) continue;
          const element = f.patElems[e];
          const at = element.default_;
          if (at < exprParent.length) exprParent[at] = packedParentFrom({ kind: ParentKind.PatElemDefault, value: e });
          const elementAt = element.pat;
          if (elementAt < patParent.length) patParent[elementAt] = { kind: PatParentKind.Elem, first: id, second: e } as PatParent;
        }
        break;
      }
    }
  }
  const list = f.enums;
  const enums: Lasting<Enum[]> = list !== null ? list.all() : [];
  for (let i = 0; i < enums.length; i++) {
    const declaration = enums[i];
    const from = declaration.members.start;
    const end = (declaration.members.start + declaration.members.len) >>> 0;
    for (let i2 = from; i2 < end; i2++) {
      const m = scopeIdFrom(i2);
      if (m < enumMemberOwner.length) enumMemberOwner[m] = i >>> 0;
      const list = f.enumMembers;
      const enumMembers: Lasting<EnumMember[]> = list !== null ? list.all() : [];
      if (m < enumMembers.length) {
        const member = enumMembers[m];
        const at = member.computedName;
        if (at < exprParent.length) exprParent[at] = packedParentFrom({ kind: ParentKind.EnumInit, value: m });
        const memberAt = member.init;
        if (memberAt < exprParent.length) exprParent[memberAt] = packedParentFrom({ kind: ParentKind.EnumInit, value: m });
      }
    }
  }
  const modules = f.modules;
  const modules2: Lasting<Module[]> = modules !== null ? modules.all() : [];
  for (let i = 0; i < modules2.length; i++) {
    const module = modules2[i];
    const range = module.body.range();
    const ids = f.ids;
    const [from, to] = range;
    for (let i2 = from; i2 < to; i2++) {
      const s = scopeIdFrom(ids[i2]);
      if (s < stmtParent.length) stmtParent[s] = packedParentFrom({ kind: ParentKind.Module, value: i >>> 0 });
    }
  }
  const range = f.body.range();
  const ids = f.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const s = scopeIdFrom(ids[i]);
    if (s < stmtParent.length) stmtParent[s] = packedParentFrom({ kind: ParentKind.File });
  }
  const importAttributes = f.importAttributes;
  const all2: Lasting<[u32, u32][]> = importAttributes !== null ? importAttributes.all() : [];
  for (const [, attributes] of all2) {
    if (attributes < exprParent.length) exprParent[attributes] = packedParentFrom({ kind: ParentKind.File });
  }
  const specifierExpressions = f.specifierExpressions;
  const all3: Lasting<u32[]> = specifierExpressions !== null ? specifierExpressions.all() : [];
  for (const specifier of all3) {
    // A `NONE` id is out of range, so it's skipped.
    if (specifier < exprParent.length) exprParent[specifier] = packedParentFrom({ kind: ParentKind.File });
  }
  if (lint) {
    let count = 0;
    for (const item of patParent) {
      if (item.kind !== PatParentKind.None) continue;
      count++;
    }
    others[PATS_WITHOUT_PARENT] = count >>> 0;
  }
  if (64 <= kindCounts.length) copyOver(subarray(kindCounts, 0, 64), 0, others);
  return true;
}

/** The part of `fill` that handles variable declarations. */
function fillVarDecls(
  declarations: Lasting<VarDecl[]>,
  exprParent: Lasting<PackedParent[]>,
  patParent: Lasting<PatParent[]>,
  typeScope: Lasting<ScopeId[]>,
): void {
  for (let i = 0; i < declarations.length; i++) {
    const declaration = declarations[i];
    const id = i >>> 0;
    const at = declaration.pat;
    if (at < patParent.length) patParent[at] = { kind: PatParentKind.Var, value: id } as PatParent;
    const declarationAt = declaration.init;
    if (declarationAt < exprParent.length) exprParent[declarationAt] = packedParentFrom({ kind: ParentKind.VarInit, value: id });
    const at2 = declaration.ty;
    if (at2 < typeScope.length) typeScope[at2] = REACHED;
  }
}

/**
 * Returns false if some node has no parent. The parser abandoned such a node, and the nodes inside
 * it now have entries that `bind` wouldn't give them. That's rare enough to fall back to the
 * binder.
 */
function everyNodeHasParent(
  exprParent: Lasting<PackedParent[]>,
  stmtParent: Lasting<PackedParent[]>,
  fns: Lasting<FnInfo[]>,
  classOwner: Lasting<ClassOwner[]>,
  typeScope: Lasting<ScopeId[]>,
  typeParamScope: Lasting<ScopeId[]>,
): boolean {
  "use noinline";
  // There's almost never an orphan, so don't stop at the first one. Without an early exit the
  // compiler can compare several entries at once.
  const list = exprParent;
  let sum: boolean = false;
  for (const item of list) sum = either(sum, item === 0);
  let holds = !sum;
  if (holds) {
    let sum: boolean = false;
    for (const item of stmtParent) sum = either(sum, item === 0);
    holds = !sum;
  }
  if (!(holds && fns.every(x => x.owner.kind !== FnOwnerKind.None))) return false;
  const classOwner2: ClassOwner = { kind: ClassOwnerKind.Stmt, value: STMT_ID_NONE };
  if (!!classOwner.some(other => equalsClassOwner(other, classOwner2))) return false;
  let sum2: boolean = false;
  for (const item of typeScope) sum2 = either(sum2, scopeIdIsNone(item));
  if (!!sum2) return false;
  let sum3: boolean = false;
  for (const item of typeParamScope) sum3 = either(sum3, scopeIdIsNone(item));
  return !sum3;
}

class Room76U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 76>) {}
}
