import { describe, expect, test } from "bun:test";
import { bunEnv, isASAN, isDebug, tls } from "harness";
import { once } from "node:events";
import { badSchedules, compiled, interpreted, run } from "./schedules";
import { cases } from "./server-websocket-fixture.mjs";

const passed = { stdout: "done\n", stderr: "", exitCode: 0 };
const env = { STEPS: isDebug || isASAN ? "50" : "500" };
const races = [
  "lockGivesTheOrder",
  "whatIsAcceptedBeforeTheCloseArrives",
  "closingPublisherDoesNotGetItsOwnMessages",
  "publishersCloseAndAreCollected",
  "ownerIsAThreadThatEnds",
];

describe.each([
  ["bun --useJSThreads", interpreted],
  ["bun compile", compiled],
])("%s", (_, prepare) => {
  const command = prepare("server-websocket-fixture.mjs");

  test.concurrent.each(Object.keys(cases))("%s", async name => {
    expect(await run([...command(), name], {}, env)).toEqual(passed);
  });

  test.concurrent.each(["everyMethod", "publishersCloseAndAreCollected"])("%s, over TLS", async name => {
    expect(await run([...command(), name], {}, { ...env, TLS: JSON.stringify(tls) })).toEqual(passed);
  });

  // A debug build that collects continuously takes five seconds to start.
  for (const [label, schedule] of Object.entries(badSchedules)) {
    test.concurrent.each(races)(
      `%s, ${label}`,
      async name => {
        expect(await run([...command(), name], schedule, env)).toEqual(passed);
      },
      120_000,
    );
  }

  test.concurrent.each(["exitOnMain", "exitOnThread"])("%s writes what is queued", async name => {
    await using proc = Bun.spawn({ cmd: [...command(), name], env: bunEnv });
    let port = "";
    for await (const chunk of proc.stdout) if ((port += Buffer.from(chunk)).endsWith("\n")) break;
    const client = new WebSocket(`ws://127.0.0.1:${port.trim()}`);
    const messages: string[] = [];
    client.onopen = () => client.send("exit");
    client.onmessage = ({ data }) => messages.push(data);
    await once(client, "close");
    expect(messages).toEqual(["a", "b"]);
    expect(await proc.exited).toBe(0);
  });
});
