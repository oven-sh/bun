// A program that asks `process` for node:tls finds the class of sockets over any stream, as http2-wrapper does.
const { PassThrough } = require("node:stream");
const { TLSSocket } = process.getBuiltinModule("node:tls");

const secure = new TLSSocket(new PassThrough());
const JSStreamSocket = secure._handle._parentWrap.constructor;
secure.destroy();
console.log(JSStreamSocket.name);
new JSStreamSocket(new PassThrough()).on("data", chunk => console.log(String(chunk))).end("echo");
