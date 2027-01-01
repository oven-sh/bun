// Which cells of a sealed build's heap the runs of a coverage have touched. See static_tier/survey.h and zones.h.
//
// That is behind the marks in its file: the number of pages, a byte for each that the runs set, the number of cells, and the name and the page of each.

import { appendFileSync } from "node:fs";

const startOfCells = (pages: number) => 8 + 4 * Math.ceil(pages / 4);

/** Each list has a page, then the names of its cells. */
export function startSurvey(path: string, pages: number, lists: number[][]) {
  const cells = lists.flatMap(([page, ...names]) => names.flatMap(name => [name, page]));
  const start = startOfCells(pages) / 4;
  const words = new Uint32Array(start + cells.length);
  [words[0], words[start - 1]] = [pages, cells.length / 2];
  words.set(cells, start);
  appendFileSync(path, new Uint8Array(words.buffer));
}

/** Pairs of the name of a touched cell and the byte of its page. Undefined if that is neither a survey nor empty. */
export function parseSurvey(file: Buffer) {
  const pairs: number[] = [];
  if (!file.length) return pairs;
  const pages = file.length < 4 ? 0 : file.readUInt32LE();
  const [uses, start] = [file.subarray(4, 4 + pages), startOfCells(pages)];
  if (file.length < start || file.length !== start + 8 * file.readUInt32LE(start - 4)) return;
  for (let at = start; at < file.length; at += 8) {
    const use = uses[file.readUInt32LE(at + 4)];
    if (use) pairs.push(file.readUInt32LE(at), use);
  }
  return pairs;
}
