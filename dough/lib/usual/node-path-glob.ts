import { matchOn } from "../../bun/glob/matcher.ts";
import { $textAsked } from "./asked.ts";

export function matchesGlob($path: string, $pattern: string): boolean {
  return $withUtf8($pattern, glob => $withUtf8($path, text => matchOn(glob, text).matches));
}
