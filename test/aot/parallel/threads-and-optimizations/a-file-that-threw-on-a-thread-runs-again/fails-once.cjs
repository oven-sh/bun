const run = (globalThis.runs = (globalThis.runs ?? 0) + 1);
if (run === 1) throw new Error("first run");
exports.run = run;
