import { parseArgs } from "node:util";
import { compileFastest } from "./src/bootstrap";
import { IGNORED_SETTINGS } from "./src/bunfig";
import { isOfOtherCheckout } from "./src/checkout";
import { builtDist } from "./src/dist";
import { ownFile, TARGET } from "./src/home";
import { clock, OUT_OF_TIME } from "./src/tools";

const USAGE = `usage: bun cli.ts <entry> -o <outfile> [--strict] [--image] [--explain] [--check] [--no-collector] [--allow-traps]
  [<worker or addon>...] [--root <directory>] [--asset-naming <pattern>] [--allow-code-from-disk] [--exec-argv=<option>]... [--no-function-source] [--no-function-names] [--sealed [--verify-prebuilt] [--with records]] [--with tours,floor,workers,dormancy]
  [--signatures <file>] [--assume-env] [--without values,stack,borrow,drops,turns,regions,integers,hoisting,chains,versions,hunches,loops,walks,patterns,automata,closed,layouts,structs,snapshot,caution,inference,parts,solver,annotations,decoys,rare,ownership,proofs,trust,scalars,stretches,cells,records,embedding,packing,recursion,leanings,order,modules,system,wasm,idioms,delays,settling,appends,ropes,moving,compression,cold,trimming,lanes,bundler,paths,steps,futures,pieces,wss,sharing,timeouts,linker,overlap,removal,pages,leads,heat,floor,bargains,predictions,foresight,training,precompiled,bootstrap,ffi,clients]
  [--record <profile>] [--profile <profile> [--save-profile <file>]] [--foresee <profile>] [--map-by-page] [--file-calls threads|inline] [--observe <file>] [--no-bundle] [--keep <directory>] [--asset <path>]...
   or: bun cli.ts --rehearse <executable> -- <command that starts it>`;
const SYNTAX = {
  allowPositionals: true,
  options: {
    "help": { type: "boolean", short: "h" },
    "outfile": { type: "string", short: "o" },
    "allow-code-from-disk": { type: "boolean" },
    "root": { type: "string" },
    "asset-naming": { type: "string" },
    "strict": { type: "boolean" },
    "image": { type: "boolean" },
    "explain": { type: "boolean" },
    "check": { type: "boolean" },
    "no-collector": { type: "boolean" },
    "allow-traps": { type: "boolean" },
    "assume-env": { type: "boolean" },
    "verify-prebuilt": { type: "boolean" },
    "sealed": { type: "boolean" },
    "no-bundle": { type: "boolean" },
    "map-by-page": { type: "boolean" },
    "file-calls": { type: "string", default: "inline" },
    "no-function-source": { type: "boolean" },
    "no-function-names": { type: "boolean" },
    "exec-argv": { type: "string", multiple: true },
    "signatures": { type: "string" },
    "asset": { type: "string", multiple: true },
    "with": { type: "string" },
    "without": { type: "string" },
    "keep": { type: "string" },
    "record": { type: "string" },
    "observe": { type: "string" },
    "propose": { type: "string" },
    "rehearse": { type: "string" },
    "profile": { type: "string" },
    "save-profile": { type: "string" },
    "foresee": { type: "string" },
  },
} as const;
function misused(how?: string): never {
  console.error(how ? `error: ${how}\n${USAGE}` : USAGE);
  process.exit(2);
}
function parse() {
  try {
    return parseArgs(SYNTAX);
  } catch (error) {
    misused((error as Error).message.split(". ")[0]);
  }
}
const { values, positionals } = parse();
if (values.help) (console.log(USAGE), process.exit(0));
const without = values.without?.split(",") ?? [];
const extras = values.with?.split(",") ?? [];
if (values.propose) {
  await Bun.write(Bun.stdout, (await import("./src/parts/proposals")).propose(values.propose));
  process.exit(0);
}
if (values.rehearse && positionals.length) {
  const { rehearse } = await import("./src/rehearse");
  const fail = (error: Error) => (console.error(`error: ${error.message}`), process.exit(1));
  console.log(await rehearse(values.rehearse, positionals).catch(fail));
  process.exit(0);
}
if (
  !positionals.length ||
  !values.outfile ||
  !/^(threads|inline)$/.test(values["file-calls"]) ||
  // Caution is the default, but builds still ask for it.
  extras.some(
    name => !/^(tours|floor|workers|dormancy)$/.test(name) && (!/^(records|caution)$/.test(name) || !values.sealed),
  ) ||
  without.some(
    name =>
      !/^(values|stack|borrow|drops|turns|regions|integers|hoisting|chains|versions|hunches|loops|walks|patterns|automata|closed|layouts|structs|snapshot|caution|inference|parts|solver|annotations|decoys|rare|ownership|proofs|trust|scalars|stretches|cells|records|embedding|packing|recursion|leanings|order|modules|system|wasm|idioms|delays|settling|appends|ropes|moving|compression|cold|trimming|lanes|bundler|paths|steps|futures|pieces|wss|sharing|timeouts|linker|overlap|removal|pages|leads|heat|floor|bargains|predictions|foresight|training|precompiled|bootstrap|ffi|clients)$/.test(
        name,
      ),
  )
)
  misused();

