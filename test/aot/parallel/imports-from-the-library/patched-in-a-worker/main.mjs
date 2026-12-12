// A Worker takes the names of the library by itself, after its own code has run.
import { describe } from "./reader.mjs";
console.log(describe());
new Worker(new URL("./worker.mjs", import.meta.url)).onmessage = ({ data }) => console.log(data);
