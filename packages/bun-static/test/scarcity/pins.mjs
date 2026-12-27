// An endless recursion, each frame of which points at many small cells. Prints how it ended, and the peak.
import { peak } from "./peak.mjs";

const latest = [];
const box = [n => (latest[0] = { n }), n => n][process.argv.length >> 3];
function dive(n) {
  // prettier-ignore
  const a = box(n), b = box(n), c = box(n), d = box(n), e = box(n), f = box(n), g = box(n), h = box(n), i = box(n), j = box(n), k = box(n), l = box(n);
  return dive(n + 1) + [a, b, c, d, e, f, g, h, i, j, k, l].join().length;
}
try {
  dive(0);
} catch (error) {
  console.log(error.name, peak(), latest.length);
}
