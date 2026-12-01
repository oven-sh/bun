globalThis.rateRuns = (globalThis.rateRuns || 0) + 1;
exports.kind = "rate";
exports.run = globalThis.rateRuns;
