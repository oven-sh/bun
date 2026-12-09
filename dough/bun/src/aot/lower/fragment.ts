"use on demand";
"use among threads";

/** An evaluated string, which the loader has put behind the text of a file. */
export class AppendedText implements Value {
  constructor(
    readonly start: u32,
    readonly callAt: u32,
  ) {}
}
