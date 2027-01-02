import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocketDebugAdapter } from "./adapter";

const program = `let i = 0;
function tick() {
  i++;
  return i;
}
setInterval(tick, 1);
`;

async function inspectorUrl(stderr: ReadableStream<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let output = "";
  for await (const chunk of stderr) {
    output += decoder.decode(chunk, { stream: true });
    const match = output.match(/ws:\/\/[^\s\x1b]+(?=[\s\x1b])/);
    if (match) return match[0];
  }
  throw new Error(`The inspector did not print its URL:\n${output}`);
}

test("setBreakpoints applies a changed condition to an existing breakpoint", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "debug-adapter-")));
  const path = join(dir, "program.js");
  writeFileSync(path, program);

  await using proc = Bun.spawn({
    cmd: [process.execPath, "--inspect-wait=ws://localhost:0/test", path],
    stdout: "ignore",
    stderr: "pipe",
  });
  const adapter = new WebSocketDebugAdapter(await inspectorUrl(proc.stderr));

  try {
    const nextStop = () => new Promise<void>(resolve => adapter.once("Adapter.stopped", () => resolve()));
    const setBreakpoint = async (options: { condition?: string; hitCondition?: string }) => {
      const { breakpoints } = await adapter.setBreakpoints({
        source: { path },
        breakpoints: [{ line: 4, ...options }],
      });
      expect(breakpoints).toMatchObject([{ line: 4, verified: true }]);
      return breakpoints[0].id;
    };
    const currentValue = async () => {
      const { stackFrames } = await adapter.stackTrace({ threadId: 1 });
      const { result } = await adapter.evaluate({ expression: "i", frameId: stackFrames[0].id, context: "watch" });
      return Number(result);
    };
    const resume = async () => {
      const stopped = nextStop();
      await adapter.continue({ threadId: 1 });
      await stopped;
      return await currentValue();
    };

    expect(await adapter.start()).toBe(true);
    const firstStop = nextStop();
    await adapter.initialize({ adapterID: "test", linesStartAt1: true, columnsStartAt1: true, enableDebugger: true });
    await adapter.setBreakpoints({ source: { path }, breakpoints: [{ line: 4 }] });
    adapter.configurationDone();
    await firstStop;
    expect(await currentValue()).toBe(1);

    // Changing the condition replaces the breakpoint.
    const conditional = await setBreakpoint({ condition: "i % 10 === 0" });
    expect(await resume()).toBe(10);
    expect(await resume()).toBe(20);

    // Sending the same request again keeps it.
    expect(await setBreakpoint({ condition: "i % 10 === 0" })).toBe(conditional);
    expect(await resume()).toBe(30);

    await setBreakpoint({ hitCondition: "5" });
    expect(await resume()).toBe(35);

    await setBreakpoint({});
    expect(await resume()).toBe(36);
    expect(await resume()).toBe(37);
  } finally {
    adapter.close();
    proc.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
