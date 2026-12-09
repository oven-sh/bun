"use on demand";
"use among threads";

/** What the syntax of a module says about a place, which the engine only knows by its offset. */
export class Outline implements Value {
  unused: u8 = 0;

  moved(): Outline {
    return new Outline();
  }

  become(this: Pinned<Outline>, other: Outline): void {}
}
