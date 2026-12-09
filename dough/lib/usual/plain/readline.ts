"use dough";
import { StringDecoder } from "typed:string_decoder";
import { EventEmitter, on } from "./events.ts";

export const ENDS = /\r?\n|\r|\u2028|\u2029/, terminals = { editorFor: null };
const isClosed = () => $$coded("Error", "ERR_USE_AFTER_CLOSE", "readline was closed");

class Lines extends EventEmitter {
  #prompt = "> ";
  #promptBefore = "";
  #answer = null;
  #rest = "";
  #returnAt = 0;
  #iterator;
  #editor;

  constructor(input, output, completer, terminal) {
    super();
    const options = input?.input ? input : { input, output, completer, terminal }, decoder = new StringDecoder("utf8");
    const { history = [], historySize = 30, tabSize = 8, escapeCodeTimeout = 500 } = options;
    ({ input, output, completer, terminal = !!output?.isTTY } = options);
    this.#prompt = options.prompt ?? "> ";
    Object.assign(this, { isCompletionEnabled: true, escapeCodeTimeout, tabSize, line: "", output, input, history, historySize, historyIndex: -1 });
    Object.assign(this, { crlfDelay: Math.max(100, options.crlfDelay ?? 100), completer, terminal: !!terminal, cursor: 0, prevRows: 0 });
    this.#editor = terminals.editorFor?.(this, options, line => this.#tell(line), () => this.#answer !== null);
    const onerror = e => this.emit("error", e), event = terminal ? "keypress" : "data";
    const ondata = (chunk, key) => void (terminal ? this.#editor.press(chunk, key) : this.#take(decoder.write(chunk)));
    const onend = () => {
      const rest = terminal ? this.line : this.#rest;
      if (rest !== "") this.emit("line", rest);
      this.close();
    };
    if (terminal) this.#editor.begin();
    input.on("error", onerror).on(event, ondata).on("end", onend);
    this.once("close", () => input.removeListener(event, ondata).removeListener("error", onerror).removeListener("end", onend));
    if (options.signal?.aborted) process.nextTick(() => this.close());
    else options.signal?.addEventListener("abort", () => this.close(), { once: true });
    input.resume();
  }

  #take(text) {
    if (this.#returnAt !== 0 && Date.now() - this.#returnAt <= this.crlfDelay && text[0] === "\n") text = text.slice(1);
    const lines = (this.#rest + text).split(ENDS);
    this.#returnAt = text.endsWith("\r") ? Date.now() : 0;
    this.#rest = lines.pop();
    for (const line of lines) this.#tell(line);
  }

  #tell(line) {
    const answer = this.#answer;
    if (answer === null) return this.emit("line", line);
    this.#answer = null;
    this.#prompt = this.#promptBefore;
    answer(line);
  }

  get columns() {
    return this.output?.columns || Infinity;
  }

  getCursorPos() {
    return this.#editor.place();
  }

  clearLine() {
    this.#editor?.move(Infinity);
    this.output?.write("\r\n");
    [this.line, this.cursor, this.prevRows] = ["", 0, 0];
  }

  _ask(query, answer, signal, giveUp) {
    if (this.closed) throw isClosed();
    if (this.#answer !== null) return this.prompt();
    const abort = () => {
      if (this.#answer !== null) (this.#answer = null), (this.#prompt = this.#promptBefore), this.clearLine();
      giveUp?.($$abortError(signal.reason));
    };
    signal?.addEventListener("abort", abort, { once: true });
    this.#promptBefore = this.#prompt;
    this.#prompt = query;
    this.#answer = line => (signal?.removeEventListener("abort", abort), answer(line));
    this.prompt();
  }

  setPrompt(prompt) {
    this.#prompt = prompt;
  }

  getPrompt() {
    return this.#prompt;
  }

  prompt(keepsCursor) {
    if (this.paused) this.resume();
    if (!this.terminal) return void this.output?.write(this.#prompt);
    if (!keepsCursor) this.cursor = 0;
    this.#editor.refresh();
  }

  pause() {
    if (this.closed) throw isClosed();
    if (this.paused) return;
    this.input.pause();
    this.paused = true;
    this.emit("pause");
    return this;
  }

  resume() {
    if (this.closed) throw isClosed();
    if (!this.paused) return;
    this.input.resume();
    this.paused = false;
    this.emit("resume");
    return this;
  }

  write(data, key) {
    if (this.closed) throw isClosed();
    if (this.paused) this.resume();
    if (this.terminal) this.#editor.press(data instanceof Buffer ? data.toString() : data, key ?? {});
    else if (data !== undefined) this.#take(String(data));
  }

  close() {
    if (this.closed) return;
    this.pause();
    if (this.terminal) this.input.setRawMode?.(false);
    this.closed = true;
    this.emit("close");
  }

  [Symbol.dispose]() {
    this.close();
  }

  [Symbol.asyncIterator]() {
    return (this.#iterator ??= on(this, "line", { close: ["close"], highWaterMark: 1024, _first: true }));
  }
}

export class Interface extends Lines {
  question(query, options, answer) {
    if (typeof options === "function") (answer = options), (options = undefined);
    if (!options?.signal?.aborted && typeof answer === "function") this._ask(query, answer, options?.signal);
  }
}

export const promises = {
  Interface: class Interface extends Lines {
    question(query, options) {
      return new Promise((resolve, reject) => (options?.signal?.aborted ? reject($$abortError(options.signal.reason)) : this._ask(query, resolve, options?.signal, reject)));
    }
  },
  createInterface: (...given) => new promises.Interface(...given),
};

export function createInterface(...given) {
  return new Interface(...given);
}

function send(stream, text, done) {
  if (done !== undefined && typeof done !== "function") throw $$coded("TypeError", "ERR_INVALID_ARG_TYPE", 'The "callback" argument must be of type function. Received ' + $$described(done));
  if (stream != null && text !== "") return stream.write(text, done);
  if (typeof done === "function") process.nextTick(done, null);
  return true;
}

export function clearLine(stream, direction, done) {
  return send(stream, direction < 0 ? "\x1b[1K" : direction > 0 ? "\x1b[0K" : "\x1b[2K", done);
}

export function clearScreenDown(stream, done) {
  return send(stream, "\x1b[0J", done);
}

export function cursorTo(stream, x, y, done) {
  if (typeof y === "function") (done = y), (y = undefined);
  if (x !== x || y !== y) throw $$coded("TypeError", "ERR_INVALID_ARG_VALUE", `The argument '${x !== x ? "x" : "y"}' is invalid. Received NaN`);
  if (typeof x !== "number" && typeof y !== "number") return send(stream, "", done);
  if (typeof x !== "number" && stream != null) throw $$coded("TypeError", "ERR_INVALID_CURSOR_POS", "Cannot set cursor row without setting its column");
  return send(stream, typeof y === "number" ? `\x1b[${y + 1};${x + 1}H` : `\x1b[${x + 1}G`, done);
}

export function moveCursor(stream, dx, dy, done) {
  return send(stream, (dx < 0 ? `\x1b[${-dx}D` : dx > 0 ? `\x1b[${dx}C` : "") + (dy < 0 ? `\x1b[${-dy}A` : dy > 0 ? `\x1b[${dy}B` : ""), done);
}

$$old(Interface, true);

$$unlisted(Lines.prototype, "historyManager isFlushing setupHistoryManager");
$$lacks(Interface.prototype, "_decoder _line_buffer _oldPrompt _previousKey _prompt _questionCallback _sawKeyPress _sawReturnAt _setRawMode _onLine _writeToOutput _addHistory _refreshLine _normalWrite _insertString _tabComplete _wordLeft _wordRight _deleteLeft _deleteRight _deleteWordLeft _deleteWordRight _deleteLineLeft _deleteLineRight _line _historyNext _historyPrev _getDisplayPos _getCursorPos _moveCursor _ttyWrite");
