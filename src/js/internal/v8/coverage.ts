// NODE_V8_COVERAGE: V8CoverageConnection of src/inspector_profiler.cc
const { mkdirSync, readFileSync, writeFileSync, writeSync } = require("node:fs");
const { isAbsolute, join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");

const start: () => void = $newCppFunction("JSInspectorProfiler.cpp", "jsFunction_startV8Coverage", 0);
const collect: (describe: typeof describeScript) => string = $newCppFunction(
  "JSInspectorProfiler.cpp",
  "jsFunction_collectV8Coverage",
  1,
);

const { stringify } = JSON;
const { now } = Date;
const { pid } = process;

let directory: string | undefined;
let isCollecting = false;
let sourceMapCache: object | undefined;

const moduleSources = new Map<string, string>();
let beforeEnd: (() => void) | undefined;

/** For a module whose source is not what its file holds. */
function setModuleSource(key: string, source: string) {
  moduleSources.$set(key, source);
}

function onBeforeCoverageEnd(callback: () => void) {
  beforeEnd = callback;
}

function setupCoverageHooks(dir: string) {
  return (directory = resolve(dir));
}

function startCoverage() {
  if (isCollecting) return;
  // All that is tested runs in the children.
  const { getOptionValue } = require("internal/options");
  if (getOptionValue("--test") && getOptionValue("--test-isolation") === "process") return;
  isCollecting = true;
  start();
}

function splitQuery(path: string) {
  const index = path.indexOf("?");
  return index === -1 ? [path, ""] : [path.slice(0, index), path.slice(index)];
}

const kBuiltinURLPattern = new RegExp("^(?:bun|internal|node):");
const kEvalNamePattern = new RegExp("(?:^|[\\\\/])(\\[(?:eval1?|stdin)\\])$");

function describeScript(url: string, isTranspiled: boolean, source: string) {
  if (kBuiltinURLPattern.test(url)) return;
  const evalName = kEvalNamePattern.exec(url)?.[1];
  if (evalName !== undefined) return [evalName, isTranspiled ? (process as any)._eval : source];
  if (isAbsolute(url)) {
    const { 0: path, 1: query } = isTranspiled ? splitQuery(url) : [url, ""];
    if (isTranspiled) {
      try {
        source = moduleSources.$get(url) ?? readFileSync(path, "utf8");
      } catch {
        return;
      }
      if (source.charCodeAt(0) === 0xfeff) source = source.slice(1);
      moduleSources.$set(url, source);
    }
    url = pathToFileURL(path).href + query;
  }
  const sourceMap = require("internal/source_map/source_map_cache").sourceMapForCoverage(url, source);
  if (sourceMap !== undefined) (sourceMapCache ??= { __proto__: null })[url] = sourceMap;
  return [url, source];
}

function takePreciseCoverage() {
  const result = collect(describeScript);
  const rest = { "timestamp": Bun.nanoseconds() / 1e9, "source-map-cache": sourceMapCache };
  return `{"result":${result},${stringify(rest).slice(1)}`;
}

function takeCoverage() {
  if (!isCollecting || directory === undefined) return;
  try {
    mkdirSync(directory, { recursive: true });
  } catch (error: any) {
    writeSync(2, `${error.code}: Failed to create coverage profile directory ${directory}\n`);
    return;
  }
  const { threadId } = require("node:worker_threads");
  const path = join(directory, `coverage-${pid}-${now()}-${threadId}.json`);
  try {
    writeFileSync(path, takePreciseCoverage(), { mode: 0o600 });
  } catch (error: any) {
    if (error.syscall === undefined) throw error;
    writeSync(2, `${error.code}: Failed to write file ${path}\n`);
  }
}

function stopCoverage() {
  isCollecting = false;
}

Object.assign(require("internal/shared").v8Coverage, { take: takeCoverage, stop: stopCoverage });

function endCoverage() {
  if (isCollecting) beforeEnd?.();
  takeCoverage();
  stopCoverage();
}

export default {
  onBeforeCoverageEnd,
  endCoverage,
  setModuleSource,
  setupCoverageHooks,
  startCoverage,
  takeCoverage,
};
