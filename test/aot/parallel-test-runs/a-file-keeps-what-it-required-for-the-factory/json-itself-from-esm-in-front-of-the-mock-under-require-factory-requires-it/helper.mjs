console.log("helper");
let kept;
export default { get: () => (kept ??= require("./w.json").v) };
