import { hasColors } from "../../bun/text/colors.ts";
import { collectGarbage } from "../heap.ts";
import { $sleeping } from "./timers.ts";

export abstract class Bun {
  static readonly isMainThread = true;

  static get version(): string {
    return process.versions.bun;
  }

  static get revision(): string {
    return process.revision;
  }

  static get version_with_sha(): string {
    return "v" + Bun.version + "-canary.1 (" + Bun.revision.slice(0, 9) + ")";
  }

  static gc(force?: boolean): number {
    if ($mentions("WeakRef") && force) $letGoOfTargets();
    collectGarbage();
    return process.memoryUsage().heapUsed;
  }

  static get cwd(): string {
    return process.cwd();
  }

  static get main(): string {
    return process.argv[1];
  }

  static get enableANSIColors(): boolean {
    return hasColors(1);
  }

  static get argv() {
    return process.argv.slice();
  }

  static get env() {
    return process.env;
  }

  static sleep<T>(ms: T): Promise<void> {
    check(typeof ms === "number" || $asMade(ms, (it): boolean => $classNameOf(it) === "Date"));
    return $sleeping(typeof ms === "number" ? ms : Math.max($numberOf(ms) - Date.now(), 0));
  }

  static sleepSync(ms: number): void {
    check(ms >= 0);
    sleep(ms);
  }

  static nanoseconds(): number {
    return Math.trunc(performance.now() * 1e6);
  }

  static inspect<T>(x: T, options?): string {
    const depth: number = (typeof options === "number" ? options : options !== undefined && "depth" in options ? options.depth : undefined) ?? 8;
    check(depth >= 0 && (depth === Infinity || Number.isInteger(depth)));
    const p = new $Printer(0, Math.min(depth, 65535) | 0);
    if (typeof options === "object") {
      check(!("sorted" in options && options.sorted));
      p.hasColors = "colors" in options && !!options.colors;
      p.isOneLine = "compact" in options && !!options.compact;
    }
    p.quotes = true;
    p.value(x);
    return p.out.finish().toWellFormed();
  }
}
