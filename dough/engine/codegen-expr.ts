"use dough";
import { parseLiteral } from "../compiler/parser.ts";
import { BindingKind, Born, conventions, host, isAnonymous, StaticScope } from "./index.ts";
import { atom, extend, stackGuard } from "dough";
import { ANY, applies, erased, forwardsArguments, FuncInfo, isPartOfArguments, isSmall, keyOfString, Label, lastPlaceIn, slicesArguments } from "./index.ts";
import { ArrayLiteral, givesBirth, Inner, INNER, Instead, marksLoops, mayPlait, newArray, Op, parseBigInt, patternOf, Phase, phaseOf, PlaceGen, R, Role, TemplateSite, twinFor, watching } from "./index.ts";
import { foldNumbers, isDebugged, isReckoned } from "./index.ts";
import { F, K, Node, T } from "../compiler/ast.ts";
import { inAscii } from "../compiler/printed.ts";
import type { JS } from "./index.ts";

/** Up to so many elements of a rest parameter are passed on without an array. */
export const FEW = 3;
export const SPARE = 6;

/** All of its operands but the last can only be true or false. */
function isDecision(n: Node): boolean {
  return n.kind === K.Logical && n.op !== T.Nullish && operandsOf(n).every((e, i) => i === 0 || isBoolean(e));
}

function isBoolean(node: Node): boolean {
  stackGuard();
  const n = erased(node);
  if (n.kind === K.Logical) return n.op !== T.Nullish && operandsOf(n).every(e => isBoolean(e));
  return n.kind === K.Binary ? n.op > T.Caret : n.kind === K.Unary ? n.op === T.Bang : n.kind === K.True || n.kind === K.False;
}

/** Of `a || b || c`, last to first. */
function operandsOf(n: Node): Own<Node[]> {
  const all: Node[] = [];
  let e = n;
  for (; e.kind === K.Logical && e.op === n.op; e = e.a!) all.push(e.b!);
  all.push(e);
  return all;
}

/** 0 to 3 for `<`, `<=`, `>`, `>=` */
function relation(op: T): i32 {
  return op === T.Lt ? 0 : op === T.Le ? 1 : op === T.Gt ? 2 : 3;
}

export function isWhole(n: Node): boolean {
  return n.kind === K.Num && (n.num | 0) === n.num;
}

function valueOfLiteral(n: Node): JS {
  if (n.kind === K.Num) return n.num;
  if (n.kind === K.Str) return n.str.length <= 64 ? atom(n.str) : n.str;
  return n.kind === K.Unary ? -n.a!.num : n.kind === K.Null ? null : n.kind === K.True;
}

function isLiteral(n: Node): boolean {
  const isNegative = n.kind === K.Unary && n.op === T.Minus && n.a!.kind === K.Num;
  return isNegative || n.kind === K.Num || n.kind === K.Str || n.kind === K.Null || n.kind === K.True || n.kind === K.False;
}

/** In the order of the bits of `Has` */
const OF_DATA = ["writable", "enumerable", "configurable", "value"];

const GIVE_LISTS = "keys values entries map filter slice concat split flat flatMap reverse sort matchAll from".split(" ");

function mayGenerate(n: Node): boolean {
  return n.kind === K.Call && !(n.a!.kind === K.Dot && GIVE_LISTS.includes(n.a!.str));
}

/** 1 or 0, or -1 if it is not written out. */
function truthOf(n: Node): int {
  if (n.kind === K.Unary && n.op === T.Bang && n.a!.kind === K.Num) return n.a!.num === 0 ? 1 : 0;
  return n.kind === K.True ? 1 : n.kind === K.False ? 0 : -1;
}

/** How minifiers ask for "undefined", the one name of a type that comes after */
const isTypeBesideU = (left: Node, right: Node): boolean => left.kind === K.Unary && left.op === T.Typeof && right.kind === K.Str && right.str === "u";

function eachLastCall(node: Node, visit: (call: Node) => void): void {
  stackGuard();
  let n = erased(node);
  for (; n.kind === K.Cond; n = erased(n.c!)) eachLastCall(n.b!, visit);
  if (n.kind === K.Call || n.kind === K.Tagged) visit(n);
  else if (n.kind === K.Logical) eachLastCall(n.b!, visit);
  else if (n.kind === K.Seq) eachLastCall(n.list[n.list.length - 1], visit);
  else if (n.kind === K.OptChain) eachLastCall(n.a!, visit);
}

const CONSUMERS = ["forEach", "some", "every", "find", "reduce"];

function seemsIterator(node: Node): boolean {
  for (let n = erased(node); n.kind === K.Call && n.a!.kind === K.Dot; n = erased(n.a!.a!)) {
    const name = n.a!.str;
    if (name === "take" || name === "drop" || (n.list.length === 0 && (name === "values" || name === "keys" || name === "entries"))) return true;
    if (name !== "map" && name !== "filter" && name !== "flatMap") return false;
  }
  return false;
}

const CALLABLE = "Error EvalError RangeError ReferenceError SyntaxError TypeError URIError AggregateError".split(" ");

export abstract class ExprGen extends PlaceGen {
  // ── operators ──

  private binary(n: Node, dst: i32): i32 {
    if (n.a!.kind === K.PrivateName) {
      const obj = this.expr(n.b!, ANY);
      const r = this.target(dst);
      this.op(Op.PrivateIn, r, obj, this.privateCache(n.a!.str), this.loadName(n.a!.str, n.pos, ANY, false));
      return r;
    }
    if (n.op === T.Slash && n.a!.kind === K.Num && n.b!.kind === K.Num && n.a!.num === 0 && n.b!.num === 0) return this.loadNumber(dst, NaN);
    const spine = [n];
    for (let e = n.a!; e.kind === K.Binary && e.a!.kind !== K.PrivateName; e = e.a!) spine.push(e);
    for (const e of spine) foldNumbers(e.b!);
    while (spine.length > 0 && foldNumbers(spine[spine.length - 1])) spine.pop();
    if (spine.length === 0) return this.expr(n, dst);
    const r = this.target(dst);
    const work = spine.length > 1 && dst !== ANY ? this.temp() : r;
    const mark = this.next;
    this.beforeOperands(spine);
    let left = this.before(spine[spine.length - 1].a!, spine[spine.length - 1].b);
    let isKnown = this.isExact && isReckoned(spine[spine.length - 1].a!);
    for (let i = spine.length - 1; i >= 0; i--) {
      const e = spine[i];
      isKnown &&= e.op <= T.Caret && isReckoned(e.b!);
      const isText = i === spine.length - 1 && (e.a!.kind === K.Str || e.a!.kind === K.Template);
      let sums = 0;
      while ((isText || e.b!.kind === K.Str) && sums <= i && spine[i - sums].op === T.Plus) sums++;
      const joins = sums >= 2;
      if (joins) i -= sums - 1;
      const into = i === 0 ? r : work;
      if (joins) {
        const first = left === this.next - 1 && left >= mark ? left : this.temp();
        const parts = spine.slice(i, i + sums).reverse();
        this.atOperator(e, false);
        if (!isText || first !== left) this.op(Op.ToText, first, left);
        this.join(into, first, parts.map(s => s.b!), Op.ToText, parts);
      } else if (e.op <= T.Caret) {
        this.arithmetic(e.op, into, left, e.b!, () => this.atOperator(e, isKnown));
      } else if ((e.op === T.EqEqEq || e.op === T.NotEqEq) && isSmall(e.b!)) {
        if (this.isExact) this.atOperator(e);
        this.op(e.op === T.EqEqEq ? Op.StrictEqI : Op.StrictNeI, into, left, e.b!.num | 0);
      } else {
        const right = this.expr(e.b!, ANY);
        if (e.op === T.In || e.op === T.Instanceof) this.atRightSide(e);
        else if (e.op !== T.NotEq || !this.isExact || (e.a!.kind !== K.Null && e.b!.kind !== K.Null)) this.atOperator(e);
        if (e.op <= T.Ge) this.op((Op.Lt + relation(e.op)) as Op, into, left, right);
        else if (e.op <= T.NotEqEq) this.op((Op.Eq + e.op - T.EqEq) as Op, into, left, right);
        else this.op(e.op === T.In ? Op.In : Op.InstanceOf, into, left, right);
      }
      left = into;
      this.next = mark;
    }
    return r;
  }

