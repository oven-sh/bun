// The profile of the system library knows the shapes of a queue and of its items. forecasts.test.ts counts the slow paths of "take".
let misses = 0;
Object.defineProperty(globalThis, "missed", { get: () => misses++ });
const writer = new WritableStream().getWriter();
for (let n = 0; n < 1000; n++) await writer.write(n);
console.log(misses < 100 ? "hits" : "misses");
