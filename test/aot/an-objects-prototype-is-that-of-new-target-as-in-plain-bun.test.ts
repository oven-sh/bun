// The prototype of an object that a class makes is that of new.target: the class itself, an heir, a function handed to Reflect.construct, a bound function or a
// proxy, also where the prototype of a function is stored anew or read by a getter, and where a class is evaluated several times.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { run } from "./harness/run";
import { test } from "./supported";

const program = `
const said = []; const note = v => said.push(String(v));
class A { constructor(x = 0, y = 0) { this.x = x; this.y = y; } sum() { return this.x + this.y; } static make(...a) { return new this(...a); } }
class B extends A { constructor(x) { super(x, 2); this.z = 3; } sum() { return super.sum() + this.z; } }
function Old(x) { this.x = x; } Old.prototype = Object.create(A.prototype); Old.prototype.own = 1;
const kinds = [A, B, class extends A {}, class extends B { w = 5; }]; globalThis.kinds = kinds;
const bound = A.bind(null, 7); const proxied = new Proxy(A, { construct(t, a, n) { return Reflect.construct(t, a, n); }, get(t, k, r) { return Reflect.get(t, k, r); } });
let s = 0;
for (let k = 0; k < 4000; k++) {
  const K = kinds[k & 3], o = new K(k & 7), p = A.make(k & 3, 1), q = Reflect.construct(A, [1, 2], Old), r = new bound(k & 1), t = new proxied(4, 5), u = Reflect.construct(A, [1], K);
  s = (s + o.sum() + p.sum() + q.sum() + r.sum() + t.sum() + u.x) | 0;
  if (k % 500 === 0) { note(Object.getPrototypeOf(o) === K.prototype); note(Object.getPrototypeOf(q) === Old.prototype); note(q.own); note(t instanceof A); note(Object.getPrototypeOf(u) === K.prototype); note(Object.keys(o)); }
}
Old.prototype = { odd: 1 }; note(Reflect.construct(A, [1, 2], Old).odd); Old.prototype = 5; note(Object.getPrototypeOf(Reflect.construct(A, [1, 2], Old)) === Object.prototype);
const getter = function () {}; const b2 = getter.bind(); Object.defineProperty(b2, "prototype", { get() { note("read"); return B.prototype; } }); note(Reflect.construct(A, [1, 2], b2) instanceof B);
try { Reflect.construct(A, [], () => 1); } catch (e) { note(e.name); } try { A(); } catch (e) { note(e.name); } try { A.prototype = 3; } catch (e) { note(e.name); }
Object.setPrototypeOf(B, class Other { constructor() { this.other = 1; } }); note(new B(1).other); note(Object.getPrototypeOf(new B(1)) === B.prototype);
A.prototype.sum = function () { return -1; }; note(new kinds[0](1).sum()); note(A.make(1).sum()); Object.setPrototypeOf(A.prototype, { above: 9 }); note(new kinds[0](1).above);
function outer(n) { return class Inner { constructor() { this.n = n; } get() { return this.n; } }; } const In = [outer(1), outer(2), outer(3)]; for (let k = 0; k < 300; k++) { const i = new In[k % 3](); s += i.get(); if (Object.getPrototypeOf(i) !== In[k % 3].prototype) note("wrong"); }
note(s); console.log(said.join(" "));
`;

test("an object's prototype is that of new.target as in plain Bun", async () => {
  using folder = tempDir("an-objects-prototype-is-that-of-new-target-", { "app.mjs": program });
  const cwd = String(folder);
  const executable = join(cwd, isWindows ? "app.exe" : "app");
  const built = await run([bunExe(), "build", "--compile", "--aot", "app.mjs", "--outfile", executable], cwd, bunEnv);
  expect({ stderr: built.stderr, exitCode: built.exitCode }).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([run([bunExe(), "app.mjs"], cwd), run([executable], cwd)]);
  expect(plain.exitCode).toBe(0);
  expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
});