  /** Goes to `decided` if the last operand does not matter. */
  private allButLast(n: Node, decided: Label): void {
    const all = operandsOf(n);
    const compared = n.op === T.OrOr ? this.comparedWithNumbers(all, 1) : ANY;
    if (compared !== ANY) {
      const none = new Label();
      this.atName(all[1].a!);
      this.choose(compared, all.slice(1).map(e => e.b!), all.map(() => decided), none);
      return this.place(none);
    }
    for (let i = all.length - 1; i > 0; i--) this.cond(all[i], decided, n.op === T.OrOr);
  }

  /** The register `x`, if all from `first` on have the form `x === 1`. */
  private comparedWithNumbers(all: Node[], first: int): i32 {
    const name = all[all.length - 1].a;
    if (all.length - first < 4 || name?.kind !== K.Ident) return ANY;
    for (let i = first; i < all.length; i++) {
      const e = all[i];
      if (e.kind !== K.Binary || e.op !== T.EqEqEq || e.a!.kind !== K.Ident || e.a!.str !== name.str || !isWhole(e.b!)) return ANY;
    }
    const found = this.find(name.str);
    return found.v === null || found.dynamic ? ANY : this.expr(name, ANY);
  }

  /** Goes to the label of the first of the numbers that `value` is. */
  choose(value: i32, numbers: Node[], labels: Label[], otherwise: Label): void {
    const order = numbers.map((n, i) => i);
    order.sort((i, k) => numbers[i].num - numbers[k].num || i - k);
    const gaps = marksLoops() ? 3 : 24;
    const mark = this.next;
    for (let from = 0; from < order.length; ) {
      const least = numbers[order[from]].num;
      let to = (least & 0x7fff) === least ? Math.min(order.length, from + 10000) : from + 1;
      while (numbers[order[to - 1]].num - least >= Math.min((to - from) * gaps, 400 + (to - from) * 3)) to--;
      if (to - from < 4) {
        if (isSmall(numbers[order[from]])) this.jumpIf2(Op.JStrictEqI, value, least | 0, labels[order[from]]);
        else this.jumpIf2(Op.JStrictEq, value, this.loadNumber(ANY, least), labels[order[from]]);
        this.next = mark;
        from++;
        continue;
      }
      const missed = to === order.length ? otherwise : new Label();
      const table: Label[] = [];
      extend(table, (numbers[order[to - 1]].num - least + 1) | 0, otherwise);
      for (let i = to - 1; i >= from; i--) table[(numbers[order[i]].num - least) | 0] = labels[order[i]];
      this.op(Op.Switch, value, least | 0, table.length);
      this.to(missed);
      for (const l of table) this.to(l);
      if (missed === otherwise) return;
      this.place(missed);
      from = to;
    }
    this.jump(otherwise);
  }

  /** Calls `finish`, which does not go on, for each of the ways to get to the value. */
  eachOutcome(node: Node, finish: (value: i32) => void): void {
    stackGuard();
    const mark = this.next;
    let n = erased(node);
    for (; n.kind === K.Cond; n = erased(n.c!)) {
      const otherwise = new Label();
      this.cond(n.a!, otherwise, false);
      this.eachOutcome(n.b!, finish);
      this.place(otherwise);
    }
    this.noteOperators(n);
    if (isDecision(n)) {
      const decided = new Label();
      this.allButLast(n, decided);
      this.eachOutcome(n.b!, finish);
      this.place(decided);
      finish(this.load(n.op === T.OrOr ? Op.LoadTrue : Op.LoadFalse, ANY));
    } else {
      finish(this.expr(n, ANY));
    }
    this.next = mark;
  }

  private logical(n: Node, r: i32): i32 {
    const done = new Label();
    const all = operandsOf(n);
    if (isDecision(n)) {
      const decided = new Label();
      this.allButLast(n, decided);
      this.into(all[0], r);
      this.jump(done);
      this.place(decided);
      this.load(n.op === T.OrOr ? Op.LoadTrue : Op.LoadFalse, r);
      this.place(done);
      return r;
    }
    for (let i = all.length - 1; i > 0; i--) {
      this.into(all[i], r);
      this.jumpIf(n.op === T.AndAnd ? Op.JFalse : n.op === T.OrOr ? Op.JTrue : Op.JNotNullish, r, done);
    }
    this.into(all[0], r);
    this.place(done);
    return r;
  }

  private deletion(n: Node, e: Node, dst: i32): i32 {
    const r = this.target(dst);
    if (e.kind === K.OptChain) return this.chain(dst, r, Op.LoadTrue, () => this.deletion(n, erased(e.a!), r));
    if (e.kind === K.Ident) {
      const found = this.find(e.str);
      if (this.isElsewhere(e)) this.quote(n.end, n.pos, n.end);
      if (found.v !== null && !found.dynamic) this.op(Op.LoadFalse, r);
      else this.op(Op.DeleteName, r, this.string(e.str));
    } else if (e.kind !== K.Dot && e.kind !== K.Index) {
      this.effect(e);
      this.op(Op.LoadTrue, r);
    } else if (e.a!.kind === K.Super) {
      this.self(e.pos, ANY);
      if (e.kind === K.Index) this.expr(e.b!, ANY);
      this.exactly(n.end, n.pos, n.end);
      this.throwError(1, "Cannot delete a super property");
    } else {
      const ref = this.reference(e, null, false);
      const key = ref.kind !== R.Elem ? this.loadString(ANY, e.str) : ref.key;
      this.quote(this.isExact ? n.end : lastPlaceIn(e, this.f.origin.text.bytes), n.pos, this.isExact ? n.end : e.end);
      this.op(Op.Delete, r, ref.obj, key, this.strict ? 1 : 0);
    }
    return r;
  }

  private unary(n: Node, dst: i32): i32 {
    const e = erased(n.a!);
    if (n.op === T.Delete) return this.deletion(n, e, dst);
    if (n.op === T.Minus && e.kind === K.Num) return this.loadNumber(dst, -e.num);
    if (n.op === T.Minus && this.isGlobal(e, "NaN")) return this.loadNumber(dst, NaN);
    const isLeftOut = n.op === T.Void && e.kind === K.Ident && this.f.origin.isTranspiled() && this.find(e.str).isCertain();
    if (isLeftOut) return this.load(Op.LoadUndefined, dst);
    const value = n.op === T.Typeof ? this.forTypeOf(n, e) : this.expr(e, ANY);
    if (n.op === T.Void) return this.load(Op.LoadUndefined, dst);
    const r = this.target(dst);
    const op =
      n.op === T.Bang ? Op.Not : n.op === T.Tilde ? Op.BitNot : n.op === T.Minus ? Op.Neg : n.op === T.Plus ? Op.ToNumber : Op.TypeOf;
    const isPlaced = op !== Op.Not || (this.isExact && this.dropped !== n);
    const isLiteral = e.kind === K.Num || (e.kind === K.BigInt && n.op === T.Minus);
    if (isPlaced && op !== Op.TypeOf && !(this.isExact && isLiteral)) this.atOperator(n);
    this.op(op, r, value);
    return r;
  }

  private forTypeOf(n: Node, e: Node): i32 {
    if (e.kind !== K.Ident) return this.expr(e, ANY);
    const isBehindWith = this.isExact && this.find(e.str).isBehindWith;
    if (!isBehindWith) this.exactly(n.end - (e.end - e.pos), n.end - (e.end - e.pos), n.end);
    const value = this.loadName(e.str, e.pos, ANY, true);
    if (isBehindWith) this.quote(e.pos, e.pos, e.end);
    return value;
  }

