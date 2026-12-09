"use strict";
// BunCPUProfiler.cpp and .rs
let interval = 1000,
  written = 0;
const urlOf = path => (path.startsWith("/") ? Bun.pathToFileURL(path).href : path);
const count = (map, key, by = 1) => map.set(key, (map.get(key) ?? 0) + by);
const descending = map => [...map].sort((a, b) => b[1] - a[1]);

/** Calls `visit` with the time since the sample before and the frames, the outermost first, and gives the time of the last */
function eachSample([began, functions, samples, stacks, places], visit) {
  const known = places.map(([which, instruction, line, column]) => ({ about: functions[which], which, instruction, line, column }));
  let last = began;
  for (let i = 0; i < samples.length; i += 2) {
    const frames = [];
    for (let stack = samples[i + 1]; stack > 0; stack = stacks[2 * stack - 2]) frames.push(known[stacks[2 * stack - 1] - 1]);
    visit(Math.trunc(Math.max(0, samples[i] - last)), frames.reverse(), samples[i]);
    last = samples[i];
  }
  return last;
}

function asJson(report) {
  const node = (functionName, scriptId, url, lineNumber, columnNumber) => ({
    id: nodes.length + 1,
    callFrame: { functionName, scriptId: String(scriptId), url, lineNumber, columnNumber },
    hitCount: 0,
    children: undefined,
    positionTicks: undefined,
  });
  const nodes = [],
    known = new Map(),
    samples = [],
    timeDeltas = [];
  nodes.push(node("(root)", 0, "", -1, -1));
  const endTime = eachSample(report, (delta, frames) => {
    let at = nodes[0];
    for (const { about, which } of frames) {
      const key = at.id + ":" + which;
      let next = known.get(key);
      if (next === undefined) {
        nodes.push((next = node(about[0], about[2], urlOf(about[1]), about[3] - 1, about[4] - 1)));
        known.set(key, next);
        (at.children ??= []).push(next.id);
      }
      at = next;
    }
    if (frames.length > 0) at.hitCount++;
    if (frames.at(-1)?.about[3] > 0) count((at.positionTicks ??= new Map()), frames.at(-1).line);
    samples.push(at.id);
    timeDeltas.push(delta);
  });
  for (const each of nodes) {
    each.positionTicks &&= [...each.positionTicks].sort((a, b) => a[0] - b[0]).map(([line, ticks]) => ({ line, ticks }));
  }
  if (samples.length === 0) nodes[0].children = [];
  return JSON.stringify({ nodes, startTime: report[0], endTime, samples, timeDeltas });
}

const cut = (n, digits) => Math.trunc(n) + "." + String(Math.trunc((n - Math.trunc(n)) * 10 ** digits)).padStart(digits, "0");
const time = us => (us >= 1e6 ? cut(us / 1e6, 2) + "s" : us >= 1e3 ? cut(us / 1e3, 1) + "ms" : Math.trunc(us) + "us");

