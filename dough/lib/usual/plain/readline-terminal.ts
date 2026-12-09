"use dough";
import { widthOf } from "node:io/terminal";
import { stripVTControlCharacters } from "node:util";
import { emitKeypressEvents } from "./readline-keys.ts";
import { ENDS, clearLine, clearScreenDown, cursorTo, moveCursor, promises, terminals } from "./readline.ts";

export { Interface, createInterface, promises } from "./readline.ts";

const errors = require("internal/errors");
const unitsBefore = (text, at) => (at <= 0 ? 0 : at > 1 && text.codePointAt(at - 2) > 0xffff ? 2 : 1), unitsAt = (text, at) => (text.codePointAt(at) > 0xffff ? 2 : 1);
const wordBefore = text => /^\s*(?:[^\w\s]+|\w+)?/.exec([...text].reverse().join(""))[0].length;

/** What a key does, as a letter that does so with the control key, or as a capital for one with the meta key */
function meaningOf({ name, ctrl, meta, shift }) {
  if (ctrl && shift) return { backspace: "u", delete: "k" }[name] ?? "";
  if (ctrl) return { backspace: "w", delete: "D", left: "B", right: "F" }[name] ?? (name?.length === 1 ? name : "");
  if (meta) return { b: "B", f: "F", d: "D", delete: "D", backspace: "w", y: "Y" }[name] ?? "";
  return { backspace: "h", delete: "X", left: "b", right: "f", home: "a", end: "e", up: "p", down: "n" }[name];
}

function inColumns(all, columns) {
  const width = Math.max(...all.map(it => widthOf(it))) + 2, across = columns === Infinity ? 1 : Math.floor(columns / width) || 1;
  let text = "\r\n", column = 0, gap = 0;
  for (const it of all) {
    if (it === "" || column === across) (text += "\r\n"), (column = gap = 0);
    text += it === "" ? "\r\n" : " ".repeat(gap) + it;
    if (it !== "") (gap = width - widthOf(it)), column++;
  }
  return column === 0 ? text : text + "\r\n\r\n";
}

class Editor {
  lastKey;
  returnAt = 0;
  search = null;
  isYanking = false;
  killed = [];
  killedAt = 0;
  undo = [];
  redo = [];

  constructor(of, isUnique, tell, isAsking) {
    Object.assign(this, { of, isUnique, tell, isAsking });
  }

  begin() {
    const { of } = this, { input, output } = of, onresize = () => this.refresh();
    emitKeypressEvents(input, of);
    input.setRawMode?.(true);
    output?.on("resize", onresize);
    of.once("close", () => output?.removeListener("resize", onresize));
  }

  endOf(text) {
    const { columns, tabSize } = this.of;
    let at = 0, rows = 0;
    for (const c of stripVTControlCharacters(text)) {
      const width = c === "\t" ? tabSize - (at % tabSize) : widthOf(c);
      if (c === "\n") (rows += Math.ceil(at / columns) || 1), (at = 0);
      else at += c !== "\t" && width > 1 && (at + 1) % columns === 0 ? 3 : width;
    }
    return { cols: at % columns, rows: rows + (at - (at % columns)) / columns };
  }

  place() {
    return this.endOf(this.of.getPrompt() + this.of.line.slice(0, this.of.cursor));
  }

  refresh() {
    const { of } = this, { output } = of, all = of.getPrompt() + of.line, end = this.endOf(all), here = this.place();
    if (of.prevRows > 0) moveCursor(output, 0, -of.prevRows);
    cursorTo(output, 0);
    clearScreenDown(output);
    output?.write(all);
    if (end.cols === 0) output?.write(" ");
    cursorTo(output, here.cols);
    if (end.rows > here.rows) moveCursor(output, 0, here.rows - end.rows);
    of.prevRows = here.rows;
  }

  move(by) {
    if (by === 0) return;
    const { of } = this, from = this.place();
    of.cursor = Math.min(Math.max(of.cursor + by, 0), of.line.length);
    const to = this.place();
    if (from.rows === to.rows) moveCursor(of.output, to.cols - from.cols, 0);
    else this.refresh();
  }

  note() {
    if (this.undo.push([this.of.line, this.of.cursor]) > 2048) this.undo.shift();
  }

  show(line, cursor) {
    Object.assign(this.of, { line, cursor });
    this.refresh();
  }

