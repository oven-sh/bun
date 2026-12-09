"use on demand";
"use among threads";

/** Consecutive statements of one list. */
export class Stretch implements Value {
  unused: u8 = 0;

  moved(): Stretch {
    return new Stretch();
  }

  become(this: Pinned<Stretch>, other: Stretch): void {}
}
