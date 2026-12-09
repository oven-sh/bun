"use on demand";
"use among threads";
import { Buf, listed } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../rust/core.ts";
import { allFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, mappedList, partitionPoint, pinned, sortPart, vecCopied } from "../../../rust/vec.ts";
import { bitOf, int, subarray, u64, wrapU64 } from "dough";
import { isInPattern, sortNearlySorted } from "../../ahead.ts";
import type { File } from "../runner.ts";
import { ScopeKind, scopeTree } from "./index.ts";
import type { RawReference } from "./references.ts";
import { type ScopeData, isJavascriptMode } from "./scopes.ts";
import { MemberOwnerKind, ParentKind } from "../../sema/bind/index.ts";
import {
  type ClassId,
  type ExprId,
  ExprKindTag,
  ExprTag,
  type FnId,
  type MemberId,
  MemberKind,
  type Modifier,
  type ModifierId,
  ModifierKindTag,
  type Span,
  type TypeNode,
  UnOp,
  listAtIsEmpty,
  paramIdFrom,
  paramIdSome,
} from "../../sema/hir.ts";

const MEMBER_OF_CLASS_TABLE: Bytes = listed([2, 0, 3, 1]);
const SWAP_TABLE: Bytes = listed([1, 0]);

/** Consecutive parts of the text. */
class Parts implements Value {
  constructor(
    /** The start of each part, plus the end of the last. */
    readonly bounds: Inline<Pinned<Vec<u32>>>,
    /** How far the contents of each part move. A move to the left wraps around. */
    readonly shifts: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): Parts {
    return new Parts(this.bounds.moved(), this.shifts.moved());
  }

  become(this: Pinned<Parts>, other: Parts): void {
    this.bounds.become(other.bounds);
    this.shifts.become(other.shifts);
  }
}

class Moves implements Value {
  constructor(
    readonly file: File,
    /** The references' visit positions before any of these moves. Sorted. */
    readonly visits: Lasting<u32[]>,
    readonly found: Inline<Pinned<Records<Parts>>>,
  ) {}

  /** For `bounds`, see `Parts`. The parts are visited in `ranks` order, and parts with the same rank in source order. */
  add(this: Pinned<Moves>, bounds: Lasting<u32[]>, ranks: Bytes): void {
    if (bounds.length < 1) return;
    const start = bounds[0];
    const ends = subarray(bounds, 1);
    if (!allFrom(1, bounds.length, i => bounds[i - 1] <= bounds[i]) || ends.length !== ranks.length) return;
    // Nothing changes unless at least two of the parts contain references.
    let rest = subarray(
      this.visits,
      partitionPoint(this.visits, 0, this.visits.length, it => it < start),
    );
    let partsWithReferences: u32 = 0;
    for (const end of ends) {
      const at = partitionPoint(rest, 0, rest.length, it => it < end);
      const here = subarray(rest, 0, at);
      const after = subarray(rest, at);
      partsWithReferences = (partsWithReferences + bitOf(here.length !== 0)) >>> 0;
      rest = after;
    }
    if (partsWithReferences < 2) return;
    const count = Math.min(bounds.length, ranks.length);
    const all = pinned(new Vec<u32>(64));
    all.reserve(count);
    for (let i = 0; i < count; i++) {
      const sourceStart = bounds[i];
      const rank = ranks[i];
      const count2 = Math.min(bounds.length, ends.length);
      const count3 = Math.min(count2, ranks.length);
      let sum: u32 = 0;
      for (let item = 0; item < count3; item++) {
        const item2 = (ends[item] - bounds[item]) >>> 0;
        if (!((orderOf(ranks[item], rank) || orderOf(item, i)) < 0)) continue;
        sum += item2;
      }
      all.push((((start + sum) >>> 0) - sourceStart) >>> 0);
    }
    this.found.push(new Parts(vecCopied(bounds, 64), all.moved()));
  }

  /** The range from `second` to `stop` is visited before the range from `first` to `second`. */
  swap(this: Pinned<Moves>, first: u32, second: u32, stop: u32): void {
    this.add([first, second, stop], SWAP_TABLE);
  }

