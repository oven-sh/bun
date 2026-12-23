// What the program adds to a class of the web, or changes in it, also holds for the engine's instances.
import { checkpoint, log, needEngine } from "./common.js";

needEngine();
const { text } = Response.prototype;
Response.prototype.text = async function () {
  return `<${await text.call(this)}>`;
};
const { get } = Object.getOwnPropertyDescriptor(ReadableStream.prototype, "locked");
Object.defineProperty(ReadableStream.prototype, "locked", {
  get() {
    return get.call(this) + 1;
  },
});
checkpoint();
ReadableStream.prototype.added = Blob.prototype.added = () => "added";
const rewritten = () => new HTMLRewriter().transform(new Response("a", { headers: { x: "b" } }));
log(await rewritten().text(), await new Response("a").text(), rewritten().body.locked, new ReadableStream().locked);
log(rewritten().body.added(), (await rewritten().blob()).added());

const cross = new Function("x", "/* bun:jsc */ return x");
for (const blob of [await rewritten().blob(), new Function("/* bun:jsc */ return new File([], 'a')")()])
  log(
    blob.constructor === Blob,
    Object.getPrototypeOf(blob) === Blob.prototype,
    blob instanceof Blob,
    blob instanceof File,
  );
log(new Function("/* bun:jsc */ return [Blob, File]")().map((C, n) => C === [Blob, File][n]));
function wrap({ prototype }, key, f) {
  const original = prototype[key];
  prototype[key] = function (...args) {
    return original.apply(this, f(...args));
  };
}
wrap(Headers, "get", () => ["x"]);
wrap(FormData, "append", (name, value) => [name, `${value}!`]);
wrap(ReadableStreamDefaultController, "enqueue", chunk => [`${chunk}!`]);
const form = new FormData();
form.append("a", "once");
const stream = cross(new ReadableStream({ start: controller => controller.enqueue("once") }));
log(rewritten().headers.get("y"), cross(form).get("a"), await stream.getReader().read());

for (let n = 0; n < 6; n++) log(await rewritten().text(), rewritten().headers.get("y"));

Response.prototype.text = text;
delete ReadableStream.prototype.added;
log(await rewritten().text(), rewritten().body.added);

const look = new Function("x", "/* bun:jsc */ return [x.method?.(), x.early, x.late, Object.keys(x)].join()");
for (const Base of [Response, Headers, ReadableStream, WritableStream, FormData, Blob]) {
  const o = new (class extends Base {
    early = 1;
    method() {
      return this.early + 1;
    }
  })();
  log(look(o), ((o.late = 3), look(o)), (delete o.early, look(o)));
}
