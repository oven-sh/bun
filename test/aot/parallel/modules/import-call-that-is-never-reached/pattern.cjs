throw new Error("pattern");
import("./barrel.mjs").then(({ count }) => (exports.count = count));