  private isUndefined(n: Node): boolean {
    return this.isGlobal(n, "undefined");
  }

  private isGlobal(n: Node, name: string): boolean {
    if (n.kind !== K.Ident || n.str !== name) return false;
    const found = this.find(n.str);
    return found.v === null && !found.dynamic;
  }

  private typeJump(whole: Node, name: string, l: Label, same: boolean): void {
    const n = erased(whole.a!);
    const value = this.forTypeOf(n, erased(n.a!));
    if (this.isExact) this.atOperator(whole);
    this.jumpIf2(same ? Op.JTypeOf : Op.JNotTypeOf, value, this.string(name), l);
  }

  private equalityJump(n: Node, l: Label, when: boolean): void {
    const strict = n.op >= T.EqEqEq;
    const same = (n.op === T.EqEq || n.op === T.EqEqEq) === when;
    const left = erased(n.a!);
    const right = erased(n.b!);
    if (left.kind === K.Unary && left.op === T.Typeof && right.kind === K.Str) return this.typeJump(n, right.str, l, same);
    if (left.kind === K.Binary && left.op === T.Amp && isWhole(left.b!) && right.kind === K.Num && right.num === 0)
      return this.cond(left, l, !same);
    const a = this.before(left, right);
    const placed = (r: i32): i32 => {
      if (this.isExact && (strict || (left.kind !== K.Null && right.kind !== K.Null))) this.atOperator(n);
      return r;
    };
    if (right.kind === K.Ident) this.atName(right);
    if (right.kind <= K.Str || right.kind === K.Null || this.isUndefined(right)) placed(a);
    if (!strict && (right.kind === K.Null || this.isUndefined(right))) this.jumpIf(same ? Op.JEqNull : Op.JNeNull, a, l);
    else if (!strict) this.jumpIf2(same ? Op.JEq : Op.JNe, a, placed(this.expr(right, ANY)), l);
    else if (this.isUndefined(right)) this.jumpIf(same ? Op.JUndefined : Op.JNotUndefined, a, l);
    else if (isSmall(right)) this.jumpIf2(same ? Op.JStrictEqI : Op.JStrictNeI, a, right.num | 0, l);
    else if (right.kind === K.Str && !this.isCrowded()) this.jumpIf2(same ? Op.JStrictEqK : Op.JStrictNeK, a, this.string(right.str), l);
    else if (right.kind === K.Null && !this.isCrowded()) this.jumpIf2(same ? Op.JStrictEqK : Op.JStrictNeK, a, this.constant(null), l);
    else this.jumpIf2(same ? Op.JStrictEq : Op.JStrictNe, a, placed(this.expr(right, ANY)), l);
  }

  /** Goes to `l` if `n` is `when`, and on if it is not. */
  cond(node: Node, l: Label, when: boolean): void {
    stackGuard();
    const n = erased(node);
    const mark = this.next;
    this.noteOperators(n);
    if (n.kind === K.Unary && n.op === T.Bang) {
      this.cond(n.a!, l, !when);
    } else if (n.kind === K.Logical && n.op !== T.Nullish) {
      const all = operandsOf(n);
      const oneIsEnough = (n.op === T.OrOr) === when;
      const skip = oneIsEnough ? l : new Label();
      const compared = n.op === T.OrOr ? this.comparedWithNumbers(all, 0) : ANY;
      if (compared !== ANY) {
        const on = new Label();
        this.atName(all[0].a!);
        this.choose(compared, all.map(e => e.b!), all.map(() => (when ? l : on)), when ? on : l);
        this.place(on);
      } else {
        for (let i = all.length - 1; i > 0; i--) this.cond(all[i], skip, oneIsEnough === when);
        this.cond(all[0], l, when);
      }
      if (!oneIsEnough) this.place(skip);
    } else if (n.kind === K.Binary && (n.op === T.Lt || n.op === T.Gt) && isTypeBesideU(erased(n.a!), n.b!)) {
      this.typeJump(n, "undefined", l, (n.op === T.Gt) === when);
    } else if (n.kind === K.Binary && n.op >= T.Lt && n.op <= T.Ge) {
      const a = this.before(n.a!, n.b);
      const offset = relation(n.op) + (when ? 0 : 4);
      const isAtHand = isSmall(n.b!);
      const b = isAtHand ? n.b!.num | 0 : this.expr(n.b!, ANY);
      this.atOperator(n);
      this.jumpIf2(((isAtHand ? Op.JLtI : Op.JLt) + offset) as Op, a, b, l);
    } else if (n.kind === K.Binary && n.op >= T.EqEq && n.op <= T.NotEqEq) {
      this.equalityJump(n, l, when);
    } else if (n.kind === K.Binary && n.op === T.Instanceof) {
      const a = this.before(n.a!, n.b);
      const b = this.expr(n.b!, ANY);
      this.atRightSide(n);
      this.jumpIf2(when ? Op.JInstanceOf : Op.JNotInstanceOf, a, b, l);
    } else if (n.kind === K.Binary && n.op === T.Amp && isWhole(n.b!)) {
      const a = this.expr(n.a!, ANY);
      this.atOperator(n);
      this.op(when ? Op.JAnd : Op.JNotAnd, a);
      this.wide(n.b!.num | 0);
      this.to(l);
    } else if (n.kind === K.True || n.kind === K.False) {
      if ((n.kind === K.True) === when) this.jump(l);
    } else {
      this.jumpIf(when ? Op.JTrue : Op.JFalse, this.expr(n, ANY), l);
    }
    this.next = mark;
  }

  private chain(dst: i32, r: i32, otherwise: Op, inner: () => i32): i32 {
    const outer = this.nil;
    const nil = new Label();
    const done = new Label();
    this.nil = nil;
    this.move(r, inner());
    this.nil = outer;
    this.jump(done);
    this.place(nil);
    this.op(otherwise, r);
    this.place(done);
    return r;
  }

  // ── calls ──

  private hasSpread(list: Node[]): boolean {
    return list.length > 8192 || list.some(e => e.kind === K.Spread);
  }

  list(items: Node[], dst: i32, isForProgram = false): i32 {
    const r = this.target(dst);
    if (items.length >= 8 && items.every(isLiteral) && (items.length > 256 || !this.isCrowded())) {
      const literal = new ArrayLiteral(items.map<JS | Empty>(valueOfLiteral), items.length);
      literal.isNeeded = !isForProgram;
      this.op(Op.CopyArray, r, this.constant(literal), isForProgram ? Born.Somewhere : Born.Elsewhere);
      return r;
    }
    const mark = this.next;
    let plain = 0;
    while (plain < items.length && plain < 64 && items[plain].kind !== K.Spread && items[plain].kind !== K.Omitted)
      this.intoTemp(items[plain++]);
    const beginsWithSpread = items.at(0)?.kind === K.Spread;
    if (!beginsWithSpread) this.op(Op.NewArray, r, mark, plain, plain === items.length && isForProgram ? Born.Somewhere : Born.Elsewhere);
    for (let i = plain; i < items.length; i++) {
      this.next = mark;
      const e = items[i];
      if (e.kind === K.Omitted) this.op(Op.ArrayHole, r);
      else if (e.kind === K.Spread) this.spread(r, e, Math.min(items.length - i - 1, 64), i === 0);
      else this.op(Op.ArrayPush, r, this.expr(e, ANY));
    }
    this.next = mark;
    return r;
  }

