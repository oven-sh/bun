import { dlopen } from "bun:ffi";
import { mkfifo } from "mkfifo";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import { join } from "node:path";

const { O_NONBLOCK, O_RDONLY, O_WRONLY } = fs.constants;

/** Makes a FIFO in `dir` and opens both ends, non-blocking. */
export function openFifo(dir: string) {
  const path = join(dir, "fifo");
  mkfifo(path);
  const reader = fs.openSync(path, O_RDONLY | O_NONBLOCK);
  const writer = fs.openSync(path, O_WRONLY | O_NONBLOCK);
  const open = new Set([reader, writer]);
  const close = (fd: number) => void (open.delete(fd) && fs.closeSync(fd));
  return { path, reader, writer, close, [Symbol.dispose]: () => [...open].forEach(close) };
}

/** Resolves to the writing end once somebody opens the FIFO to read it, who then gets nothing until it is written or closed. */
export async function untilOpenedForReading(path: string) {
  const end = Date.now() + 30_000;
  for (;;) {
    try {
      return fs.openSync(path, O_WRONLY | O_NONBLOCK);
    } catch (e: any) {
      if (e.code !== "ENXIO" || Date.now() > end) throw e;
      await Bun.sleep(1);
    }
  }
}

/** On macOS a read() that blocks can miss that the last writer has closed, also in Node.js. It sees the next one. */
async function untilClosedByReader(path: string) {
  const end = Date.now() + 30_000;
  while (Date.now() < end) {
    await Bun.sleep(1);
    try {
      fs.closeSync(fs.openSync(path, O_WRONLY | O_NONBLOCK));
    } catch (e: any) {
      if (e.code !== "ENXIO") throw e;
      return;
    }
  }
  throw new Error(`${path} is still open`);
}

/** FIFOs in `dir`, or named pipes on Windows. `untilOpened()` resolves to a function that lets all readers finish. */
export async function silentPipes(dir: string, names: string[]) {
  if (process.platform !== "win32") {
    const paths = names.map(name => join(dir, name));
    for (const path of paths) (fs.rmSync(path, { force: true }), mkfifo(path));
    const untilOpened = async () => {
      const writers = await Promise.all(paths.map(untilOpenedForReading));
      return async (text: string) => {
        writers.forEach(fd => (fs.writeSync(fd, text), fs.closeSync(fd)));
        await Promise.all(paths.map(untilClosedByReader));
      };
    };
    return { paths, untilOpened };
  }
  const paths = names.map(name => `\\\\.\\pipe\\bun-test-${process.pid}-${name}`);
  const servers = paths.map(path => net.createServer().listen(path));
  const connections = Promise.all(servers.map(server => once(server, "connection")));
  await Promise.all(servers.map(server => once(server, "listening")));
  const untilOpened = async () => {
    const writers = await connections;
    return async (text: string) => writers.forEach(([socket], i) => (socket.end(text), servers[i].close()));
  };
  return { paths, untilOpened };
}

function untilEAGAIN(step: () => number) {
  let total = 0;
  try {
    for (let n; (n = step());) total += n;
  } catch (e: any) {
    if (e.code !== "EAGAIN") throw e;
  }
  return total;
}

/** Writes until the pipe is full. Returns how much that was. */
export function fill(writer: number) {
  const page = Buffer.alloc(4096, "x");
  return untilEAGAIN(() => fs.writeSync(writer, page));
}

/** Reads until the pipe is empty. Returns how much that was. */
export function drain(reader: number) {
  const buffer = Buffer.alloc(65536);
  return untilEAGAIN(() => fs.readSync(reader, buffer));
}

/** Linux: resolves when this process has asked epoll to tell it when `fd` is readable or writable. */
export async function untilWatched(fd: number) {
  const inode = fs.fstatSync(fd).ino;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    for (const name of fs.readdirSync("/proc/self/fdinfo")) {
      let info = "";
      try {
        info = fs.readFileSync("/proc/self/fdinfo/" + name, "utf8");
      } catch {}
      for (const [, events, ino] of info.matchAll(/^tfd:.* events:\s*([0-9a-f]+) .* ino:([0-9a-f]+)/gm)) {
        // EPOLLIN | EPOLLOUT: a one-shot entry that has fired has neither.
        if (parseInt(ino, 16) === inode && parseInt(events, 16) & 0b101) return;
      }
    }
    await Bun.sleep(1);
  }
  throw new Error(`nothing waits for fd ${fd}`);
}

/** macOS: resolves when a kqueue of this process has `count` entries. */
export async function untilKqueueHas(count: number) {
  // Private to xnu. Without a buffer the call returns the number of entries.
  const PROC_PIDFDKQUEUE_EXTINFO = 9;
  const { proc_pidfdinfo } = dlopen("libc.dylib", {
    proc_pidfdinfo: { args: ["i32", "i32", "i32", "ptr", "i32"], returns: "i32" },
  }).symbols;
  const entries = (fd: string) => proc_pidfdinfo(process.pid, Number(fd), PROC_PIDFDKQUEUE_EXTINFO, null, 0);
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (fs.readdirSync("/dev/fd").some(fd => entries(fd) >= count)) return;
    await Bun.sleep(1);
  }
  throw new Error(`no kqueue has ${count} entries`);
}
