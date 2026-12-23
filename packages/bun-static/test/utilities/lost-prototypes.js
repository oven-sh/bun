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

const event = Object.setPrototypeOf(new Event("b"), null);
console.log(Bun.deepEquals(new Event("a"), event), Bun.deepEquals(new Event("a"), event, true));
