// The namespaces of built-in modules.
import * as events from "node:events";
import fs, * as files from "node:fs";
import * as os from "node:os";
import path, * as paths from "node:path";
import * as processes from "node:process";
import * as stream from "node:stream";
import { types } from "node:util";
import * as v8 from "node:v8";

for (const space of [events, files, os, paths, processes, stream, v8])
  console.log(
    typeof space,
    Object.keys(space).join(),
    types.isModuleNamespaceObject(space),
    Object.isExtensible(space),
  );
console.log(files === (await import("fs")), paths === (await import("node:path")), files.default === fs);
console.log(Reflect.set(paths, "join", 1), Reflect.set(paths, "other", 1), Reflect.deleteProperty(paths, "sep"));

path.join = (...parts) => `<${paths.join(...parts)}>`;
fs.existsSync = name => `<${files.existsSync(name)}>`;
console.log(path.join("a", "b"), fs.existsSync("/"), processes.cwd() === process.cwd(), os[["E", "OL"].join("")]);
console.log(new stream.PassThrough() instanceof events.EventEmitter, v8.deserialize(v8.serialize(1)));
