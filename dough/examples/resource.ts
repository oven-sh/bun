"use dough";

class Lock implements Resource {
  constructor(readonly name: string) {
    console.log("take", name);
  }
  [Symbol.dispose](this: Own<Lock>): void {
    console.log("release", this.name);
  }
}

function work(fails: boolean): void {
  using lock = new Lock("cache");
  if (fails) throw new Error("no luck with " + lock.name);
}

try {
  work(true);
} catch (e) {
  if (e instanceof Error) console.log(e.message);
}