  /** `isFirst`: the array is yet to be made. */
  private spread(array: i32, dots: Node, following: i32, isFirst = false): void {
    const n = dots.a!, value = this.expr(n, ANY);
    if (isFirst) this.op(Op.NewArray, array, array, 0, Born.Elsewhere);
    const [plain, again, got, done] = [new Label(), new Label(), new Label(), new Label()];
    this.quote(this.isExact ? dots.pos + 3 : n.pos, dots.pos, n.end);
    if (mayGenerate(erased(n)) && (marksLoops() || mayPlait()) && !this.f.runsOnce) {
      const it = this.temps(2);
      this.op(Op.Inner, it, Inner.IsGenerator, value, value, value);
      this.jumpIf(Op.JFalse, it, plain);
      this.op(Op.GetIter, it, value);
      this.placeLoop(again);
      this.jumpIf2(Op.IterNext, it + 1, it, done);
      this.to(got);
      this.place(got);
      this.op(Op.ArrayPush, array, it + 1);
      this.jump(again);
    }
    this.place(plain);
    this.op(Op.ArraySpread, array, value, following);
    this.place(done);
  }

  private operands(list: Node[]): i32 {
    const first = this.next;
    for (const e of list) this.intoTemp(e);
    return first;
  }

  /** For `f(a, ...rest)`. False if the arguments are not like that. */
  private passesRestOn(list: Node[], few: (first: i32, count: i32) => void, many: (array: i32) => void): boolean {
    const last = list.at(-1);
    const rest = last?.kind === K.Spread ? this.lazyRest(last.a!) : ANY;
    if (rest === ANY || this.hasSpread(list.slice(0, -1))) return false;
    const first = this.operands(list.slice(0, -1));
    const more = this.temps(FEW);
    const done = new Label();
    for (let n = 0; n <= FEW; n++) {
      const next = new Label();
      this.jumpIf2(Op.JNotRest, n, rest, next);
      this.op(Op.RestInto, more, n);
      few(first, more - first + n);
      this.jump(done);
      this.place(next);
    }
    this.op(Op.NewArray, more, first, more - first, Born.Elsewhere);
    this.spread(more, last!, 0);
    many(more);
    this.place(done);
    return true;
  }

  private superCall(n: Node, dst: i32): i32 {
    const r = this.temp();
    const fn = this.loadName("%function", n.pos, ANY, false);
    const parent = this.temp();
    this.op(Op.SuperBase, parent, fn);
    const newTarget = this.loadName("new.target", n.pos, ANY, false);
    const ready = this.f.ready >= 0 ? this.f.ready : this.load(Op.LoadUndefined, this.temp());
    const few = (first: i32, count: i32): void => {
      this.after(n.a!, n);
      this.op(Op.SuperCall, r, parent, newTarget, first, count, ready);
    };
    const many = (array: i32): void => {
      this.after(n.a!, n);
      this.op(Op.NewSpread, r, parent, newTarget, array);
    };
    if (!this.hasSpread(n.list)) few(this.operands(n.list), n.list.length);
    else if (!this.passesRestOn(n.list, few, many)) many(this.list(n.list, ANY));
    const found = this.find("this");
    this.op(Op.BindThis, this.read(found, ANY));
    this.write(found, r);
    this.op(Op.InitFields, fn, r);
    this.assignParameterProperties();
    return this.move(dst, r);
  }

  /** The register that has `this`. */
  private superProperty(n: Node, r: i32, isCalled: boolean): i32 {
    if (!isCalled && this.isExact) this.after(n.a!, n);
    const self = this.self(n.pos, ANY);
    const fn = this.loadName("%function", n.pos, ANY, false);
    if (!isCalled || !this.isExact || this.later !== this.anything) this.after(n.a!, n);
    this.op(Op.GetSuperProp, r, fn, this.cache(keyOfString(n.str)), self);
    return self;
  }

  /** Puts the function in `fn`. The register that has `this`, or ANY. */
  private callee(node: Node, fn: i32): i32 {
    const e = erased(node);
    if (e.kind === K.OptChain && (erased(e.a!).kind === K.Dot || erased(e.a!).kind === K.Index)) {
      const self = this.load(Op.LoadUndefined, ANY);
      this.chain(fn, fn, Op.LoadUndefined, () => {
        this.move(self, this.callee(e.a!, fn));
        return fn;
      });
      return self;
    }
    if (e.kind !== K.Dot && e.kind !== K.Index && !(e.kind === K.Ident && this.find(e.str).isBehindWith)) {
      this.into(e, fn);
      return e.kind === K.Ident && e.a !== null ? this.expr(e.a, ANY) : ANY;
    }
    if (e.kind === K.Dot && e.a!.kind === K.Super) return this.superProperty(e, fn, true);
    if (e.kind === K.Ident) this.atName(e);
    const isTag = this.later === this.anything;
    const ref = this.reference(e, this.later, false);
    this.get(ref, fn, !isTag);
    if (ref.kind === R.Dynamic) this.op(Op.ThisOfResolved, ref.obj, ref.obj);
    return ref.obj;
  }

  assignByName(holder: i32, name: string, src: i32): void {
    const v = this.find(name).v;
    if (v !== null) (v.isElusive = true), v.tell(false, false);
    this.op(Op.SetResolved, holder, this.string(name), src, this.strict ? 1 : 0);
  }

  private noteImmediateCall(callee: Node): void {
    const f = callee.kind === K.Dot && (callee.str === "call" || callee.str === "apply") ? erased(callee.a!) : callee;
    if (f.kind === K.Func) this.f.unit.funcs[f.id].runsOnce = this.f.runsOnce && this.loops === 0;
  }

  private intrinsic(n: Node, dst: i32): i32 {
    const r = this.target(dst);
    const mark = this.next;
    const a = this.expr(n.list[0], ANY);
    const b = n.list.length > 1 ? this.intoTemp(n.list[1]) : a;
    if (n.a!.str === "$call") this.op(Op.CallMethod, r, a, b, this.operands(n.list.slice(2)), n.list.length - 2);
    else this.op(Op.Inner, r, INNER.indexOf(n.a!.str), a, b, n.list.length > 2 ? this.expr(n.list[2], ANY) : givesBirth(INNER.indexOf(n.a!.str) & 255) ? Born.Somewhere : a);
    this.next = mark;
    return r;
  }

  private readonly last = new Set<Node>();

  findLastCalls(node: Node): void {
    eachLastCall(node, call => void this.last.add(call));
  }

  /** Where the function begins, if it may call itself last */
  anew: Label | null = null;

  private namesItself(call: Node): boolean {
    const [callee, usesThis] = [erased(call.a!), this.f.scope.vars.has("this")];
    if (callee.str !== this.code.name || call.kind !== K.Call || call.has(F.Optional) || this.hasSpread(call.list)) return false;
    return callee.kind === K.Ident ? !usesThis : callee.kind === K.Dot && usesThis && erased(callee.a!).kind === K.This;
  }

  endsInItself(n: Node | null): boolean {
    stackGuard();
    if (n === null) return false;
    if (n.kind === K.Block || n.kind === K.Switch || n.kind === K.Case) return n.list.some(s => this.endsInItself(s));
    if (n.kind === K.If) return this.endsInItself(n.b) || this.endsInItself(n.c);
    if (n.kind === K.For || n.kind === K.While || n.kind === K.DoWhile) return this.endsInItself(n.d);
    return n.kind === K.Return && n.a !== null && this.comesToItself(n.a!);
  }

  comesToItself(value: Node): boolean {
    let does = false;
    eachLastCall(value, call => void (does ||= this.namesItself(call)));
    return does;
  }

  private beginAnew(fn: i32, first: i32, count: i32): void {
    const other = new Label(), mark = this.next, { scope, body } = this.f;
    this.jumpIf2(Op.JStrictNe, fn, this.load(Op.Callee, this.temp()), other);
    if (this.code.isConstructor) this.jumpIf(Op.JNotUndefined, this.load(Op.NewTarget, this.temp()), other);
    this.next = mark;
    for (let i = 0; i < this.code.parameters; i++) {
      if (i < count) this.move(i, first + i);
      else this.op(Op.LoadUndefined, i);
    }
    if (scope === body) for (const v of scope.vars.values()) if (v.kind === BindingKind.Var && !v.inHeap() && !v.isParameter) this.op(Op.LoadUndefined, v.index);
    for (let s: StaticScope | null = this.scope; s !== null && s.func === this.f; s = s.parent) if (s.layOut() !== null) this.op(Op.PopScope);
    this.jump(this.anew!);
    this.place(other);
  }

