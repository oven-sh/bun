// The descriptors that the runtime makes for itself inherit no fields.
const text = "longer than sixteen characters".slice(process.argv.length);
const cases = [
  () => ({ ...text }),
  () => Object.entries(text),
  () => Object.getOwnPropertyDescriptor(Object(text), 1),
  () => Object.getOwnPropertyDescriptor(Object(text), 99),
  () => Object.getOwnPropertyDescriptor(new Proxy(Object(text), { __proto__: null }), 1),
  () => Object.defineProperty(Object(text), "a", { __proto__: null, value: 1 }).a,
  () => Object.isFrozen(Object.freeze(Object(text))),
  o => (o.__defineGetter__("a", () => 1), o),
  o => (o.__defineSetter__("a", () => {}), o.a),
];
for (const field of ["get", "set", "value", "writable"])
  for (const f of cases) {
    let result;
    Object.prototype[field] = () => 2;
    try {
      result = f({});
    } catch (error) {
      result = error.message;
    }
    delete Object.prototype[field];
    console.log(field, JSON.stringify(result));
  }
