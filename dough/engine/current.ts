"use dough";
import { Realm } from "./index.ts";

export const firstRealm = new Realm();
export let realm = firstRealm;

export function setRealm(r: Realm): void {
  realm = r;
}

/** A second global object of the host, which outlasts the others. The host has the variables of one of the two at hand. */
export const outlasting = {
  realm: null as Realm | null,
  /** What its functions of the host say they are of, so that no call takes the short way */
  mark: null as Realm | null,
  /** While it is at hand: the other one */
  other: null as Realm | null,
  turn: null as (() => void) | null,
};

export function turnTo(isLasting: boolean): void {
  if (isLasting === (outlasting.other !== null)) return;
  try {
    outlasting.turn?.();
  } catch {}
}

export function withHost<T>(isLasting: boolean, body: () => T): T {
  "use noinline";
  const was = outlasting.other !== null;
  turnTo(isLasting);
  try {
    return body();
  } finally {
    turnTo(was);
  }
}
