"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../../rust/bytes.ts";
import { Formatter, formatted } from "../../../rust/formatting.ts";
import { addAsUtf8 } from "../../../rust/highway.ts";
import { saturatingAddU64, usizeOf } from "../../../rust/integers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { ch, letters, u64, wrapU64 } from "dough";
import { bStringDisplayFmt } from "../../model/bstr/bstring.ts";
import type { Duration } from "../../model/core/time.ts";
import { plural } from "../../sema/driver/format.ts";

const MIN_LINES_FOR_RATE: u64 = 1000n;
const MIN_TIME_WIDTH: usize = "[10.00s]".length;
const LABEL_WIDTH: usize = "compile".length;
const LABEL_END: usize = 1 + MIN_TIME_WIDTH + 1 + LABEL_WIDTH;

export class ExecutableSize implements Value {
  constructor(
    readonly bytes: u64,
    readonly trimmedBytes: u64 | null,
  ) {}
}

export class BuildRows implements Value {
  constructor(
    public bundleTime: Duration,
    readonly checkTime: Duration,
    readonly compileTime: Duration,
    readonly moduleCount: u64,
    readonly lineCount: u64,
    readonly untypedFileCount: u64,
    readonly outfile: Bytes,
    readonly executable: ExecutableSize | null,
    readonly buildId: Bytes | null,
  ) {}
}

function formatTime(time: Duration): string {
  const milliseconds = new Wide(time / 0xf4240n, 0n);
  if (milliseconds.isBelow(new Wide(1000n, 0n))) {
    return `[${milliseconds.text()}ms]`;
  }
  const hundredths = milliseconds.add(new Wide(5n, 0n)).udiv(new Wide(10n, 0n));
  const how = Formatter.with(1761607712, 2, null);
  return `[${hundredths.udiv(new Wide(100n, 0n)).text()}.${how.padded(hundredths.urem(new Wide(100n, 0n)).text())}s]`;
}

function formatTenths(tenths: u64, unit: string): string {
  return `${tenths / 10n}.${tenths % 10n}${unit}`;
}

function formatMegabytes(bytes: u64): string {
  "use inline";
  return formatTenths(saturatingAddU64(bytes, 50000n) / 0x186a0n, " MB");
}

export function formatExecutableSize(size: ExecutableSize): string {
  const bytes = formatMegabytes(size.bytes);
  const trimmedBytes = size.trimmedBytes;
  if (trimmedBytes !== null) {
    return `${bytes}  (${formatMegabytes(trimmedBytes)} trimmed)`;
  }
  return bytes;
}

export function formatRate(lineCount: u64, time: Duration): string | null {
  if (lineCount < MIN_LINES_FOR_RATE || time === 0n) return null;
  const perSecond = new Wide(lineCount, 0n).mul(new Wide(0x3b9aca00n, 0n)).udiv(new Wide(time, 0n));
  const perSecond2 = !new Wide(0xffffffffffffffffn, 0n).isBelow(perSecond) ? perSecond.low : 0xffffffffffffffffn;
  const number =
    perSecond2 < 1000n
      ? String(perSecond2)
      : perSecond2 >= 1000n && perSecond2 < 0xf420en
        ? formatTenths(wrapU64(perSecond2 + 50n) / 100n, "k")
        : formatTenths(saturatingAddU64(perSecond2, 50000n) / 0x186a0n, "M");
  return number + " lines/s";
}

export function formatLineCount(lineCount: u64): string {
  "use inline";
  return formatted(f => bStringDisplayFmt(plural(usizeOf(lineCount), letters("line"), letters("lines")), f));
}

export function formatUntypedFiles(untypedFileCount: u64): string | null {
  const files = pinned(plural(usizeOf(untypedFileCount), letters("file"), letters("files")));
  const x = untypedFileCount > 0n ? `${formatted(f => bStringDisplayFmt(files, f))} compiled without types` : null;
  return x;
}

function writeSpaces(out: Pinned<Buf>, count: usize): void {
  "use inline";
  out.resize(out.length + count, ch(" "));
}

