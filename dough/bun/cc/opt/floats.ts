// Bits that are only loaded, stored, joined, flipped and taken for a float stay in the registers for floats.
import { Fn, Ins, Op, resolved, Ty } from "./ir.ts";
import { sweep } from "./order.ts";

const signIn = (ty: Ty): i64 => (ty === Ty.I32 ? -0x80000000n : -0x8000000000000000n);
export const takes = (i: Ins): boolean => i.op === Op.Bitcast && (i.ty === Ty.F32 || i.ty === Ty.F64) && resolved(i.a).ty === i.ty - 2;
export const isGiven = (v: Ins): boolean => v.op === Op.Bitcast && v.isInt && v.a.ty === v.ty + 2;
const flips = (v: Ins): boolean => v.isInt && ((v.op === Op.Xor && v.b.isConst) || (v.op === Op.And && v.b.is(~signIn(v.ty))));
const canFloat = (v: Ins): boolean => v.op === Op.Phi || flips(v) || (v.op === Op.Load && v.x === v.ty && !v.writes);
const sourcesOf = (v: Ins): Ins[] => (v.op === Op.Phi ? v.args.slice() : v.op === Op.Load ? [] : [v.a]);

export function eachIn(fn: Fn, visit: (i: Ins) => void): void {
  for (const b of fn.blocks) for (let i = b.first; i !== null; i = i.next) visit(i);
}

/** Of those, all that have to do with nothing else */
function prune(fn: Fn, web: Set<Ins>): void {
  for (let before = 0; web.size !== before && web.size > 0;) {
    before = web.size;
    const uses = new Map<Ins, i32>();
    const note = (v: Ins): void => void (web.has(v) && uses.set(v, (uses.get(v) ?? 0) + 1));
    for (const v of web) for (const from of sourcesOf(v)) note(from);
    eachIn(fn, i => void (takes(i) ? note(i.a) : i.op === Op.Store && i.x === i.b.ty && note(i.b)));
    const fits = (v: Ins): boolean => web.has(v) || isGiven(v) || v.isConst;
    for (const v of [...web].filter(it => uses.get(it) !== it.uses || !sourcesOf(it).every(fits))) web.delete(v);
  }
}

export function keepFloats(fn: Fn): void {
  const [taking, giving]: Ins[][] = [[], []];
  if (!fn.isStencil)
    eachIn(fn, i => void (takes(i) ? canFloat(resolved(i.a)) && taking.push(i) : flips(i) && isGiven(resolved(i.a)) && giving.push(i)));
  if (taking.length + giving.length === 0) return;
  sweep(fn);
  const web = new Set<Ins>([...taking.map(i => i.a).filter(canFloat), ...giving.filter(i => i.uses > 0)]);
  for (const v of web) for (const from of sourcesOf(v)) if (canFloat(from)) web.add(from);
  prune(fn, web);
  if (web.size === 0) return;
  const asFloat = (v: Ins): Ins =>
    v.isConst ? fn.float(Op.FConst, v.ty + 2, 0, v.ty === Ty.I32 ? v.imm & 0xffffffffn : v.imm) : web.has(v) ? v : v.a;
  for (const i of taking) if (web.has(i.a)) i.to = i.a;
  eachIn(fn, i => void (i.op === Op.Store && web.has(i.b) && (i.x += 2)));
  for (const v of web) {
    if (v.op === Op.Phi) for (let k = 0; k < v.args.length; k++) v.args[k] = asFloat(v.args[k]);
    else if (v.op === Op.Load) v.x += 2;
    else if (v.op === Op.Xor && !v.b.is(signIn(v.ty))) [v.a, v.b] = [asFloat(v.a), asFloat(v.b)];
    else [v.a, v.op, v.n] = [asFloat(v.a), v.op === Op.Xor ? Op.Neg : Op.FAbs, 1];
  }
  for (const v of web) [v.ty, v.known, v.facts] = [v.ty + 2, null, null];
  sweep(fn);
}
