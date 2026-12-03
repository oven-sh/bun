console.log("helper");
let kept;
export default { get: () => (kept ??= require("./y.cjs").v) };
