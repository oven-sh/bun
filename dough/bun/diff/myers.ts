"use dough";
// From runtime/node/assert/myers_diff.rs and node_assert.rs

export const enum DiffKind {
  Insert,
  Delete,
  Equal,
}

export class Diff implements Value {
  constructor(
    readonly kind: DiffKind,
    readonly value: string,
  ) {}
}

export class Colors implements Value {
  constructor(
    readonly blue: string,
    readonly green: string,
    readonly white: string,
    readonly red: string,
  ) {}
}

const MAX_LEVELS_TIMES_DIAGONALS = 16 * 1024 * 1024;
const NOP_LINES_TO_COLLAPSE = 5;

class Level {
  constructor(
    readonly low: int,
    readonly furthest: u32[],
  ) {}

  indexAbove(diagonal: int): usize {
    return Math.trunc((diagonal + 1 - this.low) / 2);
  }

  comesFromAbove(above: usize): boolean {
    return above === 0 || (above < this.furthest.length && this.furthest[above - 1] < this.furthest[above]);
  }
}

function areLinesEqual(a: string, b: string, checksCommas: boolean): boolean {
  if (!checksCommas || a.length === b.length) return a === b;
  const largest = a.length > b.length ? a : b;
  const smallest = a.length > b.length ? b : a;
  return largest.length === smallest.length + 1 && largest.endsWith(",") && largest.startsWith(smallest);
}

function backtrack(trace: Level[], actual: string[], expected: string[], checksCommas: boolean): Diff[] {
  let x = actual.length;
  let y = expected.length;
  const result: Diff[] = [];
  for (let at = trace.length - 1; at >= 0; at--) {
    const level = trace[at];
    const above = level.indexAbove(x - y);
    const index = level.comesFromAbove(above) ? above : above - 1;
    const previousX = level.furthest[index];
    const previousY = previousX - (level.low + 2 * index);
    for (; x > previousX && y > previousY; x--, y--) {
      result.push(new Diff(DiffKind.Equal, checksCommas && !actual[x - 1].endsWith(",") ? expected[y - 1] : actual[x - 1]));
    }
    if (at === 0) break;
    if (x > previousX) result.push(new Diff(DiffKind.Insert, actual[--x]));
    else result.push(new Diff(DiffKind.Delete, expected[--y]));
  }
  return result;
}

/** From the end to the start. Null if it would be too large. */
export function myersDiff(actual: string[], expected: string[], checksCommas: boolean): Diff[] | null {
  const mostLevels = Math.trunc(MAX_LEVELS_TIMES_DIAGONALS / (2 * (actual.length + expected.length) + 1));
  const trace: Level[] = [new Level(1, [0])];
  let low: int = 0;
  let high: int = 0;
  while (trace.length <= mostLevels) {
    const width = Math.trunc((high - low) / 2) + 1;
    const previous = trace[trace.length - 1];
    const firstAbove = previous.indexAbove(low);
    const furthest: u32[] = [];
    let nextLow = low - 1;
    let nextHigh = high + 1;
    for (let i = 0; i < width; i++) {
      const diagonal = low + 2 * i;
      const above = firstAbove + i;
      let x: int = previous.comesFromAbove(above) ? previous.furthest[above] : previous.furthest[above - 1] + 1;
      let y = x - diagonal;
      for (; x < actual.length && y < expected.length && areLinesEqual(actual[x], expected[y], checksCommas); x++) y++;
      furthest.push(x);
      if (x === actual.length) {
        if (y === expected.length) return backtrack(trace, actual, expected, checksCommas);
        nextHigh = diagonal - 1;
        break;
      }
      if (y === expected.length) nextLow = diagonal + 1;
    }
    trace.push(new Level(low, furthest));
    low = nextLow;
    high = nextHigh;
  }
  return null;
}

function colorOf(kind: DiffKind, colors: Colors): string {
  return kind === DiffKind.Insert ? colors.green : kind === DiffKind.Delete ? colors.red : colors.white;
}

export function renderSimple(diff: Diff[], colors: Colors): string[] {
  const out = ["\n"];
  for (let i = diff.length - 1; i >= 0; i--) out.push(colorOf(diff[i].kind, colors), diff[i].value, colors.white);
  return out;
}

export class Rendered {
  readonly parts: string[] = [];
  skipped = false;
}

export function renderLines(diff: Diff[], colors: Colors): Rendered {
  const out = new Rendered();
  const equalLine = (i: int): void => void out.parts.push(colors.white, "  ", diff[i].value, "\n");
  let nopCount = 0;
  for (let i = diff.length - 1; i >= 0; i--) {
    const kind = diff[i].kind;
    if (kind === DiffKind.Equal) {
      if (nopCount++ < NOP_LINES_TO_COLLAPSE) equalLine(i);
      continue;
    }
    if (nopCount >= NOP_LINES_TO_COLLAPSE + 3) {
      out.parts.push(colors.blue, "...", colors.white, "\n");
      out.skipped = true;
    }
    if (nopCount === NOP_LINES_TO_COLLAPSE + 2) equalLine(i + 2);
    if (nopCount > NOP_LINES_TO_COLLAPSE) equalLine(i + 1);
    nopCount = 0;
    out.parts.push(colorOf(kind, colors), kind === DiffKind.Insert ? "+" : "-", colors.white, " ", diff[i].value, "\n");
  }
  return out;
}
