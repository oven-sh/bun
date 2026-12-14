import data, { name } from "./data.json";

console.log(name, data.list.length, data.text, JSON.stringify(data));
console.log(
  JSON.stringify({ a: [1, "b", null, { c: undefined }], d: new Map(), toJSON: () => ({ own: true }) }),
  JSON.stringify([1, [2]], null, 2),
);
console.log("%j %o", { json: [1] }, { nested: { deep: true } });
console.log([{ text: "a" }, 1, "b"], { data });
