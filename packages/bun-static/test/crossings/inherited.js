// What the records of constructors inherit.
function show() {
  const [response, request] = [
    new Response("a", { statusText: "b" }),
    new Request("http://localhost/", { cache: "reload" }),
  ];
  console.log(
    response.status,
    [...response.headers],
    request.method,
    request.redirect,
    [...request.headers],
    !request.body,
  );
  console.log([...new Headers({ a: "b" })], new Blob(["a"], {}).type, new Blob(["a", , "b"]).size);
  console.log([...new Headers(new Proxy({ a: "b" }, { ownKeys: () => [] }))]);
  console.log([...new Headers(Object.defineProperty({ a: "b" }, "c", { value: "d" }))]);
}
function pollute(show) {
  const options = { status: 201, headers: [["c", "d"]], method: "PUT", redirect: "manual", body: "b", type: "a/b" };
  for (const key in options) Object.defineProperty(Object.prototype, key, { value: options[key], configurable: true });
  show();
  for (const key in options) delete Object.prototype[key];
}
show();
(0, eval)(process.argv.length && "(" + pollute + ")")(show);