  private beforeCall(n: Node, fn: i32, self: i32, first: i32, count: i32): void {
    this.after(n.a!, n);
    if (!this.last.has(n)) return;
    this.op(Op.Tail, fn, self === ANY ? Instead.NoThis : self, first, count);
    this.code.more().lastCalls.push(this.ops.length >>> 0);
  }

  private renameModule(name: Node): void {
    if (name.kind === K.Str && name.str.startsWith("bun:") && this.f.origin.isTranspiled()) name.str = host.renamed(name.str);
  }

  private later: Node | null = null;

  private call(n: Node, dst: i32): i32 {
    if (n.a!.kind === K.Super) return this.superCall(n, dst);
    if (this.code.source.isTwin) return this.intrinsic(n, dst);
    this.noteImmediateCall(erased(n.a!));
    if (n.list.length > 0 && (n.a!.str === "resolve" ? n.a!.a : n.a)?.str === "require") this.renameModule(n.list[0]);
    const direct = n.a!.kind === K.Ident && !this.changes(n.a!, n) ? this.registerOf(n.a!.str) : ANY;
    // Where the next statement puts something before it calls, so that it does not stay alive
    const r = n === this.dropped && direct === ANY ? this.next : this.target(dst);
    const mark = this.next;
    const fn = direct !== ANY ? this.expr(n.a!, ANY) : this.temp();
    this.later = n;
    const self = direct !== ANY ? ANY : this.callee(n.a!, fn);
    if (n.has(F.Optional)) this.jumpIf(Op.JNullish, fn, this.nil!);
    if (n.has(F.Optional)) this.count(n.aux);
    const isEval = n.a!.kind === K.Ident && n.a!.str === "eval" && !n.has(F.Optional);
    const areAsGiven = this.lazyArguments() !== ANY && !this.f.showsArguments && (this.f.ties?.changing.length ?? 0) === 0;
    if (areAsGiven && forwardsArguments(n)) {
      this.forwardArguments(n, r, fn, self, this.expr(n.list[0], ANY));
      this.takeBackArguments(r);
    } else if (areAsGiven && slicesArguments(n)) {
      const start = n.list.length === 1 ? this.load(Op.LoadNull, ANY) : this.expr(n.list[1], ANY);
      this.after(n.a!, n);
      this.op(Op.SliceArguments, r, fn, self, start, this.lazyArguments());
      this.takeBackArguments(r);
    } else {
      const isAwaited = n === this.awaited;
      const hasRun = n === this.delegated ? this.hasRun : ANY;
      const few = (first: i32, count: i32): void => {
        if (isAwaited) this.awaits(fn);
        if (hasRun !== ANY) this.op(Op.Delegates, hasRun, fn);
        if (this.anew !== null && count === n.list.length && this.last.has(n) && this.namesItself(n)) this.beginAnew(fn, first, count);
        this.beforeCall(n, fn, self, first, count);
        if (watching.isOn) this.code.note(this.ops.length, erased(n.a!).str);
        const twin = n.a!.kind === K.Dot && (marksLoops() || mayPlait()) ? twinFor(n.a!.str + (CONSUMERS.includes(n.a!.str) && seemsIterator(n.a!.a!) ? "Of" : ""), count, this.code.source, n.a!.end) : null;
        if (self === ANY) this.op(Op.Call, r, fn, first, count);
        else if (n.a!.str === "apply" && count === 2 && marksLoops()) this.op(Op.CallApply, r, fn, self, first, this.temps(SPARE));
        else this.op(twin === null ? Op.CallMethod : Op.CallTwin, r, fn, self, first, count);
        if (twin !== null) this.wide(this.code.functions.push(twin) - 1);
      };
      const many = (array: i32): void => {
        const receiver = self !== ANY ? self : this.load(Op.LoadUndefined, ANY);
        this.beforeCall(n, fn, receiver, array, isEval ? Instead.OfEval : Instead.OfList);
        if (isEval && watching.isOn) this.code.note(this.ops.length, this.scope);
        if (isEval) this.op(Op.CallEval, r, fn, receiver, array, this.evalContext());
        else this.op(Op.CallSpread, r, fn, receiver, array, this.temps(marksLoops() ? SPARE : 0));
      };
      const how = self === ANY || isAwaited || hasRun !== ANY ? -1 : this.definedBy(n);
      if (how >= 0) this.definition(n, r, fn, how, few);
      else if (this.lazyArguments() !== ANY && (forwardsArguments(n) || slicesArguments(n))) this.passArguments(n, r, fn, self, few);
      else if (applies(n) && this.lazyRest(n.list[1]) !== ANY) this.forwardRest(n, r, fn, self, few);
      else if (self !== ANY && !isAwaited && hasRun === ANY && this.assignsSeveral(n)) this.assignEach(n, r, fn, self, few);
      else if (!isEval && !this.hasSpread(n.list)) few(this.operands(n.list), n.list.length);
      else if (isEval || !this.passesRestOn(n.list, few, many)) many(this.list(n.list, ANY));
    }
    this.next = mark;
    return r;
  }

  /** For `f.apply(x, rest)` */
  private forwardArguments(n: Node, r: i32, fn: i32, self: i32, receiver: i32): void {
    this.beforeCall(n, fn, self, receiver, Instead.OfArguments);
    this.op(Op.CallForward, r, fn, self, receiver, this.lazyArguments());
  }

  /** The object may be made, or the parameters have changed. */
  private passArguments(n: Node, r: i32, fn: i32, self: i32, few: (first: i32, count: i32) => void): void {
    const [forwards, first, otherwise, done] = [forwardsArguments(n), this.temps(2), new Label(), new Label()];
    const [list, skip] = [forwards ? first + 1 : first, forwards ? 0 : (n.list.at(1)?.num ?? 0) | 0];
    if (forwards) this.into(n.list[0], first);
    this.jumpIf(Op.JNotUndefined, this.lazyArguments(), otherwise);
    if (forwards && (this.f.ties?.changing.length ?? 0) === 0) this.forwardArguments(n, r, fn, self, first);
    else {
      this.op(Op.Inner, list, forwards ? Inner.Applies : Inner.Slices, fn, self, fn);
      this.jumpIf(Op.JFalse, list, otherwise);
      this.op(Op.Rest, list, skip);
      this.bringUpToDate(list, skip);
      if (forwards) few(first, 2);
      else this.move(r, list);
    }
    this.jump(done);
    this.place(otherwise);
    for (let i = forwards ? 1 : 0; i < n.list.length; i++) this.into(n.list[i], first + i);
    few(first, n.list.length);
    this.takeBackArguments(r);
    this.place(done);
  }

  private countArguments(r: i32): void {
    const [all, made, done] = [this.lazyArguments(), new Label(), new Label()];
    if (!this.f.showsArguments) return this.op(Op.ArgumentCount, r, all);
    this.jumpIf(Op.JNotUndefined, all, made);
    this.op(Op.ArgumentCount, r, all);
    this.jump(done);
    this.place(made);
    this.op(Op.GetLength, r, all, this.cache("length"));
    this.place(done);
  }

