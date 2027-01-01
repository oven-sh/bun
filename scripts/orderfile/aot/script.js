import { work } from "./work.js";

const start = performance.now();
const results = work();
Bun.gc(true);
const { userCPUTime } = process.resourceUsage();
console.log(
  JSON.stringify({
    results,
    width: parseInt(process.env.COLUMNS),
    now: Date.now(),
    userCPUTime,
    ms: performance.now() - start,
  }),
);
process.exit(0);
