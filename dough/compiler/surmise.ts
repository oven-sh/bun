"use dough";

export const enum Stage {
  /** `number` is a double. */
  Plain,
  /** Every place has a type of its own, so that the types tell what flows where. What is lowered is only looked at. */
  Look,
  Use,
}

/** A place that is declared `number` or `int`, or whose type is inferred. Those that have to be of one type are joined. */
export class Guess {
  private above: Guess | null = null;
  isNumber = false;
  /** `int` has been written. */
  isWritten = false;
  /** It is also seen as a place of which nothing is known. */
  isPinned = false;
  isShared = false;
  /** What holds these numbers is taken for something that holds anything. */
  isOpen = false;
  /** From the next round on */
  opens = false;
  /** Found: it only ever holds integers in that range. */
  isWhole = false;
  /** Found: it is likely to. */
  isMostly = false;
  lo: number = 0;
  hi: number = 0;

  root(): Guess {
    let g: Guess = this;
    while (g.above !== null) g = g.above;
    return g;
  }

  join(other: Guess): void {
    other.above = this;
    this.isNumber ||= other.isNumber;
    this.isWritten ||= other.isWritten;
    this.isPinned ||= other.isPinned;
    this.isOpen ||= other.isOpen;
    this.opens ||= other.opens;
    this.isShared = true;
  }
}

export const enum Made {
  Plain,
  Guessed,
  List,
  View,
  Either,
  Function,
  Named,
  Written,
  Shape,
  Alias,
  Typed,
  Meta,
}

/** How to get a type again in the next round. */
export class Recipe {
  /** For what is `Plain`: see `Program.recipeOf` */
  kind: int = 0;
  lo: number = 0;
  hi: number = 0;
  guess: Guess | null = null;
  path = "";
  name = "";
  names: string[] = [];
  constructor(
    readonly made: Made,
    readonly parts: Recipe[],
  ) {}

  text(): string {
    return "(" + [this.made, this.kind, this.lo, this.hi].join() + this.path + this.name + this.names.join() + this.parts.map(r => r.text()).join("") + ")";
  }
}

/** A class that `any` has held, or one above it */
export class Met {
  constructor(
    readonly recipe: Recipe,
    readonly name: string,
    readonly isMade: boolean,
    readonly hasCrossed: boolean,
  ) {}
}

/** Outlasts the rounds of lowering. Nothing here is believed: the last round checks a program that has these types. */
export const HAS_BEEN = "This has been ";

export class Guesses {
  isMostlyRefused = false;
  failedWithMostly = 0;
  isOn = false;
  stage = Stage.Look;
  readonly places = new Map<string, Guess>();
  /** The types of this round do not show all that is known by now. */
  isBehind = false;
  hasNumbers = false;
  /** What was wrong in the round before */
  said: string[] = [];
  saidBefore: string[] = [];
  /** Constants that cannot be done without */
  readonly needed = new Set<string>();
  /** Calls that fail by what is known of their arguments, and how often they have */
  readonly struck = new Map<string, int>();
  /** Operations that have to be done on doubles, whatever they are given */
  readonly onDoubles = new Set<string>();
  /** The others */
  readonly exact = new Set<string>();
  /** Divisions that leave nothing */
  readonly divides = new Set<string>();
  /** Remainders of what is whole, not negative and fits a word */
  readonly ofWords = new Set<string>();
  /** Operations and conversions of which the sign of zero does not show */
  readonly unsigned = new Set<string>();
  /** Where a number from outside is tested, and is an integer from then on */
  readonly supposed = new Set<string>();
  /** Those of them that need not be small */
  readonly large = new Set<string>();
  readonly countedOn = new Set<string>();
  readonly doubtful = new Set<string>();
  /** Constants that are places of their own */
  readonly named = new Set<string>();
  /** Where a `number` that no fraction gets to is taken for an integer */
  readonly taken = new Set<string>();
  /** What has been refused after a look: operations, and functions as a whole */
  readonly refused = new Set<string>();
  readonly refusedFunctions = new Set<string>();

