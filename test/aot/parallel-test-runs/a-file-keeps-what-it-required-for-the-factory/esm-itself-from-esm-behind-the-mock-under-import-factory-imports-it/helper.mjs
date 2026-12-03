console.log("helper");
let kept;
export default { get: () => (kept ??= require("./w.mjs").v) };
