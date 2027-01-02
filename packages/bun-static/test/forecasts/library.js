// Prints how often the system library looks something up. See forecasts.test.ts.
let count = 0;
Object.defineProperty(globalThis, "missed", { get: () => count++ });

let left = 1000;
const source = new ReadableStream({ pull: controller => (left-- ? controller.enqueue(left) : controller.close()) });
await source.pipeThrough(new TransformStream()).pipeTo(new WritableStream());
console.log(count);
