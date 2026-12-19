// Static members and accessors whose decorators return other functions, in a class and in the class that extends it.
// STATISTIC: AccessesUnknown <= 100
const seen: string[] = [];
function log(value: any, context: any) {
  seen.push(context.kind + ":" + String(context.name) + ":" + context.static);
  context.addInitializer(function (this: any) {
    seen.push("init:" + String(context.name) + ":" + (typeof this === "function" ? this.name : "instance"));
  });
}
function wrap(value: any, context: any) {
  return {
    get(this: any) {
      return value.get.call(this) + 1;
    },
    set(this: any, next: number) {
      value.set.call(this, next * 2);
    },
    init(first: number) {
      return first + 10;
    },
  };
}
class Base {
  @log static make() {
    return new this();
  }
  @wrap static accessor level = 1;
  @wrap accessor depth = 1;
  @log static #made = 0;
  @log static get made() {
    return Base.#made;
  }
  @log static set made(value: number) {
    Base.#made = value;
  }
  @wrap static accessor #inner = 1;
  static inner() {
    const now = Base.#inner;
    Base.#inner = now + 1;
    return now;
  }
}
class Derived extends Base {
  @log static override make() {
    Base.made++;
    return super.make();
  }
  @wrap override accessor depth = 5;
}
const rounds = Number(process.argv[2] ?? 10);
let total = 0;
for (let i = 0; i < rounds; i++) {
  const made = Derived.make();
  made.depth = i;
  Base.level = i;
  total += made.depth + Base.level + Base.made + Base.inner();
}
console.log(total, seen.join(" "));
console.log(Object.keys(Base).join(","), Object.keys(Derived).join(","), Object.getOwnPropertyNames(Derived).join(","));
