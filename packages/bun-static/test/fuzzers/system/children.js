// Child processes. They only run the commands below.

import cp from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import {
  bytes,
  call,
  chance,
  data,
  encoding,
  hide,
  int,
  isWild,
  log,
  main,
  nothing,
  odd,
  one,
  pick,
  pieces,
  rarely,
  size,
  sleep,
  some,
  steps,
  text,
  times,
  view,
  wait,
} from "./kit.js";

hide(process.cwd(), "<cwd>");
mkdirSync("d");
writeFileSync("plain", "echo plain");
writeFileSync("bare", "echo bare", { mode: 0o755 });
writeFileSync("d/tool", "#!/bin/sh\necho tool $0", { mode: 0o755 });
// Each reads all of its input first, so that no write races with its end.
const script = () =>
  [
    pick("cat", "cat >/dev/null", "wc -c", "cat >&2"),
    ...times(int(3), () =>
      pick(
        "echo out",
        "echo err >&2",
        `head -c ${size()} /dev/zero`,
        'printf "[%s]" "$0" "$@"',
        "ls -d d tool 2>/dev/null",
        "env | grep -a ^X",
        "printf '\\343\\201'; printf '\\202\\377'",
        "ls /proc/self/fd",
        "grep -E '^Sig(Blk|Ign)' /proc/self/status",
        "readlink /proc/self/fd/0 | cut -c1-4",
        "exec >&-",
      ),
    ),
    rarely("", "exit 3", "exit 255", "kill -TERM $$", "kill -KILL $$", "kill -40 $$"),
  ].join("\n");
const command = () =>
  rarely(
    ["sh", "-c", script(), ...times(int(3), () => odd(text(int(6)).replaceAll("\0", ""), "a\0b", 5, null))],
    ["nope"],
    ["./plain"],
    ["./d"],
    ["./plain/x"],
    ["tool"],
    ["./tool"],
    ["./bare"],
    ["x".repeat(5000)],
    ["echo", "y".repeat(200000)],
  );
const environment = () => ({
  ...(chance(0.8) && { PATH: pick("/usr/bin:/bin", "/usr/bin:/bin:d", ":/bin:/usr/bin") }),
  ...some({ XA: text(3).replaceAll("\0", ""), XB: pick(5, undefined, null, "", true), "XC=D": "e" }),
});
const common = () => ({
  ...(chance(0.3) && { cwd: rarely("d", "nope", "plain", "", "d/") }),
  ...(chance(0.3) && { env: environment() }),
  ...some({ argv0: "other", detached: true, windowsHide: true }, 0.1),
});
const resultOf = r =>
  r && [
    r.status ?? r.exitCode,
    r.signal ?? r.signalCode,
    r.stdout,
    r.stderr,
    r.error,
    r.success,
    r.exitedDueToTimeout,
    r.exitedDueToMaxBuffer,
    Object.keys(r).join(),
  ];
