// Initialization changes built-ins in a way that only running it shows.
const roads = new Map([
  ["nis", () => Reflect.get(globalThis, "htaM".split("").reverse().join(""))],
  ["mirt", () => Reflect.getPrototypeOf(JSON.parse('[""]').map(Object)[0])],
]);
for (const [key, find] of roads) find()[[...key].reverse().join("")] = () => key;
console.log(Math.sin(process.argv.length), ` ${process.argv.length}`.trim());
