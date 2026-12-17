// The build follows a URL below import.meta.url that holds brackets, a space or an escape.
import { fileURLToPath } from "node:url";
import { font } from "fonts";

const name = atob("aG9tZQ==");
console.log((await import(new URL("./[id].mjs", import.meta.url))).default);
console.log((await import(new URL(`./(my pages)/${name}.mjs`, import.meta.url).href)).default);
console.log((await import(fileURLToPath(new URL("./(my%20pages)/home.mjs", import.meta.url)))).default);
console.log((await import(new URL("./[my id].mjs", import.meta.url))).default);
console.log((await import(`${new URL("./", import.meta.url)}[my id].mjs`)).default);
console.log((await import(`${new URL("./(my pages)/", import.meta.url)}about us.mjs`)).default);
console.log(font);
