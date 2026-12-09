const { spawnSync } = require("child_process");
const places = [
  `fs.readFile("/none", C)`,
  `fs.stat("/none", C)`,
  `fs.open("/none", C)`,
  `fs.readFile("/none", { signal: AbortSignal.abort() }, C)`,
  `zlib.gunzip("x", C)`,
  `require("crypto").randomBytes(1, C)`,
  `new PerformanceObserver(C).observe({ entryTypes: ["mark"] }), performance.mark("m")`,
  `addEventListener("x", async () => C()), dispatchEvent(new Event("x"))`,
  `setTimeout(atob, 0, "!")`,
  `process.emit("error", 1)`,
  `process.chdir("/none")`,
  `Bun.listen({ port: 0, hostname: "127.0.0.1", socket: { open: C, data() {} } }).port`,
];
const sockets = `Bun.connect({ hostname: "127.0.0.1", socket: { data() {} }, port: ${places.pop()} })`;
const served = `fetch(Bun.serve({ port: 0, development: false, fetch: C }).url).then(() => process.exit())`;
for (const place of [...places, sockets, served]) {
  const text = `const made = Object.assign(new Error("m"), { code: "E_X" });\nfunction C() {\n  throw made;\n}\n${place};`;
  const { stderr, status } = spawnSync(process.execPath, ["-e", text], { cwd: "/usr", env: { NO_COLOR: "1" }, encoding: "utf8" });
  const shown = stderr.split("\n").filter(line => line !== "" && !/^Bun v|^\s+at .*(node|internal):|^\d+ \|/.test(line));
  console.log(place.slice(0, 30), status, JSON.stringify(shown));
}
