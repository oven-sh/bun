"use on demand";
import type { JSObject } from "../../../../bun/rust/script.ts";
import { Buf, rotateBytes, stripPrefixBytes, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isAsciiAlphanumeric, isAsciiBlank, isSame, isText, kept, startsWith } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, failureOf, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed } from "../../../rust/formatting.ts";
import { asUtf8, indexAtWidth, widthOfUtf8 } from "../../../rust/highway.ts";
import { Vec, only, pinned, vecOf } from "../../../rust/vec.ts";
import { Ordered, Relaxed, ch, int, letters, u64 } from "dough";
import { Indentation, Log, REF_NONE, Source } from "../../ast/index.ts";
import { Loader } from "../../ast/loader.ts";
import { AstSymbolMap } from "../../ast/symbol.ts";
import { Target } from "../../ast/target.ts";
import { encodeAlloc } from "../../base64/index.ts";
import { trim } from "../../bun-alloc/index.ts";
import { VERSION_STRING } from "../../bun-core/env.ts";
import { HOME, NO_COLOR } from "../../bun-core/env-var.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { HighlighterOptions, QuickAndDirtyJavaScriptSyntaxHighlighter } from "../../bun-core/fmt.ts";
import { ThrownJsError } from "../../bun-core/global.ts";
import { utf8ByteSequenceLength, wtf8ByteSequenceLength } from "../../bun-core/index.ts";
import { enableAnsiColorsStderr, enableAnsiColorsStdout, fileFrom, isStdinTty, isStdoutTty } from "../../bun-core/output.ts";
import { fileWinsize } from "../../bun-core/progress.ts";
import { isIdentifier } from "../../bun-core/string/identifier.ts";
import { immutableIndexOfChar, isValidUtf8, split } from "../../bun-core/string/immutable.ts";
import { CoreString, type Utf8Bytes, utf8BytesSlice } from "../../bun-core/string/index.ts";
import { Mode, SetAttrWhen, State } from "../../bun-core/tty.ts";
import { VecU8AsWrite, fdCwd, fdStdin, fdStdout, writerWriteFmt } from "../../bun-core/util.ts";
import { ANSI_BOLD, ANSI_CYAN, ANSI_DIM, ANSI_GREEN, ANSI_RESET, RED } from "../../bun-output-tags/index.ts";
import { Transpiler } from "../../bundler/transpiler.ts";
import { vecDrainFront } from "../../collections/vec-ext.ts";
import { ThrownStopped } from "../../common/records.ts";
import { ThrownJsParserErrorError } from "../../js-parser/error.ts";
import { ResultKind } from "../../js-parser/index.ts";
import { Options as ParseParseEntryOptions, Parser } from "../../js-parser/parse/parse-entry.ts";
import { ThrownJsPrinterErrorError } from "../../js-printer/error.ts";
import { BufferWriter, Options as JsPrinterOptions, Writer as JsPrinterWriter, printAst } from "../../js-printer/index.ts";
import { ErrorDisplayLevel, FormatOptions, MessageLevel, format2 } from "../../jsc/console-object.ts";
import { jsGlobalObjectClearException, jsGlobalObjectTakeException } from "../../jsc/jsglobal-object.ts";
import { Status, jsPromiseResult, jsPromiseSetHandled, jsPromiseStatus } from "../../jsc/jspromise.ts";
import {
  jsValueGetIndex,
  jsValueGetLength,
  jsValueGetOwn,
  jsValueIsArray,
  jsValueIsObject,
  jsValueIsString,
  jsValuePut,
  jsValueToUtf8,
} from "../../jsc/jsvalue.ts";
import type { VirtualMachine } from "../../jsc/virtual-machine.ts";
import { errorWriter, flush, writer as coreOutputWriter } from "../../model/core/output.ts";
import { ansiIteratorNext } from "../../model/core/string/immutable.ts";
import { setMode } from "../../model/core/tty.ts";
import type { Writer as IoWriter } from "../../model/core/util/io.ts";
import { Bun__REPL__evaluate, Bun__REPL__getCompletions, Bun__REPL__getProperty } from "../../model/jsc/cpp.ts";
import { toJsValue } from "../../model/jsc/js-global-object.ts";
import { JSVALUE_UNDEFINED, type JSValue } from "../../model/jsc/js-value.ts";
import { virtualMachineWaitForPromise } from "../../model/jsc/virtual-machine.ts";
import { enableSignalsDuringWait } from "../../model/runtime/cli/repl-command/repl.ts";
import { virtualMachineAutoTickActive, virtualMachineIsEventLoopAlive } from "../../model/runtime/test-runner.ts";
import { Format, ModuleType } from "../../options-types/bundle-enums.ts";
import { GenericPath } from "../../paths/path.ts";
import { isLikelyObjectLiteral } from "../api/jstranspiler.ts";
import { ThrownRuntimeErrorError } from "../error.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { CREAT, TRUNC, WRONLY, fchmod, openA, read } from "../../sys/index.ts";

const JS_KEYWORDS_TABLE: Lasting<Bytes[]> = [
  letters("async"),
  letters("await"),
  letters("break"),
  letters("case"),
  letters("catch"),
  letters("class"),
  letters("const"),
  letters("continue"),
  letters("debugger"),
  letters("default"),
  letters("delete"),
  letters("else"),
  letters("export"),
  letters("extends"),
  letters("false"),
  letters("finally"),
  letters("for"),
  letters("function"),
  letters("import"),
  letters("instanceof"),
  letters("let"),
  letters("new"),
  letters("null"),
  letters("return"),
  letters("static"),
  letters("super"),
  letters("switch"),
  letters("this"),
  letters("throw"),
  letters("true"),
  letters("try"),
  letters("typeof"),
  letters("undefined"),
  letters("var"),
  letters("void"),
  letters("while"),
  letters("yield"),
];

const MAX_HISTORY_SIZE: usize = 1000;

const HISTORY_FILENAME: Bytes = bytesOf(".bun_repl_history");

const CSI: string = "\u001b[";

const CURSOR_HOME: string = "\u001b[H";

/** Erase from the cursor to the end of the screen. */
const CURSOR_CLEAR_BELOW: string = "\u001b[J";

const CURSOR_CLEAR_SCREEN: string = "\u001b[2J";

const CURSOR_CLEAR_SCROLLBACK: string = "\u001b[3J";

const enum KeyKind {
  CtrlA,
  CtrlB,
  CtrlC,
  CtrlD,
  CtrlE,
  CtrlF,
  CtrlK,
  CtrlL,
  CtrlN,
  CtrlP,
  CtrlR,
  CtrlT,
  CtrlU,
  CtrlW,
  Backspace,
  Tab,
  Enter,
  Escape,
  Delete,
  Home,
  End,
  PageUp,
  PageDown,
  ArrowUp,
  ArrowDown,
  ArrowRight,
  ArrowLeft,
  AltB,
  AltD,
  AltF,
  AltBackspace,
  AltLeft,
  AltRight,
  Char,
  Text,
  Unknown,
}
type Key =
  | { readonly kind: KeyKind.CtrlA }
  | { readonly kind: KeyKind.CtrlB }
  | { readonly kind: KeyKind.CtrlC }
  | { readonly kind: KeyKind.CtrlD }
  | { readonly kind: KeyKind.CtrlE }
  | { readonly kind: KeyKind.CtrlF }
  | { readonly kind: KeyKind.CtrlK }
  | { readonly kind: KeyKind.CtrlL }
  | { readonly kind: KeyKind.CtrlN }
  | { readonly kind: KeyKind.CtrlP }
  | { readonly kind: KeyKind.CtrlR }
  | { readonly kind: KeyKind.CtrlT }
  | { readonly kind: KeyKind.CtrlU }
  | { readonly kind: KeyKind.CtrlW }
  | { readonly kind: KeyKind.Backspace }
  | { readonly kind: KeyKind.Tab }
  | { readonly kind: KeyKind.Enter }
  | { readonly kind: KeyKind.Escape }
  | { readonly kind: KeyKind.Delete }
  | { readonly kind: KeyKind.Home }
  | { readonly kind: KeyKind.End }
  | { readonly kind: KeyKind.PageUp }
  | { readonly kind: KeyKind.PageDown }
  | { readonly kind: KeyKind.ArrowUp }
  | { readonly kind: KeyKind.ArrowDown }
  | { readonly kind: KeyKind.ArrowRight }
  | { readonly kind: KeyKind.ArrowLeft }
  | { readonly kind: KeyKind.AltB }
  | { readonly kind: KeyKind.AltD }
  | { readonly kind: KeyKind.AltF }
  | { readonly kind: KeyKind.AltBackspace }
  | { readonly kind: KeyKind.AltLeft }
  | { readonly kind: KeyKind.AltRight }
  | { readonly kind: KeyKind.Char; readonly value: u8 }
  | { readonly kind: KeyKind.Text; readonly first: Bytes; readonly second: usize }
  | { readonly kind: KeyKind.Unknown };

function keyFromByte(byte: u8): Key {
  switch (byte) {
    case 1:
      return { kind: KeyKind.CtrlA };
    case 2:
      return { kind: KeyKind.CtrlB };
    case 3:
      return { kind: KeyKind.CtrlC };
    case 4:
      return { kind: KeyKind.CtrlD };
    case 5:
      return { kind: KeyKind.CtrlE };
    case 6:
      return { kind: KeyKind.CtrlF };
    case 11:
      return { kind: KeyKind.CtrlK };
    case 12:
      return { kind: KeyKind.CtrlL };
    case 14:
      return { kind: KeyKind.CtrlN };
    case 16:
      return { kind: KeyKind.CtrlP };
    case 18:
      return { kind: KeyKind.CtrlR };
    case 20:
      return { kind: KeyKind.CtrlT };
    case 21:
      return { kind: KeyKind.CtrlU };
    case 23:
      return { kind: KeyKind.CtrlW };
    case 8:
    case 127:
      return { kind: KeyKind.Backspace };
    case 9:
      return { kind: KeyKind.Tab };
    case 10:
    case 13:
      return { kind: KeyKind.Enter };
    case 27:
      return { kind: KeyKind.Escape };
  }
  if (byte >= 32 && byte <= 126) return { kind: KeyKind.Char, value: byte };
  return { kind: KeyKind.Unknown };
}

class History implements Value {
  constructor(
    readonly entries: Inline<Pinned<Vec<Bytes>>>,
    public position: usize,
    public tempLine: Bytes | null,
    public filePath: Bytes | null,
    public modified: boolean,
  ) {}

  moved(): History {
    return new History(this.entries.moved(), this.position, this.tempLine, this.filePath, this.modified);
  }

  static init(): Pinned<History> {
    "use inline";
    return new History(/* entries */ new Vec<Bytes>(), /* position */ 0, /* tempLine */ null, /* filePath */ null, /* modified */ false);
  }

