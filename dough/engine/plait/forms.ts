"use dough";
// An interpreter that is never run. Its cases are what plaits are made of. See "Plaits" in LANGUAGE.md.
import { addressOfElement, anyLevel, anywhere, atLeast, atLength, bitOf, bitsOf32, branch, byRow, callThrough, caseAmong, check, cutEvenly, EMPTY, evenly, fixed, floatIn, floatOf, floatOf32, identityHash } from "dough";
import { orderOfTexts } from "dough";
import { findEither, fraction, giveUp, goBack, handed, hashIfKnown, heldAsInt32, i64, ifNarrow, ifNarrowOnce, int, isAsked, isAtom, isFlat, isInside, isInt32, isSameWord, jumpThrough, load16, load32, load64, mulHigh, Narrow, narrowUnit } from "dough";
import { bitsOf as rawBitsOf, numberOf, offsetOf, placeOf, placeOfWindow, rarely, rawEquals, rawOf, rawOf32, rawSqrt, regroup, settled, sewnAs, spools, spread, spreadAs, spreadList, stageOf, stackPlace, store16, store32, store64, takeFraction, takeNumber, putTwo, putTwoNumbers, takeTwo, takeTwoNumbersOf, takeTwoOf, takeTwoNumbers, textOfUnit, truncated } from "dough";
import { award, badgeOf, isShowing, pinOn, seemsShowing, showing, tellOf, told } from "dough";
import { beAtStage, boxedInField, bornAtStage, boxIntInField, classOfCell, goToStage, putAnyInField, putOtherInField, wholeInField, putCellInField, intInField, numberInField, putIntInField, putNumberInField, putTruthInField, truthInField, valueInField } from "dough";
import { atomicAdd, atomicExchange, atomicLoad, eitherUnit, sum3IfFew, sumIfFew, sumIfGrowing, swap32, swap64, u64, unitsIn, valueIn, wideUnit, wordIn, wrapI64, wrapU64 } from "dough";
import type { Spot } from "dough";
import { indexInFew, isAmong, placeAmongWords } from "../builtins/array-search.ts";
import { signed } from "../builtins/atomics.ts";
import { DataViewObject } from "../builtins/data-view.ts";
import { isWrittenPlainly } from "../builtins/number.ts";
import { timeClip } from "../builtins/date-math.ts";
import { DateObject } from "../builtins/date.ts";
import { isClosed, defineValue, keysOf, keysToRead, nameInTag, tagAtHand } from "../builtins/object.ts";
import { randomNumber } from "../builtins/math.ts";
import { isPristine, remember } from "../builtins/regexp-exec.ts";
import { isOfSort, Sort } from "../builtins/sorts.ts";
import { orderOf } from "../builtins/string-case.ts";
import { trimmed } from "../builtins/string.ts";
import { JSWeakMap, JSWeakSet } from "../builtins/weak.ts";
import * as E from "../index.ts";
import { Cache, Closure, framePositions, frames, JSArray, JSObject, Loose, O, realm, Scope, Shape, stack, vm } from "../index.ts";
import type { JS } from "../index.ts";
import { Adding, Handed, Held, K, Real, SHIFT_OF_HELD } from "./cases.ts";
import * as far from "./far.ts";
import { Fitting, Direct, Foreigner, foreignWords, Nest, Reading } from "./natives.ts";
import { listening, Post } from "./ears.ts";
import { clearFor, leave, Outcome, plaitBy, reason, sprung, surprises, tallies } from "./leave.ts";
import { bears, startled } from "./spots.ts";

const NO_UNITS = fixed<u16>(16, 0);

function both(low: u16, high: u16): i32 {
  "use inline";
  return low | (high << 16);
}

function turned64(bits: u64, isBig: u16): u64 {
  "use inline";
  return isBig !== 0 ? swap64(bits) : bits;
}

function stop(depth: u16, low: u16, high: u16): void {
  "use inline";
  vm.depth = depth;
  framePositions[depth] = both(low, high) >>> 0;
}

function roomy(shape: Shape, room: Int<2, 65535>, born: u16): E.PlainObject {
  "use inline";
  const made = new E.PlainObject(shape, room);
  made.born = born;
  made.takeBadge();
  return made;
}

function filled(it: E.PlainObject, a: JS, b: JS, c: JS): E.PlainObject {
  "use inline";
  it.inline[0] = a;
  it.inline[1] = b;
  it.inline[2] = c;
  return it;
}

function sourceOf(it: JS): E.NativeIterator | null {
  "use inline";
  return it instanceof E.NativeIter ? it.source : it instanceof E.CollectionIterator ? it : null;
}

function has(v: JS, these: u16, of: u16): boolean {
  "use inline";
  return v instanceof JSObject && (v.flags & of) === these;
}

export type Plaited = (gate: u32, R: Window<JS>, depth: u16, count: u32, a0: JS, a1: JS, a2: JS, a3: JS, a4: JS, a5: JS) => JS;

