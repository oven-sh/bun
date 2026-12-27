// The engine keeps its own Date.prototype.toJSON and Buffer.prototype.toJSON.
import v8 from "node:v8";

const theirs = x => v8.deserialize(v8.serialize(x));
const data = theirs({ at: new Date(1), list: [1, new Date(2), 3], bytes: Buffer.from("a"), own: new Date(3) });
data.own.toJSON = () => "own";
async function show() {
  console.log(JSON.stringify(data), JSON.stringify(data.list, null, 1), data.at.toJSON?.("key"));
  for (const x of [data.at, { list: data.list }, new Date(4)]) console.log(await Response.json(x).text());
}
await show();
const { toJSON } = Date.prototype;
Date.prototype.toJSON = function (key) {
  return key + "=" + toJSON.call(this);
};
Buffer.prototype.toJSON = function () {
  return this.toString("hex");
};
await show();
Object.defineProperty(Date.prototype, "toJSON", { enumerable: false });
await show();
delete Date.prototype.toJSON;
await show();

// With the original, they cross in one piece again.
Date.prototype.toJSON = toJSON;
await show();
console.log(JSON.stringify(theirs(Array.from({ length: 1000 }, (_, n) => new Date(n)))).length);
