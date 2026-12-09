"use dough";
// Racers are told the time that the program has been told, so that they do as much as it has

/** In ms */
const APART = 2;
/** How often the clock had been read when so many times `APART` had passed */
const marks = new Uint32Array(8192);
let marked = 0;
let reads: u32 = 0;
let began: number = 0;
let isRepeated = false;
let passed = 0;
let ahead: number = 0;
/** Since the start, and since 1970 */
let next: number = Infinity;
let nextDate: number = Infinity;

export function noteReadings(): void {
  began = Date.now() - performance.now();
  [next, nextDate] = [APART, began + APART];
}

export function readingsSoFar(): string {
  return marks.subarray(0, marked).join();
}

export function repeatReadings(noted: string): void {
  for (const word of noted === "" ? [] : noted.split(",").slice(0, marks.length)) marks[marked++] = Number(word) >>> 0;
  began = Date.now();
  isRepeated = true;
  next = nextDate = -Infinity;
}

function asThen(ms: number): number {
  while (passed < marked && marks[passed] <= reads) passed++;
  if (passed === marked) return ms + (ahead ||= marked * APART - ms);
  const from = passed === 0 ? 0 : marks[passed - 1];
  return (passed + (reads - from) / (marks[passed] - from)) * APART;
}

function atMark(ms: number): number {
  "use noinline";
  if (isRepeated) return asThen(ms);
  for (; next <= ms && marked < marks.length; next += APART) marks[marked++] = reads;
  if (marked === marks.length) next = Infinity;
  nextDate = began + next;
  return ms;
}

/** `ms` since the start */
export function timeToTell(ms: number): number {
  "use inline";
  reads = (reads + 1) >>> 0;
  return ms < next ? ms : atMark(ms);
}

export function dateToTell(ms: number): number {
  "use inline";
  reads = (reads + 1) >>> 0;
  if (ms < nextDate) return ms;
  const then = atMark(isRepeated ? performance.now() : ms - began);
  return isRepeated ? Math.trunc(began + then) : ms;
}

export function areReadingsRepeated(): boolean {
  "use inline";
  return isRepeated;
}