  load(this: Pinned<History>): void {
    const homePath = HOME.get();
    if (homePath === null) return;
    if (homePath.length === 0) return;
    const path = pinned(GenericPath.join([homePath, HISTORY_FILENAME]));
    this.filePath = kept(path.asSlice());
    const bytes = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), path.asSlice()), ThrownSysErrorError);
    if (bytes instanceof ThrownSysErrorError) return;
    const content = bytes.bytes();
    const iterator = split(content, letters("\n"));
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      if (line.length !== 0) this.entries.push(kept(line));
    }
    // Trim to max size
    while (this.entries.length > MAX_HISTORY_SIZE) this.entries.remove(0);
    this.position = this.entries.length;
  }

  save(this: Pinned<History>): void {
    if (!this.modified) return;
    const path = this.filePath;
    if (path === null) return;
    // Build content
    const start = this.entries.length > MAX_HISTORY_SIZE ? this.entries.length - MAX_HISTORY_SIZE : 0;
    const content = pinned(new Buf());
    for (let i = start; i < this.entries.length; i++) {
      const entry = this.entries.room[i];
      content.add(entry);
      content.push(10);
    }
    const result = caught(() => openA(path, WRONLY | CREAT | TRUNC, 0x180), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) return;
    const fd = result as i32;
    const file: Pinned<File> = File.fromFd(fd);
    using file2: Pinned<File> = file;
    failureOf(() => fchmod(file.handle, 0x180), ThrownSysErrorError);
    const result2 = failureOf(() => file.writeAll(content.bytes()), ThrownSysErrorError);
    if (!!(result2 instanceof ThrownSysErrorError)) return;
    this.modified = false;
  }

  add(this: Pinned<History>, line: Bytes): void {
    if (line.length === 0) return;
    // Don't add duplicates of the last entry
    if (this.entries.length > 0) {
      const last = this.entries.room[this.entries.length - 1];
      if (isSame(last, line)) {
        this.position = this.entries.length;
        return;
      }
    }
    this.entries.push(kept(line));
    this.position = this.entries.length;
    this.modified = true;
    // Trim if too large
    while (this.entries.length > MAX_HISTORY_SIZE) {
      this.entries.remove(0);
      this.position = Math.max(this.position - 1, 0);
    }
  }

  prev(this: Pinned<History>, currentLine: Bytes): Bytes | null {
    if (this.entries.length === 0) return null;
    // Save current line if at the end
    if (this.position === this.entries.length) this.tempLine = kept(currentLine);
    if (this.position > 0) {
      this.position--;
      return this.entries.room[this.position];
    }
    return null;
  }

  next(this: Pinned<History>): Bytes | null {
    if (this.position < this.entries.length) this.position++;
    if (this.position === this.entries.length) {
      // Keep ownership in History; reset_position() frees temp_line.
      // Caller copies the data via set(), so borrowed reference is safe.
      return this.tempLine;
    }
    if (this.position < this.entries.length) return this.entries.room[this.position];
    return null;
  }

  resetPosition(this: Pinned<History>): void {
    "use inline";
    this.position = this.entries.length;
    this.tempLine = null;
  }
}

class LineEditor implements Value {
  constructor(
    readonly buffer: Inline<Pinned<Buf>>,
    public cursor: usize,
  ) {}

  moved(): LineEditor {
    return new LineEditor(this.buffer.moved(), this.cursor);
  }

  static init(): Pinned<LineEditor> {
    return new LineEditor(new Buf(), 0);
  }

  clear(this: Pinned<LineEditor>): void {
    "use inline";
    this.buffer.length = 0;
    this.cursor = 0;
  }

  set(this: Pinned<LineEditor>, text: Bytes): void {
    "use inline";
    this.buffer.length = 0;
    this.buffer.add(text);
    this.cursor = text.length;
  }

  insert(this: Pinned<LineEditor>, ch_: u8): void {
    "use inline";
    if (this.cursor === this.buffer.length) this.buffer.push(ch_);
    else this.buffer.insert(this.cursor, ch_);
    this.cursor++;
  }

  insertSlice(this: Pinned<LineEditor>, slice: Bytes): void {
    if (this.cursor === this.buffer.length) {
      this.buffer.add(slice);
    } else {
      const all = pinned(new Buf());
      all.reserve(slice.length);
      for (const item of slice) all.push(item);
      this.buffer.splice(this.cursor, this.cursor, all);
    }
    this.cursor += slice.length;
  }

  /**
   * Byte offset of the start of the codepoint ending just before `pos`.
   * Walks back over UTF-8 continuation bytes (0x80..=0xBF).
   */
  prevBoundary(this: Pinned<LineEditor>, pos: usize): usize {
    "use inline";
    let i: usize = pos;
    while (i > 0) {
      i--;
      if ((this.buffer.room[i] & 192) !== 128) break;
    }
    return i;
  }

  /**
   * Byte offset of the start of the codepoint after the one beginning at
   * `pos`. Advances by the lead byte's UTF-8 sequence length, clamped to the
   * buffer so a truncated/invalid sequence still makes progress.
   */
  nextBoundary(this: Pinned<LineEditor>, pos: usize): usize {
    "use inline";
    if (pos >= this.buffer.length) return this.buffer.length;
    const step = Math.max(wtf8ByteSequenceLength(this.buffer.room[pos]), 1);
    return Math.min(pos + step, this.buffer.length);
  }

  deleteChar(this: Pinned<LineEditor>): void {
    if (this.cursor < this.buffer.length) {
      const end = this.nextBoundary(this.cursor);
      this.buffer.cut(this.cursor, end);
    }
  }

  backspace(this: Pinned<LineEditor>): void {
    if (this.cursor > 0) {
      const start = this.prevBoundary(this.cursor);
      this.buffer.cut(start, this.cursor);
      this.cursor = start;
    }
  }

  deleteWord(this: Pinned<LineEditor>): void {
    // Delete word forward
    while (this.cursor < this.buffer.length && isAsciiBlank(this.buffer.room[this.cursor])) this.buffer.remove(this.cursor);
    while (this.cursor < this.buffer.length && !isAsciiBlank(this.buffer.room[this.cursor])) this.buffer.remove(this.cursor);
  }

  backspaceWord(this: Pinned<LineEditor>): void {
    // Delete word backward
    while (this.cursor > 0 && isAsciiBlank(this.buffer.room[this.cursor - 1])) {
      this.cursor--;
      this.buffer.remove(this.cursor);
    }
    while (this.cursor > 0 && !isAsciiBlank(this.buffer.room[this.cursor - 1])) {
      this.cursor--;
      this.buffer.remove(this.cursor);
    }
  }

  deleteToEnd(this: Pinned<LineEditor>): void {
    this.buffer.truncate(this.cursor);
  }

  deleteToStart(this: Pinned<LineEditor>): void {
    vecDrainFront(this.buffer, this.cursor);
    this.cursor = 0;
  }

  moveLeft(this: Pinned<LineEditor>): void {
    "use inline";
    if (this.cursor > 0) this.cursor = this.prevBoundary(this.cursor);
  }

  moveRight(this: Pinned<LineEditor>): void {
    if (this.cursor < this.buffer.length) this.cursor = this.nextBoundary(this.cursor);
  }

  moveWordLeft(this: Pinned<LineEditor>): void {
    "use inline";
    while (this.cursor > 0 && isAsciiBlank(this.buffer.room[this.cursor - 1])) this.cursor--;
    while (this.cursor > 0 && !isAsciiBlank(this.buffer.room[this.cursor - 1])) this.cursor--;
  }

  moveWordRight(this: Pinned<LineEditor>): void {
    "use inline";
    while (this.cursor < this.buffer.length && !isAsciiBlank(this.buffer.room[this.cursor])) this.cursor++;
    while (this.cursor < this.buffer.length && isAsciiBlank(this.buffer.room[this.cursor])) this.cursor++;
  }

  moveToStart(this: Pinned<LineEditor>): void {
    this.cursor = 0;
  }

  moveToEnd(this: Pinned<LineEditor>): void {
    this.cursor = this.buffer.length;
  }

  swap(this: Pinned<LineEditor>): void {
    // Transpose two whole codepoints (not bytes), so multi-byte UTF-8 is
    // not split. Mid-line swaps the codepoint before the cursor with the
    // one at it and advances past both; at end-of-line it transposes the
    // last two codepoints.
    let leftStart: usize;
    let mid: usize;
    let rightEnd: usize;
    if (this.cursor > 0 && this.cursor < this.buffer.length) {
      const mid2 = this.cursor;
      leftStart = this.prevBoundary(mid2);
      mid = mid2;
      rightEnd = this.nextBoundary(mid2);
    } else if (this.cursor === this.buffer.length) {
      const mid2 = this.prevBoundary(this.cursor);
      if (mid2 === 0) return;
      leftStart = this.prevBoundary(mid2);
      mid = mid2;
      rightEnd = this.cursor;
    } else {
      // fewer than two codepoints
      return;
    }
    // Rotate the two adjacent codepoint ranges [left_start, mid) and
    // [mid, right_end): moving the left range to the end swaps them.
    rotateBytes(this.buffer.room, leftStart, rightEnd, mid - leftStart);
    this.cursor = rightEnd;
  }

  getLine(this: Pinned<LineEditor>): Bytes {
    return this.buffer.bytes();
  }
}

class ReplCommand implements Value {
  constructor(
    readonly name: Bytes,
    readonly help: string,
    readonly handler: (a: Pinned<Repl>, b: Bytes) => ReplResult,
  ) {}

  static find(name: Bytes): ReplCommand | null {
    let found: ReplCommand | null = null;
    for (const item of REPL_COMMAND_ALL) {
      if (isSame(item.name, name) || (name.length > 1 && startsWith(item.name, name))) {
        found = item;
        break;
      }
    }
    return found;
  }
}

const REPL_COMMAND_ALL: Lasting<ReplCommand[]> = [
  new ReplCommand(letters(".help"), "Print this help message", cmdHelp),
  new ReplCommand(letters(".exit"), "Exit the REPL", cmdExit),
  new ReplCommand(letters(".clear"), "Clear the screen", cmdClear),
  new ReplCommand(letters(".copy"), "Copy result to clipboard (.copy [expr])", cmdCopy),
  new ReplCommand(letters(".load"), "Load a file into the REPL session", cmdLoad),
  new ReplCommand(letters(".save"), "Save REPL history to a file", cmdSave),
  new ReplCommand(letters(".editor"), "Enter multi-line editor mode", cmdEditor),
  new ReplCommand(letters(".break"), "Cancel current input", cmdBreak),
  new ReplCommand(letters(".history"), "Show command history", cmdHistory),
];

const enum ReplResult {
  ExitRepl,
  SkipEval,
}

function cmdHelp(repl: Pinned<Repl>, given: Bytes): ReplResult {
  repl.print(`\n${ANSI_BOLD}REPL Commands:${ANSI_RESET}\n`);
  for (const cmd of REPL_COMMAND_ALL) {
    const how = Formatter.with(134217760, 12, null);
    repl.print(`  ${ANSI_CYAN}${how.padded(asUtf8(cmd.name))}${ANSI_RESET} ${cmd.help}\n`);
  }
  repl.print(`\n${ANSI_BOLD}Keybindings:${ANSI_RESET}\n`);
  repl.print(`  ${ANSI_CYAN}Ctrl+A${ANSI_RESET}       Move to start of line\n`);
  repl.print(`  ${ANSI_CYAN}Ctrl+E${ANSI_RESET}       Move to end of line\n`);
  repl.print(`  ${ANSI_CYAN}Ctrl+B/F${ANSI_RESET}     Move backward/forward one character\n`);
  repl.print(`  ${ANSI_CYAN}Alt+B/F${ANSI_RESET}      Move backward/forward one word\n`);
  repl.print(`  ${ANSI_CYAN}Ctrl+U${ANSI_RESET}       Delete to start of line\n`);
  repl.print(`  ${ANSI_CYAN}Ctrl+K${ANSI_RESET}       Delete to end of line\n`);
  repl.print(`  ${ANSI_CYAN}Ctrl+W${ANSI_RESET}       Delete word backward\n`);
  repl.print(`  ${ANSI_CYAN}Ctrl+D${ANSI_RESET}       Delete character / Exit if line empty\n`);
  repl.print(`  ${ANSI_CYAN}Ctrl+L${ANSI_RESET}       Clear screen\n`);
  repl.print(`  ${ANSI_CYAN}Ctrl+T${ANSI_RESET}       Swap characters\n`);
  repl.print(`  ${ANSI_CYAN}Up/Down${ANSI_RESET}      Navigate history\n`);
  repl.print(`  ${ANSI_CYAN}Tab${ANSI_RESET}          Auto-complete / accept suggestion\n`);
  repl.print(`  ${ANSI_CYAN}Right/End${ANSI_RESET}    Accept inline suggestion\n`);
  repl.print(`\n${ANSI_BOLD}Special Variables:${ANSI_RESET}\n`);
  repl.print(`  ${ANSI_CYAN}_${ANSI_RESET}            Last expression result\n`);
  repl.print(`  ${ANSI_CYAN}_error${ANSI_RESET}       Last error\n`);
  repl.print("\n");
  return ReplResult.SkipEval;
}

