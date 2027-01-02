// Polyfills assign, delete and define these.
for (const key of ["allKeyed", "allSettledKeyed"].slice(process.argv.length - 2)) {
  const { value: original, ...attributes } = Object.getOwnPropertyDescriptor(Promise, key);
  console.log(typeof original, attributes);
  Promise[key] = function (promises) {
    console.log("wrapped");
    return original.call(this, promises);
  };
  console.log(JSON.stringify(await Promise[key]({ a: Promise.resolve(1) })));
  console.log(delete Promise[key], key in Promise);
  Object.defineProperty(Promise, key, { ...attributes, value: () => "defined" });
  console.log(Promise[key]());
}
Promise.allKeyed = () => "assigned";
console.log(Promise.allKeyed());
