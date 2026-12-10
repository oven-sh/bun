import * as Bun from "bun";
import { expectType } from "./utilities";

await Bun.connect({
  data: { arg: "asdf" },
  socket: {
    data(socket) {
      socket.data.arg.toLocaleLowerCase();
    },
    open() {
      console.log("asdf");
    },
  },
  hostname: "adsf",
  port: 324,
});

await Bun.connect({
  data: { arg: "asdf" },
  socket: {
    data(socket) {
      socket.data.arg.toLowerCase();
    },
    open() {
      console.log("asdf");
    },
  },
  hostname: "adsf",
  port: 324,
});

await Bun.connect({
  data: { arg: "asdf" },
  socket: {
    data(socket) {
      socket.data.arg.toLowerCase();
    },
    open() {
      console.log("asdf");
    },
  },
  unix: "asdf",
});

await Bun.connect({
  data: { arg: "asdf" },
  socket: {
    data(socket) {
      socket.data.arg.toLowerCase();
    },
    open() {
      console.log("asdf");
    },
  },
  unix: "asdf",
});

Bun.listen({
  data: { arg: "asdf" },
  socket: {
    data(socket) {
      socket.data.arg.toLowerCase();
    },
    open() {
      console.log("asdf");
    },
  },
  hostname: "adsf",
  port: 324,
});

Bun.listen({
  socket: {
    data() {},
  },
  hostname: "::",
  port: 0,
  reusePort: true,
  ipv6Only: true,
  allowHalfOpen: true,
});

Bun.listen({
  data: { arg: "asdf" },
  socket: {
    data(socket) {
      socket.data.arg.toLowerCase();
    },
    open() {
      console.log("asdf");
    },
  },
  hostname: "adsf",
  port: 324,
  tls: {
    certFile: "asdf",
    keyFile: "adsf",
  },
});

Bun.listen({
  data: { arg: "asdf" },
  socket: {
    data(socket) {
      socket.data.arg.toLowerCase();
    },
    open() {
      console.log("asdf");
    },
  },
  hostname: "adsf",
  port: 324,
  tls: {
    cert: "asdf",
    key: Bun.file("adsf"),
    ca: Buffer.from("asdf"),
    crl: ["asdf", Buffer.from("asdf"), new Uint8Array(1), Bun.file("asdf")],
  },
});

Bun.listen({
  data: { arg: "asdf" },
  socket: {
    data(socket) {
      socket.data.arg.toLowerCase();
    },
    open() {
      console.log("asdf");
    },
  },
  unix: "asdf",
});

const listener = Bun.listen({
  data: { arg: "asdf" },
  socket: {
    data(socket) {
      socket.data.arg.toLowerCase();
    },
    open() {
      console.log("asdf");
    },
  },
  unix: "asdf",
});

listener.data.arg = "asdf";
// @ts-expect-error arg is string
listener.data.arg = 234;

// listener.reload({
//   data: {arg: 'asdf'},
// });

listener.reload({
  socket: {
    open() {},
    // ...listener.
  },
});

// Test Socket.reload() type signature (issue #26290)
// The socket instance's reload() method should also accept { socket: handler }
await Bun.connect({
  data: { arg: "asdf" },
  socket: {
    open(socket) {
      // Socket.reload() should accept { socket: handler }, not handler directly
      socket.reload({
        socket: {
          open() {},
          data() {},
        },
      });
    },
    data() {},
  },
  hostname: "localhost",
  port: 1,
});

// Bun.connect() accepts an already-connected file descriptor (issue #48846)
declare const connectedFd: number;
const fdOptions: Bun.FdSocketOptions = {
  fd: connectedFd,
  socket: {
    data() {},
  },
};
expectType(await Bun.connect(fdOptions)).is<Bun.Socket<undefined>>();

expectType(
  await Bun.connect({
    fd: connectedFd,
    data: { arg: "asdf" },
    socket: {
      data(socket) {
        socket.data.arg.toLowerCase();
      },
    },
  }),
).is<Bun.Socket<{ arg: string }>>();

// The Unix overload stays last, so `Parameters<typeof Bun.connect>` is what it was.
expectType<Parameters<typeof Bun.connect>[0]>().is<Bun.UnixSocketOptions<unknown>>();

// All three overloads, in order. An editor completes an unfinished call from the first one.
type ConnectOverloads = typeof Bun.connect extends {
  (options: infer A): unknown;
  (options: infer B): unknown;
  (options: infer C): unknown;
}
  ? [A, B, C]
  : never;
expectType<ConnectOverloads>().is<
  [Bun.TCPSocketConnectOptions<unknown>, Bun.FdSocketOptions<unknown>, Bun.UnixSocketOptions<unknown>]
>();
