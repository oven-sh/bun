"use on demand";
import { systemFigures } from "../../../rust/calls.ts";
import { type Aim, aim } from "../../../rust/pointers.ts";

export function miProcessInfo(
  elapsed: Aim<usize> | null,
  user: Aim<usize> | null,
  system: Aim<usize> | null,
  rss: Aim<usize> | null,
  peak: Aim<usize> | null,
  commit: Aim<usize> | null,
  peakCommit: Aim<usize> | null,
  faults: Aim<usize> | null,
): void {
  const all = systemFigures();
  const all2: Lasting<(Aim<usize> | null)[]> = [elapsed, user, system, rss, peak, commit, peakCommit, faults];
  const all3 = all.all();
  const count = Math.min(8, all3.length);
  for (let i = 0; i < count; i++) {
    const out = all2[i];
    const figure = all3[i];
    let x: true | null;
    if (out !== null) {
      aim<usize>(out, figure);
      x = true;
    } else {
      x = null;
    }
  }
}