function writeDimmed(out: Pinned<Buf>, hasColors: boolean, text: Bytes): void {
  "use inline";
  let x: true | null;
  if (hasColors) {
    out.addShort(0x6d325b1b2020n, 6);
    addAsUtf8(out, text);
    out.addShort(0x6d305b1bn, 4);
    x = true;
  } else {
    out.addShort(0x2020n, 2);
    addAsUtf8(out, text);
    x = true;
  }
}

export function writeBuildRows(rows: Pinned<BuildRows>, hasColors: boolean, out: Pinned<Buf>): void {
  const bundle = formatTime(rows.bundleTime);
  const check_ = formatTime(rows.checkTime);
  const compile = formatTime(rows.compileTime);
  const widths = bundle.length;
  const widths2 = check_.length;
  const compileWidths = compile.length;
  let sum: usize = MIN_TIME_WIDTH;
  for (const item of [widths, widths2, compileWidths] as const) sum = Math.max(sum, item);
  const timeWidth = sum + 1;
  const beginRow = (out: Pinned<Buf>, time: string, label: string): void => {
    writeSpaces(out, timeWidth - time.length);
    const number = time.slice(1, time.length - 1);
    let x: true | null;
    if (hasColors) {
      out.addText("\u001b[0m\u001b[2m[\u001b[1m");
      out.addText(number);
      out.addText("\u001b[0m\u001b[2m]\u001b[0m ");
      x = true;
    } else {
      out.push(91);
      out.addText(number);
      out.addShort(0x205dn, 2);
      x = true;
    }
    writeSpaces(out, LABEL_WIDTH - label.length);
    let x3: true | null;
    if (hasColors) {
      out.addShort(0x6d32335b1bn, 5);
      out.addText(label);
      out.addShort(0x20206d305b1bn, 6);
      x3 = true;
    } else {
      out.addText(label);
      out.addShort(0x2020n, 2);
      x3 = true;
    }
  };
  beginRow(out, bundle, "bundle");
  out.add(plural(usizeOf(rows.moduleCount), letters("module"), letters("modules")).bytes());
  out.push(10);
  beginRow(out, check_, "check");
  out.addText(formatLineCount(rows.lineCount));
  const untypedFiles = formatUntypedFiles(rows.untypedFileCount);
  if (untypedFiles !== null) writeDimmed(out, hasColors, bytesOf(untypedFiles));
  out.push(10);
  beginRow(out, compile, "compile");
  let x: true | null;
  if (hasColors) {
    out.addText("\u001b[1m\u001b[34m");
    addAsUtf8(out, rows.outfile);
    out.addShort(0x6d305b1bn, 4);
    x = true;
  } else {
    addAsUtf8(out, rows.outfile);
    x = true;
  }
  const wholeBuild = saturatingAddU64(saturatingAddU64(rows.bundleTime, rows.checkTime), rows.compileTime);
  const executable = rows.executable;
  const size = executable !== null ? formatExecutableSize(executable) : null;
  const all: Lasting<(string | null)[]> = [size, formatRate(rows.lineCount, wholeBuild)];
  const details = pinned(new Vec<string>());
  for (const item of all) {
    if (item === null) continue;
    details.push(item);
  }
  if (details.length !== 0) writeDimmed(out, hasColors, bytesOf(details.all().join("  ")));
  out.push(10);
  const buildId = rows.buildId;
  if (buildId !== null) {
    const label = "build id";
    writeSpaces(out, timeWidth + 1 + LABEL_WIDTH - label.length);
    let x: true | null;
    if (hasColors) {
      out.addShort(0x6d32335b1bn, 5);
      out.addText(label);
      out.addShort(0x6d305b1bn, 4);
      x = true;
    } else {
      out.addText(label);
      x = true;
    }
    writeDimmed(out, hasColors, buildId);
    out.push(10);
  }
}

export function writeNoteRow(label: string, lines: Lasting<Pinned<Buf>[]>, hasColors: boolean, out: Pinned<Buf>): void {
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (index === 0) {
      writeSpaces(out, LABEL_END - label.length);
      let x: true | null;
      if (hasColors) {
        out.addShort(0x6d32335b1bn, 5);
        out.addText(label);
        out.addShort(0x6d305b1bn, 4);
        x = true;
      } else {
        out.addText(label);
        x = true;
      }
    } else {
      writeSpaces(out, LABEL_END);
    }
    writeDimmed(out, hasColors, line.bytes());
    out.push(10);
  }
}
