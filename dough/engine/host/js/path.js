"use strict";
const posix = binding.newPaths(false);
const win32 = binding.newPaths(true);

let lastGlob, lastPattern;
function matchesGlob(isWindows, path, pattern) {
  const { expectString } = require("internal/errors");
  expectString(path, "path");
  if (isWindows) path = path.replaceAll("\\", "/");
  if (!lastGlob || lastPattern !== pattern) {
    expectString(pattern, "pattern");
    if (isWindows) pattern = pattern.replaceAll("\\", "/");
    lastGlob = new Bun.Glob(pattern);
    lastPattern = pattern;
  }
  return lastGlob.match(path);
}

const complete = (path, sep, delimiter) =>
  Object.assign(path, { sep, delimiter, win32, posix, _makeLong: path.toNamespacedPath, matchesGlob: matchesGlob.bind(null, path === win32) });
complete(posix, "/", ":");
complete(win32, "\\", ";");
module.exports = posix;
