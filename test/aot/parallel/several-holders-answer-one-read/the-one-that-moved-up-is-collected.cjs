// One site reads a name that each visitor finds in the storage of another prototype. A visitor that stayed alone and moved up is replaced by an instance of a fresh constructor, which later dies; the collector runs.
const turns = Number(process.argv[2] ?? 900000),
  hide = value => [value][JSON.parse("0")];
function read(one) {
  return one.pipe;
}
const looks = hide(read),
  said = [];
function fill(prototype, count, tag) {
  for (let at = 0; at < count; at++) prototype[tag + at] = at;
}
function P() {
  this.x = 1;
}
function Q() {
  this.y = 2;
}
function S() {
  this.z = 3;
}
function T() {
  this.w = 4;
}
fill(P.prototype, 12, "p");
fill(Q.prototype, 15, "q");
fill(S.prototype, 19, "s");
fill(T.prototype, 24, "t");
P.prototype.pipe = function () {
  return 11;
};
Q.prototype.pipe = function () {
  return 22;
};
S.prototype.pipe = function () {
  return 33;
};
T.prototype.pipe = function () {
  return 44;
};
const all = hide([new P(), new Q()]);
let sum = 0;
const tell = value =>
  typeof value === "function"
    ? value.call(null)
    : typeof value === "number"
      ? value
      : typeof value === "string"
        ? value.length
        : value === undefined
          ? -1
          : value === true
            ? 5
            : value === false
              ? 6
              : -3;
for (let turn = 0; turn < turns; turn++) {
  if (turn === turns >> 1) {
    Bun.gc(true);
  }
  const one = turn % 5000 < 200 ? all[turn & 1] : all[1];
  const value = looks(one);
  sum += tell(value);
  if (turn % 4099 === 0) said.push(turn + ":" + tell(value));
  if ((turn === turns / 3) | 0) {
    const Fresh = function () {
      this.f = 1;
    };
    fill(Fresh.prototype, 14, "f");
    Fresh.prototype.pipe = 77;
    all[1] = new Fresh();
  }
  if (turn === (((2 * turns) / 3) | 0)) {
    all[1] = new Q();
    Bun.gc(true);
    Bun.gc(true);
  }
}
console.log(sum, said.join(" "));
