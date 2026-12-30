// What the prelude asks of a program's text.

export class ProgramText {
  #answers = new Map<string, unknown>();
  #own?: ProgramText;
  constructor(
    readonly source: string,
    private systemEnd = 0,
  ) {}
  get hasSystem() {
    return this.systemEnd > 0;
  }
  /** Without the system library. */
  get own() {
    return (this.#own ??= new ProgramText(this.source.slice(this.systemEnd)));
  }
  has(pattern: RegExp | string) {
    return this.#answers.getOrInsertComputed(`has ${pattern}`, () =>
      typeof pattern === "string" ? this.source.includes(pattern) : this.source.search(pattern) >= 0,
    ) as boolean;
  }
  /** The different matches in alphabetical order, or their last groups. */
  all(pattern: RegExp) {
    return this.#answers.getOrInsertComputed(`all ${pattern}`, () =>
      [...new Set(this.source.matchAll(pattern).map(match => match.findLast(Boolean)))].sort(),
    ) as string[];
  }
}

/** See STATED_MODULES in open/host.js. */
export const statedModules = (text: ProgramText) =>
  text.has(/syncBuiltinESMExports/) ? "" : text.all(/= ?__module\("(?:node:)?([^"]+)"/g).join(" ");
