const run = (globalThis.rateRuns = (globalThis.rateRuns ?? 0) + 1);
let calls = 0;
exports.rate = () => `rate${run}:${++calls}`;
exports.tag = `t${run}`;
exports.deep = { a: 1 };