  at(key: string, isNumber: boolean): Guess {
    let g = this.places.get(key);
    if (g === undefined) this.places.set(key, (g = new Guess()));
    const root = g.root();
    if (isNumber && !root.isNumber) {
      root.isNumber = true;
      this.isBehind ||= root.isShared;
    }
    this.hasNumbers ||= root.isNumber;
    return root;
  }

  /** The outlines of what is open only where its numbers are */
  readonly spared = new Set<string>();

  hasOpenPlaces = false;

  /** What has been sparse or wider when the round began */
  settled = new Set<string>();

  beginRound(): void {
    if (this.isMixed) this.settled = new Set<string>([...this.sparse, ...this.wider.keys()]);
    if (this.hasOpenPlaces) for (const each of this.places.values()) each.root().isOpen ||= each.root().opens;
  }

  /** False if they cannot be of one type. */
  unite(a: Guess, b: Guess): boolean {
    const x = a.root(), y = b.root();
    if (x === y) return true;
    if (x.isNumber !== y.isNumber && (x.isWritten || y.isWritten)) return false;
    x.join(y);
    return (this.isBehind = true);
  }

  /** The outlines of the types whose values cannot have one owner */
  readonly shared = new Set<string>();
  sharesAll = false;
  /** Than there has been a reason for */
  hasGoneFar = false;
  /** Those that are copied instead, as nothing changes their values or tells them apart */
  readonly frozen = new Set<string>();
  /** Those for which that will not do */
  readonly solid = new Set<string>();
  /** By the outline of an object type: the other types of which values are taken for it */
  readonly bearers = new Map<string, Gc<Recipe[]>>();
  /** The outlines of tuples that are used as arrays */
  readonly listed = new Set<string>();
  /** What is used in place of `Dog[]`, as that is taken for an `Animal[]` */
  readonly wider = new Map<string, Recipe>();
  /** The places of `new Array(n).fill(x)` where more than the like of `x` is put in */
  readonly mixedLists = new Set<string>();
  /** Type parameters of classes that stand for all that they can, as one instance is taken for another */
  readonly erased = new Set<string>();
  /** Methods that are assigned to, by the class that has them first */
  readonly reassigned = new Set<string>();
  /** How many parameters the function values have that are told what they are called on */
  readonly receivers = new Set<string>();
  /** Likewise, but only functions of JavaScript may ask. */
  readonly offered = new Set<string>();
  hasNewReceivers = false;
  /** In the round before */
  met: Met[] = [];
  /** `Module.stale` of the last round that went well */
  readonly stale = new Map<string, Map<i32, string>>();
  keepsStale = true;
  /** A function has one stand-in for each type, as they are compared. */
  keepsStandIns = false;
  /** A function that looks at `this` has been made `unknown`. */
  holdsTold = false;
  /** What a function type calls `void` is looked at. */
  keepsResults = false;
  /** What is settled is lowered once the rest has given no reason to begin again. */
  relapses = 0;
  /** The aliases whose names are in outlines. They stay there, whatever is resolved first. */
  readonly shelled: Gc<Set<string>> = new Set<string>();
  putsOff = false;
  /** Without types a look has little to learn from moves, or from the effects of what has been lowered again. */
  isHasty = true;
  /** Declared functions that pass for several types */
  readonly versatile = new Set<string>();
  /** What is called `void` is looked at. */
  seesVoid = false;
  /** What `keys()` and the like return is made an object unless it is used up at once. */
  keepsCursors = false;
  /** Names of types that contain themselves, for which it takes a reference */
  readonly endless = new Set<string>();
  /** Constants of modules that cannot be lowered, and of which nobody can tell whether they have been made */
  readonly dropped = new Map<string, string>();
  /** Classes that are used as values, by module and name */
  readonly metas = new Set<string>();
  /** One is taken for another that it is not related to. */
  mixesClasses = false;
  /** Errors get properties that their classes do not have. */
  addsToErrors = false;
  /** Functions of which the program may catch what they throw */
  readonly findings = new Set<string>();
  readonly guarded = new Set<string>();
  /** What may be used before it has a value, below a `try` */
  readonly unproven = new Set<string>();
  /** Those of them that get to call themselves, if it is prepared for too much of that */
  readonly recurring = new Set<string>();
  /** Doubles that lead to indexes in a loop */
  readonly onTrial = new Set<string>();
  /** Indexes that may have a fraction by the last look, and quotients of which any look has said so */
  readonly between = new Set<string>();
  readonly halved = new Set<string>();
  /** It is likely to trap. */
  isSuspect = false;
  /** So much so that it need not be tried with its types first */
  isUnreliable = false;
  liesPlainly = false;
  goesBeyondTypes = false;
  /** Likewise, and there is no point in going on with all types */
  mustOpenObjects = false;
  isFarFromTypes = false;
  /** It puts into a collection what its type excludes. */
  forcesLies = false;
  /** Where Bun ends a line depends on whether the texts in it take two bytes a unit. */
  showsTexts = false;
  /** Functions that return a promise in place of what is expected of them */
  readonly promising = new Set<string>();
  /** The message of some error is not known. */
  hasNoMessage = false;
  /** Not only errors are thrown. */
  throwsOthers = false;
  /** The type that a literal gets if nothing is expected of it, as it is taken for that later */
  readonly meant = new Map<string, Recipe>();
  /** Functions that have to take `unknown` as it is written */
  readonly literal = new Set<string>();
  hasNewBearers = false;
  /** See untyped.ts */
  isUntyped = false;
  /** Of an untyped program: types count, but for the statements in `loose` and the collections in `opened`. */
  isMixed = false;
  /** What takes one test still counts. */
  keepsPlain = false;
  readonly loose = new Set<string>();
  /** Aliases that have needed themselves */
  readonly knots = new Set<string>();
  /** Aliases that need themselves, of unions of addresses and plain values */
  readonly words = new Set<string>();
  readonly opened = new Set<string>();
  opensClasses = false;
  /** Functions and constants are `any` too. */
  holdsAll = false;
  /** Names that want numbers, see `Program.atomOf` */
  readonly atoms = new Set<string>();
  /** The modules of Node of which the library has too little */
  readonly outgrown = new Set<string>();
  /** By their names: the object types whose objects carry the list of their keys, and those that begin without fields that they ask for */
  readonly ordered = new Set<string>();
  readonly partial = new Set<string>();
  /** Object types and classes that get properties which they do not declare, and the names of these */
  readonly extended = new Set<string>();
  readonly added = new Set<string>();
  /** The fields of object types, by the names of all, that get `undefined` where the type checker does not see it */
  readonly vacant = new Set<string>();
  /** The outlines of lists in which `undefined` may stand for a hole */
  readonly sparse = new Set<string>();
  /** The outlines of lists of which some have holes */
  readonly holed = new Set<string>();
  /** The outlines of the types that are taken for `any` */
  readonly vague = new Set<string>();
  readonly unmet = new Set<string>();
  /** Results, fields and variables that may be `undefined` (1) or `null` (2) where the type checker does not see it */
  readonly lapses = new Map<string, number>();
  /** Lists and the like have got room for that, and it has been given up. */
  isBold = false;
  isTimid = false;
  /** Their outlines */
  readonly roomy = new Set<string>();
  /** Unions of literals, by their texts, for which any text is taken */
  readonly untrue = new Set<string>();
  /** Fields that can be seen before the constructor sets them */
  readonly unset = new Set<string>();
  /** Names of fields that are `readonly` for TypeScript only */
  /** A call that has more arguments than the type of the function looks whether it is one that would miss them. */
  testsCuts = false;
  /** What counts its arguments does not get the `undefined` that stands for those that are left out. */
  trims = false;
  /** What `match` makes of a global expression is no plain array either. */
  wrapsMatches = false;
  /** Arrays and classes of which some values are frozen */
  readonly freezable = new Set<string>();
  readonly writable = new Set<string>();
  /** Object types whose instances are taken for each other whatever their type arguments */
  readonly mixed = new Set<string>();
  /** Parameters that need the cell itself, so that a view of what JavaScript has does not do */
  readonly notLent = new Set<string>();
  /** Places that have no room for what has only been missing elsewhere. The rehearsal will tell. */
  private readonly waived = new Set<string>();
  /** In how many rounds they have been found */
  private readonly roomless = new Map<string, number>();
  private readonly roomlessNow = new Set<string>();

