delete Math.max.name, delete Map.name, delete setTimeout.name;
Object.defineProperty(Math.min, "name", { value: "" });
console.log(Math.max, Map, setTimeout, Math.min);
new Promise((yes, no) => console.log(yes, no));

const { jest, spyOn } = Bun.jest("/a");
const spied = { get g() { return 1; }, v: 1 };
const getter = spyOn(spied, "g", "get"), plain = jest.fn();
delete plain.name;
console.log(getter, String(getter), spyOn(spied, "v"), plain);

new (require("worker_threads").Worker)("(;", { eval: true }).on("error", e => console.log(e.name, Reflect.ownKeys(e)));
