import { $pathFrom, lstatSync, readdirSync, statSync } from "./node-fs.ts";
import { matchesGlob } from "./node-path-glob.ts";
import { isAbsolute, join, resolve } from "./node-path.ts";
import { $offThread } from "./timers.ts";

function expanded(pattern: string): string[] {
  const open = pattern.indexOf("{"), parts: string[] = [];
  let depth = 0, from = open + 1;
  for (let i = open; open >= 0 && i < pattern.length; i++) {
    if (pattern[i] === "{") depth++;
    if ((pattern[i] === "," && depth === 1) || (pattern[i] === "}" && --depth === 0)) parts.push(pattern.slice(from, i)), (from = i + 1);
    if (depth === 0) return parts.length < 2 ? [pattern] : parts.flatMap(part => expanded(pattern.slice(0, open) + part + pattern.slice(i + 1)));
  }
  return [pattern];
}

function isPlain(part: string): boolean {
  return ![..."*?[]{}!(\\"].some(c => part.includes(c));
}

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

class Entry {
  readonly isDirectory: boolean;
  readonly isLink: boolean;

  constructor(
    readonly path: string,
    about,
  ) {
    this.isDirectory = about.isDirectory();
    this.isLink = about.isSymbolicLink();
  }
}

class Search {
  readonly found = new Set<string>();

  constructor(
    private readonly cwd: string,
    private readonly patterns: string[],
    private readonly says: ((text: string) => boolean) | null,
  ) {}

  private leadsOn(it: Entry): boolean {
    return it.isDirectory || (it.isLink && statSync(resolve(this.cwd, it.path), { throwIfNoEntry: false })?.isDirectory() === true);
  }

  /** A function is asked about what two stars stand for, and about where the search goes on. */
  private isOut(it: Entry, isStarred: boolean, goesOn: boolean): boolean {
    const { says } = this;
    return says === null ? this.patterns.some(each => matchesGlob(it.path, each)) : (isStarred && says(nameOf(it.path))) || (goesOn && this.leadsOn(it) && says(it.path));
  }

  private list(path: string): Entry[] {
    try {
      return readdirSync(resolve(this.cwd, path), { withFileTypes: true }).map(it => new Entry(join(path, it.name), it));
    } catch {
      return [];
    }
  }

  private walk(it: Entry, parts: string[], at: int, isStarred: boolean): void {
    const part = parts.at(at), hasMore = at + 1 < parts.length;
    if (part === undefined || (part === "" && this.leadsOn(it))) return void this.found.add(it.path);
    if (part === "" || !this.leadsOn(it)) return;
    if (isPlain(part)) {
      const next = join(it.path, part), there = lstatSync(resolve(this.cwd, next), { throwIfNoEntry: false }), entry = there === undefined ? null : new Entry(next, there);
      return void (entry !== null && !this.isOut(entry, isStarred, hasMore) && this.walk(entry, parts, at + 1, false));
    }
    if (part === "**") this.walk(it, parts, at + 1, !(isStarred && hasMore && parts[at + 1] !== "" && matchesGlob(nameOf(it.path), parts[at + 1])));
    for (const each of this.list(it.path)) {
      const name = nameOf(each.path);
      if ((name[0] === "." && part[0] !== ".") || (part !== "**" && !matchesGlob(name, part)) || this.isOut(each, isStarred || part === "**", hasMore || part === "**")) continue;
      if (part !== "**") this.walk(each, parts, at + 1, false);
      else if (each.isDirectory) this.walk(each, parts, at, true);
      else if (!hasMore) this.found.add(each.path);
    }
  }

  begin(pattern: string): void {
    if (join(pattern) === "." && !pattern.includes("**")) return;
    const root = isAbsolute(pattern) ? "/" : ".", all = pattern.split("/");
    this.walk(new Entry(root, lstatSync(resolve(this.cwd, root))), all.filter((part, i) => part !== "" || (i > 0 && i === all.length - 1)), 0, false);
  }
}

function textsIn<T>(given: T): string[] {
  return $asMade(given, (it): string[] => (it == null || $kindOf(it) === $Kind.Function ? [] : typeof it === "string" ? [it] : [...it]));
}

export function globSync(patterns, options?) {
  if ($isDynamic(options) || (options != null && "withFileTypes" in options)) $leaveClosed("This is there for programs without types");
  const cwd = options != null && "cwd" in options ? options.cwd : undefined, exclude = options != null && "exclude" in options ? options.exclude : undefined;
  const search = new Search(resolve(cwd === undefined ? "." : $pathFrom(cwd)), textsIn(exclude), typeof exclude === "function" ? (text: string): boolean => !!exclude(text) : null);
  for (const pattern of textsIn(patterns).flatMap(expanded)) search.begin(pattern);
  const all: $Shared<string[]> = [...search.found];
  return all;
}

function told(found: Promise<$Shared<string[]>>, done): void {
  found.then(all => void $calledLoosely(done, [null, all]), (e: unknown) => void $calledLoosely(done, [e, undefined]));
}

export function glob(patterns, options, done?): void {
  if (typeof options === "function") told($offThread(() => globSync(patterns)), options);
  else told($offThread(() => globSync(patterns, options)), done);
}

async function* each(found: Own<() => Promise<$Shared<string[]>>>): AsyncGenerator<string> {
  for (const it of await found()) yield it;
}

export function globbing<P extends Copy, O extends Copy>(patterns: P, options?: O): AsyncGenerator<string> {
  return each(() => $offThread(() => globSync(patterns, options)));
}
