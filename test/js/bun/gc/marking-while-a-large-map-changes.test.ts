import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug } from "harness";

const size = isDebug || isASAN ? 20_000 : 200_000;

// Each change of the Map has its whole table marked again, in pauses that maximumGCPauseExtensionMS lets last longer.
const program = /* js */ `
  const open = new Map();
  for (let id = 0; id < ${size * 5}; id++) {
    open.set(id, { id, trades: [id, { price: id & 1023 }] });
    open.delete(id - ${size});
  }
  let wrong = 0;
  for (const [id, { id: own, trades: [of, { price }] }] of open) wrong += own !== id || of !== id || price !== (id & 1023);
  console.log(open.size, wrong);
`;

test.concurrent.each([
  ["0", "1"],
  ["16", "1"],
  ["1000", "1"],
  ["16", "4"],
])(
  "a large Map that changes while it is marked keeps its entries with maximumGCPauseExtensionMS=%s and %s markers",
  async (maximumGCPauseExtensionMS, markers) => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", program],
      env: {
        ...bunEnv,
        BUN_JSC_maximumGCPauseExtensionMS: maximumGCPauseExtensionMS,
        BUN_JSC_numberOfGCMarkers: markers,
        // With few cores the collector marks in pauses, not beside the program.
        WTF_numberOfProcessorCores: markers,
      },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: `${size} 0\n`, stderr: "", exitCode: 0 });
  },
);
