"use strict";
// The jobs of `Bun.cron` that the system runs, from runtime/api/cron_os.rs and cron/crontab.rs
const fs = require("fs");
const { constants, tmpdir } = require("os");
const { resolve } = require("internal/paths");
const { spawn } = require("internal/spawn");

function start(argument, stdout) {
  const found = binding.which("crontab", { PATH: binding.variableAtFirst("PATH") ?? "/usr/bin:/bin" });
  if (!found) throw new Error("crontab not found in PATH");
  try {
    return spawn({ cmd: [found, argument], stdio: ["ignore", stdout, "ignore"] });
  } catch (e) {
    throw new Error(`Failed to spawn process: ${e.code}`);
  }
}

const endOf = child =>
  child.exited.catch(e => {
    throw new Error(`Failed to wait for the process: ${e.code}`);
  });

function expectSuccess({ exitCode, signalCode }, tolerated) {
  if (signalCode) throw new Error(`Process killed by signal ${constants.signals[signalCode]}`);
  if (exitCode !== 0 && exitCode !== tolerated) throw new Error(`Process exited with code ${exitCode}`);
}

/** Without empty lines, the marker and the line after it */
function withoutEntry(table, marker) {
  const lines = table.split("\n");
  let kept = "";
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].replace(/^[ \t]+|[ \t]+$/g, "") === marker) i++;
    else if (lines[i] !== "") kept += lines[i] + "\n";
  }
  return kept;
}

function writeTemporary(suffix, bytes) {
  const path = resolve(tmpdir(), `.${require("crypto").randomBytes(8).toString("hex")}.${suffix}`);
  let fd;
  try {
    fd = fs.openSync(path, "wx", 0o600);
  } catch {
    throw new Error("Failed to create temp file");
  }
  try {
    fs.writeFileSync(fd, bytes);
    return path;
  } catch {
    fs.rmSync(path, { __proto__: null, force: true });
    throw new Error("Failed to write temp file");
  } finally {
    fs.closeSync(fd);
  }
}

/** Puts `line`, if there is one, in place of the entry that has that title. */
exports.install = async function (title, line) {
  const marker = `# bun-cron: ${title}`;
  const list = start("-l", "pipe");
  const [output] = await Promise.all([list.stdout.bytes().catch(e => e), endOf(list)]);
  if (output instanceof Error) throw new Error(`Failed to read process output: ${output.code}`);
  expectSuccess(list, 1);
  const kept = Buffer.from(withoutEntry(Buffer.from(output).latin1Slice(), marker), "latin1");
  const added = Buffer.from(line === undefined ? "" : `${marker}\n${line}\n`);
  const path = writeTemporary(line === undefined ? "bun-cron-rm-tmp" : "bun-cron-tmp", Buffer.concat([kept, added]));
  try {
    const write = start(path, "ignore");
    await endOf(write);
    expectSuccess(write, 0);
  } finally {
    fs.rmSync(path, { __proto__: null, force: true });
  }
};