function code(text) {
  const escaped = text.replaceAll("|", "\\|");
  const fence = "`".repeat(1 + Math.max(0, ...(escaped.match(/`+/g) ?? []).map(run => run.length)));
  const pad = escaped.startsWith("`") || escaped.endsWith("`") ? " " : "";
  return fence + pad + escaped + pad + fence;
}

function asMarkdown(report) {
  if (report[2].length === 0) return "No samples collected.\n";
  const all = new Map();
  let total = 0,
    samples = 0;
  const endTime = eachSample(report, (delta, frames) => {
    total += delta;
    samples++;
    let caller;
    for (const { about, line } of frames) {
      const name = (about[5] ? "async " : "") + (about[0] || "(anonymous)"),
        location = about[1] === "" ? "[native code]" : about[1] + ":" + line;
      let stats = all.get(name + "\x01" + location);
      if (stats === undefined) {
        stats = { name, location, self: 0, total: 0, samples: 0, callers: new Map(), callees: new Map() };
        all.set(name + "\x01" + location, stats);
      }
      stats.total += delta;
      if (caller !== undefined) count(stats.callers, caller), count(caller.callees, stats);
      caller = stats;
    }
    if (caller !== undefined) caller.samples++, (caller.self += delta);
  });
  const percent = n => (total <= 0 ? "0.0" : cut(Math.min((n / total) * 100, 100), 1)) + "%";
  const row = (...cells) => "| " + cells.join(" | ") + " |\n";
  const bySelf = [...all.values()].sort((a, b) => b.self - a.self),
    byTotal = [...all.values()].sort((a, b) => b.total - a.total),
    hot = bySelf.filter(s => s.self > 0);
  let out = "# CPU Profile\n\n| Duration | Samples | Interval | Functions |\n|----------|---------|----------|----------|\n";
  out += row(time(endTime - report[0]), samples, time(interval), all.size) + "\n**Top 10:** ";
  out += hot.slice(0, 10).map(s => code(s.name) + " " + percent(s.self)).join(", ");
  out += "\n\n## Hot Functions (Self Time)\n\n| Self% | Self | Total% | Total | Function | Location |\n";
  out += "|------:|-----:|-------:|------:|----------|----------|\n";
  for (const s of hot) out += row(percent(s.self), time(s.self), percent(s.total), time(s.total), code(s.name), code(s.location));
  out += "\n## Call Tree (Total Time)\n\n| Total% | Total | Self% | Self | Function | Location |\n";
  out += "|-------:|------:|------:|-----:|----------|----------|\n";
  for (const s of byTotal) out += row(percent(s.total), time(s.total), percent(s.self), time(s.self), code(s.name), code(s.location));
  out += "\n## Function Details\n\n";
  const list = (title, map) =>
    map.size === 0 ? "" : `\n**${title}:**\n` + descending(map).map(([s, n]) => `- ${code(s.name)} (${n})\n`).join("");
  for (const s of bySelf) {
    if (s.self === 0 && s.callers.size === 0 && s.callees.size === 0) continue;
    out += `### ${code(s.name)}\n${code(s.location)} | Self: ${percent(s.self)} (${time(s.self)}) | `;
    out += `Total: ${percent(s.total)} (${time(s.total)}) | Samples: ${s.samples}\n`;
    out += list("Called by", s.callers) + list("Calls", s.callees) + "\n";
  }
  const files = new Map();
  for (const s of all.values()) count(files, s.location.replace(/(?<=.):\d*$/, ""), s.self);
  out += "## Files\n\n| Self% | Self | File |\n|------:|-----:|------|\n";
  for (const [file, self] of descending(files)) if (self > 0) out += row(percent(self), time(self), code(file));
  return out;
}

const stop = () => binding.stopSampling() ?? [Date.now() * 1000, [], [], [], []];
exports.stopCPUProfiler = () => asJson(stop());
exports.setCPUSamplingInterval = microseconds => void (interval = microseconds);

exports.startForAddon = () => binding.startSampling();

/** For V8's `CpuProfile`: the nodes, the number of the node and the time of each sample, and the end */
exports.treeForAddon = function (since, goesOn) {
  const report = stop(),
    nodes = [["(root)", "", [0, 0, 0, 0], [], new Map()]],
    known = new Map(),
    samples = [];
  if (goesOn) binding.startSampling();
  eachSample(report, (delta, frames, time) => {
    if (time < since) return;
    if (frames.length > 1 && /^\((program|module)\)$/.test(frames[0].about[0])) frames.shift();
    let at = 0;
    for (const { about, which } of frames) {
      const key = at + ":" + which;
      let next = known.get(key);
      if (next === undefined) {
        known.set(key, (next = nodes.push([about[0], about[1], [about[2], about[3], about[4], 0], [], new Map()]) - 1));
        nodes[at][3].push(next);
      }
      at = next;
    }
    nodes[at][2][3]++;
    if (frames.at(-1)?.about[3] > 0) count(nodes[at][4], frames.at(-1).line);
    samples.push(at, time);
  });
  for (const node of nodes) node[4] = [...node[4]].flat();
  return [nodes, samples, samples.at(-1) > since ? samples.at(-1) : Date.now() * 1000];
};

function defaultName(prefix, extension) {
  const now = new Date(),
    two = n => String(n).padStart(2, "0");
  const day = String(now.getFullYear()).padStart(4, "0") + two(now.getMonth() + 1) + two(now.getDate());
  const hour = two(now.getHours()) + two(now.getMinutes()) + two(now.getSeconds());
  return `${prefix}.${day}.${hour}.${process.pid}.0.${String(++written).padStart(3, "0")}${extension}`;
}

function write(directory, name, text, tooLong = "FilenameTooLong") {
  const fs = binding.fs(),
    path = require("internal/paths").resolve(binding.cwd(), directory, name);
  if (Buffer.byteLength(path) >= 4096) throw tooLong;
  try {
    fs.writeFileSync(path, text);
  } catch (e) {
    if (directory === "" || !/^(ENOENT|EPERM|EACCES)$/.test(e.code)) throw e;
    fs.mkdirSync(require("internal/paths").dirname(path), { __proto__: null, recursive: true });
    fs.writeFileSync(path, text);
  }
  return path;
}

const lastThings = new Map();

function atTheEnd(what, write) {
  lastThings.set(what, write);
  binding.writeProfilesWith(() => {
    for (const [what, write] of lastThings) {
      try {
        write();
      } catch (e) {
        binding.print(2, `${typeof e === "string" ? e : "WriteFailed"}: Failed to write ${what}\n`);
      }
    }
    lastThings.clear();
  });
}

// -- bun:jsc --

const TIERS = "LLInt,Baseline,DFG,FTL,js builtin,IPInt,BBQ,OMG,Wasm,Host,RegExp,C/C++".split(",");
const NOWHERE = 4294967295;
let wasStarted = false;

function stackTraces(report) {
  const [traces, sources, since] = [[], new Map(), performance.timeOrigin * 1000];
  eachSample(report, (delta, frames, at) => {
    const told = frames.reverse().map(({ about: [name, url, sourceID, , , , isCompiled], which, instruction, line, column }) => {
      const category = url === "" ? "Host" : isCompiled ? "FTL" : "LLInt";
      if (url === "") return { sourceID: NOWHERE, name, location: "#<nil>:None:<nil>", line: NOWHERE, column: NOWHERE, category, flags: 0 };
      sources.set(sourceID, url);
      const location = `#${which.toString(36).padStart(6, "A")}:${category}:bc#${instruction}`;
      return { sourceID, name, location, sourceURL: url, line, column, category, flags: 0 };
    });
    if (told.length > 0) traces.push({ timestamp: (at - since) / 1e6, frames: told });
  });
  return { interval: interval / 1e6, traces, sources: [...sources].map(([sourceID, url]) => ({ sourceID, url })) };
}

function summary(report) {
  const all = stackTraces(report),
    tops = all.traces.map(trace => trace.frames[0]);
  const head = `\n\nSampling rate: ${interval.toFixed(6)} microseconds. Total samples: ${tops.length}\n`;
  const ranking = (most, keyOf) => {
    const counts = new Map();
    for (const top of tops) count(counts, keyOf(top));
    return descending(counts).slice(0, most).map(([key, n]) => `${String(n).padStart(6)}    '${key}'\n`).join("");
  };
  const tiers = TIERS.map(tier => {
    const n = tops.filter(top => top.category === tier).length;
    return `${(tier + ":").padEnd(20)}${String(n).padStart(8)}  (${tops.length === 0 ? "-nan" : ((n / tops.length) * 100).toFixed(6)}%)\n`;
  });
  const functions = ranking(12, top => `${top.name}${top.location.split(":")[0]}:${top.sourceID}`);
  const places = ranking(80, top => top.name + top.location);
  return {
    functions: `${head}Top functions as <numSamples  'functionName#hash:sourceID'>\n${functions}`,
    bytecodes:
      `${head}\nTier breakdown:\n-----------------------------------\n${tiers.join("")}\n\n` +
      `Hottest bytecodes as <numSamples   'functionName#hash:JITType:bytecodeIndex'>\n${places}`,
    stackTraces: all,
  };
}

exports.profile = function profile(callback, microseconds, ...args) {
  if (typeof callback !== "function") throw new TypeError("First argument must be a function.");
  interval = typeof microseconds === "number" ? microseconds >>> 0 : 1000;
  wasStarted = true;
  binding.startSampling();
  const fail = e => {
    stop();
    throw e;
  };
  let result;
  try {
    result = Reflect.apply(callback, undefined, args);
  } catch (e) {
    fail(e);
  }
  return require("internal/types").isPromise(result) ? binding.promiseThen.call(result, () => summary(stop()), fail) : summary(stop());
};

exports.startSamplingProfiler = function startSamplingProfiler(directory, microseconds) {
  if (typeof directory === "string" && directory !== "") {
    if (directory.includes("\0")) throw new TypeError("directory must not contain null bytes");
    try {
      binding.fs().mkdirSync(directory, { recursive: true });
    } catch {
      throw new TypeError("directory couldn't be created");
    }
    atTheEnd("sampling profiler report", () => {
      const { functions, bytecodes } = summary(stop());
      write(directory, defaultName("SamplingProfile", ".txt"), functions + bytecodes);
    });
  }
  if (typeof microseconds === "number") interval = microseconds >>> 0;
  wasStarted = true;
  binding.startSampling();
};

exports.samplingProfilerStackTraces = function samplingProfilerStackTraces() {
  if (!wasStarted && !binding.isSampling()) throw new Error("Sampling profiler was never started");
  const goesOn = binding.isSampling(),
    report = stop();
  if (goesOn) binding.startSampling();
  return stackTraces(report);
};

/** Does what the command line asks for. */
exports.obey = flags => {
  const option = name => {
    const at = flags.findLastIndex(flag => flag === name || flag.startsWith(name + "="));
    return at < 0 ? "" : flags[at] === name ? (flags[at + 1] ?? "") : flags[at].slice(name.length + 1);
  };
  const formats = [
    ["--cpu-prof", asJson, ".cpuprofile"],
    ["--cpu-prof-md", asMarkdown, ".md"],
  ].filter(([flag]) => flags.includes(flag));
  const asked = option("--cpu-prof-interval");
  if (/^\d+$/.test(asked) && asked < 2 ** 32) interval = Math.min(Math.max(+asked, 1), 2 ** 31 - 1);
  function writeTimes() {
    const report = stop(),
      name = option("--cpu-prof-name").replaceAll("${pid}", process.pid);
    for (const [, format, extension] of formats) {
      const file = name === "" ? defaultName("CPU", extension) : formats.length === 2 ? name + extension : name;
      write(option("--cpu-prof-dir"), file, format(report));
    }
  }
  function writeHeap() {
    const { generateHeapSnapshot, generateHeapSnapshotForDebugging } = require("internal/snapshots"),
      isText = flags.includes("--heap-prof-md");
    const text = isText ? require("internal/heap-profile")(generateHeapSnapshotForDebugging()) : generateHeapSnapshot("v8");
    const name = option("--heap-prof-name") || defaultName("Heap", isText ? ".md" : ".heapprofile");
    const path = write(option("--heap-prof-dir"), name, text, "MaxPathExceeded");
    if (isText) binding.print(2, `Heap profile written to: ${path}\n`);
  }
  if (formats.length > 0) binding.startSampling(), atTheEnd("CPU profile", writeTimes);
  if (flags.includes("--heap-prof") || flags.includes("--heap-prof-md")) atTheEnd("heap profile", writeHeap);
  const { BUN_JSC_useSamplingProfiler: isUsed, BUN_JSC_samplingProfilerPath: directory } = process.env;
  if (isUsed === "1" || isUsed === "true") exports.startSamplingProfiler(directory);
};
