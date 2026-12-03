console.log("helper");
let kept;
export default { get: () => (kept ??= require("./w.cjs").v) };