function cmdCopy(repl: Pinned<Repl>, args: Bytes): ReplResult {
  const code = trim(args, letters(" \t"));
  if (code.length === 0) {
    // .copy with no args - copy _ (last result) to clipboard
    const result = failureOf(() => repl.copyValueToClipboard(repl.lastResult), ThrownJsError);
    if (result instanceof ThrownJsError) {
      const err = result.error;
      if (repl.global !== null) {
        const exc = jsGlobalObjectTakeException(err);
        repl.setLastError(exc);
        repl.printJsError(exc);
      }
    }
    return ReplResult.SkipEval;
  }
  // .copy <code> - evaluate and copy result to clipboard instead of printing
  repl.evaluateAndCopy(code);
  return ReplResult.SkipEval;
}

function cmdExit(given: Pinned<Repl>, given2: Bytes): ReplResult {
  return ReplResult.ExitRepl;
}

function cmdClear(repl: Pinned<Repl>, given: Bytes): ReplResult {
  // Clear screen
  repl.write(bytesOf(CURSOR_CLEAR_SCREEN));
  repl.write(bytesOf(CURSOR_CLEAR_SCROLLBACK));
  repl.write(bytesOf(CURSOR_HOME));
  return ReplResult.SkipEval;
}

function cmdLoad(repl: Pinned<Repl>, args: Bytes): ReplResult {
  const filename = trim(args, letters(" \t"));
  if (filename.length === 0) {
    repl.printError("Usage: .load <filename>\n");
    return ReplResult.SkipEval;
  }
  const bytes = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), filename), ThrownSysErrorError);
  if (bytes instanceof ThrownSysErrorError) {
    const err = bytes.error;
    repl.printError(`${displayed(err)}\n`);
    return ReplResult.SkipEval;
  }
  const content = bytes.bytes();
  repl.print(`${ANSI_DIM}Loading ${asUtf8(filename)}...${ANSI_RESET}\n`);
  repl.evaluateAndPrint(content);
  return ReplResult.SkipEval;
}

function cmdSave(repl: Pinned<Repl>, args: Bytes): ReplResult {
  const filename = trim(args, letters(" \t"));
  if (filename.length === 0) {
    repl.printError("Usage: .save <filename>\n");
    return ReplResult.SkipEval;
  }
  // Build content
  const content = pinned(new Buf());
  for (const entry of repl.history.entries.all()) {
    content.add(entry);
    content.push(10);
  }
  const result = caught(() => openA(filename, WRONLY | CREAT | TRUNC, 420), ThrownSysErrorError);
  if (result instanceof ThrownSysErrorError) {
    const err = result.error;
    repl.printError(`${displayed(err)}\n`);
    return ReplResult.SkipEval;
  }
  const fd = result as i32;
  const file: Pinned<File> = File.fromFd(fd);
  using file2: Pinned<File> = file;
  const result2 = failureOf(() => file.writeAll(content.bytes()), ThrownSysErrorError);
  if (!!(result2 instanceof ThrownSysErrorError)) {
    const err = result2.error;
    repl.printError(`${displayed(err)}\n`);
    return ReplResult.SkipEval;
  }
  repl.print(`${ANSI_GREEN}Session saved to ${asUtf8(filename)}${ANSI_RESET}\n`);
  return ReplResult.SkipEval;
}

function cmdEditor(repl: Pinned<Repl>, given: Bytes): ReplResult {
  if (repl.inputMode === InputMode.Multiline) return ReplResult.SkipEval;
  repl.print(`${ANSI_DIM}// Entering editor mode (Ctrl+D to finish, Ctrl+C to cancel)${ANSI_RESET}\n`);
  repl.inputMode = InputMode.Editor;
  repl.editorBuffer.length = 0;
  return ReplResult.SkipEval;
}

function cmdBreak(repl: Pinned<Repl>, given: Bytes): ReplResult {
  "use inline";
  repl.lineEditor.clear();
  repl.multilineBuffer.length = 0;
  repl.suggestion.length = 0;
  repl.inputMode = InputMode.Normal;
  return ReplResult.SkipEval;
}

function cmdHistory(repl: Pinned<Repl>, given: Bytes): ReplResult {
  repl.print(`\n${ANSI_BOLD}Command History:${ANSI_RESET}\n`);
  const start = repl.history.entries.length > 20 ? repl.history.entries.length - 20 : 0;
  const count = repl.history.entries.length - start;
  for (let i = 0; i < count; i++) {
    const entry = repl.history.entries.room[start + i];
    const i2 = i + start;
    const how = Formatter.with(671088672, 4, null);
    repl.print(`  ${ANSI_DIM}${how.number(String(i2 + 1))}${ANSI_RESET}  ${asUtf8(entry)}\n`);
  }
  repl.print("\n");
  return ReplResult.SkipEval;
}

const enum InputMode {
  Normal,
  Multiline,
  Editor,
}

/** A terminal cell, in rows below the row that holds the prompt. */
class ScreenPos implements Value {
  constructor(
    readonly row: usize,
    readonly col: usize,
  ) {}

  withCol(value: usize): ScreenPos {
    "use inline";
    return new ScreenPos(this.row, value);
  }

  static default(): ScreenPos {
    return new ScreenPos(0, 0);
  }

  nextRow(): ScreenPos {
    return new ScreenPos(this.row + 1, 0);
  }
}

/** Follows where the terminal puts text written after the prompt. */
class Layout implements Value {
  constructor(
    public width: usize,
    public pos: ScreenPos,
  ) {}

  /** Lays out `text` and returns the cell its first glyph went to, or `next` for empty text. */
  advance(this: Pinned<Layout>, text: Bytes): ScreenPos {
    let first: ScreenPos | null = null;
    while (text.length !== 0) {
      const room = Math.max(this.width - this.pos.col, 0);
      let fits: usize = indexAtWidth(text, room);
      if (fits === 0) {
        // Like the terminal, a glyph that does not fit (a wide one) starts the next row.
        if (this.pos.col > 0) {
          this.pos = this.pos.nextRow();
          continue;
        }
        // Wider than the whole terminal.
        fits = text.length;
      }
      const chunk = text.subarray(0, fits);
      const rest = text.subarray(fits);
      const columns = widthOfUtf8(chunk);
      if (columns > 0) {
        if (first === null) first = this.pos;
      }
      this.pos = this.pos.withCol(this.pos.col + columns);
      text = rest;
    }
    return first ?? this.next();
  }

  /** The cell the next glyph goes to. A full row counts as wrapped; `refreshLine` makes that so. */
  next(this: Pinned<Layout>): ScreenPos {
    "use inline";
    if (this.pos.col >= this.width) return this.pos.nextRow();
    return this.pos;
  }
}

/** What `refreshLine` last drew on the terminal. The REPL has one only when it is on a terminal. */
class Drawing implements Value {
  constructor(
    /** Last width the terminal reported. */
    public width: u16,
    /** Where the terminal cursor was left. */
    public cursor: ScreenPos,
    /** The cell after the last character of the line (the ghost text is not counted). */
    public end: ScreenPos,
  ) {}

  copy(): Drawing {
    return new Drawing(this.width, this.cursor, this.end);
  }

  static new(): Pinned<Drawing> {
    "use inline";
    return new Drawing(80, ScreenPos.default(), ScreenPos.default());
  }

  updateWidth(this: Pinned<Drawing>): void {
    const size = fileWinsize(fileFrom(fdStdout()));
    if (size !== null) {
      if (size.col > 0) this.width = size.col;
    }
  }

  /** The input is gone from the screen; the next redraw starts where the cursor is. */
  erased(this: Pinned<Drawing>): void {
    "use inline";
    this.cursor = ScreenPos.default();
    this.end = ScreenPos.default();
  }
}

export class Repl implements Value {
  constructor(
    readonly lineEditor: Inline<Pinned<LineEditor>>,
    readonly history: Inline<Pinned<History>>,
    readonly multilineBuffer: Inline<Pinned<Buf>>,
    readonly editorBuffer: Inline<Pinned<Buf>>,
    /** Remainder of the current inline completion (not the full word); empty when none. */
    readonly suggestion: Inline<Pinned<Buf>>,
    public inputMode: InputMode,
    public running: boolean,
    public useColors: boolean,
    /** `null` when stdin or stdout is not a terminal; the input is then never redrawn. */
    public drawing: Pinned<Drawing> | null,
    public ctrlCPressed: boolean,
    readonly stdinBuf: Inline<Bytes, 256>,
    public stdinBufStart: usize,
    public stdinBufEnd: usize,
    public vm: VirtualMachine | null,
    public global: true | null,
    public lastResult: JSValue,
    public ttyState: State,
  ) {}

  static init(): Pinned<Repl> {
    return new Repl(
      LineEditor.init().moved(),
      History.init().moved(),
      new Buf(),
      new Buf(),
      /* suggestion */ new Buf(),
      InputMode.Normal,
      /* running */ false,
      /* useColors */ false,
      /* drawing */ null,
      /* ctrlCPressed */ false,
      /* stdinBuf */ new Uint8Array(256),
      /* stdinBufStart */ 0,
      /* stdinBufEnd */ 0,
      /* vm */ null,
      /* global */ null,
      /* lastResult */ JSVALUE_UNDEFINED,
      State.new(),
    );
  }

  setLastResult(this: Pinned<Repl>, value: JSValue): void {
    "use inline";
    // Assignment drops the previous guard (= unprotect old). `protected()`
    // on `undefined` is a C++ no-op, so the is_undefined() gate is elided.
    this.lastResult = value;
  }

  setLastError(this: Pinned<Repl>, value: JSValue): void {
    "use inline";
  }

  setupTerminal(this: Pinned<Repl>): void {
    if (!(isStdoutTty() && isStdinTty())) {
      this.useColors = false;
      return;
    }
    this.drawing = Drawing.new();
    // Check for NO_COLOR
    this.useColors = !(NO_COLOR.get() ?? false);
    // Enable raw mode
    const ref = new Ref<State>(this.ttyState);
    setMode(ref, 0, Mode.Raw, SetAttrWhen.Drain);
    this.ttyState = ref.value;
  }

  restoreTerminal(this: Pinned<Repl>): void {
    "use inline";
    const ref = new Ref<State>(this.ttyState);
    setMode(ref, 0, Mode.Normal, SetAttrWhen.Drain);
    this.ttyState = ref.value;
  }

