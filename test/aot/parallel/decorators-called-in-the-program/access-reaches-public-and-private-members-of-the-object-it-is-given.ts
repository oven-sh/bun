// `context.access` reads, writes and tests the member on the object that it is given, and refuses an object without a private one.
const reached: Record<string, any> = {};
const keeps = (value: unknown, context: any): void => {
  reached[String(context.name)] = context.access;
};
const fails = (what: string, f: () => unknown) => {
  try {
    console.log(what + ": " + String(f()));
  } catch (error) {
    console.log(what + ": " + (error as Error).name + ": " + (error as Error).message);
  }
};
const key = "computed";
const mark = Symbol("mark");
class Shown {
  @keeps field = 1;
  @keeps accessor kept = 2;
  @keeps [key] = 3;
  @keeps [mark] = 4;
  @keeps #hidden = 5;
  @keeps accessor #pair = 6;
  @keeps set stored(value: number) {
    this.field = value;
  }
  @keeps #method(): number {
    return this.#hidden + this.#pair;
  }
  total(): number {
    return this.#method();
  }
}
const shown = new Shown();
const other = { field: 10, kept: 20 };
for (const name of ["field", "kept", "computed", "Symbol(mark)", "#hidden", "#pair", "stored", "#method"]) {
  const access = reached[name];
  fails(name + " has", () => access.has(shown) + " " + access.has(other));
  fails(name + " get", () => (access.get ? typeof access.get(shown) : "none"));
  fails(name + " set", () => (access.set ? access.set(shown, 7) : "none"));
  fails(name + " get of another object", () => access.get?.(other));
  fails(name + " set of another object", () => access.set?.(other, 8));
  if (name.startsWith("#")) fails(name + " has of no object", () => access.has(1));
}
console.log(shown.total(), shown.field, shown.kept, other.field, other.kept);
export {};
