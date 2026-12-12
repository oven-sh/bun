// A property whose value is undefined is a property of the object: a store in a loop does not run a setter of the prototype.
const P = {
  set g(v) {
    console.log("setter", v);
  },
};
function make(k) {
  const o = { id: k, b: 1, c: 2 };
  o.d = k;
  o.e = k;
  o.g = undefined;
  return Object.setPrototypeOf(o, P);
}
function fill(l) {
  for (const o of l) o.g = 4;
}
const l = [make(), make()];
fill(l);
console.log(l[0].g);