  /** Drive the loop until `promise` settles; `true` if a SIGINT (see `sigint_handler`) cut the wait short. */
  static waitForPromiseOrSigint(vm: VirtualMachine, promise: JSObject): boolean {
    Relaxed.store(SIGINT_DURING_WAIT, 0, false);
    while (jsPromiseStatus(promise) === Status.Pending) {
      if (Ordered.exchange(SIGINT_DURING_WAIT, 0, false)) return true;
      vm.eventLoop.tick();
      if (jsPromiseStatus(promise) === Status.Pending && !Ordered.load(SIGINT_DURING_WAIT, 0)) vm.eventLoop.autoTick();
    }
    return false;
  }

  write(this: Pinned<Repl>, data: Bytes): void {
    "use inline";
    let result: true | ThrownErrorError;
    try {
      coreOutputWriter().writeAll(data);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      result = e;
    }
  }

  print(this: Pinned<Repl>, args: string): void {
    "use inline";
    failureOf(() => writerWriteFmt(coreOutputWriter(), args), ThrownErrorError);
  }

  printError(this: Pinned<Repl>, args: string): void {
    if (this.useColors) {
      const w = coreOutputWriter();
      failureOf(() => w.writeAll(bytesOf(RED)), ThrownErrorError);
      failureOf(() => writerWriteFmt(w, args), ThrownErrorError);
      failureOf(() => w.writeAll(bytesOf(ANSI_RESET)), ThrownErrorError);
      return;
    }
    failureOf(() => writerWriteFmt(coreOutputWriter(), args), ThrownErrorError);
  }

  readByte(this: Pinned<Repl>): u8 | null {
    if (this.stdinBufStart < this.stdinBufEnd) {
      const b = this.stdinBuf[this.stdinBufStart];
      this.stdinBufStart++;
      return b;
    }
    const n2 = caught(() => read(fdStdin(), this.stdinBuf), ThrownSysErrorError);
    if (n2 instanceof ThrownSysErrorError) return null;
    const n: usize = n2;
    if (n === 0) return null;
    this.stdinBufStart = 1;
    this.stdinBufEnd = n;
    return this.stdinBuf[0];
  }

  readKey(this: Pinned<Repl>): Key | null {
    const byte = this.readByte();
    if (byte === null) return null;
    // Handle escape sequences
    if (byte === 27) {
      // ESC
      const second = this.readByte();
      if (second === null) return { kind: KeyKind.Escape };
      if (second === ch("[")) {
        // CSI
        const third = this.readByte();
        if (third === null) return { kind: KeyKind.Escape };
        switch (third) {
          case ch("A"):
            return { kind: KeyKind.ArrowUp };
          case ch("B"):
            return { kind: KeyKind.ArrowDown };
          case ch("C"):
            return { kind: KeyKind.ArrowRight };
          case ch("D"):
            return { kind: KeyKind.ArrowLeft };
          case ch("H"):
            return { kind: KeyKind.Home };
          case ch("F"):
            return { kind: KeyKind.End };
          case ch("1"):
          case ch("2"):
          case ch("3"):
          case ch("4"):
          case ch("5"):
          case ch("6"): {
            const fourth = this.readByte();
            if (fourth === null) {
              return { kind: KeyKind.Unknown };
            } else if (fourth === ch("~")) {
              switch (third) {
                case ch("1"):
                  return { kind: KeyKind.Home };
                case ch("2"):
                  // insert
                  return { kind: KeyKind.Unknown };
                case ch("3"):
                  return { kind: KeyKind.Delete };
                case ch("4"):
                  return { kind: KeyKind.End };
                case ch("5"):
                  return { kind: KeyKind.PageUp };
                case ch("6"):
                  return { kind: KeyKind.PageDown };
                default:
                  return { kind: KeyKind.Unknown };
              }
            } else if (fourth === ch(";")) {
              const modifier = this.readByte();
              if (modifier === null) return { kind: KeyKind.Unknown };
              const dir = this.readByte();
              if (dir === null) return { kind: KeyKind.Unknown };
              if (modifier === ch("5") || modifier === ch("3")) {
                if (dir === ch("C")) return { kind: KeyKind.AltRight };
                if (dir === ch("D")) return { kind: KeyKind.AltLeft };
                return { kind: KeyKind.Unknown };
              }
              return { kind: KeyKind.Unknown };
            } else {
              return { kind: KeyKind.Unknown };
            }
          }
          default:
            return { kind: KeyKind.Unknown };
        }
      }
      if (second === ch("O")) {
        // SS3
        const third = this.readByte();
        if (third === null) return { kind: KeyKind.Escape };
        return third === ch("H") ? { kind: KeyKind.Home } : third === ch("F") ? { kind: KeyKind.End } : { kind: KeyKind.Unknown };
      }
      if (second === ch("b")) return { kind: KeyKind.AltB };
      if (second === ch("d")) return { kind: KeyKind.AltD };
      if (second === ch("f")) return { kind: KeyKind.AltF };
      if (second === 127) return { kind: KeyKind.AltBackspace };
      return { kind: KeyKind.Escape };
    }
    // Multi-byte UTF-8: assemble the whole sequence so it is inserted as
    // one unit. A lone/invalid lead byte yields a length of 0; fall back to
    // reading it as a single raw byte so it is still dropped (not split).
    const seqLen = utf8ByteSequenceLength(byte);
    if (seqLen > 1) {
      const bytes = zeros(4);
      bytes[0] = byte;
      const count = Math.min(4, seqLen);
      for (let i = 1; i < count; i++) {
        const cont = this.readByte();
        if (cont === null) {
          // Stream ended mid-sequence; drop the truncated bytes.
          return { kind: KeyKind.Unknown };
        }
        // A byte that is not a continuation byte (0x80..=0xBF) means the
        // sequence is malformed; drop the lead bytes but push this one
        // back so the next read_key sees it (it starts a new keystroke).
        if ((cont & 192) !== 128) {
          this.stdinBufStart--;
          return { kind: KeyKind.Unknown };
        }
        bytes[i] = cont;
      }
      // Reject overlong encodings, surrogates, and values above U+10FFFF,
      // which pass the continuation-byte shape check but are not valid
      // UTF-8. Keeping the buffer valid avoids feeding bad bytes to the
      // highlighter and parser.
      if (!isValidUtf8(bytes.subarray(0, seqLen))) return { kind: KeyKind.Unknown };
      return { kind: KeyKind.Text, first: kept(bytes), second: seqLen };
    }
    return keyFromByte(byte);
  }

  getPrompt(this: Pinned<Repl>): Bytes {
    "use inline";
    if (this.inputMode !== InputMode.Normal) {
      if (this.useColors) return letters("\u001b[2m... \u001b[0m");
      return letters("... ");
    }
    if (this.useColors) return letters("\u001b[2m\xe2\x9d\xaf\u001b[0m ");
    return letters("> ");
  }

  getPromptLength(this: Pinned<Repl>): usize {
    "use inline";
    // "... "
    if (this.inputMode !== InputMode.Normal) return 4;
    // "> " or "\u{276f} "
    return 2;
  }

  /** The ghost text is only drawn while the cursor is at the end of the line. */
  drawnSuggestion(this: Pinned<Repl>): Bytes {
    "use inline";
    if (this.useColors && this.lineEditor.cursor === this.lineEditor.buffer.length) return this.suggestion.bytes();
    return NOTHING;
  }

  /** Call `leaveInput` before printing anything below the input this draws. */
  refreshLine(this: Pinned<Repl>): void {
    // Non-TTY never redraws (like node): per-key redraws wedge write(2) on a full socketpair.
    const drawing = this.drawing;
    if (drawing === null) {
      if (this.lineEditor.buffer.length === 0 && this.inputMode === InputMode.Normal) {
        flush();
        this.write(this.getPrompt());
        flush();
      }
      return;
    }
    const drawing2 = pinned(drawing.copy());
    // Flush any buffered output (e.g., from console.log in JS) before drawing prompt
    flush();
    // Every redraw, so that a resize is picked up.
    drawing2.updateWidth();
    const width = drawing2.width;
    const prompt = this.getPrompt();
    const promptLen = this.getPromptLength();
    const line = this.lineEditor.getLine();
    // Erase the previous drawing from the prompt's row down.
    if (drawing2.cursor.row > 0) {
      this.print(`${CSI}${drawing2.cursor.row}A`);
    }
    this.write(letters("\r"));
    this.write(bytesOf(CURSOR_CLEAR_BELOW));
    // Write prompt
    this.write(prompt);
    // Write line with syntax highlighting
    if (this.useColors && line.length !== 0 && line.length <= 0x800) this.writeHighlighted(line);
    else this.write(line);
    const ghost = this.drawnSuggestion();
    if (ghost.length !== 0) {
      this.write(bytesOf(ANSI_DIM));
      this.write(ghost);
      this.write(bytesOf(ANSI_RESET));
    }
    const at = this.lineEditor.cursor;
    const beforeCursor = line.subarray(0, at);
    const afterCursor = line.subarray(at);
    const layout = pinned(new Layout(width, new ScreenPos(0, promptLen)));
    layout.advance(beforeCursor);
    let cursor = layout.advance(afterCursor);
    const end = layout.next();
    // Only drawn with the cursor at the end of the line, so the cursor sits on the ghost.
    if (ghost.length !== 0) cursor = layout.advance(ghost);
    // Terminals defer the wrap after the last column; force it to match `layout`.
    if (layout.pos.col >= width) {
      this.write(letters("\n"));
      layout.pos = layout.pos.nextRow();
    }
    if (layout.pos.row > cursor.row) {
      this.print(`${CSI}${layout.pos.row - cursor.row}A`);
    }
    this.write(letters("\r"));
    if (cursor.col > 0) {
      this.print(`${CSI}${cursor.col}C`);
    }
    drawing2.cursor = cursor;
    drawing2.end = end;
    this.drawing = drawing2.copy();
    flush();
  }

  /** Erases the ghost, writes `echo` after the line, and moves to the start of the row below it. */
  leaveInput(this: Pinned<Repl>, echo: Bytes): void {
    // False once a line that ends exactly at the right edge has left the cursor on a fresh row.
    let onInputRow: boolean = true;
    const drawing2 = this.drawing;
    if (drawing2 !== null) {
      const { cursor, end } = drawing2;
      if (this.drawnSuggestion().length !== 0) {
        // Nothing but the ghost follows the cursor.
        this.write(bytesOf(CURSOR_CLEAR_BELOW));
        onInputRow = cursor.col > 0;
      } else {
        if (end.row > cursor.row) {
          this.print(`${CSI}${end.row - cursor.row}B`);
        }
        this.write(letters("\r"));
        if (end.col > 0) {
          this.print(`${CSI}${end.col}C`);
        }
        onInputRow = end.col > 0;
      }
    }
    this.write(echo);
    if (onInputRow || echo.length !== 0) this.write(letters("\n"));
    this.suggestion.length = 0;
    const drawing = this.drawing;
    if (drawing !== null) drawing.erased();
  }

