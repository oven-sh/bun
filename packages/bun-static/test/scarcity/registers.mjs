// The low halves of eight numbers are spread over the start of the heap. They wait in registers while a native calls back.
import { Database } from "bun:sqlite";

const db = new Database(":memory:");
let list;
db.function("drop_list", () => ((list = null), Bun.gc(true), process.memoryUsage.rss() >> 20));
const statement = db.prepare("select drop_list() as size");
function wait(step) {
  const a = 2 ** 52 + 7 * step;
  // prettier-ignore
  const b = a + step, c = b + step, d = c + step, e = d + step, f = e + step, g = f + step, h = g + step;
  const size = +statement.get().size;
  return (((((((size * a) / b) * c) / d) * e) / f) * g) / h;
}
setTimeout(() => {
  list = [..."a".repeat(+process.argv[2])];
  setTimeout(() => console.log(Math.round(wait(+process.argv[3]))), 1);
}, 1);
