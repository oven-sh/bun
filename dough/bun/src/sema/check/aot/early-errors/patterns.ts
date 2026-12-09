"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import { ch } from "dough";
import { type BoundInInArena, PatParentKind } from "../../../bind/index.ts";
import { isReached } from "./expressions.ts";
import { earlyErrorAt, earlyErrorOnNode, earlyGrammarErrorOnTokenAfter } from "./sink.ts";
import { checkReferenceExpression } from "../../errors.ts";
import { checkGrammarRestElement, startOfDotsBefore, startOfEqualsBefore } from "../../errors-operators.ts";
import { hasParseDiagnostics } from "../../errors-type-nodes.ts";
import type { Checker } from "../../flow.ts";
import { checkGrammarNameInLetOrConstDeclarations } from "../../grammarchecks.ts";
import { checkerBound, checkerHir, exprsByKind } from "../../index.ts";
import { spanOfToken } from "../../related.ts";
import { endOfExpr, endOfProp } from "../../spans.ts";
import {
  type BinOp,
  type ExprId,
  ExprKindTag,
  ExprTag,
  type IdList,
  ODD_TARGET,
  PatKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  type Span,
  StmtKindTag,
  UnOp,
  type VarDeclId,
  VarKind,
  exprIdFrom,
  exprIdIsNone,
  isParenthesized,
  patElemIdFrom,
  patPropIdFrom,
  propIdFrom,
  stmtIdSome,
} from "../../../hir.ts";
import { type FileInInArena, propIdToNode } from "../../../node.ts";
import type { FileId } from "../../../program.ts";

function isPattern(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  const kind = hir.exprs[e].kind;
  return (kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array) && !isParenthesized(hir, e);
}

function isLexicalDeclaration(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, declaration: VarDeclId): boolean {
  const isLexical = hir.varDecls[declaration].kind !== VarKind.Var;
  const statement = stmtIdSome(bound.varStmt[declaration]);
  return isLexical && statement !== null && hir.stmts[statement].kind.kind === StmtKindTag.Var;
}

export function checkBindingPatternEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (hasParseDiagnostics(hir)) return;
  const all = hir.pats;
  for (let i = 0; i < all.length; i++) {
    const pat = all[i];
    const item = bound.patParent[i];
    switch (item.kind) {
      case PatParentKind.None:
        continue;
      case PatParentKind.Var: {
        const declaration = item.value;
        if (isLexicalDeclaration(hir, bound, declaration)) {
          const name = i >>> 0;
          checkGrammarNameInLetOrConstDeclarations(self, file, name);
        }
        break;
      }
      case PatParentKind.Param:
      case PatParentKind.Prop:
      case PatParentKind.Elem:
        break;
    }
    const kind = pat.kind;
    switch (kind.kind) {
      case PatKindTag.Object: {
        const props = kind.value;
        const from = props.start;
        const end = (props.start + props.len) >>> 0;
        const count = end - from;
        for (let index = 0; index < count; index++) {
          const p = patPropIdFrom(from + index);
          const prop = hir.patProps[p];
          if (prop.key.kind === PropKeyKind.Private) earlyErrorAt(self, spanOfToken(self, file, prop.keyPos), 1003, []);
          if (prop.isRest) {
            const isLast = index + 1 === props.len;
            const hasKey = prop.key.kind !== PropKeyKind.None;
            checkGrammarRestElement(self, file, prop.value, isLast, hasKey, prop.default_);
          }
        }
        break;
      }
      case PatKindTag.Array: {
        const elems = kind.value;
        const from = elems.start;
        const end = (elems.start + elems.len) >>> 0;
        const count = end - from;
        for (let index = 0; index < count; index++) {
          const e = patElemIdFrom(from + index);
          const elem = hir.patElems[e];
          if (elem.isRest) {
            const isLast = index + 1 === elems.len;
            checkGrammarRestElement(self, file, elem.pat, isLast, false, elem.default_);
          }
        }
        break;
      }
      case PatKindTag.Ident:
      case PatKindTag.Missing:
        break;
    }
  }
}

export function checkLoopTargetEarlyErrors(self: Checker, file: FileId, target: ExprId, isForIn: boolean): void {
  if (isPattern(checkerHir(self, file), target)) {
    checkAssignmentPatternEarlyErrors(self, file, target);
    return;
  }
  if (isForIn) {
    checkReferenceExpression(self, file, target, 2406, 2780);
    return;
  }
  checkReferenceExpression(self, file, target, 2487, 2781);
}

