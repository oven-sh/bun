import { MessageChannel } from "node:worker_threads";
import "./common.js";

const socket = new WebSocket("ws://127.0.0.1:1/a", { headers: new Headers({ a: "b" }) });
socket.onerror = function failed() {};
console.log(socket, new MessageChannel());
socket.close();
