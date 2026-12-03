console.log("helper");
exports.promise = Promise.resolve().then(() => import("./w.cjs"));
