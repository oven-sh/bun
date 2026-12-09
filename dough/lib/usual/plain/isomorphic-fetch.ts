"use dough";
import { nativeFetch } from "./node-fetch-bases.ts";

const own = { fetch: (...args) => nativeFetch(...args) }.fetch;
export default Object.assign(own, { default: own, fetch: own });
export { own as fetch };
