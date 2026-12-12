import * as rates from "rate-kit";
const run = ((globalThis as any).appRuns = ((globalThis as any).appRuns ?? 0) + 1);
export const read = () => `app${run} ${(rates as any).rate()} ${(rates as any).tag}`;
