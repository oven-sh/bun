// <kind>: passes a descriptor to each call, with each thing replaced by one that throws, and says whether it's still open then.
// Descriptors 3 and up are sockets that nothing in this process owns.
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

const kind = process.argv[2];
const { Socket } = net;
const { connect } = Socket.prototype;
const directory = fs.mkdtempSync(join(tmpdir(), "passed-descriptor-"));
let nextSocket = 3;
let files = 0;
function open() {
  if (kind === "a socket") return nextSocket++;
  if (kind === "a character device") return fs.openSync("/dev/null", "r+");
  const path = join(directory, `${files++}`);
  if (kind === "a named pipe") execFileSync("mkfifo", [path]);
  else fs.writeFileSync(path, "");
  return fs.openSync(path, "r+");
}
const identity = fd => {
  const { dev, ino } = fs.fstatSync(fd);
  return `${dev}:${ino}`;
};

const calls = {
  "new net.Socket({ fd })": fd => new Socket({ fd, readable: kind === "a socket", writable: true }),
  "net.connect({ fd })": fd => net.connect({ fd, readable: kind === "a socket", writable: true }),
  "spawn()": fd => spawn(process.execPath, ["-e", ""], { stdio: ["ignore", "ignore", "ignore", fd] }),
  "spawn() with an extra pipe": fd =>
    spawn(process.execPath, ["-e", ""], { stdio: ["ignore", "ignore", "ignore", fd, "pipe"] }),
};
const replacements = {
  "nothing": () => {},
  "connect()": () => {
    Socket.prototype.connect = () => {
      throw new Error("refused");
    };
  },
  "net.Socket": () => {
    net.Socket = class {
      constructor() {
        throw new Error("refused");
      }
    };
  },
};

(async () => {
  for (const [call, run] of Object.entries(calls)) {
    for (const [replaced, replace] of Object.entries(replacements)) {
      const fd = open();
      const before = identity(fd);
      let result;
      replace();
      try {
        const made = run(fd);
        result = made instanceof Socket ? "a socket" : "a child";
        if (made instanceof Socket) made.destroy();
        await once(made, "close");
      } catch (error) {
        result = error.code ?? error.message;
      }
      Socket.prototype.connect = connect;
      net.Socket = Socket;
      let state = "closed";
      try {
        // Any thread can have opened another file since, which then has the number of the closed one.
        if (identity(fd) === before) state = "open";
      } catch {}
      console.log(`${call}, replaced: ${replaced}: ${result}, ${state}`);
    }
  }
  fs.rmSync(directory, { recursive: true, force: true });
  process.exit(0);
})();
