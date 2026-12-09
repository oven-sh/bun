// usage: bun --preload runtime/bun/preload.ts app.ts
import { plugin } from "bun";
import { dough } from "./plugin.ts";

try {
  plugin(dough([Bun.main], Bun.isMainThread && process.env.DOUGH_NATIVE !== "0"));
} catch (e: any) {
  if (e.code !== "ERR_DOUGH_REFUSED") throw e;
  process.exit(1);
}
