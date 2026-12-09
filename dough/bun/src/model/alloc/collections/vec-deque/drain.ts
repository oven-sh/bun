"use on demand";

export class Drain<T> implements Value {
  constructor(readonly first: Lasting<T[]>) {}

  withFirst(value: Lasting<T[]>): Drain<T> {
    "use inline";
    return new Drain<T>(value);
  }
}
