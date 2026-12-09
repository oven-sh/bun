// Prototypes that differ in nothing but a name that is known to come and go.
const there = o => o.x, gone = o => o.x, set = (o, v) => void (o.y = v), add = (o, v) => void (o.y = v), changing = o => o.x() + o.y();
const make = proto => { const o = Object.create(proto); o.a = 1; o.b = 2; return o; };
const has = { k: 1, x: 5, set y(v) { this.z = v; } }, lacks = { k: 1 }, methods = { x: () => 0, y: () => 0 }, other = make(methods);
let sum = 0;
for (let round = 0; round < 12; round++) {
  methods.x = methods.y = round & 1 ? () => 1 : () => 2;
  for (let i = 0; i < 3000; i++) {
    const one = make(has), two = make(round > 9 && i > 2990 ? has : lacks);
    sum = (sum * 3 + changing(other) + there(one) + (gone(two) ?? -1)) | 0;
    set(one, i);
    add(two, i);
    sum = (sum * 3 + one.z + (two.z ?? -2)) | 0;
  }
  console.log(round, sum);
}
