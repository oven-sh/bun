import v8 from "node:v8";
import vm from "node:vm";

const theirs = vm.runInNewContext("({ rows: Array.from({ length: 3000 }, (_, id) => ({ id, tags: [{ id }] })) })");
const ours = JSON.parse(JSON.stringify({ theirs, at: new Date(0) }));
console.log(JSON.stringify(v8.deserialize(v8.serialize(ours))).length);
