"use dough";
import { StringDecoder } from "node:string_decoder";

const NAMES = { __proto__: null, "\r": "return", "\n": "enter", "\t": "tab", "\b": "backspace", "\x7f": "backspace", "\x1b": "escape", " ": "space" };
const CODES = { __proto__: null }, kKeys = Symbol("keypress-decoder");
const name = (names, codes, more) => codes.split(" ").forEach((code, i) => (CODES[code] = { name: names.split(" ")[i], ...more }));
const ARROWS = "up down right left clear", EDITS = "insert delete pageup pagedown home end";
name("f1 f2 f3 f4 f1 f2 f3 f4 f1 f2 f3 f4 f1 f2 f3 f4 f5", "[P [Q [R [S OP OQ OR OS [11~ [12~ [13~ [14~ [[A [[B [[C [[D [[E");
name("f5 f6 f7 f8 f9 f10 f11 f12 paste-start paste-end", "[15~ [17~ [18~ [19~ [20~ [21~ [23~ [24~ [200~ [201~");
name(ARROWS + " end home", "[A [B [C [D [E [F [H");
name(ARROWS + " end home", "OA OB OC OD OE OF OH");
name("home insert delete end pageup pagedown pageup pagedown home end", "[1~ [2~ [3~ [4~ [5~ [6~ [[5~ [[6~ [7~ [8~");
name(ARROWS, "[a [b [c [d [e", { shift: true });
name(EDITS, "[2$ [3$ [5$ [6$ [7$ [8$", { shift: true });
name(ARROWS, "Oa Ob Oc Od Oe", { ctrl: true });
name(EDITS, "[2^ [3^ [5^ [6^ [7^ [8^", { ctrl: true });
name("tab", "[Z", { shift: true });

const WHOLE = /^\x1b\x1b?(?:O\d?[^]|\[\[?\d{0,3}(?:;\d?)?[^\d;]|[^O[\x1b])|^[^\x1b]/u;

function keyOf(sequence) {
  const key = { sequence, name: undefined, ctrl: false, meta: false, shift: false }, isEscaped = sequence[0] === "\x1b" && sequence.length > 1, rest = sequence.replace(/^\x1b\x1b?(?=[^])/, "");
  if (isEscaped && rest.length > 1 && (rest[0] === "O" || rest[0] === "[")) {
    const head = /^(O|\[\[?)/.exec(rest)[0], body = rest.slice(head.length), numbered = /^(?:(\d\d?)(?:;(\d))?([~^$])|(\d{3}~))$/.exec(body), lettered = /^(?:\d;)?(\d)?([A-Za-z])$/.exec(body);
    const code = head + (numbered ? (numbered[4] ?? numbered[1] + numbered[3]) : lettered ? lettered[2] : body), bits = ((numbered ? numbered[2] : lettered?.[1]) ?? 1) - 1;
    return Object.assign(key, { ctrl: !!(bits & 4), meta: !!(bits & 10), shift: !!(bits & 1), code, name: "undefined" }, CODES[code]);
  }
  if (rest in NAMES) return Object.assign(key, { name: NAMES[rest], meta: isEscaped });
  if (!isEscaped && rest <= "\x1a") return Object.assign(key, { name: String.fromCharCode(rest.charCodeAt(0) + 96), ctrl: true });
  return /^[0-9A-Za-z]$/.test(rest) ? Object.assign(key, { name: rest.toLowerCase(), shift: /[A-Z]/.test(rest), meta: isEscaped }) : Object.assign(key, { meta: isEscaped });
}

export function emitKeypressEvents(stream, owner) {
  if (stream[kKeys]) return;
  const decoder = (stream[kKeys] = new StringDecoder("utf8"));
  let left = "", timer;
  const tell = sequence => stream.emit("keypress", sequence[0] === "\x1b" ? undefined : sequence, keyOf(sequence));
  const ondata = chunk => {
    if (stream.listenerCount("keypress") === 0) return stream.removeListener("data", ondata), stream.on("newListener", onlistener);
    clearTimeout(timer);
    left += decoder.write(chunk);
    for (let found; (found = WHOLE.exec(left)); ) {
      left = left.slice(found[0].length);
      if (owner) owner.isCompletionEnabled = left === "";
      tell(found[0]);
      if (owner) owner.isCompletionEnabled = true;
    }
    if (left === "\x1b") timer = setTimeout(() => ((left = ""), stream.emit("keypress", undefined, { ...keyOf("\x1b"), meta: true })), owner?.escapeCodeTimeout ?? 500);
  };
  const onlistener = event => void (event === "keypress" && (stream.on("data", ondata), stream.removeListener("newListener", onlistener)));
  if (stream.listenerCount("keypress") > 0) stream.on("data", ondata);
  else stream.on("newListener", onlistener);
}
