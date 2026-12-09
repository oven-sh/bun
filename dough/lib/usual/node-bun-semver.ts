import { order, satisfies } from "../../bun/semver/query.ts";

export abstract class semver {
  static satisfies(version: string, range: string): boolean {
    return $withUtf8(version, a => $withUtf8(range, b => satisfies(a, b)));
  }

  static order(a: string, b: string): number {
    const result = $withUtf8(a, x => $withUtf8(b, y => order(x, y)));
    if (typeof result === "string") throw new Error("Invalid SemVer: " + result + "\n");
    return result;
  }
}
