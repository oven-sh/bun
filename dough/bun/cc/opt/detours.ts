// Ways through a turn that are hardly ever taken, and only compute something. While a loop is looked at for vectors they are not there.
import { Block, Cc, Ins, Loop, Op } from "./ir.ts";

const MOST = 4;

export class Detour {
  readonly test: Ins;
  readonly ways: Block[];

  constructor(
    readonly at: Block,
    readonly isIfHolds: boolean,
  ) {
    this.test = at.end.a;
    this.ways = at.succ.slice();
  }

  get to(): Block {
    return this.ways[this.isIfHolds ? 0 : 1];
  }
}

function onlyComputes(loop: Loop, b: Block): boolean {
  for (let i = b.first!; i !== b.end; i = i.next!) if (!i.isIdle) return false;
  return (b.end.op === Op.Jump || b.end.op === Op.Branch) && b.succ.every(s => loop.has(s) && s !== loop.head);
}

/** Whether what goes round is NaN */
function doubtsCarried(loop: Loop, b: Block): boolean {
  const c = b.end.a;
  if (b.end.op !== Op.Branch || c.op !== Op.Cmp || c.a.isInt || (c.x !== Cc.Unord && c.x !== Cc.Ord)) return false;
  return (loop.head.phis.includes(c.a) || loop.head.phis.includes(c.b)) && b.succ.every(s => loop.has(s) && s !== loop.head);
}

export class Detours {
  readonly all: Detour[] = [];
  private readonly blocks: Block[];
  private readonly joins = new Map<Block, Block[]>();
  private readonly brought = new Map<Ins, Ins[]>();

  /** Until `reopen`. Needs the shape, and to know what is cold. */
  constructor(private readonly loop: Loop) {
    this.blocks = loop.blocks.slice();
    const [cold, warm] = [this.blocks.filter(b => b.isCold), this.blocks.filter(b => !b.isCold)];
    const doubts = (b: Block): boolean => doubtsCarried(loop, b) && b.succ[b.end.a.x === Cc.Unord ? 0 : 1].pred.length > 1;
    const from = warm.filter(b => b.succ.some(s => cold.includes(s)) || doubts(b));
    if (from.length > MOST || !cold.every(b => onlyComputes(loop, b))) return;
    if (!cold.some(b => b.calls) && !from.some(b => doubtsCarried(loop, b))) return;
    if (!from.every(b => b.end.op === Op.Branch && b.succ[0] !== b.succ[1] && b.succ.some(s => warm.includes(s) && s !== loop.head)))
      return;
    for (const b of from) this.all.push(new Detour(b, b.succ.some(s => s.isCold) ? b.succ[0].isCold : b.end.a.x === Cc.Unord));
    for (const b of warm) {
      const stays = b.pred.map(p => !cold.includes(p) && !this.all.some(it => it.at === p && it.to === b));
      if (!stays.includes(false)) continue;
      for (const phi of b.phis) {
        this.brought.set(phi, phi.args.slice());
        phi.list = phi.args.filter((_, n) => stays[n]);
      }
      this.joins.set(b, b.pred.slice());
      b.pred = b.pred.filter((_, n) => stays[n]);
    }
    for (const it of this.all) {
      it.at.succ = it.ways.filter(s => s !== it.to);
      [it.at.end.op, it.at.end.n] = [Op.Jump, 0];
    }
    loop.blocks.length = 0;
    for (const b of warm) loop.blocks.push(b);
  }

  reopen(): void {
    for (const [phi, args] of this.brought) phi.list = args.slice();
    for (const [b, pred] of this.joins) b.pred = pred.slice();
    for (const it of this.all) {
      it.at.succ = it.ways.slice();
      [it.at.end.op, it.at.end.n] = [Op.Branch, 1];
    }
    this.loop.blocks.length = 0;
    for (const b of this.blocks) this.loop.blocks.push(b);
  }
}