  /** `PatternVisitor.MemberExpression`: the `b` in `a[b]` comes before `a`. */
  member(this: Pinned<Moves>, id: ExprId): void {
    const file = this.file;
    const expr = id < file.hir.exprs.length ? file.hir.exprs[id] : null;
    if (expr !== null && expr.kind.kind === ExprKindTag.Index) {
      const obj = expr.kind.obj;
      const { pos, end } = expr;
      if (obj < file.hir.exprs.length) {
        const fileObj = file.hir.exprs[obj];
        if (isInPattern(file, id)) this.swap(pos, fileObj.end, end);
      }
    }
  }

  /**
   * `visitTypeAssertion`: the type comes last. `visitExpressionTarget`: in an assignment target, the type comes
   * first.
   */
  assertion(this: Pinned<Moves>, id: ExprId): void {
    const file = this.file;
    const { hir, bound } = file;
    const expr2 = id < hir.exprs.length ? hir.exprs[id] : null;
    if (!(expr2 !== null && expr2.kind.kind === ExprKindTag.As)) return;
    const { expr, ty } = expr2.kind;
    const { pos, end } = expr2;
    if (!(expr < hir.exprs.length && ty < hir.types.length)) return;
    const expr3 = hir.exprs[expr];
    const ty2 = hir.types[ty];
    const parentOfExpr = bound.parentOfExpr(id);
    let isTarget: boolean;
    if (parentOfExpr.kind === ParentKind.Expr) {
      const parent = parentOfExpr.value;
      const exprKind = parent < hir.exprs.length ? hir.exprs[parent].kind : null;
      if (exprKind !== null && exprKind.kind === ExprKindTag.Assign) {
        isTarget = exprKind.target === id;
      } else if (exprKind !== null && exprKind.kind === ExprKindTag.Unary) {
        const op = exprKind.op;
        if (op === UnOp.PreInc || op === UnOp.PreDec || op === UnOp.PostInc || op === UnOp.PostDec) isTarget = true;
        else isTarget = false;
      } else {
        isTarget = false;
      }
    } else {
      isTarget = false;
    }
    const isInAngleBrackets = ty2.pos < expr3.pos;
    if (isInAngleBrackets && !isTarget) {
      this.swap(ty2.pos, ty2.end, end);
      return;
    }
    if (!isInAngleBrackets && isTarget) this.swap(pos, ty2.pos, ty2.end);
  }

  /** `CallExpression`, `NewExpression`, `TaggedTemplateExpression`: the type arguments come last. */
  withCall(this: Pinned<Moves>, id: ExprId): void {
    const hir = this.file.hir;
    const expr = id < hir.exprs.length ? hir.exprs[id] : null;
    if (
      expr !== null &&
      (expr.kind.kind === ExprKindTag.Call || expr.kind.kind === ExprKindTag.New || expr.kind.kind === ExprKindTag.TaggedTemplate)
    ) {
      const call = expr.kind.value;
      const end = expr.end;
      if (call < hir.calls.length) {
        const call2 = hir.calls[call];
        if (!listAtIsEmpty(call2.typeArgs)) {
          const [from, to]: [usize, usize] = hir.listAt(call2.typeArgs).range();
          const types: Lasting<u32[]> = from <= to && to <= hir.ids.length ? subarray(hir.ids, from, to) : [];
          const all = pinned(new Vec<TypeNode>());
          for (const type2 of types) {
            if (type2 >= hir.types.length) continue;
            all.push(hir.types[type2]);
          }
          let allTypes = all.all();
          const left = allTypes;
          if (left.length > 0) allTypes = subarray(left, 1);
          if (left.length > 0) {
            const first = left[0];
            const pos = first.pos;
            const left2 = allTypes;
            if (left2.length > 0) allTypes = subarray(left2, 0, left2.length - 1);
            this.swap(pos, (left2.length > 0 ? left2[left2.length - 1] : first).end, end);
          }
        }
      }
    }
  }

