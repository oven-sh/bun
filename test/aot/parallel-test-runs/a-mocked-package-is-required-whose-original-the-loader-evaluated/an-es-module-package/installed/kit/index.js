const runs = (globalThis.kitRuns = (globalThis.kitRuns ?? 0) + 1);
let count = 0;
export const next = () => `kit${runs}:${++count}`;
export const label = `l${runs}`;
export default "default export";
