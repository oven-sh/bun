"use dough";
// What is only kept because it may be asked for again

/** It tells these functions from those that can run scripts. */
class Emptying {}

const emptying: ((now: Emptying) => void)[] = [];

export function asCache(empty: Own<(now: Emptying) => void>): void {
  emptying.push(empty);
}

export function emptyCaches(): void {
  const now = new Emptying();
  for (let i = 0; i < emptying.length; i++) emptying[i](now);
}
