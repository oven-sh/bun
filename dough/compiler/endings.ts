"use dough";
import { countDefinitions } from "./inline.ts";
import { Block, Fn, Ins, Op, Place, VK, Var } from "./ir.ts";
import { isPure } from "./order.ts";
import { eachOperand } from "./template.ts";

/** A store to a window, after what computes the value. */
class Piece {
  constructor(
    readonly key: string,
    readonly ins: Ins[],
  ) {}
}

class Ending {
  constructor(
    readonly block: Block,
    readonly window: Var,
    readonly pieces: Piece[],
  ) {}
}

/** What is done here is followed by what `parent` does. */
class Node {
  readonly children = new Map<string, Node>();
  users = 0;
  isEntered = false;
  block: Block | null = null;
  constructor(
    readonly parent: Node | null,
    readonly piece: Piece | null,
  ) {}
}

function canMove(ins: Ins): boolean {
  return ins.dst !== null && ins.dst.defs === 1 && ins.dst.uses === 1 && isPure(ins) && (ins.place === null || ins.isStable) && !ins.name.startsWith("stack");
}

/** Empty if it depends on something that has to stay in the block. */
function describe(v: Var, here: Map<Var, Ins>, into: Ins[]): string {
  const def = here.get(v);
  if (def === undefined) return v.spelled();
  if (!canMove(def)) return "";
  let text = "(" + [def.op, def.sub, def.name, v.type.id, def.ty?.id ?? "", def.wraps, def.checked].join();
  let moves = true;
  eachOperand(def, operand => {
    const part = describe(operand, here, into);
    moves &&= part !== "";
    text += " " + part;
  });
  const place = def.place;
  if (place !== null) for (const s of place.projs) text += " ." + s.kind + (s.field?.key ?? "");
  into.push(def);
  return moves ? text + ")" : "";
}

/** A list that is always there. */
function isAtHand(list: Var): boolean {
  return list.def?.op === Op.Load && list.def.place!.base.name === "handed";
}

function endingOf(b: Block): Ending | null {
  if (!b.cold || b.last().op !== Op.Jmp) return null;
  const here = new Map<Var, Ins>();
  for (const ins of b.ins) if (ins.dst !== null) here.set(ins.dst, ins);
  let window: Var | null = null;
  const pieces: Piece[] = [], stored = new Set<number>();
  for (let i = b.ins.length - 2; i >= 0; i--) {
    const ins = b.ins[i];
    if (ins.op !== Op.Store) {
      if (ins.dst !== null && isPure(ins) && (ins.op !== Op.Load || ins.isStable)) continue;
      break;
    }
    const place = ins.place!;
    const at = place.projs.length === 1 ? place.projs[0].index : null;
    window ??= place.base;
    if (place.base !== window || window.defs !== 1 || !(window.def?.name === "windowAt" || isAtHand(window)) || at === null || at.kind !== VK.Const || stored.has(at.num)) break;
    stored.add(at.num);
    const all: Ins[] = [];
    const value = describe(ins.a!, here, all);
    if (value !== "") pieces.push(new Piece(at.num + "=" + value, [...all, ins]));
  }
  return window === null || pieces.length === 0 ? null : new Ending(b, window, pieces);
}

function into(load: Ins, v: Var): Ins {
  const c = load.clone();
  c.place = load.place;
  c.module = load.module;
  c.dst = v;
  return c;
}

function share(fn: Fn, endings: Ending[], goal: Block, newBlock: () => Block): void {
  const counts = new Map<string, int>();
  for (const e of endings) for (const p of e.pieces) counts.set(p.key, (counts.get(p.key) ?? 0) + 1);
  const root = new Node(null, null);
  root.block = goal;
  const paths: Node[] = [];
  for (const e of endings) {
    let at = root;
    for (const p of e.pieces.slice().sort((x, y) => counts.get(y.key)! - counts.get(x.key)! || (x.key < y.key ? -1 : 1))) {
      const next: Node = at.children.get(p.key) ?? new Node(at, p);
      at.children.set(p.key, next);
      next.users++;
      at = next;
    }
    paths.push(at);
  }
  const entries = paths.map(end => {
    let at = end;
    while (at !== root && at.users === 1) at = at.parent!;
    at.isEntered = true;
    return at;
  });
  const like = endings[0].window, fetch = isAtHand(like) ? like.def : null;
  const another = (): Var => fn.vars[fn.vars.push(new Var(fn.vars.length, VK.Temp, like.type)) - 1];
  const common = fetch === null ? another() : like;
  const blockOf = (first: Node): Block => {
    const waiting: Node[] = [];
    let at = first;
    for (; at.block === null; at = at.parent!) waiting.push(at);
    let next = at.block;
    let run: Node[] = [];
    for (const n of waiting.reverse()) {
      run.push(n);
      if (n !== first && !n.isEntered && n.children.size === 1) continue;
      const b = newBlock(), window = fetch === null ? common : another();
      if (fetch !== null) b.ins.push(into(fetch, window));
      for (const each of run.reverse()) {
        const store = each.piece!.ins.at(-1)!;
        store.place = new Place(window, true, store.place!.projs.slice(), store.place!.type);
        b.ins.push(...each.piece!.ins);
      }
      const jump = new Ins(Op.Jmp, fn.pos);
      jump.to = next;
      b.ins.push(jump);
      n.block = next = b;
      run = [];
    }
    return next;
  };
  for (let i = 0; i < endings.length; i++) {
    if (entries[i] === root) continue;
    const shared = new Set<string>();
    for (let at = entries[i]; at !== root; at = at.parent!) shared.add(at.piece!.key);
    const moved = new Set<Ins>();
    for (const p of endings[i].pieces) if (shared.has(p.key)) for (const ins of p.ins) moved.add(ins);
    const b = endings[i].block;
    b.ins = b.ins.filter(ins => !moved.has(ins));
    b.last().to = blockOf(entries[i]);
    const mine = endings[i].window;
    if (fetch !== null && (mine.uses -= shared.size) === 0) b.ins = b.ins.filter(ins => ins.dst !== mine);
    if (fetch !== null) continue;
    const pass = new Ins(Op.Mov, fn.pos);
    pass.a = mine;
    pass.dst = common;
    b.ins.splice(b.ins.length - 1, 0, pass);
  }
}

/** The rare cases that store the same values in the same registers before they meet do so together. */
export function shareEndings(fn: Fn): void {
  countDefinitions(fn);
  for (const v of fn.vars) v.uses = 0;
  for (const b of fn.blocks) for (const ins of b.ins) eachOperand(ins, v => void v.uses++);
  const byGoal = new Map<Block, Gc<Ending[]>>();
  for (const b of fn.blocks) {
    const e = endingOf(b);
    if (e === null) continue;
    if (!byGoal.has(b.last().to!)) byGoal.set(b.last().to!, []);
    byGoal.get(b.last().to!)!.push(e);
  }
  let id = fn.blocks.reduce<int>((most, b) => Math.max(most, b.id), 0);
  for (const [goal, endings] of byGoal) {
    if (endings.length < 2 || endings.some(e => isAtHand(e.window) !== isAtHand(endings[0].window))) continue;
    share(fn, endings, goal, () => {
      const b = new Block(++id);
      b.cold = b.isUnsettled = true;
      fn.blocks.push(b);
      return b;
    });
  }
  for (const v of fn.vars) v.uses = 0;
}
