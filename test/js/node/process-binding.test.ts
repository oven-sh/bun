import { bunEnv } from "harness";

describe("process.binding", () => {
  test("process.binding('constants')", () => {
    /* @ts-ignore */
    const constants = process.binding("constants");
    expect(constants).toBeDefined();
    expect(constants).toHaveProperty("os");
    expect(constants).toHaveProperty("crypto");
    expect(constants).toHaveProperty("fs");
    expect(constants).toHaveProperty("trace");
    expect(constants).toHaveProperty("zlib");
  });
  test("process.binding('spawn_sync')", () => {
    /* @ts-ignore */
    const [{ spawn }, { UV_ENOENT }] = [process.binding("spawn_sync"), process.binding("uv")];
    const pipe = { type: "pipe", readable: false, writable: true };
    const { output, pid, ...result } = spawn({
      file: process.execPath,
      args: ["name", "-e", "process.stdin.pipe(process.stdout); console.error(process.env.A); process.exitCode = 2"],
      envPairs: [...Object.entries(bunEnv).map(([key, value]) => `${key}=${value}`), "A=b=c"],
      stdio: [{ type: "pipe", readable: true, writable: false, input: Buffer.from("input") }, pipe, pipe],
    });
    expect(output.map(String)).toEqual(["null", "input", "b=c\n"]);
    expect(result).toEqual({ status: 2, signal: null });
    expect(pid).toBeGreaterThan(0);

    expect(spawn({ file: "does-not-exist", args: ["does-not-exist"], stdio: [pipe, pipe, pipe] })).toEqual({
      error: UV_ENOENT,
      status: null,
      signal: null,
      output: null,
      pid: 0,
    });
  });
  test("process.binding('uv')", () => {
    /* @ts-ignore */
    const uv = process.binding("uv");
    expect(uv).toBeDefined();

    expect(uv).toHaveProperty("errname");
    expect(uv).toHaveProperty("UV_EACCES");
    // UV_EINTR is -4 on POSIX and a libuv-synthetic code on Windows.
    expect(uv.errname(uv.UV_EINTR)).toBe("EINTR");
    // force the number to be represented as a double
    expect(uv.errname(uv.UV_EINTR - 1.9 + Number("1.9"))).toBe("EINTR");
    expect(uv.errname(uv.UV_EINTR)).toBe("EINTR");

    expect(uv.errname(5)).toBe("Unknown system error 5");

    const map = uv.getErrorMap();
    expect(map).toBeDefined();
    expect(map.get(uv.UV_EISCONN)).toEqual(["EISCONN", "socket is already connected"]);

    // The binding object must be spreadable like a plain {} (nonzero inline
    // capacity so JSC's spread fast path does not trip hasInlineStorage()).
    expect({ ...uv }.UV_EACCES).toBe(uv.UV_EACCES);
    expect(Object.assign({}, uv).UV_EACCES).toBe(uv.UV_EACCES);
  });
});
