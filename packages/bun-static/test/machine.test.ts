import { expect, test } from "bun:test";
import { X64 } from "../src/parts/x64";

test("x64 skips only the instructions that decode to nothing but their length", () => {
  const [code, wrong] = [Buffer.alloc(24), [] as string[]];
  let skipped = 0;
  for (const prefix of [[], [0x40], [0x41], [0x48], [0x4d], [0x66], [0x67], [0xf2], [0x0f], [0x48, 0x0f]])
    for (const rest of [0x00, 0x24, 0x25, 0xff])
      for (let pair = 0; pair < 1 << 16; pair++) {
        code.fill(rest).set(prefix, 3);
        code.writeUInt16BE(pair, 3 + prefix.length);
        const end = X64.skip(code, 3);
        if (!end) continue;
        const i = (skipped++, X64.decode(code, 3));
        if (i?.end !== end || i.stops || [i.condition, i.target, i.constant, i.weight].some(x => x !== undefined))
          wrong.push(code.toString("hex", 3, end));
      }
  expect(wrong.slice(0, 5)).toEqual([]);
  expect(skipped).toBeGreaterThan(1e5);
}, 60_000);
