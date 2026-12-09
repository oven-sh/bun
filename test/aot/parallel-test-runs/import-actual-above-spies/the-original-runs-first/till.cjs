globalThis.tills = (globalThis.tills || 0) + 1;
console.log("the body of the till", globalThis.tills);
const run = globalThis.tills;
exports.total = () => "total " + run;
