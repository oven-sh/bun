import { createHistogram, monitorEventLoopDelay } from "node:perf_hooks";
import { checkpoint, log } from "../system/common.js";

const histogram = monitorEventLoopDelay({ resolution: 1 });
histogram.enable();
while (histogram.count < 3) await Bun.sleep(2);
checkpoint();
const { count } = histogram;
while (histogram.count === count) await Bun.sleep(2);
histogram.disable();
const describe = new Function("h", "/* bun:jsc */ return [h.constructor.name, typeof h.record, h.count > 3, h.added]");
histogram.added = 1;
log(describe(histogram));
const clone = structuredClone(histogram);
log(describe(clone), clone.max === histogram.max);
try {
  createHistogram().add(histogram);
  log("added");
} catch (error) {
  log(error.code);
}
clone.reset();
log(clone.count, histogram.count > 0);
