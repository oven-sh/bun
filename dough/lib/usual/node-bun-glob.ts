import { GlobWalker } from "../../bun/glob/components.ts";
import { matchOn } from "../../bun/glob/matcher.ts";
import { walk } from "../../bun/glob/walker.ts";
import { bytesOf, display } from "../../bun/rust/bytes.ts";
import { Err } from "../../bun/rust/core.ts";
import { $bytesFrom } from "./digests.ts";
import { resolve } from "./node-path.ts";
import { $offThread } from "./timers.ts";

function flag(options, name, otherwise: boolean): boolean {
  return options !== undefined && typeof options !== "string" && name in options ? !!(options[name] ?? otherwise) : otherwise;
}

function* each(all: $Shared<string[]>): Generator<string> {
  for (const path of all) yield path;
}

async function* eachLater(all: Promise<$Shared<string[]>>): AsyncGenerator<string> {
  for (const path of await all) yield path;
}

export class Glob {
  constructor(private readonly pattern: string) {}

  match(path: string): boolean {
    return $withUtf8(this.pattern, pattern => $withUtf8(path, text => matchOn(pattern, text).matches));
  }

  private found(options): $Shared<string[]> {
    const given: string = typeof options === "string" ? options : options !== undefined && "cwd" in options ? (options.cwd ?? "") : "", isAbsolute = flag(options, "absolute", false);
    check(!this.pattern.includes("\0") && !given.includes("\0") && given.length < 1000);
    const [follows, minds] = [flag(options, "followSymlinks", false), flag(options, "throwErrorOnBrokenSymlink", false)], cwd = given === "" || isAbsolute ? resolve(given) : given;
    const walker = GlobWalker.initWithCwd($bytesFrom(this.pattern), $bytesFrom(cwd), flag(options, "dot", false), isAbsolute, follows, minds, flag(options, "onlyFiles", true), null);
    const failed = walk(walker, null);
    if (failed instanceof Err) throw $failure(0 - failed.error.errno, failed.error.syscall, failed.error.path);
    return [...walker.matchedPaths].map(path => display(bytesOf(path)));
  }

  scanSync(options?): Generator<string> {
    return each(this.found(options));
  }

  scan(options?): AsyncGenerator<string> {
    const all = new Promise<$Shared<string[]>>();
    all.$settleBy(() => this.found(options));
    return eachLater($offThread(() => 0).then(() => all));
  }
}
