import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";

async function runWithVerifier(source: string, env: Record<string, string> = {}) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", "-e", source],
    env: { ...bunEnv, BUN_JSC_verifyPublication: "1", PUBLICATION_LOG: undefined, ...env },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const findings = stderr.match(/PUBLICATION: (edge|root|hint|use|late):.*/g) ?? [];
  return { stdout: stdout.trim(), stderr, findings, exitCode };
}

// The thread blocks meanwhile, since what it awaited might publish its frame.
const handOver = (make: string, put: string, get: string) => `
  const holder = ${make}, state = { step: 0 };
  const step = to => (Atomics.store(state, "step", to), Atomics.notify(state, "step"));
  const thread = new Thread(() => {
    const value = { inner: { text: "from " + Thread.current.id } };
    const mark = object => ((object.value = value), (value.object = object));
    try { ${put}; } finally { step(1); }
    Atomics.wait(state, "step", 1);
    return value.inner.text;
  });
  Atomics.wait(state, "step", 0);
  try { Bun.gc(true); (${get}).inner.text += "!"; Bun.gc(true); } finally { step(2); }
  console.log(thread.join());`;

describe.concurrent("native code publishes what another thread can get from it", () => {
  test.each([
    ["a File in a FormData", "new FormData()", "holder.append('f', mark(new File([], 'a')))", "holder.get('f').value"],
    ["the buffer of a Buffer", "Buffer.alloc(8)", "mark(holder.buffer)", "holder.buffer.value"],
    ["a listener of process", "{}", "process.on('e', () => (holder.x = value))", "process.emit('e'), holder.x"],
    ["the reason of a signal", "new AbortController()", "holder.abort(value)", "holder.signal.reason"],
    ["the headers of a Response", "new Response('a')", "mark(holder.headers)", "holder.headers.value"],
  ])("%s", async (_, make, put, get) => {
    expect(await runWithVerifier(handOver(make, put, get))).toMatchObject({
      stdout: "from 1!",
      findings: [],
      exitCode: 0,
    });
  });

  test("the verifier finds a store that has not", async () => {
    const { findings } = await runWithVerifier(handOver("{ x: 0 }", "holder.x = value", "holder.x"), {
      BUN_JSC_skipEveryNthPublication: "1",
    });
    expect(findings).toContain("PUBLICATION: edge: shared Object -> Object");
  });
});

describe.concurrent("the data of an async function stays local while it awaits", () => {
  test.each([
    "new Promise(done => setTimeout(done, 1))",
    "new Promise(done => setImmediate(done))",
    "Bun.sleep(1)",
    "require('fs/promises').stat(process.execPath)",
    "Bun.file(process.execPath).slice(0, 1).text()",
  ])("%s", async awaited => {
    const { stdout, stderr, findings, exitCode } = await runWithVerifier(
      `console.log(await new Thread(async () => {
        const list = new Array(1 << 18).fill(null);
        await ${awaited};
        Bun.gc(true);
        return list.length;
      }).asyncJoin());`,
      { BUN_JSC_logPublication: "1" },
    );
    expect({ stdout, findings }).toEqual({ stdout: "262144", findings: [] });
    expect(Number([...stderr.matchAll(/(\d+) KB local/g)].at(-1)![1])).toBeGreaterThanOrEqual(2048);
    expect(exitCode).toBe(0);
  });
});
