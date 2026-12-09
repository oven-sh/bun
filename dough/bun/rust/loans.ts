// Room for lists that are all dropped when a job is done. The next job finds it in the cache. For what tools/from-rust/exact makes.
"use on demand";
import { lastingOf, soft } from "dough";
import type { Vec } from "./vec.ts";

class Rooms<T extends Copy> {
  readonly all: Lasting<T[]>[] = [];
  readonly isOut: boolean[] = [];
}

abstract class Lender {
  abstract takeBack(): void;
}

const lenders: Lender[] = [];
let isLending = false;

export class Loans<T extends Copy> extends Lender {
  private readonly kept: Weak<Rooms<T>> = soft<Rooms<T>>(1);
  private held: Rooms<T> | null = null;

  lend(list: Pinned<Vec<T>>, size: usize, filler: T): void {
    if (!isLending || size === 0) return list.reserve(size);
    let rooms = this.held;
    if (rooms === null) {
      this.kept[0] = this.held = rooms = this.kept[0] ?? new Rooms<T>();
      lenders.push(this);
    }
    let i = 0;
    while (i < rooms.all.length && (rooms.isOut[i] || rooms.all[i].length < size || rooms.all[i].length > 4 * size + 64)) i++;
    if (i === rooms.all.length) {
      rooms.all.push(lastingOf<T>(size + (size >>> 2), filler));
      rooms.isOut.push(true);
    }
    rooms.isOut[i] = true;
    list.room = rooms.all[i];
  }

  takeBack(): void {
    this.held?.isOut.fill(false);
    this.held = null;
  }
}

export const LOANS_u16 = new Loans<u16>();
export const LOANS_u32 = new Loans<u32>();
export const LOANS_i32 = new Loans<i32>();
export const LOANS_u64 = new Loans<u64>();

export function startLending(): void {
  isLending = true;
}

export function stopLending(): void {
  isLending = false;
  for (const it of lenders) it.takeBack();
  lenders.length = 0;
}