export function plaited(gate: u32, R: Window<JS>, from: u16, count: u32, a0: JS, a1: JS, a2: JS, a3: JS, a4: JS, a5: JS): JS {
  "use threaded";
  "use plaited";
  const code = atLeast(unitsIn(NO_UNITS), 16);
  const V = spools<JS>();
  const I = spools<i32>();
  const D = spools<number>();
  const W = spools<i64>();
  const L = spools<Loose>();
  const A = spools<JSArray>();
  const N = spools<E.DoubleArray>();
  const F = spools<Closure>();
  const S = spools<string>();
  const C = spools<Scope>();
  const T = spools<E.TypedArray>();
  const P = spools<E.ArrayIter>();
  const B = spools<E.Block>();
  const H = spools<Shape>();
  const X = spools<Fixed<JS>>();
  const Q = spools<E.Roomy>();
  const Z = spools<E.Resumable>();
  const G = spools<E.GeneratorObject>();
  const J = spools<E.ArrayIterator>();
  const M = spools<E.CollectionIterator>();
  const U = spools<E.Collection>();
  const Y = spools<Narrow>();
  const Ls = spools<E.Summary>();
  const Or = spools<E.PlainObject>();
  const Ix = spools<u32>();
  const Dx = spools<raw64>();
  for (const [k, it] of [a0, a1, a2, a3, a4, a5, gate, count].entries()) V.set(k & 7, it);
  let pc: u32 = 0;
  let depth: u16 = from;
  body: for (;;) {
    pc = anywhere(pc);
    depth = anyLevel(depth);
    check(pc < 8);
    const a = code[pc + 1], b = code[pc + 2], c = code[pc + 3], d = code[pc + 4], x = code[pc + 5], y = code[pc + 6], z = code[pc + 7];
    switch (caseAmong(code[pc])) {
      case K.Shut:
        goBack(far.elsewhere(V.get(0), V.get(1), V.get(2), V.get(3), V.get(4), V.get(5), handed(), R, depth));
        continue;
      case K.End:
        if (a === 0) break body;
        continue;
      case K.Enter:
        if (isAsked() || depth >= y) jumpThrough(0, handed());
        else depth = (depth + 1) & 0xffff;
        continue;
      case K.HasEnough:
        if ((handed() & Handed.Count) < x) jumpThrough(0, handed());
        continue;
      case K.AreLaid:
        if ((handed() & Handed.AreLaid) === 0) jumpThrough(0, handed());
        continue;
      case K.AreFew:
        if ((handed() & (Handed.Count | Handed.AreLaid)) > 4) jumpThrough(0, handed());
        continue;
      case K.AreSoMany:
        if ((handed() & (Handed.Count | Handed.AreLaid)) !== x) jumpThrough(0, handed());
        continue;
      case K.CountHanded:
        I.set(a, (far.passing.count & Handed.Count) | 0);
        continue;
      case K.IsSole:
        if (!isSameWord(V.get(a), sewnAs<JS>(x))) jumpThrough(0, handed());
        continue;
      case K.EnterAmong: {
        const f = V.get(a);
        if (!(f instanceof Closure) || f.realm !== realm || realm !== sewnAs<E.Realm>(x) || isAsked() || depth >= y) jumpThrough(0, handed());
        else depth = (depth + 1) & 0xffff;
        continue;
      }
      case K.Deeper:
        depth = (depth + 1) & 0xffff;
        continue;
      case K.Higher:
        depth = (depth - 1) & 0xffff;
        continue;
      case K.Handed:
        far.passing.count = handed();
        continue;
      case K.Target:
        atLength();
        V.set(a, far.targetFor(V.get(b)));
        continue;
      case K.Note:
        frames[depth] = F.get(a);
        continue;
      case K.Take:
        V.set(a, R.get(x));
        continue;
      case K.Put:
        R.set(x, V.get(a));
        continue;
      case K.Pass:
        far.passing.target = V.get(a);
        continue;
      case K.From:
        I.set(a, far.passing.from | 0);
        continue;
      case K.Count:
        I.set(a, far.passing.given | 0);
        continue;
      case K.Second:
        V.set(a, far.passing.second);
        continue;
      case K.Return:
        goBack(V.get(a));
        continue;
      case K.Call:
        framePositions[depth] = both(y, z) >>> 0;
        callThrough(both(b, c) >>> 0, x);
        continue;
      case K.CallClosure:
        framePositions[depth] = both(y, z) >>> 0;
        callThrough(F.get(b).code.anyGate, x);
        continue;
      case K.CallMaker:
        framePositions[depth] = both(y, z) >>> 0;
        callThrough(F.get(b).code.newGate, x);
        continue;
      case K.BornFor: atLength(); V.set(a, far.bornFor(F.get(b), x)); continue;
      case K.MakerOf: V.set(a, F.get(b).makerFor(x)); continue;
      case K.CallHeard: {
        const it = sewnAs<Post>(d);
        let gate = F.get(b).code.anyGate;
        framePositions[depth] = both(y, z) >>> 0;
        it.due = (it.due - 1) | 0;
        if (it.due < 0) rarely(), (listening.at = it), (gate = 0);
        callThrough(gate, x);
        continue;
      }
      case K.Asked:
        if (isAsked()) giveUp();
        continue;
      case K.Doubt:
        if (stackPlace() >= E.doubt[0]) giveUp();
        continue;
      case K.Tally:
        tallies[x]--;
        continue;
      case K.TallyRound:
        if (tallies[x] < both(y, z)) giveUp();
        else tallies[x]--;
        continue;
      case K.IsUnripe:
        if (tallies[x] < 0) jumpThrough(0, handed());
        continue;
      case K.IsCalled:
        startled[x]++;
        continue;
      case K.Leave: {
        const it = plaitBy(d), at = both(b, c) >>> 0, base = placeOfWindow(stack, R);
        const exits = it.exits;
        for (let i = clearFor(it, at, base, stackPlace(), depth), end = i + 2 * exits[at]; i < end; i += 2) {
          const how = exits[i + 1] >> SHIFT_OF_HELD, place = exits[i + 1] & 255;
          if (how === Held.Constant) R.set(exits[i], far.constantOf(it, exits[i + 1] & ((1 << SHIFT_OF_HELD) - 1)));
          else if (how === Held.Value) R.set(exits[i], valueIn(place));
          else if (how === Held.Real) R.set(exits[i], (exits[i + 1] & 256) !== 0 ? far.widened(floatIn(place)) : floatIn(place));
          else R.set(exits[i], far.valueOfWord(how, wordIn(place), (exits[i + 1] << 19) >> 27));
        }
        V.set(a, leave(it, at, base, depth));
        continue;
      }
      case K.Table:
        byRow(Ix.get(a));
        continue;
      case K.Spell: if ((F.get(a).code.token & x) !== 0) branch(); continue;

      case K.Int: I.set(a, both(y, z)); continue;
      case K.Real: D.set(a, sewnAs<Real>(x).value); continue;
      case K.ZeroReal: D.set(a, 0); continue;
      case K.Value: V.set(a, sewnAs<JS>(x)); continue;
      case K.Undefined: V.set(a, undefined); continue;
      case K.Null: V.set(a, null); continue;
      case K.True: V.set(a, true); continue;
      case K.False: V.set(a, false); continue;
      case K.ThisLoose: L.set(a, sewnAs<Loose>(x)); continue;
      case K.ThisArray: A.set(a, sewnAs<JSArray>(x)); continue;
      case K.ThisClosure: F.set(a, sewnAs<Closure>(x)); continue;
      case K.ThisText: S.set(a, sewnAs<string>(x)); continue;
      case K.ThisScope: C.set(a, sewnAs<Scope>(x)); continue;
      case K.ThisPlain: Q.set(a, sewnAs<E.Roomy>(x)); continue;
      case K.ThisBlock: B.set(a, sewnAs<E.Block>(x)); continue;
      case K.ThisDoubles: N.set(a, sewnAs<E.DoubleArray>(x)); continue;
      case K.ThisTyped: T.set(a, sewnAs<E.TypedArray>(x)); continue;

      case K.AsPlain: { const v = V.get(b); if (v instanceof E.PlainObject) Or.set(a, v); else giveUp(); continue; }
      case K.AsRoomy: { const v = V.get(b); if (v instanceof E.Roomy) Q.set(a, v); else giveUp(); continue; }
      case K.AsLoose: { const v = V.get(b); if (v instanceof Loose) L.set(a, v); else giveUp(); continue; }
      case K.AsArray: { const v = V.get(b); if (v instanceof JSArray) A.set(a, v); else giveUp(); continue; }
      case K.AsDoubles: { const v = V.get(b); if (v instanceof E.DoubleArray) N.set(a, v); else giveUp(); continue; }
      case K.AsClosure: { const v = V.get(b); if (v instanceof Closure) F.set(a, v); else giveUp(); continue; }
      case K.AsText: { const v = V.get(b); if (typeof v === "string") S.set(a, v); else giveUp(); continue; }
      case K.AsFlatIn: {
        const v = V.get(b);
        if (!isFlat(v) && (rarely(), typeof v !== "string")) giveUp();
        else if (isFlat(v) || far.staysPart(v as string)) S.set(a, v as string);
        else atLength(), S.set(a, far.flatIn(L.get(c).slots, x, v as string));
        continue;
      }
      case K.AsFlatInScope: {
        const v = V.get(b);
        if (!isFlat(v) && (rarely(), typeof v !== "string")) giveUp();
        else if (isFlat(v) || far.staysPart(v as string)) S.set(a, v as string);
        else atLength(), S.set(a, far.flatIn(C.get(c).vars, x, v as string));
        continue;
      }
      case K.AsScope: { const v = V.get(b); if (v instanceof Scope) C.set(a, v); else giveUp(); continue; }
      case K.AsTyped: { const v = V.get(b); if (v instanceof E.TypedArray) T.set(a, v); else giveUp(); continue; }
      case K.AsStepper: { const v = V.get(b); if (v instanceof E.ArrayIter) P.set(a, v); else giveUp(); continue; }
      case K.IsObject: if (!(V.get(a) instanceof JSObject)) giveUp(); continue;
      case K.IsObjectOrNothing: if (!(V.get(a) instanceof JSObject) && (rarely(), V.get(a) != null)) giveUp(); continue;
      case K.IsBig: if (!(V.get(a) instanceof E.JSBigInt)) giveUp(); continue;
      case K.IsPrimitive: if (V.get(a) instanceof JSObject) giveUp(); continue;
      case K.IsCallable: if (!has(V.get(a), O.Callable, O.Callable)) giveUp(); continue;
      case K.IsNot: if (isSameWord(V.get(a), sewnAs<JS>(x))) giveUp(); continue;
      case K.IsThis: if (!isSameWord(V.get(a), sewnAs<JS>(x))) giveUp(); continue;
      case K.IsSomething: if (V.get(a) == null) giveUp(); continue;
      case K.IsOrdinary: if (has(V.get(a), O.HTMLDDA, O.HTMLDDA)) giveUp(); continue;
      case K.HasShape: if (L.get(a).ownShape !== sewnAs<Shape>(x)) giveUp(); continue;
      case K.HasShapeOf2: { const it = L.get(a).ownShape; if (it !== sewnAs<Shape>(x) && it !== sewnAs<Shape>(y)) giveUp(); continue; }
      case K.HasShapeOf3: { const it = L.get(a).ownShape; if (it !== sewnAs<Shape>(x) && it !== sewnAs<Shape>(y) && it !== sewnAs<Shape>(z)) giveUp(); continue; }
      case K.HasShapeOf4: { const it = L.get(a).ownShape; if (it !== sewnAs<Shape>(x) && it !== sewnAs<Shape>(y) && it !== sewnAs<Shape>(z) && it !== sewnAs<Shape>(d)) giveUp(); continue; }
      case K.HasLabel: if (!far.hasLabel(L.get(a), x & 31, y)) giveUp(); continue;
      case K.HasStem: {
        const it = L.get(a).ownShape;
        if ((it.stems & both(y, z)) !== 0) continue;
        atLength();
        if (!E.hasGrownFrom(it, sewnAs<Shape>(x))) giveUp();
        continue;
      }
      case K.HasAllWithin: if (Q.get(a).slots !== Q.get(a).inline) giveUp(); continue;
      case K.AsBadged: { const v = V.get(b); if (!seemsShowing(v, y, z)) atLength(), far.lookForBadge(v, z); Or.set(a, showing<E.PlainObject, JS>(v, y, z)); continue; }
      case K.AsBadgedIfAny: { const v = V.get(b); if (isShowing(v, y, z)) Or.set(a, showing<E.PlainObject, JS>(v, y, z)); else giveUp(); continue; }
      case K.TakeBadge: { const v = V.get(a); if (v instanceof E.PlainObject) v.takeBadge(); continue; }
      case K.SetBadged: { const o = Or.get(a); o.ownShape = sewnAs<Shape>(x); pinOn(o, y, z); continue; }
      case K.Award: {
        const v = V.get(a);
        if (x === 0 && (!(v instanceof E.PlainObject) || badgeOf(v) !== 0 || v.dueBadge() === 0)) continue;
        atLength();
        if (far.awarded(v)) branch();
        else far.noteWhyNot(v, x);
        continue;
      }
      case K.SetAndAward: { const o = Or.get(a); o.ownShape = sewnAs<Shape>(x); award(o, o.slots === o.inline ? y : z); continue; }
      case K.SetBorn: L.get(a).born = x; continue;
      case K.HasSoMany: if (L.get(a).ownShape.count !== x) giveUp(); continue;
      case K.HasNoFields: if (F.get(a).fields !== null) giveUp(); continue;
      case K.HasCode: if (F.get(a).code !== sewnAs<E.Code>(x)) giveUp(); continue;
      case K.HasNoDisplayName: if (F.get(a).ownShape.other >= E.Other.DisplayName) giveUp(); continue;
      case K.HasCodeIn: if (F.get(a).code !== sewnAs<E.Code>(x) || F.get(a).realm !== realm) giveUp(); continue;
      case K.IsBoundTo: { const f = V.get(a); if (!(f instanceof E.BoundFunction) || !isSameWord(f.target, sewnAs<JS>(x))) giveUp(); continue; }
      case K.BindsSoMany: { const f = V.get(a); if (!(f instanceof E.BoundFunction) || f.bound.length !== x) giveUp(); continue; }
      case K.HasUsualLength:
        if (T.get(a).ownShape.typedEpoch === E.epochs.protos) continue;
        atLength();
        if (!T.get(a).isPlain()) giveUp();
        continue;
      case K.InheritsNoNames: {
        const its = sewnAs<Shape>(x).summary;
        if (its !== null && its.checkedAt === E.epochs.protos && its.inherited === null) continue;
        atLength();
        if (its === null || !its.inheritsNothingEnumerable()) giveUp();
        continue;
      }
      case K.IsShallow: if (depth > E.DEEP) giveUp(); continue;
      case K.IsCount: if (I.get(a) !== x) giveUp(); continue;
      case K.IsBelow: if (I.get(a) >>> 0 >= I.get(b) >>> 0) giveUp(); continue;
      case K.AreApart: if (B.get(a) === B.get(b) || B.get(a).isShared || B.get(b).isShared || B.get(a).isForeign || B.get(b).isForeign) giveUp(); continue;
      case K.AreTwo: if (isSameWord(V.get(a), V.get(b))) giveUp(); continue;
      case K.StandsIn: atLength(); if (!E.canStandIn(sewnAs<E.Code>(x), sewnAs<E.NativeFunction>(y), V.get(a), V.get(b), V.get(c))) giveUp(); continue;
      case K.IsPositive: if (I.get(a) < 0) giveUp(); continue;
      case K.IsPositiveLong: if (W.get(a) < 0n) giveUp(); continue;
      case K.IsModest: if (wrapU64(W.get(a)) >> 31n >= 0x3fffffn) giveUp(); continue;
      case K.IsExact: { const p = W.get(a); if (wrapI64(p << 10n) >> 10n !== p) giveUp(); continue; }

      case K.AsInt: { const v = V.get(b); if (far.isInt(v)) V.set(a, v); else giveUp(); continue; }
      case K.Clean: I.set(a, I.get(b)); continue;
      case K.AsBool: { const v = V.get(b); if (typeof v === "boolean") I.set(a, bitOf(v)); else giveUp(); continue; }
      case K.AsNumber: {
        const v = V.get(b);
        if (heldAsInt32(v)) D.set(a, v);
        else if ((rarely(), typeof v === "number") && bears(1, d)) D.set(a, v);
        else giveUp();
        continue;
      }
      case K.AsFraction: { const it = V.get(b); if (takeFraction(it)) continue; rarely(); if (heldAsInt32(it) && bears(0, d)) D.set(a, it); else if (typeof it === "number" && !heldAsInt32(it)) D.set(a, NaN); else giveUp(); continue; }
      case K.AsMixed: { const v = V.get(b); if (takeNumber(v)) continue; rarely(); if (typeof v === "number") D.set(a, NaN); else giveUp(); continue; }
      case K.AsCompared: { const v = V.get(b); if (typeof v === "number") D.set(a, v); else if (v == null) D.set(a, v === null ? 0 : NaN); else giveUp(); continue; }
      case K.AsBits: { const v = V.get(b); if (far.isInt(v)) V.set(a, v); else if (typeof v === "number") { const cut = v | 0; if (--surprises[1] >= 0) V.set(a, cut); else giveUp(); } else if (v == null) V.set(a, 0); else giveUp(); continue; }
      case K.AsMixedBits: {
        const v = V.get(b), cut = cutEvenly(v);
        if (cut !== -0x8000000000000000n) W.set(a, cut);
        else if ((rarely(), typeof v === "number")) W.set(a, i64(v | 0));
        else if (v == null) W.set(a, 0n);
        else giveUp();
        continue;
      }
      case K.AsUint: { const v = V.get(b); if (typeof v === "number" && rawBitsOf(v >>> 0) === rawBitsOf(v)) I.set(a, v | 0); else giveUp(); continue; }
      case K.AsLong: {
        const v = V.get(b);
        if (heldAsInt32(v)) W.set(a, i64(v));
        else if (typeof v === "number" && rawBitsOf(Math.abs(v)) >> 52n < u64(x) && v !== 0 && Number(truncated(rawOf(rawBitsOf(v)))) === v) {
          rarely();
          if (--surprises[1] >= 0) W.set(a, truncated(rawOf(rawBitsOf(v))));
          else giveUp();
        } else giveUp();
        continue;
      }
      case K.AsMixedLong: {
        const bits = rawBitsOf(far.isNumber(V.get(b)) ? evenly(V.get(b)) : (rarely(), NaN)), whole = truncated(rawOf(bits));
        if (rawBitsOf(Number(whole)) === bits && (bits & 0x7fffffffffffffffn) >> 52n < u64(x)) W.set(a, whole);
        else giveUp();
        continue;
      }
      case K.BeforePoint: { const v = D.get(b); if (isWrittenPlainly(v)) D.set(a, Math.trunc(v)); else giveUp(); continue; }
      case K.Purify: D.set(a, numberOf(Dx.get(b))); continue;
      case K.NegOdd: Dx.set(a, -Dx.get(b)); continue;
      case K.SqrtOdd: Dx.set(a, rawSqrt(Dx.get(b))); continue;
      case K.FroundOdd: Dx.set(a, +Math.fround(Dx.get(b))); continue;
      case K.RealAsInt: {
        const low = int(truncated(Dx.get(b)) & 0xffffffffn) | 0;
        if (rawBitsOf(low) === rawBitsOf(Dx.get(b))) I.set(a, low);
        else giveUp();
        continue;
      }
      case K.LongAsInt: {
        const low = int(W.get(b) & 0xffffffffn) | 0;
        if (i64(low) === W.get(b)) I.set(a, low);
        else giveUp();
        continue;
      }
      case K.OfInt: V.set(a, Ix.get(b) | 0); continue;
      case K.OfUint: V.set(a, Ix.get(b)); continue;
      case K.OfBool: V.set(a, I.get(b) !== 0); continue;
      case K.OfReal: V.set(a, D.get(b)); continue;
      case K.OfFraction: V.set(a, fraction<number>(D.get(b))); continue;
      case K.OfFractionSoFar: if (far.hasManyDigits(D.get(b))) V.set(a, fraction<number>(D.get(b))); else if ((rarely(), bears(2, d))) V.set(a, D.get(b)); else giveUp(); continue;
      case K.OfLong: V.set(a, Number(W.get(b))); continue;
      case K.IntToReal: D.set(a, I.get(b)); continue;
      case K.UintToReal: D.set(a, Ix.get(b)); continue;
      case K.LongToReal: D.set(a, Number(W.get(b))); continue;
      case K.IntToLong: W.set(a, i64(I.get(b))); continue;
      case K.UintToLong: W.set(a, i64(Ix.get(b))); continue;
      case K.IsExactIf: { const p = W.get(a); if (wrapI64(p << 10n) >> 10n !== p) { rarely(); if (I.get(b) !== 0) giveUp(); } continue; }
      case K.Clamp: I.set(a, E.clamped(D.get(b))); continue;
      case K.LongToBits: I.set(a, int(W.get(b) & 0xffffffffn) | 0); continue;
      case K.RealToBits: {
        const cut = truncated(Dx.get(b));
        if (cut !== -0x8000000000000000n) W.set(a, cut);
        else W.set(a, (atLength(), i64(numberOf(Dx.get(b)) | 0)));
        continue;
      }

      case K.Add: { const sum = I.get(b) + I.get(c); I.set(a, sum | 0); if (!isInt32(sum)) branch(); continue; }
      case K.Sub: { const rest = I.get(b) - I.get(c); I.set(a, rest | 0); if (!isInt32(rest)) branch(); continue; }
      case K.Mul: { const product = 0 + I.get(b) * I.get(c); if (isInt32(product)) I.set(a, product); else giveUp(); continue; }
      case K.MulAnySign: {
        const product = 0 + I.get(b) * I.get(c);
        if (isInt32(product) && (product !== 0 || (I.get(b) | I.get(c)) >= 0)) I.set(a, product);
        else giveUp();
        continue;
      }
      case K.Neg: if ((I.get(b) & 0x7fffffff) === 0) giveUp(); else I.set(a, (0 - I.get(b)) | 0); continue;
      case K.Mod: { const p = I.get(b), q = I.get(c); if (p >= 0 && q > 0) I.set(a, 0 + (p % q)); else giveUp(); continue; }
      case K.ModOfSum: { const p = I.get(b), q = I.get(c); if (p >= 0 && q > 0) { const once = p >= q ? (p - q) | 0 : p; I.set(a, once < q ? once : 0 + (p % q)); } else giveUp(); continue; }
      case K.ModAnySign: {
        const p = I.get(b), q = I.get(c), sign = p >> 31, by = q < 0 ? (0 - q) | 0 : q;
        if (by > 0) I.set(a, ((((((p ^ sign) - sign) >>> 0) % by) ^ sign) - sign) | 0);
        else giveUp();
        continue;
      }
      case K.KeepsSign: if (((I.get(a) - 1) & ~I.get(a) & I.get(b)) < 0) giveUp(); continue;
      case K.Quotient: { const p = I.get(b), q = I.get(c); if (q > 0) I.set(a, (p / q) | 0); else giveUp(); continue; }
      case K.Abs: { const size = Math.abs(I.get(b)); if (isInt32(size)) I.set(a, size); else giveUp(); continue; }
      case K.AddWrap: I.set(a, (I.get(b) + I.get(c)) | 0); continue;
      case K.SubWrap: I.set(a, (I.get(b) - I.get(c)) | 0); continue;
      case K.MulWrap: I.set(a, Math.imul(I.get(b), I.get(c))); continue;
      case K.And: I.set(a, I.get(b) & I.get(c)); continue;
      case K.Or: I.set(a, I.get(b) | I.get(c)); continue;
      case K.Xor: I.set(a, I.get(b) ^ I.get(c)); continue;
      case K.Shl: I.set(a, I.get(b) << I.get(c)); continue;
      case K.Shr: I.set(a, I.get(b) >> I.get(c)); continue;
      case K.UShr: I.set(a, (I.get(b) >>> I.get(c)) | 0); continue;
      case K.Not: I.set(a, ~I.get(b)); continue;
      case K.Min: I.set(a, Math.min(I.get(b), I.get(c))); continue;
      case K.Max: I.set(a, Math.max(I.get(b), I.get(c))); continue;
      case K.Clz: I.set(a, Math.clz32(I.get(b))); continue;
      case K.Scaled: W.set(a, wrapI64(wrapU64(u64(Ix.get(b)) * u64(both(y, z) >>> 0)) >> u64(x & 63))); continue;
      case K.AddLong: W.set(a, wrapI64(W.get(b) + W.get(c))); continue;
      case K.SubLong: W.set(a, wrapI64(W.get(b) - W.get(c))); continue;
      case K.MulLong: W.set(a, wrapI64(W.get(b) * W.get(c))); continue;
      case K.DividedLong: W.set(a, wrapI64(mulHigh(wrapU64(W.get(b)), u64(both(c, d) >>> 0) | (u64(both(x, y) >>> 0) << 32n)) >> u64(z & 63))); continue;
      case K.ShrLong: W.set(a, W.get(b) >> i64(x & 63)); continue;
      case K.ModLong: {
        const p = W.get(b), q = W.get(c);
        if (p >= 0n && q > 0n) W.set(a, wrapI64(wrapU64(p) % wrapU64(q)));
        else giveUp();
        continue;
      }
      case K.PartOfLong: if ((W.get(b) & i64(both(y, z))) === 0n) W.set(a, W.get(b) >> i64(x & 63)); else giveUp(); continue;
      case K.AddOdd: Dx.set(a, Dx.get(b) + Dx.get(c)); continue;
      case K.SubOdd: Dx.set(a, Dx.get(b) - Dx.get(c)); continue;
      case K.MulOdd: Dx.set(a, Dx.get(b) * Dx.get(c)); continue;
      case K.DivOdd: Dx.set(a, Dx.get(b) / Dx.get(c)); continue;
      case K.AddReal: D.set(a, D.get(b) + D.get(c)); continue;
      case K.SubReal: D.set(a, D.get(b) - D.get(c)); continue;
      case K.MulReal: D.set(a, D.get(b) * D.get(c)); continue;
      case K.DivReal: D.set(a, D.get(b) / D.get(c)); continue;
      case K.NegReal: D.set(a, -D.get(b)); continue;
      case K.AbsReal: D.set(a, Math.abs(D.get(b))); continue;
      case K.Sqrt: D.set(a, Math.sqrt(D.get(b))); continue;
      case K.Floor: D.set(a, Math.floor(D.get(b))); continue;
      case K.Ceil: D.set(a, Math.ceil(D.get(b))); continue;
      case K.Trunc: D.set(a, Math.trunc(D.get(b))); continue;
      case K.Round: { const v = D.get(b), up = Math.ceil(v); D.set(a, up - 0.5 > v ? up - 1 : up); continue; }
      case K.Fround: D.set(a, Math.fround(D.get(b))); continue;
      case K.Lesser: D.set(a, D.get(b) < D.get(c) ? D.get(b) : D.get(c)); continue;
      case K.Greater: D.set(a, D.get(b) > D.get(c) ? D.get(b) : D.get(c)); continue;
      case K.MinReal: { const p = D.get(b), q = D.get(c); D.set(a, Math.abs(p - q) > 0 ? (p < q ? p : q) : (rarely(), p === q && p !== 0 ? p : -(-p - q))); continue; }
      case K.MaxReal: { const p = D.get(b), q = D.get(c); D.set(a, Math.abs(p - q) > 0 ? (p > q ? p : q) : (rarely(), p === q && p !== 0 ? p : p + q)); continue; }
      case K.FloorAsInt: { const v = Dx.get(b); if (rawBitsOf(v) < 0x41e0000000000000n) I.set(a, int(truncated(v) & 0x7fffffffn)); else giveUp(); continue; }
      case K.Sin: atLength(); D.set(a, Math.sin(D.get(b))); continue;
      case K.Cos: atLength(); D.set(a, Math.cos(D.get(b))); continue;
      case K.Tan: atLength(); D.set(a, Math.tan(D.get(b))); continue;
      case K.Asin: atLength(); D.set(a, Math.asin(D.get(b))); continue;
      case K.Acos: atLength(); D.set(a, Math.acos(D.get(b))); continue;
      case K.Atan: atLength(); D.set(a, Math.atan(D.get(b))); continue;
      case K.Exp: atLength(); D.set(a, Math.exp(D.get(b))); continue;
      case K.Log: atLength(); D.set(a, Math.log(D.get(b))); continue;
      case K.Log2: atLength(); D.set(a, Math.log2(D.get(b))); continue;
      case K.Log10: atLength(); D.set(a, Math.log10(D.get(b))); continue;
      case K.Expm1: atLength(); D.set(a, Math.expm1(D.get(b))); continue;
      case K.Log1p: atLength(); D.set(a, Math.log1p(D.get(b))); continue;
      case K.Random: D.set(a, randomNumber()); continue;
      case K.Root: { const v = D.get(b); if (v > 0 && v < Infinity) D.set(a, Math.sqrt(v)); else { atLength(); D.set(a, v ** 0.5); } continue; }
      case K.TwoTo: { const k = (I.get(b) + 1022) >>> 0; if (k < 2046) D.set(a, floatOf(u64(k + 1) << 52n)); else giveUp(); continue; }
      case K.TenTo: { const k = I.get(b); if (isInside(k, far.POWERS_OF_TEN.length)) D.set(a, far.POWERS_OF_TEN[k]); else giveUp(); continue; }
      case K.RealOfText: atLength(); D.set(a, E.numberOfText(S.get(b))); continue;
      case K.Sign: I.set(a, (I.get(b) >> 31) | ((0 - I.get(b)) >>> 31)); continue;
      case K.SignOfReal: D.set(a, Math.sign(D.get(b))); continue;
      case K.OfOne: atLength(); D.set(a, far.ofOne(x, D.get(b))); continue;
      case K.OneOfTwo: atLength(); D.set(a, far.oneOfTwo(x, D.get(b))); continue;
      case K.TheOther: D.set(a, far.other.it); continue;
      case K.ModByWhole: {
        const p = D.get(b), q = D.get(c);
        if (rawBitsOf(p) < 0x4330000000000000n && q >= 1) {
          // The product is exact, and the quotient is too large by one at most.
          const rest = p - Math.trunc(p / q) * q;
          D.set(a, rest < 0 ? rest + q : rest);
        } else if (p < 0 || q < 0) giveUp();
        else {
          atLength();
          D.set(a, p % q);
        }
        continue;
      }
      case K.ModByKnown: {
        const p = D.get(b), q = D.get(c);
        if (rawBitsOf(p) >> 48n < u64(x)) {
          // With the reciprocal it may be too small by one as well.
          const rest = p - Math.trunc(p * D.get(d)) * q;
          D.set(a, rest < 0 ? rest + q : rest >= q ? rest - q : rest);
        } else if (p < 0) giveUp();
        else {
          atLength();
          D.set(a, p % q);
        }
        continue;
      }
      case K.WithSignOf: D.set(a, floatOf(rawBitsOf(D.get(b)) | (rawBitsOf(D.get(c)) & 0x8000000000000000n))); continue;
      case K.RealAsLong: {
        const p = D.get(b), whole = truncated(rawOf(rawBitsOf(p)));
        if (wrapU64(whole) >> u64(x & 63) === 0n && rawBitsOf(Number(whole)) === rawBitsOf(p)) W.set(a, whole);
        else giveUp();
        continue;
      }
      case K.LessOnce: { const p = I.get(b), q = I.get(c); I.set(a, p >= q ? (p - q) | 0 : p); continue; }
      case K.Signed8: I.set(a, (I.get(b) << 24) >> 24); continue;
      case K.Signed16: I.set(a, (I.get(b) << 16) >> 16); continue;
      case K.Rotated: I.set(a, (I.get(b) >>> x) | (I.get(b) << (32 - x))); continue;
      case K.Low8: I.set(a, I.get(b) & 255); continue;
      case K.Low16: I.set(a, I.get(b) & 65535); continue;
      case K.Twice: I.set(a, I.get(b) << 1); continue;
      case K.FourTimes: I.set(a, I.get(b) << 2); continue;
      case K.EightTimes: I.set(a, I.get(b) << 3); continue;
      case K.AddTwice: I.set(a, ((I.get(b) << 1) + I.get(c)) | 0); continue;
      case K.AddFourTimes: I.set(a, ((I.get(b) << 2) + I.get(c)) | 0); continue;
      case K.AddEightTimes: I.set(a, ((I.get(b) << 3) + I.get(c)) | 0); continue;
      case K.TimesBelow: I.set(a, ((I.get(b) << x) - I.get(b)) | 0); continue;
      case K.TimesAbove: I.set(a, ((I.get(b) << x) + I.get(b)) | 0); continue;
      case K.AddTimesBelow: I.set(a, ((I.get(b) << x) + ((I.get(c) - I.get(b)) | 0)) | 0); continue;
      case K.AddTimesAbove: I.set(a, ((I.get(b) << x) + ((I.get(c) + I.get(b)) | 0)) | 0); continue;
      case K.AddThree: I.set(a, (I.get(b) + I.get(c) + I.get(d)) | 0); continue;
      case K.OfTwo: atLength(); D.set(a, far.ofTwo(x, D.get(b), D.get(c))); continue;

      case K.JLt: if (I.get(a) < I.get(b)) branch(); continue;
      case K.JGe: if (I.get(a) >= I.get(b)) branch(); continue;
      case K.JLe: if (I.get(a) <= I.get(b)) branch(); continue;
      case K.JGt: if (I.get(a) > I.get(b)) branch(); continue;
      case K.JEq: if (I.get(a) === I.get(b)) branch(); continue;
      case K.JNe: if (I.get(a) !== I.get(b)) branch(); continue;
      case K.JBelow: if (I.get(a) >>> 0 < I.get(b) >>> 0) branch(); continue;
      case K.JNotBelow: if (I.get(a) >>> 0 >= I.get(b) >>> 0) branch(); continue;
      case K.JAnd: if ((I.get(a) & I.get(b)) !== 0) branch(); continue;
      case K.JNotAnd: if ((I.get(a) & I.get(b)) === 0) branch(); continue;
      case K.JNought: if (I.get(a) === 0) branch(); continue;
      case K.JNotNought: if (I.get(a) !== 0) branch(); continue;
      case K.JLtLong: if (W.get(a) < W.get(b)) branch(); continue;
      case K.JGeLong: if (W.get(a) >= W.get(b)) branch(); continue;
      case K.JEqLong: if (W.get(a) === W.get(b)) branch(); continue;
      case K.JNeLong: if (W.get(a) !== W.get(b)) branch(); continue;
      case K.JLtReal: if (Dx.get(a) < Dx.get(b)) branch(); continue;
      case K.JNLtReal: if (!(Dx.get(a) < Dx.get(b))) branch(); continue;
      case K.JLeReal: if (Dx.get(a) <= Dx.get(b)) branch(); continue;
      case K.JNLeReal: if (!(Dx.get(a) <= Dx.get(b))) branch(); continue;
      case K.JEqReal: if (rawEquals(Dx.get(a), Dx.get(b))) branch(); continue;
      case K.JNeReal: if (!rawEquals(Dx.get(a), Dx.get(b))) branch(); continue;
      case K.JSame: if (isSameWord(V.get(a), V.get(b))) branch(); continue;
      case K.JOther: if (!isSameWord(V.get(a), V.get(b))) branch(); continue;
      case K.JAlike: if (isSameWord(V.get(a), V.get(b)) || (V.get(a) == null && (rarely(), V.get(b) == null))) branch(); continue;
      case K.JUnlike: if (!isSameWord(V.get(a), V.get(b)) && (V.get(a) != null || (rarely(), V.get(b) != null))) branch(); continue;
      case K.JThis: if (isSameWord(V.get(a), sewnAs<JS>(x))) branch(); continue;
      case K.JNotThis: if (!isSameWord(V.get(a), sewnAs<JS>(x))) branch(); continue;
      case K.JCode: if (F.get(a).code === sewnAs<E.Code>(x)) branch(); continue;
      case K.JNotCode: if (F.get(a).code !== sewnAs<E.Code>(x)) branch(); continue;
      case K.JUndefined: if (V.get(a) === undefined) branch(); continue;
      case K.JNotUndefined: if (V.get(a) !== undefined) branch(); continue;
      case K.JNull: if (V.get(a) === null) branch(); continue;
      case K.JNotNull: if (V.get(a) !== null) branch(); continue;
      case K.JNullish: if (V.get(a) == null) branch(); continue;
      case K.JNotNullish: if (V.get(a) != null) branch(); continue;
      case K.JTrue: if (V.get(a) === true) branch(); continue;
      case K.JNotTrue: if (V.get(a) !== true) branch(); continue;
      case K.JString: if (typeof V.get(a) === "string") branch(); continue;
      case K.JNotString: if (typeof V.get(a) !== "string") branch(); continue;
      case K.JNumber: if (typeof V.get(a) === "number") branch(); continue;
      case K.JNotNumber: if (typeof V.get(a) !== "number") branch(); continue;
      case K.JBoolean: if (typeof V.get(a) === "boolean") branch(); continue;
      case K.JNotBoolean: if (typeof V.get(a) !== "boolean") branch(); continue;
      case K.JFunction: if (has(V.get(a), O.Callable, O.Callable)) branch(); continue;
      case K.JNotFunction: if (!has(V.get(a), O.Callable, O.Callable)) branch(); continue;
      case K.JObject: if (V.get(a) instanceof JSObject) branch(); continue;
      case K.JNotObject: if (!(V.get(a) instanceof JSObject)) branch(); continue;
      case K.JPlain: if (V.get(a) === null || has(V.get(a), 0, O.Callable)) branch(); continue;
      case K.JNotPlain: if (V.get(a) !== null && !has(V.get(a), 0, O.Callable)) branch(); continue;
      case K.JTruthy: if (far.isTrue(V.get(a))) branch(); continue;
      case K.JFalsy: if (!far.isTrue(V.get(a))) branch(); continue;
      case K.JSomething: if (far.isSomething(V.get(a))) branch(); continue;
      case K.JNothing: if (!far.isSomething(V.get(a))) branch(); continue;
      case K.JCounts: if (far.counts(V.get(a))) branch(); continue;
      case K.JNotCounts: if (!far.counts(V.get(a))) branch(); continue;
      case K.JClosure: if (V.get(a) instanceof Closure) branch(); continue;
      case K.JNotClosure: if (!(V.get(a) instanceof Closure)) branch(); continue;
      case K.JBigInt: if (V.get(a) instanceof E.JSBigInt) branch(); continue;
      case K.JNotBigInt: if (!(V.get(a) instanceof E.JSBigInt)) branch(); continue;
      case K.JSymbol: if (V.get(a) instanceof E.JSSymbol) branch(); continue;
      case K.JNotSymbol: if (!(V.get(a) instanceof E.JSSymbol)) branch(); continue;
      case K.JLabel: if (far.hasLabel(L.get(a), x & 31, y)) branch(); continue;
      case K.JNotLabel: if (!far.hasLabel(L.get(a), x & 31, y)) branch(); continue;
      case K.JText: if (far.isText(S.get(a), sewnAs<string>(x), y)) branch(); continue;
      case K.JNotText: if (!far.isText(S.get(a), sewnAs<string>(x), y)) branch(); continue;
      case K.JWords: { const v = V.get(a); if (typeof v === "string" && far.isText(v, sewnAs<string>(x), y)) branch(); continue; }
      case K.JNotWords: { const v = V.get(a); if (typeof v !== "string" || !far.isText(v, sewnAs<string>(x), y)) branch(); continue; }
      case K.JSameText: if (far.sameText(S.get(a), S.get(b), true)) branch(); continue;
      case K.JOtherText: if (!far.sameText(S.get(a), S.get(b), true)) branch(); continue;
      case K.JStrictly: if (far.strictly(V.get(a), V.get(b))) branch(); continue;
      case K.JNotStrictly: if (!far.strictly(V.get(a), V.get(b))) branch(); continue;
      case K.JAlong: { const o = V.get(a); if (o instanceof E.Fitted && isInside(stageOf(o) - x, y)) branch(); continue; }
      case K.JNotAlong: { const o = V.get(a); if (!(o instanceof E.Fitted && isInside(stageOf(o) - x, y))) branch(); continue; }
      case K.JShape: if (H.get(a) === sewnAs<Shape>(x)) branch(); continue;
      case K.JNotShape: if (H.get(a) !== sewnAs<Shape>(x)) branch(); continue;
      case K.JShapeOf2: if (H.get(a) === sewnAs<Shape>(x) || H.get(a) === sewnAs<Shape>(y)) branch(); continue;
      case K.JNotShapeOf2: if (H.get(a) !== sewnAs<Shape>(x) && H.get(a) !== sewnAs<Shape>(y)) branch(); continue;
      case K.JShapeOf3: if (H.get(a) === sewnAs<Shape>(x) || H.get(a) === sewnAs<Shape>(y) || H.get(a) === sewnAs<Shape>(z)) branch(); continue;
      case K.JNotShapeOf3: if (H.get(a) !== sewnAs<Shape>(x) && H.get(a) !== sewnAs<Shape>(y) && H.get(a) !== sewnAs<Shape>(z)) branch(); continue;

      case K.Lt: I.set(a, bitOf(I.get(b) < I.get(c))); continue;
      case K.Le: I.set(a, bitOf(I.get(b) <= I.get(c))); continue;
      case K.Eq: I.set(a, bitOf(I.get(b) === I.get(c))); continue;
      case K.Ne: I.set(a, bitOf(I.get(b) !== I.get(c))); continue;
      case K.LtReal: I.set(a, bitOf(Dx.get(b) < Dx.get(c))); continue;
      case K.LeReal: I.set(a, bitOf(Dx.get(b) <= Dx.get(c))); continue;
      case K.EqReal: I.set(a, bitOf(rawEquals(Dx.get(b), Dx.get(c)))); continue;
      case K.NeReal: I.set(a, bitOf(!rawEquals(Dx.get(b), Dx.get(c)))); continue;
      case K.PickInt: { const p = I.get(c), q = I.get(d); I.set(a, I.get(b) !== 0 ? p : q); continue; }
      case K.PickLong: { const p = W.get(c), q = W.get(d); W.set(a, I.get(b) !== 0 ? p : q); continue; }
      case K.PickValue: { const p = V.get(c), q = V.get(d); V.set(a, I.get(b) !== 0 ? p : q); continue; }
      case K.PickReal: { const p = D.get(c), q = D.get(d); D.set(a, D.get(b) > 0 ? p : q); continue; }
      case K.IfLtReal: { const p = D.get(d); D.set(a, D.get(b) < D.get(c) ? p : -0); continue; }
      case K.UnlessLtReal: { const p = D.get(d); D.set(a, D.get(b) < D.get(c) ? -0 : p); continue; }
      case K.IfLeReal: { const p = D.get(d); D.set(a, D.get(b) <= D.get(c) ? p : -0); continue; }
      case K.UnlessLeReal: { const p = D.get(d); D.set(a, D.get(b) <= D.get(c) ? -0 : p); continue; }
      case K.IfEqReal: { const p = D.get(d); D.set(a, D.get(b) === D.get(c) ? p : -0); continue; }
      case K.UnlessEqReal: { const p = D.get(d); D.set(a, D.get(b) === D.get(c) ? -0 : p); continue; }
      case K.LtAsReal: D.set(a, D.get(b) < D.get(c) ? 1 : 0); continue;
      case K.LeAsReal: D.set(a, D.get(b) <= D.get(c) ? 1 : 0); continue;
      case K.EqAsReal: D.set(a, D.get(b) === D.get(c) ? 1 : 0); continue;
      case K.Same: I.set(a, bitOf(isSameWord(V.get(b), V.get(c)))); continue;
      case K.Other: I.set(a, bitOf(!isSameWord(V.get(b), V.get(c)))); continue;
      case K.Strictly: I.set(a, bitOf(far.strictly(V.get(b), V.get(c)))); continue;
      case K.Loosely: {
        const [l, r] = [V.get(b), V.get(c)];
        if (isSameWord(l, r)) I.set(a, bitOf(heldAsInt32(l) || typeof l !== "number" || l === l));
        else if (l == null || r == null) I.set(a, bitOf(l == null) & bitOf(r == null));
        else if ((heldAsInt32(l) && heldAsInt32(r)) || (l instanceof JSObject && r instanceof JSObject)) I.set(a, 0);
        else if (typeof l === "string" && typeof r === "string") I.set(a, bitOf(far.sameText(l, r)));
        else if (typeof l === "number" && typeof r === "number") I.set(a, bitOf(l === r));
        else giveUp();
        continue;
      }
      case K.SameValue: I.set(a, bitOf(far.sameValue(V.get(b), V.get(c)))); continue;
      case K.SameInt:
        if (heldAsInt32(V.get(b)) && heldAsInt32(V.get(c))) { I.set(a, bitOf(isSameWord(V.get(b), V.get(c)))); continue; }
        rarely();
        I.set(a, bitOf(far.sameValue(V.get(b), V.get(c))));
        continue;
      case K.SameNumber: {
        const [l, r] = [V.get(b), V.get(c)];
        if (typeof l === "number" && typeof r === "number") { I.set(a, bitOf(rawBitsOf(l) === rawBitsOf(r)) | (bitOf(l !== l) & bitOf(r !== r))); continue; }
        rarely();
        I.set(a, bitOf(far.sameValue(l, r)));
        continue;
      }
      case K.IsSafeReal: { const v = D.get(b); I.set(a, bitOf(Math.trunc(v) === v) & bitOf(Math.abs(v) <= 9007199254740991)); continue; }
      case K.SameReal: { const p = D.get(b), q = D.get(c); I.set(a, bitOf(rawBitsOf(p) === rawBitsOf(q)) | (bitOf(p !== p) & bitOf(q !== q))); continue; }

      case K.ShapeOf: H.set(a, L.get(b).ownShape); continue;
      case K.ShapeOfAny: { const o = V.get(b); if (o instanceof JSObject) H.set(a, E.shapeAtOnce(o)); else giveUp(); continue; }
      case K.SlotsOf: X.set(a, L.get(b).slots); continue;
      // Only the test of the length is left of them.
      case K.RoomOfSlots: if (X.get(a)[x] === EMPTY) rarely(); continue;
      case K.RoomWithin: if (Q.get(a).inline[x] === EMPTY) rarely(); continue;
      case K.RoomOfScope: if (C.get(a).vars[x] === EMPTY) rarely(); continue;
      case K.RoomOfSaved: if (Z.get(a).registers[x] === EMPTY) rarely(); continue;
      case K.AsResumable: { const v = V.get(b); if (v instanceof E.Resumable) Z.set(a, v); else giveUp(); continue; }
      case K.TakeSaved: V.set(a, Z.get(b).registers[x]); continue;
      case K.SetSaved: Z.get(a).registers[x] = V.get(b); continue;
      case K.SetSavedInt: Z.get(a).registers[x] = I.get(b); continue;
      case K.SetScopeOf: Z.get(a).scope = C.get(b); continue;
      case K.Pause: Z.get(a).pauseWith(b & 7, both(y, z) >>> 0, c, x, d * 8); continue;
      case K.Yields: {
        const co = Z.get(a);
        if (co.gate === d * 8) co.how = E.Suspension.Yield;
        else rarely(), co.pauseWith(E.Suspension.Yield, both(y, z) >>> 0, c, x, d * 8);
        continue;
      }
      case K.NewResumable: Z.set(a, new E.Resumable(F.get(b), V.get(c), 8)); continue;
      case K.NewWideResumable:
        if (x <= 16) Z.set(a, new E.Resumable(F.get(b), V.get(c), 16));
        else atLength(), Z.set(a, new E.Resumable(F.get(b), V.get(c), x));
        continue;
      case K.IsPlainGenerator:
        if (E.isKnownAsPlain(G.get(a).ownShape)) continue;
        atLength();
        if (!G.get(a).iteratesPlainly()) giveUp();
        continue;
      case K.RecordOf: {
        const v = V.get(b);
        if (v instanceof E.GeneratorObject && E.isKnownAsPlain(v.ownShape)) V.set(a, new E.NativeIter(v));
        else atLength(), stop(depth, y, z), V.set(a, x === 0 || (v instanceof E.GeneratorObject && v.iteratesPlainly()) ? E.iterate(v) : E.iterGiven(v, true));
        continue;
      }
      case K.WaitingFor: { atLength(); const own = V.get(d); Z.set(a, own instanceof E.Resumable ? own : new E.Resumable(F.get(b), V.get(c), x)); continue; }
      case K.NewGenerator: {
        const shape = x === 0 ? F.get(b).usualShape() : E.NO_SHAPE;
        if (shape !== E.NO_SHAPE) V.set(a, new E.GeneratorObject(shape, Z.get(c)));
        else atLength(), stop(depth, y, z), V.set(a, E.newGenerator(F.get(b), Z.get(c), x === 0 ? E.Kind.Generator : E.Kind.AsyncGenerator));
        continue;
      }
      case K.GeneratorOf: G.set(a, new E.GeneratorObject(sewnAs<Shape>(x), Z.get(b))); continue;
      case K.Lands: if (!E.landsUnseen(V.get(a))) giveUp(); continue;
      case K.NewPromise: V.set(a, new E.JSPromise(realm.promiseShape)); continue;
      case K.NewResolve: { const v = V.get(b); V.set(a, v instanceof E.JSPromise ? new E.Resolve(v) : far.seldom(undefined)); continue; }
      case K.NewReject: { const v = V.get(b); V.set(a, v instanceof E.Resolve ? new E.Reject(v) : far.seldom(undefined)); continue; }
      case K.IsAtom: if (!isAtom(S.get(a))) giveUp(); continue;
      case K.NewAccessor: V.set(a, new E.Accessor(V.get(b), V.get(c))); continue;
      case K.Rename: atLength(); F.get(a).name = sewnAs<string>(x); continue;
      case K.IsAsMade: if (!E.isAsMade(F.get(a))) giveUp(); continue;
      case K.Bind: atLength(); V.set(a, E.boundAtOnce(F.get(b), V.get(c), placeOfWindow(stack, R), x)); continue;
      case K.BindOne: atLength(); V.set(a, E.boundTo(F.get(b), V.get(c), fixed<JS>(1, V.get(d)))); continue;
      case K.BindThis: L.set(a, E.boundTo(F.get(b), V.get(c), E.NOTHING_BOUND)); continue;
      case K.IsUntouched: if (!E.isAsInstalled(sewnAs<E.NativeFunction>(x))) giveUp(); continue;
      case K.BindNative: L.set(a, E.boundTo(sewnAs<E.NativeFunction>(x), V.get(b), E.NOTHING_BOUND)); continue;
      case K.IfAwaited: V.set(a, E.isAwaited(V.get(b)) ? null : undefined); continue;
      case K.IsDelegated: I.set(a, bitOf(E.isDelegated(V.get(b)))); continue;
      case K.Delegates: atLength(); I.set(a, bitOf(far.delegates(V.get(b)))); continue;
      case K.Awaits: if (V.get(b) !== undefined && E.mayGoOnAbove(depth)) E.announce(V.get(a), undefined); continue;
      case K.AwaitsIfJob: if (Z.get(b).isJob && E.mayGoOnAbove(depth)) E.announce(V.get(a), undefined); continue;
      case K.IsAwaitable: { const v = V.get(a); if (v instanceof E.JSPromise ? !v.isPristine() : far.never() || v instanceof JSObject) giveUp(); continue; }
      case K.ToAwaited: atLength(); stop(depth, y, z); V.set(a, E.toAwaited(V.get(b), depth)); continue;
      case K.GoesOn: atLength(); V.set(a, V.get(c) !== undefined ? far.goesOn(V.get(b), depth) : E.TDZ); continue;
      case K.GoesOnIfJob: atLength(); V.set(a, Z.get(c).isJob ? far.goesOn(V.get(b), depth) : E.TDZ); continue;
      case K.WaitFor: atLength(); stop(depth, y, z); E.waitFor(V.get(a), Z.get(b), depth); continue;
      case K.Fulfil: atLength(); stop(depth, y, z); (V.get(a) as E.JSPromise).resolve(V.get(b)); continue;
      case K.StepInner: atLength(); stop(depth, y, z); V.set(a, far.stepInner(V.get(b), V.get(c))); continue;
      case K.SourceOf: { const it = E.generatorIn(V.get(b)); if (it !== null) G.set(a, it); else giveUp(); continue; }
      case K.AsGenerator: { const v = V.get(b); if (v instanceof E.GeneratorObject) G.set(a, v); else giveUp(); continue; }
      case K.Begin: V.set(a, G.get(b).begin()); continue;
      case K.FunctionOf: V.set(a, Z.get(b).fn); continue;
      case K.ReceiverOf: V.set(a, Z.get(b).self); continue;
      case K.ScopeKept: V.set(a, Z.get(b).scope); continue;
      case K.Resume:
        framePositions[depth] = both(y, z) >>> 0;
        callThrough(Z.get(b).gate, Handed.Resumes);
        continue;
      case K.HasStopped: G.get(a).hasStopped(); continue;
      case K.TakenOver: atLength(); stop(depth, y, z); V.set(a, far.takenOver(G.get(b), placeOfWindow(stack, R))); continue;
      case K.Advance: atLength(); stop(depth, y, z); V.set(a, G.get(b).advance(V.get(c))); continue;
      case K.Stepped:
        if (G.get(c).hasYielded()) V.set(a, V.get(d));
        else {
          atLength();
          stop(depth, y, z);
          V.set(a, far.stepped(V.get(b) as E.Iter, G.get(c), V.get(d)));
        }
        continue;
      case K.ResultOf: V.set(a, G.get(b).passesOn() ? V.get(c) : E.resultObject(V.get(c), G.get(b).isDone())); continue;
      case K.IsOver: if (G.get(b).passesOn()) giveUp(); else I.set(a, bitOf(G.get(b).isDone())); continue;
      case K.WayOf: I.set(a, G.get(b).isDone() ? 1 : 2); continue;
      case K.SetDone: { const it = V.get(a); if (it instanceof E.Iter) it.done = x !== 0; else rarely(); continue; }
      case K.IsDone: { const it = V.get(b); I.set(a, bitOf(it instanceof E.Iter ? it.done : far.never())); continue; }
      case K.IsScripted: if (!(V.get(a) instanceof E.ScriptIter)) giveUp(); continue;
      case K.JScripted: if (V.get(a) instanceof E.ScriptIter) branch(); continue;
      case K.JNotScripted: if (!(V.get(a) instanceof E.ScriptIter)) branch(); continue;
      case K.JInherits: if (H.get(a).lineage.has(sewnAs<E.Lineage>(x), y)) branch(); continue;
      case K.JNotInherits: if (!H.get(a).lineage.has(sewnAs<E.Lineage>(x), y)) branch(); continue;
      case K.HasLineage:
        if (H.get(a).lineage.isValid) continue;
        atLength();
        if (!E.findsLineage(H.get(a))) giveUp();
        continue;
      case K.NewScripted: V.set(a, new E.ScriptIter(L.get(b), F.get(c))); continue;
      case K.PartOfIter: { const it = V.get(b); if (it instanceof E.Iter) V.set(a, x === 0 ? it.iterator : it.next); else giveUp(); continue; }
      case K.PassesOn: I.set(a, bitOf(G.get(b).passesOn())); continue;
      case K.Way: I.set(a, far.passing.way | 0); continue;
      case K.GetContext: V.set(a, E.asyncContext.current); continue;
      case K.SetContext: if (E.wentOnAt === 0) E.asyncContext.current = V.get(a); else { atLength(); E.setContext(V.get(a)); } continue;
      case K.GetSlot: V.set(a, X.get(b)[x]); continue;
      case K.SetSlot: X.get(a)[x] = V.get(b); continue;
      case K.SetSlotInt: X.get(a)[x] = I.get(b); continue;
      case K.SetSlotReal: X.get(a)[x] = D.get(b); continue;
      case K.SetSlotBool: X.get(a)[x] = I.get(b) !== 0; continue;
      case K.SetSlotNull: X.get(a)[x] = null; continue;
      case K.SetSlotUndefined: X.get(a)[x] = undefined; continue;
      case K.SetSlotSoFar: if (far.hasManyDigits(D.get(b))) X.get(a)[x] = fraction<number>(D.get(b)); else { rarely(); X.get(a)[x] = D.get(b); if (!bears(2, d)) giveUp(); } continue;
      case K.SetSlotFraction: X.get(a)[x] = fraction<number>(D.get(b)); continue;
      case K.SetSlotFalse: X.get(a)[x] = false; continue;
      case K.SetSlotTrue: X.get(a)[x] = true; continue;
      case K.GetWithin: V.set(a, Q.get(b).inline[x]); continue;
      case K.SetWithin: Q.get(a).inline[x] = V.get(b); continue;
      case K.SetWithinInt: Q.get(a).inline[x] = I.get(b); continue;
      case K.SetWithinReal: Q.get(a).inline[x] = D.get(b); continue;
      case K.SetWithinBool: Q.get(a).inline[x] = I.get(b) !== 0; continue;
      case K.SetWithinNull: Q.get(a).inline[x] = null; continue;
      case K.SetWithinUndefined: Q.get(a).inline[x] = undefined; continue;
      case K.SetWithinSoFar: if (far.hasManyDigits(D.get(b))) Q.get(a).inline[x] = fraction<number>(D.get(b)); else { rarely(); Q.get(a).inline[x] = D.get(b); if (!bears(2, d)) giveUp(); } continue;
      case K.SetTwoSlots: { const all = X.get(a), p = D.get(b), q = D.get(c); if (putTwoNumbers(all, x, all[x], p, q)) continue; atLength(); all[x - 1] = p; all[x] = q; continue; }
      case K.SetTwoSlotsSoFar: {
        const all = X.get(a), it = all[x], p = D.get(b), q = D.get(c);
        if (putTwo(all, x, it, p, q)) continue;
        rarely();
        if (!(far.hasManyDigits(p) && far.hasManyDigits(q)) && !bears(2, far.hasManyDigits(p) ? y : d)) giveUp();
        else if (!putTwoNumbers(all, x, it, p, q)) atLength(), (all[x - 1] = p), (all[x] = q);
        continue;
      }
      case K.SetTwoWithin: { const all = Q.get(a).inline, p = D.get(b), q = D.get(c); if (putTwoNumbers(all, x, all[x], p, q)) continue; atLength(); all[x - 1] = p; all[x] = q; continue; }
      case K.SetTwoWithinSoFar: {
        const all = Q.get(a).inline, it = all[x], p = D.get(b), q = D.get(c);
        if (putTwo(all, x, it, p, q)) continue;
        rarely();
        if (!(far.hasManyDigits(p) && far.hasManyDigits(q)) && !bears(2, far.hasManyDigits(p) ? y : d)) giveUp();
        else if (!putTwoNumbers(all, x, it, p, q)) atLength(), (all[x - 1] = p), (all[x] = q);
        continue;
      }
      case K.PutTwoWithin: { const all = told(Q.get(a)).inline; putTwoNumbers(all, x, all[x], D.get(b), D.get(c)); continue; }
      case K.PutTwoWithinSoFar: {
        const all = told(Q.get(a)).inline, it = all[x], p = D.get(b), q = D.get(c);
        if (putTwo(all, x, it, p, q)) continue;
        rarely();
        if (!(far.hasManyDigits(p) && far.hasManyDigits(q)) && !bears(2, far.hasManyDigits(p) ? y : d)) giveUp();
        else putTwoNumbers(all, x, it, p, q);
        continue;
      }
      case K.SetWithinFraction: Q.get(a).inline[x] = fraction<number>(D.get(b)); continue;
      case K.SetWithinFalse: Q.get(a).inline[x] = false; continue;
      case K.SetWithinTrue: Q.get(a).inline[x] = true; continue;
      case K.PutWithin: told(Q.get(a)).inline[x] = V.get(b); continue;
      case K.PutWithinInt: told(Q.get(a)).inline[x] = I.get(b); continue;
      case K.PutWithinReal: told(Q.get(a)).inline[x] = D.get(b); continue;
      case K.PutWithinBool: told(Q.get(a)).inline[x] = I.get(b) !== 0; continue;
      case K.PutWithinNull: told(Q.get(a)).inline[x] = null; continue;
      case K.PutWithinUndefined: told(Q.get(a)).inline[x] = undefined; continue;
      case K.PutWithinFraction: told(Q.get(a)).inline[x] = fraction<number>(D.get(b)); continue;
      case K.PutWithinSoFar: if (far.hasManyDigits(D.get(b))) told(Q.get(a)).inline[x] = fraction<number>(D.get(b)); else { rarely(); told(Q.get(a)).inline[x] = D.get(b); if (!bears(2, d)) giveUp(); } continue;
      case K.PutWithinFalse: told(Q.get(a)).inline[x] = false; continue;
      case K.PutWithinTrue: told(Q.get(a)).inline[x] = true; continue;
      case K.PutBadged: { const o = Or.get(a); told(o).ownShape = sewnAs<Shape>(x); pinOn(o, y, z); continue; }
      case K.Tell: tellOf(Q.get(a)); continue;
      case K.TellOfScope: tellOf(C.get(a)); continue;
      case K.Changes: if (E.mayBeWatched(C.get(a), x) && !isSameWord(C.get(a).vars[x], V.get(b))) E.changesIn(C.get(a), x); continue;
      case K.Because: reason.it = both(a, b); reason.pc = both(c, d); continue;
      case K.SetShape: L.get(a).ownShape = sewnAs<Shape>(x); continue;
      case K.Lose: { const o = Q.get(a); if (o.flags !== O.Extensible || o.ownShape.table.consulted !== 0) giveUp(); else o.closeGap(y, sewnAs<Shape>(x)); continue; }
      case K.HasRoom: if (L.get(a).slots.length <= x) giveUp(); continue;
      case K.Grow: if (L.get(a).slots.length <= x) L.get(a).grow(); continue;
      case K.GrowFirst: {
        atLength();
        const it = L.get(a), has = it.slots.length;
        if (has === 0) it.slots = y <= 3 ? fixed<JS>(3, undefined) : fixed<JS>(5, undefined);
        else if (has <= x) it.grow();
        continue;
      }
      case K.ScopeOf: C.set(a, F.get(b).scope); continue;
      case K.Parent: C.set(a, C.get(b).parent!); continue;
      case K.GetVar: V.set(a, C.get(b).vars[x]); continue;
      case K.SetVar: C.get(a).vars[x] = V.get(b); continue;
      case K.SetVarInt: C.get(a).vars[x] = I.get(b); continue;
      case K.SetVarReal: C.get(a).vars[x] = D.get(b); continue;
      case K.SetVarFraction: C.get(a).vars[x] = fraction<number>(D.get(b)); continue;
      case K.PutVar: told(C.get(a)).vars[x] = V.get(b); continue;
      case K.PutVarInt: told(C.get(a)).vars[x] = I.get(b); continue;
      case K.PutVarReal: told(C.get(a)).vars[x] = D.get(b); continue;
      case K.PutVarFraction: told(C.get(a)).vars[x] = fraction<number>(D.get(b)); continue;
      case K.GetKept: V.set(a, sewnAs<Scope>(y).vars[x]); continue;
      case K.SetKept: sewnAs<Scope>(y).vars[x] = V.get(a); continue;
      case K.SetKeptInt: sewnAs<Scope>(y).vars[x] = I.get(a); continue;
      case K.SetKeptReal: sewnAs<Scope>(y).vars[x] = D.get(a); continue;
      case K.SetKeptFraction: sewnAs<Scope>(y).vars[x] = fraction<number>(D.get(a)); continue;
      case K.GetHeld: { const it = sewnAs<Cache>(x); if (it.holder.ownShape === it.own) V.set(a, it.holder.slots[it.slot]); else giveUp(); continue; }
      case K.SetHeld: { const it = sewnAs<Cache>(x); if (it.holder.ownShape === it.own) it.holder.slots[it.slot] = V.get(a); else giveUp(); continue; }
      case K.SetHeldInt: { const it = sewnAs<Cache>(x); if (it.holder.ownShape === it.own) it.holder.slots[it.slot] = I.get(a); else giveUp(); continue; }
      case K.SetHeldReal: { const it = sewnAs<Cache>(x); if (it.holder.ownShape === it.own) it.holder.slots[it.slot] = D.get(a); else giveUp(); continue; }
      case K.SetHeldFraction: { const it = sewnAs<Cache>(x); if (it.holder.ownShape === it.own) it.holder.slots[it.slot] = fraction<number>(D.get(a)); else giveUp(); continue; }
      case K.Inherits: {
        const line = L.get(b).ownShape.lineage, its = sewnAs<Shape>(x).lineage;
        if (!line.isValid) {
          rarely();
          const found = E.findBelow(L.get(b), sewnAs<Shape>(x));
          if (found === E.Below.Ask) giveUp();
          else I.set(a, bitOf(found === E.Below.Yes));
        } else if (its.depth < line.line.length) I.set(a, bitOf(line.line[its.depth] === its));
        else {
          rarely();
          I.set(a, 0);
        }
        continue;
      }
      case K.InheritsAny: {
        const o = V.get(b);
        if (!(o instanceof JSObject)) {
          I.set(a, 0);
          continue;
        }
        const line = E.shapeAtOnce(o).lineage, its = sewnAs<Shape>(x).lineage;
        if (!line.isValid) {
          rarely();
          const found = E.findBelow(o, sewnAs<Shape>(x));
          if (found === E.Below.Ask) giveUp();
          else I.set(a, bitOf(found === E.Below.Yes));
        } else I.set(a, bitOf(its.depth < line.line.length && line.line[its.depth] === its));
        continue;
      }
      case K.RootOf: { const root = F.get(b).usualShape(); if (root !== E.NO_SHAPE && E.asksAsUsual(F.get(b))) H.set(a, root); else giveUp(); continue; }
      case K.InheritsFrom: {
        const root = H.get(c), line = L.get(b).ownShape.lineage;
        if (line.isValid) I.set(a, bitOf(line.has(root.lineage, root.lineage.depth)));
        else {
          atLength();
          const found = E.findBelow(L.get(b), root);
          if (found === E.Below.Ask) giveUp();
          else I.set(a, bitOf(found === E.Below.Yes));
        }
        continue;
      }
      case K.New2: { const it = new E.PlainObject(sewnAs<Shape>(x), 2); pinOn(it, y, z); Or.set(a, it); continue; }
      case K.New4: { const it = new E.PlainObject(sewnAs<Shape>(x), 4); pinOn(it, y, z); Or.set(a, it); continue; }
      case K.New6: { const it = new E.PlainObject(sewnAs<Shape>(x), 6); pinOn(it, y, z); Or.set(a, it); continue; }
      case K.New8: { const it = new E.PlainObject(sewnAs<Shape>(x), 8); pinOn(it, y, z); Or.set(a, it); continue; }
      case K.New12: { const it = new E.PlainObject(sewnAs<Shape>(x), 12); pinOn(it, y, z); Or.set(a, it); continue; }
      case K.New16: { const it = new E.PlainObject(sewnAs<Shape>(x), 16); pinOn(it, y, z); Or.set(a, it); continue; }
      case K.New20: { const it = new E.PlainObject(sewnAs<Shape>(x), 20); pinOn(it, y, z); Or.set(a, it); continue; }
      case K.New24: { const it = new E.PlainObject(sewnAs<Shape>(x), 24); pinOn(it, y, z); Or.set(a, it); continue; }
      case K.New28: { const it = new E.PlainObject(sewnAs<Shape>(x), 28); pinOn(it, y, z); Or.set(a, it); continue; }
      case K.With2: { const it = new E.PlainObject(sewnAs<Shape>(x), 2); it.inline[0] = V.get(b); it.inline[1] = V.get(c); pinOn(it, y, z); Or.set(a, it); continue; }
      case K.With4: { const it = filled(new E.PlainObject(sewnAs<Shape>(x), 4), V.get(b), V.get(c), V.get(d)); pinOn(it, y, z); Or.set(a, it); continue; }
      case K.With6: { const it = filled(new E.PlainObject(sewnAs<Shape>(x), 6), V.get(b), V.get(c), V.get(d)); pinOn(it, y, z); Or.set(a, it); continue; }
      case K.With8: { const it = filled(new E.PlainObject(sewnAs<Shape>(x), 8), V.get(b), V.get(c), V.get(d)); pinOn(it, y, z); Or.set(a, it); continue; }
      case K.With12: { const it = filled(new E.PlainObject(sewnAs<Shape>(x), 12), V.get(b), V.get(c), V.get(d)); pinOn(it, y, z); Or.set(a, it); continue; }
      case K.With16: { const it = filled(new E.PlainObject(sewnAs<Shape>(x), 16), V.get(b), V.get(c), V.get(d)); pinOn(it, y, z); Or.set(a, it); continue; }
      case K.NewRoomy: atLength(); Or.set(a, roomy(sewnAs<Shape>(x), Math.max(z, 2), y)); continue;
      case K.NewClosure: F.set(a, new Closure(sewnAs<Shape>(y), sewnAs<E.Code>(x), C.get(b))); continue;
      case K.NewScope: atLength(); C.set(a, far.pushed(C.get(b), sewnAs<E.ScopeInfo>(x))); continue;
      case K.Scope1: C.set(a, new Scope(C.get(b), sewnAs<E.ScopeInfo>(x), 1)); continue;
      case K.Scope2: C.set(a, new Scope(C.get(b), sewnAs<E.ScopeInfo>(x), 2)); continue;
      case K.Scope3: C.set(a, new Scope(C.get(b), sewnAs<E.ScopeInfo>(x), 3)); continue;
      case K.Scope4: C.set(a, new Scope(C.get(b), sewnAs<E.ScopeInfo>(x), 4)); continue;
      case K.Scope5: C.set(a, new Scope(C.get(b), sewnAs<E.ScopeInfo>(x), 5)); continue;
      case K.Scope6: C.set(a, new Scope(C.get(b), sewnAs<E.ScopeInfo>(x), 6)); continue;
      case K.CopyScope: atLength(); C.set(a, far.copyOf(C.get(b))); continue;
      case K.CopySmallScope: {
        const from = C.get(b);
        if (from.vars.length !== 1) atLength();
        C.set(a, from.vars.length === 1 ? far.copyOfSmall(from) : far.copyOf(from));
        continue;
      }
      case K.NewEmpty: {
        const nest = sewnAs<Nest>(x);
        if (nest.room > 6 || nest.due <= 0) { atLength(); A.set(a, far.hatch(nest, 0, undefined, undefined, undefined)); continue; }
        if (nest.room === 4) A.set(a, new E.ArrayOf4(nest.shape, 0, EMPTY, EMPTY, EMPTY, EMPTY));
        else A.set(a, (rarely(), nest.room === 0 ? new JSArray(nest.shape, []) : new E.ArrayOf6(nest.shape, 0, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY)));
        nest.due = (nest.due - 1) | 0;
        continue;
      }
      case K.List1: A.set(a, new E.ArrayOf2(sewnAs<Shape>(x), 1, V.get(b), EMPTY)); continue;
      case K.List2: A.set(a, new E.ArrayOf2(sewnAs<Shape>(x), 2, V.get(b), V.get(c))); continue;
      case K.List3: A.set(a, new E.ArrayOf4(sewnAs<Shape>(x), 3, V.get(b), V.get(c), V.get(d), EMPTY)); continue;
      case K.List4: A.set(a, new E.ArrayOf4(sewnAs<Shape>(x), 4, V.get(b), V.get(c), V.get(d), undefined)); continue;
      case K.List5: A.set(a, new E.ArrayOf6(sewnAs<Shape>(x), 5, V.get(b), V.get(c), V.get(d), R.get(0), R.get(1), EMPTY)); continue;
      case K.List6: A.set(a, new E.ArrayOf6(sewnAs<Shape>(x), 6, V.get(b), V.get(c), V.get(d), R.get(0), R.get(1), R.get(2))); continue;
      case K.List7:
        A.set(a, new JSArray(sewnAs<Shape>(x), [
          V.get(b), V.get(c), V.get(d), R.get(0), R.get(1), R.get(2), R.get(3),
        ]));
        continue;
      case K.List8:
        A.set(a, new JSArray(sewnAs<Shape>(x), [
          V.get(b), V.get(c), V.get(d), R.get(0), R.get(1), R.get(2), R.get(3), R.get(4),
        ]));
        continue;
      case K.List9:
        A.set(a, new JSArray(sewnAs<Shape>(x), [
          V.get(b), V.get(c), V.get(d), R.get(0), R.get(1), R.get(2), R.get(3), R.get(4),
          R.get(5),
        ]));
        continue;
      case K.List10:
        A.set(a, new JSArray(sewnAs<Shape>(x), [
          V.get(b), V.get(c), V.get(d), R.get(0), R.get(1), R.get(2), R.get(3), R.get(4),
          R.get(5), R.get(6),
        ]));
        continue;
      case K.List11:
        A.set(a, new JSArray(sewnAs<Shape>(x), [
          V.get(b), V.get(c), V.get(d), R.get(0), R.get(1), R.get(2), R.get(3), R.get(4),
          R.get(5), R.get(6), R.get(7),
        ]));
        continue;
      case K.List12:
        A.set(a, new JSArray(sewnAs<Shape>(x), [
          V.get(b), V.get(c), V.get(d), R.get(0), R.get(1), R.get(2), R.get(3), R.get(4),
          R.get(5), R.get(6), R.get(7), R.get(8),
        ]));
        continue;
      case K.List13:
        A.set(a, new JSArray(sewnAs<Shape>(x), [
          V.get(b), V.get(c), V.get(d), R.get(0), R.get(1), R.get(2), R.get(3), R.get(4),
          R.get(5), R.get(6), R.get(7), R.get(8), R.get(9),
        ]));
        continue;
      case K.List14:
        A.set(a, new JSArray(sewnAs<Shape>(x), [
          V.get(b), V.get(c), V.get(d), R.get(0), R.get(1), R.get(2), R.get(3), R.get(4),
          R.get(5), R.get(6), R.get(7), R.get(8), R.get(9), R.get(10),
        ]));
        continue;
      case K.List15:
        A.set(a, new JSArray(sewnAs<Shape>(x), [
          V.get(b), V.get(c), V.get(d), R.get(0), R.get(1), R.get(2), R.get(3), R.get(4),
          R.get(5), R.get(6), R.get(7), R.get(8), R.get(9), R.get(10), R.get(11),
        ]));
        continue;
      case K.List16:
        A.set(a, new JSArray(sewnAs<Shape>(x), [
          V.get(b), V.get(c), V.get(d), R.get(0), R.get(1), R.get(2), R.get(3), R.get(4),
          R.get(5), R.get(6), R.get(7), R.get(8), R.get(9), R.get(10), R.get(11), R.get(12),
        ]));
        continue;
      case K.BegunWithMany: atLength(); A.set(a, far.begunWithMany(V.get(b), V.get(c), V.get(d), placeOfWindow(stack, R), x)); continue;
      case K.Begun1: {
        const nest = sewnAs<Nest>(x);
        if (nest.room !== 4 || nest.due <= 0) { atLength(); A.set(a, far.hatch(nest, 1, V.get(b), undefined, undefined)); continue; }
        A.set(a, new E.ArrayOf4(nest.shape, 1, V.get(b), EMPTY, EMPTY, EMPTY));
        nest.due = (nest.due - 1) | 0;
        continue;
      }
      case K.Begun2: {
        const nest = sewnAs<Nest>(x);
        if (nest.room !== 4 || nest.due <= 0) { atLength(); A.set(a, far.hatch(nest, 2, V.get(b), V.get(c), undefined)); continue; }
        A.set(a, new E.ArrayOf4(nest.shape, 2, V.get(b), V.get(c), EMPTY, EMPTY));
        nest.due = (nest.due - 1) | 0;
        continue;
      }
      case K.Begun3: {
        const nest = sewnAs<Nest>(x);
        if (nest.room !== 4 || nest.due <= 0) { atLength(); A.set(a, far.hatch(nest, 3, V.get(b), V.get(c), V.get(d))); continue; }
        A.set(a, new E.ArrayOf4(nest.shape, 3, V.get(b), V.get(c), V.get(d), EMPTY));
        nest.due = (nest.due - 1) | 0;
        continue;
      }
      case K.SetFourth: A.get(a).elems[3] = V.get(b); continue;
      case K.NewArray: atLength(); A.set(a, far.arrayFrom(placeOfWindow(stack, R), x, y, z)); continue;
      case K.NewHoles: atLength(); A.set(a, z !== 0 && Ix.get(b) >= E.SHORTEST_KIN && E.mayGrow(z) ? E.newKin(Ix.get(b), z) : far.holes(Ix.get(b), sewnAs<Shape>(x))); continue;
      case K.FewHoles: { atLength(); const it = E.holes(4, sewnAs<Shape>(x)); if (y < 4) it.elems.length = y; A.set(a, it); continue; }
      case K.SetNth: A.get(a).elems[x] = V.get(b); continue;
      case K.RestOf: { atLength(); const it = far.restOfFull(A.get(b), x); if (it !== null) A.set(a, it); else giveUp(); continue; }
      case K.TakeRoom: {
        const it = far.room[0];
        if (it != null) (far.room[0] = undefined), A.set(a, it);
        else atLength(), A.set(a, E.holes(E.FEW_TO_SORT, realm.arrayShape));
        continue;
      }
      case K.GiveRoom: far.room[0] = A.get(a); continue;
      case K.ToSort: {
        atLength();
        const o = A.get(b), it = !o.sparse && o.elems.length < 64 ? E.fewToSort(o) : null;
        if (it !== null) A.set(a, it);
        else giveUp();
        continue;
      }
      case K.PutSorted: {
        atLength();
        const o = A.get(a), sorted = A.get(b);
        if (o.sparse || o.elems.length !== sorted.elems.length) giveUp();
        else E.putFewSorted(o, sorted);
        continue;
      }
      case K.CopyArray: {
        const it = sewnAs<E.ArrayLiteral>(x);
        if (y < E.Born.First && it.isSpared) { A.set(a, it.standIn(realm.arrayShape)); continue; }
        atLength();
        A.set(a, far.arrayLike(it, y, z));
        continue;
      }

      case K.Length: { const o = A.get(b); if (o.sparse) giveUp(); else I.set(a, o.elems.length); continue; }
      case K.GetAt: {
        const o = A.get(b), k = Ix.get(c);
        const v = isInside(k, o.elems.length) ? o.elems[k] : EMPTY;
        if (v === EMPTY) giveUp();
        else V.set(a, v);
        continue;
      }
      case K.GetAtOrNothing: {
        const o = A.get(b), k = Ix.get(c);
        const v = isInside(k, o.elems.length) ? o.elems[k] : EMPTY;
        if (v !== EMPTY) V.set(a, v);
        else if (k <= 0x7fffffff && !o.sparse) V.set(a, undefined);
        else giveUp();
        continue;
      }
      case K.GetAtOrBeside: {
        const o = A.get(b), k = Ix.get(c);
        const v = isInside(k, o.elems.length) ? o.elems[k] : EMPTY;
        if (v !== EMPTY) V.set(a, v);
        else if (!o.sparse && (k <= 0x7fffffff || o.ownShape === realm.arrayShape)) V.set(a, undefined);
        else giveUp();
        continue;
      }
      case K.HasNothingBelow: if (I.get(b) < 0 && L.get(a).ownShape !== realm.arrayShape) giveUp(); continue;
      case K.IsThere: { const o = A.get(b), k = Ix.get(c); if (o.sparse) giveUp(); else I.set(a, bitOf(isInside(k, o.elems.length) ? o.elems[k] !== EMPTY : far.never())); continue; }
      case K.ArgumentIn: {
        const o = V.get(b), k = Ix.get(c);
        if (o instanceof E.ArgumentsObject && o.ownShape === o.asMade && k + 3 < o.asMade.count && k >= o.tied) V.set(a, o.slots[k + 2]);
        else giveUp();
        continue;
      }
      case K.ParameterIn: {
        const o = V.get(b), k = Ix.get(c);
        if (o instanceof E.MappedArguments && o.ownShape === o.asMade && k + 3 < o.asMade.count) {
          const at = k < o.tied ? o.map[k] : -1;
          V.set(a, at < 0 ? o.slots[k + 2] : o.vars[at]);
        } else giveUp();
        continue;
      }
      case K.NewArguments: atLength(); L.set(a, far.argumentsLaid(V.get(b), V.get(c), x, placeOfWindow(stack, R))); continue;
      case K.CountOfArguments: {
        const o = V.get(b), length = o instanceof E.ArgumentsObject ? o.usualLength() : -1;
        if (length >= 0) I.set(a, length);
        else giveUp();
        continue;
      }
      case K.GetFromEitherEnd: {
        const o = A.get(b), i = I.get(c), k = (i + ((i >> 31) & o.elems.length)) >>> 0;
        const v = k < o.elems.length ? o.elems[k] : EMPTY;
        if (v !== EMPTY) V.set(a, v);
        else if (!o.sparse) V.set(a, undefined);
        else giveUp();
        continue;
      }
      case K.GetAtInt: {
        const o = A.get(b), k = Ix.get(c);
        const v = isInside(k, o.elems.length) ? o.elems[k] : EMPTY;
        if (far.isInt(v)) V.set(a, v as JS);
        else giveUp();
        continue;
      }
      case K.GetAtNumber: {
        const o = A.get(b), k = Ix.get(c);
        const v = isInside(k, o.elems.length) ? o.elems[k] : EMPTY;
        if (heldAsInt32(v)) D.set(a, v);
        else if ((rarely(), typeof v === "number") && --surprises[1] >= 0) D.set(a, v);
        else giveUp();
        continue;
      }
      case K.GetAtFraction: {
        const o = A.get(b), k = Ix.get(c);
        if (!(isInside(k, o.elems.length))) { giveUp(); continue; }
        const it = o.elems[k];
        if (takeFraction(it)) continue;
        rarely();
        if (heldAsInt32(it) && --surprises[0] >= 0) D.set(a, it);
        else if (typeof it === "number" && !heldAsInt32(it)) D.set(a, NaN);
        else giveUp();
        continue;
      }
      case K.GetAtMixed: { const o = A.get(b), k = Ix.get(c); if (!(isInside(k, o.elems.length))) { giveUp(); continue; } const v = o.elems[k]; if (takeNumber(v)) continue; rarely(); if (typeof v === "number") D.set(a, NaN); else giveUp(); continue; }
      case K.GetSlotFraction: { const it = X.get(b)[x]; if (takeFraction(it)) continue; rarely(); if (heldAsInt32(it) && bears(0, d)) D.set(a, it); else if (typeof it === "number" && !heldAsInt32(it)) D.set(a, NaN); else giveUp(); continue; }
      case K.GetWithinFraction: { const it = Q.get(b).inline[x]; if (takeFraction(it)) continue; rarely(); if (heldAsInt32(it) && bears(0, d)) D.set(a, it); else if (typeof it === "number" && !heldAsInt32(it)) D.set(a, NaN); else giveUp(); continue; }
      case K.GetTwoSlots: { const all = X.get(c); if (!takeTwo(all, x, all[x])) giveUp(); continue; }
      case K.GetTwoWithin: { const all = Q.get(c).inline; if (!takeTwo(all, x, all[x])) giveUp(); continue; }
      case K.GetTwoSlotsMixed: { const all = X.get(c); if (!takeTwoNumbers(all, x, all[x])) giveUp(); continue; }
      case K.GetTwoWithinMixed: { const all = Q.get(c).inline; if (!takeTwoNumbers(all, x, all[x])) giveUp(); continue; }
      case K.GetSlotMixed: { const v = X.get(b)[x]; if (takeNumber(v)) continue; rarely(); if (typeof v === "number") D.set(a, NaN); else giveUp(); continue; }
      case K.GetWithinMixed: { const v = Q.get(b).inline[x]; if (takeNumber(v)) continue; rarely(); if (typeof v === "number") D.set(a, NaN); else giveUp(); continue; }
      case K.SetAt: { const o = A.get(a), k = Ix.get(b); if (isInside(k, o.elems.length)) o.elems[k] = V.get(c); else giveUp(); continue; }
      case K.SetAtInt: { const o = A.get(a), k = Ix.get(b); if (isInside(k, o.elems.length)) o.elems[k] = I.get(c); else giveUp(); continue; }
      case K.SetAtReal: { const o = A.get(a), k = Ix.get(b); if (isInside(k, o.elems.length)) o.elems[k] = D.get(c); else giveUp(); continue; }
      case K.SetAtFraction: { const o = A.get(a), k = Ix.get(b); if (!(isInside(k, o.elems.length))) giveUp(); else if (far.hasManyDigits(D.get(c))) o.elems[k] = fraction<number>(D.get(c)); else { rarely(); o.elems[k] = D.get(c); if (--surprises[2] < 0) giveUp(); } continue; }
      case K.GetNear: {
        const o = A.get(b);
        const v = x < o.elems.length ? o.elems[x] : EMPTY;
        if (v === EMPTY) giveUp();
        else V.set(a, v);
        continue;
      }
      case K.GetNearInt: {
        const o = A.get(b);
        const v = x < o.elems.length ? o.elems[x] : EMPTY;
        if (far.isInt(v)) V.set(a, v as JS);
        else giveUp();
        continue;
      }
      case K.GetNearNumber: {
        const o = A.get(b);
        const v = x < o.elems.length ? o.elems[x] : EMPTY;
        if (heldAsInt32(v)) D.set(a, v);
        else if ((rarely(), typeof v === "number") && bears(1, d)) D.set(a, v);
        else giveUp();
        continue;
      }
      case K.GetNearFraction: {
        const o = A.get(b);
        if (!(x < o.elems.length)) { giveUp(); continue; }
        const it = o.elems[x];
        if (takeFraction(it)) continue;
        rarely();
        if (heldAsInt32(it) && bears(0, d)) D.set(a, it);
        else if (typeof it === "number" && !heldAsInt32(it)) D.set(a, NaN);
        else giveUp();
        continue;
      }
      case K.GetNearMixed: { const o = A.get(b); if (!(x < o.elems.length)) { giveUp(); continue; } const v = o.elems[x]; if (takeNumber(v)) continue; rarely(); if (typeof v === "number") D.set(a, NaN); else giveUp(); continue; }
      case K.GetTwoNear: if (!takeTwoOf(A.get(c).elems, x)) giveUp(); continue;
      case K.GetTwoNearMixed: if (!takeTwoNumbersOf(A.get(c).elems, x)) giveUp(); continue;
      case K.SetNear: { const o = A.get(a); if (x < o.elems.length) o.elems[x] = V.get(b); else giveUp(); continue; }
      case K.SetNearInt: { const o = A.get(a); if (x < o.elems.length) o.elems[x] = I.get(b); else giveUp(); continue; }
      case K.SetNearReal: { const o = A.get(a); if (x < o.elems.length) o.elems[x] = D.get(b); else giveUp(); continue; }
      case K.SetNearFraction: { const o = A.get(a); if (!(x < o.elems.length)) giveUp(); else if (far.hasManyDigits(D.get(b))) o.elems[x] = fraction<number>(D.get(b)); else { rarely(); o.elems[x] = D.get(b); if (!bears(2, d)) giveUp(); } continue; }
      case K.IsBareAt: { const o = A.get(a), k = Ix.get(b); if (!isInside(k, o.elems.length) || o.elems[k] instanceof JSObject) giveUp(); continue; }
      case K.SetAtTrue: { const o = A.get(a), k = Ix.get(b); if (isInside(k, o.elems.length)) o.elems[k] = true; else giveUp(); continue; }
      case K.SetAtFalse: { const o = A.get(a), k = Ix.get(b); if (isInside(k, o.elems.length)) o.elems[k] = false; else giveUp(); continue; }
      case K.Skip: A.get(a).elems.push(EMPTY); continue;
      case K.AppendAt: {
        const o = A.get(a), k = Ix.get(b);
        if (k === o.elems.length && !o.sparse && k < 0x1000000) o.elems.push(V.get(c));
        else if (far.never() || isInside(k, o.elems.length)) o.elems[k] = V.get(c);
        else if (!far.stretched(o, k, V.get(c))) giveUp();
        continue;
      }
      case K.GetOfEither: {
        const o = A.get(b), k = Ix.get(c);
        const v = isInside(k, o.elems.length) ? o.elems[k] : o instanceof E.DoubleArray && isInside(k, o.doubles.length) ? o.doubles[k] : EMPTY;
        if (v === EMPTY) giveUp();
        else V.set(a, v);
        continue;
      }
      case K.NewPacked: atLength(); if (Ix.get(b) < 0x1000000) N.set(a, E.packed(E.Born.Doubles, Ix.get(b))); else giveUp(); continue;
      case K.PutNumber: {
        const o = A.get(a), k = Ix.get(b);
        if (!(o instanceof E.DoubleArray)) {
          if (isInside(k, o.elems.length)) o.elems[k] = D.get(c);
          else giveUp();
        } else if (isInside(k, o.doubles.length)) o.doubles[k] = D.get(c);
        else if (k === o.doubles.length && k < o.planned) o.doubles.push(D.get(c));
        else if (!far.putLate(o, k, D.get(c))) giveUp();
        continue;
      }
      case K.SetAtOrBeyond: {
        const o = A.get(a), k = Ix.get(b);
        if (isInside(k, o.elems.length)) o.elems[k] = V.get(c);
        else if (k === o.elems.length && !o.sparse && k < 0x1000000) o.elems.push(V.get(c));
        else if (!far.stretched(o, k, V.get(c))) giveUp();
        continue;
      }
      case K.Push: { const o = A.get(b); if (o.sparse || o.elems.length >= 0x1000000) giveUp(); else I.set(a, o.elems.push(V.get(c))); continue; }
      case K.Append: A.get(a).elems.push(V.get(b)); continue;
      case K.Shift: { atLength(); const v = A.get(b).shiftQuietly(); if (v === EMPTY) giveUp(); else V.set(a, v); continue; }
      case K.Reverse: atLength(); A.get(a).elems.reverse(); continue;
      case K.FillList: atLength(); if (!far.filledList(A.get(a), V.get(b), I.get(c), I.get(d))) giveUp(); continue;
      case K.FillTyped: atLength(); if (!far.filledTyped(T.get(a), V.get(b), I.get(c), I.get(d))) giveUp(); continue;
      case K.LengthIfDense: I.set(a, A.get(b).sparse ? 0x7fffffff : A.get(b).elems.length); continue;
      case K.LastForFirst: {
        const all = A.get(b).elems;
        if (all.length > 0) {
          const first = all[0];
          all[0] = all[all.length - 1];
          V.set(a, E.orUndefined(first));
        } else rarely(), V.set(a, undefined);
        continue;
      }
      case K.DropLast: { const all = A.get(a).elems; if (all.length > 0) all.pop(); else rarely(); continue; }
      case K.FirstOf: { const all = A.get(b).elems; V.set(a, isInside(0, all.length) ? E.orUndefined(all[0]) : far.seldom(undefined)); continue; }
      case K.MoveDown: { const all = A.get(a).elems; if (isInside(x + 1, all.length)) all[x] = all[x + 1]; else rarely(); continue; }
      case K.Pop: {
        const o = A.get(b);
        if (o.sparse) giveUp();
        else if (o.elems.length > 0) V.set(a, E.orUndefined(o.elems.pop()));
        else {
          rarely();
          V.set(a, undefined);
        }
        continue;
      }
      case K.LengthOfDoubles: { const o = N.get(b); if (o.sparse && o.doubles.length === o.sparseLength) I.set(a, o.doubles.length); else giveUp(); continue; }
      case K.Spread: spread(B.get(c).bytes); continue;
      case K.SpreadValues: spreadList(A.get(c).elems); continue;
      case K.SpreadDoubles: spreadList(N.get(c).doubles); continue;
      case K.Settled: settled(); continue;
      case K.By2: regroup(2); continue;
      case K.By4: regroup(4); continue;
      case K.By8: regroup(8); continue;
      case K.GetInt8In: { const all = spreadAs<Lasting<Uint8Array>>(b), k = Ix.get(c); if (isInside(k, all.length)) I.set(a, (all[k] << 24) >> 24); else giveUp(); continue; }
      case K.GetUint8In: { const all = spreadAs<Lasting<Uint8Array>>(b), k = Ix.get(c); if (isInside(k, all.length)) I.set(a, all[k]); else giveUp(); continue; }
      case K.GetInt16In: { const all = spreadAs<Lasting<Uint16Array>>(b), k = Ix.get(c); if (isInside(k, all.length)) I.set(a, (all[k] << 16) >> 16); else giveUp(); continue; }
      case K.GetUint16In: { const all = spreadAs<Lasting<Uint16Array>>(b), k = Ix.get(c); if (isInside(k, all.length)) I.set(a, all[k]); else giveUp(); continue; }
      case K.GetInt32In: { const all = spreadAs<Lasting<Uint32Array>>(b), k = Ix.get(c); if (isInside(k, all.length)) I.set(a, all[k] | 0); else giveUp(); continue; }
      case K.GetFloat32In: { const all = spreadAs<Lasting<Uint32Array>>(b), k = Ix.get(c); if (isInside(k, all.length)) D.set(a, floatOf32(all[k])); else giveUp(); continue; }
      case K.GetOdd32In: { const all = spreadAs<Lasting<Uint32Array>>(b), k = Ix.get(c); if (isInside(k, all.length)) Dx.set(a, +rawOf32(all[k])); else giveUp(); continue; }
      case K.GetFloat64In: { const all = spreadAs<Lasting<BigUint64Array>>(b), k = Ix.get(c); if (isInside(k, all.length)) D.set(a, floatOf(all[k])); else giveUp(); continue; }
      case K.GetOdd64In: { const all = spreadAs<Lasting<BigUint64Array>>(b), k = Ix.get(c); if (isInside(k, all.length)) Dx.set(a, rawOf(all[k])); else giveUp(); continue; }
      case K.Set8In: { const all = spreadAs<Lasting<Uint8Array>>(a), k = Ix.get(b); if (isInside(k, all.length)) all[k] = I.get(c) & 255; else giveUp(); continue; }
      case K.SetClampedIn: { const all = spreadAs<Lasting<Uint8Array>>(a), k = Ix.get(b); if (isInside(k, all.length)) all[k] = Math.min(Math.max(I.get(c), 0), 255); else giveUp(); continue; }
      case K.Set16In: { const all = spreadAs<Lasting<Uint16Array>>(a), k = Ix.get(b); if (isInside(k, all.length)) all[k] = I.get(c) & 0xffff; else giveUp(); continue; }
      case K.Set32In: { const all = spreadAs<Lasting<Uint32Array>>(a), k = Ix.get(b); if (isInside(k, all.length)) all[k] = Ix.get(c); else giveUp(); continue; }
      case K.SetFloat32In: { const all = spreadAs<Lasting<Uint32Array>>(a), k = Ix.get(b); if (isInside(k, all.length)) all[k] = bitsOf32(Math.fround(Dx.get(c))); else giveUp(); continue; }
      case K.SetFloat64In: { const all = spreadAs<Lasting<BigUint64Array>>(a), k = Ix.get(b); if (isInside(k, all.length)) all[k] = rawBitsOf(Dx.get(c)); else giveUp(); continue; }
      case K.GetIn: {
        const all = spreadAs<Lasting<(JS | Empty)[]>>(b), k = Ix.get(c);
        if (!isInside(k, all.length)) { giveUp(); continue; }
        const v = all[k];
        if (v !== EMPTY) V.set(a, v);
        else giveUp();
        continue;
      }
      case K.GetIntIn: {
        const all = spreadAs<Lasting<(JS | Empty)[]>>(b), k = Ix.get(c);
        if (!isInside(k, all.length)) { giveUp(); continue; }
        const v = all[k];
        if (far.isInt(v)) V.set(a, v as JS);
        else giveUp();
        continue;
      }
      case K.GetNumberIn: {
        const all = spreadAs<Lasting<(JS | Empty)[]>>(b), k = Ix.get(c);
        if (!isInside(k, all.length)) { giveUp(); continue; }
        const v = all[k];
        if (heldAsInt32(v)) D.set(a, v);
        else if ((rarely(), typeof v === "number") && --surprises[1] >= 0) D.set(a, v);
        else giveUp();
        continue;
      }
      case K.GetFractionIn: {
        const all = spreadAs<Lasting<(JS | Empty)[]>>(b), k = Ix.get(c);
        if (!isInside(k, all.length)) { giveUp(); continue; }
        const it = all[k];
        if (takeFraction(it)) continue;
        rarely();
        if (heldAsInt32(it) && --surprises[0] >= 0) D.set(a, it);
        else if (typeof it === "number" && !heldAsInt32(it)) D.set(a, NaN);
        else giveUp();
        continue;
      }
      case K.GetMixedIn: { const all = spreadAs<Lasting<(JS | Empty)[]>>(b), k = Ix.get(c); if (!isInside(k, all.length)) { giveUp(); continue; } const v = all[k]; if (takeNumber(v)) continue; rarely(); if (typeof v === "number") D.set(a, NaN); else giveUp(); continue; }
      case K.GetDoubleIn: { const all = spreadAs<Lasting<number[]>>(b), k = Ix.get(c); if (isInside(k, all.length)) D.set(a, all[k]); else giveUp(); continue; }
      case K.SetDoubleIn: { const all = spreadAs<Lasting<number[]>>(a), k = Ix.get(b); if (isInside(k, all.length)) all[k] = D.get(c); else giveUp(); continue; }
      case K.SetIn: { const all = spreadAs<Lasting<(JS | Empty)[]>>(a), k = Ix.get(b); if (isInside(k, all.length)) all[k] = V.get(c); else giveUp(); continue; }
      case K.SetIntIn: { const all = spreadAs<Lasting<(JS | Empty)[]>>(a), k = Ix.get(b); if (isInside(k, all.length)) all[k] = I.get(c); else giveUp(); continue; }
      case K.SetRealIn: { const all = spreadAs<Lasting<(JS | Empty)[]>>(a), k = Ix.get(b); if (isInside(k, all.length)) all[k] = D.get(c); else giveUp(); continue; }
      case K.SetFractionIn: { const all = spreadAs<Lasting<(JS | Empty)[]>>(a), k = Ix.get(b); if (!(isInside(k, all.length))) giveUp(); else if (far.hasManyDigits(D.get(c))) all[k] = fraction<number>(D.get(c)); else { rarely(); all[k] = D.get(c); if (--surprises[2] < 0) giveUp(); } continue; }
      case K.GetUint8InNear: { const all = spreadAs<Lasting<Uint8Array>>(b); if (isInside(y, all.length)) I.set(a, all[y]); else giveUp(); continue; }
      case K.GetInt32InNear: { const all = spreadAs<Lasting<Uint32Array>>(b); if (isInside(y, all.length)) I.set(a, all[y] | 0); else giveUp(); continue; }
      case K.GetFloat32InNear: { const all = spreadAs<Lasting<Uint32Array>>(b); if (isInside(y, all.length)) D.set(a, floatOf32(all[y])); else giveUp(); continue; }
      case K.GetOdd32InNear: { const all = spreadAs<Lasting<Uint32Array>>(b); if (isInside(y, all.length)) Dx.set(a, +rawOf32(all[y])); else giveUp(); continue; }
      case K.GetFloat64InNear: { const all = spreadAs<Lasting<BigUint64Array>>(b); if (isInside(y, all.length)) D.set(a, floatOf(all[y])); else giveUp(); continue; }
      case K.GetOdd64InNear: { const all = spreadAs<Lasting<BigUint64Array>>(b); if (isInside(y, all.length)) Dx.set(a, rawOf(all[y])); else giveUp(); continue; }
      case K.Set8InNear: { const all = spreadAs<Lasting<Uint8Array>>(a); if (isInside(y, all.length)) all[y] = I.get(c) & 255; else giveUp(); continue; }
      case K.Set32InNear: { const all = spreadAs<Lasting<Uint32Array>>(a); if (isInside(y, all.length)) all[y] = Ix.get(c); else giveUp(); continue; }
      case K.SetFloat32InNear: { const all = spreadAs<Lasting<Uint32Array>>(a); if (isInside(y, all.length)) all[y] = bitsOf32(Math.fround(Dx.get(c))); else giveUp(); continue; }
      case K.SetFloat64InNear: { const all = spreadAs<Lasting<BigUint64Array>>(a); if (isInside(y, all.length)) all[y] = rawBitsOf(Dx.get(c)); else giveUp(); continue; }
      case K.GetInNear: {
        const all = spreadAs<Lasting<(JS | Empty)[]>>(b);
        const v = isInside(y, all.length) ? all[y] : EMPTY;
        if (v !== EMPTY) V.set(a, v);
        else giveUp();
        continue;
      }
      case K.GetIntInNear: {
        const all = spreadAs<Lasting<(JS | Empty)[]>>(b);
        const v = isInside(y, all.length) ? all[y] : EMPTY;
        if (far.isInt(v)) V.set(a, v as JS);
        else giveUp();
        continue;
      }
      case K.GetNumberInNear: {
        const all = spreadAs<Lasting<(JS | Empty)[]>>(b);
        const v = isInside(y, all.length) ? all[y] : EMPTY;
        if (heldAsInt32(v)) D.set(a, v);
        else if ((rarely(), typeof v === "number") && bears(1, x)) D.set(a, v);
        else giveUp();
        continue;
      }
      case K.GetFractionInNear: {
        const all = spreadAs<Lasting<(JS | Empty)[]>>(b);
        if (!(isInside(y, all.length))) { giveUp(); continue; }
        const it = all[y];
        if (takeFraction(it)) continue;
        rarely();
        if (heldAsInt32(it) && bears(0, x)) D.set(a, it);
        else if (typeof it === "number" && !heldAsInt32(it)) D.set(a, NaN);
        else giveUp();
        continue;
      }
      case K.GetMixedInNear: { const all = spreadAs<Lasting<(JS | Empty)[]>>(b); if (!(isInside(y, all.length))) { giveUp(); continue; } const v = all[y]; if (takeNumber(v)) continue; rarely(); if (typeof v === "number") D.set(a, NaN); else giveUp(); continue; }
      case K.GetDoubleInNear: { const all = spreadAs<Lasting<number[]>>(b); if (isInside(y, all.length)) D.set(a, all[y]); else giveUp(); continue; }
      case K.SetDoubleInNear: { const all = spreadAs<Lasting<number[]>>(a); if (isInside(y, all.length)) all[y] = D.get(c); else giveUp(); continue; }
      case K.SetInNear: { const all = spreadAs<Lasting<(JS | Empty)[]>>(a); if (isInside(y, all.length)) all[y] = V.get(c); else giveUp(); continue; }
      case K.SetIntInNear: { const all = spreadAs<Lasting<(JS | Empty)[]>>(a); if (isInside(y, all.length)) all[y] = I.get(c); else giveUp(); continue; }
      case K.SetRealInNear: { const all = spreadAs<Lasting<(JS | Empty)[]>>(a); if (isInside(y, all.length)) all[y] = D.get(c); else giveUp(); continue; }
      case K.SetFractionInNear: { const all = spreadAs<Lasting<(JS | Empty)[]>>(a); if (!(isInside(y, all.length))) giveUp(); else if (far.hasManyDigits(D.get(c))) all[y] = fraction<number>(D.get(c)); else { rarely(); all[y] = D.get(c); if (!bears(2, x)) giveUp(); } continue; }
      case K.IsBareIn: { const all = spreadAs<Lasting<(JS | Empty)[]>>(a), k = Ix.get(b); if (!isInside(k, all.length) || all[k] instanceof JSObject) giveUp(); continue; }
      case K.SetTrueIn: { const all = spreadAs<Lasting<(JS | Empty)[]>>(a), k = Ix.get(b); if (isInside(k, all.length)) all[k] = true; else giveUp(); continue; }
      case K.SetFalseIn: { const all = spreadAs<Lasting<(JS | Empty)[]>>(a), k = Ix.get(b); if (isInside(k, all.length)) all[k] = false; else giveUp(); continue; }
      case K.GetDouble: { const o = N.get(b), k = Ix.get(c); if (isInside(k, o.doubles.length)) D.set(a, o.doubles[k]); else giveUp(); continue; }
      case K.SetDouble: { const o = N.get(a), k = Ix.get(b); if (isInside(k, o.doubles.length)) o.doubles[k] = D.get(c); else giveUp(); continue; }
      case K.LengthOfText: I.set(a, S.get(b).length); continue;
      case K.WholeUnits: {
        const s = S.get(b), it = ifNarrowOnce<Narrow | null>(s, units => units, () => null);
        if (it !== null && it.length === s.length) Y.set(a, it);
        else giveUp();
        continue;
      }
      case K.UnitIn: { const it = Y.get(b), k = Ix.get(c); if (isInside(k, it.length)) I.set(a, it.unit(k)); else giveUp(); continue; }
      case K.UnitsOf: { const it = ifNarrowOnce<Narrow | null>(S.get(b), units => units, () => null); if (it !== null) Y.set(a, it); else giveUp(); continue; }
      case K.PartIn: {
        const s = S.get(b), units = Y.get(c), at = ifNarrow<int>(s, (it, offset) => (it === units ? offset : -1), () => -1);
        if (at >= 0) W.set(a, i64(at) | (i64(s.length) << 32n));
        else giveUp();
        continue;
      }
      case K.UnitInPart: {
        const it = Y.get(b), k = Ix.get(c), part = W.get(d), at = (int(part & 0xffffffffn) + k) >>> 0;
        if (i64(k) < part >> 32n && isInside(at, it.length)) I.set(a, it.unit(at));
        else giveUp();
        continue;
      }
      case K.LengthOfEither: {
        const v = V.get(b);
        if (v instanceof JSArray && !v.sparse) I.set(a, v.elems.length);
        else if (typeof v === "string") I.set(a, v.length);
        else giveUp();
        continue;
      }
      case K.CharCodeAt: { const s = S.get(b), k = Ix.get(c); if (isInside(k, s.length)) I.set(a, narrowUnit(s, k)); else giveUp(); continue; }
      case K.WideCodeAt: { const s = S.get(b), k = Ix.get(c); if (isInside(k, s.length)) I.set(a, wideUnit(s, k)); else giveUp(); continue; }
      case K.EitherCodeAt: { const s = S.get(b), k = Ix.get(c); if (isInside(k, s.length)) I.set(a, eitherUnit(s, k)); else giveUp(); continue; }
      case K.CodePointAt: { const s = S.get(b), k = Ix.get(c); if (k < s.length) I.set(a, s.codePointAt(k)!); else giveUp(); continue; }
      case K.WidePointAt: {
        const s = S.get(b), k = Ix.get(c);
        if (isInside(k, s.length)) {
          const first = wideUnit(s, k), second = isInside(k + 1, s.length) ? wideUnit(s, k + 1) : 0;
          I.set(a, (((first & 0xfc00) ^ 0xd800) | ((second & 0xfc00) ^ 0xdc00)) !== 0 ? first : 0x10000 + ((first & 1023) << 10) + (second & 1023));
        } else giveUp();
        continue;
      }
      case K.CharAt: { const s = S.get(b), k = Ix.get(c); if (isInside(k, s.length)) S.set(a, textOfUnit(narrowUnit(s, k))); else giveUp(); continue; }
      case K.WideCharAt: { const s = S.get(b), k = Ix.get(c); if (isInside(k, s.length)) S.set(a, textOfUnit(wideUnit(s, k))); else giveUp(); continue; }
      case K.CodeOrNaN: {
        const s = S.get(b), k = Ix.get(c);
        if (k < s.length) V.set(a, narrowUnit(s, k));
        else V.set(a, far.seldom(NaN));
        continue;
      }
      case K.CharOrNone: {
        const s = S.get(b), k = Ix.get(c);
        if (k < s.length) V.set(a, textOfUnit(narrowUnit(s, k)));
        else V.set(a, far.seldom(""));
        continue;
      }
      case K.CharOrNothing: {
        const s = S.get(b), k = I.get(c);
        if (k >>> 0 < s.length) V.set(a, textOfUnit(narrowUnit(s, k >>> 0)));
        else V.set(a, far.seldom(undefined));
        continue;
      }
      case K.FromCharCode: S.set(a, textOfUnit(I.get(b) & 0xffff)); continue;
      case K.AddPlain: atLength(); stop(depth, y, z); V.set(a, E.slowAdd(V.get(b), V.get(c))); continue;
      case K.Concat: atLength(); stop(depth, y, z); S.set(a, E.concat(S.get(b), S.get(c))); continue;
      case K.ConcatFew: {
        const it = sumIfFew(S.get(b), S.get(c));
        if (it !== null) S.set(a, it);
        else {
          atLength();
          stop(depth, y, z);
          S.set(a, E.concat(S.get(b), S.get(c)));
        }
        continue;
      }
      case K.ConcatMore: {
        const it = sumIfGrowing(S.get(b), S.get(c));
        if (it !== null) S.set(a, it);
        else {
          atLength();
          stop(depth, y, z);
          S.set(a, E.concat(S.get(b), S.get(c)));
        }
        continue;
      }
      case K.TypeOf: S.set(a, E.typeOf(V.get(b))); continue;
      case K.Pick: I.set(a, far.pick(sewnAs<E.Cases>(x), V.get(b), y, z)); continue;
      case K.NumberOfRow: {
        const all = sewnAs<E.Numbering>(x).of, k = Math.min(Ix.get(b), y);
        I.set(a, isInside(k, all.length) ? all[k] : far.none());
        continue;
      }
      case K.StepName: {
        const it = V.get(b);
        if (!(it instanceof E.NameEnumerator)) giveUp();
        else if (it.isIntact() && it.hasMore()) V.set(a, far.orDone(it.stepOn()));
        else if (it.isIntact() && it.endsHere()) V.set(a, far.seldom(E.TDZ));
        else {
          atLength();
          const v = it.stepAbove();
          if (v === undefined) giveUp();
          else V.set(a, v);
        }
        continue;
      }
      case K.ListingOf: {
        const known = L.get(b).ownShape.summary;
        if (known !== null && E.stillLists(known, L.get(b)) && known.inherited === null) {
          Ls.set(a, known);
          continue;
        }
        atLength();
        const found = E.findNames(L.get(b));
        if (found === null || found.inherited !== null) giveUp();
        else Ls.set(a, found);
        continue;
      }
      case K.FitsListing: if (L.get(b).ownShape !== Ls.get(c).shape) giveUp(); continue;
      case K.CountListed: I.set(a, Ls.get(b).names.length | 0); continue;
      case K.NameAt: V.set(a, Ls.get(b).names[Ix.get(c)] as JS); continue;
      case K.ListedAt: if (L.get(b).ownShape === Ls.get(c).ifData) V.set(a, L.get(b).slots[Ls.get(c).slots[Ix.get(d)]]); else giveUp(); continue;
      case K.IsListed: if (!E.isEnumerated(V.get(a), V.get(b))) giveUp(); continue;
      case K.GetListed: { const o = V.get(b); if (E.isEnumerated(o, V.get(c))) V.set(a, o.slots[E.enumerated.slot]); else giveUp(); continue; }
      case K.IsArray: {
        const o = V.get(b);
        if (o instanceof E.ProxyObject) giveUp();
        else I.set(a, bitOf(o instanceof JSObject ? o instanceof JSArray : far.never()));
        continue;
      }
      case K.IsView: I.set(a, bitOf(V.get(b) instanceof E.BufferView)); continue;
      case K.IsOfSort:
        if (far.isOfNoSort(V.get(b))) I.set(a, 0);
        else atLength(), I.set(a, bitOf(isOfSort(V.get(b), (x - 1) & 255)));
        continue;
      case K.IsDeep: I.set(a, bitOf(depth > E.DEEP)); continue;
      case K.HasOwn: I.set(a, bitOf(E.hasOwnByName(Q.get(b), S.get(c)))); continue;
      case K.Peek: atLength(); V.set(a, E.orUndefined(L.get(b).atHand(x as E.Peek))); continue;
      case K.SetLength: {
        const o = A.get(a), length = Ix.get(b);
        if (!o.sparse && length <= o.elems.length && o.elems.length <= length + 1) {
          if (o.elems.length > length) o.elems.pop();
          continue;
        }
        atLength();
        if (far.canResize(o, length)) far.resize(o, length);
        else giveUp();
        continue;
      }
      case K.CanResize: if (!far.canResize(A.get(a), Ix.get(b))) giveUp(); continue;
      case K.Resize: atLength(); far.resize(A.get(a), Ix.get(b)); continue;
      case K.KeysOf: {
        const o = Q.get(b), it = o.ownShape.summary;
        if (it !== null && it.names.length <= 4 && (o.flags & (O.Exotic | O.Virtual | O.Lazy)) === 0) A.set(a, far.fewOf(it.names, 0, it.names.length));
        else atLength(), A.set(a, keysOf(o));
        continue;
      }
      case K.KeysToRead: {
        const o = Q.get(b), listed = o.ownShape.summary?.listed;
        if (listed != null && listed.ownShape === sewnAs<Shape>(x) && (o.flags & (O.Exotic | O.Virtual | O.Lazy)) === 0) A.set(a, listed);
        else atLength(), A.set(a, keysToRead(o));
        continue;
      }
      case K.HasPrivate: atLength(); I.set(a, bitOf(L.get(b).ownShape.find(sewnAs<E.JSSymbol>(x)) >= 0)); continue;
      case K.FieldsOf: { const it = F.get(b).fields; if (it !== null) F.set(a, it); else giveUp(); continue; }
      case K.CopyOf: atLength(); A.set(a, E.arrayLike(sewnAs<JSArray>(x).elems)); continue;
      case K.JoinTwoLists: { atLength(); const it = E.joinedQuietly(V.get(b), V.get(c), EMPTY); if (it !== null) A.set(a, it); else giveUp(); continue; }
      case K.JoinThreeLists: { atLength(); const it = E.joinedQuietly(V.get(b), V.get(c), V.get(d)); if (it !== null) A.set(a, it); else giveUp(); continue; }
      case K.CopyAll: atLength(); A.set(a, E.withoutHoles(A.get(b))); continue;
      case K.ListOfKeyed: atLength(); A.set(a, far.listOfKeyed(U.get(b), x as E.Gives, y)); continue;
      case K.BeginWith: atLength(); A.set(a, far.begunWith(A.get(b), V.get(c), x)); continue;
      case K.NameOfTwo: {
        const known = far.nameAtHand(S.get(b), S.get(c));
        if (known === null) atLength(), stop(depth, y, z);
        S.set(a, known ?? far.nameOfTwo(S.get(b), S.get(c)));
        continue;
      }
      case K.AtomOf: {
        const s = S.get(b), hash = hashIfKnown(s);
        if (hash >= 0x80000000) { S.set(a, s); continue; }
        rarely();
        if (hash !== 0) S.set(a, E.twinBy(s, hash));
        else atLength(), S.set(a, E.twinOf(s));
        continue;
      }
      case K.BeginsWith: { const s = S.get(b); I.set(a, bitOf(isInside(0, s.length) ? narrowUnit(s, 0) === x : far.never())); continue; }
      case K.EndsIn: { const s = S.get(b), k = (s.length - 1) >>> 0; I.set(a, bitOf(isInside(k, s.length) ? narrowUnit(s, k) === x : far.never())); continue; }
      case K.LastPlaceOf: atLength(); I.set(a, far.lastPlaceOf(S.get(b), x)); continue;
      case K.TextOfFar: atLength(); S.set(a, E.toStr(I.get(b))); continue;
      case K.TextOfInt: {
        const known = far.textAtHand(I.get(b));
        if (known === null) atLength();
        S.set(a, known ?? far.textOfInt(I.get(b)));
        continue;
      }
      case K.PartOf: {
        const all = A.get(b).elems, from = I.get(c) >>> 0, end = Math.min(I.get(d) >>> 0, all.length), count = (end - from) >>> 0;
        if (count <= 4 && from <= end && I.get(d) >= 0) A.set(a, far.fewOf(all, from, count));
        else atLength(), A.set(a, far.partOf(A.get(b), I.get(c), I.get(d)));
        continue;
      }
      case K.KeysOfSet: { atLength(); stop(depth, y, z); const it = E.withRoomFor(U.get(b).size); U.get(b).appendKeys(it, 0); A.set(a, it); continue; }
      case K.Concat3: atLength(); stop(depth, y, z); S.set(a, far.concat3(S.get(b), S.get(c), S.get(d))); continue;
      case K.Concat3Few: {
        const it = sum3IfFew(S.get(b), S.get(c), S.get(d));
        if (it !== null) S.set(a, it);
        else {
          atLength();
          stop(depth, y, z);
          S.set(a, far.concat3(S.get(b), S.get(c), S.get(d)));
        }
        continue;
      }
      case K.HasHalvesAt: {
        const w = sewnAs<Narrow>(x), isSame = (s: Narrow, i: u32): boolean => ((s.half(i) ^ w.half(0)) | (s.half(i + y - 2) ^ w.half(y - 2))) === 0;
        I.set(a, bitOf(far.hasAt(S.get(b), I.get(c), w, y, 2, isSame)));
        continue;
      }
      case K.HasWordsAt: {
        const w = sewnAs<Narrow>(x), isSame = (s: Narrow, i: u32): boolean => ((s.word(i) ^ w.word(0)) | (s.word(i + y - 4) ^ w.word(y - 4))) === 0;
        I.set(a, bitOf(far.hasAt(S.get(b), I.get(c), w, y, 4, isSame)));
        continue;
      }
      case K.HasEightsAt: {
        const w = sewnAs<Narrow>(x), isSame = (s: Narrow, i: u32): boolean => ((s.eight(i) ^ w.eight(0)) | (s.eight(i + y - 8) ^ w.eight(y - 8))) === 0n;
        I.set(a, bitOf(far.hasAt(S.get(b), I.get(c), w, y, 8, isSame)));
        continue;
      }
      case K.EntryFrom: {
        const all = U.get(b).entries, k = Ix.get(c);
        if (k >= all.length) I.set(a, far.none());
        else if (all[k].key !== EMPTY) I.set(a, k | 0);
        else {
          atLength();
          I.set(a, U.get(b).nextFrom(k));
        }
        continue;
      }
      case K.NewTyped: atLength(); T.set(a, E.newTypedArray(x as E.Elem, realm.typedShapes[x], I.get(b) & 1023)); continue;
      case K.HasNamed: { const has = E.hasByName(Q.get(b), S.get(c)); if (has >= 0) I.set(a, has); else giveUp(); continue; }
      case K.HasAmong: {
        const v = V.get(b), known = v instanceof Loose ? E.hasAmongMany(v, sewnAs<JS>(x), y, false) : -1;
        if (known < 0) atLength();
        const has = known >= 0 ? known : E.hasQuietly(v, sewnAs<JS>(x) as E.Name, false);
        if (has >= 0) I.set(a, has);
        else giveUp();
        continue;
      }
      case K.HasOwnAmong: {
        const v = V.get(b), known = v instanceof Loose ? E.hasAmongMany(v, sewnAs<JS>(x), y, true) : -1;
        if (known < 0) atLength();
        const has = known >= 0 ? known : E.hasQuietly(v, sewnAs<JS>(x) as E.Name, true);
        if (has >= 0) I.set(a, has);
        else giveUp();
        continue;
      }
      case K.StartOf: {
        const v = V.get(b);
        if (v instanceof JSObject) V.set(a, v);
        else if (typeof v === "string") V.set(a, realm.stringProto);
        else if (typeof v === "number") V.set(a, realm.numberProto);
        else atLength(), V.set(a, E.protoOfPrimitive(v) ?? realm.objectProto);
        continue;
      }
      case K.ProtoOfAny: {
        const v = V.get(b);
        if (v instanceof Loose && (v.flags & O.Exotic) === 0 && !E.isGenerator(v)) V.set(a, v.ownShape.proto);
        else if (typeof v === "string" && x !== 0) V.set(a, realm.stringProto);
        else if (typeof v === "number" && x !== 0) V.set(a, realm.numberProto);
        else {
          atLength();
          const it = far.protoQuietly(v, x !== 0);
          if (it !== EMPTY) V.set(a, it);
          else giveUp();
        }
        continue;
      }
      case K.ShapeOrNone: { const o = V.get(b); H.set(a, o instanceof JSObject ? o.shape : E.OF_PRIMITIVES); continue; }
      case K.PartOfAccessor: { const f = E.partOfAccessor(V.get(b), x !== 0); if (f instanceof Closure) F.set(a, f); else giveUp(); continue; }
      case K.HandlerOf: { const o = V.get(b); if (o instanceof E.ProxyObject && o.handler !== null) V.set(a, o.handler); else giveUp(); continue; }
      case K.TrapAtHand: { const o = V.get(b); V.set(a, o instanceof E.ProxyObject ? o.trapAtHand(false) : far.seldom(undefined)); continue; }
      case K.TargetOf: { const o = V.get(b); if (o instanceof E.ProxyObject) V.set(a, o.target); else giveUp(); continue; }
      case K.IsPliable: { const o = V.get(a); if (!(o instanceof Loose && E.isPliable(o) && (o.flags & O.Extensible) !== 0)) giveUp(); continue; }
      case K.Sprung: {
        const v = V.get(b), o = V.get(c);
        if ((x === Outcome.Got || v === true) && o instanceof Loose && E.isPliable(o)) V.set(a, v);
        else if (x === Outcome.Got && o instanceof JSArray && !o.sparse && !o.ownShape.hasFixed) V.set(a, v);
        else {
          atLength();
          stop(depth, y, z);
          V.set(a, sprung(x, v, o, V.get(d), x >= Outcome.Stored ? R.get(0) : undefined));
        }
        continue;
      }
      case K.ProtoOf: { const o = V.get(b); if (o instanceof Loose && (o.flags & O.Exotic) === 0 && !E.isGenerator(o)) V.set(a, o.ownShape.proto); else giveUp(); continue; }
      case K.IsNotANumber: { const v = V.get(b); I.set(a, bitOf(typeof v === "number" ? v !== v : far.never())); continue; }
      case K.IsFiniteNumber: { const v = V.get(b); I.set(a, bitOf(typeof v === "number" ? v - v === 0 : far.never())); continue; }
      case K.IsWholeNumber: { const v = V.get(b); I.set(a, bitOf(heldAsInt32(v) || (typeof v === "number" ? Math.trunc(v) - v === 0 : far.never()))); continue; }
      case K.IsSafeNumber: { const v = V.get(b); I.set(a, bitOf(typeof v === "number" ? Math.trunc(v) === v && (Math.abs(v) <= 9007199254740991 || far.never()) : far.never())); continue; }
      case K.WeakLookUp: { const o = V.get(b); if (o instanceof JSWeakMap) V.set(a, E.orUndefined(o.table.lookUp(V.get(c)))); else giveUp(); continue; }
      case K.WeakPlace: { const o = V.get(b); if (o instanceof JSWeakMap) I.set(a, o.table.numberFor(V.get(c)) | 0); else giveUp(); continue; }
      case K.WeakAt: { const o = V.get(b); V.set(a, o instanceof JSWeakMap ? E.orUndefined(o.table.valueAt(I.get(d), V.get(c))) : (rarely(), undefined)); continue; }
      case K.WeakPut: {
        const o = V.get(a);
        if (!(o instanceof JSWeakMap) || o.table.setAt(I.get(d), L.get(b), V.get(c))) continue;
        atLength();
        stop(depth, y, z);
        o.table.set(L.get(b), V.get(c));
        continue;
      }
      case K.HasNoSymbols:
        if (E.isSeenWithoutSymbols(Q.get(a))) continue;
        atLength();
        if (E.summaryOf(Q.get(a))?.hasSymbols !== false) giveUp();
        continue;
      case K.WeakSetHas: { const o = V.get(b); if (o instanceof JSWeakSet) I.set(a, bitOf(o.table.contains(V.get(c)))); else giveUp(); continue; }
      case K.OrderOfUnits: atLength(); I.set(a, orderOfTexts(S.get(b), S.get(c)) | 0); continue;
      case K.OrderOfBigs: atLength(); I.set(a, far.orderOfBigs(V.get(b), V.get(c))); continue;
      case K.SignOfBig: { const v = V.get(b); I.set(a, v instanceof E.JSBigInt && v.size !== 0 ? 1 - 2 * (v.sign & 1) : (rarely(), 0)); continue; }
      case K.RealOfBig: { atLength(); const v = V.get(b); D.set(a, v instanceof E.JSBigInt ? v.toNumber() : 0); continue; }
      case K.OfBigs: atLength(); stop(depth, y, z); V.set(a, far.ofBigs(x, V.get(b), V.get(c))); continue;
      case K.IsBare: { const o = V.get(b); I.set(a, bitOf(o instanceof JSObject ? E.isBare(o) : far.never())); continue; }
      case K.IsClosed: {
        const o = V.get(b);
        if (o instanceof Loose && (o.flags & (O.Extensible | O.Exotic)) === O.Extensible) I.set(a, 0);
        else if ((atLength(), o instanceof JSObject && !E.isOrdinary(o) && !E.isFrozenArray(o))) giveUp();
        else I.set(a, bitOf(o instanceof JSObject ? isClosed(o, x & 255) : x !== 0));
        continue;
      }
      case K.IsPlainObject: I.set(a, bitOf(E.isOrdinary(V.get(b)))); continue;
      case K.IsKeyed: I.set(a, bitOf(V.get(b) instanceof E.Collection)); continue;
      case K.HasEntry: { const it = V.get(b); I.set(a, bitOf(it instanceof E.CollectionIterator ? it.stepEntry().first !== EMPTY : far.never())); continue; }
      case K.LastKey: { const it = V.get(b); if (it instanceof E.CollectionIterator) V.set(a, it.lastKey()); else V.set(a, far.seldom(undefined)); continue; }
      case K.LastValue: { const it = V.get(b); if (it instanceof E.CollectionIterator) V.set(a, it.lastValue()); else V.set(a, far.seldom(undefined)); continue; }
      case K.CanGrow: if (A.get(a).sparse || A.get(a).elems.length >= 0xffff00) giveUp(); continue;
      case K.IsNoTable: if ((A.get(a).flags & O.Asked) !== 0) giveUp(); continue;
      case K.Order: atLength(); I.set(a, orderOf(S.get(b), S.get(c))); continue;
      case K.GetGroup: {
        const o = A.get(b), k = Ix.get(c);
        const v = isInside(k, o.elems.length) ? o.elems[k] : EMPTY;
        if (v !== EMPTY) {
          V.set(a, v);
          continue;
        }
        const few = o instanceof E.MatchArray && o.hasGroup(k) ? o.groupIfFew(k) : null;
        if (few !== null) {
          V.set(a, few);
          continue;
        }
        atLength();
        if (o instanceof E.MatchArray && o.hasGroup(k)) V.set(a, far.groupOf(o, k));
        else if (k <= 0x7fffffff && !o.sparse) V.set(a, undefined);
        else giveUp();
        continue;
      }
      case K.LengthOfMatch: {
        const o = A.get(b);
        if (!o.sparse) I.set(a, o.elems.length);
        else if (o instanceof E.MatchArray && o.hasGroup(0)) I.set(a, o.sparseLength & 0xffff);
        else giveUp();
        continue;
      }
      case K.TextOrNone: { const v = V.get(b); S.set(a, typeof v === "string" ? v : sewnAs<string>(x)); continue; }
      case K.IsPattern: { const o = V.get(a); if (!(o instanceof E.RegExpObject && heldAsInt32(o.slots[0]))) giveUp(); continue; }
      case K.IsListedWord: {
        const o = V.get(b);
        if (o instanceof E.RegExpObject && E.cannotMatch(o.pattern, S.get(c))) I.set(a, 0);
        else {
          stop(depth, y, z);
          I.set(a, bitOf(far.matches(o, S.get(c))));
        }
        continue;
      }
      case K.Matches: atLength(); stop(depth, y, z); I.set(a, bitOf(far.matches(V.get(b), S.get(c)))); continue;
      case K.LookInTable: { const o = V.get(b); I.set(a, o instanceof E.RegExpObject ? E.verdictOn(o.pattern.table, S.get(c)) : (rarely(), E.Verdict.Nothing)); continue; }
      case K.NoteItsPattern: { const o = V.get(b); if (I.get(a) === E.Verdict.Yes && o instanceof E.RegExpObject && realm.regexp.lastPattern !== o.pattern) realm.regexp.lastPattern = o.pattern; continue; }
      case K.MatchesAsTold: {
        const last = realm.regexp;
        if (I.get(d) === E.Verdict.No) I.set(a, 0);
        else if (I.get(d) === E.Verdict.Yes && last.input === null) {
          last.lastSubject = S.get(c);
          last.lastStart = E.THE_FIRST;
          I.set(a, 1);
        } else {
          atLength();
          stop(depth, y, z);
          I.set(a, bitOf(far.matches(V.get(b), S.get(c))));
        }
        continue;
      }
      case K.HasPattern: { const o = V.get(a); if (!(o instanceof E.RegExpObject && o.pattern === sewnAs<E.Pattern>(x))) giveUp(); continue; }
      case K.FewUnits: {
        const s = S.get(b), it = ifNarrowOnce<Narrow | null>(s, units => units, () => null);
        if (it !== null && it.length === s.length && it.length <= 64) Y.set(a, it);
        else giveUp();
        continue;
      }
      case K.UnitsToEnd: {
        const s = S.get(b), it = ifNarrowOnce<Narrow | null>(s, (units, at) => (at + s.length === units.length ? units : null), () => null);
        if (it !== null) Y.set(a, it);
        else giveUp();
        continue;
      }
      case K.CountOfUnits: I.set(a, Y.get(b).length | 0); continue;
      case K.PastAnyRun: I.set(a, far.pastRun(Y.get(b), Ix.get(c), sewnAs<Narrow>(x), y)); continue;
      case K.PastTwo: {
        const s = Y.get(b), table = sewnAs<Narrow>(x), k = Ix.get(c);
        check(table.length >= 256);
        I.set(a, k + 2 > s.length ? far.none() : (table.unit(s.unit(k)) & table.unit(s.unit(k + 1))) !== 0 ? (k + 2) | 0 : -1);
        continue;
      }
      case K.Before: {
        const s = Y.get(b), table = sewnAs<Narrow>(x), k = Ix.get(c);
        check(table.length >= 256);
        I.set(a, (k >= s.length ? (rarely(), k === s.length && y !== 0) : table.unit(s.unit(k)) !== 0) ? k | 0 : -1);
        continue;
      }
      case K.EndOfRun: I.set(a, far.endOfRun(Y.get(b), Ix.get(c), Y.get(b).length, sewnAs<Narrow>(x))); continue;
      case K.EndOfSome: I.set(a, far.endOfRun(Y.get(b), Ix.get(c), Math.min(Y.get(b).length, Ix.get(c) + y), sewnAs<Narrow>(x))); continue;
      case K.EndIfNear: {
        const s = Y.get(b), from = Ix.get(c);
        I.set(a, far.endOfRun(s, from, s.length - from > y ? 0 : s.length, sewnAs<Narrow>(x)));
        continue;
      }
      case K.EndOfEscaped: I.set(a, far.endOfEscaped(Y.get(b), Ix.get(c), sewnAs<Narrow>(x))); continue;
      case K.UntilEither: {
        const s = Y.get(b), near = Math.min(s.length, Ix.get(c) + z), k = far.untilEither(s, Ix.get(c), near, x, y);
        if (k !== near || near === s.length) I.set(a, k | 0);
        else atLength(), I.set(a, findEither(s, k, s.length, ((x << 16) | 255) >>> 0, ((y << 16) | 255) >>> 0) | 0);
        continue;
      }
      case K.BackOverRun: I.set(a, far.backOverRun(Y.get(b), Ix.get(c), sewnAs<Narrow>(x))); continue;
      case K.WaysAt: {
        const table = sewnAs<Narrow>(x);
        check(table.length >= 256);
        I.set(a, Ix.get(c) >= Y.get(b).length ? (rarely(), 0) : table.unit(Y.get(b).unit(Ix.get(c))));
        continue;
      }
      case K.NoteMatch: remember(sewnAs<E.Pattern>(x), S.get(a), Ix.get(b)); continue;
      case K.Seek: atLength(); stop(depth, y, z); I.set(a, far.sought(V.get(b), S.get(c))); continue;
      case K.SeekFrom: atLength(); stop(depth, y, z); I.set(a, far.soughtFrom(sewnAs<E.Pattern>(x), S.get(b), Ix.get(c))); continue;
      case K.PatternOf: { const o = V.get(b); if (o instanceof E.RegExpObject) V.set(a, o.pattern); else giveUp(); continue; }
      case K.IsForOne: { const o = V.get(a); if (!(o instanceof E.RegExpObject) || o.pattern.has(E.Flag.Global)) giveUp(); continue; }
      case K.LastStart: I.set(a, realm.regexp.lastStart | 0); continue;
      case K.Place: { const at = E.registers[x]; I.set(a, at === E.UNSET ? -1 : (at - E.registers[0] + I.get(b)) | 0); continue; }
      case K.PlaceIfAny: {
        const at = E.registers[x], it = V.get(c);
        I.set(a, at === E.UNSET || !(it instanceof E.Pattern) || x >= 2 * it.groups ? -1 : (at - E.registers[0] + I.get(b)) | 0);
        continue;
      }
      case K.OffsetOf: I.set(a, ifNarrowOnce<i32>(S.get(b), (units, at) => at | 0, () => (atLength(), offsetOf(S.get(b))))); continue;
      case K.SetPlace: E.registers[x] = I.get(a) < 0 ? E.UNSET : (I.get(a) + I.get(b)) >>> 0; continue;
      case K.PatternFor: atLength(); stop(depth, y, z); V.set(a, E.patternOf(S.get(b), S.get(c))); continue;
      case K.NewPatternBy: L.set(a, new E.RegExpObject(realm.regexp.shape, 1, V.get(b) as E.Pattern, realm)); continue;
      case K.MatchFound: atLength(); L.set(a, far.matchFound(S.get(b), V.get(c))); continue;
      case K.PastUnit: { const k = Ix.get(c); I.set(a, k >= Y.get(b).length ? far.none() : Y.get(b).unit(k) === x ? (k + 1) | 0 : -1); continue; }
      case K.PastHalves: {
        const w = sewnAs<Narrow>(x), isSame = (s: Narrow, i: u32): boolean => ((s.half(i) ^ w.half(0)) | (s.half(i + y - 2) ^ w.half(y - 2))) === 0;
        I.set(a, far.pastText(Y.get(b), I.get(c), w, y, 2, isSame));
        continue;
      }
      case K.PastWords: {
        const w = sewnAs<Narrow>(x), isSame = (s: Narrow, i: u32): boolean => ((s.word(i) ^ w.word(0)) | (s.word(i + y - 4) ^ w.word(y - 4))) === 0;
        I.set(a, far.pastText(Y.get(b), I.get(c), w, y, 4, isSame));
        continue;
      }
      case K.PastEights: {
        const w = sewnAs<Narrow>(x), isSame = (s: Narrow, i: u32): boolean => ((s.eight(i) ^ w.eight(0)) | (s.eight(i + y - 8) ^ w.eight(y - 8))) === 0n;
        I.set(a, far.pastText(Y.get(b), I.get(c), w, y, 8, isSame));
        continue;
      }
      case K.PastOne: {
        const table = sewnAs<Narrow>(x), k = Ix.get(c);
        check(table.length >= 256);
        I.set(a, k >= Y.get(b).length ? far.none() : table.unit(Y.get(b).unit(k)) !== 0 ? (k + 1) | 0 : -1);
        continue;
      }
      case K.PastRun: I.set(a, far.pastSome(Y.get(b), I.get(c), sewnAs<Narrow>(x), y, 0xffff)); continue;
      case K.PastSome: I.set(a, far.pastSome(Y.get(b), I.get(c), sewnAs<Narrow>(x), y, z)); continue;
      case K.PastAll: I.set(a, I.get(c) === Y.get(b).length ? I.get(c) : -1); continue;
      case K.NotePattern:
        if (I.get(a) < 0) { rarely(); continue; }
        if (realm.regexp.input === null) {
          realm.regexp.lastPattern = sewnAs<E.Pattern>(x);
          continue;
        }
        atLength();
        realm.regexp.input = null;
        realm.regexp.lastPattern = sewnAs<E.Pattern>(x);
        continue;
      case K.NoteSubject:
        if (I.get(c) >= 0) {
          realm.regexp.lastSubject = S.get(b);
          realm.regexp.lastStart = -x >>> 0;
        } else rarely();
        I.set(a, bitOf(I.get(c) >= 0));
        continue;
      case K.AsMap: { const o = V.get(b); if (o instanceof E.JSMap) U.set(a, o); else giveUp(); continue; }
      case K.AsSet: { const o = V.get(b); if (o instanceof E.JSSet) U.set(a, o); else giveUp(); continue; }
      case K.AsOwnTable: { const o = U.get(b); if (!E.isMirror(o)) U.set(a, o); else giveUp(); continue; }
      case K.ReadFacet: { atLength(); const it = V.get(b), v = it instanceof E.Facet ? it.mould.read(V.get(c), it.at) : EMPTY; if (v !== EMPTY) V.set(a, v); else giveUp(); continue; }
      case K.ReadSpot: { const it = sewnAs<Spot>(x), o = V.get(b); if (it.isIn(o)) D.set(a, it.read(o)); else giveUp(); continue; }
      case K.WriteSpot: { const it = sewnAs<Spot>(x), o = V.get(a); if (it.isIn(o)) it.write(o, D.get(b)); else giveUp(); continue; }
      case K.GetNative: {
        const o = A.get(b), k = Ix.get(c);
        if (isInside(k, o.elems.length)) { const v = o.elems[k]; if (v !== EMPTY) V.set(a, v); else giveUp(); continue; }
        atLength(); const v = E.loadedItem(o, k); if (v !== EMPTY) V.set(a, v); else giveUp(); continue;
      }
      case K.LengthOfNative: {
        const o = A.get(b);
        if (!o.sparse) { I.set(a, o.elems.length); continue; }
        atLength(); if (o.isNative) I.set(a, E.lengthOfNative(o) & 0x7fffffff); else giveUp(); continue;
      }
      case K.SizeOf: I.set(a, U.get(b).size | 0); continue;
      case K.PlaceOfInt: I.set(a, U.get(b).placeOfWord(Ix.get(c) | 0, Ix.get(c)) | 0); continue;
      case K.PlaceOfObject:
        if (U.get(b).hasBuckets) { I.set(a, U.get(b).placeOfWord(L.get(c), placeOf(L.get(c))) | 0); continue; }
        atLength();
        I.set(a, U.get(b).placeOf(L.get(c)) | 0);
        continue;
      case K.PlaceOfFraction: { const v = V.get(c); I.set(a, typeof v === "number" && !isInt32(v) && Math.abs(v) > 0 ? U.get(b).placeOfWord(v, identityHash(+v)) | 0 : far.none()); continue; }
      case K.PlaceOfText: I.set(a, U.get(b).placeOfText(S.get(c)) | 0); continue;
      case K.PlaceOfEqual: atLength(); I.set(a, U.get(b).placeOfEqual(S.get(c)) | 0); continue;
      case K.PlaceOfKey: atLength(); I.set(a, U.get(b).placeOf(V.get(c)) | 0); continue;
      case K.PutNew: atLength(); stop(depth, y, z); I.set(a, U.get(b).putIn(V.get(c), V.get(d), 0) | 0); continue;
      case K.PutIn: atLength(); stop(depth, y, z); I.set(a, U.get(b).putIn(V.get(c), V.get(d), -1) | 0); continue;
      case K.ValueIn: {
        const all = U.get(b).entries, k = Ix.get(c);
        if (isInside(k, all.length)) V.set(a, all[k].value);
        else rarely(), V.set(a, undefined);
        continue;
      }
      case K.SetValueIn: { const all = U.get(a).entries, k = Ix.get(b); if (isInside(k, all.length)) all[k].value = V.get(c); else rarely(); continue; }
      case K.TakeOut: atLength(); I.set(a, bitOf(U.get(b).take(V.get(c)))); continue;
      case K.Fulfilled: { const it = new E.JSPromise(realm.promiseShape); it.state = E.State.Fulfilled; it.value = V.get(b); V.set(a, it); continue; }
      case K.TimeOf: { const o = V.get(b); if (o instanceof DateObject) D.set(a, o.time); else giveUp(); continue; }
      case K.SetTime: { const o = V.get(b); if (o instanceof DateObject) D.set(a, o.moveTo(timeClip(D.get(c)))); else giveUp(); continue; }
      case K.NewDate: L.set(a, new DateObject(sewnAs<Shape>(x), timeClip(D.get(b)))); continue;
      case K.DayOf: { const o = V.get(b); if (o instanceof DateObject && o.hasParts(x === 0)) I.set(a, o.day); else giveUp(); continue; }
      case K.ClockOf: { const o = V.get(b); if (o instanceof DateObject && o.hasParts(x === 0)) I.set(a, o.clock); else giveUp(); continue; }
      case K.AtomicLoad: { const all = B.get(b).bytes, at = (Ix.get(c)) * 4; if (at + 4 <= all.length) I.set(a, signed(atomicLoad(all, at, 2))); else giveUp(); continue; }
      case K.AtomicExchange: atLength(); I.set(a, signed(atomicExchange(B.get(b).bytes, (Ix.get(c)) * 4, 2, u64(Ix.get(d))))); continue;
      case K.AtomicAdd: atLength(); I.set(a, signed(atomicAdd(B.get(b).bytes, (Ix.get(c)) * 4, 2, u64(Ix.get(d))))); continue;
      case K.WholeInt8: { const o = V.get(b); if (o instanceof E.Int8Elements) B.set(a, o.whole); else giveUp(); continue; }
      case K.WholeUint8: { const o = V.get(b); if (o instanceof E.Uint8Elements) B.set(a, o.whole); else giveUp(); continue; }
      case K.WholeClamped: { const o = V.get(b); if (o instanceof E.ClampedElements) B.set(a, o.whole); else giveUp(); continue; }
      case K.WholeInt16: { const o = V.get(b); if (o instanceof E.Int16Elements) B.set(a, o.whole); else giveUp(); continue; }
      case K.WholeUint16: { const o = V.get(b); if (o instanceof E.Uint16Elements) B.set(a, o.whole); else giveUp(); continue; }
      case K.WholeInt32: { const o = V.get(b); if (o instanceof E.Int32Elements) B.set(a, o.whole); else giveUp(); continue; }
      case K.WholeUint32: { const o = V.get(b); if (o instanceof E.Uint32Elements) B.set(a, o.whole); else giveUp(); continue; }
      case K.WholeFloat32: { const o = V.get(b); if (o instanceof E.Float32Elements) B.set(a, o.whole); else giveUp(); continue; }
      case K.WholeFloat64: { const o = V.get(b); if (o instanceof E.Float64Elements) B.set(a, o.whole); else giveUp(); continue; }
      case K.GetInt8: { const all = B.get(b).bytes, at = Ix.get(c); if (at < all.length) I.set(a, (all[at] << 24) >> 24); else giveUp(); continue; }
      case K.GetUint8: { const all = B.get(b).bytes, at = Ix.get(c); if (at < all.length) I.set(a, all[at]); else giveUp(); continue; }
      case K.GetInt16: { const all = B.get(b).bytes, at = (Ix.get(c)) * 2; if (at + 2 <= all.length) I.set(a, (load16(all, at) << 16) >> 16); else giveUp(); continue; }
      case K.GetUint16: { const all = B.get(b).bytes, at = (Ix.get(c)) * 2; if (at + 2 <= all.length) I.set(a, load16(all, at)); else giveUp(); continue; }
      case K.GetInt32: { const all = B.get(b).bytes, at = (Ix.get(c)) * 4; if (at + 4 <= all.length) I.set(a, load32(all, at) | 0); else giveUp(); continue; }
      case K.GetFloat32: { const all = B.get(b).bytes, at = (Ix.get(c)) * 4; if (at + 4 <= all.length) D.set(a, floatOf32(load32(all, at))); else giveUp(); continue; }
      case K.GetOdd32: { const all = B.get(b).bytes, at = (Ix.get(c)) * 4; if (at + 4 <= all.length) Dx.set(a, +rawOf32(load32(all, at))); else giveUp(); continue; }
      case K.GetFloat64: { const all = B.get(b).bytes, at = (Ix.get(c)) * 8; if (at + 8 <= all.length) D.set(a, floatOf(load64(all, at))); else giveUp(); continue; }
      case K.GetOdd64: { const all = B.get(b).bytes, at = (Ix.get(c)) * 8; if (at + 8 <= all.length) Dx.set(a, rawOf(load64(all, at))); else giveUp(); continue; }
      case K.Set8: { const all = B.get(a).bytes, at = Ix.get(b); if (at < all.length) all[at] = I.get(c) & 255; else giveUp(); continue; }
      case K.SetClamped: { const all = B.get(a).bytes, at = Ix.get(b); if (at < all.length) all[at] = Math.min(Math.max(I.get(c), 0), 255); else giveUp(); continue; }
      case K.Set16: { const all = B.get(a).bytes, at = (Ix.get(b)) * 2; if (at + 2 <= all.length) store16(all, at, I.get(c) & 0xffff); else giveUp(); continue; }
      case K.Set32: { const all = B.get(a).bytes, at = (Ix.get(b)) * 4; if (at + 4 <= all.length) store32(all, at, Ix.get(c)); else giveUp(); continue; }
      case K.SetFloat32: { const all = B.get(a).bytes, at = (Ix.get(b)) * 4; if (at + 4 <= all.length) store32(all, at, bitsOf32(Math.fround(Dx.get(c)))); else giveUp(); continue; }
      case K.SetFloat64: { const all = B.get(a).bytes, at = (Ix.get(b)) * 8; if (at + 8 <= all.length) store64(all, at, rawBitsOf(Dx.get(c))); else giveUp(); continue; }
      case K.GetInt8Near: { const all = B.get(b).bytes, at = x; if (at < all.length) I.set(a, (all[at] << 24) >> 24); else giveUp(); continue; }
      case K.GetUint8Near: { const all = B.get(b).bytes, at = x; if (at < all.length) I.set(a, all[at]); else giveUp(); continue; }
      case K.GetInt16Near: { const all = B.get(b).bytes, at = x * 2; if (at + 2 <= all.length) I.set(a, (load16(all, at) << 16) >> 16); else giveUp(); continue; }
      case K.GetUint16Near: { const all = B.get(b).bytes, at = x * 2; if (at + 2 <= all.length) I.set(a, load16(all, at)); else giveUp(); continue; }
      case K.GetInt32Near: { const all = B.get(b).bytes, at = x * 4; if (at + 4 <= all.length) I.set(a, load32(all, at) | 0); else giveUp(); continue; }
      case K.GetFloat32Near: { const all = B.get(b).bytes, at = x * 4; if (at + 4 <= all.length) D.set(a, floatOf32(load32(all, at))); else giveUp(); continue; }
      case K.GetOdd32Near: { const all = B.get(b).bytes, at = x * 4; if (at + 4 <= all.length) Dx.set(a, +rawOf32(load32(all, at))); else giveUp(); continue; }
      case K.GetFloat64Near: { const all = B.get(b).bytes, at = x * 8; if (at + 8 <= all.length) D.set(a, floatOf(load64(all, at))); else giveUp(); continue; }
      case K.GetOdd64Near: { const all = B.get(b).bytes, at = x * 8; if (at + 8 <= all.length) Dx.set(a, rawOf(load64(all, at))); else giveUp(); continue; }
      case K.Set8Near: { const all = B.get(a).bytes, at = x; if (at < all.length) all[at] = I.get(b) & 255; else giveUp(); continue; }
      case K.Set16Near: { const all = B.get(a).bytes, at = x * 2; if (at + 2 <= all.length) store16(all, at, I.get(b) & 0xffff); else giveUp(); continue; }
      case K.Set32Near: { const all = B.get(a).bytes, at = x * 4; if (at + 4 <= all.length) store32(all, at, Ix.get(b)); else giveUp(); continue; }
      case K.SetFloat32Near: { const all = B.get(a).bytes, at = x * 4; if (at + 4 <= all.length) store32(all, at, bitsOf32(Math.fround(Dx.get(b)))); else giveUp(); continue; }
      case K.SetFloat64Near: { const all = B.get(a).bytes, at = x * 8; if (at + 8 <= all.length) store64(all, at, rawBitsOf(Dx.get(b))); else giveUp(); continue; }
      case K.LengthOfTyped: { const o = T.get(b); if (o.quick > 0 && o.quick <= E.MOST_QUICK && !o.block.isDetached) I.set(a, o.quick); else giveUp(); continue; }
      case K.BytesInView: { const o = T.get(b); if (o.quick > 0 && o.quickEnd <= E.MOST_QUICK && !o.block.isDetached) I.set(a, (o.quickEnd - o.offset) | 0); else giveUp(); continue; }
      case K.OffsetOfView: { const o = T.get(b); if (o.quick > 0 && o.offset <= E.MOST_QUICK && !o.block.isDetached) I.set(a, o.offset); else giveUp(); continue; }
      case K.BlockOf: if (T.get(b).kind === x) B.set(a, T.get(b).block); else giveUp(); continue;
      case K.PlaceIn: { const o = T.get(b), k = I.get(c); if (isInside(k, o.quick)) I.set(a, ((o.offset >>> x) + k) | 0); else giveUp(); continue; }
      case K.StartOfPart: I.set(a, (T.get(b).offset >>> x) | 0); continue;
      case K.SizeOfPart: I.set(a, Math.max(T.get(b).quick - x, 0) | 0); continue;
      case K.RoomIn: { const o = T.get(b), at = o.offset + (Ix.get(c)); if (at + x <= o.quickEnd && at <= 0xffffffff) I.set(a, at | 0); else giveUp(); continue; }
      case K.BoundAt: {
        const f = V.get(b);
        if (!(f instanceof E.BoundFunction) || x > f.bound.length) giveUp();
        else if (x === 0) V.set(a, f.self);
        else V.set(a, f.bound[x - 1]);
        continue;
      }
      case K.BoundTo: { const f = V.get(b); if (f instanceof E.BoundFunction) V.set(a, f.target); else giveUp(); continue; }
      case K.BlockOfView: { const o = V.get(b); if (o instanceof DataViewObject) B.set(a, o.block); else giveUp(); continue; }
      case K.RoomInView: {
        const o = V.get(b), k = Ix.get(c);
        if (o instanceof DataViewObject && k + x <= o.quick && o.offset + k <= 0xffffffff) I.set(a, (o.offset + k) | 0);
        else giveUp();
        continue;
      }
      case K.Peek16: { const all = B.get(b).bytes, at = Ix.get(c); if (at + 2 <= all.length) I.set(a, load16(all, at)); else giveUp(); continue; }
      case K.Peek32: { const all = B.get(b).bytes, at = Ix.get(c); if (at + 4 <= all.length) I.set(a, load32(all, at) | 0); else giveUp(); continue; }
      case K.PeekFloat32: { const all = B.get(b).bytes, at = Ix.get(c); if (at + 4 <= all.length) D.set(a, floatOf32(load32(all, at))); else giveUp(); continue; }
      case K.PeekFloat64: { const all = B.get(b).bytes, at = Ix.get(c); if (at + 8 <= all.length) D.set(a, floatOf(load64(all, at))); else giveUp(); continue; }
      case K.PeekBig: { const all = B.get(b).bytes, at = Ix.get(c); if (at + 8 <= all.length) V.set(a, far.bigOf(turned64(load64(all, at), x), y)); else giveUp(); continue; }
      case K.PokeBig: {
        const all = B.get(a).bytes, at = Ix.get(b), v = V.get(c);
        if (at + 8 <= all.length && v instanceof E.JSBigInt && (y === 0 || v.fits64(y === 1))) store64(all, at, turned64(v.low64(), x));
        else giveUp();
        continue;
      }
      case K.Poke16: { const all = B.get(a).bytes, at = Ix.get(b); if (at + 2 <= all.length) store16(all, at, I.get(c) & 0xffff); else giveUp(); continue; }
      case K.Poke32: { const all = B.get(a).bytes, at = Ix.get(b); if (at + 4 <= all.length) store32(all, at, Ix.get(c)); else giveUp(); continue; }
      case K.PokeFloat32: { const all = B.get(a).bytes, at = Ix.get(b); if (at + 4 <= all.length) store32(all, at, bitsOf32(Math.fround(Dx.get(c)))); else giveUp(); continue; }
      case K.PokeFloat64: { const all = B.get(a).bytes, at = Ix.get(b); if (at + 8 <= all.length) store64(all, at, rawBitsOf(Dx.get(c))); else giveUp(); continue; }
      case K.Swap32: I.set(a, swap32(Ix.get(b)) | 0); continue;
      case K.GetGiven: V.set(a, stack[(I.get(b) + I.get(c)) >>> 0]); continue;
      case K.GivenOrNothing: if (Ix.get(c) < Ix.get(d)) V.set(a, stack[(I.get(b) + Ix.get(c)) >>> 0]); else V.set(a, far.seldom(undefined)); continue;
      case K.IsPlainArray: if (A.get(a).sparse || A.get(a).ownShape !== sewnAs<Shape>(x)) giveUp(); continue;
      case K.NewStepper: P.set(a, new E.ArrayIter(A.get(b))); continue;
      case K.WalkerOf: { const it = sourceOf(V.get(b)); if (it instanceof E.ArrayIterator && it.gives === x) J.set(a, it); else giveUp(); continue; }
      case K.ReaderOf: { const it = sourceOf(V.get(b)); if (it instanceof E.CollectionIterator && it.gives === x && it.steps === y) M.set(a, it); else giveUp(); continue; }
      case K.AsWalker: { const it = V.get(b); if (it instanceof E.ArrayIterator && it.gives === E.Gives.Values) J.set(a, it); else giveUp(); continue; }
      case K.NewWalker: {
        const over = V.get(b);
        if (over instanceof JSArray) { L.set(a, new E.ArrayIterator(over, y as E.Gives)); continue; }
        atLength();
        L.set(a, E.newWalker(over, y as E.Gives));
        continue;
      }
      case K.NewTextWalker: L.set(a, new E.StringIterator(S.get(b), 0)); continue;
      case K.TextWalked: { const it = V.get(b); if (it instanceof E.StringIterator) S.set(a, it.text); else giveUp(); continue; }
      case K.UnitsWalked: { const it = V.get(b); if (it instanceof E.StringIterator) I.set(a, it.index | 0); else giveUp(); continue; }
      case K.MoveInText: { const it = V.get(a); if (it instanceof E.StringIterator) it.index = I.get(b); continue; }
      case K.WalkText: { atLength(); const it = (V.get(b) as E.StringIterator).step(); V.set(a, it === EMPTY ? undefined : it); continue; }
      case K.FirstEntry: I.set(a, U.get(b).first | 0); continue;
      case K.EraOf:
        if (U.get(b).era !== E.NO_ERA) { V.set(a, U.get(b).era); continue; }
        atLength();
        V.set(a, U.get(b).currentEra());
        continue;
      case K.NextEntry: {
        const all = U.get(b).entries, k = Ix.get(c);
        if (!isSameWord(U.get(b).era, V.get(d))) giveUp();
        else if (isInside(k, all.length) && all[k].key !== EMPTY) I.set(a, k | 0);
        else if ((rarely(), k >= all.length)) I.set(a, -1);
        else {
          atLength();
          I.set(a, U.get(b).nextFrom(k));
        }
        continue;
      }
      case K.KeyAt: { const all = U.get(b).entries, k = Ix.get(c); V.set(a, isInside(k, all.length) ? E.orUndefined(all[k].key) : far.seldom(undefined)); continue; }
      case K.ElementIfAny: V.set(a, (Ix.get(c) | 0) < 0 ? far.seldom(undefined) : E.orUndefined((J.get(b).array as JSArray).elems[Ix.get(c)])); continue;
      case K.WalkArray: {
        const it = J.get(b), over = it.array;
        if (!(over instanceof JSArray) || over.sparse) giveUp();
        else if (it.index >= over.elems.length) {
          rarely();
          it.array = null;
          I.set(a, -1);
        } else I.set(a, it.index++ | 0);
        continue;
      }
      case K.WalkEntries: {
        const i = M.get(b).advanceAtOnce();
        if (i < -1) atLength();
        I.set(a, (i < -1 ? M.get(b).advance() : i) | 0);
        continue;
      }
      case K.ElementThere: V.set(a, E.orUndefined((J.get(b).array as JSArray).elems[Ix.get(c)])); continue;
      case K.KeyThere: V.set(a, E.orUndefined(M.get(b).over.entries[Ix.get(c)].key)); continue;
      case K.ValueThere: V.set(a, M.get(b).over.entries[Ix.get(c)].value); continue;
      case K.StepText: {
        const it = V.get(b);
        if (it instanceof E.NarrowIter) V.set(a, far.orDone(it.stepOn()));
        else {
          atLength();
          if (E.goesOverText(it)) V.set(a, far.orDone(it.step()));
          else giveUp();
        }
        continue;
      }
      case K.GoneOver: { atLength(); const over = E.goneOverBy(V.get(b)); if (over !== undefined && E.sortOfSteps(over) === x && E.stepsTakenBy(V.get(b)) >>> 30 === 0) V.set(a, over); else giveUp(); continue; }
      case K.StepsTaken: atLength(); I.set(a, E.stepsTakenBy(V.get(b))); continue;
      case K.StepArray: {
        const it = P.get(b);
        const elems = it.array.elems;
        if (it.index >= elems.length) {
          rarely();
          if (it.array.sparse) giveUp();
          else {
            it.done = true;
            V.set(a, E.TDZ);
          }
          continue;
        }
        const v = elems[it.index];
        if (v === EMPTY) giveUp();
        else {
          it.index = (it.index + 1) >>> 0;
          V.set(a, v);
        }
        continue;
      }

      case K.GetAny: {
        const o = V.get(b), it = sewnAs<Cache>(x);
        if (o instanceof Loose && o.ownShape === it.own) V.set(a, o.slots[it.slot]);
        else {
          atLength();
          stop(depth, y, z);
          V.set(a, E.getCached(o, it));
        }
        continue;
      }
      case K.GetData: {
        const v = E.dataAmongMany(far.startFor(V.get(b)), V.get(b), sewnAs<JS>(x), y);
        if (v === EMPTY) giveUp();
        else V.set(a, v);
        continue;
      }
      case K.CalleeAmong: {
        const f = E.calleeAmongMany(L.get(b).ownShape, sewnAs<JS>(x), y, z);
        if (f != null) F.set(a, f);
        else {
          atLength();
          const found = E.findCallee(L.get(b), sewnAs<JS>(x) as E.Name, y, z);
          if (found !== undefined) F.set(a, found);
          else giveUp();
        }
        continue;
      }
      case K.CalleeOfAny: {
        const o = V.get(b);
        const f = o instanceof JSObject ? E.calleeAmongMany(E.shapeAtOnce(o), sewnAs<JS>(x), y, z) : undefined;
        if (f != null) F.set(a, f);
        else {
          atLength();
          const found = o instanceof JSObject ? E.findCallee(o, sewnAs<JS>(x) as E.Name, y, z) : undefined;
          if (found !== undefined) F.set(a, found);
          else giveUp();
        }
        continue;
      }
      case K.AnyInheritsFrom: {
        const o = V.get(b), root = H.get(c);
        if (!(o instanceof JSObject)) {
          I.set(a, 0);
          continue;
        }
        const line = E.shapeAtOnce(o).lineage;
        if (line.isValid) I.set(a, bitOf(line.has(root.lineage, root.lineage.depth)));
        else {
          atLength();
          const found = E.findBelow(o, root);
          if (found === E.Below.Ask) giveUp();
          else I.set(a, bitOf(found === E.Below.Yes));
        }
        continue;
      }
      case K.GetField: {
        const o = V.get(b), it = sewnAs<Cache>(x);
        const v = o instanceof E.Fitted ? E.dataOfFitted(o, it) : E.dataOfOther(far.startFor(o), o, it);
        if (v === EMPTY) giveUp();
        else V.set(a, v);
        continue;
      }
      case K.SetField: { atLength(); const o = V.get(a); if (!(o instanceof E.Fitted && E.storedInFitted(o, sewnAs<Cache>(x), V.get(b), y !== 0))) giveUp(); continue; }
      case K.NextStage: atLength(); if (!E.advancedFrom(V.get(a), x, y, V.get(b))) giveUp(); continue;
      case K.IsAtStage: beAtStage(V.get(a), 0, 0, y); continue;
      case K.IsAtStages: beAtStage(V.get(a), c, d, y); continue;
      case K.IsAtStageIfAny: beAtStage(V.get(a), 1, 1, y); continue;
      case K.CellInField: V.set(a, valueInField(V.get(b), 0, 0, y, z, x, true)); continue;
      case K.CellInFields: V.set(a, valueInField(V.get(b), c, d, y, z, x, true)); continue;
      case K.PutOtherInField: putOtherInField(V.get(a), 0, 0, y, z, x); continue;
      case K.PutOtherInFields: putOtherInField(V.get(a), c, d, y, z, x); continue;
      case K.PutOneInField: putCellInField(V.get(a), c, d, y, z, x, V.get(b), true); continue;
      case K.GoToStage: goToStage(V.get(a), c, d, y, z); continue;
      case K.SpillOf: { const o = V.get(b); V.set(a, o instanceof E.Fitted && (stageOf(o) === 0 || stageOf(o) === x) && (o.flags & E.O.Declared) === 0 ? (o.spill ?? o) : o); continue; }
      case K.HasNoSpill: { const o = V.get(a); if (!(o instanceof E.Fitted && o.spill === null)) giveUp(); continue; }
      case K.BornFitted: { const it = bornAtStage<E.Fitted>(c, d, y, z); it.flags = E.O.Extensible; V.set(a, it); continue; }
      case K.IsTaken: if (!isInside(classOfCell(V.get(a)) - c, d + 1)) giveUp(); continue;
      case K.IsTakenOrNull: if (V.get(a) !== null && !isInside(classOfCell(V.get(a)) - c, d + 1)) giveUp(); continue;
      case K.IsTakenOrUndefined: if (V.get(a) !== undefined && !isInside(classOfCell(V.get(a)) - c, d + 1)) giveUp(); continue;
      case K.FittedFrom: atLength(); V.set(a, far.fittedFrom(sewnAs<Fitting>(x), y, R)); continue;
      case K.ValueInField: V.set(a, valueInField(V.get(b), 0, 0, y, z, x)); continue;
      case K.IntInField: I.set(a, intInField(V.get(b), 0, 0, y, z)); continue;
      case K.TruthInField: I.set(a, truthInField(V.get(b), 0, 0, y, z) ? 1 : 0); continue;
      case K.RealInField: D.set(a, numberInField(V.get(b), 0, 0, y, z)); continue;
      case K.PutIntInField: putIntInField(V.get(a), 0, 0, y, z, I.get(b)); continue;
      case K.PutTruthInField: putTruthInField(V.get(a), 0, 0, y, z, I.get(b) !== 0); continue;
      case K.PutRealInField: putNumberInField(V.get(a), 0, 0, y, z, D.get(b)); continue;
      case K.BoxIntInField: boxIntInField(V.get(a), 0, 0, y, z, I.get(b)); continue;
      case K.BoxedInField: boxedInField(V.get(a), 0, 0, y, z, x, V.get(b)); continue;
      case K.WholeInField: wholeInField(V.get(a), 0, 0, y, z, x, V.get(b)); continue;
      case K.PutAnyInField: putAnyInField(V.get(a), 0, 0, y, z, V.get(b)); continue;
      case K.BoxIntInFields: boxIntInField(V.get(a), c, d, y, z, I.get(b)); continue;
      case K.BoxedInFields: boxedInField(V.get(a), c, d, y, z, x, V.get(b)); continue;
      case K.WholeInFields: wholeInField(V.get(a), c, d, y, z, x, V.get(b)); continue;
      case K.PutAnyInFields: putAnyInField(V.get(a), c, d, y, z, V.get(b)); continue;
      case K.PutCellInField: putCellInField(V.get(a), c, d, y, z, x, V.get(b)); continue;
      case K.ValueInFields: V.set(a, valueInField(V.get(b), c, d, y, z, x)); continue;
      case K.IntInFields: I.set(a, intInField(V.get(b), c, d, y, z)); continue;
      case K.TruthInFields: I.set(a, truthInField(V.get(b), c, d, y, z) ? 1 : 0); continue;
      case K.RealInFields: D.set(a, numberInField(V.get(b), c, d, y, z)); continue;
      case K.PutIntInFields: putIntInField(V.get(a), c, d, y, z, I.get(b)); continue;
      case K.PutTruthInFields: putTruthInField(V.get(a), c, d, y, z, I.get(b) !== 0); continue;
      case K.PutRealInFields: putNumberInField(V.get(a), c, d, y, z, D.get(b)); continue;
      case K.GetNamed: {
        const v = E.dataByName(Q.get(b), S.get(c));
        if (v === EMPTY) giveUp();
        else V.set(a, v);
        continue;
      }
      case K.PlaceOfData: {
        const known = E.placeAtHand(sewnAs<Shape>(x), S.get(b), false);
        if (known === 0) atLength();
        const at = known !== 0 ? known : E.placeIn(sewnAs<Shape>(x), S.get(b), false);
        if (at !== 0) I.set(a, at | 0);
        else giveUp();
        continue;
      }
      case K.PlaceToWrite: {
        const known = E.placeAtHand(sewnAs<Shape>(x), S.get(b), true);
        if (known === 0) atLength();
        const at = known !== 0 ? known : E.placeIn(sewnAs<Shape>(x), S.get(b), true);
        if (at !== 0) I.set(a, at | 0);
        else giveUp();
        continue;
      }
      case K.PlaceOfTwo: {
        const its = L.get(b).ownShape;
        if (its === sewnAs<Shape>(x)) I.set(a, I.get(c));
        else if (its === sewnAs<Shape>(y)) I.set(a, I.get(d));
        else giveUp();
        continue;
      }
      case K.GetAmongFew: {
        const s = V.get(c), all = L.get(b).slots;
        const k = (isSameWord(s, sewnAs<JS>(y)) ? 1 : 0) + 2 * (isSameWord(s, sewnAs<JS>(z)) ? 1 : 0) + 3 * (isSameWord(s, sewnAs<JS>(d)) ? 1 : 0);
        if ((k | (isSameWord(s, sewnAs<JS>(x)) ? 1 : 0)) !== 0 && isInside(k, all.length)) V.set(a, all[k]);
        else giveUp();
        continue;
      }
      case K.GetByLabel: {
        const o = L.get(b), known = E.slotOfLabel(o, both(y, z) >>> 0);
        if (known === 16) atLength();
        const at = known !== 16 ? known : E.slotToLabel(o, sewnAs<JS>(x) as E.Key, y);
        if (at !== 16 && at < o.slots.length) V.set(a, o.slots[at]);
        else giveUp();
        continue;
      }
      case K.SetByLabel: {
        const o = L.get(a), known = E.slotOfLabel(o, both(y, z) >>> 0);
        if (known === 16) atLength();
        const at = known !== 16 ? known : E.slotToLabel(o, sewnAs<JS>(x) as E.Key, y);
        if (at !== 16 && at < o.slots.length) o.slots[at] = V.get(b);
        else giveUp();
        continue;
      }
      case K.SetIntByLabel: {
        const o = L.get(a), known = E.slotOfLabel(o, both(y, z) >>> 0);
        if (known === 16) atLength();
        const at = known !== 16 ? known : E.slotToLabel(o, sewnAs<JS>(x) as E.Key, y);
        if (at !== 16 && at < o.slots.length) o.slots[at] = I.get(b);
        else giveUp();
        continue;
      }
      case K.UsualNext: H.set(a, E.usualNext(Q.get(b), sewnAs<JS>(x), y)); continue;
      case K.AddAmongMany:
        if (H.get(c) !== E.NO_SHAPE) { Q.get(a).ownShape = H.get(c); continue; }
        atLength();
        stop(depth, y, z);
        E.putAmongMany(Q.get(a), sewnAs<Cache>(x), V.get(b), d);
        continue;
      case K.StoreAmongMany:
        if (E.storedAmongMany(Q.get(a), sewnAs<Cache>(x), c, V.get(b))) continue;
        atLength();
        stop(depth, y, z);
        E.putAmongMany(Q.get(a), sewnAs<Cache>(x), V.get(b), d);
        continue;
      case K.IsPair: { const it = V.get(b); I.set(a, bitOf(it instanceof JSArray && it.ownShape === sewnAs<Shape>(x) && !it.sparse && it.elems.length >= 2)); continue; }
      case K.OfPair: { const it = V.get(b); V.set(a, it instanceof JSArray && x < it.elems.length ? E.orUndefined(it.elems[x]) : (rarely(), undefined)); continue; }
      case K.WithoutLast: H.set(a, Q.get(b).ownShape.withoutLast(Q.get(b), sewnAs<string>(x))); continue;
      case K.ClearLast: if (H.get(b) !== E.NO_SHAPE) Q.get(a).slots[H.get(b).count] = undefined; else rarely(); continue;
      case K.LoseNamed:
        if (H.get(c) !== E.NO_SHAPE) {
          Q.get(b).ownShape = H.get(c);
          I.set(a, 1);
          continue;
        }
        atLength();
        stop(depth, y, z);
        I.set(a, bitOf(E.deleteProperty(Q.get(b), sewnAs<string>(x), d !== 0)));
        continue;
      case K.GetAtPlace: { const all = L.get(b).slots, k = I.get(c) - 1; if (isInside(k, all.length)) V.set(a, all[k]); else giveUp(); continue; }
      case K.SetAtPlace: { const all = L.get(a).slots, k = I.get(b) - 1; if (isInside(k, all.length)) all[k] = V.get(c); else giveUp(); continue; }
      case K.PlaceOfName: I.set(a, E.placeOfName(Q.get(b), S.get(c)) | 0); continue;
      case K.PlaceOfEqualName: atLength(); I.set(a, E.placeOfEqualName(Q.get(b), S.get(c)) | 0); continue;
      case K.PlaceOfNumber: I.set(a, E.placeOfNumber(Q.get(b), I.get(c)) | 0); continue;
      case K.HasIndexed: {
        if (E.isAmongDense(Q.get(b), I.get(c))) { I.set(a, 1); continue; }
        if (I.get(c) >= 0 && E.isBareOfIndices(Q.get(b))) { I.set(a, 0); continue; }
        atLength();
        const has = E.hasIndexQuietly(Q.get(b), I.get(c));
        if (has >= 0) I.set(a, has);
        else giveUp();
        continue;
      }
      case K.GetIndexed: {
        const v = E.dataIndexed(Q.get(b), I.get(c));
        if (v === EMPTY) giveUp();
        else V.set(a, v);
        continue;
      }
      case K.SetNamed:
        if (E.storedAtOnce(Q.get(a), S.get(b), V.get(c))) continue;
        atLength();
        stop(depth, y, z);
        E.setNamed(Q.get(a), S.get(b), V.get(c), d !== 0);
        continue;
      case K.SetIndexed:
        if (E.storedIndexed(Q.get(a), I.get(b), V.get(c))) continue;
        atLength();
        if (E.addedElement(Q.get(a), I.get(b), V.get(c))) continue;
        stop(depth, y, z);
        E.slowSetElem(Q.get(a), I.get(b), V.get(c), d !== 0);
        continue;
      case K.AddIndexed:
        atLength();
        if (E.addedElement(Q.get(a), I.get(b), V.get(c)) || E.storedIndexed(Q.get(a), I.get(b), V.get(c))) continue;
        stop(depth, y, z);
        E.slowSetElem(Q.get(a), I.get(b), V.get(c), d !== 0);
        continue;
      case K.PutFirst: atLength(); if (A.get(a).elems.length < 128) A.get(a).elems.unshift(V.get(b)); else giveUp(); continue;
      case K.SuccessorBy:
        if (hashIfKnown(S.get(c)) >= 0x40000000) {
          const o = Q.get(b), next = E.successorBy(o.ownShape, S.get(c));
          H.set(a, o.ownShape.count < o.slots.length ? next : (rarely(), E.NO_SHAPE));
          continue;
        }
        atLength();
        H.set(a, E.NO_SHAPE);
        continue;
      case K.PutNext: if (H.get(c) !== E.NO_SHAPE) Q.get(a).slots[Q.get(a).ownShape.count] = V.get(b); else rarely(); continue;
      case K.AddNamed: {
        const o = Q.get(a);
        if (H.get(d) !== E.NO_SHAPE) {
          o.ownShape = H.get(d);
          continue;
        }
        atLength();
        if (x === Adding.Defines) {
          stop(depth, y, z);
          E.initNamed(o, S.get(b), V.get(c));
        } else if (!E.storedAtOnce(o, S.get(b), V.get(c))) {
          stop(depth, y, z);
          E.setNamed(o, S.get(b), V.get(c), x !== 0);
        }
        continue;
      }
      case K.GetterByName: V.set(a, E.getterByName(L.get(b), S.get(c))); continue;
      case K.GetByName: {
        const v = E.ownByName(L.get(b), S.get(c));
        if (v !== EMPTY) V.set(a, v);
        else {
          atLength();
          stop(depth, y, z);
          V.set(a, E.getNamed(L.get(b), S.get(c)));
        }
        continue;
      }
      case K.PassInt: foreignWords[x & 31] = wrapU64(BigInt(I.get(a))); continue;
      case K.PassReal: foreignWords[x & 31] = rawBitsOf(D.get(a)); continue;
      case K.PassWord: foreignWords[x & 31] = wrapU64(W.get(a)); continue;
      case K.PlaceOf: { const o = T.get(b), all = o.block.bytes; if (o.offset < o.quickEnd && o.quickEnd <= all.length) W.set(a, wrapI64(addressOfElement(all, o.offset))); else giveUp(); continue; }
      case K.WordOf: {
        const v = V.get(b);
        if (heldAsInt32(v)) W.set(a, i64(v));
        else if (typeof v === "number") {
          const whole = truncated(rawOf(rawBitsOf(v)));
          if (Number(whole) === v && wrapI64(whole << 11n) >> 11n === whole) W.set(a, whole);
          else giveUp();
        } else if (v instanceof E.JSBigInt) W.set(a, wrapI64(v.low64()));
        else giveUp();
        continue;
      }
      case K.CallDirect: atLength(); stop(depth, y, z); sewnAs<Direct>(x).enter(); continue;
      case K.CallForInt: atLength(); stop(depth, y, z); I.set(a, int(sewnAs<Direct>(x).enterWith(wrapU64(W.get(b)), wrapU64(W.get(c))) & 0xffffffffn) | 0); continue;
      case K.CallForValue: { atLength(); stop(depth, y, z); const it = sewnAs<Direct>(x); V.set(a, it.resultOf(it.enterWith(wrapU64(W.get(b)), wrapU64(W.get(c))))); continue; }
      case K.IsLeaf: if (!sewnAs<Direct>(x).isLeaf) giveUp(); continue;
      case K.CallLeaf: atLength(); sewnAs<Direct>(x).enterLeaf(); continue;
      case K.LeafForInt: atLength(); I.set(a, int(sewnAs<Direct>(x).enterLeafWith(wrapU64(W.get(b)), wrapU64(W.get(c))) & 0xffffffffn) | 0); continue;
      case K.LeafForReal: atLength(); D.set(a, floatOf(sewnAs<Direct>(x).enterLeafWithReals(rawBitsOf(D.get(b)), rawBitsOf(D.get(c))))); continue;
      case K.IntAt: { atLength(); const at = wrapI64(W.get(b) + i64(I.get(c))); if (W.get(b) > 0n && at > 0n) I.set(a, int(sewnAs<Reading>(x).wordAt(wrapU64(at)) & 0xffffffffn) | 0); else giveUp(); continue; }
      case K.RealAt: { atLength(); const at = wrapI64(W.get(b) + i64(I.get(c))); if (W.get(b) > 0n && at > 0n) D.set(a, sewnAs<Reading>(x).realAt(wrapU64(at))); else giveUp(); continue; }
      case K.PassOtherwise: atLength(); stop(depth, y, z); if (!sewnAs<Foreigner>(x).put(c, V.get(a))) giveUp(); continue;
      case K.CallForeign: atLength(); stop(depth, y, z); sewnAs<Foreigner>(x).enter(); continue;
      case K.GotInt: I.set(a, int(foreignWords[0] & 0xffffffffn) | 0); continue;
      case K.GotReal: D.set(a, floatOf(foreignWords[0])); continue;
      case K.GotOtherwise: atLength(); stop(depth, y, z); V.set(a, sewnAs<Foreigner>(x).result()); continue;
      case K.SliceFew: {
        const s = S.get(b), to = I.get(d), few = far.cutIfFew(s, I.get(c), to < 0 ? s.length + to : Math.min(to, s.length), false);
        if (few !== null) S.set(a, few);
        else atLength(), S.set(a, s.slice(I.get(c), to));
        continue;
      }
      case K.NameOfPart: {
        const s = S.get(b), to = I.get(d), few = E.nameInText(s, I.get(c), to < 0 && x === 0 ? s.length + to : Math.min(to, s.length));
        if (few !== null) S.set(a, few);
        else atLength(), S.set(a, E.twinOf(x === 0 ? s.slice(I.get(c), to) : s.substring(I.get(c), to)));
        continue;
      }
      case K.SubstringFew: {
        const s = S.get(b), to = I.get(d), few = far.cutIfFew(s, I.get(c), Math.min(to, s.length), false);
        if (few !== null) S.set(a, few);
        else atLength(), S.set(a, s.substring(I.get(c), to));
        continue;
      }
      case K.SliceWide: {
        const s = S.get(b), to = I.get(d), few = far.cutIfFew(s, I.get(c), to < 0 ? s.length + to : Math.min(to, s.length), true);
        if (few !== null) S.set(a, few);
        else atLength(), S.set(a, s.slice(I.get(c), to));
        continue;
      }
      case K.SubstringWide: {
        const s = S.get(b), to = I.get(d), few = far.cutIfFew(s, I.get(c), Math.min(to, s.length), true);
        if (few !== null) S.set(a, few);
        else atLength(), S.set(a, s.substring(I.get(c), to));
        continue;
      }
      case K.Slice: atLength(); S.set(a, S.get(b).slice(I.get(c), I.get(d))); continue;
      case K.Substring: atLength(); S.set(a, S.get(b).substring(I.get(c), I.get(d))); continue;
      case K.Substr: atLength(); S.set(a, S.get(b).slice(I.get(c)).substring(0, I.get(d))); continue;
      case K.IndexInText: atLength(); I.set(a, S.get(b).indexOf(S.get(c), I.get(d)) | 0); continue;
      case K.IsInText: atLength(); I.set(a, bitOf(S.get(b).indexOf(S.get(c), I.get(d)) >= 0)); continue;
      case K.StartsWith: atLength(); I.set(a, bitOf(S.get(b).startsWith(S.get(c), I.get(d)))); continue;
      case K.LastIndexInText: atLength(); I.set(a, S.get(b).lastIndexOf(S.get(c), Math.max(I.get(d), 0)) | 0); continue;
      case K.EndsWith: atLength(); I.set(a, bitOf(S.get(b).endsWith(S.get(c), I.get(d)))); continue;
      case K.LowerCase: atLength(); S.set(a, E.toLowerCase(S.get(b))); continue;
      case K.UpperCase: atLength(); S.set(a, E.toUpperCase(S.get(b))); continue;
      case K.Trim: atLength(); S.set(a, trimmed(S.get(b))); continue;
      case K.TrimStart: atLength(); S.set(a, S.get(b).trimStart()); continue;
      case K.TrimEnd: atLength(); S.set(a, S.get(b).trimEnd()); continue;
      case K.NewPattern: L.set(a, new E.RegExpObject(realm.regexp.shape, 1, sewnAs<E.Pattern>(x), realm)); continue;
      case K.IsPristine: { const o = V.get(a); if (!(o instanceof E.RegExpObject && isPristine(o))) giveUp(); continue; }
      case K.Replace: atLength(); stop(depth, y, z); S.set(a, far.replaced(V.get(b), S.get(c), S.get(d))); continue;
      case K.Exec: atLength(); stop(depth, y, z); V.set(a, far.executed(V.get(b), S.get(c))); continue;
      case K.Match: atLength(); stop(depth, y, z); V.set(a, far.matched(V.get(b), S.get(c))); continue;
      case K.NamesIn: atLength(); V.set(a, E.enumerateQuietly(V.get(b))); continue;
      case K.NoteKeys: E.noteKeys(V.get(a), V.get(b)); continue;
      case K.TakeKeys: E.takeKeys(F.get(a).code.keySign, I.get(b)); continue;
      case K.HasKeys: I.set(a, bitOf(F.get(b).code.keySign !== 0 && E.expectKeys(A.get(c)))); continue;
      case K.Thawed: A.set(a, E.readable(A.get(b))); continue;
      case K.ListIn: { const it = E.listIn(V.get(b)); if (it !== null) A.set(a, it); else giveUp(); continue; }
      case K.ListToFill: {
        const o = V.get(b), it = E.seriesOf(o) ?? (o instanceof E.PlainObject ? E.giveSeriesQuietly(o) : o instanceof JSArray ? o : null);
        if (it !== null) A.set(a, it);
        else giveUp();
        continue;
      }
      case K.CanBeFilled: if (A.get(a) === E.NO_SERIES) giveUp(); continue;
      case K.NewSeries: {
        const it = sewnAs<E.Supply>(x);
        if (it.room !== 4 || it.due <= 0) { atLength(); A.set(a, it.next()); continue; }
        A.set(a, it.forFour());
        it.due = (it.due - 1) | 0;
        continue;
      }
      case K.HasSeriesNow: Q.get(a).flags |= O.Virtual; continue;
      case K.ListsOnlyElements: atLength(); if (!E.listsOnlyElements(L.get(a))) giveUp(); continue;
      case K.FirstInRow: { const it = A.get(b).sparse ? -1 : E.firstInRow(A.get(b)); if (it >= 0) I.set(a, it); else giveUp(); continue; }
      case K.EndOfRow: I.set(a, E.endOf(A.get(b).elems) | 0); continue;
      case K.PlacesIn: atLength(); if (A.get(b).sparse) giveUp(); else A.set(a, E.placesIn(A.get(b))); continue;
      case K.PlaceInText: { const it = far.placeInText(S.get(b)); if (it >= 0) I.set(a, it); else giveUp(); continue; }
      case K.LoseAt: {
        const all = A.get(a), k = Ix.get(b);
        if (!(all instanceof E.Series) || k > 0x7fffffff || (all.lose(k) && !all.isWorthIt())) giveUp();
        continue;
      }
      case K.AppendAll: atLength(); stop(depth, y, z); E.appendSimple(A.get(a), A.get(b), x); continue;
      case K.TextOf: {
        const v = V.get(b), known = typeof v === "string" ? v : heldAsInt32(v) ? far.textAtHand(v) : null;
        if (known !== null) S.set(a, known);
        else atLength(), stop(depth, y, z), S.set(a, heldAsInt32(v) ? far.textOfInt(v) : E.toStr(v));
        continue;
      }
      case K.IsNoSymbol: if (V.get(a) instanceof E.JSSymbol) giveUp(); continue;
      case K.NewMap: U.set(a, new E.JSMap(sewnAs<Shape>(x))); continue;
      case K.NewSet: U.set(a, new E.JSSet(sewnAs<Shape>(x))); continue;
      case K.Wrap: L.set(a, new E.PrimitiveObject(realm.shapeOf(realm.numberProto), V.get(b))); continue;
      case K.IntOrLeast: { const v = V.get(b); I.set(a, isInt32(v) ? v : v === 0 ? 0 : -2147483648); continue; }
      case K.LacksTag: {
        const v = V.get(a);
        if (v instanceof E.PlainObject && E.isKnownToLack(v.ownShape, E.symToStringTag)) continue;
        atLength();
        if (tagAtHand(v) !== "[object Object]") giveUp();
        continue;
      }
      case K.TagOfAny: {
        const v = V.get(b), usual = E.isKnownToLack(far.startFor(v).ownShape, E.symToStringTag) ? far.usualTag(v) : "";
        if (usual.length === 0) atLength();
        const it = usual.length !== 0 ? usual : tagAtHand(v);
        if (it.length !== 0) S.set(a, it);
        else giveUp();
        continue;
      }
      case K.NameInTag: atLength(); S.set(a, nameInTag(S.get(b))); continue;
      case K.Define: atLength(); stop(depth, y, z); defineValue(V.get(a), V.get(b), V.get(c), x); continue;
      case K.FromCodePoint: {
        const it = I.get(b);
        if (it < 0 || it > 0x10ffff) giveUp();
        else S.set(a, it <= 0xffff ? textOfUnit(it) : far.textOfPoint(it));
        continue;
      }
      case K.IndexOf: atLength(); I.set(a, indexInFew(A.get(b).elems, V.get(c))); continue;
      case K.Includes: atLength(); I.set(a, bitOf(isAmong(A.get(b).elems, V.get(c)))); continue;
      case K.IndexOfText: {
        const words = A.get(b).glossary, v = V.get(c), seen = words === null ? -2 : typeof v === "string" ? words.glanceAt(v) : -1;
        if (seen !== -2) I.set(a, seen);
        else {
          atLength();
          const at = placeAmongWords(A.get(b), V.get(c), x !== 0);
          if (at === -2) giveUp();
          else I.set(a, at);
        }
        continue;
      }
      case K.IndexOfWord: {
        const at = far.placeOfWord(A.get(b).elems, V.get(c));
        if (at >= -1) {
          I.set(a, at);
          continue;
        }
        atLength();
        I.set(a, indexInFew(A.get(b).elems, V.get(c)));
        continue;
      }
      case K.IndexOfAtom: {
        const at = far.placeOfAtom(A.get(b).elems, V.get(c));
        if (at >= -1) {
          I.set(a, at);
          continue;
        }
        atLength();
        I.set(a, indexInFew(A.get(b).elems, V.get(c)));
        continue;
      }
      case K.IncludesWord: {
        const at = far.placeOfWord(A.get(b).elems, V.get(c));
        if (at >= -1) {
          I.set(a, bitOf(at >= 0));
          continue;
        }
        atLength();
        I.set(a, bitOf(isAmong(A.get(b).elems, V.get(c))));
        continue;
      }
      case K.IncludesAtom: {
        const at = far.placeOfAtom(A.get(b).elems, V.get(c));
        if (at >= -1) {
          I.set(a, bitOf(at >= 0));
          continue;
        }
        atLength();
        I.set(a, bitOf(isAmong(A.get(b).elems, V.get(c))));
        continue;
      }
      case K.SetMany: {
        atLength();
        const o = V.get(a), it = sewnAs<Cache>(x);
        if (o instanceof Loose && (E.addedAsUsual(o, it, V.get(b)) || E.storedAtOnce(o, it.key as E.Name, V.get(b)))) continue;
        stop(depth, y, z);
        if (o instanceof Loose) E.setAmongMany(o, it, V.get(b), c !== 0);
        else E.setCached(o, it, V.get(b), c !== 0);
        continue;
      }
      case K.SetAny: {
        const o = V.get(a), it = sewnAs<Cache>(x);
        if (o instanceof Loose && o.ownShape === it.own) o.slots[it.slot] = V.get(b);
        else {
          atLength();
          stop(depth, y, z);
          E.setCached(o, it, V.get(b), c !== 0);
        }
        continue;
      }
      case K.InitAny: atLength(); stop(depth, y, z); E.initProp(V.get(a), sewnAs<Cache>(x), V.get(b)); continue;
      case K.CloneAny: atLength(); stop(depth, y, z); Or.set(a, far.cloneOf(V.get(b), x, c)); continue;
      case K.LengthOfAny: {
        const v = V.get(b);
        if (v instanceof JSArray && !v.sparse) V.set(a, v.elems.length);
        else if (typeof v === "string") V.set(a, v.length);
        else atLength(), stop(depth, y, z), V.set(a, E.getAnyLength(v, sewnAs<Cache>(x)));
        continue;
      }
      case K.GetElement: atLength(); stop(depth, y, z); V.set(a, E.getFarElem(V.get(b), V.get(c))); continue;
      case K.SetElement: atLength(); stop(depth, y, z); E.setElem(V.get(a), V.get(b), V.get(c), d !== 0, E.Met.Other, 0); continue;
      case K.GetKeyed: atLength(); stop(depth, y, z); V.set(a, E.getKeyed(V.get(b), sewnAs<Cache>(x), V.get(c), 0, 0)); continue;
      case K.SetKeyed: atLength(); stop(depth, y, z); E.setKeyed(V.get(a), sewnAs<Cache>(x), V.get(b), V.get(c), d !== 0, E.Met.Other, 0); continue;
      case K.GetPrivate: atLength(); stop(depth, y, z); V.set(a, E.getPrivate(V.get(b), sewnAs<Cache>(x), V.get(c))); continue;
      case K.SetPrivate: atLength(); stop(depth, y, z); E.setPrivate(V.get(a), sewnAs<Cache>(x), V.get(b), V.get(c)); continue;
      case K.AddPrivate: atLength(); stop(depth, y, z); E.addPrivate(V.get(a), sewnAs<Cache>(x), V.get(b), V.get(c), d); continue;
      case K.GetSuper: atLength(); stop(depth, y, z); V.set(a, E.getSuperProp(F.get(b), sewnAs<Cache>(x), V.get(c))); continue;
      case K.GetGlobal: atLength(); stop(depth, y, z); V.set(a, far.getGlobal(sewnAs<Cache>(x), b !== 0)); continue;
      case K.SetGlobal: atLength(); stop(depth, y, z); far.setGlobal(sewnAs<Cache>(x), V.get(a), b !== 0); continue;
      case K.CallAny: atLength(); stop(depth, y, z); V.set(a, far.callAny(V.get(b), V.get(c), placeOfWindow(stack, R), x)); continue;
      case K.CallLast: atLength(); stop(depth, y, z); V.set(a, E.callLastWith(V.get(b), V.get(c), placeOfWindow(stack, R), x)); continue;
      case K.CallLaid: atLength(); stop(depth, y, z); V.set(a, E.callLaid(d * 8, V.get(b), V.get(c), placeOfWindow(stack, R), x)); continue;
      case K.CallCopy: atLength(); stop(depth, y, z); V.set(a, far.callCopy(V.get(b), V.get(c), placeOfWindow(stack, R), x)); continue;
      case K.CallNative: atLength(); stop(depth, y, z); V.set(a, far.callNative(sewnAs<E.NativeFunction>(x), V.get(b), placeOfWindow(stack, R), c)); continue;
      case K.NewAny: atLength(); stop(depth, y, z); V.set(a, far.newAny(V.get(b), placeOfWindow(stack, R), x, c, d !== 0)); continue;
      case K.CallSuper: atLength(); stop(depth, y, z); V.set(a, far.callSuper(V.get(b), V.get(c), V.get(d), placeOfWindow(stack, R), x)); continue;
      case K.Binary: atLength(); stop(depth, y, z); V.set(a, far.binary(x, V.get(b), V.get(c))); continue;
      case K.Compare: atLength(); stop(depth, y, z); I.set(a, bitOf(far.holds(x, V.get(b), V.get(c)))); continue;
      case K.Unary: atLength(); stop(depth, y, z); V.set(a, far.unary(x, V.get(b))); continue;
      case K.Effect: atLength(); stop(depth, y, z); far.effect(x, V.get(a), V.get(b), V.get(c), d); continue;
      case K.Another: atLength(); stop(depth, y, z); V.set(a, far.another(x, V.get(b), V.get(c), V.get(d), placeOfWindow(stack, R))); continue;
      case K.OfGiven: atLength(); stop(depth, y, z); V.set(a, far.ofGiven(x, V.get(b), I.get(c), I.get(d), placeOfWindow(stack, R))); continue;
      case K.Join: atLength(); stop(depth, y, z); S.set(a, far.joined(R, x)); continue;
      case K.Step: {
        const it = V.get(b), next = it instanceof E.ArrayIter && it.index < it.array.elems.length ? it.array.elems[it.index] : EMPTY;
        if (next !== EMPTY) (it as E.ArrayIter).index++, V.set(a, next);
        else atLength(), stop(depth, y, z), V.set(a, far.step(it));
        continue;
      }
      case K.AddSingle: Dx.set(a, rawOf((rawBitsOf(Dx.get(b)) & 0xffffffff00000000n) | u64(bitsOf32(Math.fround(+rawOf32(int(rawBitsOf(Dx.get(b)) & 0xffffffffn)) + +rawOf32(int(rawBitsOf(Dx.get(c)) & 0xffffffffn))))))); continue;
      case K.SubSingle: Dx.set(a, rawOf((rawBitsOf(Dx.get(b)) & 0xffffffff00000000n) | u64(bitsOf32(Math.fround(+rawOf32(int(rawBitsOf(Dx.get(b)) & 0xffffffffn)) - +rawOf32(int(rawBitsOf(Dx.get(c)) & 0xffffffffn))))))); continue;
      case K.MulSingle: Dx.set(a, rawOf((rawBitsOf(Dx.get(b)) & 0xffffffff00000000n) | u64(bitsOf32(Math.fround(+rawOf32(int(rawBitsOf(Dx.get(b)) & 0xffffffffn)) * +rawOf32(int(rawBitsOf(Dx.get(c)) & 0xffffffffn))))))); continue;
      case K.DivSingle: Dx.set(a, rawOf((rawBitsOf(Dx.get(b)) & 0xffffffff00000000n) | u64(bitsOf32(Math.fround(+rawOf32(int(rawBitsOf(Dx.get(b)) & 0xffffffffn)) / +rawOf32(int(rawBitsOf(Dx.get(c)) & 0xffffffffn))))))); continue;
      case K.SqrtSingle: Dx.set(a, rawOf((rawBitsOf(Dx.get(b)) & 0xffffffff00000000n) | u64(bitsOf32(Math.fround(rawSqrt(+rawOf32(int(rawBitsOf(Dx.get(b)) & 0xffffffffn)))))))); continue;
      case K.NegSingle: Dx.set(a, rawOf(rawBitsOf(Dx.get(b)) ^ 0x80000000n)); continue;
      case K.AbsSingle: Dx.set(a, rawOf(rawBitsOf(Dx.get(b)) & 0x7fffffffn)); continue;
      case K.MinSingle: { const p = rawOf32(int(rawBitsOf(Dx.get(b)) & 0xffffffffn)), q = rawOf32(int(rawBitsOf(Dx.get(c)) & 0xffffffffn)); Dx.set(a, p < q ? Dx.get(b) : q < p ? Dx.get(c) : (rarely(), rawOf(u64(bitsOf32(Math.fround(rawEquals(+p, +q) && !rawEquals(+p, 0) ? +p : -(-+p - +q))))))); continue; }
      case K.MaxSingle: { const p = rawOf32(int(rawBitsOf(Dx.get(b)) & 0xffffffffn)), q = rawOf32(int(rawBitsOf(Dx.get(c)) & 0xffffffffn)); Dx.set(a, p > q ? Dx.get(b) : q > p ? Dx.get(c) : (rarely(), rawOf(u64(bitsOf32(Math.fround(rawEquals(+p, +q) && !rawEquals(+p, 0) ? +p : +p + +q)))))); continue; }
      case K.Narrow: Dx.set(a, rawOf(u64(bitsOf32(Math.fround(Dx.get(b)))))); continue;
      case K.Widen: D.set(a, floatOf32(int(rawBitsOf(Dx.get(b)) & 0xffffffffn))); continue;
      case K.GetSingle: { const all = B.get(b).bytes, at = (Ix.get(c)) * 4; if (at + 4 <= all.length) Dx.set(a, rawOf(u64(load32(all, at)))); else giveUp(); continue; }
      case K.SetSingle: { const all = B.get(a).bytes, at = (Ix.get(b)) * 4; if (at + 4 <= all.length) store32(all, at, bitsOf32(rawOf32(int(rawBitsOf(Dx.get(c)) & 0xffffffffn)))); else giveUp(); continue; }
      case K.GetSingleIn: { const all = spreadAs<Lasting<Uint32Array>>(b), k = Ix.get(c); if (isInside(k, all.length)) Dx.set(a, rawOf(u64(all[k]))); else giveUp(); continue; }
      case K.SetSingleIn: { const all = spreadAs<Lasting<Uint32Array>>(a), k = Ix.get(b); if (isInside(k, all.length)) all[k] = bitsOf32(rawOf32(int(rawBitsOf(Dx.get(c)) & 0xffffffffn))); else giveUp(); continue; }
      case K.NarrowExactly: { const it = Math.fround(Dx.get(b)); if (rawEquals(+it, Dx.get(b))) Dx.set(a, rawOf(u64(bitsOf32(it)))); else giveUp(); continue; }
      case K.OfHalf: D.set(a, E.numberOfHalf(I.get(b) & 0xffff)); continue;
      case K.ToHalf: I.set(a, E.halfOf(D.get(b))); continue;
      case K.RoundToHalf: D.set(a, E.roundedToHalf(D.get(b))); continue;
      case K.LengthNow: { const n = T.get(b).lengthNow(); if (n >= 0 && n <= E.MOST_QUICK) I.set(a, n); else giveUp(); continue; }
      case K.IsWhole: if (B.get(a) === E.NO_BLOCK) giveUp(); continue;
      case K.WholeOfView: { const o = V.get(b); if (o instanceof DataViewObject) B.set(a, o.whole); else giveUp(); continue; }
      case K.StartOfView: { const o = V.get(b); if (o instanceof DataViewObject) I.set(a, o.offset | 0); else giveUp(); continue; }
      case K.SizeOfView: { const o = V.get(b); if (o instanceof DataViewObject) I.set(a, Math.max(o.quick - x, 0)); else giveUp(); continue; }
      case K.SizeOfViewNow: { const o = V.get(b), n = o instanceof DataViewObject ? o.bytesNow() : -1; if (n >= 0 && n <= 0x7fffffff) I.set(a, Math.max(n - x, 0)); else giveUp(); continue; }
      case K.ModNear: {
        const p = D.get(b), q = D.get(c);
        if (rawBitsOf(p) < rawBitsOf(q + q) && q > 0) {
          // The difference is exact.
          const rest = p - q;
          D.set(a, rest < 0 ? p : rest);
        } else if (p < 0 || q < 0) giveUp();
        else {
          atLength();
          D.set(a, p % q);
        }
        continue;
      }
      case K.LengthOfQueue: { const o = A.get(b); if (!o.sparse) I.set(a, o.elems.length); else if (o.hasBeenShifted) I.set(a, o.sparseLength | 0); else giveUp(); continue; }
      case K.PushOnQueue: {
        const o = A.get(b);
        if (!o.sparse && o.elems.length < 0x1000000) I.set(a, o.elems.push(V.get(c)));
        else {
          atLength();
          if (o.sparse && o.pushQuietly(V.get(c))) I.set(a, o.sparseLength | 0);
          else giveUp();
        }
        continue;
      }
      case K.SetTyped: atLength(); if (!far.copiedInto(T.get(a), V.get(b), I.get(c))) giveUp(); continue;
      case K.CopyWithin: atLength(); if (!far.movedWithin(T.get(a), I.get(b), I.get(c), I.get(d))) giveUp(); continue;
      case K.IsAtMost: if (I.get(a) + x > I.get(b)) giveUp(); continue;
      case K.PartOfInt: if ((I.get(b) & both(y, z)) === 0) I.set(a, I.get(b) >> x); else giveUp(); continue;
      case K.IsUsualList: {
        const o = V.get(a);
        if (!(o instanceof E.TypedArray) || o.ownShape.typedEpoch === E.epochs.protos) continue;
        atLength();
        if (!o.isPlain()) giveUp();
        continue;
      }
      case K.LengthOfList: {
        const o = V.get(b);
        if (o instanceof E.TypedArray && o.quick > 0 && o.quick <= E.MOST_QUICK && !o.block.isDetached) I.set(a, o.quick);
        else if (o instanceof JSArray && !o.sparse) I.set(a, o.elems.length);
        else if (o instanceof E.DoubleArray && o.hasDoubles && o.doubles.length === o.sparseLength) I.set(a, o.doubles.length);
        else giveUp();
        continue;
      }
      case K.NumberOfList: {
        const o = V.get(b), k = Ix.get(c);
        if (o instanceof E.TypedArray) {
          const all = o.block.bytes, kind = o.kind, from = o.offset;
          if (k >= o.quick) giveUp();
          else if (kind === E.Elem.F32 && from + 4 * k + 4 <= all.length) D.set(a, floatOf32(load32(all, from + 4 * k)));
          else if (kind === E.Elem.F64 && from + 8 * k + 8 <= all.length) D.set(a, floatOf(load64(all, from + 8 * k)));
          else if (kind <= E.Elem.Clamped && from + k < all.length) D.set(a, kind === E.Elem.I8 ? (all[from + k] << 24) >> 24 : all[from + k]);
          else if (kind <= E.Elem.U16 && from + 2 * k + 2 <= all.length) D.set(a, kind === E.Elem.I16 ? (load16(all, from + 2 * k) << 16) >> 16 : load16(all, from + 2 * k));
          else if (kind <= E.Elem.U32 && from + 4 * k + 4 <= all.length) D.set(a, kind === E.Elem.I32 ? load32(all, from + 4 * k) | 0 : load32(all, from + 4 * k));
          else giveUp();
          continue;
        }
        const v = !(o instanceof JSArray) ? EMPTY : isInside(k, o.elems.length) ? o.elems[k] : o instanceof E.DoubleArray && isInside(k, o.doubles.length) ? o.doubles[k] : EMPTY;
        if (typeof v === "number") D.set(a, v);
        else giveUp();
        continue;
      }
      case K.PutInTyped: {
        const o = V.get(a);
        if (!(o instanceof E.TypedArray)) { giveUp(); continue; }
        const k = Ix.get(b), all = o.block.bytes, kind = o.kind, from = o.offset;
        if (k >= o.quick) giveUp();
        else if (kind === E.Elem.F32 && from + 4 * k + 4 <= all.length) store32(all, from + 4 * k, bitsOf32(Math.fround(D.get(c))));
        else if (kind === E.Elem.F64 && from + 8 * k + 8 <= all.length) store64(all, from + 8 * k, rawBitsOf(D.get(c)));
        else if (kind <= E.Elem.Clamped && from + k < all.length) all[from + k] = kind === E.Elem.Clamped ? E.clamped(D.get(c)) : I.get(d) & 255;
        else if (kind <= E.Elem.U16 && from + 2 * k + 2 <= all.length) store16(all, from + 2 * k, I.get(d) & 0xffff);
        else if (kind <= E.Elem.U32 && from + 4 * k + 4 <= all.length) store32(all, from + 4 * k, I.get(d) >>> 0);
        else giveUp();
        continue;
      }
      case K.SortFew: atLength(); if (!E.sortFewNumbers(A.get(a), x !== 0)) giveUp(); continue;
      case K.PushDouble: {
        const o = N.get(b), n = o.doubles.length;
        if (o.hasDoubles && n === o.sparseLength && n < 0x1000000) I.set(a, (o.sparseLength = o.doubles.push(D.get(c))) | 0);
        else giveUp();
        continue;
      }
      case K.PopDouble: {
        const o = N.get(b), n = o.doubles.length;
        if (n === 0 || n !== o.sparseLength) giveUp();
        else {
          D.set(a, o.doubles[n - 1]);
          o.doubles.pop();
          o.planned = o.sparseLength = n - 1;
        }
        continue;
      }
      case K.ListWalked: { const o = J.get(b).array; if (o !== null) V.set(a, o); else giveUp(); continue; }
      case K.PlaceOfWalker: { const i = J.get(b).index; if (i <= 0x7fffffff) I.set(a, i | 0); else giveUp(); continue; }
      case K.MoveWalker: J.get(a).index = I.get(b); continue;
      case K.EndWalk: J.get(a).array = null; continue;
      case K.ModUint: { const q = I.get(c); if (q > 0) I.set(a, (Ix.get(b) % q) | 0); else giveUp(); continue; }
      case K.PeekTurned32: { const all = B.get(b).bytes, at = Ix.get(c); if (at + 4 <= all.length) D.set(a, floatOf32(swap32(load32(all, at)))); else giveUp(); continue; }
      case K.PeekTurned64: { const all = B.get(b).bytes, at = Ix.get(c); if (at + 8 <= all.length) D.set(a, floatOf(swap64(load64(all, at)))); else giveUp(); continue; }
      case K.PokeTurned32: { const all = B.get(a).bytes, at = Ix.get(b); if (at + 4 <= all.length) store32(all, at, swap32(bitsOf32(Math.fround(Dx.get(c))))); else giveUp(); continue; }
      case K.PokeTurned64: { const all = B.get(a).bytes, at = Ix.get(b); if (at + 8 <= all.length) store64(all, at, swap64(rawBitsOf(Dx.get(c)))); else giveUp(); continue; }
      case K.WidenOdd: Dx.set(a, +rawOf32(int(rawBitsOf(Dx.get(b)) & 0xffffffffn))); continue;
      default:
        giveUp();
    }
  }
  return floatOf(0n);
}
