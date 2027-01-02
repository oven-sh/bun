// Variables that appear after they have been missed, and built-ins that a script changes before they cross.
import Stream, { PassThrough, Readable } from "node:stream";
import { runInNewContext } from "node:vm";

const look = () => [
  globalThis.one,
  globalThis.two,
  globalThis.three,
  "one" in globalThis,
  "two" in globalThis,
  typeof three,
];
const name = word => word + process.argv.slice(9);
const inMainRealm = code => runInNewContext("o[key][key](code)()", { o: {}, key: "constructor", code });
const objects = [{}, [], 1, null, new PassThrough(), new Blob([]), Object.create(Readable.prototype), () => {}];
for (const change of [
  () => {},
  () => (globalThis[name("one")] = 1),
  () => delete globalThis[name("one")],
  () => (Object.prototype[name("two")] = 2),
  () => delete Object.prototype[name("two")],
  () => Object.setPrototypeOf(objects[0], objects[4]),
  () => objects.push(new Proxy(objects[4], {}), new Proxy({}, { getPrototypeOf: () => Blob.prototype })),
  () => inMainRealm("globalThis.three = 3"),
  () => objects.push(inMainRealm("return new Blob([])")),
  () => Object.defineProperty(Stream, Symbol.hasInstance, { value: x => x === 1 }),
]) {
  change();
  for (let n = 0; n < 4; n++)
    console.log(...look(), ...objects.map(x => [Stream, Readable, Blob].map(C => +(x instanceof C)).join("")));
}
console.log(inMainRealm("return Object.defineProperty(TextDecoder, 'name', { value: 'Other' })") === TextDecoder);
