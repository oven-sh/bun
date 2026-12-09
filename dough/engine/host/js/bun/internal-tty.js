// From Bun's src/js/internal/tty by tools/port-node.ts
"use strict";
var TERM_ENVS = {
  eterm: 4,
  cons25: 4,
  console: 4,
  cygwin: 4,
  dtterm: 4,
  gnome: 4,
  hurd: 4,
  jfbterm: 4,
  konsole: 4,
  kterm: 4,
  mlterm: 4,
  mosh: 24,
  putty: 4,
  st: 4,
  "rxvt-unicode-24bit": 24,
  terminator: 24,
  "xterm-kitty": 24
}, CI_ENVS = {
  APPVEYOR: 8,
  BUILDKITE: 8,
  CIRCLECI: 24,
  DRONE: 8,
  GITEA_ACTIONS: 24,
  GITHUB_ACTIONS: 24,
  GITLAB_CI: 8,
  TRAVIS: 8
}, TERM_ENVS_REG_EXP = [
  /ansi/,
  /color/,
  /linux/,
  /direct/,
  /^con[0-9]*x[0-9]/,
  /^rxvt/,
  /^screen/,
  /^xterm/,
  /^vt100/,
  /^vt220/
], warned = !1;
function warnOnDeactivatedColors(env) {
  if (warned)
    return;
  let name = "";
  if (env.NODE_DISABLE_COLORS !== void 0 && env.NODE_DISABLE_COLORS !== "")
    name = "NODE_DISABLE_COLORS";
  if (env.NO_COLOR !== void 0 && env.NO_COLOR !== "") {
    if (name !== "")
      name += "' and '";
    name += "NO_COLOR";
  }
  if (name !== "")
    process.emitWarning(`The '${name}' env is ignored due to the 'FORCE_COLOR' env being set.`, "Warning"), warned = !0;
}
function getColorDepth(env) {
  let FORCE_COLOR = env.FORCE_COLOR;
  if (FORCE_COLOR !== void 0)
    switch (FORCE_COLOR) {
      case "":
      case "1":
      case "true":
        return warnOnDeactivatedColors(env), 4;
      case "2":
        return warnOnDeactivatedColors(env), 8;
      case "3":
        return warnOnDeactivatedColors(env), 24;
      default:
        return 1;
    }
  if (env.NODE_DISABLE_COLORS !== void 0 && env.NODE_DISABLE_COLORS !== "" || env.NO_COLOR !== void 0 && env.NO_COLOR !== "" || env.TERM === "dumb")
    return 1;
  if (env.TMUX)
    return 24;
  if ("TF_BUILD" in env && "AGENT_NAME" in env)
    return 4;
  if ("CI" in env) {
    for (let name in CI_ENVS)
      if (name in env)
        return CI_ENVS[name];
    if (env.CI_NAME === "codeship")
      return 8;
    return 1;
  }
  if ("TEAMCITY_VERSION" in env)
    return /^(9\.(0*[1-9]\d*)\.|\d{2,}\.)/.test(env.TEAMCITY_VERSION) ? 4 : 1;
  switch (env.TERM_PROGRAM) {
    case "iTerm.app":
      if (!env.TERM_PROGRAM_VERSION || /^[0-2]\./.test(env.TERM_PROGRAM_VERSION))
        return 8;
      return 24;
    case "HyperTerm":
    case "ghostty":
    case "WezTerm":
    case "MacTerm":
      return 24;
    case "Apple_Terminal":
      return 8;
  }
  let COLORTERM = env.COLORTERM;
  if (COLORTERM === "truecolor" || COLORTERM === "24bit")
    return 24;
  let TERM = env.TERM;
  if (TERM) {
    if (/truecolor/.test(TERM))
      return 24;
    if (TERM.startsWith("xterm-256"))
      return 8;
    let termEnv = TERM.toLowerCase();
    if (TERM_ENVS[termEnv])
      return TERM_ENVS[termEnv];
    if (TERM_ENVS_REG_EXP.some((term) => term.test(termEnv)))
      return 4;
  }
  if (env.COLORTERM)
    return 4;
  return 1;
}
var in_default = { getColorDepth };
module.exports = in_default;

// From src/js/internal/tty.ts:
// Some entries were taken from `dircolors`
// (https://linux.die.net/man/1/dircolors). The corresponding terminals might
// support more than 16 colors, but this was not tested for.
//
// Copyright (C) 1996-2016 Free Software Foundation, Inc. Copying and
// distribution of this file, with or without modification, are permitted
// provided the copyright notice and this notice are preserved.
