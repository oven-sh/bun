import * as Bun from "bun";
import type { FdSocketOptions } from "bun";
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

// Bun.connect() with FdSocketOptions (issue #48846)
{
  const fd = 3;

  const options: FdSocketOptions = {
    fd,
    socket: {
      data(_socket, _data) {},
    },
  };
  expectType(Bun.connect(options)).is<Promise<Bun.Socket<undefined>>>();

  const defaultSocket = await Bun.connect({
    fd,
    socket: {
      data(_socket, _data) {},
    },
  });
  expectType(defaultSocket).is<Bun.Socket<undefined>>();
  expectType(defaultSocket.data).is<undefined>();

  const typedSocket = await Bun.connect({
    fd,
    data: { arg: "asdf" },
    tls: true,
    allowHalfOpen: true,
    socket: {
      data(socket) {
        socket.data.arg.toLowerCase();
      },
      open() {},
    },
  });
  expectType(typedSocket).is<Bun.Socket<{ arg: string }>>();
  typedSocket.data.arg = "qwer";
  // @ts-expect-error arg is string
  typedSocket.data.arg = 234;

  const explicitOptions: Bun.FdSocketOptions<{ arg: string }> = {
    fd,
    data: { arg: "asdf" },
    tls: { rejectUnauthorized: false },
    socket: {
      data(socket) {
        socket.data.arg.toLowerCase();
      },
    },
  };
  expectType(Bun.connect(explicitOptions)).is<Promise<Bun.Socket<{ arg: string }>>>();

  const explicitGenericSocket = await Bun.connect<{ arg: string }>({
    fd,
    data: { arg: "asdf" },
    tls: false,
    socket: {
      data(socket) {
        socket.data.arg.toLowerCase();
      },
    },
  });
  expectType(explicitGenericSocket).is<Bun.Socket<{ arg: string }>>();

  // @ts-expect-error fd must be a number
  Bun.connect({ fd: "3", socket: { data() {} } });

  // @ts-expect-error socket handler is required
  Bun.connect({ fd });
}
