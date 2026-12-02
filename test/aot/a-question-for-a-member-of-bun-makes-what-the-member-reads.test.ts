import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const members = Object.getOwnPropertyNames(Bun).filter(name => /^[A-Za-z_$][\w$]*$/.test(name));

const env = { ...bunEnv, NO_COLOR: "1", NAME_IN_ENVIRONMENT: "its value" };

const programs: Record<string, string> = {
  "in, for the shell": `console.log("$" in Bun);`,
  "Reflect.has, for the shell": `console.log(Reflect.has(Bun, "$"));`,
  "Object.hasOwn, for the shell": `console.log(Object.hasOwn(Bun, "$"));`,
  "hasOwnProperty, for the shell": `console.log(Bun.hasOwnProperty("$"));`,
  "in, twice": `console.log("$" in Bun);\nconsole.log("$" in Bun);`,
  "in, for the shell and for the environment": `console.log("$" in Bun, "env" in Bun, "env" in process);`,
  "in, for the environment and for the shell": `console.log("env" in process, "env" in Bun, "$" in Bun);`,
  "in, for the shell, and a read of process.env": `console.log("$" in Bun);\nconsole.log(process.env.NAME_IN_ENVIRONMENT);`,
  "in, for the shell, and a read of Bun.env": `console.log("$" in Bun);\nconsole.log(Bun.env.NAME_IN_ENVIRONMENT);`,
  "in, for the shell, and a read of import.meta.env": `console.log("$" in Bun);\nconsole.log(import.meta.env.NAME_IN_ENVIRONMENT);`,
  "in, for the shell, and a read under names of the command line": [
    'console.log("$" in Bun);',
    "const [shell, environment] = process.argv.slice(2).map(name => Bun[name]);",
    "console.log(typeof shell, (await shell`echo printed`.text()).trim());",
    "console.log(typeof environment, environment.NAME_IN_ENVIRONMENT);",
  ].join("\n"),
  "in, for the shell, and a use of it":
    'console.log("$" in Bun);\nconsole.log((await Bun.$`echo printed`.text()).trim());',
  "in, for the shell, and a use of it under a written key":
    'console.log("$" in Bun);\nconsole.log((await Bun["$"]`echo ${process.env.NAME_IN_ENVIRONMENT}`.text()).trim());',
  "in, for the shell, and a use of it that hands on the environment":
    'console.log("$" in Bun);\nconsole.log((await Bun.$`echo $NAME_IN_ENVIRONMENT`.text()).trim());',
  "in, under names of the command line": `for (const name of process.argv.slice(2)) console.log(name in Bun);`,
  "in, for every member, the last first": members
    .toReversed()
    .map(name => `console.log("${name}", "${name}" in Bun);`)
    .join("\n"),
  "in, for every member": members.map(name => `console.log("${name}", "${name}" in Bun);`).join("\n"),
};

test.concurrent.each(Object.entries(programs))("%s", async (_, text) => {
  using dir = tempDir("aot-question-for-a-member-of-bun", { "program.mjs": `${text}\nconsole.log("end");\n` });
  const directory = String(dir);
  const built = await run(
    [bunExe(), "build", "--compile", "--aot", "program.mjs", "--outfile", "program"],
    directory,
    env,
  );
  expect(built).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "program.mjs", "$", "env"], directory, env),
    run([join(directory, isWindows ? "program.exe" : "program"), "$", "env"], directory, env),
  ]);
  expect(plain.stdout).toEndWith("end\n");
  expect(compiled).toEqual({ stdout: plain.stdout, stderr: plain.stderr, exitCode: 0 });
});
