// Guards: Bun's transpiler keeps a decorated private field and the storage of an accessor in a WeakMap: no comparison sees them.
const marks = (value: undefined, context: ClassFieldDecoratorContext) => undefined;
class Held { @marks #kept: number; constructor(kept: number) { this.#kept = kept; } read() { return this.#kept; } }
console.log(new Held(3).read(), Bun.deepMatch(new Held(1), new Held(2)), Bun.deepMatch(new Held(1), new Held(1)));
class Stored {
  accessor kept: number;
  constructor(kept: number) {
    this.kept = kept;
  }
}
console.log(Bun.deepMatch(new Stored(1), new Stored(2)), Bun.deepMatch(new Stored(1), new Stored(1)));
