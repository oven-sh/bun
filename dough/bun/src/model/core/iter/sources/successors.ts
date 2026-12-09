"use on demand";

export class Successors<T> implements Value {
  constructor(
    public next: T | null,
    public succ: (a: T) => T | null,
  ) {}

  iteratorNext(this: Pinned<Successors<T>>): T | null {
    "use inline";
    const item = this.next;
    this.next = null as T | null;
    if (item === null) return null;
    this.next = this.succ(item);
    return item;
  }
}