  /** The start and end of the decorators among `modifiers`. */
  decorators(this: Pinned<Moves>, modifiers: Span<ModifierId>): [u32, u32] | null {
    const hir = this.file.hir;
    const [from, to]: [usize, usize] = modifiers.range();
    if (!(from <= to && to <= hir.modifiers.length)) return null;
    const modifiers2 = subarray(hir.modifiers, from, to);
    const all = pinned(new Vec<[u32, u32]>());
    for (const item of modifiers2) {
      const f = (it: Modifier): [u32, u32] | null => {
        const kind = it.kind;
        if (kind.kind === ModifierKindTag.Decorator) {
          const e = kind.value;
          if (e >= hir.exprs.length) return null;
          return [it.pos, hir.exprs[e].end];
        }
        return null;
      };
      const f2 = f(item);
      if (f2 === null) continue;
      all.push(f2);
    }
    let decorators = all.all();
    const left = decorators;
    if (left.length > 0) decorators = subarray(left, 1);
    if (left.length === 0) return null;
    const first = left[0];
    const x = first[0];
    const left2 = decorators;
    if (left2.length > 0) decorators = subarray(left2, 0, left2.length - 1);
    return [x, (left2.length > 0 ? left2[left2.length - 1] : first)[1]];
  }

  /**
   * `visitFunction`, `visitMethodFunction`: for each parameter the pattern with its defaults and then the type, then
   * the return type, then the type parameters. A method's parameter decorators come before all of that.
   */
  function(this: Pinned<Moves>, id: FnId): void {
    const file = this.file;
    const tree = scopeTree(file);
    const hir = file.hir;
    let scope: ScopeData | null;
    if (id < tree.scopeOfFn.length) {
      const at = tree.scopeOfFn.room[id];
      scope = at < tree.scopes.length ? tree.scopes.room[at] : null;
    } else {
      scope = null;
    }
    // Signatures and function types are visited as written.
    if (!(id < hir.fns.length && scope !== null && scope.kind === ScopeKind.Function)) return;
    const function_ = hir.fns[id];
    const [bounds, ranks]: [Pinned<Vec<u32>>, Pinned<Buf>] = [pinned(new Vec<u32>(64)), pinned(new Buf())];
    let end: u32 = 0;
    const [from, to]: [usize, usize] = function_.typeParams.range();
    if (from <= to && to <= hir.typeParams.length && (to - from >= 2 || to - from === 1)) {
      const first = hir.typeParams[from];
      const last = to - from >= 2 ? hir.typeParams[to - 1] : to - from === 1 ? hir.typeParams[from] : unreachable();
      bounds.push(first.start);
      ranks.push(2);
      end = last.end;
    }
    const endOfTypeParameters = end !== 0 ? end : null;
    const paramId = paramIdSome(function_.thisParam);
    const all: Lasting<u32[]> = paramId !== null ? [paramId] : [];
    const fromStart = function_.params.start;
    const end2 = (function_.params.start + function_.params.len) >>> 0;
    const count = all.length;
    const count2 = count + (end2 - fromStart);
    for (let i = 0; i < count2; i++) {
      const id = i < count ? all[i] : paramIdFrom(fromStart + (i - count));
      if (id >= hir.params.length) continue;
      const parameter = hir.params[id];
      const { ty: at, default_: at2 } = parameter;
      const ty = at < hir.types.length ? hir.types[at] : null;
      const default_ = at2 < hir.exprs.length ? hir.exprs[at2] : null;
      // The first part after the type parameters starts where they end.
      if (ty !== null && default_ !== null) this.swap(ty.pos, ty.end, default_.end);
      const modifiers = id < hir.modifiersOfParams.length ? hir.modifiersOfParams[id] : null;
      const decorators = modifiers !== null ? this.decorators(modifiers) : null;
      if (decorators !== null) {
        const sourcePos = decorators[0];
        bounds.pushAll(ranks.length === 1 && ranks.room[0] === 2 ? (endOfTypeParameters ?? sourcePos) : sourcePos, decorators[1]);
        ranks.pushAll(0, 1);
      } else if (ranks.length === 0 || (ranks.length === 1 && ranks.room[0] === 2)) {
        const sourcePos = parameter.pos;
        bounds.push(ranks.length === 1 && ranks.room[0] === 2 ? (endOfTypeParameters ?? sourcePos) : sourcePos);
        ranks.push(1);
      }
      const parameterAt = parameter.pat;
      const all2: Lasting<(u32 | null)[]> = [
        parameterAt < hir.pats.length ? hir.pats[parameterAt].end : null,
        ty !== null ? ty.end : null,
        default_ !== null ? default_.end : null,
      ];
      let sum: u32 = end;
      for (const item of all2) {
        if (item === null) continue;
        sum = Math.max(sum, item);
      }
      end = sum;
    }
    const at = function_.ret;
    if (at < hir.types.length) {
      const ty = hir.types[at];
      if (ranks.length === 1 && ranks.room[0] === 2) {
        if (endOfTypeParameters !== null) bounds.push(endOfTypeParameters);
        ranks.push(1);
      }
      end = Math.max(end, ty.end);
    }
    bounds.push(end);
    this.add(bounds.all(), ranks.bytes());
  }

