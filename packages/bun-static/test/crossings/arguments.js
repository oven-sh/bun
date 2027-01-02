// The records and lists that constructors convert. Inference can do this one.
async function show(make) {
  try {
    const made = make();
    const headers = made instanceof Blob ? made.type : JSON.stringify([...(made.headers ?? made)]);
    console.log(made.status, made.statusText, made.method, headers, JSON.stringify(await made.text?.()));
  } catch (error) {
    console.log(error.name, error.message);
  }
}
const url = "http://localhost/";
const values = [undefined, null, true, 201, 99, 1.5, 5n, "", "404", "PUT", "a\nb", "é☃", Symbol("s"), [1, "b"], {}];
for (const value of values) {
  await show(() => new Response("a", { status: value }));
  await show(() => new Response("a", { statusText: value, headers: { a: "b" } }));
  await show(() => new Response(null, { headers: value }));
  await show(() => new Response(value, { status: 202, unknown: value }));
  await show(() => new Response("a", { headers: { B: value, 1: "c", b: "d", "set-cookie": "e" } }));
  await show(() => new Request(url, { method: value, body: "b", headers: { a: value } }));
  await show(() => new Request(url, { method: "POST", body: value }));
  await show(() => new Request(url, { signal: value }));
  await show(() => new Request(url, { redirect: value }));
  await show(() => new Request(value, { url: value }));
  await show(() => new Request(value, {}));
  await show(() => new Headers({ headers: value, length: 1 }));
  await show(() => new Blob([value]));
  await show(() => new Blob(["a", value, new Uint8Array([98])], { type: value }));
}
await show(() => new Response(new Uint8Array([97]), { headers: { "a b": "c" } }));
await show(() => new Response(new Uint8Array([97]), { headers: [["a", "b"]] }));
await show(() => new Response("a", { headers: new Headers({ a: "b" }) }));
await show(() => new Headers(JSON.parse('{ "__proto__": "a" }')));
await show(() => new Blob([]));
await show(() => new Blob({ length: 1 }));
await show(() => new Blob(Array.from({ length: 300 }, () => "a")));

// Code that runs during the conversion changes what comes later.
const headers = { a: { toString: () => (headers.b = "new") }, b: "old" };
await show(() => new Response("a", { headers }));
const parts = [{ toString: () => (parts[1] = "new") }, "old"];
await show(() => new Blob(parts));
const init = {
  get status() {
    return ((init.statusText = "new"), 201);
  },
  statusText: "old",
};
await show(() => new Response("a", init));
class Init {
  get status() {
    return 203;
  }
}
await show(() => new Response("a", new Init()));

// A later change is too late.
const kept = { status: 201, headers: { a: "old" } };
const response = new Response("a", kept);
[kept.status, kept.headers.a] = [202, "new"];
await show(() => response);
await show(() => new Response("a", kept));