  /** Walks `a.b.c` via property gets, not the evaluator (so `_` is untouched). */
  resolveObjectExpr(this: Pinned<Repl>, expr: Bytes): JSValue {
    if (this.global === null) return JSVALUE_UNDEFINED;
    if (expr.length === 0) return JSVALUE_UNDEFINED;
    let current = toJsValue();
    const iterator = split(expr, letters("."));
    let count = 0;
    for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
      const i = count++;
      // Top-level `this` evaluates to globalThis in the REPL, which is where the walk starts.
      if (i === 0 && isText(part, "this")) continue;
      if (!isIdentifier(part) || current.isUndefinedOrNull()) return JSVALUE_UNDEFINED;
      current = Bun__REPL__getProperty(current, part);
    }
    return current;
  }

  updateSuggestion(this: Pinned<Repl>): void {
    this.suggestion.length = 0;
    if (this.drawing === null || !this.useColors) return;
    if (this.inputMode !== InputMode.Normal) return;
    const line = pinned(Buf.of(this.lineEditor.getLine()));
    if (this.lineEditor.cursor !== line.length) return;
    if (line.length === 0 || line.room[0] === ch(".")) return;
    const ctx = parseCompletionContext(line.bytes(), this.lineEditor.cursor);
    if (ctx === null) return;
    if ((ctx.prefix.length === 0 && ctx.objectExpr.length === 0) || endsInsideString([line.bytes()])) return;
    if (this.global === null) return;
    let target = JSVALUE_UNDEFINED;
    if (ctx.objectExpr.length !== 0) {
      target = this.resolveObjectExpr(ctx.objectExpr);
      if (target.isUndefinedOrNull()) return;
    }
    const completions = Bun__REPL__getCompletions(target, ctx.prefix);
    let bestLen: usize = USIZE_MAX;
    if (!completions.isUndefinedOrNull() && jsValueIsArray(completions)) {
      const result = caught(() => jsValueGetLength(completions), ThrownJsError);
      let len: u32;
      if (!(result instanceof ThrownJsError)) {
        const n = result;
        len = int(n & 0xffffffffn);
      } else {
        jsGlobalObjectClearException();
        len = 0;
      }
      for (let idx = 0; idx < len; idx++) {
        let result: JSValue | ThrownJsError;
        try {
          result = jsValueGetIndex(completions, idx);
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          result = e;
        }
        if (result instanceof ThrownJsError) {
          jsGlobalObjectClearException();
          continue;
        }
        const v = result;
        if (!jsValueIsString(v)) continue;
        const s = caught(() => jsValueToUtf8(v), ThrownJsError);
        if (s instanceof ThrownJsError) {
          jsGlobalObjectClearException();
          continue;
        }
        const name = utf8BytesSlice(s);
        const rest = stripPrefixBytes(name, ctx.prefix);
        if (rest === null) continue;
        // Skips keys like `"foo-bar"` or `"0"`, which can't follow a `.`.
        if (rest.length === 0 || !isIdentifier(name)) continue;
        if (name.length < bestLen) {
          bestLen = name.length;
          this.suggestion.length = 0;
          this.suggestion.add(rest);
          if (ctx.prefix.length === 0) break;
        }
      }
    }
    if (this.suggestion.length === 0 && ctx.objectExpr.length === 0 && ctx.prefix.length !== 0) {
      for (const kw of JS_KEYWORDS) {
        if (kw.length > ctx.prefix.length && startsWith(kw, ctx.prefix) && kw.length < bestLen) {
          bestLen = kw.length;
          this.suggestion.length = 0;
          this.suggestion.add(kw.subarray(ctx.prefix.length));
        }
      }
      // skip REPL dot-commands
      return;
    }
  }

  acceptSuggestion(this: Pinned<Repl>): boolean {
    if (this.suggestion.length === 0) return false;
    const sugg = pinned(this.suggestion.taken());
    this.lineEditor.insertSlice(sugg.bytes());
    this.suggestion.become(sugg);
    this.suggestion.length = 0;
    return true;
  }

  writeHighlighted(this: Pinned<Repl>, text: Bytes): void {
    const writer = coreOutputWriter();
    const highlighter = new QuickAndDirtyJavaScriptSyntaxHighlighter(text, new HighlighterOptions(true, false, false));
    if (failureOf(() => writerWriteFmt(writer, displayed(highlighter)), ThrownErrorError) instanceof ThrownErrorError) {
      failureOf(() => writer.writeAll(text), ThrownErrorError);
    }
  }

  evaluateAndPrint(this: Pinned<Repl>, code: Bytes): void {
    if (this.global === null) return;
    const vm = this.vm;
    if (vm === null) return;
    // Transform the code using REPL mode (hoists declarations, wraps result in { value: expr })
    const transformedCode = this.transformForRepl(code);
    if (transformedCode === null) {
      // Transform failed, try evaluating raw code (for syntax errors, etc.)
      this.evaluateRaw(code);
      return;
    }
    // Evaluate the transformed code
    let exception = JSVALUE_UNDEFINED;
    const ref = new Ref<JSValue>(exception);
    const bunREPLEvaluate = Bun__REPL__evaluate(transformedCode, letters("[repl]"), ref);
    exception = ref.value;
    // Check for exception
    if (!exception.isUndefined() && !exception.isNull()) {
      this.setLastError(exception);
      this.printJsError(exception);
      return;
    }
    // Handle async IIFE results - wait for promise to resolve
    let resolvedResult = bunREPLEvaluate;
    const promise = bunREPLEvaluate.asPromise();
    if (promise !== null) {
      // Mark as handled BEFORE waiting to prevent unhandled rejection output
      jsPromiseSetHandled(promise);
      // Temporarily re-enable signal delivery so Ctrl+C can interrupt
      // the blocking waitForPromise call
      using this_ = pinned(enableSignalsDuringWait(this));
      // Wait for the promise to settle, or for a SIGINT.
      if (Repl.waitForPromiseOrSigint(vm, promise)) {
        this_.value.print("\n");
        return;
      }
      // Check promise status after waiting
      switch (jsPromiseStatus(promise)) {
        case Status.Fulfilled:
          resolvedResult = jsPromiseResult(promise);
          break;
        case Status.Rejected: {
          const rejection = jsPromiseResult(promise);
          this_.value.setLastError(rejection);
          // Set _error on the global object
          const globalThis = toJsValue();
          jsValuePut<Bytes>(globalThis, letters("_error"), rejection);
          this_.value.printJsError(rejection);
          return;
        }
        default:
          // Interrupted by signal or timed out
          this_.value.print("\n");
          return;
      }
    }
    // Extract the value from the result wrapper { value: expr }
    // The REPL transform wraps the last expression in { value: expr }
    let actualResult = resolvedResult;
    if (jsValueIsObject(resolvedResult)) {
      // Wrapper is REPL-built { __proto__: null, value: ... } so getOwn shouldn't throw,
      // but if it does, propagate as a REPL error.
      let v: JSValue | null | ThrownJsError;
      try {
        v = jsValueGetOwn(resolvedResult, CoreString.staticString("value"));
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        v = e;
      }
      if (v instanceof ThrownJsError) {
        const err = v.error;
        const exc = jsGlobalObjectTakeException(err);
        this.setLastError(exc);
        this.printJsError(exc);
        vm.tick();
        return;
      }
      const maybeValue = v;
      if (maybeValue !== null) actualResult = maybeValue;
    }
    // Store and print result
    this.setLastResult(actualResult);
    // Set _ to the last result (only if not undefined)
    // Use the global object as JSValue and put the property on it
    if (!actualResult.isUndefined()) {
      const globalThis = toJsValue();
      jsValuePut<Bytes>(globalThis, letters("_"), actualResult);
    }
    if (actualResult.isUndefined()) {
      if (this.useColors) {
        this.print(`${ANSI_DIM}undefined${ANSI_RESET}\n`);
      } else {
        this.print("undefined\n");
      }
    } else {
      this.printFormattedValue(actualResult);
    }
    // Tick the event loop to handle any pending work
    vm.tick();
  }

  /**
   * Evaluate a script from `bun repl -e/--eval` or `-p/--print` non-interactively.
   * Uses the REPL transform pipeline (TypeScript/JSX, top-level await, object literal
   * wrapping, declaration hoisting), drains the event loop, and optionally prints the
   * result to stdout. Errors are written to stderr.
   * Returns true if an error occurred (the caller should set exit_code=1 and
   * skip onBeforeExit); false on success (caller preserves process.exitCode).
   */
  evalScript(this: Pinned<Repl>, code: Bytes, printResult: boolean): boolean {
    if (this.global === null) return true;
    const vm = this.vm;
    if (vm === null) return true;
    const noColor = NO_COLOR.get() ?? false;
    this.useColors = enableAnsiColorsStdout() && !noColor;
    const stderrColors = enableAnsiColorsStderr() && !noColor;
    // Empty / whitespace-only script: nothing to do (matches `node -e ""`)
    if (trim(code, letters(" \t\n\r")).length === 0) {
      if (printResult) {
        if (this.useColors) {
          this.print(`${ANSI_DIM}undefined${ANSI_RESET}\n`);
        } else {
          this.print("undefined\n");
        }
      }
      return false;
    }
    const transformedCode = this.transformForRepl(code);
    if (transformedCode === null) {
      // Transform failed — fall back to raw evaluation for the error message
      let exception = JSVALUE_UNDEFINED;
      const ref = new Ref<JSValue>(exception);
      Bun__REPL__evaluate(code, letters("[eval]"), ref);
      exception = ref.value;
      if (!exception.isUndefined() && !exception.isNull()) this.printJsErrorTo(exception, errorWriter(), stderrColors);
      return true;
    }
    let exception = JSVALUE_UNDEFINED;
    const ref = new Ref<JSValue>(exception);
    const bunREPLEvaluate = Bun__REPL__evaluate(transformedCode, letters("[eval]"), ref);
    exception = ref.value;
    if (!exception.isUndefined() && !exception.isNull()) {
      this.printJsErrorTo(exception, errorWriter(), stderrColors);
      return true;
    }
    // If the transform wrapped in an async IIFE (top-level await), wait for it
    let resolvedResult = bunREPLEvaluate;
    const promise = bunREPLEvaluate.asPromise();
    if (promise !== null) {
      jsPromiseSetHandled(promise);
      // Interrupted (SIGINT forbids execution) ⇒ handled just below.
      failureOf(() => virtualMachineWaitForPromise(vm, promise), ThrownStopped);
      switch (jsPromiseStatus(promise)) {
        case Status.Fulfilled:
          resolvedResult = jsPromiseResult(promise);
          break;
        case Status.Rejected: {
          const rejection = jsPromiseResult(promise);
          this.printJsErrorTo(rejection, errorWriter(), stderrColors);
          return true;
        }
        default:
          return true;
      }
    }
    // Unwrap the { value: expr } wrapper produced by transform_for_repl
    let actualResult = resolvedResult;
    if (jsValueIsObject(resolvedResult)) {
      let v: JSValue | null | ThrownJsError;
      try {
        v = jsValueGetOwn(resolvedResult, CoreString.staticString("value"));
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        v = e;
      }
      if (v instanceof ThrownJsError) {
        const err = v.error;
        const exc = jsGlobalObjectTakeException(err);
        this.printJsErrorTo(exc, errorWriter(), stderrColors);
        return true;
      }
      const maybeValue = v;
      if (maybeValue !== null) {
        // Protect across tick() in case of GC
        actualResult = maybeValue;
      }
    }
    // Drain the event loop (timers, I/O, etc.) before printing / exiting
    vm.tick();
    while (virtualMachineIsEventLoopAlive(vm)) {
      vm.tick();
      virtualMachineAutoTickActive(vm);
    }
    if (printResult) {
      if (actualResult.isUndefined()) {
        if (this.useColors) {
          this.print(`${ANSI_DIM}undefined${ANSI_RESET}\n`);
        } else {
          this.print("undefined\n");
        }
      } else {
        this.printFormattedValue(actualResult);
      }
    }
    return false;
  }

  /**
   * Evaluate code without REPL transforms (fallback for errors)
   * The C++ Bun__REPL__evaluate handles setting _ and _error
   */
  evaluateRaw(this: Pinned<Repl>, code: Bytes): void {
    if (this.global === null) return;
    let exception = JSVALUE_UNDEFINED;
    const ref = new Ref<JSValue>(exception);
    const result = Bun__REPL__evaluate(code, letters("[repl]"), ref);
    exception = ref.value;
    if (!exception.isUndefined() && !exception.isNull()) {
      this.setLastError(exception);
      this.printJsError(exception);
      return;
    }
    this.setLastResult(result);
    if (!result.isUndefined()) {
      this.printFormattedValue(result);
    } else if (this.useColors) {
      this.print(`${ANSI_DIM}undefined${ANSI_RESET}\n`);
    } else {
      this.print("undefined\n");
    }
    const vm = this.vm;
    if (vm !== null) vm.tick();
  }

  /** Evaluate code and copy the result to clipboard instead of printing it */
  evaluateAndCopy(this: Pinned<Repl>, code: Bytes): void {
    if (this.global === null) return;
    const vm = this.vm;
    if (vm === null) return;
    const transformedCode = this.transformForRepl(code);
    if (transformedCode === null) {
      this.evaluateRaw(code);
      return;
    }
    let exception = JSVALUE_UNDEFINED;
    const ref = new Ref<JSValue>(exception);
    const bunREPLEvaluate = Bun__REPL__evaluate(transformedCode, letters("[repl]"), ref);
    exception = ref.value;
    if (!exception.isUndefined() && !exception.isNull()) {
      this.setLastError(exception);
      this.printJsError(exception);
      return;
    }
    let resolvedResult = bunREPLEvaluate;
    const promise = bunREPLEvaluate.asPromise();
    if (promise !== null) {
      jsPromiseSetHandled(promise);
      using this_ = pinned(enableSignalsDuringWait(this));
      // Wait for the promise to settle, or for a SIGINT.
      if (Repl.waitForPromiseOrSigint(vm, promise)) {
        this_.value.print("\n");
        return;
      }
      switch (jsPromiseStatus(promise)) {
        case Status.Fulfilled:
          resolvedResult = jsPromiseResult(promise);
          break;
        case Status.Rejected: {
          const rejection = jsPromiseResult(promise);
          this_.value.setLastError(rejection);
          this_.value.printJsError(rejection);
          return;
        }
        default:
          return;
      }
    }
    let actualResult = resolvedResult;
    if (jsValueIsObject(resolvedResult)) {
      let v: JSValue | null | ThrownJsError;
      try {
        v = jsValueGetOwn(resolvedResult, CoreString.staticString("value"));
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        v = e;
      }
      if (v instanceof ThrownJsError) {
        const err = v.error;
        const exc = jsGlobalObjectTakeException(err);
        this.setLastError(exc);
        this.printJsError(exc);
        vm.tick();
        return;
      }
      const maybeValue = v;
      if (maybeValue !== null) actualResult = maybeValue;
    }
    this.setLastResult(actualResult);
    if (!actualResult.isUndefined()) {
      const globalThis = toJsValue();
      jsValuePut<Bytes>(globalThis, letters("_"), actualResult);
    }
    let result2: true | ThrownJsError;
    try {
      this.copyValueToClipboard(actualResult);
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result2 = e;
    }
    if (result2 instanceof ThrownJsError) {
      const err = result2.error;
      const exc = jsGlobalObjectTakeException(err);
      this.setLastError(exc);
      this.printJsError(exc);
    }
    vm.tick();
  }

  /**
   * Format a JS value as a string suitable for clipboard.
   * Returns None on allocator OOM; propagates JS exceptions (e.g. throwing getters).
   */
  valueToClipboardString(this: Pinned<Repl>, value: JSValue): Bytes | null {
    if (this.global === null) return null;
    if (value.isUndefined()) return letters("undefined");
    if (value.isNull()) return letters("null");
    // For strings, copy the raw string value (not quoted/JSON-ified)
    if (jsValueIsString(value)) {
      const slice = jsValueToUtf8(value);
      return kept(utf8BytesSlice(slice));
    }
    // For everything else, use Bun.inspect without colors
    const array = pinned(new Buf());
    format2(
      MessageLevel.Log,
      [value],
      new VecU8AsWrite(array),
      new FormatOptions(
        /* enableColors */ false,
        /* addNewline */ false,
        /* flush */ false,
        /* orderedProperties */ false,
        /* quoteStrings */ true,
        /* maxDepth */ 4,
        /* singleLine */ false,
        /* defaultIndent */ 0,
        ErrorDisplayLevel.Full,
      ),
    );
    return array.bytes();
  }

  /**
   * Copy a JS value to the system clipboard via OSC 52.
   * Propagates JS exceptions from value formatting; swallows I/O errors.
   */
  copyValueToClipboard(this: Pinned<Repl>, value: JSValue): void {
    const text = this.valueToClipboardString(value);
    if (text === null) {
      this.printError("Failed to format value for clipboard\n");
      return;
    }
    if (failureOf(() => this.copyToClipboardOsc52(text), ThrownRuntimeErrorError) instanceof ThrownRuntimeErrorError) {
      this.printError("Failed to write to clipboard\n");
      return;
    }
    if (this.useColors) {
      this.print(`${ANSI_DIM}Copied ${text.length} characters to clipboard${ANSI_RESET}\n`);
    } else {
      this.print(`Copied ${text.length} characters to clipboard\n`);
    }
  }

  /** Write text to clipboard using OSC 52 escape sequence. */
  copyToClipboardOsc52(this: Pinned<Repl>, text: Bytes): void {
    let it = text;
    const ref = new Ref<Bytes>(it);
    const first = ansiIteratorNext(ref);
    it = ref.value;
    if (first === null) return;
    if (first.length === text.length) {
      // No ANSI sequences - encode the original directly
      const encoded = pinned(encodeAlloc(text));
      this.write(letters("\u001b]52;c;"));
      this.write(encoded.bytes());
      this.write(letters("\u0007"));
    } else {
      // Has ANSI sequences - collect clean slices then encode
      const clean = pinned(new Buf(text.length));
      clean.add(first);
      for (;;) {
        const ref = new Ref<Bytes>(it);
        const slice = ansiIteratorNext(ref);
        it = ref.value;
        if (slice === null) break;
        clean.add(slice);
      }
      const encoded = pinned(encodeAlloc(clean.bytes()));
      this.write(letters("\u001b]52;c;"));
      this.write(encoded.bytes());
      this.write(letters("\u0007"));
    }
  }

  /** Transform code using the REPL parser (hoists declarations, wraps expressions) */
  transformForRepl(this: Pinned<Repl>, code: Bytes): Bytes | null {
    const vm = this.vm;
    if (vm === null) return null;
    // Skip empty code
    if (code.length === 0 || trim(code, letters(" \t\n\r")).length === 0) return null;
    // Check if code looks like an object literal that would be misinterpreted as a block
    // If code starts with { (after whitespace) and doesn't end with ;
    const isObjectLiteral = isLikelyObjectLiteral(code);
    let processedBuf: Pinned<Buf> | null;
    let processedCode: Bytes;
    if (isObjectLiteral) {
      const v = pinned(new Buf(code.length + 2));
      v.push(ch("("));
      v.add(code);
      v.push(ch(")"));
      processedBuf = v;
      const buf: Pinned<Buf> | null = processedBuf;
      if (buf === null) unreachable();
      processedCode = buf.bytes();
    } else {
      processedBuf = null;
      processedCode = code;
    }
    // Create arena for parsing
    // Set up parser options with repl_mode enabled
    const opts = pinned(ParseParseEntryOptions.init(vm.transpiler.options.jsx.clone(), Loader.Tsx));
    opts.replMode = true;
    // REPL needs all code
    opts.features.deadCodeElimination = false;
    // Enable top-level await in REPL
    opts.features.topLevelAwait = true;
    // Keep `lowerUsing` at its default (true) here even though JavaScriptCore
    // supports `using` / `await using` natively. The REPL transform in
    // `js_parser/repl_transforms.rs` rewrites every top-level `sLocal` into a
    // hoisted `var` + assignment for cross-input persistence, which would
    // silently discard disposal semantics if `using` declarations survived
    // until that pass. Lowering wraps the declaration in `try/finally` first,
    // which the REPL transform passes through intact.
    const define = vm.transpiler.options.define;
    opts.macroRemap = vm.transpiler.options.macroRemap;
    opts.macroContext = Transpiler.macroContext(vm.transpiler, null);
    // Create log for errors
    const log = Log.init();
    // Create source
    const source = pinned(Source.initPathString(letters("[repl]"), processedCode));
    // Parse with REPL transforms
    const parser = caught(() => Parser.init(opts, log, source, define), ThrownJsParserErrorError);
    if (parser instanceof ThrownJsParserErrorError) return null;
    const result2 = caught(() => parser.getParse(), ThrownJsParserErrorError);
    if (result2 instanceof ThrownJsParserErrorError) return null;
    const r = result2;
    if (r.kind !== ResultKind.Ast) return null;
    const ast = r.value;
    // Don't call ast.deinit() - the arena handles cleanup
    // Check for parse errors
    if (log.errors > 0) return null;
    // Print the transformed AST back to JavaScript
    const bufferWriter = pinned(BufferWriter.init());
    const bufferPrinter = pinned(JsPrinterWriter.init(bufferWriter));
    // Create symbol map from ast.symbols
    // Note: `Map.initWithOneList` takes ownership of `ast.symbols`
    // — see Symbol.rs note on the dangling-slice hazard.
    const symbolsMap = pinned(AstSymbolMap.initWithOneList(vecOf(ast.symbols.taken().all())));
    let result3: usize | ThrownJsPrinterErrorError;
    {
      const bufferPrinterPrintAst = printAst(
        bufferPrinter,
        ast,
        symbolsMap,
        source,
        pinned(
          new JsPrinterOptions(
            /* bundling */ false,
            /* toCommonjsRef */ REF_NONE,
            /* toEsmRef */ REF_NONE,
            /* modulePreloadRef */ REF_NONE,
            /* requireRef */ null,
            /* importMetaRef */ REF_NONE,
            /* hmrRef */ REF_NONE,
            Indentation.default(),
            /* sourceMapHandler */ null,
            /* internalSourceMap */ false,
            Target.Browser,
            /* moduleInfo */ null,
            /* inputFilesForDevServer */ null,
            /* commonjsNamedExports */ null,
            /* commonjsNamedExportsDeoptimized */ false,
            /* commonjsModuleExportsAssignedDeoptimized */ false,
            /* commonjsNamedExportsRef */ REF_NONE,
            /* commonjsModuleRef */ REF_NONE,
            /* minifyWhitespace */ false,
            /* minifyIdentifiers */ false,
            /* minifySyntax */ false,
            /* printDceAnnotations */ true,
            /* codeCoverage */ false,
            /* inlineRequireAndImportErrors */ true,
            /* hasRunSymbolRenamer */ false,
            /* requireOrImportMetaSource */ null,
            ModuleType.Unknown,
            /* moduleType */ Format.Esm,
            /* tsEnums */ null,
            /* importMemberBindings */ null,
            /* hasDynamicImportItems */ false,
            /* hasDeferredRequires */ false,
            /* lineOffsetTables */ null,
            /* mangledProps */ null,
          ),
        ),
        true,
        false,
      );
      result3 = bufferPrinterPrintAst;
    }
    if (result3 instanceof ThrownJsPrinterErrorError) return null;
    // Get the written buffer
    const written = bufferPrinter.ctx.getWritten();
    return kept(written);
  }

  printJsError(this: Pinned<Repl>, errorValue: JSValue): void {
    "use inline";
    // Interactive REPL writes everything to stdout (single terminal stream).
    this.printJsErrorTo(errorValue, coreOutputWriter(), this.useColors);
  }

  printJsErrorTo(this: Pinned<Repl>, errorValue: JSValue, writer: Pinned<IoWriter>, enableColors: boolean): void {
    // Buffered: none of the value is printed if formatting throws.
    if (this.global === null) return;
    const buf = pinned(new Buf());
    // Use .Error level for proper error formatting with Bun.inspect
    const result = failureOf(
      () =>
        format2(
          MessageLevel.Error,
          [errorValue],
          new VecU8AsWrite(buf),
          new FormatOptions(
            enableColors,
            /* addNewline */ true,
            /* flush */ false,
            /* orderedProperties */ false,
            /* quoteStrings */ true,
            /* maxDepth */ 4,
            /* singleLine */ false,
            /* defaultIndent */ 0,
            ErrorDisplayLevel.Full,
          ),
        ),
      ThrownJsError,
    );
    if (result instanceof ThrownJsError) {
      // Formatting the error itself threw — clear it to avoid recursion and show a fallback.
      jsGlobalObjectClearException();
      failureOf(() => writer.writeAll(letters("error: [failed to format error]\n")), ThrownErrorError);
      return;
    }
    failureOf(() => writer.writeAll(buf.bytes()), ThrownErrorError);
  }

  /** Format and print a JS value using Bun's console formatter (same as console.log) */
  printFormattedValue(this: Pinned<Repl>, value: JSValue): void {
    if (this.global === null) return;
    const writer = coreOutputWriter();
    // Buffered: none of the value is printed if formatting throws.
    const buf = pinned(new Buf());
    const result = failureOf(
      () =>
        format2(
          MessageLevel.Log,
          [value],
          new VecU8AsWrite(buf),
          new FormatOptions(
            /* enableColors */ this.useColors,
            /* addNewline */ true,
            /* flush */ false,
            /* orderedProperties */ false,
            /* quoteStrings */ true,
            /* maxDepth */ 4,
            /* singleLine */ false,
            /* defaultIndent */ 0,
            ErrorDisplayLevel.Full,
          ),
        ),
      ThrownJsError,
    );
    if (result instanceof ThrownJsError) {
      const err = result.error;
      // A getter on the value threw during inspection — show that error.
      const exc = jsGlobalObjectTakeException(err);
      this.setLastError(exc);
      this.printJsError(exc);
      return;
    }
    failureOf(() => writer.writeAll(buf.bytes()), ThrownErrorError);
  }

  runWithVm(this: Pinned<Repl>, vm: VirtualMachine | null): void {
    this.vm = vm;
    if (vm !== null) this.global = true as true | null;
    this.setupTerminal();
    // Note: defer self.restoreTerminal() — handled in Drop + explicit call at end
    this.history.load();
    // Print welcome message
    this.print(`Welcome to Bun v${VERSION}\n`);
    this.print(`Type ${ANSI_CYAN}.copy [code]${ANSI_RESET} to copy to clipboard. ${ANSI_CYAN}.help${ANSI_RESET} for more info.\n\n`);
    this.running = true;
    this.refreshLine();
    while (this.running) {
      const key = this.readKey();
      if (key === null) {
        // EOF
        this.leaveInput(NOTHING);
        break;
      }
      // Reset double-Ctrl+C state on any other key
      if (key.kind !== KeyKind.CtrlC) this.ctrlCPressed = false;
      switch (key.kind) {
        case KeyKind.Enter:
          this.handleEnter();
          break;
        case KeyKind.CtrlC:
          this.handleCtrlC();
          break;
        case KeyKind.CtrlD: {
          const inputMode = this.inputMode;
          if (inputMode === InputMode.Editor) {
            // Finish editor mode
            this.leaveInput(NOTHING);
            if (this.editorBuffer.length !== 0) {
              const code = pinned(this.editorBuffer.taken());
              this.evaluateAndPrint(code.bytes());
              this.editorBuffer.become(code);
            }
            this.inputMode = InputMode.Normal;
            this.editorBuffer.length = 0;
            this.refreshLine();
          } else if (inputMode === InputMode.Normal && this.lineEditor.buffer.length === 0) {
            this.print("\n");
            this.running = false;
          } else {
            this.lineEditor.deleteChar();
            this.updateSuggestion();
            this.refreshLine();
          }
          break;
        }
        case KeyKind.CtrlL: {
          this.write(bytesOf(CURSOR_CLEAR_SCREEN));
          this.write(bytesOf(CURSOR_HOME));
          const drawing = this.drawing;
          if (drawing !== null) drawing.erased();
          this.refreshLine();
          break;
        }
        case KeyKind.CtrlA:
          this.lineEditor.moveToStart();
          this.suggestion.length = 0;
          this.refreshLine();
          break;
        case KeyKind.CtrlE:
          if (!this.acceptSuggestion()) this.lineEditor.moveToEnd();
          this.updateSuggestion();
          this.refreshLine();
          break;
        case KeyKind.CtrlB:
        case KeyKind.ArrowLeft:
          this.lineEditor.moveLeft();
          this.suggestion.length = 0;
          this.refreshLine();
          break;
        case KeyKind.CtrlF:
        case KeyKind.ArrowRight:
          if (this.lineEditor.cursor !== this.lineEditor.buffer.length || !this.acceptSuggestion()) this.lineEditor.moveRight();
          this.updateSuggestion();
          this.refreshLine();
          break;
        case KeyKind.AltB:
        case KeyKind.AltLeft:
          this.lineEditor.moveWordLeft();
          this.suggestion.length = 0;
          this.refreshLine();
          break;
        case KeyKind.AltF:
        case KeyKind.AltRight:
          this.lineEditor.moveWordRight();
          this.updateSuggestion();
          this.refreshLine();
          break;
        case KeyKind.CtrlU:
          this.lineEditor.deleteToStart();
          this.updateSuggestion();
          this.refreshLine();
          break;
        case KeyKind.CtrlK:
          this.lineEditor.deleteToEnd();
          this.updateSuggestion();
          this.refreshLine();
          break;
        case KeyKind.CtrlW:
        case KeyKind.AltBackspace:
          this.lineEditor.backspaceWord();
          this.updateSuggestion();
          this.refreshLine();
          break;
        case KeyKind.AltD:
          this.lineEditor.deleteWord();
          this.updateSuggestion();
          this.refreshLine();
          break;
        case KeyKind.CtrlT:
          this.lineEditor.swap();
          this.updateSuggestion();
          this.refreshLine();
          break;
        case KeyKind.Backspace:
          this.lineEditor.backspace();
          this.updateSuggestion();
          this.refreshLine();
          break;
        case KeyKind.Delete:
          this.lineEditor.deleteChar();
          this.updateSuggestion();
          this.refreshLine();
          break;
        case KeyKind.ArrowUp:
        case KeyKind.CtrlP: {
          const cur = pinned(Buf.of(this.lineEditor.getLine()));
          const prevLine = this.history.prev(cur.bytes());
          if (prevLine !== null) {
            const prevLine2 = pinned(Buf.of(prevLine));
            this.lineEditor.set(prevLine2.bytes());
            this.suggestion.length = 0;
            this.refreshLine();
          }
          break;
        }
        case KeyKind.ArrowDown:
        case KeyKind.CtrlN: {
          const nextLine = this.history.next();
          if (nextLine !== null) {
            const nextLine2 = pinned(Buf.of(nextLine));
            this.lineEditor.set(nextLine2.bytes());
          } else {
            this.lineEditor.clear();
          }
          this.suggestion.length = 0;
          this.refreshLine();
          break;
        }
        case KeyKind.Tab:
          this.handleTab();
          break;
        case KeyKind.Home:
          this.lineEditor.moveToStart();
          this.suggestion.length = 0;
          this.refreshLine();
          break;
        case KeyKind.End:
          if (!this.acceptSuggestion()) this.lineEditor.moveToEnd();
          this.updateSuggestion();
          this.refreshLine();
          break;
        case KeyKind.Char: {
          const c = key.value;
          this.lineEditor.insert(c);
          this.updateSuggestion();
          this.refreshLine();
          break;
        }
        case KeyKind.Text: {
          const bytes = kept(key.first);
          const len = key.second;
          this.lineEditor.insertSlice(bytes.subarray(0, len));
          this.updateSuggestion();
          this.refreshLine();
          break;
        }
      }
    }
    this.restoreTerminal();
    this.history.save();
  }

  handleEnter(this: Pinned<Repl>): void {
    this.leaveInput(NOTHING);
    const line = pinned(Buf.of(this.lineEditor.getLine()));
    if (this.inputMode === InputMode.Editor) {
      if (trim(line.bytes(), letters(" \t")).length === 0) {
        this.editorBuffer.push(ch("\n"));
      } else {
        this.editorBuffer.add(line.bytes());
        this.editorBuffer.push(10);
      }
      this.lineEditor.clear();
      this.refreshLine();
      return;
    }
    // Check for REPL commands
    if (line.length !== 0 && line.room[0] === ch(".")) {
      const spaceIdx = immutableIndexOfChar(line.bytes(), ch(" "));
      const cmdName = spaceIdx !== null ? line.room.subarray(0, spaceIdx) : line.bytes();
      const args = spaceIdx !== null ? line.room.subarray(spaceIdx + 1, line.length) : NOTHING;
      const cmd = ReplCommand.find(cmdName);
      if (cmd !== null) {
        if (cmd.handler(this, args) === ReplResult.ExitRepl) {
          this.running = false;
          return;
        }
        this.lineEditor.clear();
        this.history.resetPosition();
        this.refreshLine();
        return;
      }
      this.printError(`Unknown command: ${asUtf8(cmdName)}\n`);
      this.print(`Type ${ANSI_CYAN}.help${ANSI_RESET} for available commands\n`);
      this.lineEditor.clear();
      this.refreshLine();
      return;
    }
    // Handle empty line
    if (line.length === 0 && (this.inputMode as InputMode) !== InputMode.Multiline) {
      this.refreshLine();
      return;
    }
    // Check for multi-line input
    let fullCode: Bytes;
    if ((this.inputMode as InputMode) === InputMode.Multiline) {
      this.multilineBuffer.add(line.bytes());
      this.multilineBuffer.push(10);
      fullCode = this.multilineBuffer.bytes();
    } else {
      fullCode = line.bytes();
    }
    if (isIncompleteCode(fullCode)) {
      if ((this.inputMode as InputMode) !== InputMode.Multiline) {
        this.inputMode = InputMode.Multiline;
        this.multilineBuffer.add(line.bytes());
        this.multilineBuffer.push(10);
      }
      this.lineEditor.clear();
      this.refreshLine();
      return;
    }
    // Complete code - evaluate it
    const codeToEval = (this.inputMode as InputMode) === InputMode.Multiline ? kept(this.multilineBuffer.bytes()) : kept(line.bytes());
    this.history.add(trim(codeToEval, letters("\n")));
    this.evaluateAndPrint(codeToEval);
    // Reset state
    this.lineEditor.clear();
    this.multilineBuffer.length = 0;
    this.inputMode = InputMode.Normal;
    this.history.resetPosition();
    this.refreshLine();
  }

  handleCtrlC(this: Pinned<Repl>): void {
    const cancelsLine = this.inputMode === InputMode.Normal && this.lineEditor.buffer.length !== 0;
    this.leaveInput(cancelsLine ? letters("^C") : NOTHING);
    switch (this.inputMode) {
      case InputMode.Editor:
        this.print(`${ANSI_DIM}// Editor mode cancelled${ANSI_RESET}\n`);
        this.inputMode = InputMode.Normal;
        this.editorBuffer.length = 0;
        break;
      case InputMode.Multiline:
        this.inputMode = InputMode.Normal;
        this.multilineBuffer.length = 0;
        break;
      default:
        if (cancelsLine) {
          this.lineEditor.clear();
          break;
        }
        if (this.ctrlCPressed) {
          // Second Ctrl+C on empty line - exit
          this.running = false;
          return;
        }
        this.ctrlCPressed = true;
        this.print(`${ANSI_DIM}(press Ctrl+C again to exit, or Ctrl+D)${ANSI_RESET}\n`);
        break;
    }
    this.history.resetPosition();
    this.refreshLine();
  }

  /** Tab with nothing to complete indents instead. */
  insertTabSpaces(this: Pinned<Repl>): void {
    "use inline";
    this.lineEditor.insertSlice(letters("  "));
    this.refreshLine();
  }

  handleTab(this: Pinned<Repl>): void {
    if (this.suggestion.length !== 0 && this.lineEditor.cursor === this.lineEditor.buffer.length) {
      this.acceptSuggestion();
      this.updateSuggestion();
      this.refreshLine();
      return;
    }
    const line = pinned(Buf.of(this.lineEditor.getLine()));
    // Complete REPL commands
    if (line.length !== 0 && line.room[0] === ch(".")) {
      const matches = pinned(new Vec<Bytes>());
      for (const cmd of REPL_COMMAND_ALL) if (startsWith(cmd.name, line.bytes())) matches.push(cmd.name);
      if (matches.length === 1) {
        this.lineEditor.set(matches.room[0]);
        this.lineEditor.insert(ch(" "));
        this.refreshLine();
      } else if (matches.length > 1) {
        this.leaveInput(NOTHING);
        for (const m of matches.all()) {
          this.print(`  ${ANSI_CYAN}${asUtf8(m)}${ANSI_RESET}\n`);
        }
        this.refreshLine();
      }
      return;
    }
    // Property completion using JSC
    if (this.global === null) {
      this.insertTabSpaces();
      return;
    }
    const cursor = this.lineEditor.cursor;
    // A template literal may have been opened on an earlier line of this input.
    const inputMode = this.inputMode;
    let earlierLines: Bytes;
    switch (inputMode) {
      case InputMode.Normal:
        earlierLines = NOTHING;
        break;
      case InputMode.Multiline:
        earlierLines = this.multilineBuffer.bytes();
        break;
      default:
        earlierLines = this.editorBuffer.bytes();
        break;
    }
    if (endsInsideString([earlierLines, line.room.subarray(0, cursor)])) {
      this.insertTabSpaces();
      return;
    }
    // Mid-identifier (`con|sole`): completing would duplicate the suffix.
    if (cursor < line.length && isWordByte(line.room[cursor])) {
      this.refreshLine();
      return;
    }
    const ctx = parseCompletionContext(line.bytes(), cursor);
    if (ctx === null) {
      this.insertTabSpaces();
      return;
    }
    const wordStart = ctx.prefixStart;
    let target = JSVALUE_UNDEFINED;
    if (ctx.objectExpr.length !== 0) {
      target = this.resolveObjectExpr(ctx.objectExpr);
      if (target.isUndefinedOrNull()) {
        this.insertTabSpaces();
        return;
      }
    }
    const completions = Bun__REPL__getCompletions(target, ctx.prefix);
    if (completions.isUndefined() || !jsValueIsArray(completions)) {
      this.insertTabSpaces();
      return;
    }
    // Get array length
    const result = caught(() => jsValueGetLength(completions), ThrownJsError);
    let len: u64;
    if (!(result instanceof ThrownJsError)) {
      const n = result;
      len = n;
    } else {
      jsGlobalObjectClearException();
      len = 0n;
    }
    if (len === 0n) {
      this.insertTabSpaces();
      return;
    }
    if (len === 1n) {
      // Single completion - insert it
      const result = caught(() => jsValueGetIndex(completions, 0), ThrownJsError);
      let item: JSValue;
      if (!(result instanceof ThrownJsError)) {
        item = result;
      } else {
        jsGlobalObjectClearException();
        item = JSVALUE_UNDEFINED;
      }
      if (jsValueIsString(item)) {
        let utf8Bytes: Utf8Bytes | ThrownJsError;
        try {
          utf8Bytes = jsValueToUtf8(item);
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          utf8Bytes = e;
        }
        if (utf8Bytes instanceof ThrownJsError) {
          jsGlobalObjectClearException();
          return;
        }
        const completion = utf8BytesSlice(utf8Bytes);
        if (isIdentifier(completion)) {
          while (this.lineEditor.cursor > wordStart) this.lineEditor.backspace();
          this.lineEditor.insertSlice(completion);
        }
        this.refreshLine();
        return;
      }
      return;
    }
    if (len <= 50n) {
      // Multiple completions - show them
      this.leaveInput(NOTHING);
      let i: u32 = 0;
      while (i < int(len & 0xffffffffn)) {
        let result: JSValue | ThrownJsError;
        try {
          result = jsValueGetIndex(completions, i);
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          result = e;
        }
        let item: JSValue;
        if (!(result instanceof ThrownJsError)) {
          item = result;
        } else {
          jsGlobalObjectClearException();
          item = JSVALUE_UNDEFINED;
        }
        if (jsValueIsString(item)) {
          let utf8Bytes: Utf8Bytes | ThrownJsError;
          try {
            utf8Bytes = jsValueToUtf8(item);
          } catch (e) {
            if (!(e instanceof ThrownJsError)) throw e;
            utf8Bytes = e;
          }
          if (!(utf8Bytes instanceof ThrownJsError)) {
            this.print(`  ${ANSI_CYAN}${asUtf8(utf8BytesSlice(utf8Bytes))}${ANSI_RESET}\n`);
          } else {
            jsGlobalObjectClearException();
            i = (i + 1) >>> 0;
            continue;
          }
        }
        i = (i + 1) >>> 0;
      }
      this.refreshLine();
      return;
    }
    this.leaveInput(NOTHING);
    this.print(`${ANSI_DIM}${len} completions${ANSI_RESET}\n`);
    this.refreshLine();
  }
}

