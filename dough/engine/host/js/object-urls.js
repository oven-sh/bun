"use strict";
// The blobs behind `blob:` URLs. All threads know the same.
const NAME = "\0object URLs";
const LARGE = 65536;
const known = new Map();
let station;

const messages = () => require("internal/messages");
const isParts = it => Array.isArray(it);
const keyOf = url => (url.startsWith("blob:") ? url.toLowerCase() : "");

/** Many bytes are not copied for each thread. */
function toSend(url) {
  const it = known.get(url);
  if (isParts(it) || it.size < LARGE || binding.net().placeOf(it) !== undefined) return [url, it];
  const shared = new Uint8Array(new SharedArrayBuffer(it.size));
  shared.set(binding.net().contents(it));
  known.set(url, [shared, it.type, it instanceof File ? it.name : undefined, it.lastModified]);
  return toSend(url);
}

function learn([url, it]) {
  if (it === undefined) known.delete(url);
  else known.set(url, it);
}

function catchUp() {
  for (let news; station !== undefined && (news = messages().take(station)); ) learn(news.data);
}

function copyOf(it) {
  if (!isParts(it)) return binding.net().copyOfBlob(it);
  const [bytes, type, name, lastModified] = it;
  return copyOf(name === undefined ? new Blob([bytes], { __proto__: null, type }) : new File([bytes], name, { __proto__: null, type, lastModified }));
}

exports.create = function (blob) {
  const url = "blob:" + binding.uuid(4);
  catchUp();
  known.set(url, copyOf(blob));
  if (station !== undefined) messages().send(station, 0, toSend(url));
  return url;
};

exports.revoke = function (url) {
  catchUp();
  if (known.delete(keyOf(url)) && station !== undefined) messages().send(station, 0, [keyOf(url)]);
};

exports.resolve = function (url) {
  catchUp();
  const it = known.get(keyOf(url));
  return it && copyOf(it);
};

exports.has = url => (catchUp(), known.has(keyOf(url)));

exports.textOf = function (url) {
  catchUp();
  const it = known.get(keyOf(url));
  const bytes = isParts(it) ? it[0] : binding.net().contents(it);
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString();
};

const BY_TYPE = [["javascript-jsx", ".jsx"], ["typescript-jsx", ".tsx"], ["javascript", ".mjs"], ["typescript", ".ts"], ["json5", ".json5"], ["jsonc", ".jsonc"], ["json", ".json"], ["geo+json", ".json"]];

/** From `Blob::get_loader` and `Loader::from_mime_type` */
exports.nameToGoBy = function (url) {
  catchUp();
  const it = known.get(keyOf(url));
  if (it === undefined) return "";
  const [type, name] = isParts(it) ? [it[1], it[2]] : [it.type, it.name];
  if (name !== undefined) return name;
  if (type === "application/javascript" || type === "text/jsx") return "";
  if (type.startsWith("text/")) return /^text\/(css|html|javascript|plain)(;|$)/.test(type) ? "" : "it.txt";
  return "it" + (BY_TYPE.find(([start]) => type.startsWith("application/" + start))?.[1] ?? "");
};

/** The port, which has to be transferred, gets what happens before the worker listens. */
exports.forWorker = function () {
  station ??= binding.newStation(NAME);
  const port = messages().portOf(binding.newInbox(NAME));
  catchUp();
  return { port, all: Array.from(known.keys(), toSend) };
};

exports.join = function ({ port, all }) {
  station = binding.newStation(NAME);
  all.forEach(learn);
  for (let news; (news = messages().receiveMessageOnPort(port)); ) learn(news.message);
  port.close();
};
