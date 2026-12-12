import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tls } from "harness";
import { join } from "node:path";

test("Date header is not updated every request", async () => {
  const twoSecondsAgo = new Date(Date.now() - 2 * 1000);
  await using server = Bun.serve({
    port: 0,
    fetch() {
      return new Response("OK");
    },
  });

  // Make multiple requests in quick succession
  const responses = await Promise.all([
    fetch(server.url),
    fetch(server.url),
    fetch(server.url),
    fetch(server.url),
    fetch(server.url),
  ]);

  // All responses should have the same Date header since they were made within the same second
  const dates = responses.map(r => r.headers.get("Date"));
  const uniqueDates = new Set(dates);

  // Should only have 1 unique date value since all requests were made rapidly
  expect(uniqueDates.size).toBe(1);
  expect(dates[0]).toBeTruthy();

  for (const delay of [250, 250, 250, 250, 250]) {
    await Bun.sleep(delay);
    const laterResponses = await Promise.all([
      fetch(server.url),
      fetch(server.url),
      fetch(server.url),
      fetch(server.url),
      fetch(server.url),
    ]);
    const laterDates = laterResponses.map(r => r.headers.get("Date"));
    const laterUniqueDates = new Set(laterDates);
    expect(laterUniqueDates.size).toBe(1);
    uniqueDates.add([...laterUniqueDates][0]);
  }

  // There should only really be two, but I don't trust timers to be SUPER accurate.
  expect(uniqueDates.size).toBeLessThan(4);

  for (const date of [...uniqueDates]) {
    const d = new Date(date!);
    const stamp = d.getTime();
    expect(Number.isFinite(stamp)).toBe(true);
    expect(stamp).toBeGreaterThan(0);
    expect(stamp).toBeGreaterThan(twoSecondsAgo.getTime());
    expect(stamp).toBeLessThan(Date.now() + 100);
  }
});

// The cached Date header is refreshed by a one-second timer, which wakes an idle process. Only what can write that
// header may keep the timer going. bun-serve-date-fixture.ts holds a raw socket pair and reports the state of the timer.
describe.concurrent("Date header timer", () => {
  async function runFixture(mode: string) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(import.meta.dir, "bun-serve-date-fixture.ts"), mode],
      env: { ...bunEnv, TLS_CERT: tls.cert, TLS_KEY: tls.key },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    if (exitCode !== 0) expect(stderr + stdout).toBe("");
    return JSON.parse(stdout);
  }

  test("a socket that is not HTTP does not arm it", async () => {
    expect(await runFixture("raw")).toEqual({
      holders: { idle: 0 },
      armed: { idle: false },
    });
  });

  test("a connection of node:http arms it", async () => {
    expect(await runFixture("node:http")).toEqual({
      holders: { idle: 0, oneConnection: 1, closed: 0 },
      armed: { idle: false, oneConnection: true, closed: true },
    });
  });

  test("it stops after the last connection closed", async () => {
    expect(await runFixture("stop")).toEqual({
      holders: { idle: 0, oneConnection: 1, closed: 0, stopped: 0, afterLastFire: 0 },
      armed: { idle: false, oneConnection: true, closed: true, stopped: true, afterLastFire: false },
    });
  });

  // The server was idle for two seconds, with the raw sockets open. Its first connection has to refresh the header
  // before the response is written. The clock of the header may be a few milliseconds behind Date.now().
  const MAX_DATE_LAG_SECONDS = 1;
  test.each([
    ["http1", ["idle", "oneConnection", "twoConnections", "closed", "upgraded", "stopped"]],
    ["http2", ["idle", "oneConnection", "stopped"]],
    ["http3", ["idle", "oneConnection", "stopped"]],
  ])("only the connections of a server arm it, and the first one gets a fresh Date: %s", async (mode, steps) => {
    const { holders, armed, dateLagSeconds } = await runFixture(mode);
    const connected = (step: string) => step === "oneConnection" || step === "twoConnections";
    expect(holders).toEqual(Object.fromEntries(steps.map(step => [step, connected(step) ? 1 : 0])));
    // From the first connection on it is armed until it fires with no connection left.
    expect(armed).toEqual(Object.fromEntries(steps.map(step => [step, step !== "idle"])));
    expect(dateLagSeconds).toBeLessThanOrEqual(MAX_DATE_LAG_SECONDS);
  });
});
