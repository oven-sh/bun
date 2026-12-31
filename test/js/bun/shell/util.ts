import { isLinux, tempDir } from "harness";
import { join } from "node:path";
import { createTestBuilder } from "./test_builder";

export { createTestBuilder };

declare module "bun" {
  // Define the additional methods
  interface Shell {
    parse: (strings: TemplateStringsArray, ...expressions: any[]) => string; // Define the return type for parse
    lex: (strings: TemplateStringsArray, ...expressions: any[]) => string; // Define the return type for lex
  }
}

const defaultRedirect = {
  __unused: 0,
  append: false,
  stderr: false,
  stdin: false,
  stdout: false,
  duplicate_out: false,
};

export const redirect = (opts?: Partial<typeof defaultRedirect>): typeof defaultRedirect =>
  opts === undefined
    ? defaultRedirect
    : {
        ...defaultRedirect,
        ...opts,
      };

export const sortedShellOutput = (output: string | string[]): string[] =>
  (Array.isArray(output) ? output : output.split("\n").filter(s => s.length > 0)).sort();

/** The command that runs another in a private mount namespace, either as root or in a user namespace. */
export function findUnshare(): string[] | undefined {
  const unshare = isLinux ? Bun.which("unshare") : null;
  if (!unshare) return undefined;
  using probe = tempDir("shell-unshare-probe", { a: {}, b: {} });
  const mounts = 'mount -t tmpfs -o size=1m tmpfs "$1" && mount --bind "$1" "$2"';
  for (const namespaces of ["-Urm", "-m"]) {
    const cmd = [unshare, namespaces, "--propagation", "private"];
    const { exitCode } = Bun.spawnSync({
      cmd: [...cmd, "sh", "-c", mounts, "sh", join(String(probe), "a"), join(String(probe), "b")],
      stdout: "ignore",
      stderr: "ignore",
    });
    if (exitCode === 0) return cmd;
  }
  return undefined;
}
