// What a Worker preloads runs before the graph of its entry takes the names of the library.
import { describe } from "./reader.mjs";
console.log(describe());
const worker = new Worker(new URL("./worker.mjs", import.meta.url), { preload: [new URL("./patch.cjs", import.meta.url).href] });
worker.onmessage = ({ data }) => console.log(data);