  isWaived(key: string): boolean {
    if (!this.waived.has(key)) this.roomlessNow.add(key);
    return this.waived.has(key);
  }

  waive(isAll: boolean): boolean {
    const before = this.waived.size;
    for (const key of this.roomlessNow) {
      this.roomless.set(key, (this.roomless.get(key) ?? 0) + 1);
      if (isAll || this.roomless.get(key)! > 1) this.waived.add(key);
    }
    this.roomlessNow.clear();
    return this.waived.size > before;
  }

  /** What was wrong with the program when it was last looked at */
  complaints: string[] = [];
  private rounds = 0;

  private stays = new Map<string, number>();
  /** For how many failures in a row the same has been wrong */
  longest: number = 0;

  hear(lines: string[]): void {
    this.stays = new Map<string, number>(lines.map((line): [string, number] => [line, (this.stays.get(line) ?? 0) + 1]));
    this.longest = Math.max(0, ...this.stays.values());
  }

  /** False if there is nothing more to share */
  share(outlines: string[], around: string[]): boolean {
    const before = this.shared.size;
    for (const each of outlines) this.shared.add(each);
    this.hasGoneFar ||= this.shared.size === before;
    if (this.shared.size === before) for (const each of around) this.shared.add(each);
    if (this.shared.size > before && this.shared.size < 60) return true;
    const isNew = !this.sharesAll;
    this.sharesAll = true;
    return isNew;
  }