  cut(before, after, isKept) {
    const { line, cursor } = this.of, gone = line.slice(cursor - before, cursor + after);
    if (isKept && gone !== "" && gone !== this.killed[0]) this.killed.unshift(gone), (this.killedAt = 0), this.killed.splice(32);
    this.note();
    this.show(line.slice(0, cursor - before) + line.slice(cursor + after), cursor - before);
  }

  insert(text) {
    const { of } = this, { line, cursor } = of, { rows } = this.place();
    this.note();
    Object.assign(of, { line: line.slice(0, cursor) + text + line.slice(cursor), cursor: cursor + text.length });
    if (of.isCompletionEnabled && (cursor < line.length || rows < this.place().rows)) this.refresh();
    else of.output?.write(text);
  }

  goBack(from, to) {
    if (from.length === 0) return;
    to.push([this.of.line, this.of.cursor]);
    this.show(...from.pop());
  }

  recall(by) {
    const { of } = this, { history } = of, search = this.search ?? "";
    if (by > 0 ? of.historyIndex >= history.length || history.length === 0 : of.historyIndex < 0) return;
    let at = of.historyIndex + by;
    while (at >= 0 && at < history.length && (!history[at].startsWith(search) || history[at] === of.line)) at += by;
    of.historyIndex = at;
    this.note();
    this.show(history[at] ?? search, (history[at] ?? search).length);
  }

  yank(isAgain) {
    const all = this.killed, last = all[this.killedAt], { line, cursor } = this.of;
    if (!isAgain) return void (all.length > 0 && ((this.isYanking = true), this.insert(last)));
    if (!this.isYanking || all.length < 2) return;
    const next = all[(this.killedAt = (this.killedAt + 1) % all.length)];
    this.show(line.slice(0, cursor - last.length) + next + line.slice(cursor), cursor - last.length + next.length);
  }

  enter() {
    const { of } = this, { line, history } = of;
    if (of.historySize > 0 && line.trim() !== "") {
      if (history[0] !== line) {
        if (this.isUnique && history.includes(line)) history.splice(history.indexOf(line), 1);
        if (history.unshift(line) > of.historySize) history.pop();
      }
      of.historyIndex = -1;
      of.emit("history", history);
    }
    [this.undo, this.redo] = [[], []];
    of.clearLine();
    this.tell(line);
  }

  complete(isAgain) {
    const { of } = this, text = of.line.slice(0, of.cursor), done = (e, found) => this.completed(e, found, isAgain);
    of.pause();
    if (of instanceof promises.Interface) (async () => of.completer(text))().then(found => done(null, found), done);
    else if (of.completer.length === 2) of.completer(text, done);
    else done(null, of.completer(text));
  }

  completed(e, found, isAgain) {
    const { of } = this;
    of.resume();
    if (e) return of.output?.write("Tab completion error: " + $$inspected(e));
    const [all, given] = found, { line, cursor } = of;
    if (!all || all.length === 0) return;
    const sorted = all.filter(it => it !== "").sort(), first = sorted[0] ?? "", last = sorted.at(-1) ?? "";
    let same = 0;
    while (same < first.length && first[same] === last[same]) same++;
    const common = first.slice(0, same);
    if (common.startsWith(given) && same > given.length) return this.insert(common.slice(given.length));
    if (!given.startsWith(common)) return this.show(line.slice(0, cursor - given.length) + common + line.slice(cursor), cursor - given.length + same);
    if (!isAgain) return;
    this.note();
    of.output?.write(inColumns(all, of.columns));
    this.refresh();
  }

