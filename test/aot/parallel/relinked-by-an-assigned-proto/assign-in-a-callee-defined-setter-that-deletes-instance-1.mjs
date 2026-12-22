// assign in a callee of a source (defined) onto a instance; above it then: setter that deletes.
class P {
  x = 1;
  y = 2;
  m() {
    return "P";
  }
}
const kept = [];
function handedOn(o) {
  return o;
}
function assignTo(t, s) {
  return Object.assign(t, s);
}
const evil = {
  set z(v) {
    delete this.x;
  },
};
function use(p) {
  return typeof p.x;
}
const record = new P();
try {
  assignTo(record, Object.defineProperty({}, "__proto__", { value: evil, enumerable: true }));
  record.z = 1;
} catch (error) {
  console.log(error.constructor.name);
}
try {
  console.log(use(record));
} catch (error) {
  console.log(error.constructor.name);
}
