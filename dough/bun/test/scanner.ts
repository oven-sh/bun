"use dough";
// Finds the test files.
import { makeUtf16 } from "dough";
import { readdirSync, statSync } from "node:fs";
import { extensionOf, join } from "../../engine/host/system.ts";

const EXTENSIONS = [".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".mts", ".cts"];
const SUFFIXES = [".test", "_test", ".spec", "_spec"];

function lowered(name: string): string {
  return makeUtf16(name.length, into => {
    for (let i = 0; i < into.length; i++) {
      const c = name.charCodeAt(i);
      into[i] = c >= 65 && c <= 90 ? c | 32 : c;
    }
  });
}

export class Scanner {
  readonly found: string[] = [];
  searched = 0;

  constructor(
    private readonly filters: string[],
    private readonly isIgnored: (path: string) => boolean,
  ) {}

  private isWanted(path: string): boolean {
    return (this.filters.length === 0 || this.filters.some(filter => path.includes(filter))) && !this.isIgnored(path);
  }

  private read(directory: string, toScan: string[]): void {
    const entries = readdirSync(directory, { withFileTypes: true });
    entries.sort((a, b) => (lowered(a.name) < lowered(b.name) ? -1 : 1));
    for (const entry of entries) {
      const name = lowered(entry.name);
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink() ? statSync(path, { throwIfNoEntry: false })?.isDirectory() === true : entry.isDirectory()) {
        if (name.startsWith(".") || name === "node_modules" || this.isIgnored(path)) continue;
        this.searched++;
        toScan.push(path);
      } else if (!name.endsWith(".d.ts")) {
        this.searched++;
        const e = extensionOf(name);
        const stem = name.slice(0, name.length - e.length);
        if (EXTENSIONS.includes(e) && SUFFIXES.some(suffix => stem.endsWith(suffix)) && this.isWanted(path)) this.found.push(path);
      }
    }
  }

  /** False if it does not exist. */
  scan(path: string): boolean {
    const toScan = [path];
    try {
      const s = statSync(path, { throwIfNoEntry: false });
      if (s === undefined) return false;
      if (!s.isDirectory()) toScan.pop();
      if (!s.isDirectory() && EXTENSIONS.includes(extensionOf(path)) && this.isWanted(path)) this.found.push(path);
    } catch {
      return false;
    }
    for (let i = 0; i < toScan.length; i++) {
      try {
        this.read(toScan[i], toScan);
      } catch {}
    }
    return true;
  }
}
