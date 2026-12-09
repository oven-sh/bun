"use dough";
import { weak } from "dough";
import { Cache, Loose, NO_SHAPE, NOBODY, Shape } from "./index.ts";
import type { JS } from "./index.ts";

export const enum Knows {
  Own,
  Value,
  Inherited,
  Getter,
  Adding,
  Setter,
}

/** Three more shapes that a cache knows, in 64 bytes as well */
export abstract class More {
  /** 8 times the slot, and what it `Knows` */
  readonly whats: Inline<Uint16Array, 3> = new Uint16Array(3);
  readonly shapes: Inline<Lasting<Shape[]>, 3> = [NO_SHAPE, NO_SHAPE, NO_SHAPE];

  find(shape: Shape): Int<-1, 2> {
    "use inline";
    return this.shapes[0] === shape ? 0 : this.shapes[1] === shape ? 1 : this.shapes[2] === shape ? 2 : -1;
  }

  hasOwn(i: Int<0, 2>): boolean {
    return (this.whats[i] & 7) === Knows.Own;
  }

  /** A place that can be had, or -1 */
  room(): Int<-1, 2> {
    for (let i = 0; i < 3; i++) if (this.shapes[i] === NO_SHAPE || this.shapes[i].isReplaced) return i;
    return -1;
  }

  /** False if it is full. */
  add(shape: Shape, slot: int): boolean {
    const i = this.room();
    return i >= 0 && slot < 8192 && this.put(i, shape, slot & 8191, Knows.Own);
  }

  forget(alsoOwn: boolean): void {
    for (let i = 0; i < 3; i++) if (alsoOwn || !this.hasOwn(i)) this.put(i, NO_SHAPE, 0, Knows.Own);
  }

  forgetIf(isGone: (shape: Shape) => boolean): boolean {
    let has = false;
    for (let i = 0; i < 3; i++) if (isGone(this.shapes[i])) has = this.put(i, NO_SHAPE, 0, Knows.Own);
    return has;
  }

  /** False if the slot is too far. */
  protected put(i: Int<0, 2>, shape: Shape, slot: u16, how: Knows): boolean {
    if (slot > 8191) return false;
    this.shapes[i] = shape;
    this.whats[i] = shape === NO_SHAPE ? 0 : slot * 8 + how;
    this.clear(i);
    return true;
  }

  protected abstract clear(i: Int<0, 2>): void;
  /** That part of `c`. False if it cannot. */
  abstract take(i: Int<0, 2>, c: Cache, own: boolean): boolean;
  abstract tell(i: Int<0, 2>, c: Cache): void;
  abstract copy(): More;
}

export class MoreLoads extends More {
  /** The value, or the holder */
  readonly found: Inline<Lasting<JS[]>, 3> = [undefined, undefined, undefined];

  protected clear(i: Int<0, 2>): void {
    this.found[i] = undefined;
  }

  take(i: Int<0, 2>, c: Cache, own: boolean): boolean {
    if (own) return this.put(i, c.own, c.slot, Knows.Own);
    const knows = c.known !== NO_SHAPE;
    if (!(knows ? this.put(i, c.known, 0, Knows.Value) : this.put(i, c.other, c.otherSlot, c.isAccessor ? Knows.Getter : Knows.Inherited))) return false;
    if (this.shapes[i] !== NO_SHAPE) this.found[i] = knows ? c.value : c.holder;
    return true;
  }

  tell(i: Int<0, 2>, c: Cache): void {
    const shape = this.shapes[i], how = this.whats[i] & 7, slot = this.whats[i] >> 3, knows = how === Knows.Value;
    if (how === Knows.Own) return c.findsIn(shape, slot);
    [c.known, c.other] = knows ? [shape, NO_SHAPE] : [NO_SHAPE, shape];
    c.value = knows ? this.found[i] : undefined;
    c.holder = knows ? NOBODY : (this.found[i] as Loose);
    c.otherSlot = slot;
    c.isAccessor = how === Knows.Getter;
  }

  copy(): More {
    const it = new MoreLoads();
    for (let i = 0; i < 3; i++) [it.shapes[i], it.whats[i], it.found[i]] = [this.shapes[i], this.whats[i], this.found[i]];
    return it;
  }
}

export const MOST_OTHERS = 8;

/** Of a cache that is full */
export class MostLoads extends MoreLoads {
  private readonly others: Weak<Shape> = weak<Shape>(MOST_OTHERS);
  isOver = false;

  constructor(like: MoreLoads) {
    super();
    for (let i = 0; i < 3; i++) [this.shapes[i], this.whats[i], this.found[i]] = [like.shapes[i], like.whats[i], like.found[i]];
  }

  note(shape: Shape): void {
    for (let i = 0; i < MOST_OTHERS; i++) if ((this.others[i] ??= shape) === shape) return;
    this.isOver = true;
  }

  /** The first for which it has had no room */
  get missed(): Shape[] {
    const all: Shape[] = [];
    for (let i = 0; i < MOST_OTHERS; i++) if (this.others[i] != null) all.push(this.others[i]!);
    return all;
  }
}

export class MoreStores extends More {
  /** The shape that it gets, or one whose prototype has the setter */
  readonly then: Inline<Lasting<Shape[]>, 3> = [NO_SHAPE, NO_SHAPE, NO_SHAPE];

  protected clear(i: Int<0, 2>): void {
    this.then[i] = NO_SHAPE;
  }

  take(i: Int<0, 2>, c: Cache, own: boolean): boolean {
    if (own) return this.put(i, c.own, c.slot, Knows.Own);
    let then = c.known;
    const adds = c.other !== NO_SHAPE || then === NO_SHAPE;
    for (let proto = then.proto; !adds && proto !== c.holder; proto = then.proto) {
      if (proto === null) return false;
      then = proto.shape;
    }
    if (!this.put(i, adds ? c.other : c.known, c.otherSlot, adds ? Knows.Adding : Knows.Setter)) return false;
    this.then[i] = then;
    return true;
  }

  tell(i: Int<0, 2>, c: Cache): void {
    const shape = this.shapes[i], how = this.whats[i] & 7, slot = this.whats[i] >> 3;
    if (how === Knows.Own) return c.findsIn(shape, slot);
    if (how === Knows.Adding) return c.addsTo(shape, this.then[i], slot);
    [c.known, c.other] = [shape, NO_SHAPE];
    c.holder = this.then[i].proto as Loose;
    c.otherSlot = slot;
  }

  copy(): More {
    const it = new MoreStores();
    for (let i = 0; i < 3; i++) [it.shapes[i], it.whats[i], it.then[i]] = [this.shapes[i], this.whats[i], this.then[i]];
    return it;
  }
}
