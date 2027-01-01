import { createRequire } from "node:module";
import { go, utils } from "./bundle.cjs";
import whole from "./bundle.cjs";
const { deep } = createRequire(import.meta.url)("./bundle.cjs");
console.log(go(), utils.Point.of(3).n, Object.keys(utils).join());
console.log(deep.inner.leaf(), new deep.Point(4).n, Object.keys(deep).join());
console.log(Object.keys(whole).join(), whole.deep.inner === deep.inner);
