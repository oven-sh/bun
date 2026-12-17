import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The 'http.client.request' trace span must be closed on every terminal path,
// including ones that never reach the parser or the emitErrorEvent funnel.
test("http.client.request span is closed when the proxy CONNECT tunnel fails", async () => {
  using dir = tempDir("trace-events-proxy", {
    // A fake proxy that rejects the CONNECT with 502 -> ERR_PROXY_TUNNEL on the request.
    "main.mjs": `
      import net from "node:net";
      import https from "node:https";
      const proxy = net.createServer(s => {
        s.once("data", () => { s.end("HTTP/1.1 502 Bad Gateway\\r\\n\\r\\n"); });
      });
      proxy.listen(0, "127.0.0.1", () => {
        const agent = new https.Agent({
          proxyEnv: { HTTPS_PROXY: \`http://127.0.0.1:\${proxy.address().port}\` },
        });
        const r = https.request({ host: "example.invalid", port: 443, path: "/", agent });
        r.on("error", e => { console.log("errored", e.code); proxy.close(); });
        r.end();
      });
    `,
  });
  const traceFile = join(String(dir), "node_trace.log");

  await using proc = Bun.spawn({
    cmd: [bunExe(), "--trace-event-categories", "node.http", "--trace-event-file-pattern", traceFile, "main.mjs"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  // The scenario must actually have happened for the assertion below to mean anything.
  expect(stdout).toContain("errored ERR_PROXY_TUNNEL");

  const events = JSON.parse(readFileSync(traceFile, "utf8")).traceEvents;
  const phases = events.filter(e => e.name === "http.client.request").map(e => e.ph);
  expect({ phases: phases.sort(), exitCode }).toEqual({ phases: ["b", "e"], exitCode: 0 });
});

// What node_dir.cc traces of a directory handle: opendir, readdir and closedir under node.fs_dir.async, each from the
// request to its completion, and nothing under node.fs.async or node.fs.sync.
test.concurrent.each(["--trace-event-categories", "createTracing().enable() after node:fs has loaded"])(
  "a Dir is traced as opendir, readdir and closedir under node.fs_dir.async: %s",
  async how => {
    const categories = ["node.fs_dir.async", "node.fs.async", "node.fs.sync"];
    using dir = tempDir("trace-events-dir", {
      d: { "a.txt": "" },
      "main.cjs": `
        const fs = require("node:fs");
        const { opendir } = fs;
        if (process.argv[2] === "enable") {
          require("node:trace_events").createTracing({ categories: ${JSON.stringify(categories)} }).enable();
        }
        const sync = fs.opendirSync("d");
        while (sync.readSync() !== null);
        sync.closeSync();
        try {
          opendir("d");
        } catch (error) {
          console.log(error.code);
        }
        opendir("d", (error, unread) => {
          if (error) throw error;
          console.log(fs.opendir === opendir);
          unread.close(async error => {
            if (error) throw error;
            for await (const entry of await opening) console.log(entry.name);
          });
        });
        // Asked for while the first directory is still being opened.
        const opening = fs.promises.opendir("d");
      `,
    });

    await using proc = Bun.spawn({
      cmd:
        how === "--trace-event-categories"
          ? [bunExe(), how, categories.join(","), "main.cjs"]
          : [bunExe(), "main.cjs", "enable"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    // The call without a callback threw before it reached the directory, and tracing left fs.opendir as it was.
    expect(stdout).toBe("ERR_INVALID_ARG_TYPE\ntrue\na.txt\n");

    // The phases of each name in the order they were written. The two opens were under way at once. Reads and closes
    // come one at a time, so however many of them the Dir needed, they read "be".
    const phases: Record<string, Record<string, string>> = {};
    const { traceEvents } = JSON.parse(readFileSync(join(String(dir), "node_trace.1.log"), "utf8"));
    for (const { cat, name, ph } of traceEvents) {
      if (!cat.startsWith("node,node.fs")) continue;
      const names = (phases[cat] ??= {});
      names[name] = (names[name] ?? "") + ph;
    }
    for (const names of Object.values(phases)) {
      for (const name in names) names[name] = names[name].replace(/^(?:be)+$/, "be");
    }
    expect({ phases, exitCode }).toEqual({
      phases: { "node,node.fs_dir,node.fs_dir.async": { opendir: "bbee", closedir: "be", readdir: "be" } },
      exitCode: 0,
    });
  },
);
