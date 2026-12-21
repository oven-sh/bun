import { expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";

// With BUN_JSC_useDollarVM=1, $vm.stringCost(string) is WTF::StringImpl::cost(): the bytes of the characters of the
// string, or 0 once the characters are marked as reported to the heap. The heap counts the characters of a string from
// 257 bytes on. A smaller string has nothing to report, so the cell that holds it must leave it unmarked: the mark is
// a write to the string, and an atomic one when the string has a second holder, like the cache of number strings.
// Each script makes its strings at run time, so that none of them is a literal of the source.

// Only an engine built with assertions has $vm: the debug build, and the ASAN build of CI.
const hasDollarVM =
  Bun.spawnSync({
    cmd: [bunExe(), "-p", "typeof globalThis.$vm"],
    env: { ...bunEnv, BUN_JSC_useDollarVM: "1" },
    stdout: "pipe",
    stderr: "ignore",
  })
    .stdout.toString()
    .trim() === "object";
const testWithDollarVM = hasDollarVM ? test.concurrent : test.skip;

async function costs(script: string) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: { ...bunEnv, BUN_JSC_useDollarVM: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  if (exitCode !== 0) console.error(stderr);
  return { costs: stdout.trim() ? JSON.parse(stdout) : undefined, exitCode };
}

testWithDollarVM("a number string in a cell is not marked as reported", async () => {
  const script = `
    const out = {};
    for (let i = 0; i < 3; i++) {
      out.int32 = $vm.stringCost("" + (1234567 + i));
      out.double = $vm.stringCost(String(1234567.5 + i));
      out.int52 = $vm.stringCost((2 ** 40 + i).toString());
      out.bigint = $vm.stringCost(BigInt(2 ** 40 + i).toString());
    }
    console.log(JSON.stringify(out));
  `;
  expect(await costs(script)).toEqual({
    costs: { int32: 7, double: 9, int52: 13, bigint: 13 },
    exitCode: 0,
  });
});

testWithDollarVM("a string is marked as reported from 257 bytes on", async () => {
  const script = `
    const latin1 = length => String.fromCharCode(97 + length % 26).repeat(length).toUpperCase();
    const utf16 = length => String.fromCharCode(0x3041 + length % 26).repeat(length);
    const rope = length => {
      const string = latin1(length - 1) + String.fromCharCode(33 + length % 26);
      string.charCodeAt(length - 1);
      return string;
    };
    console.log(JSON.stringify({
      latin1: [$vm.stringCost(latin1(256)), $vm.stringCost(latin1(257))],
      utf16: [$vm.stringCost(utf16(128)), $vm.stringCost(utf16(129))],
      rope: [$vm.stringCost(rope(256)), $vm.stringCost(rope(257))],
    }));
  `;
  expect(await costs(script)).toEqual({
    costs: { latin1: [256, 0], utf16: [256, 0], rope: [256, 0] },
    exitCode: 0,
  });
});

// These strings reach the heap through JSC__JSString__createSharing (Bun.Cookie, MIMEType) and
// JSC__JSString__adoptShared (a message that carries its string as it is).
testWithDollarVM("a small string that native code shares with the heap is not marked as reported", async () => {
  const script = `
    const seed = process.pid;
    const out = {};
    const cookie = new Bun.Cookie("name", "value-" + seed, { domain: "example" + seed + ".com", path: "/path" + seed });
    out.cookie = [cookie.value, cookie.domain, cookie.path].map(it => $vm.stringCost(it) === it.length);
    const mime = new (require("node:util").MIMEType)("text" + seed + "/subtype" + seed);
    out.mime = [mime.type, mime.subtype].map(it => $vm.stringCost(it) === it.length);

    const { port1, port2 } = new MessageChannel();
    const message = length => {
      const string = ("message" + seed).padEnd(length, "z");
      string.charCodeAt(0);
      return string;
    };
    out.messages = [];
    port2.onmessage = ({ data }) => {
      out.messages.push($vm.stringCost(data));
      if (out.messages.length < 2) return;
      console.log(JSON.stringify(out));
      port1.close();
      port2.close();
    };
    port1.postMessage(message(256));
    port1.postMessage(message(257));
  `;
  expect(await costs(script)).toEqual({
    costs: { cookie: [true, true, true], mime: [true, true], messages: [256, 0] },
    exitCode: 0,
  });
});
