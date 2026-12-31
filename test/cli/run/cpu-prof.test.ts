// Runs alone: it compares what a timer samples with a clock.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "fs";
import {
  bunEnv,
  bunExe,
  bunRun,
  isASAN,
  isDebug,
  isGlibc,
  isLinux,
  isWindows,
  libcPathForDlopen,
  tempDir,
} from "harness";
import { join } from "path";

// Every workload below is time-bounded for 500ms. The sampler is a thread of its own, which on a busy machine runs a few
// times in 100ms, or not once: "No samples collected." in --cpu-prof-md output.
describe.concurrent("--cpu-prof", () => {
  test("generates CPU profile with default name", async () => {
    using dir = tempDir("cpu-prof", {
      "test.js": `
        // CPU-intensive task
        function fibonacci(n) {
          if (n <= 1) return n;
          return fibonacci(n - 1) + fibonacci(n - 2);
        }

        const now = performance.now();
        while (now + 500 > performance.now()) {
            Bun.inspect(fibonacci(20));
        }
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "--cpu-prof", "test.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "inherit",
      stderr: "inherit",
    });

    const exitCode = await proc.exited;

    // Check that a .cpuprofile file was created
    const files = readdirSync(String(dir));
    const profileFiles = files.filter(f => f.endsWith(".cpuprofile"));

    expect(profileFiles.length).toBeGreaterThan(0);
    expect(exitCode).toBe(0);

    // Read and validate the profile
    const profilePath = join(String(dir), profileFiles[0]);
    const profileContent = readFileSync(profilePath, "utf-8");
    const profile = JSON.parse(profileContent);

    // Validate Chrome CPU Profiler format
    expect(profile).toHaveProperty("nodes");
    expect(profile).toHaveProperty("startTime");
    expect(profile).toHaveProperty("endTime");
    expect(profile).toHaveProperty("samples");
    expect(profile).toHaveProperty("timeDeltas");

    expect(Array.isArray(profile.nodes)).toBe(true);
    expect(Array.isArray(profile.samples)).toBe(true);
    expect(Array.isArray(profile.timeDeltas)).toBe(true);

    // Validate root node
    expect(profile.nodes.length).toBeGreaterThan(0);
    const rootNode = profile.nodes[0];
    expect(rootNode.id).toBe(1);
    expect(rootNode.callFrame.functionName).toBe("(root)");

    // Validate node structure
    profile.nodes.forEach((node: any) => {
      expect(node).toHaveProperty("id");
      expect(node).toHaveProperty("callFrame");
      expect(node).toHaveProperty("hitCount");
      expect(node.callFrame).toHaveProperty("functionName");
      expect(node.callFrame).toHaveProperty("scriptId");
      expect(node.callFrame).toHaveProperty("url");
      expect(node.callFrame).toHaveProperty("lineNumber");
      expect(node.callFrame).toHaveProperty("columnNumber");
    });

    // Validate samples point to valid nodes
    const nodeIds = new Set(profile.nodes.map((n: any) => n.id));
    profile.samples.forEach((sample: number) => {
      expect(nodeIds.has(sample)).toBe(true);
    });

    // Validate time deltas
    expect(profile.timeDeltas.length).toBe(profile.samples.length);
    // For very fast programs, start and end times might be equal or very close
    expect(profile.startTime).toBeLessThanOrEqual(profile.endTime);

    // CRITICAL: Validate timestamps are positive and in microseconds
    // Chrome DevTools requires timestamps in microseconds since Unix epoch
    // A valid timestamp should be > 1000000000000000 (around year 2001)
    // and < 3000000000000000 (around year 2065)
    expect(profile.startTime).toBeGreaterThan(1000000000000000);
    expect(profile.startTime).toBeLessThan(3000000000000000);
    expect(profile.endTime).toBeGreaterThan(1000000000000000);
    expect(profile.endTime).toBeLessThan(3000000000000000);
  });

  test("--cpu-prof-name sets custom filename", async () => {
    using dir = tempDir("cpu-prof-name", {
      "test.js": `
        function loop() {
          const end = Date.now() + 500;
          while (Date.now() < end) {}
        }
        loop();
      `,
    });

    const customName = "my-profile.cpuprofile";

    await using proc = Bun.spawn({
      cmd: [bunExe(), "--cpu-prof", "--cpu-prof-name", customName, "test.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "inherit",
      stderr: "inherit",
    });

    const exitCode = await proc.exited;

    const files = readdirSync(String(dir));
    expect(files).toContain(customName);
    expect(exitCode).toBe(0);
  });

  // On Windows the path buffer is ~98 KB and the CreateProcess command-line
  // limit is ~32 KB, so an overflowing CLI argument cannot be delivered. On
  // POSIX 5000 bytes exceeds the fixed path buffer (Linux 4096, macOS 1024);
  // 2500 + 2500 exercises the combined bound with components that fit
  // individually on Linux.
  test.skipIf(isWindows).each([
    ["--cpu-prof-dir", ["--cpu-prof-dir", Buffer.alloc(5000, "d").toString()]],
    ["--cpu-prof-name", ["--cpu-prof-name", Buffer.alloc(5000, "n").toString()]],
    [
      "--cpu-prof-dir + --cpu-prof-name combined",
      ["--cpu-prof-dir", Buffer.alloc(2500, "d").toString(), "--cpu-prof-name", Buffer.alloc(2500, "n").toString()],
    ],
  ] as const)("%s longer than PATH_MAX reports an error instead of panicking", async (_label, args) => {
    using dir = tempDir("cpu-prof-pathmax", {
      "test.js": `const end = Date.now() + 60; while (Date.now() < end) {}`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "--cpu-prof", ...args, "test.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stdout).toBe("");
    expect(stderr).toContain("FilenameTooLong");
    expect(stderr).toContain("Failed to write CPU profile");
    expect(exitCode).toBe(0);
    expect(proc.signalCode).toBeNull();
  });

  test("--cpu-prof-dir sets custom directory", async () => {
    using dir = tempDir("cpu-prof-dir", {
      "test.js": `
        function loop() {
          const end = Date.now() + 500;
          while (Date.now() < end) {}
        }
        loop();
      `,
      "profiles": {},
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "--cpu-prof", "--cpu-prof-dir", "profiles", "test.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "inherit",
      stderr: "inherit",
    });

    const exitCode = await proc.exited;

    const profilesDir = join(String(dir), "profiles");
    const files = readdirSync(profilesDir);
    const profileFiles = files.filter(f => f.endsWith(".cpuprofile"));

    expect(profileFiles.length).toBeGreaterThan(0);
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows)("a backslash in --cpu-prof-dir is part of the name", async () => {
    using dir = tempDir("cpu-prof-dir-backslash", {});

    await using proc = Bun.spawn({
      cmd: [bunExe(), "--cpu-prof", "--cpu-prof-dir", "a\\b", "--cpu-prof-name", "p.cpuprofile", "-e", "1"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect({ stdout, stderr }).toEqual({ stdout: "", stderr: "" });
    expect(readdirSync(String(dir), { recursive: true }).sort()).toEqual(["a\\b", "a\\b/p.cpuprofile"]);
    expect(exitCode).toBe(0);
  });

  test("profile captures function names", async () => {
    using dir = tempDir("cpu-prof-functions", {
      "test.js": `
        function myFunction() {
          let sum = 0;
          const end = performance.now() + 500;
          while (performance.now() < end) {
            for (let i = 0; i < 1000; i++) sum += i;
          }
          return sum;
        }

        myFunction();
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "--cpu-prof", "test.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "inherit",
      stderr: "inherit",
    });

    const exitCode = await proc.exited;

    const files = readdirSync(String(dir));
    const profileFiles = files.filter(f => f.endsWith(".cpuprofile"));
    expect(profileFiles.length).toBeGreaterThan(0);

    const profilePath = join(String(dir), profileFiles[0]);
    const profile = JSON.parse(readFileSync(profilePath, "utf-8"));

    // Check that we captured some meaningful function names
    const functionNames = profile.nodes.map((n: any) => n.callFrame.functionName);
    expect(functionNames.some((name: string) => name !== "(root)" && name !== "(program)")).toBe(true);
    expect(exitCode).toBe(0);
  });

  test("--cpu-prof-md generates markdown format profile", async () => {
    using dir = tempDir("cpu-prof-md", {
      "test.js": `
        // CPU-intensive task for text profile
        function fibonacci(n) {
          if (n <= 1) return n;
          return fibonacci(n - 1) + fibonacci(n - 2);
        }

        function main() {
          const now = performance.now();
          while (now + 500 > performance.now()) {
            Bun.inspect(fibonacci(20));
          }
        }

        main();
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "--cpu-prof", "--cpu-prof-md", "test.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "inherit",
      stderr: "inherit",
    });

    const exitCode = await proc.exited;

    // Check that a .md file was created (not .cpuprofile)
    const files = readdirSync(String(dir));
    const mdFiles = files.filter(f => f.endsWith(".md") && f.startsWith("CPU."));

    expect(mdFiles.length).toBeGreaterThan(0);
    expect(exitCode).toBe(0);

    // Read and validate the markdown profile format
    const profilePath = join(String(dir), mdFiles[0]);
    const profileContent = readFileSync(profilePath, "utf-8");

    // Validate the markdown format has expected sections
    expect(profileContent).toContain("# CPU Profile");
    expect(profileContent).toContain("## Hot Functions (Self Time)");
    expect(profileContent).toContain("## Call Tree (Total Time)");
    expect(profileContent).toContain("## Function Details");
    expect(profileContent).toContain("## Files");

    // Validate header contains summary info in markdown table
    expect(profileContent).toMatch(/\| Duration \| Samples \| Interval \| Functions \|/);

    // Validate function details have caller/callee info
    expect(profileContent).toContain("**Called by:**");
    expect(profileContent).toContain("**Calls:**");
  });

  test("--cpu-prof-md with custom name", async () => {
    using dir = tempDir("cpu-prof-md-name", {
      "test.js": `
        function loop() {
          const end = Date.now() + 500;
          while (Date.now() < end) {}
        }
        loop();
      `,
    });

    const customName = "my-profile.md";

    // --cpu-prof-md works standalone, no need for --cpu-prof
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--cpu-prof-md", "--cpu-prof-name", customName, "test.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "inherit",
      stderr: "inherit",
    });

    const exitCode = await proc.exited;

    const files = readdirSync(String(dir));
    expect(files).toContain(customName);
    expect(exitCode).toBe(0);

    // Validate it's markdown format
    const profileContent = readFileSync(join(String(dir), customName), "utf-8");
    expect(profileContent).toContain("# CPU Profile");
  });

  test("--cpu-prof-md shows function details with relationships", async () => {
    using dir = tempDir("cpu-prof-md-details", {
      "test.js": `
        function workA() {
          let sum = 0;
          for (let i = 0; i < 500000; i++) sum += i;
          return sum;
        }
        function workB() {
          let sum = 0;
          for (let i = 0; i < 500000; i++) sum += i;
          return sum;
        }
        function main() {
          const now = performance.now();
          while (now + 500 > performance.now()) {
            workA();
            workB();
          }
        }
        main();
      `,
    });

    // --cpu-prof-md works standalone
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--cpu-prof-md", "test.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "inherit",
      stderr: "inherit",
    });

    const exitCode = await proc.exited;
    expect(exitCode).toBe(0);

    const files = readdirSync(String(dir));
    const mdFiles = files.filter(f => f.endsWith(".md") && f.startsWith("CPU."));
    expect(mdFiles.length).toBeGreaterThan(0);

    const profileContent = readFileSync(join(String(dir), mdFiles[0]), "utf-8");

    // Check markdown sections
    expect(profileContent).toMatch(/## Hot Functions \(Self Time\)/);
    expect(profileContent).toMatch(/## Call Tree \(Total Time\)/);
    expect(profileContent).toMatch(/## Function Details/);
    expect(profileContent).toMatch(/## Files/);

    // Check function detail headers (### `functionName`)
    expect(profileContent).toMatch(/^### `/m);
  });

  test("--cpu-prof-md works standalone without --cpu-prof", async () => {
    using dir = tempDir("cpu-prof-md-standalone", {
      "test.js": `
        function loop() {
          const end = Date.now() + 500;
          while (Date.now() < end) {}
        }
        loop();
      `,
    });

    // Use ONLY --cpu-prof-md without --cpu-prof
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--cpu-prof-md", "test.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "inherit",
      stderr: "inherit",
    });

    const exitCode = await proc.exited;

    // Check that a .md file was created
    const files = readdirSync(String(dir));
    const mdFiles = files.filter(f => f.endsWith(".md") && f.startsWith("CPU."));

    expect(mdFiles.length).toBeGreaterThan(0);
    expect(exitCode).toBe(0);

    // Validate it's the markdown format
    const profileContent = readFileSync(join(String(dir), mdFiles[0]), "utf-8");
    expect(profileContent).toContain("# CPU Profile");
  });

  test("--cpu-prof and --cpu-prof-md together creates both files", async () => {
    using dir = tempDir("cpu-prof-both-formats", {
      "test.js": `
        function loop() {
          const end = Date.now() + 500;
          while (Date.now() < end) {}
        }
        loop();
      `,
    });

    // Use both flags together
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--cpu-prof", "--cpu-prof-md", "test.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "inherit",
      stderr: "inherit",
    });

    const exitCode = await proc.exited;

    // Check that both .cpuprofile and .md files were created
    const files = readdirSync(String(dir));
    const jsonFiles = files.filter(f => f.endsWith(".cpuprofile"));
    const mdFiles = files.filter(f => f.endsWith(".md") && f.startsWith("CPU."));

    expect(jsonFiles.length).toBeGreaterThan(0);
    expect(mdFiles.length).toBeGreaterThan(0);
    expect(exitCode).toBe(0);

    // Validate JSON file
    const jsonContent = readFileSync(join(String(dir), jsonFiles[0]), "utf-8");
    const profile = JSON.parse(jsonContent);
    expect(profile).toHaveProperty("nodes");
    expect(profile).toHaveProperty("samples");

    // Validate markdown file
    const mdContent = readFileSync(join(String(dir), mdFiles[0]), "utf-8");
    expect(mdContent).toContain("# CPU Profile");
  });

  describe("bun test", () => {
    const file = (name: string) => `
      import { test } from "bun:test";
      function ${name}(n) {
        return n <= 1 ? n : ${name}(n - 1) + ${name}(n - 2);
      }
      test("${name}", () => {
        const now = performance.now();
        while (now + 500 > performance.now()) Bun.inspect(${name}(20));
      });`;
    const files = { "a.test.js": file("inFileA"), "b.test.js": file("inFileB") };
    const functionNames = (dir: string, profile: string) =>
      JSON.parse(readFileSync(join(dir, profile), "utf-8")).nodes.map((node: any) => node.callFrame.functionName);

    // One process runs both files, and with --isolate each in its own global.
    test.each([[[]], [["--isolate"]], [["--parallel=1"]]])("one profile of the whole run %j", async flags => {
      using dir = tempDir("cpu-prof-test", files);
      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "--cpu-prof", ...flags],
        cwd: String(dir),
        env: bunEnv,
        stdout: "inherit",
        stderr: "inherit",
      });
      const exitCode = await proc.exited;
      const profiles = readdirSync(String(dir)).filter(name => name.endsWith(".cpuprofile"));
      expect(profiles).toHaveLength(1);
      expect(functionNames(String(dir), profiles[0])).toContain("inFileA");
      expect(functionNames(String(dir), profiles[0])).toContain("inFileB");
      expect(exitCode).toBe(0);
    });

    test("--parallel: one profile for each worker, and none for the process that only hands out files", async () => {
      using dir = tempDir("cpu-prof-test", files);
      await using proc = Bun.spawn({
        // 0: both workers start at once, so each gets a file.
        cmd: [
          bunExe(),
          "test",
          "--cpu-prof",
          "--cpu-prof-md",
          "--cpu-prof-dir=profiles",
          "--parallel=2",
          "--parallel-delay=0",
        ],
        cwd: String(dir),
        env: bunEnv,
        stdout: "inherit",
        stderr: "inherit",
      });
      const exitCode = await proc.exited;
      const written = readdirSync(join(String(dir), "profiles"));
      const profiles = written.filter(name => name.endsWith(".cpuprofile"));
      expect(profiles).toHaveLength(2);
      expect(written.filter(name => name.endsWith(".md"))).toHaveLength(2);
      const names = profiles.flatMap(profile => functionNames(join(String(dir), "profiles"), profile));
      expect(names).toContain("inFileA");
      expect(names).toContain("inFileB");
      expect(exitCode).toBe(0);
    });
  });

  // https://github.com/oven-sh/bun/issues/44077
  // The timers in these fixtures are the waits being profiled.
  describe("time without a JavaScript frame", () => {
    async function run(flags: string[], script: string, env = bunEnv, expectedStderr: unknown = "") {
      using dir = tempDir("cpu-prof-idle", {
        "test.js": `
          function busy(ms) {
            const end = performance.now() + ms;
            while (performance.now() < end);
          }
          // A timer also counts the time until the loop waits for it. On Windows, starting a thread blocks until that
          // thread has run, so on a busy machine the first collection can outlast a timer set by the main script.
          function wait(ms, then = () => {}, parts = 10) {
            if (parts) setTimeout(wait, ms / 10, ms, then, parts - 1);
            else then();
          }
          ${script}`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), ...flags, "--cpu-prof-dir=profiles", "test.js"],
        cwd: String(dir),
        env,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: expect.any(String), stderr: expectedStderr, exitCode: 0 });
      const read = (extension: string) => {
        const name = readdirSync(join(String(dir), "profiles")).find(name => name.endsWith(extension));
        return name && readFileSync(join(String(dir), "profiles", name), "utf-8");
      };
      return { stdout, stderr, json: read(".cpuprofile")!, markdown: read(".md")! };
    }

    const kinds = { "(idle)": "idle", "(program)": "program", "(garbage collector)": "gc" } as const;
    const nothing = () => ({ idle: 0, program: 0, gc: 0, functions: 0 });

    function readMarkdown(markdown: string) {
      const milliseconds = (time: string) => {
        const [, value, unit] = time.match(/^([\d.]+)(us|ms|s)$/)!;
        return Number(value) * { us: 0.001, ms: 1, s: 1000 }[unit]!;
      };
      const [header, hotFunctions] = markdown.split("\n## ");
      const [, duration, samples] = header.match(/^\| ([\d.]+(?:us|ms|s)) \| (\d+) \|/m)!;
      const self = nothing();
      let precision = 0.01;
      const rows = hotFunctions.matchAll(/^\| [\d.]+% \| (\S+) \| \S+ \| \S+ \| `([^`]+)` \| (.*) \|$/gm);
      for (const [, time, name, location] of rows) {
        self[location ? "functions" : kinds[name]] += milliseconds(time);
        // Times are cut off.
        precision += milliseconds(time) < 1000 ? 0.1 : 10;
      }
      return { duration: milliseconds(duration), samples: Number(samples), precision, ...self };
    }

    function readJSON(json: string) {
      const { nodes, samples, timeDeltas, startTime, endTime } = JSON.parse(json);
      const [root] = nodes;
      const kindById = new Map<number, keyof ReturnType<typeof nothing>>();
      for (const [functionName, kind] of Object.entries(kinds)) {
        const found = nodes.filter((node: any) => node.callFrame.functionName === functionName && !node.callFrame.url);
        if (!found.length) continue;
        expect(found).toEqual([
          {
            id: expect.any(Number),
            callFrame: { functionName, scriptId: "0", url: "", lineNumber: -1, columnNumber: -1 },
            hitCount: expect.any(Number),
          },
        ]);
        expect(root.children).toContain(found[0].id);
        kindById.set(found[0].id, kind);
      }
      const hitCounts = nodes.map(() => 0);
      for (const id of samples) hitCounts[id - 1]++;
      expect(nodes.map((node: any) => node.hitCount)).toEqual(hitCounts);
      expect(root.hitCount).toBe(0);
      expect(timeDeltas).toHaveLength(samples.length);
      expect(timeDeltas.filter((delta: number) => delta < 0)).toEqual([]);
      expect(startTime).toBeInteger();
      expect(endTime).toBeInteger();

      const untilEnd = endTime - startTime - timeDeltas.reduce((sum: number, delta: number) => sum + delta, 0);
      expect(untilEnd).toBeGreaterThanOrEqual(0);
      // DevTools' flame chart: a sample lasts until the next one.
      const self = nothing();
      const selfByName: Record<string, number> = {};
      samples.forEach((id: number, i: number) => {
        const time = (timeDeltas[i + 1] ?? untilEnd) / 1000;
        const { functionName } = nodes[id - 1].callFrame;
        self[kindById.get(id) ?? "functions"] += time;
        selfByName[functionName] = (selfByName[functionName] ?? 0) + time;
      });
      const timeIn = (...names: string[]) => names.reduce((sum, name) => sum + (selfByName[name] ?? 0), 0);
      return { duration: (endTime - startTime) / 1000, samples: samples.length, nodes, timeIn, ...self };
    }

    async function againIfNotSampled<T>(
      [short, long]: [number, number],
      attempt: (amount: number) => Promise<T>,
      isSampled: (result: T) => boolean,
    ) {
      const result = await attempt(short);
      return isSampled(result) ? result : attempt(long);
    }

    async function runWithBothFormats(flags: string[], script: string, env = bunEnv, expectedStderr: unknown = "") {
      const profile = await run(["--cpu-prof", "--cpu-prof-md", ...flags], script, env, expectedStderr);
      const json = readJSON(profile.json);
      const markdown = readMarkdown(profile.markdown);
      for (const kind of ["idle", "program", "gc", "functions"] as const) {
        expect(markdown[kind]).toBeWithin(json[kind] - markdown.precision, json[kind] + 0.01);
      }
      expect(markdown.samples).toBe(json.samples);
      expect(profile.markdown).not.toContain("``");
      expect(profile.markdown).not.toMatch(/^### `\((idle|garbage collector)\)`$/m);
      return { ...profile, ...json };
    }

    test.each([1000, 5000])("a wait between two calls, --cpu-prof-interval=%d", async interval => {
      const profile = await runWithBothFormats(
        [`--cpu-prof-interval=${interval}`],
        `busy(250);
         wait(500, () => {
           busy(250);
           wait(100);
         });`,
      );

      expect(profile.markdown).not.toContain("ends early");
      expect(profile.idle).toBeWithin(250, profile.duration - 375);
      expect(profile.functions).toBeWithin(200, profile.duration - 250);

      const time = String.raw`[\d.]+% \| [\d.]+m?s`;
      const row = expect.stringMatching(new RegExp(String.raw`^\| (${time}) \| \1 \| \x60\(idle\)\x60 \|  \|$`));
      expect(profile.markdown.split("\n").filter(line => line.includes("(idle)"))).toEqual([
        expect.stringMatching(/^\*\*Top 10:\*\* .*`\(idle\)` [\d.]+%/),
        row,
        row,
      ]);
    });

    test("waits and calls that are shorter than the sampling interval", async () => {
      const profile = await againIfNotSampled(
        [80, 320],
        async calls => ({
          calls,
          ...(await runWithBothFormats(
            ["--cpu-prof-interval=8000"],
            `let remaining = ${calls};
             let waited = 0;
             function next(start) {
               waited += performance.now() - start;
               if (!remaining--) return console.log(waited);
               busy(5);
               setTimeout(next, 5, performance.now());
             }
             setImmediate(() => next(performance.now()));`,
          )),
        }),
        ({ samples }) => samples >= 40,
      );

      expect(profile.idle).toBeGreaterThan(Number(profile.stdout) / 4);
      expect(profile.timeIn("busy", "now")).toBeGreaterThan((profile.calls * 5) / 4);
    });

    test("a wait after the last call", async () => {
      const profile = await runWithBothFormats([], `busy(100); wait(500);`);

      expect(profile.idle).toBeWithin(250, profile.duration - 100);
    });

    test("the time after the last sample belongs to that sample", async () => {
      const profile = await runWithBothFormats(["--cpu-prof-interval=60000000"], `busy(500);`);

      expect(profile.samples).toBe(1);
      expect(profile.duration).toBeGreaterThanOrEqual(500);
      expect(profile.program + profile.gc + profile.functions).toBeGreaterThan(0);
    });

    test("nothing but a wait", async () => {
      const profile = await run(["--cpu-prof"], `wait(500);`);

      expect(readJSON(profile.json).idle).toBeGreaterThan(250);
    });

    test("a wait after another thread ended the one before it", async () => {
      const profile = await run(
        ["--cpu-prof-md"],
        `await Bun.password.hash("password", { algorithm: "bcrypt", cost: 8 });
         await Bun.sleep(500);`,
      );

      expect(readMarkdown(profile.markdown).idle).toBeGreaterThan(250);
    });

    test("a wait in spawnSync() belongs to that call", async () => {
      const profile = await runWithBothFormats(
        [],
        `const start = performance.now();
         const { success } = Bun.spawnSync([process.execPath, "-e", "Bun.sleepSync(400)"], { stderr: "inherit" });
         console.log(performance.now() - start);
         if (!success) process.exit(1);
         wait(500);`,
      );
      const blocked = Number(profile.stdout);

      expect(profile.timeIn("spawnSync")).toBeGreaterThan(blocked / 2);
      expect(profile.idle).toBeWithin(250, profile.duration - blocked);
    });

    const hitCount = (nodes: any[], ...names: string[]) =>
      nodes.reduce((sum, node) => sum + (names.includes(node.callFrame.functionName) ? node.hitCount : 0), 0);

    test("native code that goes on once a promise has settled is (program)", async () => {
      const { program, timeIn } = await againIfNotSampled(
        [500, 1500],
        ms =>
          runWithBothFormats(
            [],
            `const html = "<a></a>" + Buffer.alloc(128 << 10, "<p>x</p>");
             for (const end = performance.now() + ${ms}; performance.now() < end; ) {
               const rewriter = new HTMLRewriter().on("a", { element: () => new Promise(setImmediate) });
               await rewriter.transform(new Response(html)).arrayBuffer();
             }`,
          ),
        ({ program, timeIn }) => program > Math.max(250, 10 * timeIn("")),
      );

      expect(program).toBeGreaterThan(Math.max(250, 10 * timeIn("")));
    });

    test("so is a call from that code that returns before its stack is read", async () => {
      const { json } = await run(
        ["--cpu-prof"],
        `new HTMLRewriter()
           .on("a", { element: () => new Promise(setImmediate) })
           .on("b", { element() { busy(500); } })
           .transform(new Response("<a></a><b></b>"))
           .text();`,
        { ...bunEnv, BUN_JSC_forceSamplingProfilerToMissStacks: "1" },
      );

      expect(readJSON(json).program).toBeGreaterThan(250);
    });

    test.each([
      [
        "a reaction of Bun's own to a promise has no frame",
        ["(root)", "processTicksAndRejections", "runMicrotasks", "element"],
        `new HTMLRewriter()
           .on("a", { element: () => new Promise(resolve => setImmediate(process.nextTick, resolve)) })
           .on("b", { element() { work(); } })
           .transform(new Response("<a></a><b></b>"))
           .text();`,
      ],
      [
        "a function that is hidden from stack traces and has no name has no frame",
        ["(root)", "processTicksAndRejections", "onWarning"],
        `process.on("warning", function onWarning() { work(); });
         process.emitWarning("warning");`,
        expect.stringContaining("Warning: warning"),
      ],
      [
        "the function that resolves a promise has no frame, bound or not",
        ["(root)", "get then"],
        `const { resolve } = Promise.withResolvers();
         setImmediate(resolve.bind().bind(null, { get then() { work(); } }));`,
      ],
      [
        "another bound function has one",
        ["(root)", "bound bound callback", "callback"],
        `setImmediate(function callback() { work(); }.bind().bind().bind());`,
      ],
      [
        "a function that is hidden from stack traces and has a name has one",
        ["(root)", "onRSDefaultControllerStartFulfilled", "pull"],
        `new ReadableStream({ pull() { work(); } });`,
      ],
      [
        "a public function without a name has one",
        ["(root)", "", "compile"],
        `module._compile = function compile() { work(); };
         setImmediate(require.extensions[".js"], module, __filename);`,
      ],
      [
        "a Proxy that is called has no frame",
        ["(root)", "apply"],
        `setImmediate(new Proxy(function target() {}, { apply() { work(); } }));`,
      ],
      [
        "what is bound to a Proxy has one",
        ["(root)", "bound target", "apply"],
        `setImmediate(new Proxy(function target() {}, { apply() { work(); } }).bind().bind());`,
      ],
      [
        "a Proxy that constructs has none",
        ["(root)", "callback", "construct"],
        `const proxy = new Proxy(class {}, { construct() { work(); return {}; } });
         setImmediate(function callback() { new proxy(); });`,
      ],
      [
        "a function that a ShadowRealm wraps has only its own",
        ["(root)", "callback", "wrapped", "works"],
        `const wrapped = new ShadowRealm().evaluate("(function wrapped(works) { works(); })");
         setImmediate(function callback() { wrapped(function works() { work(); }); });`,
      ],
      [
        "a mock without a name has one",
        ["(root)", "(host)", ""],
        `import { mock } from "bun:test";
         setImmediate(mock(() => { work(); }));`,
      ],
      [
        "a built-in constructor has one",
        ["(root)", "callback", "Date", "valueOf"],
        `setImmediate(function callback() { new Date({ valueOf() { work(); } }); });`,
      ],
      // A fourth parameter would be done() for the rows that have three columns.
    ])("%s", async (...[, callers, script, stderr]) => {
      const names = await againIfNotSampled(
        [100, 1000],
        async ms => {
          const { json } = await run(["--cpu-prof"], `function work() { busy(${ms}); }\n${script}`, bunEnv, stderr);
          const { nodes } = JSON.parse(json);
          const names: string[] = [];
          let node = nodes.find(node => node.callFrame.functionName === "work");
          for (; node; node = nodes.find(caller => caller.children?.includes(node.id))) {
            names.unshift(node.callFrame.functionName);
          }
          return names;
        },
        names => names.length > 0,
      );

      expect(names).toEqual([...callers, "work"]);
    });

    test("a recursive function counts each sample once", async () => {
      const { total, calls, samples, duration } = await againIfNotSampled(
        [500, 1500],
        async ms => {
          const profile = await runWithBothFormats(
            ["--cpu-prof-interval=5000"],
            `function recurse(depth) {
               depth ? recurse(depth - 1) : busy(${ms});
             }
             recurse(3);`,
          );
          const callTree = profile.markdown.slice(profile.markdown.indexOf("## Call Tree"));
          const [, total, unit] = callTree.match(/^\| \S+ \| ([\d.]+)(m?s) \| \S+ \| \S+ \| `recurse` \|/m) ?? [];
          return {
            ...profile,
            total: Number(total) * (unit === "s" ? 1000 : 1),
            calls: Math.max(...Array.from(callTree.matchAll(/^- `recurse` \((\d+)\)$/gm), match => Number(match[1]))),
          };
        },
        ({ total, calls }) => total > 250 && calls > 1,
      );

      expect(total).toBeWithin(250, duration + 0.01);
      expect(calls).toBeWithin(2, samples + 1);
    });

    test("a C function that optimized code calls belongs to its caller", async () => {
      const { nodes, samples } = await againIfNotSampled(
        [60, 300],
        async rounds => {
          const { nodes, json } = await runWithBothFormats(
            [],
            `import { noInline } from "bun:jsc";
             function sines(sum) {
               for (let i = 0; i < 1000; i++) sum += Math.sin(i * 1e300);
               return sum;
             }
             function integers(sum) {
               for (let i = 0; i < 1000; i++) sum = (sum * 31 + i) | 0;
               return sum;
             }
             noInline(sines);
             noInline(integers);
             function repeatSines(sum) {
               for (const end = performance.now() + 5; performance.now() < end; ) sum = sines(sum);
             }
             function repeatIntegers(sum) {
               for (const end = performance.now() + 5; performance.now() < end; ) sum = integers(sum);
             }
             for (let i = 0; i < ${rounds}; i++) repeatSines(0), repeatIntegers(0);`,
          );
          // More in a row than fit into 5ms are those of a thread that is kept from running, wherever it happens to be.
          const isInStep = (id: number, i: number, ids: number[]) =>
            i < 6 || ids.slice(i - 6, i).some(before => before !== id);
          return { nodes, samples: JSON.parse(json).samples.filter(isInStep) as number[] };
        },
        ({ samples }) => samples.length >= 100,
      );
      const callers = nodes.filter(node => node.callFrame.functionName === "repeatSines");
      const callees = nodes.filter(node => callers.some(caller => caller.children?.includes(node.id)));
      const samplesIn = (nodes: any[], ...names: string[]) =>
        samples.filter(id => nodes.some(node => node.id === id && names.includes(node.callFrame.functionName))).length;

      expect({
        sines: samplesIn(nodes, "sines", "sin"),
        besideSines: samplesIn([...callers, ...callees], "repeatSines", "now"),
        integers: samplesIn(nodes, "integers"),
      }).toSatisfy(hits => hits.sines > hits.integers / 4 && hits.sines > 4 * hits.besideSines);
    });

    async function expectMostOfLoopIn(name: string, prepare: string, round: string, env: Record<string, string>) {
      const isMost = ({ hits, nameless, program, of }: Record<string, number>) =>
        of >= 60 && hits > of / 3 && hits > program && hits > 10 * nameless;
      const { stdout, stderr, exitCode } = await bunRun(
        [
          "-e",
          `import { Session } from "node:inspector/promises";
           // It takes a while to write it into the message of an error.
           const big = 10n ** 2000n;
           ${prepare}
           const session = new Session();
           session.connect();
           await session.post("Profiler.enable");
           let share;
           // A thread that is kept from running gets many in a row, wherever it happens to be.
           const isKeptWaiting = (name, i, all) => name === "(program)" && all[i - 1] === name && all[i - 2] === name;
           const counts = (name, i, all) => name !== "(garbage collector)" && !isKeptWaiting(name, i, all);
           const deadline = performance.now() + 20_000;
           for (let attempts = 0; attempts < 5 && !(share && (${isMost})(share)); attempts++) {
             const names = [];
             do {
               await session.post("Profiler.start");
               for (const end = performance.now() + 40; performance.now() < end; ) ${round}
               const { nodes, samples } = (await session.post("Profiler.stop")).profile;
               names.push(...samples.map(id => nodes[id - 1].callFrame.functionName).filter(counts));
             } while (names.length < 60 && performance.now() < deadline);
             share = {
               hits: names.filter(name => name === ${JSON.stringify(name)}).length,
               nameless: names.filter((name, i) => /^(\\(unknown\\)|\\(host\\)|)$/.test(name) && name !== names[i - 1]).length,
               program: names.filter(name => name === "(program)").length,
               of: names.length,
             };
           }
           console.log(JSON.stringify(share));`,
        ],
        // -e compiles on the main thread, where this loop can take a whole round.
        { BUN_JSC_useConcurrentJIT: "1", ...env },
      );

      expect({ stdout, stderr, exitCode }).toEqual({ stdout: expect.any(String), stderr: "", exitCode: 0 });
      expect(JSON.parse(stdout)).toSatisfy(isMost);
    }

    describe.each([
      ["the default options", {}],
      ["no optimizations", { BUN_JSC_useDFGJIT: "0" }],
    ])("with %s", (_, env) => {
      // Where the clock is a system call, it gets most of the samples of a short round.
      const manyTimes = "for (let i = 0; i < 20; i++)";

      test.each([
        ["a call of what is not a function", "fails", `function fails() { big(); }`],
        ["a read of arguments.callee in strict code", "fails", `function fails() { arguments.callee; }`],
        [
          "a construction of an arrow function",
          "fails",
          `const arrow = () => {};
           function fails() { new arrow(); }`,
        ],
        [
          "a read of an accessor without a getter",
          "fails",
          `const object = { set x(value) {} };
           function fails() { for (let i = 0; i < 1000; i++) object.x; }`,
        ],
        [
          "a write to an accessor without a setter",
          "fails",
          `const sloppy = "return function fails() { for (let i = 0; i < 1000; i++) object.x = i; }";
           const fails = new Function("object", sloppy)({ get x() {} });`,
        ],
        [
          "such a write by strict code that has met a setter",
          "write",
          `const make = set => Object.defineProperty({}, "x", { get() {}, set });
           const [withSetter, without] = [make(function set() {}), make()];
           function write(object) { object.x = 1; }
           function fails() { write(withSetter); write(without); }`,
        ],
        [
          "super() without a parent",
          "Orphan",
          `class Orphan extends null { constructor() { super(); } }
           function fails() { new Orphan(); }`,
        ],
        [
          "a result that cannot leave a ShadowRealm",
          "fails",
          `const wrapped = new ShadowRealm().evaluate("const object = {}; () => object");
           function fails() { wrapped(); }`,
        ],
      ])("%s belongs to %s", (...[, name, prepare]) =>
        expectMostOfLoopIn(name, prepare, `${manyTimes} try { fails(); } catch {}`, env),
      );

      test("a stack overflow in WebAssembly belongs to the function", () =>
        expectMostOfLoopIn(
          ".wasm-function[0]",
          `// (module (func $fails (export "fails") (call $fails)))
           const bytes = Uint8Array.fromBase64("AGFzbQEAAAABBAFgAAADAgEABwkBBWZhaWxzAAAKBgEEABAACw==");
           const { fails } = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;`,
          `try { fails(); } catch {}`,
          // A debug build takes seconds to unwind all of the stack.
          { ...env, BUN_JSC_maxPerThreadStackUsage: "450000" },
        ));

      test.each([
        ["of what is not a function", `big`, `Promise.resolve().then(job)`],
        ["of that below a Proxy", `big`, `Promise.resolve().then(new Proxy(job, {}))`],
        ["of that in a trap", `big`, `Promise.resolve().then(new Proxy(job, { apply: job }))`],
        ["of that below finally() of a subclass", `big`, `Subclass.resolve().finally(job)`],
        ["of a revoked Proxy", `revoked.proxy`, `Promise.resolve().then(job)`],
        ["of the getter of arguments.callee", `getter`, `Promise.resolve().then(job)`],
      ])("a tail call %s belongs to the job that makes it", (...[, callee, promise]) =>
        expectMostOfLoopIn(
          "job",
          `class Subclass extends Promise {}
           const revoked = Proxy.revocable(function target() {}, {});
           revoked.revoke();
           const getter = (function () { return Object.getOwnPropertyDescriptor(arguments, "callee").get; })();
           function job() { return ${callee}(); }`,
          `${manyTimes} try { await ${promise}; } catch {}`,
          env,
        ),
      );

      test("of two wrappers that are all there is, the one that was called has the frame", () =>
        expectMostOfLoopIn(
          "named",
          `const realm = new ShadowRealm();
           const wrapped = realm.evaluate("var revoked = Proxy.revocable(function named() {}, {}); revoked.proxy");
           realm.evaluate("revoked.revoke()");`,
          `${manyTimes} try { await Promise.resolve().then(wrapped); } catch {}`,
          env,
        ));
    });

    test("a built-in function has the same caller with and without a callback above it", async () => {
      const { nodes } = await againIfNotSampled(
        [200, 1000],
        ms =>
          runWithBothFormats(
            [],
            `const list = Array.from({ length: 5000 }, (_, i) => ({ i }));
             const job = () => JSON.stringify([list, { toJSON: () => busy(1) }]);
             for (const end = performance.now() + ${ms}; performance.now() < end; ) await Promise.resolve().then(job);`,
          ),
        ({ nodes }) => hitCount(nodes, "stringify") > 0 && hitCount(nodes, "busy", "now") > 0,
      );

      expect(hitCount(nodes, "stringify")).toBeGreaterThan(0);
      expect(hitCount(nodes, "busy", "now")).toBeGreaterThan(0);
      expect(nodes.filter(node => node.callFrame.functionName === "stringify")).toHaveLength(1);
    });

    test("a function keeps its time if code is compiled right after it", async () => {
      const areAlike = (hits: { inARow: number; beforeEval: number }) =>
        hits.inARow >= 10 && hits.beforeEval > hits.inARow / 3;
      const hits = await againIfNotSampled(
        [500, 1500],
        async ms => {
          const { nodes } = await runWithBothFormats(
            [],
            `import { noInline } from "bun:jsc";
             function inARow(count) {
               let sum = 0;
               for (let i = 0; i < count; i++) sum = (sum * 31 + i) | 0;
               return sum;
             }
             function beforeEval(count) {
               let sum = 0;
               for (let i = 0; i < count; i++) sum = (sum * 31 + i) | 0;
               return sum;
             }
             noInline(inARow);
             noInline(beforeEval);
             for (let count = 100, end = performance.now() + ${ms}; performance.now() < end; ) {
               const start = performance.now();
               for (let i = 0; i < 200; i++) inARow(count);
               const middle = performance.now();
               for (let i = 0; i < 200; i++) beforeEval(count), (0, eval)("this");
               // Both are short: what was lost is the time it takes to suspend a thread.
               const loops = middle - start, evals = performance.now() - middle - loops;
               count = Math.max(count * Math.min(Math.max(evals / 2 / loops, 1 / 4), 16), 50);
             }`,
          );
          return { inARow: hitCount(nodes, "inARow"), beforeEval: hitCount(nodes, "beforeEval") };
        },
        areAlike,
      );

      expect(hits).toSatisfy(areAlike);
    });

    test.skipIf(!isLinux).each([
      {
        name: "WebAssembly traps",
        prepare: `
          // (module (memory 1) (func (export "load") (param i32) (result i32) (i32.load (local.get 0))))
          const bytes = Uint8Array.fromBase64("AGFzbQEAAAABBgFgAX8BfwMCAQAFAwEAAQcIAQRsb2FkAAAKCQEHACAAKAIACw==");
          const { load } = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
          const fail = () => load(0x7ffffff0), isExpected = error => error instanceof WebAssembly.RuntimeError;`,
      },
      {
        name: "optimized code is interrupted",
        prepare: `
          import { Script } from "node:vm";
          const script = new Script("for (let i = 0; ; i++);");
          const fail = () => script.runInThisContext({ timeout: ms / ${isDebug || isASAN ? 4 : 100} });
          const isExpected = error => error.code === "ERR_SCRIPT_EXECUTION_TIMEOUT";`,
      },
    ])("$name while signal handlers run on another stack", async ({ prepare }) => {
      const hitsBelow = (nodes: any[], node: any): number =>
        (node.children ?? []).reduce((sum: number, id: number) => sum + hitsBelow(nodes, nodes[id - 1]), node.hitCount);
      const fewestHits = (nodes: any[]) =>
        Math.min(
          ...["faults", "suspensions"].map(name =>
            hitsBelow(nodes, nodes.find(node => node.callFrame.functionName === name) ?? { hitCount: 0 }),
          ),
        );
      const { stdout, nodes } = await againIfNotSampled(
        [300, 1000],
        ms =>
          runWithBothFormats(
            [`--cpu-prof-interval=${isDebug || isASAN ? 1000 : 100}`],
            `import { dlopen, ptr } from "bun:ffi";
             const { alarm, sigaction, sigaltstack } = dlopen(${JSON.stringify(libcPathForDlopen())}, {
               alarm: { args: ["u32"], returns: "u32" },
               sigaction: { args: ["i32", "ptr", "ptr"], returns: "i32" },
               sigaltstack: { args: ["ptr", "ptr"], returns: "i32" },
             }).symbols;
             alarm(30); // Ends the process if it hangs.
             const ms = ${ms};
             ${prepare}

             const stack = (globalThis.stack = Buffer.alloc(1 << 20)), previousStack = new BigUint64Array(3);
             const results = [sigaltstack(new BigUint64Array([BigInt(ptr(stack)), 0n, BigInt(stack.length)]), previousStack)];

             let calls = 0, failures = 0, handlers = 0;
             function failWithHandlerOnStack(signal) {
               // What the Go runtime does to the handlers that it finds.
               const SA_ONSTACK = 0x08000000, handler = 8, mask = 128, flags = 8, restorer = 8;
               const action = new DataView(new ArrayBuffer(handler + mask + flags + restorer));
               results.push(sigaction(signal, null, action));
               handlers += action.getBigUint64(0, true) > 1n;
               action.setUint32(handler + mask, action.getUint32(handler + mask, true) | SA_ONSTACK, true);
               results.push(sigaction(signal, action, null));

               for (const end = performance.now() + ms; performance.now() < end; calls++) {
                 try {
                   fail();
                 } catch (error) {
                   failures += isExpected(error);
                 }
               }
             }
             const SIGSEGV = 11, SIGPWR = 30;
             (function faults() { failWithHandlerOnStack(SIGSEGV); })();
             const stackWasUsed = !stack.equals(Buffer.alloc(stack.length));
             (function suspensions() { failWithHandlerOnStack(SIGPWR); })();
             results.push(sigaltstack(previousStack, null));
             console.log(JSON.stringify({ results, handlers, allFail: failures === calls, stackWasUsed }));`,
            {
              ...bunEnv,
              ASAN_OPTIONS: `${bunEnv.ASAN_OPTIONS ?? ""}:allow_user_segv_handler=1`,
              BUN_JSC_useConcurrentJIT: "0",
              BUN_JSC_useWasmIPInt: "0",
            },
          ),
        ({ stdout, nodes }) => fewestHits(nodes) >= 100 && JSON.parse(stdout).stackWasUsed,
      );

      expect(JSON.parse(stdout)).toEqual({
        results: [0, 0, 0, 0, 0, 0],
        handlers: 2,
        allFail: true,
        stackWasUsed: true,
      });
      expect(fewestHits(nodes)).toBeGreaterThan(25);
    });

    test.each([
      ["directly", `setImmediate(outermost);`],
      ["as the target of a Proxy", `setImmediate(new Proxy(outermost, {}));`],
      ["as the trap of a Proxy", `setImmediate(new Proxy(() => {}, { apply: outermost }));`],
      ["by finally() of a subclass", `(class extends Promise {}).resolve().finally(outermost);`],
    ])(
      "a call that returns before its stack is read belongs to the function that was called %s",
      async (...[, call]) => {
        const profile = await run(
          ["--cpu-prof"],
          `function outermost() {
           JSON.stringify({ toJSON: () => busy(500) });
         }
         ${call}`,
          { ...bunEnv, BUN_JSC_forceSamplingProfilerToMissStacks: "1" },
        );
        const { nodes, timeIn } = readJSON(profile.json);
        const byId = new Map(nodes.map(node => [node.id, node]));

        expect(nodes[0].children.flatMap(id => byId.get(id).children ?? [])).toEqual([]);
        expect(hitCount(nodes, "busy", "toJSON", "stringify")).toBe(0);
        expect(timeIn("outermost")).toBeGreaterThan(250);
      },
    );

    test.each([
      ["gets the trap of a Proxy", "(host)", -1, `new Proxy(() => {}, { get apply() { busy(500); } })`],
      [
        "goes to a ShadowRealm",
        "wrapped",
        0,
        `new ShadowRealm().evaluate("(function wrapped() { (" + busy + ")(500); })")`,
      ],
    ])("such a call is not (program) if it %s", async (...[, name, lineNumber, callback]) => {
      const { json } = await run(["--cpu-prof"], `setImmediate(${callback});`, {
        ...bunEnv,
        BUN_JSC_forceSamplingProfilerToMissStacks: "1",
      });
      const { nodes, timeIn } = readJSON(json);

      expect(timeIn(name)).toBeGreaterThan(250);
      // The wrapper has the same name, and can get a sample before it makes its call.
      const [most] = nodes.filter(node => node.callFrame.functionName === name).sort((a, b) => b.hitCount - a.hitCount);
      expect(most.callFrame.lineNumber).toBe(lineNumber);
    });

    test("such a call has the line of its function in the markdown", async () => {
      const { stdout, markdown } = await run(
        ["--cpu-prof-md"],
        // Only the source map knows of the empty lines.
        `${Buffer.alloc(20, "\n")}setImmediate(function outermost() {
           busy(500);
         });
         const lines = require("fs").readFileSync(__filename, "utf8").split("\\n");
         console.log(lines.findIndex(line => line.includes("outermost")) + 1);`,
        { ...bunEnv, BUN_JSC_forceSamplingProfilerToMissStacks: "1" },
      );

      expect(markdown.match(/^\|.* `outermost` \| `.*:(\d+)` \|$/m)?.[1]).toBe(stdout.trim());
    });

    test("a profile that is full ends there", async () => {
      const result = await againIfNotSampled(
        [500, 2000],
        async ms => {
          const { stdout, stderr, json, markdown, duration } = await runWithBothFormats(
            ["--cpu-prof-interval=100"],
            `busy(${ms});
             console.log(Date.now());
             busy(50);`,
            { ...bunEnv, BUN_JSC_forceSamplingProfilerToBeFullAtSize: "10" },
            expect.any(String),
          );
          // One is cut off behind the first decimal, the other behind the microseconds.
          const isDuration = (value: number, unit: number) => Math.abs(duration - value * unit) < unit / 10 + 0.002;
          return {
            stderr: stderr.replace(/([\d.]+)(us|ms|s)\b/, (time, value, unit) =>
              isDuration(value, { us: 0.001, ms: 1, s: 1000 }[unit]) ? "its duration" : time,
            ),
            note: markdown.split("\n")[6],
            endsEarly: JSON.parse(json).endTime / 1000 < Number(stdout),
          };
        },
        result => result.endsEarly,
      );

      expect(result).toEqual({
        stderr:
          "warn: The CPU profile ends after its duration: there was no room for more samples\n" +
          "note: A longer sampling interval covers more time\n",
        note: "**This profile ends early:** there was no room for more samples.",
        endsEarly: true,
      });
    });

    test.each([
      ["a script", `require("vm").runInThisContext(source, "script.js")`],
      ["indirect eval", `(0, eval)(source)`],
      ["direct eval", `eval(source)`],
    ])("the top level of %s is not (program)", async (_, evaluate) => {
      const { json, markdown } = await run(
        ["--cpu-prof", "--cpu-prof-md", "--cpu-prof-interval=5000"],
        `const source = "for (const end = performance.now() + 500; performance.now() < end; );";
         (function evaluates() { ${evaluate}; })();`,
      );
      const { nodes } = readJSON(json);
      const below = (node: any): string[] =>
        (node.children ?? []).flatMap((id: number) => [nodes[id - 1].callFrame.functionName, ...below(nodes[id - 1])]);
      const names = below(nodes.find((node: any) => node.callFrame.functionName === "evaluates"));
      expect(names).toContain("");
      expect(names).not.toContain("(program)");
      expect(markdown).not.toMatch(/`\(program\)` \| `/);
    });

    test("a collection is (garbage collector)", async () => {
      const profile = await runWithBothFormats(
        [],
        `const live = Array.from({ length: 50_000 }, (_, i) => ({ i }));
         const end = performance.now() + 500;
         while (performance.now() < end) Bun.gc(true);
         console.log(live.length);`,
      );

      expect(profile.gc).toBeGreaterThan(250);
    });

    // https://github.com/nodejs/node/blob/v26.12.1/deps/v8/src/profiler/tick-sample.h#L79-L80
    test.each([
      { depth: 255, env: {} },
      { depth: 260, env: { BUN_JSC_samplingProfilerMaxStackDepth: "260" } },
      { depth: 20, env: { BUN_JSC_samplingProfilerMaxStackDepth: "20" } },
    ])("a sample has the innermost $depth frames", async ({ depth, env }) => {
      const profile = await run(
        ["--cpu-prof", "--cpu-prof-interval=50000"],
        `import { noInline } from "bun:jsc";
         function recurse(depth) {
           return depth ? recurse(depth - 1) + 1 : busy(500);
         }
         noInline(recurse);
         noInline(busy);
         recurse(400);`,
        { ...bunEnv, ...env },
      );
      const { nodes } = readJSON(profile.json);
      const depths = new Map([[1, 0]]);
      for (const { id, children = [] } of nodes) for (const child of children) depths.set(child, depths.get(id)! + 1);

      expect(nodes.map(node => node.callFrame.functionName)).toContain("busy");
      expect(Math.max(...depths.values())).toBe(depth);
    });

    // A plain timed wait lasts until the next tick of the system's clock, 15.6 ms apart.
    test.if(isWindows)("the interval is not rounded up to the system's clock", async () => {
      const profile = await runWithBothFormats(["--cpu-prof-interval=2000"], `wait(500);`);

      expect(profile.duration / profile.samples).toBeLessThan(8);
    });

    test.each([
      [249, "249us"],
      [0, "1.0ms"],
    ])("--cpu-prof-interval=%d is an interval of %s", async (interval, expected) => {
      const profile = await run(["--cpu-prof-md", `--cpu-prof-interval=${interval}`], `busy(100);`);

      expect(profile.markdown.match(/^\| \S+ \| \d+ \| (\S+) \|/m)![1]).toBe(expected);
    });

    test.each([
      ["a session that disconnects", `session.disconnect();`],
      ["Profiler.disable", `session.post("Profiler.disable");`],
      ["Profiler.stop", `session.post("Profiler.start"); session.post("Profiler.stop");`],
      ["profile()", `profile(() => {}, 60_000_000);`],
      ["startSamplingProfiler()", `startSamplingProfiler(undefined, 60_000_000); samplingProfilerStackTraces();`],
    ])("is not affected by %s", async (_, statement) => {
      const { nodes, idle } = await againIfNotSampled(
        [50, 500],
        ms =>
          runWithBothFormats(
            [],
            `import { profile, samplingProfilerStackTraces, startSamplingProfiler } from "bun:jsc";
             import { Session } from "node:inspector";
             function before() { busy(${ms}); }
             function after() { busy(${ms}); }
             const session = new Session();
             session.connect();
             session.post("Profiler.enable");
             before();
             ${statement}
             after();
             wait(500);`,
          ),
        ({ json }) => json.includes('"before"') && json.includes('"after"'),
      );

      expect(nodes.map(node => node.callFrame.functionName)).toEqual(expect.arrayContaining(["before", "after"]));
      expect(idle).toBeGreaterThan(250);
    });

    const cc = Bun.which("cc") || Bun.which("clang") || Bun.which("gcc");
    test.skipIf(!cc || !isGlibc)("a very long wait is not written sample by sample", async () => {
      using dir = tempDir("cpu-prof-idle-clock", {
        "skip.c": `
          #define _GNU_SOURCE
          #include <dlfcn.h>
          #include <signal.h>
          #include <string.h>
          #include <sys/epoll.h>
          #include <sys/prctl.h>
          #include <time.h>

          static long skipped_milliseconds, skip_until;

          // While the loop waits, a millisecond passes whenever the sampler looks at the clock. So it never sleeps.
          int clock_gettime(clockid_t clock, struct timespec *time) {
            static int (*next)(clockid_t, struct timespec *);
            static __thread int is_sampler = -1;
            if (!next) next = dlsym(RTLD_NEXT, "clock_gettime");
            int result = next(clock, time);
            if (clock != CLOCK_MONOTONIC) return result;
            long skipped = __atomic_load_n(&skipped_milliseconds, __ATOMIC_SEQ_CST);
            if (skipped < __atomic_load_n(&skip_until, __ATOMIC_SEQ_CST)) {
              if (is_sampler < 0) {
                char name[16];
                prctl(PR_GET_NAME, name);
                is_sampler = !strcmp(name, "thread"); // What is left of "jsc.sampling-profiler.thread".
              }
              if (is_sampler) __atomic_store_n(&skipped_milliseconds, ++skipped, __ATOMIC_SEQ_CST);
            }
            time->tv_sec += skipped / 1000;
            time->tv_nsec += skipped % 1000 * 1000000;
            if (time->tv_nsec >= 1000000000) time->tv_sec++, time->tv_nsec -= 1000000000;
            return result;
          }

          int epoll_pwait(int fd, struct epoll_event *events, int count, int timeout, const sigset_t *mask) {
            static int (*next)(int, struct epoll_event *, int, int, const sigset_t *);
            if (!next) next = dlsym(RTLD_NEXT, "epoll_pwait");
            if (timeout < 60 * 1000) return next(fd, events, count, timeout, mask);
            long until = __atomic_load_n(&skipped_milliseconds, __ATOMIC_SEQ_CST) + timeout;
            __atomic_store_n(&skip_until, until, __ATOMIC_SEQ_CST);
            for (int i = 0; i < 3000 && __atomic_load_n(&skipped_milliseconds, __ATOMIC_SEQ_CST) < until; i++) {
              struct timespec delay = { 0, 10 * 1000 * 1000 };
              nanosleep(&delay, 0);
            }
            __atomic_store_n(&skipped_milliseconds, until, __ATOMIC_SEQ_CST);
            return 0;
          }`,
      });
      await using compiler = Bun.spawn({
        cmd: [cc!, "-shared", "-fPIC", "-o", "skip.so", "skip.c", "-ldl"],
        cwd: String(dir),
        stdout: "inherit",
        stderr: "inherit",
      });
      expect(await compiler.exited).toBe(0);

      const duration = 100 * 60 * 1000;
      const spawnedAt = Date.now();
      const profile = await run(["--cpu-prof", "--cpu-prof-md"], `setTimeout(() => {}, ${duration});`, {
        ...bunEnv,
        LD_PRELOAD: join(String(dir), "skip.so"),
        // epoll_pwait2() does not go through libc.
        BUN_FEATURE_FLAG_DISABLE_EPOLL_PWAIT2: "1",
        BUN_GC_TIMER_DISABLE: "1",
      });

      expect(readMarkdown(profile.markdown).idle).toBeWithin(duration - 60_000, duration + 60_000);
      // Not parsed: that takes a debug build several seconds.
      const [head, timeDeltas] = profile.json.split(/,"samples":\[[\d,]*\],"timeDeltas":/);
      const { nodes, startTime } = JSON.parse(head + "}");
      const { hitCount } = nodes.find((node: any) => node.callFrame.functionName === "(idle)");
      const timeDelta = Number(timeDeltas.substr(timeDeltas.length / 2, 100).split(",")[1]);
      expect(hitCount).toBeGreaterThan(1_000_000);
      expect((duration * 1000) / timeDelta).toBeWithin(400_000, 1_001_000);
      // The wall clock did not skip.
      expect(startTime / 1000).toBeWithin(spawnedAt - 60_000, Date.now() + 60_000);
    });
  });

  // "%80" decodes to a byte that isn't valid UTF-8. Windows decodes it to U+FFFD.
  test.skipIf(isWindows)("--cpu-prof-md prints a source's URL when the URL can't be converted to a path", async () => {
    using dir = tempDir("cpu-prof-md-source-url", {
      "test.js": `
        const loop = require("node:vm").runInThisContext(
          "(function loop() { const end = Date.now() + 300; let x = 0; while (Date.now() < end) { for (let i = 0; i < 1e4; i++) x += Math.sqrt(i); } return x; })",
          { filename: "file:///%80.js" },
        );
        loop();
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "--cpu-prof-md", "test.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "inherit",
      stderr: "inherit",
    });

    const exitCode = await proc.exited;
    const mdFiles = readdirSync(String(dir)).filter(f => f.endsWith(".md") && f.startsWith("CPU."));
    expect({ exitCode, profiles: mdFiles.length }).toEqual({ exitCode: 0, profiles: 1 });
    expect(readFileSync(join(String(dir), mdFiles[0]), "utf-8")).toContain("| `loop` | `file:///%80.js");
  });
});
