// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/util/debuglog.js
const kSecond = 1000;
const kMinute = 60 * kSecond;
const kHour = 60 * kMinute;

const StringPrototypePadStart = String.prototype.padStart;
const StringPrototypeSplit: (this: string, separator: string, limit?: number) => string[] = String.prototype.split;
const NumberPrototypeToFixed = Number.prototype.toFixed;
const RegExpPrototypeExec = RegExp.prototype.exec;
const MathFloor = Math.floor;
const NumberCtor = Number;

function pad(value: string | number) {
  return StringPrototypePadStart.$call(`${value}`, 2, "0");
}

function formatTime(ms: number) {
  let hours = 0;
  let minutes = 0;
  let seconds: string | number = 0;

  if (ms >= kSecond) {
    if (ms >= kMinute) {
      if (ms >= kHour) {
        hours = MathFloor(ms / kHour);
        ms = ms % kHour;
      }
      minutes = MathFloor(ms / kMinute);
      ms = ms % kMinute;
    }
    seconds = ms / kSecond;
  }

  if (hours !== 0 || minutes !== 0) {
    ({ 0: seconds, 1: ms } = StringPrototypeSplit.$call(NumberPrototypeToFixed.$call(seconds, 3), ".") as any);
    const res = hours !== 0 ? `${hours}:${pad(minutes)}` : minutes;
    return `${res}:${pad(seconds)}.${ms} (${hours !== 0 ? "h:m" : ""}m:ss.mmm)`;
  }

  if (seconds !== 0) {
    return `${NumberPrototypeToFixed.$call(seconds, 3)}s`;
  }

  return `${NumberCtor(NumberPrototypeToFixed.$call(ms, 3))}ms`;
}

type DebugFunction = (...args: unknown[]) => void;

const debugImpls: Record<string, DebugFunction> = { __proto__: null } as {};
const NODE_DEBUG = require("internal/shared").loaded.NODE_DEBUG ?? Bun.env.NODE_DEBUG;
const debugEnvRegex = NODE_DEBUG
  ? new RegExp(
      `^${NODE_DEBUG.replace(/[|\\{}()[\]^$+?.]/g, "\\$&")
        .replaceAll("*", ".*")
        .replaceAll(",", "$|^")}$`,
      "i",
    )
  : undefined;

function isSetEnabled(set: string) {
  return debugEnvRegex !== undefined && RegExpPrototypeExec.$call(debugEnvRegex, set) !== null;
}

const hasWarnedForSet: Record<string, boolean> = { __proto__: null, HTTP: false, HTTP2: false } as {};

// Emits a warning when the user enables NODE_DEBUG=http or NODE_DEBUG=http2,
// like Node.js's internal/util/debuglog.
function emitWarningIfNeeded(set: string) {
  if (hasWarnedForSet[set] === false) {
    hasWarnedForSet[set] = true;
    process.emitWarning(
      "Setting the NODE_DEBUG environment variable " +
        "to '" +
        set.toLowerCase() +
        "' can expose sensitive " +
        "data (such as passwords, tokens and authentication headers) " +
        "in the resulting log.",
    );
  }
}

function debuglogImpl(enabled: boolean, set: string) {
  if (debugImpls[set] === undefined) {
    if (enabled) {
      const pid = process.pid;
      emitWarningIfNeeded(set);
      debugImpls[set] = function debug(...args) {
        const { format, formatWithOptions, inspect } = require("internal/util/inspect");
        // process.stderr would bring node:fs and node:tty into every executable that has node:net.
        if (IS_COMPILED_AHEAD_OF_TIME) return console.error("%s %d: %s", set, pid, format(...args));
        const colors = require("internal/util/colors").shouldColorize(process.stderr);
        const msg = formatWithOptions({ colors }, ...args);
        const coloredPID = inspect(pid, { colors });
        process.stderr.write(format("%s %s: %s\n", set, coloredPID, msg));
      };
    } else {
      debugImpls[set] = noop;
    }
  }
  return debugImpls[set];
}

const noop = () => {};

function debuglog(set: string, cb?: (fn: DebugFunction) => void) {
  let enabled: boolean | undefined;
  function isEnabled() {
    if (enabled === undefined) {
      set = set.toUpperCase();
      enabled = isSetEnabled(set);
    }
    return enabled;
  }
  const enabledDescriptor = { __proto__: null, get: isEnabled, configurable: true, enumerable: true };
  let debug: DebugFunction = (...args) => {
    const isOn = isEnabled();
    debug = debuglogImpl(isOn, set);
    if (typeof cb === "function") {
      Object.defineProperty(debug, "enabled", enabledDescriptor);
      cb(debug);
    }
    return debug(...args);
  };
  const logger: DebugFunction = (...args) => {
    if (enabled === false && debug === noop) return;
    return debug(...args);
  };
  Object.defineProperty(logger, "enabled", enabledDescriptor);
  return logger as DebugFunction & { readonly enabled: boolean };
}

export default {
  debuglog,
  emitWarningIfNeeded,
  formatTime,
  isSetEnabled,
};
