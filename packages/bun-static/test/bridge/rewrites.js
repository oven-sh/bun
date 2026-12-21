// Files, slices and their streams keep their ends when the engine gets them.
import fs from "node:fs";
import { tmpdir } from "node:os";
import { runAll } from "../storage/changes.mjs";

const directory = fs.mkdtempSync(tmpdir() + "/rewrites-");
process.chdir(directory);
const rewritten = response => new HTMLRewriter().onDocument({ end: end => void end.append("!") }).transform(response);
await runAll(100, ({ blob, stream, body, target }) => ({
  transform: () => rewritten(body()).text(),
  rewrite: () => Bun.write(target(), rewritten(body())),
  rewriteStream: () => blob().write(rewritten(new Response(stream()))),
  cloneBlob: () => structuredClone(blob()).text(),
  streamInEngine: () => Bun.readableStreamToText(structuredClone(blob()).stream()),
  spawn: () => Bun.spawn(["cat"], { stdin: body() }).stdout.text(),
}));
fs.rmSync(directory, { recursive: true });
