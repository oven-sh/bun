globalThis.runs = (globalThis.runs ?? 0) + 1;
const run = globalThis.runs;
export const chime = () => `chime ${run} of ${globalThis.runs}`;
export const tag = `own ${run}`;