  private argumentAt(r: i32, written: Node, key: i32): void {
    const [all, ties, isKnown] = [this.lazyArguments(), this.f.ties, written.kind === K.Num];
    const [plain, odd, made, done] = [new Label(), new Label(), new Label(), new Label()];
    const changing = ties === null ? [] : ties.changing.filter(k => !isKnown || k === written.num);
    if (this.f.showsArguments || (changing.length > 0 && ties!.areCut)) this.jumpIf(Op.JNotUndefined, all, made);
    if (changing.length > 0 && !isKnown) this.jumpIf2(Op.JNotTypeOf, key, this.string("number"), odd);
    for (const k of changing) {
      const next = new Label();
      if (!isKnown) this.jumpIf2(Op.JStrictNeI, key, k, next);
      this.jumpUnlessGiven(k, plain);
      this.move(r, this.read(this.parameter(ties!.all[k]!), r));
      this.jump(done);
      if (!isKnown) this.place(next);
    }
    if (changing.length > 0) this.place(plain);
    this.op(Op.ArgumentAt, r, key, all);
    if (odd.uses.length > 0) {
      const [name, copy] = [this.temp(), this.temp()];
      this.jump(done);
      this.place(odd);
      this.op(Op.ToKey, name, key);
      this.op(Op.ArgumentsObject, this.move(copy, all));
      this.bringUpToDate(copy, 0);
      this.op(Op.GetElem, r, copy, name);
    }
    if (made.uses.length > 0) {
      this.jump(done);
      this.place(made);
      this.op(Op.GetElem, r, all, key);
    }
    if (done.uses.length > 0) this.place(done);
  }

  private forwardRest(n: Node, r: i32, fn: i32, self: i32, few: (first: i32, count: i32) => void): void {
    const rest = this.lazyRest(n.list[1]), first = this.operands(n.list.slice(0, 1));
    const made = new Label(), done = new Label();
    this.jumpIf(Op.JNotUndefined, rest, made);
    this.beforeCall(n, fn, self, first, Instead.OfRest);
    this.op(Op.ForwardRest, r, fn, self, first, rest);
    this.jump(done);
    this.place(made);
    this.move(this.temp(), rest);
    few(first, 2);
    this.place(done);
  }

  /** The last operand of `DefineProp` for `x.defineProperty(o, "name", { value, writable: true })`, or -1. */
  private definedBy(n: Node): int {
    const [name, literal] = [n.list.at(1), n.list.at(2)];
    if (n.a!.kind !== K.Dot || n.a!.str !== "defineProperty" || n.list.length !== 3 || n.list[0].kind === K.Spread) return -1;
    if (name!.kind !== K.Str || literal!.kind !== K.Object || typeof keyOfString(name!.str) === "number" || this.isCrowded() || this.f.runsOnce) return -1;
    let how = 0;
    for (const p of literal!.list) {
      if (p.kind === K.Spread || (p.flags & (F.Method | F.Getter | F.Setter | F.Computed)) !== 0) return -1;
      const at = OF_DATA.indexOf(this.keyOf(p)), truth = at === 3 ? 0 : truthOf(p.b!);
      if (at < 0 || truth < 0 || (how & (256 << at)) !== 0) return -1;
      how |= (256 + truth) << at;
    }
    return how;
  }

  private definition(n: Node, r: i32, fn: i32, how: int, call: (first: i32, count: i32) => void): void {
    const [otherwise, done] = [new Label(), new Label()];
    const first = this.temps(5), literal = first + 2, value = first + 3, isUsual = first + 4;
    const given = n.list[2].list.find(p => this.keyOf(p) === "value");
    this.into(n.list[0], first);
    this.move(value, given === undefined ? this.load(Op.LoadUndefined, value) : this.named(given.b!, "value", value));
    this.after(n.a!, n);
    this.op(Op.Inner, isUsual, Inner.Defines, fn, first, fn);
    this.jumpIf(Op.JFalse, isUsual, otherwise);
    if (this.last.has(n)) this.code.more().lastCalls.push(this.ops.length >>> 0);
    this.op(Op.DefineProp, first, this.cache(keyOfString(n.list[1].str)), value, how);
    this.move(r, first);
    this.jump(done);
    this.place(otherwise);
    this.loadString(first + 1, n.list[1].str);
    this.op(Op.NewObject, literal, 4, 0);
    for (const p of n.list[2].list) this.define(literal, this.keyOf(p), p === given ? value : this.load(truthOf(p.b!) === 1 ? Op.LoadTrue : Op.LoadFalse, isUsual));
    call(first, 3);
    this.place(done);
  }

  private assignsSeveral(n: Node): boolean {
    const isAssign = n.a!.kind === K.Dot && n.a!.str === "assign" && n.list.length > 2 && n.list.length < 6;
    return isAssign && marksLoops() && !this.hasSpread(n.list) && !this.f.runsOnce;
  }

  /** One after the other, more can be said about each. */
  private assignEach(n: Node, r: i32, fn: i32, self: i32, call: (first: i32, count: i32) => void): void {
    const [otherwise, done] = [new Label(), new Label()];
    const first = this.operands(n.list), isUsual = this.temp();
    this.op(Op.Inner, isUsual, Inner.Assigns, fn, fn, fn);
    this.jumpIf(Op.JFalse, isUsual, otherwise);
    for (let i = 1; i < n.list.length; i++) {
      this.after(n.a!, n);
      if (watching.isOn) this.code.note(this.ops.length, "assign");
      this.op(Op.CallMethod, i + 1 < n.list.length ? first + i : r, fn, self, first + i - 1, 2);
    }
    this.jump(done);
    this.place(otherwise);
    call(first, n.list.length);
    this.place(done);
  }

  /** 1 strict, 2 in a function, 4 in a method, 8 in a derived constructor, 16 in the initializer of a field */
  evalContext(): i32 {
    let f: FuncInfo = this.f;
    while (f.isArrow()) f = f.outer!.func ?? f.origin.top!;
    const strict = this.strict ? 1 : 0;
    if (f.role === Role.Eval) return strict | (f.origin.source.context & ~1);
    if (f.role >= Role.Fields) return strict | 2 | 4 | 16;
    if (f.role !== Role.Function) return strict;
    return strict | 2 | (f.node.has(F.Method) ? 4 : 0) | (f.node.has(F.Derived) ? 8 : 0);
  }

  /** Bun writes `new a()` without them before it runs a file, which shows in its messages. */
  private needsNoParentheses(n: Node): boolean {
    const origin = this.f.origin;
    if (n.list.length > 0) return false;
    if (!origin.isTranspiled()) return !origin.text.bytes.subarray(n.a!.end, n.end).includes(40);
    return !".[(`?".includes(String.fromCharCode(origin.text.bytes[n.end]));
  }

  noteReturned(node: Node): void {
    stackGuard();
    const n = erased(node);
    if (n.kind === K.New) n.op = T.Return;
    else if (n.kind === K.Cond) this.noteReturned(n.b!), this.noteReturned(n.c!);
    else if (n.kind === K.Logical) this.noteReturned(n.b!);
    else if (n.kind === K.Seq) this.noteReturned(n.list[n.list.length - 1]);
  }

  /** Bun leaves the word out for the errors that can do without. */
  private needsNoNew(n: Node): boolean {
    const name = n.a!.str;
    return n.a!.kind === K.Ident && CALLABLE.includes(name) && n.op !== T.Return && this.f.origin.isTranspiled() && this.find(name).v === null;
  }

  private construct(n: Node, dst: i32): i32 {
    const r = this.target(dst);
    const mark = this.next;
    const isLink = (e: Node): boolean => e.kind === K.Dot || e.kind === K.Index || e.kind === K.Tagged || e.kind === K.New;
    for (let e = n.a!; isLink(e) && !e.has(F.Paren); e = e.a!) e.pos = n.pos;
    const fn = this.before(n.a!, n);
    const make = (op: Op, b: i32, c: i32): void => {
      if (this.needsNoNew(n)) this.quote(n.a!.pos, n.a!.pos, n.end);
      else if (this.needsNoParentheses(n)) this.quote(n.pos, n.pos, this.isExact ? n.end : n.a!.has(F.Paren) ? n.a!.end + 1 : n.a!.end);
      else this.after(n.a!, n);
      if (watching.isOn) this.code.note(this.ops.length, erased(n.a!).str);
      if (op === Op.New) this.op(op, r, fn, b, c, 0);
      else this.op(op, r, fn, b, c);
    };
    const few = (first: i32, count: i32): void => make(Op.New, first, count);
    const many = (array: i32): void => make(Op.NewSpread, fn, array);
    if (!this.hasSpread(n.list)) few(this.operands(n.list), n.list.length);
    else if (!this.passesRestOn(n.list, few, many)) many(this.list(n.list, ANY));
    this.next = mark;
    return r;
  }

