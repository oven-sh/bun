"use dough";
const RICH = " mosh rxvt-unicode-24bit terminator xterm-kitty ", PLAIN = " eterm cons25 console cygwin dtterm gnome hurd jfbterm konsole kterm mlterm putty st ";
const BUILDERS = { APPVEYOR: 8, BUILDKITE: 8, CIRCLECI: 24, DRONE: 8, GITEA_ACTIONS: 24, GITHUB_ACTIONS: 24, GITLAB_CI: 8, TRAVIS: 8 };
const PROGRAMS = { __proto__: null, HyperTerm: 24, MacTerm: 24, ghostty: 24, WezTerm: 24, Apple_Terminal: 8 };

export function getColorDepth(env = process.env) {
  const { FORCE_COLOR: forced, TERM: term, TERM_PROGRAM: program, COLORTERM: said } = env;
  if (forced !== undefined) return { __proto__: null, "": 4, 1: 4, true: 4, 2: 8, 3: 24 }[forced] ?? 1;
  if (env.NODE_DISABLE_COLORS || env.NO_COLOR || term === "dumb") return 1;
  if (env.TMUX) return 24;
  if ("TF_BUILD" in env && "AGENT_NAME" in env) return 4;
  if ("CI" in env) return BUILDERS[Object.keys(BUILDERS).find(name => name in env)] ?? (env.CI_NAME === "codeship" ? 8 : 1);
  if ("TEAMCITY_VERSION" in env) return /^(9\.(0*[1-9]\d*)\.|\d{2,}\.)/.test(env.TEAMCITY_VERSION) ? 4 : 1;
  if (program === "iTerm.app") return /^([0-2]\.|$)/.test(env.TERM_PROGRAM_VERSION ?? "") ? 8 : 24;
  if (program in PROGRAMS) return PROGRAMS[program];
  if (said === "truecolor" || said === "24bit" || term?.includes("truecolor")) return 24;
  if (term?.startsWith("xterm-256")) return 8;
  const low = ` ${term?.toLowerCase()} `;
  if (RICH.includes(low)) return 24;
  return said || PLAIN.includes(low) || (term && /ansi|color|linux|direct|^ (con\d*x\d|rxvt|screen|xterm|vt100|vt220)/.test(low)) ? 4 : 1;
}

export function hasColors(count, env) {
  if (env === undefined && (count === undefined || (typeof count === "object" && count !== null))) [count, env] = [16, count];
  if (typeof count !== "number") $$mustBe("count", "of type number", count);
  if (!Number.isInteger(count)) $$isOutOfRange("count", "an integer", count);
  if (count < 2 || count > Number.MAX_SAFE_INTEGER) $$isOutOfRange("count", ">= 2 && <= 9007199254740991", count);
  return count <= 2 ** this.getColorDepth(env);
}
