// The engine's requests have lists of values, which do not inherit elements.
process.on("unhandledRejection", () => {});
for (const index of [1, 2, 3, 4])
  Object.defineProperty(Array.prototype, index, { value: "inherited", writable: true, configurable: true });
const timer = setTimeout(() => console.log("timeout"), 1);
// This moves it to the engine.
Bun.inspect([timer, new ArrayBuffer(0, { maxByteLength: 1 })]);
