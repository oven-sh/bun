// bun child.ts <words|lines> <x64|arm64> <seed> <first case> [seconds]. Without the seconds, that case is the only one.

const [stage, arch, seed, first, seconds = 0] = process.argv.slice(2);
Object.defineProperty(process, "arch", { value: arch });
const { check } = await import(`./${stage}.ts`);
const totals: Record<string, number> = {};
for (let n = +first; n === +first || performance.now() < 1000 * +seconds; n++)
  try {
    for (const [what, count] of Object.entries<number>(check(`${seed}.${n}`)))
      totals[what] = (totals[what] ?? 0) + count;
  } catch (error: any) {
    if (!seconds) throw error;
    const thrower = error.stack.match(/^ +at .*\.ts:\d+/m)?.[0] ?? "";
    console.log(
      JSON.stringify({ n, message: error.message, isFinding: !!error.cause || !thrower.includes("/harden/") }),
    );
    if (process.env.FIRST) break;
  }
console.log(JSON.stringify({ totals }));
export {};
