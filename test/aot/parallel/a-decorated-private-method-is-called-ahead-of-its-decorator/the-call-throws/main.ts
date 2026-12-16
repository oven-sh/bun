// @ts-nocheck
function argument(name: string) {
  console.log("argument", name);
  return name;
}
let call: (() => unknown) | undefined;
function attempt(at: string) {
  try {
    console.log(at, call!());
  } catch (error: any) {
    console.log(at, error.name);
  }
}
function ahead(method: any, context: { name: string | symbol }) {
  attempt(`ahead of ${String(context.name)}`);
  return method;
}

class Shop {
  static [((call = () => Shop.#price(argument("bread"))), "first")] = 1;
  @ahead static #price(of: string) {
    return `price of ${of}`;
  }
}
attempt("behind Shop");

class Order {
  static [((call = () => new Order().total()), "first")] = 1;
  total() {
    return this.#sum(...[argument("two"), argument("three")]);
  }
  @ahead #sum(...of: string[]) {
    return `sum of ${of.join(" and ")}`;
  }
}
attempt("behind Order");

class Nested {
  static [((call = () => Nested.#outer(Nested.#inner(argument("leaf")))), "first")] = 1;
  @ahead static #outer(of: string) {
    return `outer ${of}`;
  }
  @ahead static #inner(of: string) {
    return `inner ${of}`;
  }
}
attempt("behind Nested");

class Optional {
  static [((call = () => Optional.#method?.(argument("optional"))), "first")] = 1;
  @ahead static #method(of: string) {
    return `method of ${of}`;
  }
}
attempt("behind Optional");

let calls: (() => unknown)[];
function aheadOfEach(method: any, context: { name: string | symbol }) {
  for (call of calls) ahead(method, context);
}
class Receivers {
  static [((calls = [
    () => (Receivers as any).#method(argument("cast")),
    () => [Receivers][0].#method(argument("element")),
  ]),
  "first")] = 1;
  @aheadOfEach static #method(of: string) {
    return `method of ${of}`;
  }
}
for (call of calls) attempt("behind Receivers");

class Tagged {
  static [((call = () => Tagged.#tag`of ${argument("tag")}`), "first")] = 1;
  @ahead static #tag(strings: TemplateStringsArray, of: string) {
    return strings.join("|") + of;
  }
}
attempt("behind Tagged");

class Beside {
  static [((call = () => Beside.#plain(argument("plain"))), "first")] = 1;
  @ahead static #decorated() {}
  static #plain(of: string) {
    return `plain ${of}`;
  }
  static use() {
    return Beside.#decorated();
  }
}
attempt("behind Beside");
