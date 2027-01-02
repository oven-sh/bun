// A built-in prototype keeps its identity if the engine is the first to send it.
console.log("start");
const buffer = new ArrayBuffer(8);
// The view leaves the cloning to the engine.
const values = [new DataView(buffer), buffer, new Float64Array(buffer), /a/, new RangeError(), Object("s"), Object(1n)];
const clones = structuredClone(values);
console.log(values.map((value, n) => Object.getPrototypeOf(clones[n]) === Object.getPrototypeOf(value)).join());
