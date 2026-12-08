import * as rates from "rate-kit";
import { show } from "./tools";
const run = ((globalThis as any).appRuns = ((globalThis as any).appRuns ?? 0) + 1);
export const read = () => `app${run} ${show(rates)}`;
