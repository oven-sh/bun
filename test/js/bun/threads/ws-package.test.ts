import { describe, expect, test } from "bun:test";
import { compiled, interpreted, run } from "./schedules";

const stdout = "ConcurrentAccessError\nConcurrentAccessError\nConcurrentAccessError\nsent\n";
const warning =
  'Warning: A WebSocket of the "ws" package refused a message because it belongs to another thread. With Socket.IO, call emit() on the thread of the connection\n';

describe.each([
  ["bun --useJSThreads", interpreted],
  ["bun compile", compiled],
])("%s", (_, prepare) => {
  const command = prepare("ws-package-fixture.mjs");

  test.concurrent("send() on another thread throws, and warns once", async () => {
    expect(await run(command(), {}, { NODE_NO_WARNINGS: undefined })).toEqual({ stdout, stderr: warning, exitCode: 0 });
  });

  test.concurrent("NODE_NO_WARNINGS hides the warning", async () => {
    expect(await run(command(), {}, { NODE_NO_WARNINGS: "1" })).toEqual({ stdout, stderr: "", exitCode: 0 });
  });
});
