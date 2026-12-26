// A child reads and writes its standard streams in each way, on a terminal, a pipe, a socket or a file.
import fs from "node:fs";
import readline from "node:readline";
import { begin, int, log, main, nothing, pick, pieces, show, sleep, steps, text, times } from "./kit.js";

const KEYS = [
  "a",
  "word ",
  "é",
  "😀",
  "\r",
  "\n",
  "\x7f",
  "\x1b[A",
  "\x1b[D",
  "\x1b[1;5C",
  "\x01",
  "\x0b",
  "\x17",
  "\t",
];
const planOf = () => [
  pick("terminal", "terminal", "pipe", "socket", "file"),
  pieces(Buffer.from(times(int(30), () => pick(...KEYS)).join("") + "\n!\n")),
];
async function child(seed) {
  begin(seed);
  const [[kind], { stdin, stdout }] = [planOf(), process];
  const note = (label, ...values) => fs.appendFileSync("trace", `${label} ${values.map(x => show(x)).join(" ")}\n`);
  const choose = (table, name = pick(...Object.keys(table))) => (note(">" + name), table[name]);
  const written = x => new Promise(resolve => stdout.write(x, resolve));
  const ACTIONS = {
    state: () =>
      note(
        "state",
        stdin.isTTY,
        stdin.isRaw,
        stdin.readableFlowing,
        stdout.isTTY,
        stdout.columns,
        stdout.getWindowSize?.(),
        stdout.getColorDepth?.(),
      ),
    raw: () => stdin.setRawMode?.(!int(2)),
    flicker: async () => (stdin.resume(), int(2) && kind !== "file" && (await sleep(1)), stdin.pause()),
    hold: () => (stdin.unref?.(), stdin.ref?.()),
    encoding: () => stdin.setEncoding("utf8"),
    listener: () => kind !== "file" && stdin.on("readable", nothing).off("readable", nothing),
    write: () => (times(int(3), () => stdout.write(text())), written(text())),
    cork: () => (stdout.cork(), stdout.write(text()), process.nextTick(() => stdout.uncork()), written("x")),
    print: () => console.log(text(int(200)).toWellFormed()),
    bun: () => Bun.write(Bun.stdout, "b"),
    cursor: () => (readline.cursorTo(stdout, int(9)), stdout.clearLine?.(int(3) - 1), written("c")),
    modes: () => kind === "terminal" && note("modes", `${Bun.spawnSync(["stty", "-g"], { stdin: "inherit" }).stdout}`),
  };
  for (const _ of steps(6)) (await choose(ACTIONS)(), await sleep(0));
  stdin.setRawMode?.(true);
  const [all, done] = [[], Promise.withResolvers()];
  const add = x => (all.push(Buffer.from(x)), Buffer.concat(all).includes("!") && (done.resolve(), true));
  const iterate = async source => {
    for await (const x of source) if (add(x)) break;
  };
  const lines = terminal =>
    readline
      .createInterface({ input: stdin, terminal, crlfDelay: Infinity, escapeCodeTimeout: 9000 })
      .on("line", line => add(line + "|"));
  choose({
    data: () => stdin.on("data", add).resume(),
    pausing: () => stdin.on("data", x => add(x) || (stdin.pause(), setTimeout(() => stdin.resume(), 2))).resume(),
    readable: () =>
      stdin.on("readable", () => {
        for (let x; (x = stdin.read()) !== null;) add(x);
      }),
    iterate: () => iterate(stdin),
    lines: () => lines(false),
    edit: () => lines(true),
    keys: () => (
      readline.emitKeypressEvents(stdin, { escapeCodeTimeout: 9000 }),
      stdin.on("keypress", (_, key) => add(JSON.stringify(key))).resume()
    ),
  })();
  fs.writeFileSync("ready", "");
  await done.promise;
  note("input", `${Buffer.concat(all)}`.split("!")[0]);
  await sleep(3);
  choose({
    exit: () => process.exit(3),
    destroy: () => stdin.destroy(),
    unref: () => stdin.unref?.(),
    pause: () => (stdin.removeAllListeners("readable"), setImmediate(() => stdin.pause())),
  })();
}
async function parent(seed) {
  const [[kind, input], output] = [planOf(), []];
  log(">" + kind, [...steps(6)].length);
  (fs.writeFileSync("trace", ""), fs.rmSync("ready", { force: true }), fs.writeFileSync("input", Buffer.concat(input)));
  const self = [
    process.execPath,
    ...(process.execPath === process.env.PLAIN_BUN ? [process.argv[1]] : []),
    `${seed}`,
    "child",
    process.argv[4] ?? "",
  ];
  const closed = Promise.withResolvers();
  const terminal = { cols: 61, rows: 17, data: (_, x) => output.push(Buffer.from(x)), exit: closed.resolve };
  const script =
    kind === "pipe"
      ? 'cat | "$@" | cat'
      : kind === "file"
        ? '"$@" < input >> output; cat output; : > output'
        : 'exec "$@"';
  const running = Bun.spawn(["sh", "-c", script, "sh", ...self], {
    ...(kind === "terminal" ? { terminal } : { stdin: "pipe", stderr: "ignore" }),
    env: { ...process.env, BUN_STATIC_STATS: undefined },
    timeout: +(process.env.PATIENCE ?? 4000) * 0.8,
    killSignal: 9,
  });
  const printed = kind === "terminal" ? closed.promise.then(() => Buffer.concat(output)) : running.stdout.bytes();
  while (!fs.existsSync("ready") && (running.exitCode ?? running.signalCode) === null) await sleep(2);
  // The last piece has all of the last line, so nothing arrives behind the end.
  const whole = Buffer.concat(input);
  if (kind !== "file")
    for (const x of [...pieces(whole.subarray(0, -3)), whole.subarray(-3)])
      ((running.terminal ?? running.stdin).write(x), running.stdin?.flush(), await sleep(1));
  if (kind === "pipe") running.stdin.end();
  const status = await running.exited;
  for (const line of fs.readFileSync("trace", "utf8").split("\n")) if (line) log(line);
  log(running.signalCode ? "killed" : "status", status, Buffer.from(await printed));
  (running.terminal?.close(), running.stdin?.end());
}
process.argv[3] === "child" ? child(+process.argv[2]) : main(parent);
