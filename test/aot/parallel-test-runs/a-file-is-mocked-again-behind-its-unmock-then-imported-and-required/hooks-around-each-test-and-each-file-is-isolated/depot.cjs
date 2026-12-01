const run = (globalThis.depotRuns = (globalThis.depotRuns ?? 0) + 1);
console.log("depot runs", run);
exports.stock = () => `real${run}`;
