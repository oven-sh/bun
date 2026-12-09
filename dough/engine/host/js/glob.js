"use strict";
// Patterns for paths: `*`, `?`, `**`, `[a-z]`, `{a,b}` and `+(a|b)` and the like.

function expandBraces(pattern) {
  let depth = 0;
  let open = -1;
  const commas = [];
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") i++;
    else if (c === "{" && depth++ === 0) open = i;
    else if (c === "," && depth === 1) commas.push(i);
    else if (c === "}" && depth > 0 && --depth === 0 && commas.length > 0) {
      const marks = [open, ...commas, i];
      return marks
        .slice(1)
        .flatMap((end, k) => expandBraces(pattern.slice(0, open) + pattern.slice(marks[k] + 1, end) + pattern.slice(i + 1)));
    }
  }
  return [pattern];
}

const TOKENS = /\\([^])|([?*+@!])\(|\[([!^]?)(\]?[^\]]*)\]|\*+|[^]/gu;

function sourceOf(part) {
  const groups = [];
  return part.replace(TOKENS, (all, escaped, group, negation, members) => {
    if (escaped !== undefined) return RegExp.escape(escaped);
    if (group !== undefined) return groups.push(group), group === "!" ? "(?:(?!(?:" : "(?:";
    if (members !== undefined) return `[${negation && "^"}${members.replace(/[[\]]/g, "\\$&")}]`;
    if (all === "?") return "[^/]";
    if (all[0] === "*") return "[^/]*";
    if (all === "|" && groups.length > 0) return "|";
    if (all !== ")" || groups.length === 0) return RegExp.escape(all);
    const kind = groups.pop();
    return kind === "!" ? ")$)[^/]*)" : kind === "@" ? ")" : ")" + kind;
  });
}

/** For each alternative, what the parts of a path have to be: a name, `**`, or an expression. */
function compile(pattern, matchesDots) {
  const test = part =>
    part === "**" || !/[*?[\\]|[+@!]\(/.test(part)
      ? part
      : new RegExp(`^${matchesDots || part[0] === "." ? "" : "(?!\\.)"}${sourceOf(part)}$`, "u");
  return expandBraces(pattern).map(each => each.split(/\/+/).map(test));
}

function fits(tests, i, parts, k, matchesDots) {
  for (; i < tests.length; i++, k++) {
    if (tests[i] === "**") {
      for (let next = k; next <= parts.length; next++) {
        if (fits(tests, i + 1, parts, next, matchesDots)) return true;
        if (!matchesDots && parts[next]?.[0] === ".") return false;
      }
      return false;
    }
    if (k >= parts.length || !(typeof tests[i] === "string" ? tests[i] === parts[k] : tests[i].test(parts[k]))) return false;
  }
  return k === parts.length || (k === parts.length - 1 && parts[k] === "");
}

const matches = (path, pattern, matchesDots) =>
  compile(pattern, matchesDots).some(tests => fits(tests, 0, path.split(/\/+/), 0, matchesDots));

/** Gives what is found, relative to `cwd` if the pattern is. `skips` is asked about each path. */
function* scan(pattern, { cwd, dot, followSymlinks, skips }) {
  const fs = require("fs");
  const seen = new Set();
  const join = (a, b) => (a === "" ? b : a.replace(/\/?$/, "/") + b);
  const real = path => require("path").resolve(cwd, path);
  const isDirectory = (path, follows) => !!(follows ? fs.statSync : fs.lstatSync)(real(path), { throwIfNoEntry: false })?.isDirectory();
  const namesIn = path => (isDirectory(path, true) ? fs.readdirSync(real(path)) : []);
  function* walk(path, tests, i) {
    if (i === tests.length) return seen.has(path) || (seen.add(path), yield path || ".");
    const test = tests[i];
    if (test === "") return isDirectory(path, true) && (yield* walk(path, tests, i + 1));
    if (test === "**") {
      yield* walk(path, tests, i + 1);
      for (const name of namesIn(path)) {
        const inner = join(path, name);
        if ((name[0] === "." && !dot) || skips?.(inner)) continue;
        if (isDirectory(inner, followSymlinks)) yield* walk(inner, tests, i);
        else if (i + 1 === tests.length) yield* walk(inner, tests, i + 1);
      }
    } else if (typeof test === "string") {
      const inner = test === "." ? path : join(path, test);
      if ((i + 1 < tests.length ? isDirectory(inner, true) : fs.lstatSync(real(inner), { __proto__: null, throwIfNoEntry: false })) && !skips?.(inner))
        yield * walk(inner, tests, i + 1);
    } else {
      for (const name of namesIn(path)) if (test.test(name) && !skips?.(join(path, name))) yield* walk(join(path, name), tests, i + 1);
    }
  }
  for (const tests of compile(pattern, dot)) yield* tests[0] === "" ? walk("/", tests, 1) : walk("", tests, 0);
}

const { Glob } = binding;
function scanPaths(glob, options, caller) {
  if (glob instanceof Glob) return binding.scanPaths(glob, options, caller);
  throw new TypeError(glob == null ? `${glob} is not an object` : "undefined is not a function");
}
const unnamed = f => Object.defineProperty(f, "name", { __proto__: null, value: "" });
Glob.prototype.scan = unnamed(function (options) {
  const paths = scanPaths(this, options, "scan");
  return (async function* () {
    yield* await paths;
  })();
});
Glob.prototype.scanSync = unnamed(function (options) {
  const paths = scanPaths(this, options, "scanSync");
  return (function* () {
    yield* paths;
  })();
});

module.exports = { Glob, matches, scan };