export function checkTargetEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if ((hir.rareSyntax & ODD_TARGET) === 0) return;
  const index = exprsByKind(self, file);
  for (const e of index.of(ExprTag.Assign)) {
    if (!isReached(bound, e)) continue;
    const kind = hir.exprs[e].kind;
    if (kind.kind !== ExprKindTag.Assign) continue;
    const op = kind.op !== 255 ? (kind.op as BinOp) : null;
    const target = kind.target;
    if (op === null && isPattern(hir, target)) checkAssignmentPatternEarlyErrors(self, file, target);
    else checkReferenceExpression(self, file, target, 2364, 2779);
  }
  for (const e of index.of(ExprTag.Unary)) {
    if (!isReached(bound, e)) continue;
    const kind = hir.exprs[e].kind;
    if (
      kind.kind === ExprKindTag.Unary &&
      (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec)
    ) {
      checkReferenceExpression(self, file, kind.operand, 2357, 2777);
    }
  }
}

function checkAssignmentPatternEarlyErrors(self: Checker, file: FileId, root: ExprId): void {
  const hir = checkerHir(self, file);
  const worklist = pinned(new Vec<u32>(64));
  worklist.push(root);
  while (worklist.length > 0) {
    const e = worklist.pop();
    const isUnparenthesized = !isParenthesized(hir, e);
    const kind = hir.exprs[e].kind;
    switch (kind.kind) {
      case ExprKindTag.Object: {
        const props = kind.value;
        if (isUnparenthesized) {
          checkObjectAssignmentPattern(self, file, props, worklist);
          continue;
        }
        break;
      }
      case ExprKindTag.Array: {
        const elements = kind.value;
        if (isUnparenthesized) {
          checkArrayAssignmentPattern(self, file, elements, worklist);
          continue;
        }
        break;
      }
      case ExprKindTag.Assign:
        if (kind.op === 255 && isUnparenthesized) continue;
        break;
    }
    checkReferenceExpression(self, file, e, 2364, 2779);
  }
}

function checkObjectAssignmentPattern(self: Checker, file: FileId, props: Span<PropId>, worklist: Pinned<Vec<ExprId>>): void {
  const hir = checkerHir(self, file);
  const from = props.start;
  const end = (props.start + props.len) >>> 0;
  const count = end - from;
  for (let i = 0; i < count; i++) {
    const p = propIdFrom(from + i);
    const exprId = hir.props[p].value;
    if (exprIdIsNone(exprId)) continue;
    switch (hir.props[p].kind) {
      case PropKind.Init:
      case PropKind.Shorthand:
        worklist.push(exprId);
        break;
      case PropKind.Method:
      case PropKind.Getter:
      case PropKind.Setter:
        earlyErrorOnNode<PropId>(self, file, p, 1136, [], propIdToNode);
        break;
      default: {
        if (i + 1 < props.len) {
          const start = startOfDotsBefore(self, file, exprId) ?? hir.props[p].pos;
          earlyErrorAt(self, [file, start, endOfProp(self, file, p)], 2462, []);
          break;
        }
        const end = endOfProp(self, file, p);
        earlyGrammarErrorOnTokenAfter(self, file, end, ch(","), 1013);
        const kind = hir.exprs[exprId].kind;
        if (!(kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array))
          checkReferenceExpression(self, file, exprId, 2701, 2778);
        break;
      }
    }
  }
}

function checkArrayAssignmentPattern(self: Checker, file: FileId, elements: IdList<ExprId>, worklist: Pinned<Vec<ExprId>>): void {
  const hir = checkerHir(self, file);
  const range = elements.range();
  const all = hir.ids;
  const [from, to] = range;
  const count = to - from;
  for (let i = 0; i < count; i++) {
    const element = exprIdFrom(all[from + i]);
    const kind = hir.exprs[element].kind;
    if (kind.kind !== ExprKindTag.Spread) {
      if (hir.exprs[element].kind.kind !== ExprKindTag.Missing) worklist.push(element);
      continue;
    }
    const rest = kind.value;
    const end = endOfExpr(self, file, element);
    if (i + 1 < elements.len) {
      earlyErrorAt(self, [file, hir.exprs[element].pos, end], 2462, []);
    } else {
      const kind = hir.exprs[rest].kind;
      if (kind.kind === ExprKindTag.Assign && kind.op === 255 && !isParenthesized(hir, rest)) {
        const start = startOfEqualsBefore(self, file, kind.value);
        if (start !== null) earlyErrorAt(self, [file, start, (start + 1) >>> 0], 1186, []);
      } else {
        earlyGrammarErrorOnTokenAfter(self, file, end, ch(","), 1013);
        worklist.push(rest);
      }
    }
  }
}
