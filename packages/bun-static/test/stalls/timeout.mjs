import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

(mkdirSync("slow"), writeFileSync("slow/file", "text"), existsSync("/hold/start"));
const text = readFile("slow/file", "utf8");
console.log(await Promise.race([text, new Promise(resolve => setTimeout(() => resolve("timeout"), 1))]));
existsSync("/hold/end");
console.log(await text);
