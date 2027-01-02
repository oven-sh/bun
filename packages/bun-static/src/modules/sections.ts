import { resolve } from "node:path";
import { testForCode } from "../skim";

/** What follows the comment with which the bundler names a file. A file may have several. */
export interface Section {
  path: string;
  start: number;
  end: number;
}
export function sectionsOf(source: string, { inputs }: Bun.BuildMetafile): Section[] {
  // Sections are parsed and edited, so one must not start in a template.
  const isCode = testForCode(source);
  // The line break after this is part of its comment.
  const top = /^(#!.*\n)?\/\/ @bun.*/.exec(source)?.[0].length;
  // A name that is not ASCII is in a block comment.
  const heads = [...source.matchAll(/\n\/(?:\/ (.+)|\* (.+) \*\/$)/gm)].filter(
    ({ 0: { length }, 1: plain, 2: name = plain, index }) =>
      Object.hasOwn(inputs, name) && (index === top || isCode(index) || isCode(index + length + 1)),
  );
  return heads.map(({ 1: plain, 2: name = plain, index }, n) => ({
    path: resolve(name),
    start: index,
    end: heads[n + 1]?.index ?? source.length,
  }));
}
