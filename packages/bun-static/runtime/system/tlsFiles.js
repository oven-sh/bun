// The files that a context of TLS was made from, for when the engine needs one like it.

const { NAMES } = require("./contexts");

const CONTENTS = ["ca", "cert", "key"];
const pathsOf = settings => CONTENTS.map(name => settings[NAMES.indexOf(name + "File")]);
/** Many contexts name the same few files, and share their texts. */
const recentFiles = [];
function filesOf({ settings, stamp }) {
  const paths = pathsOf(settings);
  const key = stamp + paths.join("\0");
  const known = recentFiles.find(it => it.key === key);
  if (known?.isSettled) return known.texts;
  const it = known ?? { key, texts: [] };
  if (!known && recentFiles.unshift(it) > 8) recentFiles.pop();
  it.isSettled = true;
  const texts = paths.map(path => textOfFile(path, it));
  return texts.every((text, n) => text === it.texts[n]) ? it.texts : (it.texts = texts);
}
/** Of a large file, only this and its stamp are kept. Its text would put off the collection of contexts. */
const UNREAD = "\0";
function textOfFile(path, entry) {
  // A pipe can only be read once.
  const status = path && $sys.fileCall("stat", path, "", true);
  if (!status || status.pop() || (status[2] & 0o170000) !== 0o100000) return;
  if (status[7] > 16384) return UNREAD + [0, 1, 7, 14, 15].map(n => status[n]);
  const reply = $sys.fileCall("readFile", path, "latin1", 0, 0, 0, 0);
  const text = !reply.pop() && typeof reply[0] === "string" ? reply[0] : undefined;
  // A file may change faster than its time does.
  if (entry && (!text || Date.now() / 1000 - status[14] < 3)) entry.isSettled = false;
  return text;
}
/** A file with one has to be passed as a file. */
const UNUSUAL_BLOCK = /-----BEGIN (?!(CERTIFICATE|[A-Z ]*PRIVATE KEY)-----)/;
/** With the text that each file had, in the place of one that has changed since. */
function withFirstFiles(options, settings, files) {
  const present = pathsOf(settings).map(path => textOfFile(path));
  for (const [n, name] of CONTENTS.entries()) {
    if (!files[n] || files[n] === present[n]) continue;
    if (files[n][0] !== UNREAD && (name === "key" || !UNUSUAL_BLOCK.test(files[n])))
      options = { __proto__: options, [name]: files[n], [name + "File"]: undefined };
    else
      $prelude.printError(
        `warn: the ${name}File of a TLS context has changed, and code that is not statically compiled reads it again\n`,
      );
  }
  return options;
}

module.exports = { filesOf, withFirstFiles };
