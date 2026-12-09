"use dough";
import { Block, Fn, Place, Proj, VK, Var } from "./ir.ts";

export class Body {
  constructor(
    readonly params: Var[],
    readonly vars: Var[],
    readonly blocks: Block[],
  ) {}

  giveTo(fn: Fn): void {
    fn.params = this.params.slice();
    fn.vars = this.vars.slice();
    fn.blocks = this.blocks.slice();
  }
}

function copyOfVariable(v: Var): Var {
  const c = new Var(v.id, v.kind, v.type);
  c.name = v.name;
  c.own = v.own;
  c.using = v.using;
  c.index = v.index;
  c.slot = v.slot;
  c.isAddress = v.isAddress;
  c.addressed = v.addressed;
  c.zeroed = v.zeroed;
  c.defs = v.defs;
  c.isGhost = v.isGhost;
  c.isWide = v.isWide;
  c.pos = v.pos;
  return c;
}

/** `fn` gets a copy of what it has. */
export function setAside(fn: Fn): Body {
  const original = new Body(fn.params.slice(), fn.vars.slice(), fn.blocks.slice());
  const vars = new Map<Var, Var>();
  const blocks = new Map<Block, Block>();
  for (const v of fn.vars) vars.set(v, copyOfVariable(v));
  for (const b of fn.blocks) blocks.set(b, new Block(b.id));
  const map = (v: Var): Var => (v.kind === VK.Const || v.kind === VK.Global ? v : vars.get(v)!);
  const maybe = (v: Var | null): Var | null => (v === null ? null : map(v));
  const target = (b: Block | null): Block | null => (b === null ? null : (blocks.get(b) ?? null));
  for (const [b, copy] of blocks) {
    copy.order = b.order;
    copy.isLoop = b.isLoop;
    copy.loopEnd = b.loopEnd;
    copy.reachable = b.reachable;
    copy.cold = b.cold;
    copy.after = target(b.after);
    for (const ins of b.ins) {
      const c = ins.clone();
      c.origin = ins.origin;
      c.doubted = ins.doubted;
      c.isWithin = ins.isWithin;
      c.dst = maybe(ins.dst);
      c.a = maybe(ins.a);
      c.b = maybe(ins.b);
      c.args = ins.args.map(map);
      const place = ins.place;
      if (place !== null) {
        const steps = place.projs.map(s => {
          if (s.index === null) return s;
          const step = new Proj(s.kind, null, map(s.index), s.from, s.type);
          step.checked = s.checked;
          return step;
        });
        c.place = new Place(map(place.base), place.deref, steps, place.type);
      }
      c.handler = target(ins.handler);
      c.to = target(ins.to);
      c.other = target(ins.other);
      c.targets = ins.targets.map(t => blocks.get(t)!);
      copy.ins.push(c);
    }
  }
  new Body(fn.params.map(map), fn.vars.map(map), [...blocks.values()]).giveTo(fn);
  return original;
}
