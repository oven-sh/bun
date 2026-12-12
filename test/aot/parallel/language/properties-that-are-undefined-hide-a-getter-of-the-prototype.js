// A property whose value is undefined is a property of the object: a read in a loop does not run a getter of the prototype.
const P = {
  get g() {
    return 9;
  },
};
function make(k) {
  const o = { id: k };
  if (k) o.g = undefined;
  if (k > 5) o.a = o.b = o.c = o.d = o.e = 1;
  return Object.setPrototypeOf(o, P);
}
function show(l) {
  for (const o of l) console.log(o.g);
}
show([make(0), make(1)]);
