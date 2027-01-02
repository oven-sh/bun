// Bun's native code does not use the iterators of arrays for its own lists.
// It needs no engine.
import { createHash } from "node:crypto";
import { log } from "../system/common.js";

const useHost = () => [
  new Headers({ a: "b" }).get("a"),
  new URL("http://a/?b=c").searchParams.get("b"),
  new Request("http://a/", { method: "post", body: "b" }).method,
  createHash("md5").update("a").digest("hex"),
  `${Bun.spawnSync(["echo", "a"]).stdout}`,
  Bun.deepEquals({ a: new Date(0), b: /a/ }, { a: new Date(0), b: /a/ }),
];
const prototype = Object.getPrototypeOf([].values());
const [{ next }, { values }] = [prototype, Array.prototype];
delete prototype.next;
const first = useHost();
delete Array.prototype[Symbol.iterator];
const second = useHost();
((prototype.next = next), (Array.prototype[Symbol.iterator] = values));
log(first, second);