// With that variable, the command has started again.
if (!process.env.BUN_STATIC_HOME && isOfOtherCheckout())
  console.error(
    `warning: ${TARGET} was not built from this checkout, so the executable may crash or give wrong results`,
  );
if (!builtDist() && process.stderr.isTTY)
  console.error(`note: builds are much faster after "bun run build" in ${ownFile("..")}`);

try {
  const result = await compileFastest(positionals[0], {
    outfile: values.outfile,
    otherEntries: positionals.slice(1),
    allowCodeFromDisk: values["allow-code-from-disk"],
    root: values.root,
    assetNaming: values["asset-naming"],
    strict: values.strict,
    image: values.image,
    check: values.check,
    noCollector: values["no-collector"],
    explain: values.explain,
    allowTraps: values["allow-traps"],
    assumeEnv: values["assume-env"],
    sealed: values.sealed,
    withRecords: extras.includes("records"),
    withFloor: extras.includes("floor"),
    withTours: extras.includes("tours"),
    withWorkers: extras.includes("workers"),
    withDormancy: extras.includes("dormancy"),
    verify: values["verify-prebuilt"],
    noFunctionSource: values["no-function-source"] || values["no-function-names"],
    noFunctionNames: values["no-function-names"],
    execArgv: values["exec-argv"],
    signatures: values.signatures,
    assets: values.asset,
    without,
    noBundle: values["no-bundle"],
    mapByPage: values["map-by-page"],
    inlinesFiles: values["file-calls"] === "inline",
    keep: values.keep,
    record: values.record,
    observe: values.observe,
    profile: values.profile,
    foresee: values.foresee,
    saveProfile: values["save-profile"],
  });
  const { emitter, source } = result;
  if (result.inParts !== undefined)
    console.log(`${result.inParts} functions are compiled in parts, with dynamic objects: ${result.reason}`);
  else if (result.reason) console.log(`some objects are dynamic: ${result.reason}`);
  if (result.foreseen) console.log(`${result.foreseen} functions from strings are compiled too`);
  if (clock.hasRunOut) console.log(`a top-level statement ${OUT_OF_TIME}`);
  for (const { name, reason } of emitter?.plan.inference.snapshot.units.values() ?? [])
    console.log(`${name} runs in AOT: ${reason}`);
  for (const path of result.workers)
    console.log(`the worker ${path} ${result.hasStaticWorkers ? "is static" : "runs in AOT"}`);
  for (const path of result.forked) console.log(`the forked module ${path} runs in AOT`);
  for (const [name, value] of Object.entries(process.env))
    if (value && /^BUN_STATIC_(PLANT_|LIES$)/.test(name))
      console.error(`warning: ${name} is for tests of the compiler, and makes the executable wrong on purpose`);
  if (values["no-function-names"])
    for (const path of new Set([...result.workers, ...result.forked, ...positionals.slice(1)]))
      if (!path.endsWith(".node")) console.error(`warning: ${path} runs in AOT, where its functions keep their names`);
  for (const caveat of result.caveats) console.error(`warning: ${caveat}`);
  for (const name of IGNORED_SETTINGS) console.error(`warning: the build ignores "${name}" of bunfig.toml`);
  if (values.explain && emitter) console.log((await import("./src/report")).explain(emitter, source));
  else if (values.explain && !values.sealed)
    console.log("only an inferred build (--without parts) explains where run time starts and why a class is dynamic");
  console.log(result.summary);
} catch (error) {
  // Each pass recurses, and generated code may nest thousands deep.
  if (
    /Maximum call stack size|Not enough stack space/.test(`${error}`) &&
    !process.env.BUN_JSC_maxPerThreadStackUsage
  ) {
    const cmd = ["/bin/sh", "-c", 'ulimit -s 262144; exec "$@"', "sh", ...process.argv];
    const env = { ...process.env, BUN_JSC_maxPerThreadStackUsage: "250000000" };
    process.exit(Bun.spawnSync({ cmd, env, stdio: ["inherit", "inherit", "inherit"] }).exitCode ?? 1);
  }
  console.error((error as Error).name === "Error" ? `error: ${(error as Error).message}` : error);
  process.exit(1);
}
