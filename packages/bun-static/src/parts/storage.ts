// Where a function notes the top of the region, and where it puts that back. See static_tier/owned.h.

import type { RegInstr } from "../ssa";
import type { Block } from "./flow";
import type { IrInstr } from "./ir";
import type { Site } from "./owned";

/** Stands for the function, where the id of a loop's head could be. */
export const WHOLE = -1;
/** In bytes: the most that one object takes of a frame, and that all do. */
export const [MAX_FRAMED, MAX_FRAME] = [512, 2048];
/** Only so many loops of a function are looked at. */
const MAX_LOOPS = 16;

const after = (b: Block): Block[] => (b.handler ? [...b.succs, b.handler] : b.succs);
function closure(first: Iterable<Block>, next: (b: Block) => Block[]) {
  const all = new Set(first);
  for (const b of all) for (const other of next(b)) all.add(other);
  return all;
}

/** Of one copy of a function. */
export class Storage {
  /** The blocks that note the top when they begin. Nothing has been taken on any way to them. */
  opens = new Set<Block>();
  /** Those that put it back, if they return. */
  closes = new Set<Block>();
  /** The heads of the loops that put it back, to what each block in front of them has noted at its end. */
  loops = new Map<Block, Set<Block>>();
  /** For the emitter: the variable of each of those scopes, and their lines, which are void unless the region `isUsed`. */
  variables = new Map<number, number>();
  lines: number[] = [];
  isUsed = false;
  /** With --check, a variable for where each site has its object in the frame. */
  framed = new Map<Site, number>();
  /** What may allocate in the region. */
  takers = new Set<RegInstr>();
  /** By the id of a block, a bit for each box that it drops. */
  drops = new Map<number, number>();
  /** The lines of the slots that a site owns. Each with the first note that a call has while it is in use. */
  slots: [line: number, site: Site, since: number][] = [];
  /** The index of each instruction that is emitted, with the notes of its calls. */
  steps: [index: number, from: number, to: number][] = [];
  /** The indices of the instructions that stretches lead to. */
  exits: number[] = [];
  #repeated?: Set<Block>;

  /** The blocks are in reverse postorder. */
  constructor(
    public blocks: Block[],
    public sites: Map<number, Site>,
    public firstNote = 0,
  ) {
    for (const { box } of sites.values())
      for (const id of box?.drops ?? []) this.drops.set(id, this.drops.get(id)! | (1 << box!.slot));
  }
  siteOf(i: RegInstr) {
    const site = this.sites.get(i.dst);
    return site?.index === (i as IrInstr).index ? site : undefined;
  }
  /** The bounds of the ranges of notes in which a slot is in use. Those of this copy end at "end". See AOTStaticCode.h. */
  lifetimeOf({ needed, index: maker }: Site, since: number, end: number) {
    const bounds = [this.firstNote];
    for (let [index, from, to] of this.steps) {
      if (index === maker && from < since && since <= to) to = since;
      else if (needed!.some(([first, last]) => !(index < first || index >= last))) continue;
      bounds.at(-1) === from ? (bounds[bounds.length - 1] = to) : bounds.push(from, to);
    }
    return [...bounds, end];
  }
  isNeededAtExit({ needed, index: maker }: Site) {
    return this.exits.some(exit => exit !== maker && needed?.some(([first, last]) => first <= exit && exit < last));
  }
  /** It errs on the side of yes. */
  isRepeated(b: Block) {
    if (!this.#repeated) {
      const position = new Map(this.blocks.map((b, n) => [b, n]));
      let first = Infinity;
      const isInLoop = (b: Block) =>
        position.get(b)! >= (first = Math.min(first, ...after(b).map(to => position.get(to)!)));
      this.#repeated = new Set(this.blocks.toReversed().filter(isInLoop));
    }
    return this.#repeated.has(b);
  }
  place(mayTake: (i: RegInstr, site: Site, b: Block) => boolean) {
    const taking: [Block, Site][] = [];
    for (const b of this.blocks)
      for (const i of b.instrs) {
        const site = this.siteOf(i);
        if (site && mayTake(i, site, b)) (this.takers.add(i), taking.push([b, site]));
      }
    if (!taking.length) return;
    // What the caller owns keeps all that is below it.
    if (taking.every(([, site]) => site.home !== "caller")) {
      const behind = closure(
        taking.flatMap(([b]) => after(b)),
        after,
      );
      if (behind.has(this.blocks[0])) return this.takers.clear();
      this.closes = new Set([...behind, ...taking.map(([b]) => b)]);
      this.opens = new Set(
        this.blocks.filter(b => !behind.has(b) && (this.closes.has(b) || after(b).some(to => behind.has(to)))),
      );
    }

    const ids = new Set(taking.map(([, site]) => site.loop));
    const heads = this.blocks.filter(b => ids.has(b.id)).slice(0, MAX_LOOPS);
    const before = new Map(heads.length ? this.blocks.map(b => [b, [] as Block[]]) : []);
    for (const b of before.keys()) for (const to of after(b)) before.get(to)!.push(b);
    for (const head of heads) {
      const [ways, position] = [before.get(head)!, this.blocks.indexOf(head)];
      const body = closure([head, ...ways.filter(b => this.blocks.includes(b, position))], b =>
        b === head ? [] : before.get(b)!,
      );
      // A coroutine may come back in the middle.
      if (body.has(this.blocks[0]) || ways.some(b => b.handler === head)) continue;
      if (taking.every(([b, site]) => !body.has(b) || site.loop === head.id)) this.loops.set(head, body);
    }
  }
}