  /** `visitClass`: what it extends comes before its type parameters. */
  class(this: Pinned<Moves>, id: ClassId): void {
    const hir = this.file.hir;
    if (id < hir.classes.length) {
      const class_ = hir.classes[id];
      const at = class_.extends_;
      if (at < hir.exprs.length) {
        const extends_ = hir.exprs[at];
        const [from, to]: [usize, usize] = class_.typeParams.range();
        if (from <= to && to <= hir.typeParams.length && (to - from >= 2 || to - from === 1)) {
          const first = hir.typeParams[from];
          const last = to - from >= 2 ? hir.typeParams[to - 1] : to - from === 1 ? hir.typeParams[from] : unreachable();
          this.swap(first.start, last.end, extends_.end);
        }
      }
    }
  }

  /** `visitMethod`, `visitPropertyDefinition`: the key, the value, the decorators, the type. */
  memberOfClass(this: Pinned<Moves>, id: MemberId): void {
    const file = this.file;
    const { hir, bound } = file;
    if (id >= hir.members.length) return;
    const member = hir.members[id];
    const { ty: at, init: at2 } = member;
    const ty = at < hir.types.length ? hir.types[at] : null;
    const init = at2 < hir.exprs.length ? hir.exprs[at2] : null;
    if (member.modifiers.isEmpty() && (ty === null || init === null)) return;
    const memberOwner = id < bound.memberOwner.length ? bound.memberOwner[id] : null;
    if (!(memberOwner !== null && memberOwner.kind === MemberOwnerKind.Class)) return;
    const key = member.namePos;
    const end = member.loc.end;
    const decorators = this.decorators(member.modifiers);
    const start = decorators !== null ? decorators[0] : key;
    switch (member.kind) {
      case MemberKind.Property: {
        const value = init !== null ? init.pos : end;
        const x: [u32, u32] = ty !== null ? [ty.pos, ty.end] : [value, value];
        const ty2 = x[0];
        this.add([start, key, ty2, x[1], end], MEMBER_OF_CLASS_TABLE);
        return;
      }
      case MemberKind.Method:
      case MemberKind.Getter:
      case MemberKind.Setter:
      case MemberKind.Constructor:
        this.swap(start, key, end);
        return;
      default:
        return;
    }
  }

  find(this: Pinned<Moves>): void {
    const file = this.file;
    file.everyExprOf([ExprTag.Index], it => {
      this.member(it.id);
    });
    // Without types and decorators, that's all.
    if (isJavascriptMode(file)) return;
    file.everyExprOf([ExprTag.As], it => {
      this.assertion(it.id);
    });
    file.everyExprOf([ExprTag.Call, ExprTag.New, ExprTag.TaggedTemplate], it => {
      this.withCall(it.id);
    });
    // `VariableDeclaration`: the type comes after the initializer.
    file.everyVarDecl(it => {
      const at = it.id;
      if (at < file.hir.varDecls.length) {
        const declaration = file.hir.varDecls[at];
        const declarationAt = declaration.ty;
        if (declarationAt < file.hir.types.length) {
          const ty = file.hir.types[declarationAt];
          const at = declaration.init;
          if (at < file.hir.exprs.length) {
            const init = file.hir.exprs[at];
            this.swap(ty.pos, ty.end, init.end);
            return;
          }
        }
      }
    });
    file.everyFunc(it => {
      this.function(it.id);
    });
    file.everyClass(it => {
      this.class(it.id);
    });
    file.everyMember(it => {
      this.memberOfClass(it.id);
    });
  }
}

