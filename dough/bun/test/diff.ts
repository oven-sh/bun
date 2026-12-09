"use dough";
import { TextBuilder, utf8Length } from "dough";
import { diffLines, linesOf } from "../diff/lines.ts";
import { DIM, GREEN, isAgent, RED, RESET, WHITE, YELLOW } from "./output.ts";

const wholeUpTo = (): int => (isAgent ? 0 : 2048);
const linesAround = (): int => (isAgent ? 1 : 5);
const longest = (): int => (isAgent ? 1024 : 2048);
const kept = (): int => (isAgent ? 50 : 100);

const enum Kind {
  Equal,
  Changed,
  Skipped,
}

class Segment {
  constructor(
    readonly kind: Kind,
    readonly removed: string[],
    readonly inserted: string[],
  ) {}
}

function shortened(line: string, color: string): string {
  if (line.length * 3 <= longest() || utf8Length(line) <= longest()) return line;
  const bytes = new TextEncoder().encode(line);
  let head = kept();
  let tail = bytes.length - kept();
  while (head > 0 && (bytes[head] & 0xc0) === 0x80) head--;
  while (tail < bytes.length && (bytes[tail] & 0xc0) === 0x80) tail++;
  const note = RESET + WHITE + "... (" + (tail - head) + " bytes truncated) ..." + RESET + color;
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  return decoder.decode(bytes.subarray(0, head)) + note + decoder.decode(bytes.subarray(tail));
}

/** At the end of the text, what follows the last line break is a row too. */
function rowsOf(lines: string[], from: int, to: int, isLast: boolean): string[] {
  const rows = lines.slice(from, to).map(line => (line.endsWith("\n") ? line.slice(0, -1) : line));
  if (isLast && to > from && lines[to - 1].endsWith("\n")) rows.push("");
  return rows;
}

function segmentsOf(expected: string[], received: string[]): Segment[] {
  const segments: Segment[] = [];
  const hunks = diffLines(expected, received);
  const equal = (rows: string[]): void => void segments.push(new Segment(Kind.Equal, rows.slice(), rows.slice()));
  let done = 0;
  for (let i = 0; i < hunks.length; i++) {
    const h = hunks[i];
    if (h.aLo > done) equal(rowsOf(expected, done, h.aLo, false));
    const isLast = i + 1 === hunks.length && h.aHi === expected.length;
    segments.push(new Segment(Kind.Changed, rowsOf(expected, h.aLo, h.aHi, isLast), rowsOf(received, h.bLo, h.bHi, isLast)));
    done = h.aHi;
  }
  if (done < expected.length) equal(rowsOf(expected, done, expected.length, true));
  return segments;
}

function withoutTheMiddles(segments: Segment[]): Segment[] {
  const shown: Segment[] = [];
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    const head = i > 0 ? linesAround() : 0;
    const tail = s.removed.length - (i + 1 < segments.length ? linesAround() : 0);
    const part = (kind: Kind, from: int, to: int): void => {
      if (from < to) shown.push(new Segment(kind, s.removed.slice(from, to), s.removed.slice(from, to)));
    };
    if (s.kind !== Kind.Equal || tail <= head) {
      shown.push(s);
      continue;
    }
    part(Kind.Equal, 0, head);
    part(Kind.Skipped, head, tail);
    part(Kind.Equal, tail, s.removed.length);
  }
  return shown;
}

function addRows(out: TextBuilder, rows: string[], prefix: string, color: string): void {
  for (const row of rows) out.add(prefix + RESET + color + shortened(row, color) + RESET + "\n");
}

function printed(segments: Segment[]): string {
  const out = new TextBuilder();
  let line = 1;
  let otherLine = 1;
  let removed = 0;
  let inserted = 0;
  let needsHeader = segments.some(s => s.kind === Kind.Skipped);
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (needsHeader && s.kind !== Kind.Skipped) {
      let count = 0;
      let otherCount = 0;
      for (let k = i; k < segments.length && segments[k].kind !== Kind.Skipped; k++) {
        count += segments[k].removed.length;
        otherCount += segments[k].inserted.length;
      }
      out.add(YELLOW + "@@ -" + line + "," + count + " +" + otherLine + "," + otherCount + " @@" + RESET + "\n");
    }
    needsHeader = s.kind === Kind.Skipped;
    line += s.removed.length;
    otherLine += s.inserted.length;
    if (s.kind === Kind.Equal) addRows(out, s.removed, "  ", DIM);
    if (s.kind !== Kind.Changed) continue;
    addRows(out, s.removed, GREEN + "- ", GREEN);
    addRows(out, s.inserted, RED + "+ ", RED);
    removed += s.removed.length;
    inserted += s.inserted.length;
  }
  out.add("\n" + GREEN + "- Expected  - " + removed + RESET + "\n" + RED + "+ Received  + " + inserted + RESET);
  return out.finish();
}

export function diffOfTexts(received: string, expected: string): string {
  if (!received.includes("\n") && !expected.includes("\n")) {
    return "Expected: " + RESET + GREEN + shortened(expected, GREEN) + RESET + "\nReceived: " + RESET + RED + shortened(received, RED) + RESET;
  }
  const segments = segmentsOf(linesOf(expected), linesOf(received));
  return printed(Math.max(utf8Length(expected), utf8Length(received)) > wholeUpTo() ? withoutTheMiddles(segments) : segments);
}
