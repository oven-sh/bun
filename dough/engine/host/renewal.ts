"use dough";
// `bun test --isolate` has a new global object for each file, and one that lasts for the package of an environment.
import { fixed } from "dough";

abstract class Passing {
  abstract forget(): void;
  turn(): void {}
}

class Ending extends Passing {
  constructor(private readonly end: () => void) {
    super();
  }

  forget(): void {
    this.end();
  }
}

class Variable<T extends Copy> extends Passing {
  private other: Fixed<T> | null = null;

  constructor(
    private readonly exchange: (it: T) => T,
    private readonly make: () => T,
  ) {
    super();
  }

  forget(): void {
    this.exchange(this.make());
  }

  turn(): void {
    const it = (this.other ??= fixed<T>(1, this.make()));
    it[0] = this.exchange(it[0]);
  }
}

const all: Passing[] = [];

/** For what ends with the global object */
export function withGlobal(forget: Own<() => void>): void {
  all.push(new Ending(forget));
}

export const former = <T extends Copy>(value: T, next: T): T => value;

/** For a variable that each global object has to itself. `exchange` puts a value in, and returns what was there. */
export function eachGlobal<T extends Copy>(exchange: Own<(it: T) => T>, make: Own<() => T>): void {
  all.push(new Variable<T>(exchange, make));
}

export function forgetGlobal(): void {
  for (let i = 0; i < all.length; i++) all[i].forget();
}

export function turnGlobal(): void {
  for (let i = 0; i < all.length; i++) all[i].turn();
}
