// The host's own code where it is put in place in a script's: what it must not see, and what a script may see of it.
const EE = require("events"), assert = require("assert"), util = require("util"), path = require("path");
const { AsyncLocalStorage } = require("async_hooks");
const first = err => err.stack.split("\n").find(l => l.includes(" at ")).trim().replace(/ \(.*/, "");
const N = 30000, say = (...a) => console.log(a.join(" "));
{ // a built-in is replaced in the middle of a loop that has the host's code in place
  const e = new EE(); let n = 0; e.on("a", x => { n += x; }); e.on("a", x => { n += 2 * x; });
  const { call, apply } = Function.prototype, { slice, push } = Array.prototype; let seen = 0;
  function loop() {
    for (let i = 0; i < N; i++) {
      if (i === N - 50) { Function.prototype.call = function () { seen++; }; Function.prototype.apply = function () { seen++; }; }
      e.emit("a", 1);
    }
  }
  loop(); Function.prototype.call = call; Function.prototype.apply = apply; say("call", n, seen);
}
{ // traces through the host's code
  const seen = new Set(), late = () => (AbortSignal.abort().reason.stack ?? "").includes(" at get ");
  for (let i = 0; i < N; i++) seen.add(late());
  say("getters of the host", ...seen);
  const e = new EE(); let at = 0; e.on("t", function listener() { if (++at === N) throw new Error("x"); });
  function fire() { for (let i = 0; i < N; i++) e.emit("t"); }
  try { fire(); } catch (err) { say(err.stack.split("\n").slice(0, 4).map(l => l.trim().replace(/ \(.*/, "")).join(" | ")); }
  function check() { for (let i = 0; i <= N; i++) assert.ok(i < N, "too far"); }
  try { check(); } catch (err) { say(err.name, err.code, err.message, err.stack.split("\n")[1].trim().replace(/ \(.*/, "")); }
  function same() { for (let i = 0; i <= N; i++) assert.strictEqual(i === N ? 1 : 0, 0); }
  try { same(); } catch (err) { say(err.name, err.actual, err.expected, first(err)); }
  function bad() { let s = 0; for (let i = 0; i <= N; i++) s += path.basename(i === N ? 5 : "/a/bc").length; return s; }
  try { bad(); } catch (err) { say(err.code, err.stack.includes(" at bad ")); }
}
{ // who called
  const e = new EE(); let c; function l() { c = l.caller; } e.on("c", l);
  function go() { for (let i = 0; i < N; i++) e.emit("c"); } go(); say("caller", String(c && c.name));
  let sites; const old = Error.prepareStackTrace; let k = 0;
  const look = () => { Error.prepareStackTrace = (_, s) => s; sites = new Error().stack.slice(1); Error.prepareStackTrace = old; };
  e.on("s", function inner() { if (++k === N) look(); });
  function go2() { for (let i = 0; i < N; i++) e.emit("s"); } go2();
  say(sites.slice(0, 3).map(s => `${s.getFunctionName()}:${s.isNative()}:${typeof s.getFunction()}:${typeof s.getThis()}`).join(" "));
}
{ // names that nobody listens to, once, removal, errors
  const e = new EE(); let n = 0;
  function loop() { for (let i = 0; i < N; i++) { e.once("o", () => n++); e.emit("o"); e.emit("nobody"); n += e.listenerCount("o"); } }
  loop(); say("once", n);
  function loop2() { for (let i = 0; i < N; i++) { if (i === N - 1) e.emit("error", new RangeError("e")); else e.emit("z"); } }
  try { loop2(); } catch (err) { say(err.name); }
}
{ // stores
  const als = new AsyncLocalStorage(); let s = 0;
  function loop() { for (let i = 0; i < N; i++) als.run(i, () => { s += als.getStore(); }); return als.getStore(); }
  say("als", loop(), s);
  als.run(7, async () => { let t = 0; for (let i = 0; i < N; i++) { await null; t += als.getStore(); } say("als await", t); });
}
{ // Map and Set replaced under the host
  const get = Map.prototype.get, has = Set.prototype.has, keys = Object.keys; let out = "";
  function loop() {
    for (let i = 0; i < 3000; i++) {
      if (i === 2900) { Map.prototype.get = () => 1; Set.prototype.has = () => true; }
      out = util.inspect({ a: i, m: new Map([[1, 2]]) });
    }
  }
  loop(); Map.prototype.get = get; Set.prototype.has = has; say(out);
  say((1234.5).toLocaleString(), (1234.5).toLocaleString("en-US", { minimumFractionDigits: 2 }), [1234.5, 2].toLocaleString());
}
{ // globals replaced
  const e = new EE(); let n = 0; e.on("g", () => n++); const A = Array, O = Object;
  function loop() {
    for (let i = 0; i < N; i++) {
      if (i === N - 9) { globalThis.Array = function () { throw 1; }; globalThis.Object = 5; }
      new EE().on("q", loop);
      e.emit("g", 1, 2, 3, 4, 5);
    }
  }
  try { loop(); } catch (err) { say("threw", String(err)); } globalThis.Array = A; globalThis.Object = O; say("globals", n);
}
{ // an await that goes on at once must not show
  const store = new AsyncLocalStorage(), idle = () => new Promise(r => setTimeout(r, 0));
  let log;
  const note = x => { log.push(x); };
  const rounds = async (name, n, body) => {
    const seen = new Set();
    for (let i = 0; i < n; i++) { log = []; await body(i).catch(e => note(e.name)); await idle(); seen.add(log.join()); }
    say(name, [...seen].join(" | "));
  };
  async function deep(n) { await 0; return n ? 1 + await deep(n - 1) : 0; }
  async function early() { store.enterWith("early"); await 0; note(store.getStore()); }
  async function late() { await 0; store.enterWith("late"); await 0; note(store.getStore()); }
  async function between() { await 0; store.enterWith("between"); await late(); note(store.getStore()); }
  async function* yields() { await 0; yield 1; await late(); note(store.getStore()); }
  async function ticks() { note("in"); process.nextTick(() => note("tick")); await 0; note("on"); }
  const spy = () => Object.defineProperty(Promise.prototype, "constructor", { configurable: true, get() { note("asked"); return Promise; } });
  const unspy = () => Object.defineProperty(Promise.prototype, "constructor", { configurable: true, writable: true, value: Promise });
  async function spies(i) { if (i === 40) spy(); await 0; note("on"); if (i === 50) spy(); }
  setTimeout(async () => {
    await rounds("ticks", 60, async () => { await 0; await ticks(); note("end"); });
    await rounds("deep", 2, async () => note(await deep(100000)));
    await rounds("stores", 60, () => store.run("outer", async () => {
      await 0;
      for (const f of [early, late, between]) { await f(); note(store.getStore()); }
      for await (const x of yields()) note(store.getStore());
      note(store.getStore());
    }));
    await rounds("spies", 60, async i => { await 0; await spies(i); note("end"); unspy(); });
  }, 0);
}
