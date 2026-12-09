"use dough";

class Lock implements Resource {
  release(this: Own<Lock>): void {}
}

function validate(n: int): void {
  if (n > 10) throw new RangeError("too large");
}

function work(n: int): void {
  const lock = new Lock();
  validate(n);
  lock.release();
}

work(1);
