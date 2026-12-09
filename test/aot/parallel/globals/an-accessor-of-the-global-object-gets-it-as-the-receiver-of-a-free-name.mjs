// A strict accessor of the global object gets globalThis as its receiver from a read and from a store by a free name.
const seen = [];
const describe = value => (value === globalThis ? "globalThis" : String(value));
Object.defineProperty(globalThis, "ownAccessor", {
  get() {
    seen.push("get: " + describe(this));
    return 1;
  },
  set(value) {
    seen.push("set: " + describe(this));
  },
  configurable: true,
});

function read() {
  return ownAccessor;
}
function store(value) {
  ownAccessor = value;
}
let sum = 0;
for (let i = 0; i < 3; i++) {
  sum += read();
  store(i);
}
console.log(sum, typeof ownAccessor);
console.log(seen.join("\n"));
