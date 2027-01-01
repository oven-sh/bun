import * as rates from "rate-kit";
const run = (globalThis.reqRuns = (globalThis.reqRuns ?? 0) + 1);
export const read = () => `req${run} ${rates.rate()} ${rates.tag}`;
