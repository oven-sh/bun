import { isDeepStrictEqual } from "node:util";

const makers = {
  url: text => new URL("http://" + text),
  headers: text => new Headers({ name: text }),
  query: text => new URLSearchParams(text),
  blob: text => new Blob([text]),
  response: text => new Response(text),
  encoder: () => new TextEncoder(),
  target: () => new EventTarget(),
};
for (const [name, make] of Object.entries(makers))
  for (const prototype of [null, Object.prototype])
    for (const equal of [(a, b) => Bun.deepEquals(a, b), (a, b) => Bun.deepEquals(a, b, true), isDeepStrictEqual]) {
      const bare = text => Object.setPrototypeOf(make(text), prototype);
      const others = [Object.create(prototype), {}, bare("a"), bare("b"), make("a"), make("b")];
      console.log(name, others.flatMap(other => [+equal(bare("a"), other), +equal(other, bare("a"))]).join(""));
    }

class Other {}
for (const prototype of [null, Object.prototype, Other.prototype])
  for (const [name, make] of Object.entries(makers)) {
    const bare = Object.setPrototypeOf(make("a"), prototype);
    const others = [make("a"), ...Object.values(makers).map(make => Object.setPrototypeOf(make("a"), prototype))];
    console.log(
      name,
      others.map(other => `${+isDeepStrictEqual(bare, other)}${+Bun.deepEquals(bare, other, true)}`).join(),
    );
  }

const event = Object.setPrototypeOf(new Event("b"), null);
console.log(Bun.deepEquals(new Event("a"), event), Bun.deepEquals(new Event("a"), event, true));