/**
 * A SIGINT arrived during such a wait: stop waiting (the signal itself interrupts the loop's poll). Not a
 * VM stop — the VM stays usable.
 */
export const SIGINT_DURING_WAIT: Lasting<boolean[]> = only<boolean>(false);

/** Word bytes for the prefix/chain scan; non-ASCII is taken wholesale (a junk prefix matches nothing). */
function isWordByte(c: u8): boolean {
  "use inline";
  return isAsciiAlphanumeric(c) || c === ch("_") || c === ch("$") || c >= 128;
}

/** Fallback suggestions when no global matches the prefix. */
const JS_KEYWORDS: Lasting<Bytes[]> = JS_KEYWORDS_TABLE;

/** Text ends inside string/template content, where completing is noise; `${…}` holes hold code. */
function endsInsideString(parts: Lasting<Bytes[]>): boolean {
  let quote: u8 = 0;
  // Unclosed-brace count of each `${` hole being scanned, innermost last.
  const holes = pinned(new Vec<u32>());
  for (const part of parts) {
    let i: usize = 0;
    while (i < part.length) {
      const c = part[i];
      i++;
      if (quote !== 0) {
        if (c === ch("\\")) {
          i++;
        } else {
          done3: {
            if (c === ch("$")) {
              if (quote === ch("`")) {
                if (i < part.length && part[i] === ch("{")) {
                  i++;
                  holes.push(1);
                  quote = 0;
                  break done3;
                }
              }
            }
            if (c === quote) quote = 0;
          }
        }
      } else {
        switch (c) {
          case ch('"'):
          case ch("'"):
          case ch("`"):
            quote = c;
            break;
          case ch("{"): {
            const last = holes.length - 1;
            if (holes.length > 0) holes.room[last] = (holes.room[last] + 1) >>> 0;
            break;
          }
          case ch("}"): {
            const last = holes.length - 1;
            if (holes.length > 0) {
              holes.room[last] = (holes.room[last] - 1) >>> 0;
              if (holes.room[last] === 0) {
                if (holes.length > 0) holes.pop();
                quote = ch("`");
              }
            }
            break;
          }
        }
      }
    }
  }
  return quote !== 0;
}

