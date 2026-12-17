import { describe, expect, test } from "bun:test";
import { isASAN, isDebug } from "harness";
import { badSchedules, compiled, interpreted, run } from "./schedules";

const races = [
  "keeps the order of each thread",
  "does not wait for an owner in join()",
  "keeps the order of a Lock",
  "is written or throws when it races with end()",
  "keeps the process alive",
  "reaches the stream of a thread that has ended",
];
const others = [
  "goes before what the owner does after join()",
  "checks and copies its chunk",
  "refuses what would wait for the owner",
  "is refused while something is piped to the stream",
  "leaves an error to the owner",
  "throws when too much is waiting",
];
const isSlow = isDebug || isASAN;
const ok = { stdout: "ok\n", stderr: "", exitCode: 0 };

for (const mode of [interpreted, compiled]) {
  describe(`write() to the fs.WriteStream of another thread, ${mode.name}`, () => {
    const command = mode("write-stream-fixture.cjs");
    test.concurrent.each([...races, ...others])("%s", async name => {
      expect(await run([...command(), name, "30", isSlow ? "20" : "500"])).toEqual(ok);
    });
    for (const [how, schedule] of Object.entries(badSchedules)) {
      test.concurrent.skipIf(isSlow && how === "collecting").each(races)(`%s, ${how}`, async name => {
        expect(await run([...command(), name, "3", "8"], schedule)).toEqual(ok);
      });
    }
  });
}