/**
 * Indices into `all`, which is in source order, sorted into the order the references are created in. `moved` is
 * `References.moved`. `null` if that's `all`'s order: no node reorders its parts, and `moved` doesn't change the
 * order either.
 */
export function inCreationOrder(file: File, all: Lasting<RawReference[]>, moved: Lasting<[u32, u32][]>): Pinned<Vec<u32>> | null {
  // The position and the index are packed into one number, so references at the same position keep their order.
  const count = all.length;
  const visitKeys = pinned(new Vec<u64>());
  visitKeys.reserve(count);
  for (let i = 0; i < count; i++) visitKeys.push(wrapU64(u64(all[i].pos) << 32n) | u64(i));
  for (const [index, visit] of moved) if (index < visitKeys.length) visitKeys.room[index] = wrapU64(u64(visit) << 32n) | u64(index);
  const wasInOrder = allFrom(1, visitKeys.length, i => visitKeys.room[i - 1] <= visitKeys.room[i]);
  sortNearlySorted(visitKeys.all());
  const visits = mappedList<u64, u32>(visitKeys.all(), item => int((item >> 32n) & 0xffffffffn));
  const moves = pinned(new Moves(file, visits.all(), new Records<Parts>()));
  moves.find();
  const found = moves.found;
  if (found.length === 0) {
    // `moved` has more than went into `References.visitingOrder`.
    return !wasInOrder ? mappedList<u64, u32>(visitKeys.all(), item => int(item & 0xffffffffn)) : null;
  }
  const partss = found.all();
  const partssCount = partss.length;
  const insideFirst = pinned(new Vec<u64>());
  insideFirst.reserve(partssCount);
  for (let i = 0; i < partssCount; i++) {
    const it = partss[i];
    let x: u32;
    if (it.bounds.length >= 2) {
      const start = it.bounds.room[0];
      const end = it.bounds.room[it.bounds.length - 1];
      // Inner ones first: each stays within its part of the enclosing one.
      x = (end - start) >>> 0;
    } else {
      x = 0;
    }
    insideFirst.push(wrapU64(u64(x) << 32n) | u64(i));
  }
  sortPart(insideFirst.room, 0, insideFirst.length, (x, y) => orderOf(x, y));
  const originalVisits = pinned(visits.clone());
  const firstAt = (pos: u32): usize => partitionPoint(originalVisits.room, 0, originalVisits.length, given => given < pos);
  for (const item of insideFirst.all()) {
    const parts = found.room[int(item & 0xffffffffn)];
    if (parts.bounds.length < 2) continue;
    const start = parts.bounds.room[0];
    const end = parts.bounds.room[parts.bounds.length - 1];
    const ends = subarray(parts.bounds.room, 1, parts.bounds.length - 1);
    const from = firstAt(start);
    const to = firstAt(end);
    for (let i = from; i < to; i++) {
      const part = partitionPoint(ends, 0, ends.length, it => it <= visits.room[i]);
      visits.room[i] = (visits.room[i] + parts.shifts.room[part]) >>> 0;
    }
  }
  const visitsAll = visits.all();
  const visitsAllCount = visitsAll.length;
  const made = pinned(new Vec<u64>());
  made.reserve(visitsAllCount);
  for (let i = 0; i < visitsAllCount; i++) made.push(wrapU64(u64(visitsAll[i]) << 32n) | u64(i));
  sortNearlySorted(made.all());
  return mappedList<u64, u32>(made.all(), item => int(visitKeys.room[int(item & 0xffffffffn)] & 0xffffffffn));
}
