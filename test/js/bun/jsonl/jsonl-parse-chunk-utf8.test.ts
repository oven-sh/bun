import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux } from "harness";

describe("Bun.JSONL.parseChunk on UTF-8 bytes", () => {
  const pieces = [
    "",
    "a",
    "\u00e9",
    "\u00ff",
    "\u0100",
    "\u07ff",
    "\u0800",
    "\u2014",
    "\uffff",
    "\u{10000}",
    "\u{1f600}",
    "\u{10ffff}",
    "\u00e9\u2014\u{1f600}",
  ];

  test("characters of one to four bytes at every distance from the start", () => {
    for (const piece of pieces) {
      for (let before = 0; before < 70; before++) {
        const text = "x".repeat(before) + piece + "y".repeat(17) + piece;
        const result = Bun.JSONL.parseChunk(new TextEncoder().encode(JSON.stringify({ text }) + "\n"));
        expect(result.values).toEqual([{ text }]);
        expect(result.done).toBe(true);
      }
    }
  });

  test("bytes that are not UTF-8 read as TextDecoder reads them", () => {
    const broken = [
      [0xff],
      [0xc3],
      [0xe2, 0x80],
      [0xf0, 0x9f, 0x98],
      [0xed, 0xa0, 0x80],
      [0xc0, 0xaf],
      [0xf4, 0x90, 0x80, 0x80],
      [0x80],
    ];
    for (const bytes of broken) {
      for (let before = 0; before < 40; before++) {
        const inner = [
          ...new TextEncoder().encode("x".repeat(before) + "\u2014"),
          ...bytes,
          ...new TextEncoder().encode("tail"),
        ];
        const line = new Uint8Array([0x22, ...inner, 0x22, 0x0a]);
        expect(Bun.JSONL.parseChunk(line).values).toEqual([new TextDecoder().decode(new Uint8Array(inner))]);
      }
    }
  });

  test("`read` counts bytes where characters take several", () => {
    const first = JSON.stringify({ text: "\u2014 \u{1f600} caf\u00e9" });
    const bytes = new TextEncoder().encode(first + "\n" + '{"cut":');
    const result = Bun.JSONL.parseChunk(bytes);
    expect(result.values.length).toBe(1);
    expect(new TextDecoder().decode(bytes.subarray(result.read)).trimStart()).toBe('{"cut":');
  });

  test.skipIf(!isLinux || process.arch !== "x64" || isDebug || isASAN)(
    "one character outside ASCII does not make a long text several times as slow",
    async () => {
      // It fits in the cache of a core. In the memory that all share, the time goes by what the other processes do.
      const program = `
        const text = "the quick brown fox jumps over the lazy dog. ".repeat(2000) + "\\u2014";
        const bytes = new TextEncoder().encode(JSON.stringify(text) + "\\n");
        const decoder = new TextDecoder();
        const inChunk = () => Bun.JSONL.parseChunk(bytes).values;
        const inTwoSteps = () => [JSON.parse(decoder.decode(bytes))];
        const timeOf = parse => {
          // Otherwise a collection can start in every run of the same side.
          require("bun:jsc").edenGC();
          const began = performance.now();
          parse();
          return performance.now() - began;
        };
        let chunk = Infinity;
        let twoSteps = Infinity;
        for (let run = 0; run < 200; run++) {
          chunk = Math.min(chunk, timeOf(inChunk));
          twoSteps = Math.min(twoSteps, timeOf(inTwoSteps));
        }
        console.log(JSON.stringify({ chunk, twoSteps, same: inChunk()[0] === text }));
      `;
      // Both sides decode the bytes to 16 bits a character and parse that text. Bun 1.4.4 takes at least 6 times as long.
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", program],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      const { chunk, twoSteps, same } = JSON.parse(stdout);
      expect(chunk / twoSteps).toBeLessThan(2.25);
      expect(same).toBe(true);
      expect(exitCode).toBe(0);
    },
  );
});
