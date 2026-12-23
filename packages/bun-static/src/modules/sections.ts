import { resolve } from "node:path";

/** What follows the comment with which the bundler names a file. A file may have several. */
export interface Section {
  path: string;
  start: number;
  end: number;
}
export function sectionsOf(source: string, { inputs }: Bun.BuildMetafile): Section[] {
  const heads = [...source.matchAll(/\n\/\/ (.+)/g).filter(([, name]) => Object.hasOwn(inputs, name))];
  return heads.map(({ 1: name, index }, n) => ({
    path: resolve(name),
    start: index,
    end: heads[n + 1]?.index ?? source.length,
  }));
}
