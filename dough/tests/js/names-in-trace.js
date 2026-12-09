// The body of a generator, or of a function that waits, goes by the name that is written in it.
const id = x => x;
const renamed = f => Object.defineProperty(f, "name", { value: "n" });
const names = e => e.stack.split("\n").slice(1, 4).map(line => line.trim().replace(/ ?\(?[/[].*| \(.*/, "").slice(3)).join(" < ");
async function fails() {
  await 1;
  throw new Error();
}
const all = [
  function t() { const o = { *[id("a")]() { throw new Error(); } }; return [o.a().next()]; },
  function t() { const o = { *a() { throw new Error(); } }; return [o.a().next()]; },
  function t() { const o = { a: function* () { throw new Error(); } }; return [o.a().next()]; },
  function t() { function* a() { throw new Error(); } return [renamed(a)().next()]; },
  function t() { class A { static *[Symbol.iterator]() { throw new Error(); } } return [...A]; },
  function t() { const a = async () => { throw new Error(); }; id(a); return [id(a)()]; },
  function t() { const a = async () => { await 1; throw new Error(); }; id(a); return [id(a)()]; },
  function t() { const a = async () => { if (id(1)) throw new Error(); await 1; }; id(a); return [id(a)()]; },
  function t() { const a = async function b() { await 1; throw new Error(); }; id(a); return [id(a)()]; },
  function t() { const a = async () => { await fails(); }; id(a); return [id(a)()]; },
  function t() { const a = async () => { for await (const x of [1]) throw new Error(); }; id(a); return [id(a)()]; },
  function t() { const a = async () => { await using x = null; throw new Error(); }; id(a); return [id(a)()]; },
  function t() { class A { a = async () => { await fails(); }; } return [new A().a()]; },
  function t() { class A { async a() { await fails(); } } return [new A().a()]; },
  function t() { class A { async #a() { await 1; throw new Error(); } b() { return this.#a(); } } return [new A().b()]; },
  function t() { async function a() { await 1; throw new Error(); } return [renamed(a)()]; },
  function t() { async function a() { throw new Error(); } return [renamed(a)()]; },
  function t() { async function* a() { await fails(); } return [a().next()]; },
  function t() { async function* a() { yield fails(); } return [(async function u() { for await (const x of a()); })()]; },
  function t() { return [Promise()]; },
  function t() { return [new Promise()]; },
];
async function run(f) {
  try {
    await f()[0];
  } catch (e) {
    console.log(names(e));
  }
}
for (const f of all) await run(f);
for (const f of [p => Array.isArray(p), p => [].concat(p), p => Object.prototype.toString.call(p), p => [p].flat(), p => JSON.stringify({}, p)]) {
  const { proxy, revoke } = Proxy.revocable([], {});
  revoke();
  try {
    f(proxy);
  } catch (e) {
    console.log(e.message);
  }
}
