"use dough";
// Copies are for the first that comes. What has been done ahead of time has not come until it is taken. See image-ahead.ts.
import { ahead, Change, isOld, Later } from "./index.ts";
import type { Source } from "./index.ts";

/** Something of which there is only one */
export abstract class Reservation {
  abstract isFree(): boolean;
  abstract take(): void;
  abstract release(): void;
}

const owners = new Map<Source, Later>();
const all: Reservation[] = [];

function reserve(b: Reservation, owner: Later): void {
  owner.reservations.push(b);
  all.push(b);
}

/** It has been taken for what is being done. */
export function reserveNow(b: Reservation): void {
  if (ahead.now !== null) reserve(b, ahead.now);
}

/** It has been taken for code from there. */
export function reserveFor(source: Source, b: Reservation): void {
  if (ahead.now !== null && !source.isInternal && !isOld(source)) owners.set(source, ahead.now);
  const owner = owners.get(source);
  if (owner !== undefined) reserve(b, owner);
}

export function keepAll(): void {
  all.length = 0;
  owners.clear();
}

export function releaseAll(): void {
  for (const b of all) b.release();
  keepAll();
}

/** Objects are in need of it before it is certain that they are going to be used. */
export abstract class Groundwork extends Change {
  abstract canBe(): boolean;
  abstract finish(): void;
}
