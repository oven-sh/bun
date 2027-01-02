// What the engine has done with the copy of a file still shows after a collection.
import { utimesSync, writeFileSync } from "node:fs";
import { collect } from "./collect.mjs";

function change(text) {
  writeFileSync("file", text);
  utimesSync("file", text.length, text.length);
}
const late = [];
const USES = {
  type: file => file.type,
  name: file => file.name,
  rename: file => (file.name = "other"),
  unname: file => (file.name = null),
  time: file => file.lastModified,
  print: file => Bun.inspect(file),
  stream: file => file.stream(),
  body: file => new Response(file),
  entry: file => new FormData().set("a", file, "other"),
  slice: file => file.slice(1),
  timeOfSlice: file => file.slice(1).lastModified,
  // These share what they will see with a file of which nothing has been seen yet.
  lateTimeOfSlice: file => late.push(file.slice(1)),
  lateTimeOfFile: file => late.push(new File([file], "other").slice(1)),
};

change("first");
const cases = Object.entries(USES).map(([name, use]) => ({ name, use, file: Bun.file("file") }));
for (const { use, file } of cases) use(file);
await collect();
for (const blob of late) blob.lastModified;
late.length = 0;
await collect();
change("the second");
for (const { name, file } of cases) console.log(name, file.name, file.type, file.lastModified, file.slice(-1).size);
