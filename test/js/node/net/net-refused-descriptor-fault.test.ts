// What becomes of a descriptor, and of the child behind it, when the event loop refuses to take it.
import { socketFaultInjection as fault } from "bun:internal-for-testing";
import { afterEach, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, getFDCount, isWindows } from "harness";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { closeSync, fstatSync } from "node:fs";
import net from "node:net";
import { text } from "node:stream/consumers";

afterEach(() => fault.clear());
const refuseNext = () => fault.set({ syscall: "poll_start", action: "errno", errno: "ENOMEM", repeat: 1 });

describe.skipIf(!fault.available() || isWindows)("a descriptor that the event loop refuses", () => {
  test.each<[string, (fd: number) => unknown]>([
    ["new net.Socket({ fd })", fd => new net.Socket({ fd, readable: true, writable: true })],
    ["net.connect({ fd })", fd => net.connect({ fd, readable: true, writable: true } as any)],
  ])("stays the caller's: %s", async (_, open) => {
    await using child = Bun.spawn({
      cmd: [bunExe(), "-e", `require("node:fs").writeSync(3, "from the child")`],
      env: bunEnv,
      stdio: ["ignore", "inherit", "inherit", "pipe"],
    });
    const fd = child.stdio[3] as unknown as number;
    const { ino } = fstatSync(fd);
    refuseNext();
    expect(() => open(fd)).toThrow(expect.objectContaining({ code: "ENOMEM", syscall: "open" }));
    fault.clear();
    Bun.gc(true);
    await Bun.sleep(0);
    expect(fstatSync(fd).ino).toBe(ino);
    expect(await text(open(fd) as net.Socket)).toBe("from the child");
    expect(() => closeSync(fd)).toThrow("EBADF");
  });

  test("is closed if it was a child's extra pipe, and the child goes on", async () => {
    const before = getFDCount();
    refuseNext();
    const child = spawn(bunExe(), ["-e", `console.log("from the child"); process.exitCode = 7`], {
      env: bunEnv,
      stdio: ["ignore", "pipe", "inherit", "pipe"],
    });
    const refused = once(child.stdio[3]!, "error");
    const closed = once(child, "close");
    fault.clear();
    expect(await text(child.stdout!)).toBe("from the child\n");
    expect((await refused)[0].code).toBe("ENOMEM");
    expect(await closed).toEqual([7, null]);
    expect(getFDCount()).toBeLessThanOrEqual(before);
  });
});
