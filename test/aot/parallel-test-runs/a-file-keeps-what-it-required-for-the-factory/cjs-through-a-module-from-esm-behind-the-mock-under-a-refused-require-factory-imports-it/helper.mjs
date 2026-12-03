console.log("helper");
let kept;
export default { get: () => (kept ??= require("./e.mjs").v) };
