// The rejections and the messages of a task come before the timeouts and the immediates that it starts.
import { pbkdf2 } from "node:crypto";
import { lookup } from "node:dns";
import { stat } from "node:fs";
import { spin } from "./random.mjs";

const [kind, scene, engineAt, url] = process.argv.slice(2);
const reach = place => void (place === engineAt && new Function("/* bun:jsc */")());
const start = {
  stat: f => stat("/", f),
  thread: f => pbkdf2("a", "b", 2000, 8, "sha1", f),
  lookup: f => lookup("localhost", f),
  file: f => Bun.file("/etc/passwd").text().then(f),
  fetch: f => fetch(url).then(f),
  refused: f => fetch("http://127.0.0.1:1").catch(f),
}[kind];

reach("first");
if (scene === "reported") process.on("unhandledRejection", reason => console.log("unhandled", reason));
start(() => {
  reach("finished");
  const [{ port1, port2 }, first, second] = [new MessageChannel(), new BroadcastChannel(""), new BroadcastChannel("")];
  let promise = scene !== "closed" && Promise.reject("task");
  const closed = new MessageChannel().port1;
  (closed.addEventListener("close", () => void (promise ||= Promise.reject("close"))), closed.close());
  port1.onmessage = () => (console.log("message"), port1.close(), void Promise.reject("message").catch(console.log));
  first.onmessage = () => (console.log("broadcast"), first.close(), second.close(), void promise.catch(console.log));
  (setTimeout(console.log, 1, "timeout"), setImmediate(console.log, "immediate"));
  (port2.postMessage(1), second.postMessage(1), spin());
});
