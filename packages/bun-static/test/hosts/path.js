import path from "node:path";
import { below, pick, report, text } from "./random.js";
const some = () => (below(30) ? text(8, "/", "/", ".", "..", "a", "b.c") : pick(undefined, 1, {}, []));
for (let round = 0; round < 500; round++) {
  const [a, b] = [some(), some()];
  [
    () => path.normalize(a),
    () => path.dirname(a),
    () => path.basename(a),
    () => path.basename(a, pick(b, ".c")),
    () => path.extname(a),
    () => path.parse(a),
    () => path.isAbsolute(a),
    () => path.posix.join(a, b),
    () => path.resolve(a, b),
    () => path.relative(a, b),
  ].forEach((f, n) => report([n, a, b], f));
}
