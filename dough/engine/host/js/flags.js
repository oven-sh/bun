"use strict";
// What the command line asks for before the program runs

const STRICT = "--disallow-code-generation-from-strings=strict";

function inspect() {
  const { BUN_INSPECT: given = "", BUN_INSPECT_CONNECT_TO: client = "" } = process.env;
  const find = name => binding.execArgv.findLast(flag => flag === name || flag.startsWith(name + "="));
  const name = ["--inspect", "--inspect-wait", "--inspect-brk"].find(find);
  if ((!name && !given && !client) || process.env.HYPERFINE_RANDOMIZED_ENVIRONMENT_OFFSET !== undefined) return;
  const isServer = !name && !given;
  if (binding.strictness() === 2) {
    const why = `${STRICT}: the inspector evaluates code from strings\n`;
    binding.print(2, isServer ? `warn: BUN_INSPECT_CONNECT_TO is ignored with ${why}` : `error: ${name ?? "BUN_INSPECT"} cannot be used with ${why}`);
    return isServer || binding.exit(1);
  }
  const urls = [[isServer ? client : given, true]].filter(([url]) => url).concat(name ? [[find(name).slice(name.length + 1), false]] : []);
  const stops = name === "--inspect-brk" || given.endsWith("?break=1");
  require("internal/inspector").begin({ urls, isServer, stops, waits: stops || name === "--inspect-wait" || given.endsWith("?wait=1") });
}

function profile() {
  const isWanted = binding.execArgv.some(flag => /^--(cpu|heap)-prof/.test(flag)) || process.env.BUN_JSC_useSamplingProfiler !== undefined;
  if (isWanted) require("internal/profiles").obey(binding.execArgv);
}

function preconnect() {
  if (binding.execArgv.includes("--redis-preconnect")) binding.net().preconnectRedis(Bun.redis);
  try {
    if (binding.execArgv.includes("--sql-preconnect")) Bun.sql.connect().then(undefined, () => {});
  } catch (e) {
    binding.reportError(e);
  }
  binding.execArgv.forEach((flag, i, all) => {
    const url = flag === "--fetch-preconnect" ? all[i + 1] : flag.startsWith("--fetch-preconnect=") ? flag.slice(19) : undefined;
    if (url === undefined) return;
    try {
      fetch.preconnect(url);
    } catch {
      binding.print(2, `error: preconnect URL must ${/^https?:/i.test(url) ? "have a valid port" : "be HTTP or HTTPS"}: ${JSON.stringify(url)}`);
      binding.exit(1);
    }
  });
}

exports.apply = function (isFirst) {
  require("process");
  if (isFirst && binding.parentLine === undefined) inspect();
  if (binding.parentLine === undefined) profile();
  if (isFirst && binding.parentLine === undefined) preconnect();
  if (!binding.shownFlags().some(flag => /^--(trace-(event|env|exit)|stack-trace-limit)/.test(flag))) return;
  try {
    require("internal/bun/process/pre_execution");
  } catch (e) {
    binding.reportError(e);
  }
};

const EXPOSED =
  "ffi=bun:ffi assert async_hooks child_process cluster dgram diagnostics_channel dns domain events fs http http2 https inspector net os " +
  "path perf_hooks punycode querystring readline stream sys timers tls trace_events tty url util v8 vm wasi sqlite=bun:sqlite " +
  "worker_threads zlib constants string_decoder buffer jsc=bun:jsc";

/** The REPL is such a program, which finds here what it has to run first. */
function givenToREPL(flags) {
  const at = flags.findIndex(flag => /^(-e|--eval)(=|$)/.test(flag));
  return (at < 0 ? "" : flags[at].includes("=") ? flags[at].slice(flags[at].indexOf("=") + 1) : flags[at + 1]) || undefined;
}

exports.prepareFor = function (code) {
  const has = pattern => binding.execArgv.some(flag => pattern.test(flag));
  const isInteractive = has(/^(-i|--interactive)$/) && !has(/^(-pe?|--print)(=|$)/);
  binding.evaluated = isInteractive ? givenToREPL(binding.execArgv) : code;
  if (!has(/^--cron-title(=|$)/) || has(/^(-e|-pe?|--eval|--print)(=|$)/)) exports.exposeModules();
};

exports.exposeModules = function () {
  for (const [name, from = name] of EXPOSED.split(" ").map(each => each.split("="))) binding.defer(globalThis, name, () => require(from));
};