  private tagged(n: Node, dst: i32): i32 {
    const r = this.target(dst);
    const fn = this.temp();
    this.later = this.anything;
    const isName = this.isExact && n.a!.kind === K.Ident && !this.find(n.a!.str).isBehindWith;
    if (isName && this.isElsewhere(n.a!)) this.quote(n.pos + n.a!.str.length, n.pos, n.a!.end);
    if (isName) this.loadName(n.a!.str, n.a!.pos, fn, false);
    const found = isName ? ANY : this.callee(n.a!, fn);
    const self = found !== ANY ? found : this.load(Op.LoadUndefined, ANY);
    const quasis = n.b!.list.filter(q => q.kind === K.Quasi);
    const site = new TemplateSite(
      quasis.map<JS>(q => (q.has(F.Invalid) ? undefined : q.str)),
      quasis.map<JS>(q => q.raw),
    );
    const first = this.temp();
    this.op(Op.Template, first, this.constant(site));
    for (const e of n.b!.list) if (e.kind !== K.Quasi) this.intoTemp(e);
    this.beforeCall(n, fn, self, first, quasis.length);
    this.op(Op.CallMethod, r, fn, self, first, quasis.length);
    return r;
  }

  private template(n: Node, dst: i32): i32 {
    if (n.list.length === 1) return this.loadString(dst, n.list[0].str);
    const r = this.target(dst);
    const mark = this.next;
    this.join(r, mark, n.list.filter(e => e.kind !== K.Quasi || e.str !== ""), Op.ToStr, []);
    this.next = mark;
    return r;
  }

  /** What is in use from `first` on are the strings that come before. `sums`: those whose right sides they are */
  private join(dst: i32, first: i32, parts: Node[], convert: Op, sums: Node[]): void {
    for (let i = 0; i < parts.length; i++) {
      const e = parts[i];
      if (this.next - first === 8) {
        this.op(Op.Join, first, first, 8);
        this.next = first + 1;
      }
      const part = this.temp();
      const value = e.kind === K.Quasi ? this.loadString(part, e.str) : this.expr(e, e.kind === K.Ident ? ANY : part);
      if (this.isExact && i < sums.length) this.atOperator(sums[i], false);
      if (e.kind !== K.Quasi && e.kind !== K.Str) {
        this.roughly(e.pos);
        this.op(convert, part, value);
      }
      this.next = part + 1;
    }
    if (this.next - first > 2) this.op(Op.Join, dst, first, this.next - first);
    else if (this.next - first === 2) this.op(Op.Add, dst, first, first + 1);
    else this.move(dst, first);
  }

  // ── objects ──

  method(m: Node, home: i32, key: i32, body: Node = m.b!): i32 {
    const f = this.f.unit.funcs[body.id];
    const kind = body.has(F.Getter) ? 1 : body.has(F.Setter) ? 2 : 0;
    if (!m.has(F.Computed)) f.code.name = (kind === 1 ? "get " : kind === 2 ? "set " : "") + this.keyOf(m);
    const r = this.closure(f, ANY);
    if (body.has(F.HasSuper) || isDebugged(this.code.source)) this.op(Op.SetHome, r, home);
    if (m.has(F.Computed)) this.op(Op.SetName, r, key, kind);
    return r;
  }

  /** The cache and the end of the last `InitProp`, and the caches that several have */
  private defined: i32 = -1;
  private endOfDefinition: int = -1;
  private readonly reused = new Set<i32>();

  /** In a literal, `after` tells what the object has so far, and so does the result. */
  define(obj: i32, name: string, value: i32, after: i32 = ANY): i32 {
    const key = keyOfString(name);
    if (typeof key === "number" || this.isCrowded()) {
      this.op(Op.InitElem, obj, typeof key === "number" ? this.loadNumber(ANY, key) : this.loadString(ANY, name), value);
      return after;
    }
    const count = this.caches.length, c = after === ANY ? this.cache(key) : this.sharedCache(after + ":" + name, name);
    if (c < count) this.reused.add(c), (this.caches[c].isFollowed = false);
    this.op(Op.InitProp, obj, (this.defined = c), value);
    this.endOfDefinition = this.ops.length;
    return after === ANY ? ANY : c + 1;
  }

  /** To read JSON beats making instructions that run a few times. The elements of a flat list are shared. */
  private data(n: Node, dst: i32): i32 {
    const isFlat = n.str.lastIndexOf("[") === 0 && !n.str.includes("{");
    if (this.loops > 0 || (isFlat && !this.f.runsOnce && !this.f.wrapsModule())) return this.expr(parseLiteral(this.f.origin.text, n), dst);
    const r = this.target(dst);
    this.op(Op.Template, r, this.constant(new TemplateSite([n.str], [null])));
    return r;
  }

  private object(n: Node, dst: i32): i32 {
    const r = this.target(dst), at = this.ops.length;
    const isMap = n.list.length === 1 && n.list[0].kind !== K.Spread && !n.list[0].has(F.Computed) && this.keyOf(n.list[0]) === "__proto__";
    this.op(Op.NewObject, r, isMap ? 8 : n.list.length === 0 ? 4 : Math.min((n.list.length + 3 * n.list.filter(p => p.kind === K.Spread).length + this.awaitedBy(n, at) + 1) & ~1, 64), 0);
    const mark = this.next;
    let sofar = this.hasManyCaches() && n.list.length <= 32 ? 0 : ANY;
    let before = -1;
    const isCopy = this.isExact && n.list.at(0)?.kind === K.Spread && !n.list.some(p => p.has(F.Getter | F.Setter));
    for (const p of n.list) {
      if (p.kind === K.Spread) {
        const value = this.expr(p.a!, ANY);
        this.exactly(isCopy && p === n.list[0] ? n.pos : p.pos + 3);
        this.roughly(p === n.list[0] ? n.pos : p.pos);
        this.op(Op.CopyProps, r, value, 0, 0);
      } else if ((p.flags & (F.Method | F.Getter | F.Setter | F.Computed)) === F.Method) {
        sofar = this.define(r, this.keyOf(p), this.method(p, r, ANY), sofar);
      } else if ((p.flags & (F.Method | F.Getter | F.Setter)) !== 0) {
        const key = this.keyInRegister(p);
        this.op(Op.DefineMethod, r, key, this.method(p, r, key), (p.has(F.Getter) ? 1 : p.has(F.Setter) ? 2 : 0) | 4);
      } else if (p.has(F.Computed) && this.nameIn(p.a!) !== "") {
        this.requireSet(p.a!);
        sofar = this.define(r, this.nameIn(p.a!), this.named(p.b!, this.nameIn(p.a!), ANY), sofar);
      } else if (p.has(F.Computed)) {
        const isLate = conventions.goesByBun && !isAnonymous(erased(this.uncounted(p.b!)));
        const key = isLate ? this.intoTemp(p.a!) : this.keyInRegister(p);
        const value = this.namedByKey(p.b!, key, ANY);
        if (isLate) this.op(Op.ToKey, key, key);
        if (this.mayBeSymbol(p.a!)) this.op(Op.InitKeyed, r, this.cache(""), value, key);
        else this.op(Op.InitElem, r, key, value);
      } else if (this.keyOf(p) === "__proto__" && !p.has(F.Shorthand)) {
        const value = this.expr(p.b!, ANY);
        this.exactly(isCopy ? n.list[1].pos : n.pos);
        this.op(Op.SetProtoOf, r, value);
      } else {
        sofar = this.define(r, this.keyOf(p), this.named(p.b!, this.keyOf(p), ANY), sofar);
      }
      const isDefined = this.endOfDefinition === this.ops.length;
      if (isDefined && before >= 0 && !this.reused.has(before) && !this.code.isResumable) this.caches[before].isFollowed = true;
      before = isDefined ? this.defined : -1;
      this.next = mark;
    }
    this.lastObject = at;
    return r;
  }

