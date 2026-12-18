// sealed
// A short slice of a text that has room to grow must not keep that through a move, or the next comes twice as late.
import { readFileSync } from "node:fs";

const status = name => RegExp(name + ":\\s+(\\d+)").exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10;
setTimeout(async () => {
  const kept = [];
  for (; kept.length < 200; await new Promise(setImmediate)) kept.push(String(kept.length).padEnd(3e6).slice(0, 600));
  const megabytes = status("VmHWM") - status("RssFile");
  console.log(megabytes < 100 ? "done" : megabytes);
});