  press(text, key) {
    const { of, lastKey, returnAt } = this, { line, cursor } = of, isPlain = !key.ctrl && !key.meta;
    this.lastKey = key;
    if (!key.meta || key.name !== "y") this.isYanking = false;
    if ((key.name === "up" || key.name === "down") && isPlain && !key.shift) this.search ??= line.slice(0, cursor);
    else if (this.search !== null) (this.search = null), of.historyIndex === of.history.length && (of.historyIndex = -1);
    if (key.sequence?.[0] === "\x1f") return this.goBack(this.undo, this.redo);
    if (key.sequence?.[0] === "\x1e") return this.goBack(this.redo, this.undo);
    if (key.name === "escape") return;
    if (isPlain) this.returnAt = key.name === "return" ? Date.now() : 0;
    switch (meaningOf(key)) {
      case "c":
        return of.listenerCount("SIGINT") > 0 ? of.emit("SIGINT") : ($$check(!this.isAsking()), of.close());
      case "d":
        if (line === "") return $$check(!this.isAsking()), of.close();
      case "X":
        return cursor < line.length && this.cut(0, unitsAt(line, cursor));
      case "h":
        return cursor > 0 && this.cut(unitsBefore(line, cursor), 0);
      case "u":
        return this.cut(cursor, 0, true);
      case "k":
        return this.cut(0, line.length - cursor, true);
      case "w":
        return cursor > 0 && this.cut(wordBefore(line.slice(0, cursor)), 0);
      case "D":
        return cursor < line.length && this.cut(0, /^(?:\s+|\W+|\w+)\s*/.exec(line.slice(cursor))[0].length);
      case "a":
        return this.move(-Infinity);
      case "e":
        return this.move(Infinity);
      case "b":
        return this.move(-unitsBefore(line, cursor));
      case "f":
        return this.move(unitsAt(line, cursor));
      case "B":
        return this.move(-wordBefore(line.slice(0, cursor)));
      case "F":
        return cursor < line.length && this.move(/^(?:\s+|[^\w\s]+|\w+)\s*/.exec(line.slice(cursor))[0].length);
      case "l":
        return cursorTo(of.output, 0, 0), clearScreenDown(of.output), this.refresh();
      case "n":
        return this.recall(-1);
      case "p":
        return this.recall(1);
      case "y":
        return this.yank(false);
      case "Y":
        return this.yank(true);
      case "z":
        return of.listenerCount("SIGTSTP") > 0 ? of.emit("SIGTSTP") : $$lacking();
    }
    if (!isPlain) return;
    if (key.name === "return") return this.enter();
    if (key.name === "enter") return (returnAt === 0 || Date.now() - returnAt > of.crlfDelay) && this.enter();
    if (key.name === "tab" && of.completer && of.isCompletionEnabled) return this.complete(lastKey?.name === "tab");
    if (typeof text === "string" && text !== "") text.split(ENDS).forEach((piece, i, all) => (i + 1 < all.length ? (this.insert(piece), this.enter()) : (piece !== "" || i === 0) && this.insert(piece)));
  }
}

terminals.editorFor = (of, options, tell, isAsking) => {
  errors.expectInteger(of.tabSize, "tabSize", 1, 4294967295);
  if (!Number.isFinite(of.escapeCodeTimeout)) throw errors.ERR_INVALID_ARG_VALUE("input.escapeCodeTimeout", 500);
  if (of.completer !== undefined && typeof of.completer !== "function") throw errors.ERR_INVALID_ARG_VALUE("completer", of.completer);
  errors.expectArray(of.history, "history");
  errors.expectNumber(of.historySize, "size", 0);
  $$check(!of.terminal || process.env.TERM !== "dumb");
  return new Editor(of, !!options.removeHistoryDuplicates, tell, isAsking);
};

promises.Readline = class Readline {
  #stream;
  #commits;
  #waiting = { text: "", write: text => (this.#waiting.text += text) };

  constructor(stream, options) {
    if (typeof stream?.write !== "function") $$mustBe("stream", "an instance of Writable", stream);
    if (options?.autoCommit != null) errors.expectBoolean(options.autoCommit, "options.autoCommit");
    [this.#stream, this.#commits] = [stream, !!options?.autoCommit];
  }

  #note(run) {
    if (this.#commits) process.nextTick(run, this.#stream);
    else run(this.#waiting);
    return this;
  }

  cursorTo(x, y) {
    errors.expectInteger(x, "x");
    if (y != null) errors.expectInteger(y, "y");
    return this.#note(to => cursorTo(to, x, y));
  }

  moveCursor(dx, dy) {
    if (dx || dy) errors.expectInteger(dx, "dx"), errors.expectInteger(dy, "dy");
    return this.#note(to => moveCursor(to, dx, dy));
  }

  clearLine(direction) {
    errors.expectInteger(direction, "dir", -1, 1);
    return this.#note(to => clearLine(to, direction));
  }

  clearScreenDown() {
    return this.#note(clearScreenDown);
  }

  commit() {
    return new Promise(resolve => (this.#stream.write(this.#waiting.text, resolve), void this.rollback()));
  }

  rollback() {
    this.#waiting.text = "";
    return this;
  }
};
