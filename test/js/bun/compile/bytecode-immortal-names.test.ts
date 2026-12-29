import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";

// Workers that run the same code would otherwise all write the reference counts of the same atoms.
test("a name that a VM decodes from the bytecode of an executable is immortal", async () => {
  using dir = tempDir("bytecode-immortal-names", {
    "app.js": `
      import { isImmortalName } from "bun:internal-for-testing";
      import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
      import { once } from "node:events";

      // Each function is decoded at its first call.
      const functions = [
        object => object.onlyAnIdentifier,
        object => object.aConstantFirst,
        object => object.anAtomAtRunTimeFirst,
        object => object.aConstantUsedAsKeyFirst,
        () => "aConstantFirst",
        () => "aConstantUsedAsKeyFirst",
        object => object.neverDecoded,
      ];

      if (isMainThread) {
        const names = process.argv.slice(2);
        const held = { [names[2]]: 0 };
        console.log(JSON.stringify(names.filter(isImmortalName)));
        for (let i = 0; i < 2; i++) {
          const worker = new Worker(new URL(import.meta.url), { workerData: names });
          const [[message]] = await Promise.all([once(worker, "message"), once(worker, "exit")]);
          console.log(JSON.stringify(message), JSON.stringify(names.filter(isImmortalName)));
        }
        console.log(JSON.stringify(held));
      } else {
        const [readIdentifier, readConstant, readAtom, readKey, constant, key] = functions;
        const readers = [readIdentifier, readConstant, readAtom, readKey];
        const text = constant();
        const keyed = { [key()]: 0 };
        for (const read of readers) read(keyed);
        const object = Object.fromEntries(workerData.map((name, i) => [name, i]));
        parentPort.postMessage([text, ...readers.map(read => read(object))]);
      }
    `,
  });
  await using build = Bun.spawn({
    cmd: [bunExe(), "build", "--compile", "--bytecode", "--format=esm", "--outfile", "app", "app.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [buildOut, buildErr, buildCode] = await Promise.all([build.stdout.text(), build.stderr.text(), build.exited]);
  expect(buildCode, buildOut + buildErr).toBe(0);

  const decoded = ["onlyAnIdentifier", "aConstantFirst", "anAtomAtRunTimeFirst", "aConstantUsedAsKeyFirst"];
  await using proc = Bun.spawn({
    cmd: [join(String(dir), "app" + (isWindows ? ".exe" : "")), ...decoded, "neverDecoded", "notInTheExecutable"],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const afterWorker = `["aConstantFirst",0,1,2,3] ${JSON.stringify(decoded)}`;
  expect({ lines: stdout.trim().split("\n"), stderr, exitCode }).toEqual({
    lines: ["[]", afterWorker, afterWorker, `{"anAtomAtRunTimeFirst":0}`],
    stderr: "",
    exitCode: 0,
  });
}, 60_000);
