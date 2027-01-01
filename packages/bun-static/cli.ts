#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { compileFastest } from "./src/bootstrap";
import { IGNORED_SETTINGS } from "./src/bunfig";
import { refuseOtherBun } from "./src/checkout";
import { builtDist } from "./src/dist";
import { ownFile } from "./src/home";
import { clock, OUT_OF_TIME } from "./src/tools";

const USAGE = `usage: bun cli.ts <entry> -o <outfile> [--strict] [--image] [--explain] [--check] [--no-collector] [--allow-traps]
  [<worker or addon>...] [--root <directory>] [--asset-naming <pattern>] [--allow-code-from-disk] [--exec-argv=<option>]... [--no-function-source] [--no-function-names] [--sealed [--verify-prebuilt] [--with records,encapsulation,shapes,survey]] [--with tours,floor,thrift,unmapping,stowing,berths,attic,hibernation,squeezing,reaping,refreezing,tomes,ebbs,bales,dikes]
  [--signatures <file>] [--assume-env] [--without values,stack,borrow,drops,turns,regions,integers,hoisting,chains,versions,hunches,loops,walks,patterns,bodies,closed,layouts,structs,snapshot,caution,encapsulation,inference,parts,solver,annotations,decoys,rare,ownership,proofs,trust,scalars,stretches,cells,records,embedding,packing,recursion,leanings,areas,sums,order,modules,system,wasm,idioms,delays,settling,appends,ropes,moving,compression,cold,drafts,trimming,tidying,appraisals,splinters,decoding,bundler,paths,steps,futures,pieces,wss,sharing,timeouts,linker,overlap,removal,pages,leads,heat,floor,predictions,training,precompiled,bootstrap]
  [--record <profile>] [--profile <profile> [--save-profile <file>] [--keep-recorded-patterns] [--record-coverage <file> | --coverage <file>]] [--map-by-page] [--file-calls threads|inline] [--observe <file>] [--no-bundle] [--keep <directory>] [--asset <path>]...
   or: bun cli.ts --rehearse <executable> [--whole-runs] -- <command that starts it>`;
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
    "file-calls": { type: "string", default: "threads" },
    "no-function-source": { type: "boolean" },
    "no-function-names": { type: "boolean" },
    "exec-argv": { type: "string", multiple: true },
    "signatures": { type: "string" },
    "asset": { type: "string", multiple: true },
    "with": { type: "string", multiple: true },
    "without": { type: "string", multiple: true },
    "keep": { type: "string" },
    "record": { type: "string" },
    "observe": { type: "string" },
    "propose": { type: "string" },
    "rehearse": { type: "string" },
    "whole-runs": { type: "boolean" },
    "profile": { type: "string" },
    "record-coverage": { type: "string" },
    "coverage": { type: "string" },
    "save-profile": { type: "string" },
    "keep-recorded-patterns": { type: "boolean" },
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
const without = values.without?.join().split(",") ?? [];
const extras = values.with?.join().split(",") ?? [];
if (values.propose) {
  await Bun.write(Bun.stdout, (await import("./src/parts/proposals")).propose(values.propose));
  process.exit(0);
}
if (values.rehearse && positionals.length) {
  const { rehearse } = await import("./src/rehearse");
  const fail = (error: Error) => (console.error(`error: ${error.message}`), process.exit(1));
  console.log(await rehearse(values.rehearse, positionals, values["whole-runs"]).catch(fail));
  process.exit(0);
}
if (
  !positionals.length ||
  !values.outfile ||
  values["whole-runs"] ||
  !/^(threads|inline)$/.test(values["file-calls"]) ||
  // Caution is the default, but builds still ask for it.
  extras.some(
    name =>
      !/^(tours|floor|thrift|unmapping|stowing|berths|attic|hibernation|squeezing|reaping|refreezing|tomes|ebbs|bales|dikes)$/.test(
        name,
      ) &&
      (!/^(records|shapes|survey|caution|encapsulation)$/.test(name) || !values.sealed),
  ) ||
  without.some(
    name =>
      !/^(values|stack|borrow|drops|turns|regions|integers|hoisting|chains|versions|hunches|loops|walks|patterns|bodies|closed|layouts|structs|snapshot|caution|encapsulation|inference|parts|solver|annotations|decoys|rare|ownership|proofs|trust|scalars|stretches|cells|records|embedding|packing|recursion|leanings|areas|sums|order|modules|system|wasm|idioms|delays|settling|appends|ropes|moving|compression|cold|drafts|trimming|tidying|appraisals|splinters|decoding|bundler|paths|steps|futures|pieces|wss|sharing|timeouts|linker|overlap|removal|pages|leads|heat|floor|predictions|training|precompiled|bootstrap)$/.test(
        name,
      ),
  )
)
  misused();

// With that variable, the command has started again.
if (!process.env.BUN_STATIC_HOME) refuseOtherBun();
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
    withEncapsulation: extras.includes("encapsulation"),
    withFloor: extras.includes("floor"),
    withStowing: extras.includes("stowing"),
    withBerths: extras.includes("berths"),
    withShapes: extras.includes("shapes"),
    withSurvey: extras.includes("survey"),
    withThrift: extras.includes("thrift"),
    withTours: extras.includes("tours"),
    withBales: extras.includes("bales"),
    withUnmapping: extras.includes("unmapping"),
    withAttic: extras.includes("attic") || extras.includes("hibernation"),
    withHibernation: extras.includes("hibernation"),
    withSqueezing: extras.includes("squeezing"),
    withReaping: extras.includes("reaping"),
    withRefreezing: extras.includes("refreezing"),
    withTomes: extras.includes("tomes"),
    withEbbs: extras.includes("ebbs"),
    withDikes: extras.includes("dikes"),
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
    recordCoverage: values["record-coverage"],
    coverage: values.coverage,
    saveProfile: values["save-profile"],
    keepsPatterns: values["keep-recorded-patterns"],
  });
  const { emitter, source } = result;
  if (result.inParts !== undefined)
    console.log(`${result.inParts} functions are compiled in parts, with dynamic objects: ${result.reason}`);
  else if (result.reason) console.log(`some objects are dynamic: ${result.reason}`);
  if (clock.hasRunOut) console.log(`a top-level statement ${OUT_OF_TIME}`);
  for (const { name, reason } of emitter?.plan.inference.snapshot.units.values() ?? [])
    console.log(`${name} runs in AOT: ${reason}`);
  for (const path of result.workers) console.log(`the worker ${path} runs in AOT`);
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
