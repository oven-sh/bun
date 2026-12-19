import { bunEnv, dockerExe } from "harness";
import { join } from "node:path";

const shownLines = 40;
/** CI ends a test like this after 60 seconds. */
const showAfterSeconds = 50;

/**
 * Builds the image of `dockerhub/<name>`. CI shows only the first 50 lines of what a failed test prints, so this prints
 * the steps that have not ended and the last lines of Docker's output, each with the second at which it came, and only
 * if the build fails or takes long.
 */
export async function buildImage(name: string, ...flags: string[]) {
  const startedAt = performance.now();
  const seconds = () => ((performance.now() - startedAt) / 1000).toFixed(1).padStart(5);
  const lines: string[] = [];
  const steps = new Map<string, string>();
  const add = (line: string) => {
    if (!line.trim()) return;
    line = line.slice(0, 200);
    lines.push(`${seconds()} ${line}`);
    const [, step, text] = /^(#\d+) (.*)/.exec(line) ?? [];
    if (!step) return;
    if (/^(DONE|CACHED|CANCELED)\b/.test(text)) steps.delete(step);
    else if (text.startsWith("[")) steps.set(step, `${step} ${text} (since ${seconds().trim()} s)`);
  };
  const show = (what: string) => {
    const running = [...steps.values()].join(", ") || "no step";
    const title = `docker build of ${name} ${what} at ${seconds().trim()} s in ${running}`;
    console.error([title, ...lines.slice(-shownLines)].join("\n"));
  };

  await using build = Bun.spawn({
    cmd: [dockerExe()!, "build", "--progress=plain", "--no-cache", "--rm", ...flags, "."],
    stdio: ["ignore", "pipe", "pipe"],
    cwd: join(import.meta.dir, "..", "..", "dockerhub", name),
    env: bunEnv,
  });
  const read = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder();
    let rest = "";
    for await (const chunk of stream) {
      const complete = (rest + decoder.decode(chunk, { stream: true })).split("\n");
      rest = complete.pop()!;
      complete.forEach(add);
    }
    add(rest);
  };
  const timer = setTimeout(show, showAfterSeconds * 1000, "is still running");
  try {
    await Promise.all([read(build.stdout), read(build.stderr), build.exited]);
  } finally {
    clearTimeout(timer);
  }
  const { exitCode, signalCode } = build;
  if (exitCode !== 0) show(`ended with ${signalCode ?? `exit code ${exitCode}`}`);
  return { exitCode, signalCode };
}
