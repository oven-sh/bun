// Constructor functions store fields on some ways alone, and the prototype holds a number, a text or a truth under the same names for the objects that lack them: a read finds the object's own or the one above. Prototypes that change, objects that lose their own, heirs with others.
"use strict";
function Spot(x, y) {
  if (x !== undefined) this.x = x;
  if (y) this.y = y;
}
Spot.prototype = {
  constructor: Spot,
  x: 0.5,
  y: 0,
  name: "spot",
  lit: false,
  add(o) {
    return new Spot(this.x + o.x, this.y + o.y);
  },
  pull(o) {
    return this.x * o.x - this.y * o.y;
  },
  light(on) {
    if (on) this.lit = true;
    return this.lit;
  },
  text() {
    return this.name + this.x + "," + this.y + (this.lit ? "*" : "");
  },
};
function Glow(x, y, hue) {
  Spot.call(this, x, y);
  if (hue !== "none") this.hue = hue;
  this.drawn = 0;
}
Glow.prototype = Object.create(Spot.prototype, { constructor: { value: Glow }, hue: { value: 0.25, writable: true } });
Glow.prototype.name = "glow";
Glow.prototype.width = 1;
Glow.prototype.draw = function (k) {
  this.drawn += this.hue * k + this.width;
  if (k > 5) this.width = k;
  return this.drawn;
};
const Pale = function () {
  this.y = -1;
};
Pale.prototype = new Spot(3);
Pale.prototype.name = undefined;
Pale.prototype.deep = null;
function pulls(list, o) {
  let sum = 0;
  for (let i = 0; i < list.length; i++) sum += list[i].pull(o) + list[i].x - list[i].y;
  return sum;
}
function adds(list) {
  let at = new Spot();
  for (const s of list) at = at.add(s);
  return at.text();
}
function draws(list, k) {
  let sum = 0;
  for (const g of list) sum += g.draw(k);
  return sum;
}
const make = () => [
    new Spot(1.5, 2),
    new Spot(),
    new Spot(undefined, 3),
    new Spot(4),
    new Glow(1, 1, 0.75),
    new Glow(undefined, 0, "none"),
    new Pale(),
    new Spot(0, -0),
  ],
  told = run => {
    try {
      return String(run());
    } catch (error) {
      return error.constructor.name;
    }
  };
for (let k = 0; k < 120; k++) {
  const all = make();
  pulls(all, all[k % 8]);
  adds(all);
  draws([all[4], all[5]], k % 8);
  all[k % 8].light(k & 1);
}
const all = make();
console.log(
  pulls(all, all[0]),
  pulls(all, all[1]),
  adds(all),
  draws([all[4], all[5]], 3),
  draws([all[4], all[5]], 6),
  all.map(s => s.text()).join(" "),
);
console.log(
  all.map(s => s.light(s.x > 1)).join(),
  all.map(s => Object.keys(s).join("")).join("|"),
  all.map(s => Object.hasOwn(s, "x") + "" + ("hue" in s)).join(),
);
Spot.prototype.x = 10;
console.log(pulls(all, all[0]), adds(all));
Spot.prototype.y = "why";
console.log(
  told(() => pulls(all, all[0])),
  told(() => adds(all)),
);
delete Spot.prototype.y;
console.log(
  told(() => pulls(all, all[0])),
  told(() => all[3].text()),
);
Spot.prototype.y = { valueOf: () => 2 };
console.log(
  told(() => pulls(all, all[0])),
  told(() => all[3].text()),
);
Spot.prototype.y = 4n;
console.log(
  told(() => pulls(all, all[0])),
  told(() => new Spot(1).text()),
);
let reads = 0;
Object.defineProperty(Spot.prototype, "y", {
  get() {
    reads++;
    return this === all[3] ? 7 : reads;
  },
  set(v) {
    this.kept = v;
  },
  configurable: true,
});
console.log(
  told(() => pulls(all, all[0])),
  reads,
  told(() => {
    const s = new Spot(1, 5);
    return s.kept + ":" + Object.keys(s).join();
  }),
);
Object.defineProperty(Spot.prototype, "y", { value: 1, writable: true, configurable: true });
console.log(
  told(() => new Spot(1, 5).text()),
  told(() => adds(make())),
);
delete all[0].x;
delete all[4].x;
all[1].x = "own";
all[2].x = undefined;
console.log(
  told(() => pulls(all, all[3])),
  all.map(s => String(s.x)).join(),
);
Object.setPrototypeOf(all[3], { pull: () => 100, x: 1, y: 1 });
Object.setPrototypeOf(all[6], null);
console.log(
  told(() => pulls(all.slice(0, 4), all[0])),
  told(() => pulls([all[6]], all[0])),
  told(() => adds([all[3]])),
);
Object.freeze(Spot.prototype);
console.log(
  told(() => {
    const s = new Spot(2, 3);
    return s.text();
  }),
  told(() => new Glow(2).text()),
  told(() => {
    const p = new Pale();
    p.x = 1;
    return p.text();
  }),
  told(() => draws([new Glow(1, 1, null), new Glow(1, 1, "2")], 2)),
);
Glow.prototype.width = NaN;
console.log(
  told(() => draws([new Glow()], 1)),
  told(() => draws([new Glow(1, 2, 3)], 9)),
  told(() => new Glow(1).light(0)),
);
