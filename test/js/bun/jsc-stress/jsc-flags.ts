import fs from "fs";
import path from "path";

/**
 * Behind a first line `// @bun` a file is not transpiled, so JavaScriptCore parses what upstream wrote. Bun also
 * reads such a file as Latin-1: a literal with a character above U+007F would be another string there. A fixture
 * with such a character has no pragma, or writes the character as an escape.
 */
export const canHaveBunPragma = (text: string) => !/[^\x00-\x7f]/.test(text);

// These are JIT stress tests; under a debug build they are dramatically
// slower and run concurrently, so give each fixture more headroom there.
// For non-debug builds, leave the timeout undefined so the runner-supplied
// `--timeout` (90s in CI, 5s locally) stays in effect.
export const fixtureTimeout = Bun.version.includes("debug") ? 180_000 : undefined;

const modes = "runDefault|runFTLNoCJIT|runDefaultWasm|requireOptions";
const flag = String.raw`"--(\w+)=([^"]+)"`;
const modeWithFlags = new RegExp(String.raw`^//@ (${modes})\((.*)\)`);
// A line that parseJSCDirectives() turns into options as a whole, or that asks for nothing that the one run of a
// fixture lacks: the default mode, the JIT (every lane of Bun has it), no run in lockdown mode.
const applied = new RegExp(
  String.raw`^//@ (?:(?:${modes})\(\s*(?:${flag}\s*(?:,\s*${flag}\s*)*)?\)|runNoJIT|runDefault|defaultRun` +
    String.raw`|defaultNoEagerRun|skip (?:if not |if !|unless )\$jitTests|\$skipModes << :lockdown(?: #.*)?)\s*$`,
);

export interface JSCDirectives {
  /** BUN_JSC_flag=value for each --flag=value of the `//@` lines. */
  env: Record<string, string>;
  /**
   * The `//@` lines that change how upstream's runner runs the file and that `env` does not hold: a form that is
   * not read, or a line below the first line of another kind.
   */
  notApplied: string[];
}

/**
 * Parse JSC option flags from //@ directives at the top of a test file.
 * Converts --flag=value to BUN_JSC_flag=value environment variables.
 *
 * Supported directives:
 *   //@ runDefault("--flag=value", ...)
 *   //@ runFTLNoCJIT("--flag=value", ...)
 *   //@ runDefaultWasm("--flag=value", ...)
 */
export function parseJSCDirectives(filePath: string): JSCDirectives {
  const content = fs.readFileSync(filePath, "utf-8");
  const env: Record<string, string> = {};
  const notApplied: string[] = [];

  if (content.startsWith("// @bun") && !canHaveBunPragma(content)) {
    throw new Error(
      `${path.basename(filePath)} is behind "// @bun" and has a character above U+007F, which Bun would read as Latin-1`,
    );
  }

  // Upstream's runner reads a `//@` line wherever it is. The options come from the ones above the code.
  let aboveTheCode = true;
  for (const line of content.split("\n")) {
    if (aboveTheCode && (line === "// @bun" || line.trim() === "")) continue;
    if (!line.startsWith("//@")) {
      aboveTheCode = false;
      continue;
    }
    if (!aboveTheCode || !applied.test(line)) notApplied.push(line);
    if (!aboveTheCode) continue;

    const match = line.match(modeWithFlags);
    const noJIT = /^\/\/@ runNoJIT\b/.test(line);
    if (!match && !noJIT) continue;

    if (noJIT) {
      env["BUN_JSC_useJIT"] = "false";
      continue;
    }
    const [, mode, argsStr] = match!;

    // runFTLNoCJIT implies these flags (from WebKit's run-jsc-stress-tests)
    if (mode === "runFTLNoCJIT") {
      env["BUN_JSC_useFTLJIT"] = "true";
      env["BUN_JSC_useConcurrentJIT"] = "false";
    }

    // Parse explicit flags: "--key=value"
    const flagPattern = new RegExp(flag, "g");
    let flagMatch;
    while ((flagMatch = flagPattern.exec(argsStr)) !== null) {
      env[`BUN_JSC_${flagMatch[1]}`] = flagMatch[2];
    }
  }

  return { env, notApplied };
}

export const parseJSCFlags = (filePath: string) => parseJSCDirectives(filePath).env;
