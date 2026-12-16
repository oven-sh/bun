const runs = (globalThis.kitRuns = (globalThis.kitRuns ?? 0) + 1);
let count = 0;
module.exports = Object.assign(() => "called", { next: () => `kit${runs}:${++count}`, label: `l${runs}` });
