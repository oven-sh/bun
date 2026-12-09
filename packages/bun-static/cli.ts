import { parseArgs } from "node:util";
import { compile } from "./src/compile";
import { explain, strategies } from "./src/report";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    "outfile": { type: "string", short: "o" },
    "explain": { type: "boolean" },
    "check": { type: "boolean" },
    "no-collector": { type: "boolean" },
    "allow-traps": { type: "boolean" },
    "assume-env": { type: "boolean" },
    "signatures": { type: "string" },
    "without": { type: "string" },
    "keep": { type: "string" },
  },
});
const without = values.without?.split(",") ?? [];
if (
  positionals.length !== 1 ||
  !values.outfile ||
  without.some(name => !/^(values|stack|borrow|regions|integers|patterns)$/.test(name))
) {
  console.error(`usage: bun cli.ts <entry> -o <outfile> [--explain] [--check] [--no-collector] [--allow-traps]
  [--signatures <file>] [--assume-env] [--without values,stack,borrow,regions,integers,patterns] [--keep <directory>]`);
  process.exit(2);
}

try {
  const { emitter, source } = await compile(positionals[0], {
    outfile: values.outfile,
    check: values.check,
    noCollector: values["no-collector"],
    allowTraps: values["allow-traps"],
    assumeEnv: values["assume-env"],
    signatures: values.signatures,
    without,
    keep: values.keep,
  });
  if (values.explain) console.log(explain(emitter, source));
  const counts = [...Map.groupBy(strategies(emitter).values(), s => s)].map(([name, list]) => `${list.length} ${name}`);
  const { instances, cyclic } = emitter.plan;
  console.log(
    `${instances.length} functions; classes: ${counts.join(", ")}; ${cyclic.size ? "cycle collector linked" : "no collector"}`,
  );
} catch (error) {
  console.error((error as Error).name === "Error" ? `error: ${(error as Error).message}` : error);
  process.exit(1);
}
