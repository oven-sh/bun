"use dough";

export const enum Shared {
  Out,
}

/** A program that has threads puts them to it. */
export const sharing = {
  each: (count: int, run: Own<(i: int, at: Shared) => void>): void => {
    for (let i = 0; i < count; i++) run(i, Shared.Out);
  },
};
