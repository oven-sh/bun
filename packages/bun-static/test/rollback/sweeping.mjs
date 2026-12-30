// There is no room for smaller tables once the engine has dropped its objects.
import { performance } from "node:perf_hooks";
import { attempt, leave, release } from "./room.mjs";

const kept = new URLPattern().exec("http://localhost/").inputs;
const same = performance.timerify(x => x);
const objects = Array.from({ length: 600_000 }, (_, n) => ({ n }));
for (const o of objects) kept.push(o);
leave(0);
kept.fill(0);
await Bun.sleep(1);
attempt("sweep", () => (Bun.gc(true), Bun.gc(true), same(1)));
attempt("identity", () => same(objects[0]) === objects[0]);
release();
attempt("identities", () => objects.every(o => o.n % 64 || same(o) === o));