/** `console.lo|` → `object_expr = "console"`, `prefix = "lo"`; empty `object_expr` = globalThis. */
class CompletionContext implements Value {
  constructor(
    readonly objectExpr: Bytes,
    readonly prefix: Bytes,
    readonly prefixStart: usize,
  ) {}
}

/** `None` for e.g. `foo().th|`: a property name follows the `.`, so globals/keywords don't apply. */
function parseCompletionContext(line: Bytes, cursor: usize): CompletionContext | null {
  let i: usize = cursor;
  while (i > 0 && isWordByte(line[i - 1])) {
    i--;
  }
  const prefixStart = i;
  const prefix = line.subarray(prefixStart, cursor);
  // A `..` ending at `end` is the tail of a spread (`[...args`, `[...a.b`), not member access.
  const memberDotEndsAt = (end: usize): boolean => end >= 1 && line[end - 1] === ch(".") && (end < 2 || line[end - 2] !== ch("."));
  if (!memberDotEndsAt(i)) return new CompletionContext(NOTHING, prefix, prefixStart);
  // skip the `.`
  i--;
  const chainEnd = i;
  for (;;) {
    const identEnd = i;
    while (i > 0 && isWordByte(line[i - 1])) {
      i--;
    }
    if (i === identEnd) return null;
    if (!memberDotEndsAt(i)) break;
    i--;
  }
  return new CompletionContext(line.subarray(i, chainEnd), prefix, prefixStart);
}

