// With arguments, it runs those in a terminal and answers their prompts. Otherwise it talks to its parent.

if (process.argv.length > 2) {
  let screen = "";
  const answers = [
    ["name?", () => terminal.write("ac\x1b[Db\r")],
    ["resize?", () => (terminal.resize(50, 9), child.kill("SIGWINCH"))],
    ["key?", () => terminal.write("\x03")],
  ];
  const terminal = new Bun.Terminal({
    cols: 70,
    rows: 20,
    data: (_, bytes) => (screen += Buffer.from(bytes)).includes(answers[0]?.[0] ?? "\0") && answers.shift()[1](),
  });
  const flags = terminal.localFlags;
  const child = Bun.spawn(process.argv.slice(2), { terminal });
  const code = await child.exited;
  while (!code && !screen.includes("bye")) await Bun.sleep(5);
  console.log(code, terminal.localFlags === flags, screen.split("bye")[0]);
  terminal.close();
} else
  process.once("message", async message => {
    process.send([message, process.env.ADDED]);
    console.log(await Bun.stdin.text());
    process.disconnect();
  });
