// What the types of Dough are to a TypeScript checker that knows nothing of them.
type int = number;
type i8 = number;
type u8 = number;
type i16 = number;
type u16 = number;
type i32 = number;
type u32 = number;
type usize = number;
type f32 = number;
/** Floats that keep the bits of a NaN while they are passed around. */
type raw64 = number;
type raw32 = number;
type f64 = number;
type i64 = bigint;
type u64 = bigint;
type Int<Lo extends number, Hi extends number> = number;

/** A parameter that takes over its argument. */
type Own<T> = T;
/** As a constraint: what can be copied */
type Copy = unknown;
/** A result or a field that refers to a value that something else owns. */
type View<T> = T;
/** A value that lives in the collected heap, so that it can have many owners. */
type Gc<T> = T;
/** `T extends Exact<boolean>` makes an instance of the function for each literal that it is called with. */
type Exact<T> = T;
/** An array of that length, of which the elements are inside its owner. Or what a `Pinned` refers to. */
type Inline<T, Length extends number = number> = T;
/** Refers to a value that stays where it is, alone in the collected heap or inside of what does. */
type Pinned<T> = T;
/** A part of an array that has been left to the collector. */
type Lasting<T> = T;
/** A value behind an address that has one owner. */
type Box<T> = T;
/** An array that never changes its length and lives in the collected heap. */
type Fixed<T> = T[];
/** For a parameter: whatever `for...of` finds a `T` in. The function is compiled for each. */
type Each<T> = Iterable<T>;
/** A `Fixed` that is allocated with its object. */
type Tail<T, Least extends number = 0> = T;
/** A field that only a specializer knows. It takes no room, and reading it traps. */
type Ghost<T> = T;
/** It takes no room either, and is 0 or false where no specializer knows better. */
type Hinted<T> = T;

/** For the library: a global that only saves work. */
type Cache<T> = T;
/** A global of which each thread that runs tasks has its own. */
type PerThread<T> = T;
type ForAll<T> = T;

interface Value {}
interface Resource {}
interface Shared {}
/** Threads that try tasks keep away from its instances. */
interface Alone {}
/** The compiler can add classes below it, through which an instance goes in stages. */
interface Staged {}
/** See "Badges" in LANGUAGE.md. */
interface Badged {}
type Sheds<T> = T;
interface Lodges {}
type Lodging<T> = T;

/** A string of which there is one copy. */
type Atom = string;
/** The hole of an array. It is no `unknown`, so it cannot get out by accident. */
type Empty = symbol;
/** A `Fixed` for the registers of a virtual machine. */
type Stack = unknown[];
/** 65536 elements somewhere in a `Stack`. */
interface Window<T> {
  get(i: u16): T;
  set(i: u16, v: T): void;
}
/** The collector sets an element to null once nothing else refers to it. */
type Weak<T> = (T | null | undefined)[];
type WeakPairs = unknown[];
type Landing<F> = F;

type Width = 128 | 256 | 512;
interface Bits<W extends Width> {
  readonly bits: W;
}
/** So many bits, in lanes of 8. */
interface U8<W extends Width> extends Bits<W> {
  readonly lane: 8;
}
interface U16<W extends Width> extends Bits<W> {
  readonly lane: 16;
}
interface U32<W extends Width> extends Bits<W> {
  readonly lane: 32;
}
interface U64<W extends Width> extends Bits<W> {
  readonly lane: 64;
}
type Vector = U8<Width> | U16<Width> | U32<Width> | U64<Width>;
type u8x16 = U8<128>;
type u16x8 = U16<128>;
type u32x4 = U32<128>;
type u64x2 = U64<128>;
type u8x32 = U8<256>;
type u16x16 = U16<256>;
type u32x8 = U32<256>;
type u64x4 = U64<256>;
type u8x64 = U8<512>;
type u16x32 = U16<512>;
type u32x16 = U32<512>;
type u64x8 = U64<512>;
interface u128 {
  readonly bits: "u128";
}

/** Neither time nor addresses depend on it, and it does not become public but by `declassify`. */
type Secret<T> = T;

interface ImportMeta {
  readonly main: boolean;
}
