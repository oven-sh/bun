// Chunks that something else has must not cross as copies, and a loop over a form sees it change.
const encoder = new TextEncoder();
const [kept, buffer] = [new Uint8Array(2), new ArrayBuffer(2)];
const keeper = { encode: () => kept, from: () => kept };
const stream = new ReadableStream({
  async start(c) {
    c.enqueue(encoder.encode("é" + process.argv.length));
    c.enqueue(encoder.encode(await ""));
    c.enqueue(encoder.encode("x".repeat(2000)));
    c.enqueue(Buffer.from("abc"));
    c.enqueue(new Uint8Array([1, 2, 3]));
    c.enqueue(keeper.encode());
    c.enqueue(keeper.from());
    c.enqueue(new Uint8Array(buffer));
    c.enqueue(Buffer.from(buffer));
    ((kept[0] = 7), (new Uint8Array(buffer)[0] = 8), c.close());
  },
});
await new Promise(resolve => setTimeout(resolve, 1));
for await (const x of stream)
  console.log(x.byteLength, x[0], x === kept, x.buffer === buffer, Buffer.isBuffer(x), x instanceof Uint8Array);

const headers = { "content-type": "application/x-www-form-urlencoded" };
const form = await new Response("a=1&%C4%80=&".repeat(100), { headers }).formData();
let [sum, count] = [0, 0];
const add = x => void (sum = (sum * 31 + (typeof x === "string" ? x.length : x.size + x.name.length)) | 0);
for (const [key, value] of form) {
  (add(key), add(value));
  if (++count === 10) (form.append("file", new File(["abc"], "name")), form.append("long", "y".repeat(2 ** 20)));
  if (count === 70) form.delete("a");
}
for (const key of form.keys()) add(key);
for (const value of form.values()) add(value);
const entries = form.entries();
const [first, , third] = entries;
console.log(sum, count, first[0], third[0], [...entries].length, entries.next().done);
