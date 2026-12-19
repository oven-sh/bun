import { describe, expect, test } from "bun:test";

describe("spawn with spoofed array length", () => {
  test("Bun.spawnSync throws on array with length near u32 max", () => {
    const arr = ["echo", "hello"];
    Object.defineProperty(arr, "length", { value: 4294967295 });
    expect(() => {
      Bun.spawnSync(arr);
    }).toThrow(/cmd array is too large/);
  });

  test("Bun.spawn throws on array with length near u32 max", () => {
    const arr = ["echo", "hello"];
    Object.defineProperty(arr, "length", { value: 4294967295 });
    expect(() => {
      Bun.spawn(arr);
    }).toThrow(/cmd array is too large/);
  });

  test.each(["spawn", "spawnSync"] as const)(
    "Bun.%s refuses a length that no OS takes before it reads the arguments",
    name => {
      for (const cmd of [["echo"], { 0: "echo" } as unknown as string[]]) {
        Object.defineProperty(cmd, 1, { get: () => expect.unreachable("read an argument") }).length = 2 ** 21 + 1;
        expect(() => Bun[name]({ cmd })).toThrow("cmd array is too large");
      }
      expect(() => Bun[name]({ cmd: {} as string[] })).toThrow("cmd must not be empty");
    },
  );

  test("Bun.spawnSync still works with normal arrays", () => {
    const result = Bun.spawnSync(["echo", "hello"]);
    expect(result.stdout.toString().trim()).toBe("hello");
    expect(result.exitCode).toBe(0);
  });
});
