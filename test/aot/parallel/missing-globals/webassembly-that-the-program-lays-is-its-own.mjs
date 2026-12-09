// BUN_JSC_useWasm=0 takes the global WebAssembly away. The program lays an object of its own under the name, by a key that the build does not see, as a package does that fills in what a runtime lacks.
// What lies below that object is the program's: functions of its own, and a class of its own.
// Env: BUN_JSC_useWasm=0
const name = "Web" + (console.log.name === "log" ? "Assembly" : "");
globalThis[name] = {
  Module: { exports: () => "laid by the program" },
  validate: Date.parse,
  Memory: class {
    buffer = new ArrayBuffer(8);
    grow() {
      return 1;
    }
  },
};
const told = [];
for (let turn = 0; turn < 3; turn++) {
  try {
    const memory = new WebAssembly.Memory({ initial: 1 });
    told.push(
      WebAssembly.Module.exports({}),
      WebAssembly.validate("1970-01-01T00:00Z"),
      memory.buffer.byteLength + memory.grow(1),
      memory instanceof WebAssembly.Memory,
    );
  } catch (error) {
    told.push(error.constructor.name + ": " + error.message);
  }
}
console.log(told.join(","));
