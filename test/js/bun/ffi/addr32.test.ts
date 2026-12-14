import { CString, dlopen, FFIType } from "bun:ffi";
import { jscDescribe } from "bun:jsc";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { isLinux, tempDir } from "../../../harness";

// Only runs on Linux because that is where we can most reliably allocate a 32-bit pointer.
test.skipIf(!isLinux)("can use addresses encoded as int32s", async () => {
  using dir = tempDir("addr32", {});
  const library = join(String(dir), "libaddr32.so");
  const compiler = Bun.spawn(["cc", "-shared", "-o", library, "addr32.c"], {
    cwd: __dirname,
  });
  await compiler.exited;
  expect(compiler.exitCode).toBe(0);

  const { symbols } = dlopen(library, { addr32: { args: [], returns: FFIType.pointer } });
  const addr = symbols.addr32()!;
  expect(addr).toBeGreaterThan(0);
  expect(addr).toBeLessThan(2 ** 31);
  const addrIntEncoded = (addr as number) | 0;
  expect(jscDescribe(addrIntEncoded)).toContain("Int32");
  expect(new CString(addrIntEncoded).toString()).toBe("hello world");
});
