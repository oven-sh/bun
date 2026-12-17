// A child that drops the listeners of process.stdin and destroys it after one line reads the next line when it resumes process.stdin in a later turn, and ends while its writer is still open.
// The child is this program again.
if (process.argv.length > 2) {
  const stdin = process.stdin;
  stdin.once("data", chunk => {
    console.log("first " + String(chunk).trim());
    stdin.removeAllListeners();
    stdin.destroy();
    setImmediate(() => {
      stdin.once("data", chunk => {
        console.log("second " + String(chunk).trim());
        stdin.pause();
      });
      stdin.resume();
      console.log("again " + stdin.destroyed);
    });
  });
  console.log("ready");
} else {
  const child = Bun.spawn([process.execPath, process.argv[1], "child"], { stdin: "pipe", stdout: "pipe" });
  const decoder = new TextDecoder();
  let text = "";
  // A child that waits for the end of its input is ended after a while, and what is printed says so.
  const patience = setTimeout(() => {
    text += "the child waited for the end of its input\n";
    child.stdin.end();
  }, 30_000);
  const lines = [
    ["ready\n", "one\n"],
    ["again false\n", "two\n"],
  ];
  for await (const bytes of child.stdout) {
    text += decoder.decode(bytes, { stream: true });
    // Each line is typed behind the whole line of the child that asks for it.
    while (lines.length > 0 && text.includes(lines[0][0])) {
      child.stdin.write(lines.shift()[1]);
      child.stdin.flush();
    }
  }
  clearTimeout(patience);
  console.log(JSON.stringify(text), await child.exited);
  child.stdin.end();
}
