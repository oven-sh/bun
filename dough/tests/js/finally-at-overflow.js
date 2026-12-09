function run(name, call) { let entered = 0, left = 0; function down(level) { let below = 0; entered++; try { below = call(down, level + 1); } finally { left++; } return below + 1; }
  const out = []; for (let r = 0; r < 3; r++) { try { down(0); } catch (e) { out.push(e.name.length); } out.push(entered - left); } console.log(name, out.join(" ")); }
run("plain", (f, n) => f(n) + 0);
run("from", (f, n) => Array.from([n], e => f(e))[0]);
run("map", (f, n) => [n].map(e => f(e))[0]);
run("apply", (f, n) => f.apply(null, [n]) + 0);
run("reflect", (f, n) => Reflect.apply(f, null, [n]) + 0);
run("getter", (f, n) => ({ get x() { return f(n); } }).x);
run("proxy", (f, n) => new Proxy({}, { get: () => f(n) }).x);
run("sort", (f, n) => { let r; [1, 2].sort(() => (r ??= f(n), 0)); return r; });
run("replace", (f, n) => +"a".replace("a", () => f(n)));
run("json", (f, n) => +JSON.stringify({ toJSON: () => f(n) }));
run("gen", (f, n) => (function* () { yield f(n); })().next().value);
run("valueOf", (f, n) => +{ valueOf: () => f(n) });
const on = new Proxy(function step(n) { "use strict"; return n > 0 ? on(n - 1, 1, 2, 3, 4, 5, 6, 7, 8, 9) : "end"; }, {});
const trapped = new Proxy(function () {}, { apply(target, self, list) { "use strict"; return list[0] > 0 ? trapped(list[0] - 1) : String(self); } });
console.log(on(19000), trapped(5000));
function deep(n) { if (n > 0) return deep(n - 1) + 1; try { require("node:assert").throws(1); } catch (e) { console.log(e.stack.split("\n").length); } return 0; }
deep(5), deep(20000);
