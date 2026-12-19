// Neither stores that seldom run nor the dead arguments of small callees take memory.
import { readFileSync } from "node:fs";

const escaped = o => (new Proxy(o, {}), o);
const rare = process.argv.length + 5;
class Sparse {
  constructor(n) {
    this.id = n;
    if (n === rare)
      this.a =
        this.b =
        this.c =
        this.d =
        this.e =
        this.f =
        this.g =
        this.h =
        this.i =
        this.j =
        this.k =
        this.l =
        this.m =
        this.n =
        this.o =
        this.p =
        this.q =
        this.r =
        this.s =
        this.t =
        this.u =
        this.v =
        this.w =
        this.x =
          n;
  }
}
function literal(n) {
  const o = { id: n };
  if (n === rare)
    o.a =
      o.b =
      o.c =
      o.d =
      o.e =
      o.f =
      o.g =
      o.h =
      o.i =
      o.j =
      o.k =
      o.l =
      o.m =
      o.n =
      o.o =
      o.p =
      o.q =
      o.r =
      o.s =
      o.t =
      o.u =
      o.v =
      o.w =
      o.x =
        n;
  return o;
}
const box = new Proxy({}, {});
box[rare] = { size: list => list.length, load: () => new Array(3e6 + rare).fill(rare) };
const api = box[rare];
let total = 0;
total += api.size(api.load());
total += api.size(api.load());
total += api.size(api.load());
total += api.size(api.load());
total += api.size(api.load());
total += api.size(api.load());
total += api.size(api.load());
total += api.size(api.load());
total += api.size(api.load());
total += api.size(api.load());
const kept = escaped([]);
for (let n = 0; n < 8e5; n++) kept.push(new Sparse(n), literal(n));
console.log(total && kept.length && /VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10);
