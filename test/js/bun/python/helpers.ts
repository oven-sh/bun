import { afterAll } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

const installation = tempDir("python-installation", {});
afterAll(() => installation[Symbol.dispose]());

export const env = {
  ...bunEnv,
  BUN_INSTALL: String(installation),
  XDG_CACHE_HOME: String(installation),
  PYTHONPATH: undefined,
  VIRTUAL_ENV: undefined,
  PYTHONHASHSEED: "0",
};

export async function run(cmd: string[], cwd: string, more: Record<string, string> = {}, input = "") {
  await using proc = Bun.spawn({
    cmd,
    cwd,
    env: { ...env, ...more },
    stdin: Buffer.from(input),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

export async function runFiles(files: Record<string, string>) {
  using dir = tempDir("python", files);
  return await run([bunExe(), Object.keys(files)[0]], String(dir));
}