  private dropped: Node | null = null;

  /** For what it does. */
  effect(node: Node): void {
    const n = erased(node);
    const mark = this.next;
    this.dropped = n;
    if (n.kind === K.Update) this.update(n, ANY, false);
    else if (n.kind === K.Debugger) this.count(n.aux);
    else if (n.kind === K.Seq) n.list.forEach((e, i) => (i < n.list.length - 1 ? this.unused(e) : this.effect(e)));
    else if (n.kind !== K.Assign || !this.patternOfLiteral(n.a!, n.b!, false)) this.expr(n, ANY);
    this.next = mark;
  }

  /** Bun's transpiler leaves out what only reads, which then does not throw either. */
  unused(node: Node): void {
    stackGuard();
    const parts = this.f.origin.isTranspiled() ? this.partsThatStay(erased(node)) : null;
    if (parts === null) this.effect(node);
    else for (const e of parts) this.unused(e);
  }

  /** Null if all of it does */
  private partsThatStay(n: Node): Node[] | null {
    const isVoid = n.kind === K.Unary && n.op === T.Void, isTypeof = n.kind === K.Unary && n.op === T.Typeof;
    const name = isVoid || isTypeof ? erased(n.a!) : n;
    if (name.kind === K.Ident) {
      const found = this.find(name.str);
      return (isVoid || found.v?.kind !== BindingKind.Import) && (isTypeof || found.isCertain()) ? [] : null;
    }
    if (n.kind === K.This || n.kind === K.Func) return [];
    if (n.kind === K.Unary) return isVoid || isTypeof || n.op === T.Bang ? [n.a!] : null;
    if (n.kind === K.Binary) return n.op === T.EqEqEq || n.op === T.NotEqEq ? [n.a!, n.b!] : null;
    if (n.kind === K.Logical) return this.isIdle(n.b!) ? [n.a!] : null;
    if (n.kind === K.Cond) return this.isIdle(n.b!) && this.isIdle(n.c!) ? [n.a!] : null;
    if (n.kind === K.Seq) return n.list.slice();
    if (n.kind === K.Array) return n.list.some(e => e.kind === K.Spread) ? null : n.list.filter(e => e.kind !== K.Omitted);
    if (n.kind === K.Object) return n.list.some(p => p.kind !== K.Prop || p.has(F.Computed)) ? null : n.list.map(p => p.b!);
    return null;
  }

  isIdle(node: Node): boolean {
    stackGuard();
    const n = erased(node);
    return n.kind === K.Num || n.kind === K.Str || (n.kind >= K.Null && n.kind <= K.False) || this.partsThatStay(n)?.every(e => this.isIdle(e)) === true;
  }

  /** The register that has the value: `dst`, unless that is ANY. */
  expr(n: Node, dst: i32): i32 {
    stackGuard();
    switch (n.kind) {
      case K.Num:
        return this.loadNumber(dst, n.num);
      case K.Str:
        return this.loadString(dst, n.str);
      case K.BigInt:
        return this.loadConstant(dst, this.literal(parseBigInt(n.str)));
      case K.Null:
        return this.load(Op.LoadNull, dst);
      case K.True:
        return this.load(Op.LoadTrue, dst);
      case K.False:
        return this.load(Op.LoadFalse, dst);
      case K.Ident:
        this.atName(n);
        return this.loadName(n.str, n.pos, dst, false);
      case K.This:
        return this.self(n.pos, dst);
      case K.NewTarget:
        return this.loadName("new.target", n.pos, dst, false);
      case K.ImportMeta:
        this.exactly(n.pos + 4, n.pos, n.pos + 4);
        return this.load(Op.ImportMeta, dst);
      case K.As:
      case K.NonNull:
        return this.expr(n.a!, dst);
      case K.Template:
        return this.template(n, dst);
      case K.Tagged:
        return this.tagged(n, dst);
      case K.Regex: {
        const r = this.target(dst);
        this.op(Op.NewRegExp, r, this.constant(patternOf(this.f.origin.isTranspiled() ? inAscii(n.str) : n.str, n.raw)));
        return r;
      }
      case K.Array:
        return this.list(n.list, dst, true);
      case K.Object:
        return this.object(n, dst);
      case K.Data:
        return this.data(n, dst);
      case K.Func:
        return this.closure(this.f.unit.funcs[n.id], dst);
      case K.Class:
        return this.class(n, n.str, ANY, dst);
      case K.Unary:
        this.noteOperators(n);
        return this.unary(n, dst);
      case K.Update:
        return this.update(n, dst, true);
      case K.Binary:
        this.noteOperators(n);
        return this.binary(n, dst);
      case K.Logical:
        this.noteOperators(n);
        return this.logical(n, this.target(dst));
      case K.Assign:
        return this.assignment(n, dst);
      case K.Cond: {
        const r = this.target(dst);
        const done = new Label();
        let rest = n;
        for (; rest.kind === K.Cond; rest = rest.c!) {
          const otherwise = new Label();
          this.cond(rest.a!, otherwise, false);
          this.into(rest.b!, r);
          this.jump(done);
          this.place(otherwise);
        }
        this.into(rest, r);
        this.place(done);
        return r;
      }
      case K.Call:
        return this.call(n, dst);
      case K.New:
        return this.construct(n, dst);
      case K.Dot:
      case K.Index: {
        if (n.a!.kind === K.Object || n.a!.kind === K.Array) this.mayBeTakenOut(n);
        const r = this.target(dst);
        const mark = this.next;
        const rest = n.has(F.Optional | F.Private) ? ANY : this.lazyRest(n.a!);
        const placed = (key: i32): i32 => {
          if (this.isExact) this.after(n.a!, n);
          return key;
        };
        if (rest !== ANY || (n.kind === K.Index && n.a!.kind === K.Ident)) this.atName(n.a!);
        if (rest !== ANY && n.kind === K.Index) this.op(Op.RestAt, r, rest, placed(this.expr(n.b!, ANY)));
        else if (rest !== ANY && n.str === "length") this.op(Op.RestLength, r, placed(rest));
        else if (n.kind === K.Dot && n.a!.kind === K.Super) this.superProperty(n, r, false);
        else if (!isPartOfArguments(n) || this.lazyArguments() === ANY) this.get(this.reference(n, null, false), r);
        else if (n.kind === K.Dot) this.countArguments(r);
        else this.argumentAt(r, n.b!, placed(this.expr(n.b!, ANY)));
        this.next = mark;
        return r;
      }
      case K.OptChain: {
        const r = this.target(dst);
        return this.chain(dst, r, Op.LoadUndefined, () => this.expr(n.a!, r));
      }
      case K.Seq:
        for (let i = 0; i < n.list.length - 1; i++) this.unused(n.list[i]);
        return this.expr(n.list[n.list.length - 1], dst);
      case K.Await:
        this.clearAhead();
        this.awaited = n.a;
        return this.await(this.expr(n.a!, ANY), dst);
      case K.Yield:
        this.clearAhead();
        return this.yield(n, dst);
      default: {
        this.renameModule(n.a!);
        const specifier = this.intoTemp(n.a!);
        const options = n.b === null ? this.load(Op.LoadUndefined, ANY) : this.expr(n.b, ANY);
        const r = this.target(dst);
        this.exactly(n.pos + 6, n.pos, n.end);
        const isBun = n.a!.kind === K.Str && n.a!.str === "bun" && this.f.origin.isTranspiled();
        this.op(Op.ImportCall, r, specifier, options, isBun ? Phase.Bun : phaseOf(n.str));
        return r;
      }
    }
  }
}