function observe(child, drive) {
  return new Promise(resolve => {
    const [seen, out] = [[], [[], [], [], []]];
    for (const event of ["spawn", "error", "exit"]) child.on(event, (...args) => seen.push([event, ...args]));
    child.stdio?.forEach((s, k) => (s?.on("error", nothing), k && s?.on("data", b => out[k].push(b))));
    child.on("close", (...args) =>
      resolve([
        seen,
        args,
        out.map(list => Buffer.concat(list)),
        child.exitCode,
        child.signalCode,
        child.killed,
        child.kill(),
      ]),
    );
    drive(child);
  });
}
const signalName = () => odd(pick("SIGTERM", "SIGKILL", 9, "SIGINT", undefined), "sigterm", "SIGNOPE", 99);
const ACTIONS = {
  sync: ([file, ...args] = command()) =>
    call("spawnSync", (...a) => resultOf(cp.spawnSync(...a)), file, args, {
      ...common(),
      ...some({ encoding: encoding(), ...(file === "sh" && { input: data() }) }),
      stdio: pick(undefined, "ignore", ["pipe", "pipe", "ignore"], ["ignore", "pipe", "pipe", "pipe"]),
      maxBuffer: 1e8,
    }),
  exec: () =>
    call("execSync", (...a) => cp.execSync(...a), script(), {
      ...common(),
      stdio: "pipe",
      ...some({ input: data(), encoding: encoding(), shell: "/bin/bash" }),
      maxBuffer: 1e8,
    }),
  file: ([file, ...args] = command()) =>
    wait(
      "execFile",
      (...a) =>
        new Promise(resolve =>
          cp
            .execFile(...a, (...results) => resolve(results))
            .stdin?.on("error", nothing)
            .end(),
        ),
      file,
      args,
      { ...common(), ...some({ encoding: encoding() }) },
    ),
  spawn: ([file, ...args] = command()) =>
    wait(
      "spawn",
      (list, ...a) => observe(cp.spawn(...a), c => (list.forEach(b => c.stdin?.write(b)), c.stdin?.end())),
      pieces(bytes()),
      file,
      args,
      { ...common(), stdio: times(pick(3, 3, 4, 1), () => pick("pipe", "pipe", "ignore", null, "overlapped")) },
    ),
  chain: () =>
    wait(
      "chain",
      (input, isDirect) => {
        const a = cp.spawn("cat");
        const b = cp.spawn("cksum", { stdio: [isDirect ? a.stdout : "pipe"] });
        return observe(b, () => (isDirect || a.stdout.pipe(b.stdin), a.stdin.end(input)));
      },
      bytes(),
      false,
    ),
  stop: (abort = new AbortController()) =>
    wait(
      "stop",
      (how, killSignal) => (
        how === "early" && abort.abort(),
        observe(
          cp.spawn("sleep", ["1"], { killSignal, signal: abort.signal, timeout: how === "timeout" ? 5 : 0 }),
          c => (how === "kill" ? log("kill", c.kill(0), c.kill(killSignal)) : how === "abort" && abort.abort("why")),
        )
      ),
      pick("kill", "abort", "early", "timeout"),
      signalName(),
    ),
  limit: () =>
    call(
      "limit",
      (isLoud, killSignal) =>
        (r => [r.status, r.signal, r.error])(
          cp.spawnSync("sh", ["-c", "head -c 99 /dev/zero; exec sleep 1"], {
            killSignal,
            ...(isLoud ? { maxBuffer: 9 } : { timeout: 20 }),
          }),
        ),
      chance(0.5),
      signalName(),
    ),
  async toFile(fd = openSync("out", pick("w", "w+"))) {
    await wait("to a file", s => observe(cp.spawn("sh", ["-c", s], { stdio: ["ignore", fd, fd] }), nothing), script());
    (closeSync(fd), log("file", readFileSync("out")));
  },
  bunSync: () =>
    call("Bun.spawnSync", (...a) => resultOf(Bun.spawnSync(...a)), command(), {
      ...common(),
      stdin: pick(undefined, null, "ignore", view(), odd(undefined, new Blob([text()]), Bun.file("plain"), "pipe")),
      stdout: pick(undefined, "pipe", "ignore"),
      stderr: pick("pipe", "ignore"),
    }),
  bun: () =>
    wait(
      "Bun.spawn",
      async (cmd, options, list, how) => {
        const p = Bun.spawn({ cmd, ...options });
        const read = async s =>
          typeof s !== "object" || !s
            ? s
            : how === 0
              ? s.text()
              : how === 1
                ? new Response(s).arrayBuffer()
                : Buffer.concat(await Array.fromAsync(s));
        const results = Promise.all([read(p.stdout), read(p.stderr), p.exited]);
        if (options.stdin === "pipe" && cmd[0] === "sh") {
          for (const b of list) if ((await p.stdin.write(b), how === 1)) await p.stdin.flush();
          await p.stdin.end();
        }
        return [
          await results,
          p.exitCode,
          p.signalCode,
          p.killed,
          typeof p.stdin,
          typeof p.resourceUsage().cpuTime.total,
          p.kill(),
        ];
      },
      command(),
      {
        ...common(),
        stdin: pick("pipe", "pipe", undefined, view()),
        stdout: pick(undefined, "pipe", "ignore"),
        stderr: pick("pipe", "ignore"),
      },
      times(int(3), data),
      int(3),
    ),
  bunStop: (abort = new AbortController()) =>
    wait(
      "Bun.spawn stop",
      async (how, killSignal) => {
        if (how === "early") abort.abort("why");
        const { promise, resolve } = Promise.withResolvers();
        const p = Bun.spawn(["sleep", "1"], {
          killSignal,
          signal: abort.signal,
          timeout: how === "timeout" ? 5 : undefined,
          onExit: (_, ...rest) => resolve(rest),
        });
        how === "kill"
          ? p.kill(killSignal)
          : how === "abort"
            ? abort.abort()
            : how === "dispose" && (await p[Symbol.asyncDispose]());
        return [await p.exited, await promise, p.exitCode, p.signalCode, await p.stdout.text()];
      },
      pick("kill", "abort", "early", "timeout", "dispose"),
      signalName(),
    ),
  late: () =>
    wait(
      "late",
      async (n, how) => {
        const p = Bun.spawn(["head", "-c", `${n}`, "/dev/zero"], { stdin: "pipe" });
        await p.exited;
        await sleep(2);
        return how ? [p.stdin.write("x"), await p.stdin.end()] : (await p.stdout.bytes()).length;
      },
      size(),
      int(2),
    ),
};
main(async () => {
  for (const _ of steps(3)) await one(ACTIONS);
});
