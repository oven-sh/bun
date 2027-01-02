// The program wraps a member of which code from the disk needs its own version.
const modules = {
  "fs": require("node:fs"),
  "fs/promises": require("node:fs/promises"),
  "http": require("node:http"),
  "readline": require("node:readline"),
  "diagnostics_channel": require("node:diagnostics_channel"),
};
const [plugin, name, key, form] = process.argv.slice(2);
const original = modules[name][key];
const value = form === "graceful" ? fd => original(fd) : new Proxy(original, {});
if (form === "graceful") Object.defineProperty(value, Symbol.for("graceful-fs.previous"), { value: original });
if (form === "restored") require(plugin)(`require("${name}")`);
Object.defineProperty(modules[name], key, form === "accessor" ? { get: () => value, set() {} } : { value });
if (form === "restored") modules[name][key] = original;

const streamHandle = `require("fs").promises.open("/dev/null")
  .then(fd => require("fs").createReadStream(null, { fd }).toArray())`;
const uses = {
  ReadStream: `Object.getOwnPropertyDescriptor(Object.freeze(m), "ReadStream") && m.ReadStream.name`,
  WriteStream: `process.stdout.write("written\\n")`,
  statSync: `[m.statSync("/").constructor === m.Stats, Object.getPrototypeOf(m.statSync("/")) === m.Stats.prototype]`,
  readdirSync: `m.readdirSync(__dirname, { withFileTypes: true }).some(entry => m.Dirent.prototype.isFile.call(entry))`,
  writeSync: `m.writeSync(1, "written ")`,
  closeSync: `m.closeSync(m.openSync("/dev/null"))`,
  truncateSync: `m.truncateSync.name`,
  promises: streamHandle,
  createReadStream: streamHandle,
  open: streamHandle,
  watchFile: `m.watchFile("/", () => {}), m.unwatchFile("/")`,
  createServer: `const heir = Object.create(m);
    heir.createServer = () => [m.createServer()];
    [heir.createServer().length, typeof Object.getOwnPropertyDescriptor(m, "createServer").value, typeof Object.freeze(m).createServer]`,
  createInterface: `const [input, lines] = [new (require("stream").PassThrough)(), []];
    m.emitKeypressEvents(input);
    const reader = m.createInterface({ input, terminal: true }).on("line", line => lines.push(line));
    input.end("a\\n");
    new Promise(resolve => reader.on("close", () => resolve(lines)))`,
  subscribe: `const f = () => {}; m.subscribe("a", f), m.unsubscribe("a", f)`,
};
Promise.resolve(require(plugin)(`const m = require("${name}"); ${uses[key]}`)).then(console.log);