  /** Whether to look once more */
  catchUp(): boolean {
    const was = this.isBehind && ++this.rounds < 12;
    this.isBehind = false;
    return was;
  }

  /** The program has been refused as it has been lowered: at these operations for the sign of zero, and in these functions for something else. */
  retreat(operations: string[], functions: string[]): void {
    if (this.stage === Stage.Look && this.catchUp()) return;
    const before = this.refused.size + this.refusedFunctions.size;
    for (const key of operations) this.refused.add(key);
    for (const key of functions) this.refusedFunctions.add(key);
    const isNew = this.stage === Stage.Use && this.refused.size + this.refusedFunctions.size > before && ++this.rounds < 12;
    this.isUnseen = this.stage === Stage.Look;
    this.stage = isNew ? Stage.Look : Stage.Plain;
    for (const outline of isNew ? [] : [...this.spared]) this.opened.add(outline);
    this.onDoubles.clear();
    this.exact.clear();
    this.ofWords.clear();
    this.divides.clear();
    this.unsigned.clear();
  }

  get isOver(): boolean {
    return this.stage === Stage.Plain;
  }

  /** One can get to where an integer is needed. The program is lowered as it is written, to say where. */
  hasFractions = false;
  /** No look has been possible. */
  isUnseen = false;

  forgetTheLook(): void {
    this.onDoubles.clear();
    this.exact.clear();
    this.unsigned.clear();
    this.ofWords.clear();
    this.divides.clear();
    this.taken.clear();
    this.between.clear();
    for (const g of this.places.values()) g.isWhole = g.isMostly = false;
  }
}

export function keyOf(path: string, pos: int, what: int): string {
  return path + ":" + pos + ":" + what;
}
