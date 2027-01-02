// inferred, open
import { inspect } from "node:util";

const one = process.argv.length - 1;
const many = JSON.parse("[" + "{},".repeat(4e6 * one) + "{}]");
if (!Bun.inspect({ many }).includes("... 3999901 more items")) console.log("another count");
if (!inspect(many).includes("... 3999901 more items")) console.log("another count in node:util");
if (process.memoryUsage().rss > 2 ** 30) console.log("what is left out takes room");
if (!Bun.inspect(JSON.parse("[" + "0,".repeat(45e6 * one) + "0]")).includes("44999901")) console.log("no zeros");
const rows = Array.from({ length: 150 * one }, (_, id) => ({ id, rest: [] }));
if (!inspect(rows, { maxArrayLength: null }).includes("id: 149")) console.log("abridged");
rows[3].rest.push(rows);
if (!inspect(rows, { depth: 5 }).includes("[Circular *1]")) console.log("no cycle");
console.log("done");
