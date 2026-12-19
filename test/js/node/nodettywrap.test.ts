import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows } from "harness";
import { isatty } from "node:tty";

test("process.binding('tty_wrap')", () => {
  const tty_wrap: any = process.binding("tty_wrap");

  expect(tty_wrap).toBeDefined();
  expect(tty_wrap).toHaveProperty("TTY");
  expect(tty_wrap).toHaveProperty("isTTY");

  const tty = tty_wrap.TTY;

  expect(tty).toHaveProperty("prototype");

  const tty_prototype = tty.prototype;

  expect(tty_prototype).toHaveProperty("getWindowSize");
  expect(tty_prototype).toHaveProperty("setRawMode");

  const tty_isTTY = tty_wrap.isTTY;

  expect(tty_isTTY(0)).toBe(isatty(0));
  expect(tty_isTTY(1)).toBe(isatty(1));
  expect(tty_isTTY(2)).toBe(isatty(2));

  expect(tty_isTTY(9999999)).toBe(false);

  expect(() => tty()).toThrow(TypeError);

  if (isatty(0)) {
    expect(() => new tty(0)).not.toThrow();

    const array = [-1, -1];

    expect(() => tty_prototype.getWindowSize.call(array, 0)).toThrow(TypeError);
    const ttywrapper = new tty(0);

    expect(ttywrapper.getWindowSize(array)).toBeBoolean();

    if (ttywrapper.getWindowSize(array)) {
      expect(array[0]).toBeNumber();
      expect(array[0]).toBeGreaterThanOrEqual(0);
      expect(array[1]).toBeNumber();
      expect(array[1]).toBeGreaterThanOrEqual(0);
    } else {
      expect(array[0]).toBe(-1);
      expect(array[1]).toBe(-1);
    }
  } else {
    expect(() => new tty(0)).toThrow();
    console.warn("warn: Skipping tty tests because stdin is not a tty");
  }
});

async function inTerminal(script: string, input: string) {
  let output = "";
  let sent = false;
  await using terminal = new Bun.Terminal({
    data(terminal, chunk) {
      output += Buffer.from(chunk).toString();
      if (!sent && output.includes("ready")) {
        sent = true;
        terminal.write(input);
      }
      if (output.includes("done")) done.resolve();
    },
  });
  const done = Promise.withResolvers<void>();
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, terminal });
  const exitCode = await proc.exited;
  if (exitCode === 0) await done.promise;
  return { lines: output.split(/\r?\n/).filter(Boolean), exitCode };
}

test.skipIf(isWindows)("setRawMode() takes 'raw' and 'io'", async () => {
  const result = await inTerminal(
    `const seen = [process.stdin.rawMode];
     for (const mode of ["io", "raw", false, true, 0]) seen.push(process.stdin.setRawMode(mode).rawMode, process.stdin.isRaw);
     try { process.stdin.setRawMode("cooked"); } catch (error) { seen.push(error.code); }
     console.log(JSON.stringify(seen));
     console.log("done");`,
    "",
  );
  expect(result).toEqual({
    lines: ['[false,"io",true,"raw",true,false,false,"raw",true,false,false,"ERR_INVALID_ARG_VALUE"]', "done"],
    exitCode: 0,
  });
});
