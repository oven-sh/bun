// Bun has a copy of the environment, so it does not see what native code does to that of libc.
const { dlopen } = require("bun:ffi");
const { execSync } = require("node:child_process");
const { tmpdir } = require("node:os");

async function after(change) {
  const { symbols } = dlopen("libc.so.6", {
    clearenv: {},
    setenv: { args: ["ptr", "ptr", "i32"] },
    unsetenv: { args: ["ptr"] },
  });
  change(symbols, text => Buffer.from(text + "\0"));
  const script = "echo $PATH,$NO_COLOR,$ADDED";
  console.log(tmpdir(), Bun.which("sh"), `${Bun.spawnSync(["sh", "-c", script]).stdout}${execSync(script)}`);
  using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("served") });
  console.log(await (await fetch(server.url)).text(), process.env.PATH, process.env.NO_COLOR, process.env.ADDED);
}
const CASES = {
  cleared: ({ clearenv }) => clearenv(),
  changed({ setenv, unsetenv }, text) {
    unsetenv(text("PATH"));
    for (const name of ["NO_COLOR", "ADDED", "TMPDIR"]) setenv(text(name), text("/changed"), 1);
  },
};
process.argv[2] ? after(CASES[process.argv[2]]) : console.log(Object.keys(CASES).join());
