// A top level that waits for nothing ends the process, whatever housekeeping is left.
import { monitorEventLoopDelay } from "node:perf_hooks";

const [kind, engineAt, url] = process.argv.slice(2);
const show = () => new Function("/* bun:jsc */")();
if (engineAt === "first") show();
if (kind === "idle connection") console.log(await (await fetch(url)).text());
if (kind === "unread body") console.log((await fetch(url)).status);
if (kind === "early connection") fetch.preconnect(url);
if (kind === "lookup") await Bun.dns.lookup("localhost");
if (kind === "monitor") monitorEventLoopDelay().enable();
if (kind === "garbage") for (let n = 0; n < 4; n++) (Buffer.alloc(3e7, 1), await Bun.sleep(1));
if (kind === "timeout") setTimeout(console.log, 50, "fired").unref();
if (engineAt === "last") show();
const start = performance.now();
process.on("exit", () => console.log(performance.now() - start < 4000));
await new Promise(resolve => kind === "settled" && setTimeout(resolve, 10).unref());
