"use dough";

/**
 * A `set` is two operands: where a table is that has a word for each bit of a `First`, and the bit to test in the word. A `class` has a
 * third one: where the bitmap for what is above 255 is, or 0 if the table is exact. A `probe` has a mask, and above it the value to find.
 */
export const enum Rx {
  Lose,
  Fail,
  Match,
  MatchAtEnd,
  /** Notes the match in `spans` and looks for the next one, if that is wanted. */
  MatchMore, // how many registers, where to begin, whether it can be empty, whether to take pairs
  /** Where backtracking goes to give registers their old values. They come after what has changed them. */
  Restore, // r
  RestoreAll, // first end
  Try, // target, where to go if that fails
  NearEnd, // longest
  Ends, // set: what the subject has to end in
  AtStart, // target otherwise
  ScanAny, // shortest
  ScanSet, // shortest set offset, tables for `findInSet` or 0
  ScanEither, // shortest offset probe probe, where to try again, target
  ScanBoth, // shortest offset, how far back the first one is, probe probe, where to try again, target
  /** The lowest bits of the table are for the first places of a match, and the next three are set. */
  ScanPlaces, // shortest table count, tables for `findByNibbles` or 0, count
  /** A table for each of the first three places, with a bit for each kind of match. */
  ScanKinds, // shortest table table table
  /** Ahead of a scan that could be better. See `At.Patience`. */
  Tire,
  /** Where to go on if what a scan has found does not match. The last two operands change. */
  Missed, // scan, another scan, where it happened last, how often it has happened close to that
  /** Near the end of the subject only. Another scan follows. */
  ScanSift, // what `Sift` has, shortest, target
  ScanLine, // shortest
  ScanEnd,
  AtLine, // target
  /** These two are around a scan for what comes after the run that the pattern starts with. */
  Ahead, // min
  BackOver, // class min, where to try again
  BackBy, // how far at most, where to try again
  /** These two are around a scan that begins with what has to be behind the match. */
  Behind, // length
  Beyond, // length, where to try again
  /** The probes find what a match has at a distance between `least` and `most`. The register is for where it is, plus 1. */
  Require, // r least most, how far back the first one is, probe probe, scan
  RequireNear, // least, how far back the first one is, probe probe
  /** In a loop that can match a text in many ways. The register is 0 to let it pass once, 1 to look, or where it has been found plus 2. */
  RequireLater, // r least, how far back the first one is, probe probe
  NotInPair,
  SkipTo, // length of what is before
  Char, // c
  Either, // a b
  /** Two bytes. */
  Half, // mask value
  /** Four bytes. */
  Word, // mask value
  Class, // class
  Range, // first, how far to the last
  Any,
  PointClass, // class
  EitherBack, // a b
  ClassBack, // class
  PointClassBack, // class
  Star, // class min
  Run, // class min max
  PointRun, // class min max
  Until, // min probe probe
  UntilNot, // class min probe probe
  Rest, // min
  MaybeEither, // a b
  MaybeClass, // class
  /** These two come after a run, and before a `Retreat`. */
  BackTo, // set
  PointBackTo, // set
  Retreat,
  Hurry, // probe probe
  /** Up to a unit out of the set, or one before a unit out of the other. */
  HurryOn, // set, bit of the other
  Lazy, // class, bit of what follows, whether to take pairs, where to go on, length of what is before
  Jump, // target
  /** Back to the body of a loop that can match a text in several ways. After too many of these the match is given up. */
  Round, // target, how much has to be left
  Fork, // first second
  Choice, // table, bit of the first, bit of the second, first second
  /** Takes the unit. */
  IfEither, // a b yes no
  Switch, // table of targets
  /** By the unit after this one. */
  SwitchNext, // table of targets
  /** Fails unless a bit is set in all that four bits of two or three units find in a table of their own. */
  Sift, // tables, for each: how far the unit is times 8, plus how far the bits are in it
  Lookup, // list of units and targets, otherwise
  SaveTwice, // r r
  SaveSpan, // r length
  SaveRun, // r min
  Save, // r
  SaveUndo, // r
  Set, // r value
  SetUndo, // r value
  Increment, // r
  IncrementUndo, // r
  Clear, // first end
  Wipe, // first, end, the first that stays, the end of those
  Undo, // first end target, how much has to be left
  Progressed, // r
  Count, // r min max, below min, at max
  Start,
  End,
  LineStart,
  LineEnd,
  Boundary, // whether it is wanted, whether to fold
  Peek, // set
  PeekBack, // set
  LookStart, // r
  LookEnd, // r
  NotStart, // r after
  NotEnd, // r
  Backref, // r how
}

/** What is at the same place in all programs. */
export const enum At {
  Lose,
  Fail,
  /** How much it is used, if a profile is taken. */
  Uses,
  /** A probe for the first unit of any match. */
  FirstProbe,
  /** If what the scan finds is all there is to match: its length. */
  Whole,
  /** Where to begin. */
  Entry,
  /** If nothing is looked for: the least byte that a match begins with, and above it how far the greatest is from that. */
  Range,
  /** Where the operands for `noteTexts` are, or 0. */
  Text,
  /** After how many tries in vain it pays to compile it again, plus 1. 0 if there is only one way to compile it. */
  Patience,
  /** To match here only. */
  Once,
  /** To go on with what the scan has found. */
  Found = 12,
  Search = 15,
}

export const enum How {
  IgnoreCase = 1,
  Backward = 2,
  Unicode = 4,
}

export const REGISTERS = 0x20000;
export const UNSET = 0xffffffff;
/** Registers, of each match. */
export const MOST_NOTED = 16;
