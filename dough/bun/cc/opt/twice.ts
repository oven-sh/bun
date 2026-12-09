// A test that is made again, with ways that bring what they have brought, leads to the same value.
import { int } from "dough";
import { Place } from "./build.ts";
import { Block, eachOperand, Fl, Fn, Ins, Op, resolved } from "./ir.ts";

const DEPTH = 3;

export class Outcomes {
  private readonly seen = new Map<string, Ins>();
  private hasCall = false;

  constructor(private readonly fn: Fn) {}

  private dependsOnArguments(i: Ins): boolean {
    if (i.op !== Op.Call || (i.fl & (Fl.Direct | Fl.Reads | Fl.Writes | Fl.Stays)) !== Fl.Direct) return false;
    const site = this.fn.sites[i.y];
    return site.results.length === 1 && site.places.every(it => (it & (Place.Copy | Place.Fills)) === 0);
  }

  /** How it is made on the way. Empty if that cannot be told. */
  private nameOf(of: Ins, way: Block, depth: int): string {
    const v = resolved(of);
    if (v.floats || v.block !== way) return v.op === Op.Undef ? "" : `${v.id}`;
    const isCall = this.dependsOnArguments(v);
    if (depth === 0 || !(isCall || (v.isPure && v.op < Op.Lanes))) return "";
    this.hasCall ||= isCall;
    const parts = [`${v.op} ${v.ty} ${v.x} ${v.imm}`];
    eachOperand(v, it => void parts.push(this.nameOf(it, way, depth - 1)));
    return parts.includes("") ? "" : `(${parts.join()})`;
  }

  /** One that is there already, or else itself. Without calls, it is going to be a choice between values. */
  number(phi: Ins): Ins {
    const [b, fork] = [phi.block, phi.block.idom];
    if (b.pred.length !== 2 || fork.end.op !== Op.Branch || !b.pred.some(it => it.calls && it !== fork)) return phi;
    if (!b.pred.every(it => it.order < b.order && (it === fork || (it.pred.length === 1 && it.pred[0] === fork && it.succ.length === 1))))
      return phi;
    const yes = fork.succ[0] === b ? b.pred.indexOf(fork) : b.pred.indexOf(fork.succ[0]);
    if (yes < 0 || b.pred[0] === b.pred[1]) return phi;
    this.hasCall = false;
    const names = [yes, 1 - yes].map(n => this.nameOf(phi.args[n], b.pred[n] === fork ? b : b.pred[n], DEPTH));
    if (!this.hasCall || names.includes("")) return phi;
    const name = `${resolved(fork.end.a).id} ${phi.ty} ${names.join()}`;
    const known = this.seen.get(name);
    if (known !== undefined && known.op === Op.Phi && known !== phi && known.block.dominates(b)) return known;
    this.seen.set(name, phi);
    return phi;
  }
}
