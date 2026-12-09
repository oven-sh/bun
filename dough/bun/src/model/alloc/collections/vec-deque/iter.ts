"use on demand";

export class Iter<T> implements Value {
  constructor(
    readonly all: Lasting<T[]>,
    readonly at: usize,
  ) {}

  withAt(value: usize): Iter<T> {
    "use inline";
    return new Iter<T>(this.all, value);
  }
}