function isIncompleteCode(code: Bytes): boolean {
  let braceCount: i32 = 0;
  let bracketCount: i32 = 0;
  let parenCount: i32 = 0;
  let inString: u8 = 0;
  let inTemplate: boolean = false;
  let escaped: boolean = false;
  for (const ch_ of code) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch_ === ch("\\")) {
      escaped = true;
      continue;
    }
    // Handle strings
    if (inString === 0 && !inTemplate) {
      if (ch_ === ch('"') || ch_ === ch("'")) {
        inString = ch_;
        continue;
      }
      if (ch_ === ch("`")) {
        inTemplate = true;
        continue;
      }
    } else {
      if (inString !== 0 && ch_ === inString) {
        inString = 0;
        continue;
      }
      if (inTemplate && ch_ === ch("`")) {
        inTemplate = false;
        continue;
      }
    }
    // Skip content inside strings
    if (inString !== 0 || inTemplate) continue;
    // Count brackets
    switch (ch_) {
      case ch("{"):
        braceCount = (braceCount + 1) | 0;
        break;
      case ch("}"):
        braceCount = (braceCount - 1) | 0;
        break;
      case ch("["):
        bracketCount = (bracketCount + 1) | 0;
        break;
      case ch("]"):
        bracketCount = (bracketCount - 1) | 0;
        break;
      case ch("("):
        parenCount = (parenCount + 1) | 0;
        break;
      case ch(")"):
        parenCount = (parenCount - 1) | 0;
        break;
    }
  }
  // Incomplete if any unclosed delimiters or unclosed strings
  return inString !== 0 || inTemplate || braceCount > 0 || bracketCount > 0 || parenCount > 0;
}

const VERSION: string = VERSION_STRING;
