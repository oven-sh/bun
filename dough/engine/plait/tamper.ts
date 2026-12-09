"use dough";
// For tests: once in so many words the plan is wrong, mostly so that it is not refused.
import { getenv, needsOf, traitsOf } from "dough";
import { K } from "./cases.ts";
import { plaited } from "./forms.ts";
import type { Plaited } from "./forms.ts";
import { caseOfForm, quickForm } from "./graph.ts";
import { ASIDE, ROW, Word } from "./plan.ts";

export const shown = getenv("DOUGH_PLAIT_SHOW");
const sabotage = Number(getenv("DOUGH_PLAIT_SABOTAGE") ?? 0) >>> 0;
let seed = (Number(getenv("DOUGH_WEAVE_SEED") ?? 1) | 1) >>> 0;
const isCrude = seed % 8 === 1;
const aimsAtFields = seed % 16 === 3;

function below(n: int): u32 {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return ((seed >>> 8) % n) >>> 0;
}

const needs = (stencil: u32, word: u8): u32 => needsOf<Plaited>(plaited, stencil, word);
const traits = (stencil: u32): u32 => traitsOf<Plaited>(plaited, stencil);
const isFixed = (stencil: u32): boolean => stencil === ROW || caseOfForm(needs(stencil, 5)) >> 4 === K.Move >> 4;

/** One that asks the same of its spools and goes the same ways. */
function another(it: u32): u32 {
  const all: u32[] = [];
  const goesAlike = (i: u32): boolean => needs(i, 5) >> 17 === needs(it, 5) >> 17 && ((traits(i) ^ traits(it)) & (4 << 24)) === 0;
  for (let i: u32 = 0; needs(i, 5) !== 0; i++) {
    if (traits(i) !== 0 && goesAlike(i) && ([0, 1, 2, 3, 4] as u8[]).every(k => needs(i, k) === needs(it, k))) all.push(i);
  }
  return all[below(all.length)];
}

function changeUnit(plan: Uint32Array, at: int, unit: int): void {
  const stencil = plan[at] & ROW;
  const [word, shift] = [at + (unit >> 1), 16 * (unit & 1)];
  const isName = unit < 5 && (((needs(stencil, 0) | needs(stencil, 1)) >>> (8 * (unit - 1))) & 255) !== 0;
  const isSewn = ((needs(stencil, unit < 4 ? 2 : 3) >>> (8 * (unit & 3))) & 255) !== 0;
  let other = below(plan.length >> 3) * Word.Count;
  for (let n = 0; n < 200 && isSewn && (plan[other] & ROW) !== stencil; n++) other = below(plan.length >> 3) * Word.Count;
  if (isSewn || below(4) === 0) plan[word] = ((plan[word] & ~(0xffff << shift)) | (plan[other + (unit >> 1)] & (0xffff << shift))) >>> 0;
  else if (!isName || below(8) === 0) plan[word] = (plan[word] ^ (below(isName ? 8 : 2 << below(15)) << shift)) >>> 0;
}

const caseOf = (stencil: u32): int => (stencil === ROW ? 0 : caseOfForm(needs(stencil, 5)));
const isOfField = (stencil: u32): boolean => caseOf(stencil) >= K.ValueInField && caseOf(stencil) <= K.BornFitted;

function aimAtFields(plan: Uint32Array): void {
  const [all, forms] = [[] as int[], [] as u32[]];
  for (let at = 0; at < plan.length; at += Word.Count) if (isOfField(plan[at] & ROW)) all.push(at);
  for (let i: u32 = 0; needs(i, 5) !== 0; i++) if (traits(i) !== 0 && isOfField(i)) forms.push(i);
  const take = (to: int, from: int, unit: int, bits: u32): void => void (plan[to + (unit >> 1)] = ((plan[to + (unit >> 1)] & ~(bits << (16 * (unit & 1)))) | (plan[from + (unit >> 1)] & (bits << (16 * (unit & 1))))) >>> 0);
  for (const at of all) {
    const [how, other, stencil, mark] = [below(sabotage), all[below(all.length)], plan[at] & ROW, plan[at + 2] >>> 24];
    const like = forms.filter(it => (how === 0 ? caseOf(it) === caseOf(stencil) : needs(it, 1) === needs(stencil, 1) && needs(it, 4) === needs(stencil, 4)));
    if (how < 2) plan[at] = (plan[at] & ~ROW) >>> 0 | like[below(like.length)];
    else if (how === 2) for (const it of all) for (const unit of plan[it + 2] >>> 24 === mark ? [3, 4, 6] : []) take(it, other, unit, 0xffff);
    else if (how < 7) take(at, other, [7, 5, 5, 6][how - 3], [0xffff, 0xff00, 0xff, 0xffff][how - 3]);
  }
}

export function tamper(plan: Uint32Array, known: Uint8Array): void {
  if (sabotage === 0) return;
  if (aimsAtFields) return aimAtFields(plan);
  for (let at = 0; at < plan.length; at += Word.Count) {
    const [stencil, how] = [plan[at] & ROW, below(sabotage)];
    if (how > 7 || (isFixed(stencil) && !isCrude)) continue;
    const isCheck = needs(stencil, 1) === 0 && needs(stencil, 4) >> 16 === 0;
    if (how < 4) changeUnit(plan, at, 1 + below(7));
    else if (how === 4 && stencil !== ROW) plan[at] = (plan[at] & ~ROW) >>> 0 | (isCheck ? quickForm(K.Jump, 0, false) - 1 : another(stencil));
    else if (how === 5 && stencil !== ROW) plan[at] = (plan[at] & ~ROW) >>> 0 | another(stencil);
    else if (how === 6 && isCheck && plan[at + Word.Target] !== 0) plan[at + Word.Next] = plan[at + Word.Target];
    else if (how === 6) plan[at + Word.Place] ^= ASIDE;
    else if (isCrude) plan[at + Word.Place + below(4)] = below(plan.length >> 3);
  }
  for (let at = 0; isCrude && at < known.length; at++) if (known[at] !== 0 && below(sabotage) === 0) known[at] = below(18);
}
