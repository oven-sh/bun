// From Bun's src/js/internal/readline/utils by tools/port-node.ts
"use strict";
var primordials = require("internal/bun/repl/node-primordials"), __node_module__ = { exports: {} }, {
  ArrayPrototypeToSorted,
  RegExpPrototypeExec,
  StringFromCharCode,
  StringPrototypeCharCodeAt,
  StringPrototypeCodePointAt,
  StringPrototypeSlice,
  StringPrototypeSplit,
  StringPrototypeToLowerCase
} = primordials, kUTF16SurrogateThreshold = 65536, kEscape = "\x1B", kSubstringSearch = Symbol("kSubstringSearch");
function CSI(strings, ...args) {
  let ret = `${kEscape}[`;
  for (let n = 0;n < strings.length; n++)
    if (ret += strings[n], n < args.length)
      ret += args[n];
  return ret;
}
CSI.kEscape = kEscape;
CSI.kClearToLineBeginning = CSI`1K`;
CSI.kClearToLineEnd = CSI`0K`;
CSI.kClearLine = CSI`2K`;
CSI.kClearScreenDown = CSI`0J`;
function charLengthLeft(str, i) {
  if (i <= 0)
    return 0;
  if (i > 1 && StringPrototypeCodePointAt(str, i - 2) >= kUTF16SurrogateThreshold || StringPrototypeCodePointAt(str, i - 1) >= kUTF16SurrogateThreshold)
    return 2;
  return 1;
}
function charLengthAt(str, i) {
  if (str.length <= i)
    return 1;
  return StringPrototypeCodePointAt(str, i) >= kUTF16SurrogateThreshold ? 2 : 1;
}
function* emitKeys(stream) {
  while (!0) {
    let ch = yield, s = ch, escaped = !1, key = {
      sequence: null,
      name: void 0,
      ctrl: !1,
      meta: !1,
      shift: !1
    };
    if (ch === kEscape) {
      if (escaped = !0, s += ch = yield, ch === kEscape)
        s += ch = yield;
    }
    if (escaped && (ch === "O" || ch === "[")) {
      let code = ch, modifier = 0;
      if (ch === "O") {
        if (s += ch = yield, ch >= "0" && ch <= "9")
          modifier = (ch >> 0) - 1, s += ch = yield;
        code += ch;
      } else if (ch === "[") {
        if (s += ch = yield, ch === "[")
          code += ch, s += ch = yield;
        let cmdStart = s.length - 1;
        if (ch >= "0" && ch <= "9") {
          if (s += ch = yield, ch >= "0" && ch <= "9") {
            if (s += ch = yield, ch >= "0" && ch <= "9")
              s += ch = yield;
          }
        }
        if (ch === ";") {
          if (s += ch = yield, ch >= "0" && ch <= "9")
            s += yield;
        }
        let cmd = StringPrototypeSlice(s, cmdStart), match;
        if (match = RegExpPrototypeExec(/^(?:(\d\d?)(?:;(\d))?([~^$])|(\d{3}~))$/, cmd))
          if (match[4])
            code += match[4];
          else
            code += match[1] + match[3], modifier = (match[2] || 1) - 1;
        else if (match = RegExpPrototypeExec(/^((\d;)?(\d))?([A-Za-z])$/, cmd))
          code += match[4], modifier = (match[3] || 1) - 1;
        else
          code += cmd;
      }
      switch (key.ctrl = !!(modifier & 4), key.meta = !!(modifier & 10), key.shift = !!(modifier & 1), key.code = code, code) {
        case "[P":
          key.name = "f1";
          break;
        case "[Q":
          key.name = "f2";
          break;
        case "[R":
          key.name = "f3";
          break;
        case "[S":
          key.name = "f4";
          break;
        case "OP":
          key.name = "f1";
          break;
        case "OQ":
          key.name = "f2";
          break;
        case "OR":
          key.name = "f3";
          break;
        case "OS":
          key.name = "f4";
          break;
        case "[11~":
          key.name = "f1";
          break;
        case "[12~":
          key.name = "f2";
          break;
        case "[13~":
          key.name = "f3";
          break;
        case "[14~":
          key.name = "f4";
          break;
        case "[200~":
          key.name = "paste-start";
          break;
        case "[201~":
          key.name = "paste-end";
          break;
        case "[[A":
          key.name = "f1";
          break;
        case "[[B":
          key.name = "f2";
          break;
        case "[[C":
          key.name = "f3";
          break;
        case "[[D":
          key.name = "f4";
          break;
        case "[[E":
          key.name = "f5";
          break;
        case "[15~":
          key.name = "f5";
          break;
        case "[17~":
          key.name = "f6";
          break;
        case "[18~":
          key.name = "f7";
          break;
        case "[19~":
          key.name = "f8";
          break;
        case "[20~":
          key.name = "f9";
          break;
        case "[21~":
          key.name = "f10";
          break;
        case "[23~":
          key.name = "f11";
          break;
        case "[24~":
          key.name = "f12";
          break;
        case "[A":
          key.name = "up";
          break;
        case "[B":
          key.name = "down";
          break;
        case "[C":
          key.name = "right";
          break;
        case "[D":
          key.name = "left";
          break;
        case "[E":
          key.name = "clear";
          break;
        case "[F":
          key.name = "end";
          break;
        case "[H":
          key.name = "home";
          break;
        case "OA":
          key.name = "up";
          break;
        case "OB":
          key.name = "down";
          break;
        case "OC":
          key.name = "right";
          break;
        case "OD":
          key.name = "left";
          break;
        case "OE":
          key.name = "clear";
          break;
        case "OF":
          key.name = "end";
          break;
        case "OH":
          key.name = "home";
          break;
        case "[1~":
          key.name = "home";
          break;
        case "[2~":
          key.name = "insert";
          break;
        case "[3~":
          key.name = "delete";
          break;
        case "[4~":
          key.name = "end";
          break;
        case "[5~":
          key.name = "pageup";
          break;
        case "[6~":
          key.name = "pagedown";
          break;
        case "[[5~":
          key.name = "pageup";
          break;
        case "[[6~":
          key.name = "pagedown";
          break;
        case "[7~":
          key.name = "home";
          break;
        case "[8~":
          key.name = "end";
          break;
        case "[a":
          key.name = "up", key.shift = !0;
          break;
        case "[b":
          key.name = "down", key.shift = !0;
          break;
        case "[c":
          key.name = "right", key.shift = !0;
          break;
        case "[d":
          key.name = "left", key.shift = !0;
          break;
        case "[e":
          key.name = "clear", key.shift = !0;
          break;
        case "[2$":
          key.name = "insert", key.shift = !0;
          break;
        case "[3$":
          key.name = "delete", key.shift = !0;
          break;
        case "[5$":
          key.name = "pageup", key.shift = !0;
          break;
        case "[6$":
          key.name = "pagedown", key.shift = !0;
          break;
        case "[7$":
          key.name = "home", key.shift = !0;
          break;
        case "[8$":
          key.name = "end", key.shift = !0;
          break;
        case "Oa":
          key.name = "up", key.ctrl = !0;
          break;
        case "Ob":
          key.name = "down", key.ctrl = !0;
          break;
        case "Oc":
          key.name = "right", key.ctrl = !0;
          break;
        case "Od":
          key.name = "left", key.ctrl = !0;
          break;
        case "Oe":
          key.name = "clear", key.ctrl = !0;
          break;
        case "[2^":
          key.name = "insert", key.ctrl = !0;
          break;
        case "[3^":
          key.name = "delete", key.ctrl = !0;
          break;
        case "[5^":
          key.name = "pageup", key.ctrl = !0;
          break;
        case "[6^":
          key.name = "pagedown", key.ctrl = !0;
          break;
        case "[7^":
          key.name = "home", key.ctrl = !0;
          break;
        case "[8^":
          key.name = "end", key.ctrl = !0;
          break;
        case "[Z":
          key.name = "tab", key.shift = !0;
          break;
        default:
          key.name = "undefined";
          break;
      }
    } else if (ch === "\r")
      key.name = "return", key.meta = escaped;
    else if (ch === `
`)
      key.name = "enter", key.meta = escaped;
    else if (ch === "\t")
      key.name = "tab", key.meta = escaped;
    else if (ch === "\b" || ch === "\x7F")
      key.name = "backspace", key.meta = escaped;
    else if (ch === kEscape)
      key.name = "escape", key.meta = escaped;
    else if (ch === " ")
      key.name = "space", key.meta = escaped;
    else if (!escaped && ch <= "\x1A")
      key.name = StringFromCharCode(StringPrototypeCharCodeAt(ch) + StringPrototypeCharCodeAt("a") - 1), key.ctrl = !0;
    else if (RegExpPrototypeExec(/^[0-9A-Za-z]$/, ch) !== null)
      key.name = StringPrototypeToLowerCase(ch), key.shift = RegExpPrototypeExec(/^[A-Z]$/, ch) !== null, key.meta = escaped;
    else if (escaped)
      key.name = ch.length ? void 0 : "escape", key.meta = !0;
    if (key.sequence = s, s.length !== 0 && (key.name !== void 0 || escaped))
      stream.emit("keypress", escaped ? void 0 : s, key);
    else if (charLengthAt(s, 0) === s.length)
      stream.emit("keypress", s, key);
  }
}
function commonPrefix(strings) {
  if (strings.length === 0)
    return "";
  if (strings.length === 1)
    return strings[0];
  let sorted = ArrayPrototypeToSorted(strings), min = sorted[0], max = sorted[sorted.length - 1];
  for (let i = 0;i < min.length; i++)
    if (min[i] !== max[i])
      return StringPrototypeSlice(min, 0, i);
  return min;
}
function reverseString(line, from = "\r", to = "\r") {
  let parts = StringPrototypeSplit(line, from), result = "";
  for (let i = parts.length - 1;i > 0; i--)
    result += parts[i] + to;
  return result += parts[0], result;
}
__node_module__.exports = {
  charLengthAt,
  charLengthLeft,
  commonPrefix,
  emitKeys,
  reverseString,
  kSubstringSearch,
  CSI
};
var in_default = __node_module__.exports;
module.exports = in_default;

// From src/js/internal/readline/utils.ts:
// Ported from Node.js v26.3.0 lib/internal/readline/utils.js for Bun's node:repl.
// Attribution: derived from Node.js, MIT licensed (Node.js contributors).
// prettier-ignore
