// Register code to the lines that AOTStaticCode.cpp reads. Most code runs rarely, and is a call of static_tier/parts.h for each operation.

import { isOfSymbol } from "../constants";
import { STRING_TAG } from "../image";
import { IDLE_SLOTS, isKeep, type Reg } from "../lower";
import { EXOTIC, INFO, IRREGULAR, KIND, nameAfter, TAG } from "../open/image";
import { binOf } from "../primitives";
import { FUNCTIONS, RUNTIME, sanitized, SHORTCUTS } from "../runtime";
import { HIDDEN, type Node } from "../scope";
import { reversePostorder, type RegInstr } from "../ssa";
import { slotOfValues } from "../stale";
import { DEEP } from "../tails";
import { BITWISE, TYPEOF } from "../types";
import { BOX, type Form } from "../words";
import {
  annotations,
  fieldAt,
  headerOf,
  isWithin,
  structIn,
  structsById,
  structsByKey,
  typeOfStruct,
  usableField,
  type Field,
  type Struct,
} from "./annotations";
import { findAppends, type Appends } from "./appends";
import { Claims } from "./audit";
import { Bargains } from "./bargains";
import { accessOf, ACCESSORS, isMethodOfViews } from "./binary";
import { needMold, Newborn, takeCell, type Allocator } from "./cells";
import { CENSUS, Census } from "./census";
import { FICKLE, isChaotic } from "./chaos";
import { declare } from "./contents";
import { DOUBTS, type Doubt } from "./doubts";
import { Ledger, type Copy } from "./drops";
import { calls, isOnlyUsed, isReturnedAtOnce, readsEmptyList, readsList, readsObject, type Use } from "./escape";
import { KINDS as KINDS_OF_FACTS, MAY, mayOfType, UNKNOWN, type Known } from "./facts";
import {
  ANY,
  BIGINT,
  BOOL,
  INT,
  INTEGER,
  isUnary,
  NUMBER,
  OBJECT,
  OTHER,
  STRING,
  typeOf,
  within,
  WORD,
  type Block,
  type Flow,
} from "./flow";
import type { Forecast } from "./forecast";
import {
  awaitsStep,
  BARE_STEPS,
  FOR_SINKS,
  INTEGER_BIAS,
  IS_UNSEALED,
  isAwaitedAtOnce,
  isAwaitedMethod,
  isDelegatedStep,
  isDelegatedTo,
  isIteratedAtOnce,
  TAKES_ITEM,
  variantOf,
} from "./futures";
import { canRunInLoop, closesSteps, hasCleanup, IS_MADE, startsLoop } from "./generators";
import { NOT_TAKEN, SELDOM, UNUSED } from "./groups";
import { GRADE, HEAT_LOG } from "./heat";
import { replacesWith, spreadOf, testOf } from "./idioms";
import { costOf, isFormula, isLoopHead, type Cost } from "./inlining";
import type { IrInstr } from "./ir";
import { flagsOf, IS_ASYNC, IS_GENERATOR, IS_ROOT } from "./ir";
import type { Scan } from "./loops";
import { CAPTURES, HOLE, idOf, Link } from "./lower";
import { clamped, formulaNamed, formulaOf, hasFormula, power, remainder } from "./math";
import { keyInClass, mayBeBuiltin, SEVERAL, type Member } from "./members";
import { casesFrom, INDEX, nameOfArray, numbersOf, SHORT, testsArrays, type Numbers, type Views } from "./numbers";
import {
  ANY_NUMBER,
  CARDS,
  CONTENTS,
  Hints,
  LAYOUTS,
  LEAST_INTEGER,
  RECHECK,
  REFERENCE,
  requestOf,
  type Hunch,
} from "./optimize";
import { FIRST_FUNCTION, FOR_CALLER, INITIALIZER, positionOfId, RESUME, type Callee } from "./outline";
import { boxesOf, FINDS_DANGLING, NO_PLAN, ownedStub, type Depth, type Plan, type Site } from "./owned";
import { guessed, guessedAs, guessedWith, guessedWithKeys, isWholeLiteral, mayBePacked } from "./packing";
import { PLACE, Places, type Place } from "./places";
import {
  FINDS_CLOSURE,
  HAS_MOVED,
  IS_ABSENT,
  IS_ELSEWHERE,
  IS_OWN,
  IS_PACKED,
  OF_ARRAY,
  OF_LIST,
  OF_OBJECT,
  OF_OTHER,
  OF_STRING,
  RUNS_CODE,
  type Facts,
  type Profile,
} from "./profile";
import {
  factOf,
  isPlainList,
  NULLISH,
  onlyFunction,
  provenKinds,
  provenTags,
  runsNoCode,
  SMALL as SPECIAL,
} from "./proven";
import { linksOf, offsetOfPosition, type Roster } from "./rosters";
import { fieldsOf, findScalars, isCopy, isLiteral, keyReadBy, keysOf, returnsLiteral, type Key } from "./scalars";
import { WALKS } from "./sealed";
import { commonKinds, SEEN } from "./seen";
import { claimOf } from "./shapes";
import { MAX_FRAME, MAX_FRAMED, Storage, WHOLE } from "./storage";
import type { Advisor } from "./stretches/evaluate";
import { isInAnyLoop } from "./stretches/liveness";
import { MAX_WORK, mayStartStretch, planStretch, type Stretch } from "./stretches/plan";
import { Constant, virtualsOf, type Origin, type Piece, type Step, type Term, type Virtual } from "./stretches/state";
import { areTailCalls, canStartAgain, goesRound, isTailPlace, markFalseTailCalls } from "./tails";

/** The number of a line. */
export type Line = number;
/** Any value, a boolean, an integer or a double. */
type Rep = "V" | "B" | "I" | "D";
/** Without a line, it is the constant. */
export interface Value {
  type: number;
  rep: Rep;
  line?: Line;
  constant?: any;
  /** What the profile expects of this operand, as bits of SEEN. */
  seen?: number;
  /** What is proven of it. */
  known?: Known;
  /** The function of a closure that is on the stack. */
  lent?: number;
  /** That of any closure which has just been made. */
  closes?: number;
  /** Its line is room in the frame, which is only filled where that is needed. */
  unmade?: { parts: Value[]; keys?: string[]; struct?: Struct; fill(): void };
}
/** The variables that may stand for an object. See scalars.ts. */
interface Scalars {
  flag: number;
  variables: Map<Key, number>;
  isUsed: boolean;
}
export type Need = (condition: Line) => void;
/** What other files write their lines with. These are methods of the emitter. */
export interface Writer {
  op(name: string, a: Line, b?: Line): Line;
  int(n: number | bigint): Line;
  word(n: number): Line;
  double(x: number): Line;
  as(v: Value, rep: Rep): Line;
  not(test: Line): Line;
  and(test: Line, rest: () => Line): Line;
  isNumber(v: Value): Line;
  bitsOf(v: Value, need: Need): Line;
  compute(name: string, ...args: Line[]): Line;
  choose(condition: Line, yes: () => Line, no: () => Line): Line;
  load(op: string, base: Line, offset: number, place: Place): Line;
  store(op: string, value: Line, at: Line, place: Place): void;
  needTag(v: Value, tag: number, need: Need): void;
  index(list: Line, index: Value, need: Need): Line;
}
type Operand = Value | Line | "-";
export interface Surroundings {
  /** How a line spells the address of a Link. */
  link(name: string, group: number): string;
  /** An id is too long for the back end. */
  numberOf(id: number): number;
  profile?: Profile;
  /** What stands in for the facts of a profile. */
  forecast?: Forecast;
  /** If it is short. */
  otherFunction(id: number, maxSize?: number): Flow | undefined;
  /** Only without a profile. */
  memberOf(key: string): Member | undefined;
  sourceOf(id: number):
    | {
        callee?: Callee;
        ignoresSelf: boolean;
        makesCalls: boolean;
        makesTailCalls: boolean;
        size: number;
        classNode: boolean;
        /** For `new`, its caller makes the object. */
        takesThis: boolean;
      }
    | undefined;
  planOf(id: number, depth: Depth): Plan;
  /** The id of a copy that makes its result in the region, or the same one. */
  variantOf(id: number, depth: Depth): number;
  viewsNear(position: number): Views;
  /** Without a profile, whether it is taken to be hot. */
  isHot: boolean;
  /** Which of its blocks are, if not all. See heat.ts. */
  grades?: Uint8Array;
  /** Which of the others get some fast paths. See bargains.ts. */
  hasBargains?: Uint8Array;
  /** With a profile, what those two would be without it. A profile shows what runs often, but not that the rest never will. */
  floor?: { isHot: boolean; grades?: Uint8Array };
  /** The program is so short that each hot block is busy. */
  isAllBusy?: boolean;
  /** Count how often each block runs. */
  records: boolean;
  /** Whether node:vm may have to stop this code, which it does through the limit of the stack. */
  stops: boolean;
  /** Whether at least its long loops and its recursions do. */
  polls: boolean;
  /** Whether it has to go on while other code stops. The stub "check_stack" would not. */
  outlastsLimits: boolean;
  /** The system library is not stopped, but its handlers let the exception pass too. See runsWhenStopped. */
  passesStops: boolean;
  /** Whether the program asks for collections. It may then call a function so that what that makes is gone with its frame. */
  collects: boolean;
  checks: boolean;
  without: string[];
}
/** The line that leads into a stretch, and the label of the usual code. */
interface Entrance {
  line: Line;
  usual: number;
}
/** The function whose instructions are being emitted, which may be inlined in another. */
interface Body {
  flow: Flow;
  /** How often each block ran here, in the run that it ran most in. */
  counts?: number[];
  totals?: ArrayLike<number>;
  groups?: number[];
  labels: Map<Block, number>;
  variables: Map<Reg, number>;
  /** What the current block has set or loaded, and what the first one has set for good. */
  values: Map<Reg, Value>;
  fixed?: Map<Reg, Value>;
  unmade?: Map<Reg, Value>;
  scalars?: Map<Reg, Scalars>;
  /** Those for the result of the current call. */
  result?: Scalars;
  slots?: Map<Reg, number>;
  /** If this is the code of one. */
  generator?: InlinedGenerator;
  /** By the register of each loop's iterator. */
  generators?: Map<Reg, InlinedGenerator>;
  storage?: Storage;
  copy?: Copy;
  /** What is left to do for the instructions of idioms. */
  fused?: Map<RegInstr, () => Value | undefined>;
  /** With where the frame has the string of each variable. */
  appends?: Appends & { slots: Map<Reg, Line> };
  /** The instructions that stretches lead to, with their labels and the registers that those have set. */
  joins?: Map<RegInstr, { label: number; regs: Set<Reg> }>;
  /** By register, the stretches that set it. */
  joined?: Map<Reg, Set<Entrance>>;
  /** Those of the stretch, if this only stands for the function of one of its steps. */
  grade?: number;
  floor?: number;
  /** The call whose result this is inlined for, if that is owned, and whether it may use the region. */
  owner?: { site: Site; takes: boolean; planned: Site };
  /** The first that a call of the current instruction has. */
  note?: number;

  /** By the register of the method. Unless its read `isLeft` to the call, that has a hole for a standard receiver. */
  methods: Map<Reg, { code: string; key: Value; isLeft: boolean; isGuess?: boolean }>;
  /** The operands are the callee, "this" and the arguments. The rest are labels and a variable. */
  call?: {
    outer: Body;
    operands: Value[];
    handler?: number;
    done: number;
    result: number;
    rep: Rep;
    taker: Taker;
    /** Of `new`. */
    target: Value;
    isInLoop: boolean;
    grade: number;
    floor: number;
    account: Account;
  };
}
/** The copies that only the floor asks for have a limit of their own, so that they take no room from calls that have run. */
type Account = "usual" | "onFloor";
/** What gets the result of an inlined function. */
interface Taker {
  /** Whether it only uses that in this way. */
  accepts(use: Use): boolean;
  /** Of flatMap: its array, and the label of its next round. */
  out?: Line;
  step?: number;
  scalars?: Scalars;
}

/** The function that a walk calls for each element. */
interface Callback {
  id: number;
  /** How often one walk does. */
  rounds: number;
  /** If it is inlined. */
  flow?: Flow;
}

/** The name of a function, by which a fuzzer sees that its checkers are alive. */
const PLANTED = process.env.BUN_STATIC_PLANT_FAULTS;
/** From these counts of a profile on, a block has the fast paths that are short, all of them, and larger functions inlined. */

const [WARM, HOT, VERY_HOT] = [12, 200, 1000];
/** What a recording notes the callee of a call under. */
export const [MADE, CALLEE] = [62, 63];
/** And the `f` of `f.call()`. */
const FORWARDED = 61;
const keyOfOperand = (b: Block, { op, args }: RegInstr, r: Reg) =>
  64 + ((16 * b.id + 2 * op.length + args.indexOf(r)) % 127);
/** What is read of a recording is saved. A later build may need what this one does not, as when it proves less. */
export function readAllFacts({ blocks, constants }: Flow, totals: Uint32Array, profile: Profile) {
  for (const b of blocks)
    for (const i of totals[b.id] ? b.instrs : []) {
      if (!i.node?.quote) continue;
      const names = i.args.map(r => symbolIn(constants[r]?.x) ?? constants[r]?.x).filter(x => typeof x === "string");
      if (i.op === "fields") names.push(...i.x.keys.slice(0, 1).flat());
      for (const key of ["", MADE, CALLEE, FORWARDED, ...names, ...i.args.map(r => keyOfOperand(b, i, r))])
        profile.factsOf(i, key);
    }
}
/** In operations: what any call, a warm and a very hot one inlines, and the most in one function. */
const [TINY, SMALL, MEDIUM, MAX_INLINED] = [3, 12, 24, 600];
/** A copy that is not tiny only takes room in the caches, unless it gets this share of the calls. */
const MAIN_CALLER = 0.3;
/** From this count on, a read of many shapes has a column. That is more memory to write to. */
const COLUMNED = 50;
/** In instructions: what the optimizer may copy to spare one check, in a warm and in a hot function. */
const BUDGETS = [12, 60];

/** A function that makes a stack trace has to be in it, and so does its caller. */
const makesTrace = (i: RegInstr) =>
  /Error$|^captureStackTrace$/.test(i.node.callee?.name ?? i.node.callee?.property?.name);
/** See generators.ts. */
interface InlinedGenerator {
  flow: Flow;
  call: RegInstr;
  /** That of the call. */
  count: number;
  /** Variables for the number of its suspension, for what it would inherit from, and for what it yields. */
  state: number;
  above: number;
  item: number;
  /** By suspension. Those that keep the same register share its entry. */
  kept: { r: Reg; type: number; rep: Rep; variable: number }[][];
}
const isHold = ({ op, x }: RegInstr) => op === "runtime" && x === "hold";
const makesCalls = (blocks: Block[]) => blocks.some(b => b.instrs.some(i => i.op === "call" || i.op === "new"));
/** The operations whose operands a recording looks at. */
const WATCHED = new Set("br not is seq leq binary lt le gt ge tonumber tostring next".split(" "));
/** Whether the profile or the type says that it is one of these. */
const seems = (v: Value, kinds: number) => {
  const seen = v.seen || (within(v.type, NUMBER) ? SEEN.number : v.type === STRING ? SEEN.string : 0);
  return !!seen && within(seen, kinds);
};
/** The methods that become loops. */
const LOOPS = [...WALKS, "reduce"];
/** How long their arrays are taken to be, where no profile tells. */
const USUAL_ROUNDS = 4;
/** As in builtins.h. */
const REDUCE_FRAME = 10;
const AUDITS = !!process.env.BUN_STATIC_AUDIT && !sanitized;
const KINDS = { V: "i", B: "w", I: "i", D: "d" };
const SPECIALS: unknown[] = [undefined, null, false, true, HOLE];
const table = (text: string) => new Map(text.split(", ").map(row => [row.split(" ")[0], row.split(" ").slice(1)]));
/** The runtime's function, the back end's operation, and the function for one operand. */
const OPERATORS = table(
  "+ add Add increment, - sub Sub decrement, * mul Mul negate, / div Div, % mod, ** pow, & and BitAnd, | or BitOr, ^ xor BitXor invert, " +
    "<< shl Shl, >> sar SShr, >>> shr ZShr, lt lt LessThan, le le LessEqual, gt gt GreaterThan, ge ge GreaterEqual, leq leq Equal",
);
/** By the tags of dynamic.h. */
const VIEWS = table(
  "22 Load8S 0 SExt32, 23 Load8Z 0 ZExt32, 24 Load8Z 0 ZExt32, 25 Load16S 1 SExt32, 26 Load16Z 1 ZExt32, 27 w 2 SExt32, " +
    "28 w 2 ZExt32, 29 f 2, 30 d 3, 31 Load8Z 0 ZExt32",
);
const [FIRST_VIEW, CLAMPED, BUFFER] = [22, 24, 31];
const tagOf = (view: number) => (((FIRST_VIEW + view) | 8) === BUFFER ? BUFFER : FIRST_VIEW + view);
/** Without a profile, the kinds of arrays that one access has ways for, and the ways of all accesses in a function. */
const [MAX_TAGS, MAX_WAYS] = [6, 256];
/** The common tags and the rare ones, if an access has had several. See "note_index" of parts.h. */
function recordedTags({ changes: bits = 0, position: usual }: Partial<Facts> = {}) {
  const alike = (tag = 0) => ((tag | 8) === BUFFER ? BUFFER : tag);
  const seen = [TAG.array, ...VIEWS.keys().map(Number)].filter(tag => (bits >> (tag - TAG.array + 1)) & 1);
  const tags = [...new Set((usual === undefined ? seen : [usual, ...seen]).map(alike))];
  if (tags.length < 2 || (usual === undefined ? bits & 1 : !seen.includes(usual))) return [[], []];
  const common = usual === undefined ? MAX_TAGS : 1;
  return [tags.slice(0, common), tags.slice(common)];
}
/** From so many on, the cases of a switch are not tried in turn. */
const MIN_CASES = 6;
/** The shortcut that a method of this name is taken for, if no profile knows better. */
const USUAL_CALLEES = table(
  "charCodeAt code_at, codePointAt code_at, push array_push, pop array_pop, isArray is_array",
);
const BUILTIN_KEYS = new Set(
  [Object, Function, Array, String, Number, RegExp, Date, Map, Set, Promise].flatMap(C =>
    [C, C.prototype].flatMap(Object.getOwnPropertyNames),
  ),
).difference(new Set(["name", "flags", "source"]));
/** A key that so many places read is taken to be in many shapes. Its column is also smaller than their sites. */
const MANY_READS = 50;
/** A use of a key tests for so many declared structs. */
const MAX_HEADERS = 4;
export const NEVER_THROWS =
  /^(object|array|closure|make|row|add_row|rest|many|extend_by)\d*$|^(packed|pack|packed_like|noting_made|get_rare|put_rare|final|roomy_object|list|escaped|cell|record|arguments|store|push|listed|argument_at|truthy|kind|typeof|seq|catch|create|member|drop_framed|drop_region|lend_frame|in_use|catch_up|forget|frame|box|drop_boxes|drop_frame|offer_frame|sink|own_generator|inherits_steps|inherits_return|blank_frame|guard|reads_quietly|indexes_quietly|getter_at)$/;
const STUBS = new Map(
  [...FUNCTIONS].map(([name, { index }]) => [
    name.replace(/^part_/, ""),
    { id: index + 1, throws: !NEVER_THROWS.test(name.slice(5).replace(/^(owned|framed)_/, "")) },
  ]),
);
const {
  ABSENT,
  CLAIMS_WRITES,
  CLAIMS_INSIDE,
  CLAIMS_METHOD,
  CLAIMS_GETTER,
  CLAIMS_NOTHING_ABOVE,
  CLAIMS_ABOVE,
  CLAIMS_ORIGIN,
  CLAIMS_ANSWER,
} = RUNTIME;

/** The links of built-ins that have no Symbol.hasInstance of their own. */
const PLAIN_CLASS =
  /^p(String|Number|Boolean|Date|Map|Set|Promise|RegExp|Error|DataView|ArrayBuffer|((Int|Uint|Float)(8|32|64))?Array)$/;
export const KEEP_LAYOUTS = new Set(
  [...STUBS].flatMap(([name, { id }]) =>
    /^(owned_|framed_)?((object|array|closure)\d*|cell|record|store|truthy|kind|typeof|seq|catch_up|guard)$/.test(name)
      ? id
      : [],
  ),
);
/** None of these collects, which would change the runs of cells.ts. */
const ONLY_READS = new Set(["truthy", "kind", "typeof"]);
const stubsLike = (pattern: RegExp) => new Set([...STUBS].flatMap(([name, { id }]) => (pattern.test(name) ? id : [])));
/** They check the stack before they run code of the program. */
const CHECKING_STUBS = stubsLike(
  /^((call|invoke|invoke_unlisted)\d|overflow|check_(own_)?stack|walk_item|(all_)?(owned_)?sealed_(?!.*(sort|replace|each|reduce|computed)).*)$/i,
);
/** Only these also stop it for node:vm, or run none. */
const STOPPING_STUBS = stubsLike(/^(overflow|check_(own_)?stack|walk_item)$/);
/** A stretch may call these whatever their operands are. */
const HARMLESS_STUBS = stubsLike(
  /^(truthy|kind|seq|guard|prototype|get_rare|holds|in_use|check_(own_)?stack|(reads|indexes)_quietly|getter_at|adds_at|lacks_at|descends|(f64|math)_.*)$/,
);
/** The most values of an object whose cell is taken in line. */
const MAX_TAKEN = 12;
/** The most steps of all stretches of one function, and without a profile for each of its instructions. */
const [MAX_STRETCHED, STRETCHED_PER_INSTR] = [1500, 8];
/** A stretch that has failed is left out for 63 runs. They are counted in the upper half of a variable, in steps that make it a number. */
const TICK = BOX / 2 ** 32;
const PAUSE = 63 * TICK;
const GETTING_STUBS = stubsLike(/^get_accessor/);
/** Their fast paths check nothing but what the profile has recorded. */
const CHECKS_AS_SEEN = new Set("br not is binary lt le gt ge next runtime tostring tonumber get set".split(" "));
const isTiny = ({ size, runs }: Cost) => size <= MEDIUM && runs <= TINY;
const [costs, leastCosts] = [new WeakMap<Flow, Cost | undefined>(), new WeakMap<Flow, Cost>()];
/** Where the values of each begin. */
const FRAMED: Record<string, number> = { object: 20, array: 32, closure: CAPTURES, cell: 8, record: 8, make: 8 };
/** The built-ins that each function of the runtime is the shortcut of. */
export const BUILTINS = Map.groupBy(SHORTCUTS.keys(), code => STUBS.get(SHORTCUTS.get(code)!)!.id);
const TYPES: Record<string, number> = { boolean: BOOL, number: NUMBER, string: STRING, bigint: BIGINT };
const TAGS: Record<string, [number, number]> = {
  "string": [STRING_TAG, STRING_TAG],
  "function": [TAG.function, TAG.function + 1],
  "%object": [TAG.object, TAG.bytes],
  "%record": [TAG.object, TAG.object],
  "%array": [TAG.array, TAG.array],
  "%list": [TAG.array, TAG.arguments],
  "%indexed": [TAG.array, TAG.bytes],
};
/** The one tag that the profile expects. */
const tagsOf = (v: Value) =>
  seems(v, SEEN.string)
    ? TAGS.string
    : seems(v, SEEN.record)
      ? TAGS["%record"]
      : seems(v, SEEN.list)
        ? TAGS["%array"]
        : undefined;
/** A bit for each tag whose "typeof" is "object". The tags from 32 on share the lowest bits, which no other has. */
const OBJECT_TAGS =
  Array.from({ length: TAG.bytes + 1 - TAG.object }, (_, n) => TAG.object + n).reduce(
    (bits, tag) => bits | (1 << tag),
    0,
  ) & ~(3 << TAG.function);
const DOUBLES = new Float64Array(1);
const BITS = new BigInt64Array(DOUBLES.buffer);
const bitsOf = (x: number) => ((DOUBLES[0] = x), BITS[0]);
const constantOf = (x: unknown): Value => ({ type: typeOf(x), rep: "V", constant: x });
/** Those that can be left out if they run no code, and their result is proven. */
const PURE = new Set("is seq not param argument load".split(" "));
const UNDEFINED: Value = { type: OTHER, rep: "V", constant: undefined };
const padded = (args: Value[], length = 4) => Array.from({ length }, (_, n) => args[n] ?? UNDEFINED);
/** The last name in the object of a read, which mostly stands for one shape throughout a function. */
function receiverOf({ node }: RegInstr): string | undefined {
  const { object } = node.callee ?? node;
  return (object?.property ?? object)?.name?.replace(/\W/g, "");
}
const symbolIn = (x: any): string | undefined => (isOfSymbol(x?.name?.slice(1)) ? x.name.slice(1) : undefined);
const nameIn = ({ constant: x }: Value): string | undefined =>
  typeof x === "string" && !/^(-?\d|NaN|-?Infinity)/.test(x) ? x : symbolIn(x);
/** As the bits of an annotation, or 0. */
const typeOfConstant = (x: unknown) =>
  typeof x === "number"
    ? Object.is(x, x | 0)
      ? MAY.int
      : MAY.double
    : SPECIALS.includes(x)
      ? 1 << SPECIALS.indexOf(x)
      : 0;
const linkOf = (x: string | Link) =>
  typeof x !== "string" ? x.name : (x.startsWith(HIDDEN) ? "h" : isOfSymbol(x) ? "p" : "s") + x;

export class PartEmitter {
  lines: string[] = [];
  /** It may end the program with its own name. */
  hasTrap = false;
  /** What each call is a part of, for the message of its error. */
  notes: (Node | undefined)[] = [undefined];
  /** For each note, a function and a place in it, and so on for what is inlined there. */
  frames: number[][] = [[]];
  #outerFrames: number[] = [];
  /** That of the walk whose callback is being called. */
  #builtinFrame: number[] = [];
  /** As in a `Procedure`. */
  calls = [0];
  claims = AUDITS ? new Claims() : undefined;
  /** Whether each of its own blocks has got fast paths, with all that is inlined there. */
  heats = HEAT_LOG ? ([] as [id: number, isHot: boolean][]) : undefined;
  ledger = new Ledger();
  #hints = new Hints();
  #places = new Places();
  #census?: Census;
  #bargains?: Bargains;
  #nextBlock = 1;
  #nextVariable = 6;
  #body: Body;
  #id: string;
  #inlined = { usual: 0, onFloor: 0 };
  /** The last read, if it went through the cell of a built-in. */
  #builtin?: { read: RegInstr; path: string[] };
  #block!: Block;
  #instr!: RegInstr;
  #isHot = false;
  #hasHot: boolean;
  /** Whether split.ts will put the blocks in order. */
  #isWeighed: boolean;
  #checksStack = false;
  /** Whether one of its calls may close a cycle in which no other function checks the stack. */
  #mayRecurse = false;
  /** A test of the depth has just passed, which also does for a check of the stack. */
  #isShallow = false;
  /** Whether that goes for all the calls so far, if there are any. */
  #callsOnlyShallow?: boolean;
  #holder?: { read: RegInstr; key: string };
  #rarely = 0;
  #rareChecks = 0;
  #entries = 0;
  #notTaken = 0;
  /** The last instruction that fills a cache, or whose check the profile has seen fail. */
  #mayFail?: RegInstr;
  /** No run has repeated any of it, or so it is guessed. With a profile, only such a function has leads: what a busy one has not done yet, it may do very often for another input. */
  #runsSeldom = false;
  #scratch = 0;
  /** Its address has been stored for a call. That has to get it as an operand too, or the back end may take the arguments for dead. */
  #announcesScratch = false;
  #framedBytes = 0;
  /** How many lines are worth optimizing. Hot ones count for more. */
  #warmLines = 0;
  #parameters: Line[];
  #target?: Line;
  /** Where a tail call of the function itself goes, with "this" and the arguments in those variables. Each tests a permit first. */
  #start?: { block: number; variables: number[]; permits: Line[] };
  /** Where a frame goes instead of returning, if it is the next job. */
  #restart = 0;
  /** The last instance that has been made in line. */
  #newborn?: Newborn;
  /** A read of a method that is left to its call. */
  #method?: RegInstr;

  constructor(
    flow: Flow,
    entry: Block,
    public around: Surroundings,
    depth: Depth = 0,
  ) {
    const blocks = reversePostorder(entry) as Block[];
    this.#body = { ...this.#bodyOf(flow), slots: entry === flow.resume ? flow.slots : undefined };
    this.#id = `${idOf(flow.lowering.fn)}.${entry.id}`;
    this.#hasHot = blocks.some(b => this.#heat(b));
    this.#isWeighed = !!this.#body.counts?.[entry.id];
    const repeats = ({ id, instrs }: Block) =>
      this.#body.counts?.[id]! > 1 || instrs.some(i => i.op === "call" && i.x.known?.id === flow.code.id);
    this.#runsSeldom =
      !around.without.includes("leads") &&
      (around.profile ? !blocks.some(repeats) : !!around.grades?.every(grade => grade === GRADE.idle));
    this.lines.push("Block 0", "Parameters i i i i i i", "Const i 0");
    this.#parameters = [0, 1, 2, 3, 4, 5].map(n => this.#line(`Get i ${n}`));
    [this.#block, this.#instr] = [entry, entry.instrs[0]];
    if (entry.isRemoved) return (this.#trap(), this);
    this.#weigh(1);
    // The loop around an iterator may be that of a built-in.
    if (
      (this.#checksStack =
        (makesCalls(blocks) && (around.stops || !flow.proofs?.of.cannotRecurse)) ||
        (this.around.stops && flow.lowering.fn.name === "next"))
    )
      this.#runsSeldom && !this.#hasHot && !around.outlastsLimits
        ? this.#checkStack()
        : this.#refuse(this.#isStackLow(), "overflow");
    const check = this.lines.indexOf("Frame");
    this.#entries = this.#count;
    // Some check in any case, so that no chain without a check is long.
    this.#mayRecurse =
      this.flow.lowering.part.isSystem ||
      this.#count < WARM ||
      !!flow.resume ||
      flow.lowering.fn.name === "next" ||
      flow.code.id % 31 === 0 ||
      around.without.includes("recursion");
    // Before anything is allocated: state.call is no root, and the caller may be done with new.target.
    if (blocks.some(b => b.instrs.some(i => i.op === "target"))) {
      this.#target = this.#op("ZShr", this.#load(this.#state("call"), 0), this.#word(RUNTIME.TARGET_SHIFT));
      this.claims?.halves.add(this.#target);
    }
    if (this.#body.slots && !around.without.includes("steps") && blocks.some(awaitsStep))
      this.lines.push(`Jump ${(this.#restart = this.#nextBlock++)}`, `Block ${this.#restart}`);
    this.#planStorage(blocks, depth);
    if (!depth && this.#callsItselfLast) {
      const start = (this.#start = {
        permits: [],
        block: this.#nextBlock++,
        variables: this.#parameters.slice(1).map(() => this.#nextVariable++),
      });
      this.#startWith(this.#parameters.splice(1), start.block);
      this.#parameters.push(...start.variables.map(variable => this.#line(`Get i ${variable}`)));
      if (around.polls) this.#poll();
    }
    this.#planAppends();
    this.#planHolds(blocks);
    this.#planScalars(blocks);
    if (flow.lowering.fn.name === PLANTED) this.#plantFaults();
    this.#line(`Jump ${this.#label(entry)}`);
    if (CENSUS) {
      const mark = (id: number) => this.#invoke(STUBS.get("census")!.id, [this.#int(id)], false);
      this.#census = new Census(mark, !!this.#body.counts || !around.profile);
    }
    for (const b of blocks) this.#emitBlock(b);
    this.#endStorage();
    this.#census?.write();
    if (this.#callsOnlyShallow && !around.without.includes("recursion")) this.#mayRecurse = false;
    if (check >= 0 && !this.#mayRecurse)
      for (let n = check; !this.lines[n].startsWith("Branch"); n++) this.lines[n] = "Const w 0";
    // The next round would overwrite what this one has made in the frame.
    if (this.#start && this.lines.some((line, n) => line.startsWith("Slot") && n !== this.#holds))
      for (const permit of this.#start.permits) this.lines[permit] = "Const w 0";
    this.#checkScratch();
    // As `listSlot` of lir.ts.
    if (this.#scratch) this.lines[2] = slotOfValues(8 * this.#scratch, 0, true);
    markFalseTailCalls(this.lines, this.frames, this.#harmless, this.#pinned);
    if (RECHECK) (this.frames.push(this.frames[0]), this.calls.push(2 * this.#group), this.notes.push(undefined));
  }
  /** Whether it seems to make tail calls of itself that can be jumps. Those do not check the stack, or leave anything in the frame. */
  get #callsItselfLast() {
    const { flow, around } = this;
    // Doubts have no storage here, and would take the jump for a return that drops the arguments.
    if (DOUBTS) return false;
    if (!(this.#hasHot || this.#count >= WARM) || this.#body.storage || around.stops || around.records) return false;
    const id = idOf(flow.lowering.fn);
    const isOfItself = (i: RegInstr) =>
      (i.x.known?.id ?? onlyFunction(flow.proofs?.known[i.args[0]])) === id ||
      around.forecast?.seemsToCall(flow, i, id);
    const isLast = (i: RegInstr) => i.op === "call" && isTailPlace(i.site) && isOfItself(i);
    return flow.blocks.some(b => b.instrs.some(isLast)) && canStartAgain(flow);
  }
  #startWith(parameters: Line[], next: number) {
    const { block, variables } = this.#start!;
    parameters.forEach((line, n) => this.#line(`Set ${line} ${variables[n]}`));
    this.lines.push(`Jump ${block}`, `Block ${next}`);
  }
  /** The call that the current instruction stands for, rather than a step of it. */
  #callFunction(id: number, f: Value, self: Value, args: Value[], known?: Callee) {
    const isLast =
      this.#start &&
      this.#instr.op === "call" &&
      !this.#body.call &&
      !this.#block.handler &&
      areTailCalls(this.#frames);
    if (!isLast || id !== idOf(this.flow.lowering.fn)) return this.#enter(id, f, self, args, known);
    const { block, variables } = this.#start!;
    const isComputed = (v?: Value) => v && v.type & NUMBER && within(v.type, NUMBER | BIGINT | STRING);
    const hunches = variables
      .filter((_, n) => isComputed(args[n - 1]))
      .map((variable): Hunch => [variable, ANY_NUMBER]);
    if (hunches.length) this.#hints.rounds.set(block, hunches);
    const jump = (need: Need) => {
      const permit = this.#line("Const w 1");
      this.#start!.permits.push(permit);
      need(permit);
      // A construction keeps its frame for stack traces. It has an object for "this".
      if (this.around.sourceOf(id)?.takesThis) need(this.#op("Equal", this.#parameters[1], this.#as(UNDEFINED, "V")));
      if (f.line !== undefined) need(this.#op("Equal", this.#as(f, "V"), this.#parameters[0]));
      this.#startWith(
        [self, ...padded(args)].map(v => this.#as(v, "V")),
        this.#nextBlock++,
      );
      return this.#int(0);
    };
    const again = () => this.#either("i", jump, () => this.#enter(id, f, self, args, known));
    // Held variables stay for as long as any other tail call would keep them.
    return this.#holds ? this.#unlessDeep(() => this.#enterDirectly(id, f, self, args, known), again) : again();
  }
  /** One for the audit, and one for BUN_STATIC_RECHECK. Neither does any harm if the first argument is an object. */
  #plantFaults() {
    const slot = this.#line("Slot 8");
    this.#load(this.#parameters[2], 8, "w");
    for (const n of [1, 2]) (this.#store(this.#int(n), slot, 0, CONTENTS), this.#load(slot, 0, "w", LAYOUTS));
    this.#warmLines = Infinity;
  }
  /** For "optimizeAll". */
  finish() {
    const pays =
      (4 * this.#warmLines > this.lines.length || this.#hints.hunches.size + this.#hints.rounds.size > 0) &&
      !this.around.without.includes("versions");
    const comparer = RECHECK ? `Invoke i ${STUBS.get("doubt_same")!.id} ${this.notes.length - 1}` : undefined;
    const isBusy = this.#hasHot && this.flow.blocks.some(b => this.#isBusy(b));
    const request = pays ? requestOf(BUDGETS[+isBusy], comparer, this.#hints) : undefined;
    declare(this.lines, this.#declarations);
    for (const [line, bounds] of this.ledger.lifetimes) this.lines[line] += " " + bounds.join(" ");
    return { text: this.lines.join("\n") + "\n\n", request };
  }
  get flow() {
    return this.#body.flow;
  }
  get #count() {
    return this.#body.counts?.[this.#block.id] ?? 0;
  }
  get #group() {
    return this.#body.groups?.[this.#block.id] ?? UNUSED;
  }
  get #isWarm() {
    return this.#isHot || this.#count >= WARM;
  }
  get #grade() {
    return this.#gradeOf(this.#block);
  }
  /** What is inlined has that of its call. */
  #gradeOf(b: Block) {
    if (this.#isOnFloor(b)) return this.#floorOf(b);
    return this.#body.call?.grade ?? this.#body.grade ?? this.around.grades?.[b.id] ?? GRADE.busy;
  }
  /** The grade that it has whatever the profile says. */
  #floorOf(b: Block) {
    const { floor } = this.around;
    if (!floor || this.#fails(b)) return GRADE.idle;
    const given = (this.#body.call ?? this.#body).floor;
    return given ?? (floor.isHot || b.inShortLoop ? (floor.grades?.[b.id] ?? GRADE.busy) : GRADE.idle);
  }
  /** Of what is inlined in the current block. */
  get #innerFloor() {
    return Math.max(this.#floorOf(this.#block), this.around.floor && this.#isHot ? GRADE.hot : GRADE.idle);
  }
  /** A loop may run far longer on another input. */
  #wasHot(b: Block) {
    const { counts } = this.#body;
    return !!counts && counts[b.id] >= Math.min(HOT, Math.max(2 * WARM, 3 * counts[0]));
  }
  /** Whether it is hot by the guess alone. */
  #isOnFloor(b: Block) {
    return this.#floorOf(b) >= GRADE.hot && !(this.#body.counts?.[b.id]! >= HOT);
  }
  /** If its counts decide what the current block gets. Its facts are used in any case. */
  get #profile() {
    return this.#isOnFloor(this.#block) ? undefined : this.around.profile;
  }
  get #forecast() {
    return this.around.profile && (this.#count || !this.#isOnFloor(this.#block)) ? undefined : this.around.forecast;
  }
  /** Of a hot block, whether it is worth many bytes to save a little. Code that mostly computes gains more than a little. */
  #isBusy(b: Block) {
    return this.#gradeOf(b) === GRADE.busy || !!b.isTight || !!this.#usesIn(b)?.dense.has(b);
  }
  /** Whether a call from here may have a lead. */
  get #isSeldom() {
    if (this.#rarely && (this.around.grades || this.#isOnFloor(this.#block))) return true;
    return (this.#runsSeldom || this.#grade === GRADE.idle) && !this.#isHot && !this.#block.inShortLoop;
  }
  /** Whether the block has run so often, or without a profile is taken to. */
  #reaches(count: number) {
    return this.#profile ? this.#count >= count : this.#isWarm;
  }
  /** What the profile has seen there, or else what is predicted. */
  #factsOf(i: RegInstr, key: string | typeof CALLEE): Facts | undefined {
    if (this.#count) return this.around.profile!.factsOf(i, key);
    return this.#isWarm ? this.#forecast?.factsOf(this.flow, i, key) : undefined;
  }
  /** In a loop, a wrong kind of value must not cost a call in each round. So the fast paths for the others stay. */
  get #hedges() {
    return !!this.#forecast && this.#isInLoop;
  }
  get #isInLoop() {
    return !!this.#block.inShortLoop || !!this.#body.call?.isInLoop;
  }
  get #handler(): number | undefined {
    if (this.#stretch) return this.#stretch.handler;
    return this.#block.handler ? this.#label(this.#block.handler) : this.#body.call?.handler;
  }
  #bodyOf(flow: Flow, calls?: number): Body {
    const countsOf = (kind: "peaks" | "totals" | "groups") =>
      this.around.profile?.countsOf(idOf(flow.lowering.fn), flow.blocks.length, kind);
    const totals = countsOf("totals");
    const [peaks, groups] = [totals && countsOf("peaks"), totals && countsOf("groups")];
    const measured = !!totals?.[0] && {
      totals,
      counts: calls ? Array.from(totals, (n, id) => Math.min((n * calls) / totals[0], peaks![id])) : [...peaks!],
      groups: Array.from(groups!, group => (calls === undefined ? group : Math.max(group, this.#group))),
    };
    return {
      flow,
      ...measured,
      labels: new Map(),
      variables: new Map(),
      values: new Map(),

      methods: new Map(),
    };
  }
  #heat(b: Block, isTight = b.isTight) {
    const [isHot, records, counts] = [this.around.isHot, this.around.records, this.#body.counts];
    if (this.#gradeOf(b) < GRADE.hot) return false;
    if (isTight && !records && !this.around.without.includes("loops")) return true;
    if (!records && this.#isOnFloor(b)) return true;
    return (
      !records &&
      (counts
        ? this.#wasHot(b)
        : (isHot || !!b.inShortLoop || (!!this.#body.call && !this.around.profile)) && !this.#fails(b))
    );
  }
  #fails(b: Block) {
    const { op } = b.instrs.at(-1)!;
    return op === "throw" || op === "unreachable";
  }
  /** Returns false for an inlined block to which nothing leads so far. */
  #emitBlock(b: Block) {
    const { call, labels } = this.#body;
    if (call && !labels.has(b.scan?.blocks[0] ?? b)) return false;
    const [scan, first] = [b.scan, this.lines.length];
    const isVersioned =
      !!scan &&
      !this.around.records &&
      !this.around.without.includes("loops") &&
      this.#gradeOf(scan.blocks[0]) >= GRADE.hot &&
      !this.#roundsOf(scan.blocks[0]);
    if (!isVersioned && call && !labels.has(b)) return false;
    if (!isVersioned || scan.blocks[0].isRemoved) this.#emitInstructions(b, this.#heat(b));
    else if (b === scan.blocks[0]) this.#emitScan(scan);
    if (this.#usesIn(b)?.dense.has(b)) this.#hints.dense.push([first, this.lines.length]);
    const isGuessed = this.#isOnFloor(b) || (this.around.isHot && this.#gradeOf(b) >= GRADE.hot);
    if (!this.#body.call && (this.#count >= WARM || b.isTight || isGuessed))
      this.#warmLines += (this.lines.length - first) * (this.#heat(b) ? 4 : 1);
    return true;
  }
  /** Once for counters that start as integers, and once as any other loop. */
  #emitScan({ blocks, counters, types }: Scan) {
    const [outer, { flow }, [head]] = [this.#body, this, blocks];
    const regs = new Set(blocks.flatMap(b => b.instrs.map(i => i.dst)));
    const changed = [...regs].filter(
      r => flow.crossesBlocks[r] && this.#repIn(r, types) !== this.#repIn(r) && !outer.slots?.has(r),
    );
    for (const b of blocks)
      for (const i of b.instrs) for (const r of [i.dst, ...i.args]) if (flow.crossesBlocks[r]) this.#variable(r);
    const inner: Body = {
      ...outer,
      labels: new Map(),
      variables: new Map(outer.variables),
      methods: new Map(outer.methods),
    };
    for (const r of changed) inner.variables.delete(r);

    this.#begin(head, true);
    const other = this.#nextBlock++;
    const integers = counters.map(r => {
      const v = this.#value(r);
      const n: Value = { type: INT, rep: "I", line: this.#op("SExt32", this.#op("Trunc", this.#as(v, "I"))) };
      const isSame = this.#op("Equal", this.#as(n, "V"), this.#as(v, "V"));
      return (this.lines.push(`Branch ${isSame} ${this.#nextBlock} ${-other}`, `Block ${this.#nextBlock++}`), n);
    });
    this.#body = inner;
    flow.assuming(types, () => {
      counters.forEach((r, n) => this.#define(r, integers[n]));
      this.#line(`Jump ${this.#label(head)}`);
      for (const b of blocks) this.#emitInstructions(b, this.#heat(b));
    });
    this.#body = outer;
    for (const [exit, label] of inner.labels) {
      if (blocks.includes(exit)) continue;
      this.#line(`Block ${label}`);
      for (const r of changed) {
        const rep = this.#repIn(r, types);
        const line = this.#line(`Get ${KINDS[rep]} ${inner.variables.get(r)}`);
        // The solver may know more than the copy assumes.
        const known = rep === "V" && flow.proofs?.known[r];
        if (known) this.claims?.known.push({ line, known, from: this.lines.length });
        this.#define(r, { type: types[r], rep, line }, exit.instrs[0].op === "catch");
      }
      this.#line(`Jump ${this.#label(exit)}`);
    }

    [this.#block, this.#isHot] = [head, false];
    this.#line(`Block ${other}`);
    this.#weigh(0);
    outer.labels.delete(head);
    this.#line(`Jump ${this.#label(head)}`);
    this.#body = { ...outer, groups: undefined };
    for (const b of blocks) this.#emitInstructions(b, this.#heat(b, false));
    [this.#body, this.#block] = [outer, head];
  }
  /** node:vm stops code by making the limit of the stack negative. */
  #poll() {
    const limit = this.#load(this.#state("stack_limit"), 0, "i", this.lines.length);
    this.#refuse(this.#op("LessThan", limit, this.#int(0)), "overflow");
  }
  #begin(b: Block, isHot: boolean) {
    [this.#block, this.#isHot] = [b, isHot];
    this.#body.values.clear();
    this.#line(`Block ${this.#label(b)}`);
  }
  #trap() {
    [this.hasTrap, this.#method, this.#holder] = [true, undefined, undefined];
    this.#invoke(STUBS.get("removed")!.id, [], false);
    this.#line("Oops");
  }
  #countRun({ id, instrs }: Block) {
    const [{ code, lowering }, returns] = [this.flow, instrs.at(-1)!.op === "ret"];
    const first = this.lines.length;
    const isRoot = lowering.part.sealed && code.flags & IS_ROOT;
    if (isRoot && (returns || instrs.some(i => i.op === "runtime" && /^(end_)?step$/.test(i.x))))
      this.#invoke(STUBS.get("between_steps")!.id, [], false);
    const counters = this.#address(`n${idOf(lowering.fn)}`);
    // In line, this makes the code of a large program too long for ARM64.
    this.#invoke(
      STUBS.get(id ? "count_block" : "count_call")!.id,
      [counters, id ? this.#int(id) : this.#address("N")],
      false,
    );
    for (let n = first; !isRoot && n < this.lines.length; n++) this.#harmless.drops.add(n);
  }
  #pollsAt(head: Block) {
    return this.around.polls && (this.around.stops || !head.isCounted);
  }
  #emitInstructions(b: Block, isHot: boolean) {
    this.#begin(b, isHot);
    if (b.isRemoved) return this.#trap();
    if (!this.#body.call) this.heats?.push([b.id, isHot]);
    else if (this.heats && !isHot && !this.#fails(b)) this.heats.at(-1)![1] = false;
    this.#guessRounds(b);
    if (this.around.records && (!b.id || b.instrs.at(-1)!.op !== "unreachable")) this.#countRun(b);
    const { storage } = this.#body;
    // The test below may throw.
    if (storage?.opens.has(b)) this.#noteTop(WHOLE);
    if (this.#pollsAt(b) && isLoopHead(b)) ((this.#instr = b.instrs[0]), this.#poll());
    if (storage?.loops.has(b)) this.#putBack(b.id);
    const bargains =
      !this.#body.call && this.around.hasBargains?.[b.id]
        ? (this.#bargains ??= new Bargains(this.flow, this.around.forecast))
        : undefined;
    const hasStretches = isHot && this.#mayHaveStretches;
    for (let n = 0; n < b.instrs.length; n++) {
      const i = b.instrs[n];
      if (this.#body.joins?.has(i)) this.#joinStretches(i);
      if (i.fact?.isReached === false) return void this.#line("Oops");
      if (i.guards?.isUnreached) return this.#trap();
      if (hasStretches) this.#tryStretch(n);
      if (this.#body.appends) this.#share(this.#body.appends.shares.get(i));
      this.#body.copy!.steps?.push([this.lines.length, i]);
      if (storage && n === b.instrs.length - 1) this.#leave(storage, i);
      const note = (this.#body.note = this.notes.length);
      this.#instr = i;
      if (bargains) this.#isHot = bargains.leastGradeOf(i) <= this.#grade || this.#added.length > 0;
      const result = this.#census ? this.#counted(i, n) : this.#result(i, n);
      if (i.type && result?.line && result.rep === "V")
        this.claims?.known.push({ line: result.line, known: i.fact!.result, from: this.lines.length });
      this.#body.copy!.steps?.push([this.lines.length]);
      if (result && i.guards?.result) this.#guardResult(result, i.guards.result, i.dst);
      if (result) this.#define(i.dst, result);
      if (note < this.notes.length) storage?.steps.push([(i as IrInstr).index, note, this.notes.length]);
      this.#closeStretches(i, result);
    }
    if (this.#added.length) throw new Error("a store to a struct is still waiting");
  }
  #result(i: RegInstr, position: number) {
    if (isKeep(i)) return;
    // Only a stretch has a use for the parent of a class without a constructor.
    if (this.around.records && i.op === "new" && i.x.spread && i.x.hasTarget)
      this.#stub("noting_callee", this.#value(i.args[0]), this.#int(CALLEE));
    return this.#body.scalars ? this.#withScalars(i, () => this.#whole(i, position)) : this.#whole(i, position);
  }
  #whole(i: RegInstr, position: number) {
    const fused = this.#fused(i, position);
    if (fused) return fused();
    const inlined = this.#inGenerator(i) ?? this.#aroundGenerator(i, position);
    if (inlined) return inlined();
    return this.#ofCoroutine(i, position) ?? (i.fact && this.#provenResult(i)) ?? this.#operation(i, position);
  }
  #counted(i: RegInstr, position: number) {
    const isFirst = !position && (!this.#block.id || this.#block === this.flow.resume);
    return this.#census!.site(i, this.flow.lowering.fn, isFirst, () => this.#result(i, position));
  }

  // Objects in variables

  #planScalars(blocks: Block[]) {
    const [{ flow, counts, call }, { profile, without, otherFunction }] = [this.#body, this.around];
    if (!counts || !flow.lowering.part.sealed || DOUBTS || without.includes("scalars")) return;
    const returned = call?.taker.scalars;
    const isSource = (i: RegInstr) => {
      if (i.op === "argument") return !!call?.operands[i.x + 2]?.unmade?.keys;
      // One that has only constants is made once anyway.
      if (i.op !== "call") return !!returned || i.args.some(r => !flow.constants[r]);
      if (i.node.callee?.property?.name === "filter") return true;
      const id = i.x.known?.id ?? profile!.factsOf(i, CALLEE)?.callee;
      const callee = id >= FIRST_FUNCTION && otherFunction(id);
      return !!callee && !callee.resume && returnsLiteral(callee);
    };
    const warm = blocks.filter(b => counts[b.id] >= WARM);
    for (const [r, keys] of findScalars(flow, warm, isSource, returned && [...returned.variables.keys()]))
      (this.#body.scalars ??= new Map()).set(r, this.#newScalars(keys));
  }
  #newScalars(keys: Iterable<Key>): Scalars {
    const variables = new Map(Array.from(keys, key => [key, this.#nextVariable++]));
    return { flag: this.#nextVariable++, variables, isUsed: false };
  }
  /** Without a source, the value is real. */
  #setScalars(to: Scalars, from?: Scalars | Map<Key, Value>) {
    const other = from instanceof Map ? undefined : from;
    for (const [key, variable] of to.variables) {
      const v = from instanceof Map ? from.get(key)! : UNDEFINED;
      this.#line(`Set ${other ? this.#line(`Get i ${other.variables.get(key)}`) : this.#as(v, "V")} ${variable}`);
    }
    this.#line(`Set ${other ? this.#line(`Get w ${other.flag}`) : this.#word(+!!from)} ${to.flag}`);
    to.isUsed ||= !!from;
  }
  get #standIn(): Value {
    return { type: OBJECT, rep: "V", line: this.#address("pObject.prototype") };
  }
  #withScalars(i: RegInstr, usual: () => Value | undefined): Value | undefined {
    const [body, { flow }] = [this.#body, this];
    const [to, from] = [i.dst, i.args[0]].map(r => body.scalars!.get(r));
    if (from && i.op === "ret") this.#setScalars(body.call!.taker.scalars!, from);
    if (to && isLiteral(i) && !this.#owned?.box) {
      const fields = fieldsOf(
        [...to.variables.keys()],
        keysOf(i),
        this.#operands(i),
        constantOf,
        i.op === "packed" ? annotations!.structs[i.x.room] : undefined,
      );
      if (fields) return (this.#setScalars(to, fields), this.#standIn);
    }
    // The register keeps what it has if the call throws.
    const result = (body.result = to && i.op === "call" ? this.#newScalars(to.variables.keys()) : undefined);
    if (result) this.#setScalars(result);
    let v: Value | undefined;
    if (from && (i.op === "get" || i.op === "field" || i.op === "runtime" || i.op === "cast")) {
      const variable = from.variables.get(keyReadBy(i, flow)!);
      const quickly = () => (variable ? this.#line(`Get i ${variable}`) : this.#standIn.line);
      v = this.#made(this.#choose("i", this.#line(`Get w ${from.flag}`), quickly, () => this.#as(usual()!, "V"), 0.9));
    } else v = usual();
    body.result = undefined;
    if (!to) return v;
    const fields =
      v?.unmade?.keys && fieldsOf([...to.variables.keys()], v.unmade.keys, v.unmade.parts, constantOf, v.unmade.struct);
    const source = fields ?? (result?.isUsed ? result : isCopy(i) ? from : undefined);
    if (source || flow.sets[i.dst] > 1 || this.#block.scan) this.#setScalars(to, source);
    else body.scalars!.delete(i.dst);
    return fields ? this.#standIn : v;
  }

  // Stretches. See stretches/plan.ts.

  /** The one that is being emitted. Whatever it may throw, such as for lack of memory, is thrown at its start. */
  #stretch?: {
    failure: number;
    counter: Line;
    mayFail?: boolean;
    handler: number | undefined;
    frames: number[];
    /** Makes sure that the next call of the runtime has no effect. Without this, the stretch is given up there. */
    permit?(): boolean;
  };
  /** The instructions that have a stretch. */
  #stretched = new Set<RegInstr>();
  #stretchBudget?: { work: number; size: number };
  /** Of a hot block, unless it is that by the guess alone. */
  get #isMeasured() {
    return !!this.#profile || this.#wasHot(this.#block);
  }
  get #mayHaveStretches() {
    const { records, without } = this.around;
    const { resume, lowering } = this.flow;
    if (resume && !this.#body.slots) return false;
    if (this.#body.call || lowering.part.isSystem || lowering.reader || records || DOUBTS || CENSUS) return false;
    return !without.includes("stretches") && (this.#isMeasured || this.#repeats);
  }
  /** Of a hot block without a profile. */
  get #repeats() {
    if (this.#isInLoop || this.#isBusy(this.#block)) return true;
    return !!this.around.isAllBusy && isInAnyLoop(this.flow, this.#block);
  }
  #tryStretch(position: number) {
    const [{ flow }, block] = [this, this.#block];
    const unprofiled = () => flow.blocks.reduce((sum, b) => sum + STRETCHED_PER_INSTR * b.instrs.length, 0);
    const budget = (this.#stretchBudget ??= {
      work: MAX_WORK,
      size: Math.min(MAX_STRETCHED, this.around.profile ? Infinity : unprofiled()),
    });
    const i = (this.#instr = block.instrs[position]);
    if (this.#stretched.has(i) || this.#method || this.#holder || this.#added.length) return;
    if (budget.work < 0 || !mayStartStretch(flow, i)) return;
    const stretch = planStretch(flow, block, position, this.#advisor, budget);
    if (!stretch || stretch.size > budget.size) return;
    for (const i of stretch.instrs) this.#stretched.add(i);
    budget.size -= stretch.size;
    const note = this.notes.length;
    this.#emitStretch(stretch);
    // It makes no object in the frame, so it only needs those that are in use at its start.
    if (note < this.notes.length) this.#body.storage?.steps.push([(i as IrInstr).index, note, this.notes.length]);
  }
  #otherBodies = new Map<Flow, Body>();
  /** As if that instruction were emitted in a hot block, with these operands. */
  #at<T>({ flow, block, i }: Origin, operands: Value[], run: () => T) {
    const saved = [this.#body, this.#block, this.#instr, this.#isHot] as const;
    const body = this.#otherBodies.getOrInsertComputed(flow, () => this.#bodyOf(flow));
    body.floor = this.#innerFloor;
    [this.#body, this.#block, this.#instr, this.#isHot] = [body, block, i, true];
    // The grades are those of this function.
    body.grade = saved[0].grade ?? this.around.grades?.[saved[1].id] ?? GRADE.busy;
    body.values = new Map(operands.map((v, n) => [i.args[n], v]));
    const result = run();
    [this.#body, this.#block, this.#instr, this.#isHot] = saved;
    return result;
  }
  get #advisor(): Advisor {
    const [body, { otherFunction, sourceOf, profile, forecast }] = [this.#body, this.around];
    const { appends, fused, methods, unmade, scalars, generators, values } = body;
    const isMeasured = this.#isMeasured;
    const factsOf = (origin: Origin, key: string | typeof CALLEE) =>
      this.#at(origin, [], () => this.#factsOf(origin.i, key));
    // A store to the frame of a coroutine is an effect. Its blocks are entered in any order, so a stretch stays in its own.
    const isOfFrame = ({ op, dst }: RegInstr) => body.slots && (body.slots.has(dst) || op === "jmp" || op === "br");
    const ownerOf = (classes: number[], key: string) =>
      classes.find(id => [key, `get ${key}`].some(name => this.around.memberOf(keyInClass(id, name))?.[1]));
    return {
      otherFunction(id, maxSize) {
        const flow = otherFunction(id, maxSize);
        // All of a stretch has the frames of its start, so the library would read as the program does.
        return flow?.lowering.reader ? undefined : flow;
      },
      sourceOf,
      factsOf,
      mayLoop: head => !this.#pollsAt(head),
      allows: (i, isOuter) =>
        !isOuter ||
        !(isOfFrame(i) || fused?.has(i) || appends?.shares.has(i) || appends?.sites.has(i) || appends?.operands.has(i)),
      hasValue: r =>
        ![methods, unmade, scalars, generators, this.#unread].some(all => all?.has(r)) && !values.get(r)?.lent,
      hasScalars: r => !!scalars?.has(r),
      savesCopy: v => !!this.#structOfVirtual(v),
      savesMisses: v => !!this.#startOfHeir(v),
      isRare(flow, { id }) {
        const counts = profile?.countsOf(flow.code.id, flow.blocks.length);
        return isMeasured ? !counts || 32 * counts[id] <= counts[0] : undefined;
      },
      nameOf: x => nameIn(constantOf(x)),
      kindsOf({ flow, block, i }, n) {
        const facts = i.node?.quote && profile?.factsOf(i, keyOfOperand(block, i, i.args[n]));
        return facts ? commonKinds(facts.kinds) : (forecast?.kindsOf(flow, i, i.args[n], false) ?? 0);
      },
      seemsIndex(origin) {
        const { isArray, views } = forecast?.listsOf(origin.flow, origin.i) ?? {};
        return !!(isArray || views?.length) || factsOf(origin, "")?.position !== undefined;
      },
      calleeOf: (origin, classes = [], isOfReceiver) => {
        // As in `(0, exports.f)()`.
        const { callee } = origin.i.node;
        const key = (callee?.expressions?.at(-1) ?? callee)?.property?.name;
        const ofClass = key && classes.map(id => this.around.memberOf(keyInClass(id, key))?.[1]).find(Boolean);
        const [usual, named] = [factsOf(origin, CALLEE), this.#expecting(ofClass || this.#member(key)[1])];
        return isOfReceiver && ofClass ? (named ?? usual) : (usual ?? named);
      },
      forwardedBy: origin =>
        this.#at(origin, [], () =>
          this.#count ? profile!.factsOf(origin.i, FORWARDED) : this.#forecast?.forwardedBy(origin.flow, origin.i),
        ),
      ownerOf,
      getterOf: (classes, key) => {
        const owner = ownerOf(classes, key);
        const facts = this.#expecting((owner && this.around.memberOf(keyInClass(owner, `get ${key}`))?.[1]) || "");
        return facts && { ...facts, kinds: facts.kinds | RUNS_CODE };
      },
      builtinOf(origin, link, count) {
        const { callee } = origin.i.node;
        const codes = link?.[0] === "p" ? [link.slice(1)] : BUILTINS.get(factsOf(origin, CALLEE)?.callee!);
        if (callee?.property?.name === "charCodeAt" && count === 1) return "String.prototype.charCodeAt";
        if (callee?.property?.name === "isArray" && count === 1) return "Array.isArray";
        if (callee?.name === "Number" && count === 1) return "Number";
        return (codes ?? [formulaNamed(callee)]).find(code => code && hasFormula(code, count));
      },
    };
  }
  #giveUp() {
    this.#stretch!.mayFail = true;
    this.lines.push(`Jump ${this.#stretch!.failure}`, `Block ${this.#nextBlock++}`);
  }
  #assume: Need = condition => {
    this.#stretch!.mayFail = true;
    this.lines.push(`Branch ${condition} ${this.#nextBlock} ${-this.#stretch!.failure}`, `Block ${this.#nextBlock++}`);
  };
  /** A read that misses its cache takes longer than in the usual code, so each one lengthens the pause. */
  #countMiss() {
    const [{ counter }, place] = [this.#stretch!, this.#places.ofKey("%pause")];
    const pause = this.#op("Add", this.#placed(place, this.#load(counter, 4, "w")), this.#word(TICK));
    this.#store(pause, counter, 4, CONTENTS, place);
    this.#assume(this.#op("Below", pause, this.#word(PAUSE)));
  }
  #permitting<T>(condition: (() => Line) | undefined, run: () => T) {
    const stretch = this.#stretch!;
    stretch.permit = () => (condition && this.#assume(condition()), true);
    const result = run();
    return ((stretch.permit = undefined), result);
  }
  /** The usual code follows. One that has failed is left out for a while, in case it always does. */
  #emitStretch({ pieces }: Stretch) {
    const [failure, pausing, usual] = [this.#nextBlock++, this.#nextBlock++, this.#nextBlock++];
    const labels = new Map(pieces.map(piece => [piece, this.#nextBlock++]));
    const variables = new Map(pieces.flatMap(piece => piece.parameters).map(v => [v, this.#nextVariable++]));
    const values = new Map<Term, Value>();
    const valueOf = (v: Term): Value =>
      v instanceof Constant ? { type: v.type, rep: "V", constant: v.x } : values.get(v)!;
    const counter = this.#address(`g%pause ${this.flow.code.id} ${(this.#instr as IrInstr).index}`);
    const place = this.#places.ofKey("%pause");
    const pause = this.#placed(place, this.#load(counter, 4, "w"));
    const first = this.#line(`Branch ${pause} ${pausing} ${labels.get(pieces[0])}`);
    const entrance = { line: first, usual };

    this.#stretch = { failure, counter, handler: this.#handler, frames: this.#frames };
    const isRare = ({ end }: Piece) => end.kind === "fail";
    for (const [{ parameters, steps, end }, label] of labels) {
      this.#line(`Block ${label}`);
      for (const v of parameters) {
        const rep = this.#repOf(v.type);
        if (v.type === INT) this.#hints.ints.add(variables.get(v)!);
        values.set(v, { type: v.type, rep, line: this.#line(`Get ${KINDS[rep]} ${variables.get(v)}`) });
      }
      for (const step of steps) {
        const [{ kind, origin, x, result }, operands] = [step, step.operands.map(valueOf)];
        if (kind === "edge") this.#passEdge(origin.block, x);
        else if (kind === "register") values.set(result, this.#contents(x));
        else
          values.set(
            result,
            this.#at(origin, operands, () => this.#step(step, operands))!,
          );
        const { rep, line, type } = values.get(result) ?? {};
        // Without its slow path, the result of an instruction is a line that only has its type from here on.
        if (rep === "V" && line && type !== ANY && type !== WORD)
          this.claims?.known.push({ line, known: { ...UNKNOWN, may: mayOfType(type!) }, from: this.lines.length });
      }
      if (end.kind === "fail") this.#line(`Jump ${failure}`);
      else if (end.kind === "jump") {
        for (const [n, v] of end.to.parameters.entries())
          this.#line(`Set ${this.#as(valueOf(end.values[n]), this.#repOf(v.type))} ${variables.get(v)}`);
        this.#line(`Jump ${labels.get(end.to)}`);
      } else if (end.kind === "branch") {
        const [yes, no] = end.ways.map(way => labels.get(way)! * (isRare(way) && !end.ways.every(isRare) ? -1 : 1));
        this.#at(end.origin, [valueOf(end.test)], () => {
          const test = this.#truthy(this.#operands(end.origin.i)[0]);
          const isMeasured = this.#body.totals?.[this.#block.id] && yes > 0 && no > 0;
          isMeasured ? this.#branch(test, [yes, no], this.#shares()) : this.#line(`Branch ${test} ${yes} ${no}`);
        });
      } else {
        for (const v of virtualsOf(end.registers.values())!)
          values.set(
            v,
            this.#permitting(undefined, () => this.#makeVirtual(v, valueOf)),
          );
        this.#leaveStretch(
          entrance,
          end.origin,
          Array.from(end.registers, ([r, v]) => [r, valueOf(v)]),
        );
      }
    }
    if (!this.#stretch.mayFail && !pieces.some(isRare)) this.lines[first] = `Jump ${labels.get(pieces[0])}`;
    this.#stretch = undefined;
    this.#warmLines += 4 * (this.lines.length - first);

    for (const label of [failure, pausing]) {
      this.#line(`Block ${label}`);
      // The usual code has to stay as fast as it is without a stretch.
      if (label === failure) this.#weigh(0);
      const left = label === failure ? this.#word(PAUSE) : this.#op("Sub", pause, this.#word(TICK));
      this.#store(left, counter, 4, CONTENTS, place);
      this.#line(`Jump ${usual}`);
    }
    this.#line(`Block ${usual}`);
  }
  /** Nothing in a stretch takes from the region, but what follows it may put that back. */
  #passEdge(from: Block, to: Block) {
    const { storage } = this.#body;
    if (storage?.loops.get(to)?.has(from) === false) this.#noteTop(to.id);
    if (storage?.opens.has(to)) this.#noteTop(WHOLE);
  }
  #leaveStretch(entrance: Entrance, { block, i }: Origin, registers: [Reg, Value][]) {
    const body = this.#body;
    body.storage?.exits.push((i as IrInstr).index);
    for (const [r, v] of registers) {
      (body.joined ??= new Map()).getOrInsert(r, new Set()).add(entrance);
      this.#line(`Set ${this.#as(v, this.#repIn(r))} ${this.#variable(r)}`);
      if (body.scalars?.has(r)) this.#setScalars(body.scalars.get(r)!);
    }
    if (i === block.instrs[0]) return void this.#line(`Jump ${this.#label(block)}`);
    const join = (body.joins ??= new Map()).getOrInsertComputed(i, () => ({
      label: this.#nextBlock++,
      regs: new Set(),
    }));
    for (const [r] of registers) join.regs.add(r);
    this.#line(`Jump ${join.label}`);
  }
  /** A stretch only sets registers. Where the usual code has left more than its result to what follows, none may go past it. */
  #closeStretches(i: RegInstr, result: Value | undefined) {
    const { joined, methods, generators } = this.#body;
    const entrances = joined?.get(i.dst);
    if (!entrances) return;
    const isOfGenerator = generators?.has(i.dst) || generators?.values().some(({ call }) => call === i);
    if (result && !isOfGenerator && !methods.has(i.dst) && this.#holder?.read !== i) return;
    for (const { line, usual } of entrances) this.lines[line] = `Jump ${usual}`;
  }
  #joinStretches(i: RegInstr) {
    const { joins, values, flow } = this.#body;
    const { label, regs } = joins!.get(i)!;
    joins!.delete(i);
    for (const r of regs) {
      if (!flow.crossesBlocks[r]) this.#line(`Set ${this.#as(this.#contents(r), this.#repIn(r))} ${this.#variable(r)}`);
      values.delete(r);
    }
    this.lines.push(`Jump ${label}`, `Block ${label}`);
  }
  #step({ kind, x, result: { type } }: Step, [a, b, ...rest]: Value[]): Value | void {
    const [i, need] = [this.#instr, this.#assume];
    const found = (line: Line): Value => (this.claims?.types.set(line, type), { type, rep: "V", line });
    switch (kind) {
      case "operation":
        if (i.op === "nonnull") return need(this.#not(this.#isKind(a, "%nullish")));
        return this.#operation(i, this.#block.instrs.indexOf(i));
      case "element": {
        const [index, indices] = [this.#as(a, "V"), [b, ...rest].map((_, n) => this.#as(constantOf(n), "V"))];
        const tests = indices.map(n => this.#op("Equal", index, n));
        need(tests.reduce((x, y) => this.#op("BitOr", x, y)));
        const rep = this.#repOf(type);
        const from = ([v, ...others]: Value[], n: number): Line =>
          others.length
            ? this.#choose(
                KINDS[rep],
                tests[n],
                () => this.#as(v, rep),
                () => from(others, n + 1),
              )
            : this.#as(v, rep);
        return { type, rep, line: from([b, ...rest], 0) };
      }
      case "instanceof": {
        const answer = this.#stub("descends", a, b, this.#int(+x));
        need(this.#not(this.#is(answer, 4)));
        return { type, rep: "B", line: this.#op("Trunc", answer) };
      }
      case "number":
        if (a.type === BOOL) return { type, rep: "I", line: this.#op("ZExt32", this.#truthy(a)) };
        return (need(this.#isNumber(a)), within(a.type, NUMBER) ? a : { type, rep: "D", line: this.#as(a, "D") });
      case "arithmetic": {
        const result = this.#permitting(undefined, () => this.#arithmetic(i, a, b, type));
        return (result.rep === "V" && found(result.line!), { ...result, type });
      }
      case "read": {
        const isQuiet = () => (this.#countMiss(), this.#test(nameIn(b) ? "reads_quietly" : "indexes_quietly", a, b));
        const o = this.#value(i.args[0]);
        // The facts of a callee are those of all its calls, and each of them may only have one kind.
        const facts = nameIn(b) && b.constant !== "length" ? this.#factsOf(i, nameIn(b)!) : undefined;
        if (facts && facts.kinds & OF_OBJECT && facts.kinds & (OF_STRING | OF_LIST | OF_OTHER))
          return this.#permitting(isQuiet, () => found(this.#getAt(o, this.#siteOfStep(0, nameIn(b)!), 4)));
        // That may leave out a function that is only called, but other reads share this one.
        const isProven = i.fact && i.fact.result.may !== MAY.function;
        return this.#permitting(
          isQuiet,
          () =>
            (isProven && this.#getProven(i, o, b)) || this.#useField(i, "get", o, b) || this.#made(this.#get(i, o, b)),
        );
      }
      case "lookup": {
        const isQuiet = () => (this.#countMiss(), this.#test("reads_quietly", a, constantOf(x)));
        const body = a.constant instanceof Link && a.constant.name === "pArray.prototype" ? 16 : 4;
        const site = this.#siteOfStep(0, x);
        const slowly = () => {
          // This makes it take the new answer. By chance, that would be after hundreds of misses, each with its pause.
          this.#line(`Store8 ${this.#word(255)} ${this.#state("site_misses")} 0 ${CONTENTS}`);
          return this.#stub("get_at", a, site);
        };
        return this.#permitting(isQuiet, () => found(this.#getAt(a, site, body, slowly)));
      }
      case "getter": {
        const site = this.#siteOfStep(1, x);
        const quickly = (need: Need) => this.#load(this.#pointer("Data", this.#bySite(a, site, 4, need), 8), 0);
        return found(this.#either("i", quickly, () => (this.#countMiss(), this.#stub("getter_at", a, site))));
      }
      case "prototype": {
        const line = this.#fixedPointer("Cell", this.#as(a, "V"), 8);
        return (this.claims?.halves.add(line), need(this.#not(this.#is(line, 0))), found(line));
      }
      case "record":
        return (this.#needReference(a, need, TAGS["%record"]), { ...a, type });
      case "addable": {
        const site = this.#siteOfStep(2, x);
        const isKnown = this.#op("Equal", this.#fixedPointer("Cell", site, 4), this.#as(a, "V"));
        return void this.#either(
          "v",
          need => need(isKnown),
          () => (this.#countMiss(), need(this.#test("adds_at", a, site))),
        );
      }
      case "absent": {
        const site = this.#siteOfStep(0, x);
        const isKnown = this.#op("Equal", this.#loadFixed(this.#as(a, "V"), 4, "i"), this.#loadFixed(site, 0, "i"));
        return void this.#either(
          "v",
          need => need(isKnown),
          () => (this.#countMiss(), need(this.#test("lacks_at", a, site))),
        );
      }
      case "same":
        return need(this.#op("Equal", this.#as(a, "V"), this.#as(b, "V")));
      case "callee":
        return void this.#needGuess(a, x, need);
      case "builtin":
        return this.#intrinsic(x, a, b, need) ?? found(formulaOf(this.#writer, x, [b, ...rest])!(need));
      case "undisturbed":
        return need(this.#not(this.#loadFixed(this.#state("list_flags"), 0)));
      case "guard":
        return this.#guard(a, x);
    }
  }
  #stepSites = 0;
  /** The kinds are those of `#site`. */
  #siteOfStep(kind: number, key: string) {
    this.#link(linkOf(key));
    return this.#address(`c${kind}${this.#id}%${this.#stepSites++} ${key}`);
  }
  /** What it holds has been made. */
  #makeVirtual(v: Virtual, valueOf: (v: Term) => Value) {
    const struct = this.#structOfVirtual(v);
    if (!struct) return this.#makeAsUsual(v, valueOf);
    // Nothing has seen it, so it can be packed from the start.
    const values = Array.from(v.fields.values(), valueOf);
    const quickly = (need: Need) => {
      struct.fields.forEach((field, n) => this.#needFit(values[n], field, need));
      const proto = this.#as(valueOf(v.parents[1]), "V");
      // Otherwise it is not its own word.
      need(this.#below(proto, 2 ** 32));
      return this.#takePacked(struct, proto, values, need);
    };
    const made = this.#made(this.#either("i", quickly, () => this.#makeAsUsual(v, valueOf).line));
    for (const known of v.guards.values()) this.#guard(made, known);
    return made;
  }
  /** What the usual code would copy it into, if a stretch can make that at once. */
  #structOfVirtual({ construction, fields }: Virtual) {
    if (!construction || !this.#takesCells || annotations) return;
    const struct = this.#at(construction, [], () => this.#structOfInstance(construction.i));
    const keys = [...fields.keys()];
    if (struct?.fields.length === keys.length && struct.fields.every((field, n) => field.key === keys[n]))
      return struct;
  }
  /** As "new_packed" of declared.h. The values have to fit. */
  #takePacked(struct: Struct, proto: Line, values: Value[], need: Need) {
    const cell = this.#takeCell(struct.size, need);
    this.#put(this.#int(0), cell, struct.size - 8);
    this.#put(this.#word(headerOf(struct)), cell, 0);
    const shape = this.#op("ZExt32", this.#loadFixed(this.#address(`D${struct.number}`), 0));
    if (struct.isBodiless) this.#put(this.#op("Trunc", shape), cell, 4);
    else {
      this.#put(this.#layoutOf(shape, proto), cell, 4);
      this.#put(this.#op("ZExt32", this.#loadFixed(this.#address("pREFUSALS"), 8)), cell, 12);
    }
    struct.fields.forEach((field, n) => this.#storeField(cell, field, values[n], true));
    return cell;
  }
  #makeAsUsual(v: Virtual, valueOf: (v: Term) => Value) {
    const { kind, origin, fields, adders, construction } = v;
    const values = Array.from(fields.values(), valueOf).slice(0, fields.size - adders.size);
    const [target] = v.parents.map(valueOf);
    let made = this.#at(origin, [], (): Value => {
      const { op, args } = origin.i;
      if (kind === "literal") return this.#object(origin.i, values);
      if (kind === "array") return this.#construct("array", values);
      if (kind === "record") return this.#record(values);
      if (kind === "cell") return this.#made(this.#stub("cell", ...values));
      const line = this.#instance(target, op === "runtime" && args[1] ? this.#contents(args[1]) : this.#int(0));
      return (this.claims?.types.set(line, OBJECT), { type: OBJECT, rep: "V", line });
    });
    this.#addKeys(made, v, key => valueOf(fields.get(key)!));
    if (construction) made = this.#at(construction, [target], () => this.#packInstance(construction.i, made));
    for (const known of v.guards.values()) this.#guard(made, known);
    return made;
  }
  /** How the instances of its class begin, if the constructor of its base cannot tell. */
  #startOfHeir({ classes, adders }: Virtual) {
    const [first] = adders;
    if (!first || classes.length < 2) return;
    const start = this.#at(first[1], [], () => this.#forecast?.startOf(classes[0], [...adders.keys()]));
    const usual = start && this.#at(first[1], [], () => this.#factsOf(this.#instr, first[0]));
    if (start && usual?.shape !== start.shape) return { ...start, slot: ABSENT };
  }
  /** Those of a struct take one check, as long as they come in its order. */
  #addKeys(object: Value, virtual: Virtual, valueOf: (key: string) => Value) {
    const [{ adders }, start] = [virtual, this.#startOfHeir(virtual)];
    const keys = [...adders.keys()];
    const define = (key: string) => {
      const [site, v] = [this.#siteOfStep(2, key), valueOf(key)];
      const slowly = () => this.#stub("define_at", object, site, v);
      const quickly = (need: Need) => this.#setBySite(object, site, v, need);
      this.#at(adders.get(key)!, [], () => (this.#rarely ? slowly() : this.#either("v", quickly, slowly)));
    };
    const factsOf = (key: string) => this.#at(adders.get(key)!, [], () => this.#factsOf(this.#instr, key));
    const first = start ?? (keys.length ? factsOf(keys[0]) : undefined);
    let [count, shape] = [0, first?.shape];
    for (; first && first.slot >= ABSENT && count < keys.length; shape = nameAfter(shape!, [keys[count++], 0])) {
      if (start && count < start.count) continue;
      // The first field of a class has the facts of all.
      if (
        !start &&
        count &&
        adders.get(keys[count])!.i === adders.get(keys[count - 1])!.i &&
        adders.get(keys[count])!.i.op === "fields"
      )
        continue;
      const facts = factsOf(keys[count]);
      if (!(facts?.claims! & CLAIMS_INSIDE) || facts!.shape !== shape || facts!.slot !== first.slot + count) break;
    }
    const run = keys.splice(0, count);
    if (count)
      this.#fill(
        object,
        first!,
        run.map(key => [key, 0]),
        run.map(valueOf),
        () => run.forEach(define),
      );
    keys.forEach(define);
  }

  // Owned objects

  #planStorage(blocks: Block[], depth: Depth) {
    const { flow, counts, owner, call } = this.#body;
    const plan = DOUBTS || this.around.records ? NO_PLAN : this.around.planOf(idOf(flow.lowering.fn), depth);
    const { sites } = plan;
    this.ledger.hasSlots ||= !call && !!flow.slots.size;
    this.#body.copy = this.ledger.open(idOf(flow.lowering.fn), this.lines.length, plan, call?.outer.copy);
    if (!sites.size || this.around.without.includes("ownership")) return;
    const storage = (this.#body.storage = new Storage(blocks, sites, this.notes.length));
    const pins = new Set(sites.values().flatMap(site => (!site.needsRegion && site.pins) || []));
    for (const b of pins.size ? blocks : []) for (const i of b.instrs) if (pins.has(i.dst)) this.#pinned.add(i.site);
    for (const site of this.around.checks ? sites.values() : [])
      if (site.home === "frame")
        (storage.framed.set(site, this.#nextVariable), this.#line(`Set ${this.#int(0)} ${this.#nextVariable++}`));
    storage.place((i, site, b) => {
      if (site.home === "coroutine" || (site.home === "caller" && owner && !owner.takes)) return false;
      if (i.op === "call" || i.op === "new") return !!counts?.[b.id] || this.#heat(b);
      return !((i.op === "runtime" ? i.x : i.op) in FRAMED && this.#fitsFrame(site, b));
    });
  }
  /** For `markFalseTailCalls`. */
  #harmless = { drops: new Set<number>(), conversions: new Set<number>() };
  #pinned = new Set<number>();
  /** The words of the held variables. */
  #holds?: Line;
  #planHolds(blocks: Block[]) {
    let count = 0;
    for (const b of blocks)
      for (const i of b.instrs) if (isHold(i)) count = Math.max(count, this.flow.constants[i.args[1]]!.x + 1);
    if (count) this.#holds = this.#line(`Slot ${8 * count}`);
  }
  #planAppends() {
    const { flow, counts } = this.#body;
    if (this.around.records || this.around.without.includes("appends")) return;
    const found = findAppends(flow, b => !!b.inShortLoop || counts?.[b.id]! >= WARM);
    if (!found) return;
    const slots = new Map([...new Set(found.sites.values())].map(r => [r, this.#line("Slot 8")]));
    this.#body.appends = { ...found, slots };
    this.#share([...slots.keys()]);
  }
  /** Where it can, this adds the operands to the variable right away, and leaves an empty string for the append. */
  #sum(i: RegInstr, operands: Value[], make: () => Value): Value {
    const { sites, slots, operands: sums } = this.#body.appends ?? {};
    const append = this.#isHot && sums?.get(i);
    if (!append || operands.length < 2 || (operands.length > 4 && i.op !== "concat")) return make();
    const quickly = (need: Need) => {
      const [text, own] = [this.#value(append.args[0]), slots!.get(sites!.get(append)!)!];
      if (operands.length <= 4) need(this.#test(`extend_by${operands.length}`, text, own, ...operands));
      else need(this.#test("extend_by", text, own, this.#int(operands.length), this.#list(operands)));
      return this.#address(linkOf(""));
    };
    return this.#made(this.#either("i", quickly, () => this.#as(make(), "V"), false));
  }
  #share(variables: Reg[] = []) {
    for (const r of variables) this.#store(this.#int(4), this.#body.appends!.slots.get(r)!, 0, CONTENTS);
  }
  #endStorage() {
    const { storage, copy } = this.#body;
    copy!.end = this.lines.length;
    if (storage && !storage.isUsed) for (const n of storage.lines) this.lines[n] = "Const i 0";
    for (const [line, site, since] of storage?.slots ?? [])
      this.ledger.lifetimes.set(line, storage!.lifetimeOf(site, since, this.notes.length));
  }
  /** The site that owns the result of the current instruction. It may be that of an inlined call. */
  get #outermostOwner() {
    let [body, site] = [this.#body, this.#owned!];
    while (site.home === "caller") [site, body] = [body.owner!.planned, body.call!.outer];
    return { body, site };
  }
  /** A stretch fills no slot. One that is in use behind it would keep what the usual code has last put there, however long ago. */
  get #outlastsStretch() {
    const { body, site } = this.#outermostOwner;
    return body.storage!.isNeededAtExit(site);
  }
  /** For the result of the current instruction. */
  #ownedSlot(size: number, first: number) {
    const { body, site } = this.#outermostOwner;
    const line = this.#line(slotOfValues(size, first));
    if (site.needed && !FINDS_DANGLING) body.storage!.slots.push([line, site, this.#body.note!]);
    return line;
  }
  get #owned() {
    return this.#body.storage?.siteOf(this.#instr);
  }
  #fitsFrame(site: Site, b: Block) {
    const { storage, owner } = this.#body;
    if (site.needsRegion) return false;
    return site.home === "frame" || (site.home === "caller" && owner?.site.home === "frame" && !storage!.isRepeated(b));
  }
  /** Whether the current instruction may allocate in the region, which it is then taken to do. */
  #takesRegion() {
    if (!this.#body.storage?.takers.has(this.#instr)) return false;
    for (let body = this.#body; (body.storage!.isUsed = true) && body.owner?.takes && !body.storage!.closes.size;)
      body = body.call!.outer;
    return true;
  }
  #withTop(scope: number, emit: (variable: number, top: Line) => void) {
    const [{ variables, lines }, first] = [this.#body.storage!, this.lines.length];
    emit(
      variables.getOrInsertComputed(scope, () => this.#nextVariable++),
      this.#state("region"),
    );
    for (let n = first; n < this.lines.length; n++) lines.push(n);
  }
  #noteTop(scope: number) {
    const first = this.lines.length;
    this.#withTop(scope, (variable, top) => this.#line(`Set ${this.#load(top, 0)} ${variable}`));
    for (let n = first; n < this.lines.length; n++) this.#harmless.drops.add(n);
  }
  #putBack(scope: number) {
    if (this.around.checks)
      return this.#withTop(scope, variable => this.#stub("drop_region", this.#line(`Get i ${variable}`)));
    this.#withTop(scope, (variable, top) => this.#store(this.#line(`Get i ${variable}`), top, 0, CONTENTS));
  }
  #leave({ closes, loops, framed }: Storage, { op }: RegInstr) {
    const first = this.lines.length;
    if (op === "ret" || op === "suspend")
      for (const n of framed.values()) this.#stub("drop_framed", this.#line(`Get i ${n}`));
    const b = this.#block;
    if (closes.has(b) && (op === "ret" || op === "suspend" || (op === "throw" && !b.handler))) this.#putBack(WHOLE);
    for (let n = first; op === "ret" && n < this.lines.length; n++) this.#harmless.drops.add(n);
    for (const to of b.succs) if (loops.get(to)?.has(b) === false) this.#noteTop(to.id);
  }
  get #mayGoRound() {
    const site = this.#owned;
    return site?.mayGoRound || (site?.home === "caller" && this.#body.owner?.site.mayGoRound);
  }
  /** Around each use of `#inFrame`. */
  #framedUnlessDeep(make: () => Value): Value {
    if (!this.#mayGoRound || !this.#fitsFrame(this.#owned!, this.#block)) return make();
    const whole = () => this.#filled(make()).line!;
    return this.#made(this.#unlessDeep(whole, () => this.#onHeap(whole)));
  }
  /** Makes the result of the current instruction in the frame, if it may. `first` is the shape or the description. */
  #inFrame(
    name: string,
    values: Value[],
    first?: Line,
    least = values.length,
    later = (fill: () => void) => fill(),
  ): Line | undefined {
    const site = this.#owned;
    const box = this.#body.slots && site?.box;
    if (!site || !(name in FRAMED) || !(box || this.#fitsFrame(site, this.#block))) return;
    if (!box && this.#outlastsStretch) return;
    const usual = values.length || (name === "array" ? RUNTIME.OWNED_ROOM : name === "object" ? 4 : 0);
    const spare = site.grows && this.#isWarm && /object|array/.test(name) ? 8 : 0;
    const room = Math.max(usual, least + spare);
    // Only a drop would look at the header of a record.
    const isBare = name === "make" && !box && !this.#body.storage!.framed.has(site);
    const size = isBare ? 8 * room : (FRAMED[name] + 8 * room + 7) & -8;
    if (size > MAX_FRAMED || this.#framedBytes + size > MAX_FRAME) return;
    if (!box) this.#framedBytes += size;
    if (site.grows) {
      const slowly = () => this.#stub("catch_up");
      if (!this.#isWarm) slowly();
      else this.#either("v", need => need(this.#is(this.#load(this.#state("is_overdue"), 0), 0)), slowly);
    }
    let at = box
      ? this.#stub("box", this.#ownerOfBox(box.slot), this.#int(size))
      : this.#ownedSlot(size, isBare ? 0 : FRAMED[name]);
    if (FINDS_DANGLING && !box && !isBare) at = this.#stub("lend_frame", at, this.#int(size));
    const isCell = FRAMED[name] === 8;
    const tag = isCell ? TAG.cell : name === "closure" ? TAG.function : TAG[name as "object" | "array"];
    this.ledger.made.set(at, name);
    if (isBare) {
      values.forEach((v, n) => this.#store(this.#as(v, "V"), at, 8 * n));
      const start = this.#op("Add", at, this.#int(-8));
      return (this.#bare.add(start), this.#headless(start).line);
    }
    this.claims?.framed.set(at, tag);
    const noted = this.#body.storage!.framed.get(site);
    if (noted) this.#line(`Set ${this.#op("Add", at, this.#int(size * 2 ** 32))} ${noted}`);
    const fill = () => this.#fillFrame(at, name, tag, values, first, room, usual, !!box);
    return (box ? fill() : later(fill), at);
  }
  #fillFrame(
    at: Line,
    name: string,
    tag: number,
    values: Value[],
    first: Line | undefined,
    room: number,
    usual: number,
    isBox: boolean,
  ) {
    const [given, isCell] = [first ? [first] : [], FRAMED[name] === 8];
    const isInLine = isCell || (this.#isHot && !isBox);
    if (!isInLine && values.length <= 4 && room === usual)
      return (this.#stub(`framed_${name}${values.length}`, at, ...given, ...values), at);
    values.forEach((v, n) => this.#store(this.#as(v, "V"), at, FRAMED[name] + 8 * n, CONTENTS));
    const sizes = name === "array" ? [room, values.length] : name === "object" ? [room] : [];
    if (!isInLine) return (this.#stub(`framed_${name}`, at, ...given, ...sizes.map(n => this.#int(n))), at);
    const put = (offset: number, line: Line) => this.#store(line, at, offset, CONTENTS);
    const inside = () => this.#op("Trunc", this.#op("Add", at, this.#int(FRAMED[name])));
    put(0, this.#word(tag));
    if (isCell || name === "array") put(4, this.#word(values.length));
    if (name === "array") {
      (put(8, inside()), put(12, this.#word(room << 2)));
      (put(16, this.#op("Trunc", this.#address("o[]"))),
        put(20, this.#op("Trunc", this.#address("pArray.prototype"))),
        put(24, this.#int(0)));
    } else if (name === "object") {
      (put(4, this.#op("Trunc", first!)), put(8, this.#op("Trunc", this.#address("pObject.prototype"))));
      (put(12, inside()), put(16, this.#word(room << 1)));
    } else if (!isCell) {
      const kind = this.#field(first!, INFO.kind);
      (put(4, this.#load(kind, KIND.shape)),
        put(12, this.#field(kind, KIND.slots)),
        put(20, this.#op("Trunc", first!)));
    }
    return at;
  }
  /** What the current instruction owns of the result of a function that it calls. The callback of a walk has another. */
  #depthOf(id: number): Depth {
    const [site, { op, args }] = [this.#owned, this.#instr];
    return site?.callee === id && site.maker === (this.#body.methods.get(args[0])?.code ?? op) ? site.result! : 0;
  }
  /** The copy of a function that the current instruction calls. */
  #variantOf(id: number) {
    const depth = this.#isWarm && this.#depthOf(id);
    const other = depth ? this.around.variantOf(id, depth) : id;
    return other !== id && this.#takesRegion() ? other : id;
  }
  /** Only for a function of the runtime whose result is that of the current instruction. */
  #maker(name: string) {
    const other = this.#owned && ownedStub(this.#owned, name);
    return other && this.#takesRegion() ? other : name;
  }
  #make(name: string, ...args: Operand[]) {
    return this.#stub(this.#maker(name), ...args);
  }
  /** For what outlives the instruction's own result. */
  #onHeap<T>(make: () => T) {
    const body = this.#body;
    this.#body = { ...body, storage: undefined };
    const made = make();
    return ((this.#body = body), made);
  }

  // Lines

  #line(text: string): Line {
    if (sanitized && /^(Load|Store)/.test(text)) {
      const words = text.split(" ");
      const [base, offset] = words.slice(-3);
      if (!this.lines[+base].startsWith("Const"))
        text = words
          .with(-3, String(sanitized(+base, offset, (...all) => this.lines.push(all.join(" ")) - 1)))
          .join(" ");
    }
    return this.lines.push(text) - 1;
  }
  #op(name: string, a: Line, b?: Line) {
    return this.#line(b === undefined ? `${name} ${a}` : `${name} ${a} ${b}`);
  }
  #int(n: number | bigint | string) {
    return this.#line(`Const i ${n}`);
  }
  #word(n: number) {
    return this.#line(`Const w ${n}`);
  }
  #link(name: string) {
    return this.around.link(name, this.#group);
  }
  #address(name: string) {
    if ("cBKT".includes(name[0])) this.#mayFail = this.#instr;
    return this.#int(this.#link(name));
  }
  #load(base: Line, offset: number, kind = "i", heap = 0) {
    return this.#line(`Load ${kind} ${base} ${offset} ${heap}`);
  }
  #tag(o: Line) {
    return this.#line(`Load8Z ${o} 0 ${LAYOUTS}`);
  }
  #field(base: Line, offset: number, heap = 0) {
    return this.#op("ZExt32", this.#load(base, offset, "w", heap));
  }
  /** Of a load, a store or a call. See places.ts. */
  #placed(place: Place | undefined, line: Line) {
    return (place && this.#hints.places.set(line, place), line);
  }
  #loadFixed(base: Line, offset: number, kind = "w") {
    return this.#placed(PLACE.fixed, this.#load(base, offset, kind));
  }
  #pointer(form: Form, base: Line, offset: number, heap = 0) {
    return this.#line(`Load${form} ${base} ${offset} ${heap}`);
  }
  #fixedPointer(form: Form, base: Line, offset: number) {
    return this.#placed(PLACE.fixed, this.#pointer(form, base, offset));
  }
  #argumentCount() {
    return this.#op("BitAnd", this.#load(this.#state("call"), 0, "w"), this.#word(2 ** RUNTIME.TARGET_SHIFT - 1));
  }
  #length(list: Line) {
    return this.#op("ZExt32", this.#placed(PLACE.length, this.#load(list, 4, "w")));
  }
  /** That of the property which the current instruction reads or stores to by its name. */
  get #placeOfKey() {
    const { op, args } = this.#instr;
    const key = (op === "get" || op === "set") && this.flow.constants[args[1]]?.x;
    return typeof key === "string" ? this.#places.ofKey(key) : undefined;
  }
  #loadProperty(base: Line, offset: number) {
    return this.#placed(this.#placeOfKey, this.#load(base, offset));
  }
  /** Marks a `Read` of graph.ts. */
  #repeatable(name: string, values: Value[], read: () => Line) {
    if (!this.#numbers) return read();
    const [start, end, result] = [this.#nextBlock++, this.#nextBlock++, this.#nextVariable++];
    const operands = values.map(
      v => (this.#line(`Set ${this.#as(v, "V")} ${this.#nextVariable}`), this.#nextVariable++),
    );
    const first = this.lines.push(`Jump ${start}`, `Block ${start}`);
    this.lines.push(`Set ${read()} ${result}`, `Jump ${end}`, `Block ${end}`);
    const places = new Set([PLACE.fixed]);
    for (let n = first; n < this.lines.length; n++)
      if (this.lines[n].startsWith("Store")) places.add(0);
      else if (this.lines[n].startsWith("Load") && !this.lines[n].endsWith(` ${LAYOUTS}`))
        places.add(this.#hints.places.get(n) ?? 0);
    if (!places.has(0)) this.#hints.reads.push({ name, start, end, operands, result, places: [...places] });
    return this.#line(`Get i ${result}`);
  }
  #flagsOf(list: Line) {
    return this.#loadFixed(this.#fixedPointer("Cell", list, 16), 0);
  }
  #isRegular(list: Line) {
    return this.#op("Equal", this.#op("BitAnd", this.#flagsOf(list), this.#word(IRREGULAR)), this.#word(0));
  }
  #store(value: Line, base: Line, offset: number, heap = 0, place?: Place) {
    this.#announcesScratch ||= value === 2;
    this.#placed(place, this.#line(`Store ${value} ${base} ${offset} ${heap}`));
  }
  #state(name: string) {
    return this.#int(RUNTIME[`&state.${name}`]);
  }
  #label(b: Block) {
    return this.#body.labels.get(b) ?? (this.#body.labels.set(b, this.#nextBlock), this.#nextBlock++);
  }
  /** Begins the less likely way of a branch, which is taken in this share of the runs of the current block. */
  #weigh(share: number) {
    if (!this.#isWeighed || !this.#count) return;
    const weight = Math.min(Math.ceil(8 * Math.log2(1 + share * this.#count)), 254);
    this.#line(`Mark ${weight}`);
  }
  /** Code that runs a few times has no history in the processor, which then expects it to fall through. */
  #branch(condition: Line, targets: number[], shares: number[], rare = 0) {
    const side = +(shares[1] <= shares[0]);
    const labels = targets.with(side, shares[side] <= rare ? -this.#nextBlock : this.#nextBlock);
    this.lines.push(`Branch ${condition} ${labels.join(" ")}`, `Block ${this.#nextBlock++}`);
    this.#weigh(shares[side]);
    this.#line(`Jump ${targets[side]}`);
  }
  /** How often the current block goes to each of its two successors, for each time that it runs. */
  #shares() {
    const [block, totals] = [this.#block, this.#body.totals!];
    const known = ({ id, succs }: Block, to: Block) => {
      if (succs.length === 1 || !totals[id] || !totals[to.id]) return Math.min(totals[id], totals[to.id]);
      const other = succs[+(succs[0] === to)];
      return to.preds.length === 1 ? totals[to.id] : other?.preds.length === 1 ? totals[id] - totals[other.id] : 0;
    };
    const [yes, no] = block.succs.map(to => {
      const most = to.preds.reduce((n, from) => (from === block ? n : n - known(from, to)), totals[to.id]);
      return Math.min(Math.max(most / totals[block.id], 0), 1);
    });
    const share =
      block.succs[0].preds.length === 1 ? yes : block.succs[1].preds.length === 1 ? 1 - no : (yes + 1 - no) / 2;
    return [share, 1 - share];
  }
  /** How often the result of the current instruction is true, if the block ends by testing that. */
  #shareOfResult() {
    const { op, args } = this.#block.instrs.at(-1)!;
    const last = this.#block.instrs.at(-2);
    if (op !== "br" || last?.dst !== args[0] || !this.#body.totals?.[this.#block.id]) return 0.5;
    return last === this.#instr
      ? this.#shares()[0]
      : last.op === "not" && last.args[0] === this.#instr.dst
        ? this.#shares()[1]
        : 0.5;
  }
  #shareOfEnd() {
    return this.#body.totals?.[this.#block.id] && this.#block.succs.length === 2
      ? Math.min(this.#shares()[0], 0.9)
      : 0.5;
  }
  /** `first` may give up with `need`, and `second` then has the result. */
  #either(
    kind: string,
    first: (need: (condition: Line) => void) => Line | void,
    second: () => Line | void,
    isRare = true,
    isFickle = FICKLE && isRare && this.#reaches(1),
  ): Line {
    let other = 0;
    const need = (condition: Line) => {
      const to = (other ||= this.#nextBlock++);
      if (isFickle) condition = this.#and(condition, () => this.#test("holds"));
      isFickle = false;
      this.lines.push(`Branch ${condition} ${this.#nextBlock} ${isRare ? -to : to}`, `Block ${this.#nextBlock++}`);
    };
    const usual = first(need);
    if (!other) return usual ?? 0;
    const [done, result] = [this.#nextBlock++, this.#nextVariable++];
    const finish = (value: Line | void, next: number) =>
      this.lines.push(...(kind === "v" ? [] : [`Set ${value} ${result}`]), `Jump ${done}`, `Block ${next}`);
    finish(usual, other);
    if (isRare) this.#weigh(0);
    const isSure = isRare && this.#hasAlwaysHeld;
    this.#notTaken += +isSure;
    this.#rarely += +isRare;
    finish(second(), done);
    this.#rarely -= +isRare;
    this.#notTaken -= +isSure;
    return kind === "v" ? 0 : this.#line(`Get ${kind} ${result}`);
  }
  /** A guess, which only decides where the slow path goes. */
  get #hasAlwaysHeld() {
    const i = this.#instr;
    return this.#mayFail !== i && (CHECKS_AS_SEEN.has(i.op) || (i.op === "seq" && !!this.#rarely));
  }
  /** The same, if the second way counts on the check having failed. */
  #cases(kind: string, first: (need: Need) => Line | void, second: () => Line, isRare = true) {
    return this.#either(kind, first, second, isRare, false);
  }
  #choose(kind: string, condition: Line, yes: () => Line | void, no: () => Line | void, share = 0.5) {
    const way = (share: number, run: () => Line | void) => (share < 0.5 && this.#weigh(Math.max(share, 0.01)), run());
    return this.#either(
      kind,
      need => (need(condition), way(share, yes)),
      () => way(1 - share, no),
      false,
    );
  }
  /** The second way is out of line, but stays in its lane. */
  #mostly(kind: string, first: (need: Need) => Line | void, second: () => Line | void) {
    return this.#cases(kind, first, () => (this.#hints.detours.push(this.#currentLabel), second() as Line));
  }
  #and(condition: Line, rest: () => Line) {
    return this.#choose("w", condition, rest, () => this.#word(0));
  }
  #or(condition: Line, rest: () => Line) {
    return this.#choose("w", condition, () => this.#word(1), rest);
  }
  #not(condition: Line) {
    return this.#op("Equal", condition, this.#word(0));
  }
  #is(line: Line, n: number) {
    return this.#op("Equal", line, this.#int(n));
  }
  #below(line: Line, n: number) {
    return this.#op("Below", line, this.#int(n));
  }
  #checkStack() {
    return this.#stub(this.flow.lowering.part.isSystem ? "check_stack" : "check_own_stack");
  }
  #isStackLow() {
    // x64.ts shortens the check at the entry, which it has to tell from the others.
    const frame = this.#nextBlock === 1 ? this.#line("Frame") : this.#op("Add", this.#line("Frame"), this.#int(8));
    if (this.flow.lowering.part.isSystem) return this.#op("Below", frame, this.#int(RUNTIME.STACK_BOTTOM + (8 << 20)));
    // With a heap of its own, no earlier load stands for this one.
    if (!this.around.polls) {
      // See "fuseStackChecks". ARM64 takes one instruction for a round address.
      const address = RUNTIME["&state.own_stack_limit"];
      const base = process.arch === "x64" ? address : RUNTIME.STATE;
      return this.#op("Below", frame, this.#line(`Load i ${this.#int(base)} ${address - base} ${this.lines.length}`));
    }
    const limit = this.#line(`Load i ${this.#state("stack_limit")} 0 ${this.lines.length}`);
    return this.#op("Below", this.#op("Add", frame, this.#int(-RUNTIME.LIBRARY_STACK)), limit);
  }
  #refuse(condition: Line, name: string, ...args: Operand[]) {
    const [failure, next] = [this.#nextBlock++, this.#nextBlock++];
    this.lines.push(`Branch ${condition} ${-failure} ${next}`, `Block ${failure}`);
    this.#weigh(0);
    this.#stub(name, ...args);
    this.calls[this.calls.length - 1] |= 2 * UNUSED;
    this.lines.push("Oops", `Block ${next}`);
  }
  get #frames(): number[] {
    if (this.#stretch) return this.#stretch.frames;
    const own = [this.#body.flow.code.id, this.#instr.site];
    return this.#outerFrames.length + this.#builtinFrame.length
      ? this.#outerFrames.concat(own, this.#builtinFrame)
      : own;
  }
  #invoke(id: number, args: Operand[], throws = true): Line {
    if (this.#stretch && !HARMLESS_STUBS.has(id) && !this.#stretch.permit?.()) return (this.#giveUp(), this.#int(0));
    if (args.at(-1) === 2) this.#announcesScratch = false;
    let operands = args.length ? "" : " ";
    for (const a of args) operands += " " + (typeof a === "object" ? this.#as(a, "V") : a);
    this.#census?.calls(id);
    if (this.#isShallow) this.#callsOnlyShallow ??= true;
    else if (throws && (id >= FIRST_FUNCTION || this.#mayCloseCycle(id))) this.#callsOnlyShallow = false;
    if (throws && this.#checksStack && !this.#mayRecurse && !this.#isShallow && this.#mayCloseCycle(id)) {
      const isRare = this.#rarely || 16 * this.#count < this.#entries;
      isRare && !this.around.outlastsLimits && this.#rareChecks++ < 12 ? this.#checkStack() : (this.#mayRecurse = true);
    }
    const handler = throws && this.#handler;
    const next = handler ? this.#nextBlock++ : 0;
    this.frames.push(throws ? this.#frames : this.frames[0]);
    this.calls.push(2 * (this.#group + (this.#notTaken && NOT_TAKEN) + (this.#isSeldom ? SELDOM : 0)) + +throws);
    const result = this.#line(
      `Invoke i ${this.around.numberOf(id)} ${this.notes.push(throws ? this.#instr.node : undefined) - 1} ${next} ${handler ? -handler : 0}${operands}`,
    );
    this.ledger.call(result, id);
    if (handler) this.#line(`Block ${next}`);
    return result;
  }
  /** Each cycle has a call of a function that is no earlier in the source. One that is not warm checks for itself. */
  #mayCloseCycle(id: number) {
    const { op } = this.#instr;
    const { stops } = this.around;
    if (id >= FIRST_FUNCTION && FOR_CALLER.includes(id % 8)) id -= id % 8;
    if (!id || (stops && GETTING_STUBS.has(id))) return true;
    if (id < FIRST_FUNCTION)
      return (op === "call" || op === "new") && !(stops ? STOPPING_STUBS : CHECKING_STUBS).has(id);
    if (op === "lazy" || id < parseInt(this.#id) - 8) return false;
    const callee = this.around.sourceOf(id);
    return !callee || (callee.makesCalls && this.around.profile!.countsOf(id, 1, "peaks")?.[0]! >= WARM);
  }
  #stub(name: string, ...args: Operand[]): Line {
    const { id, throws } = (this.around.records && STUBS.get(`noting_${name}`)) || STUBS.get(name)!;
    return this.#placed(ONLY_READS.has(name) ? PLACE.fixed : 0, this.#invoke(id, args, throws));
  }
  #test(name: string, ...args: Operand[]): Line {
    return this.#op("Trunc", this.#stub(name, ...args));
  }
  /** The address of the values, which stay there for one call. */
  #list(values: Value[]): Line {
    if (!values.length) return this.#int(0);
    if (values.every(v => v.line === undefined)) {
      const words = values.map(({ constant: x }) =>
        typeof x === "number" ? [`${bitsOf(x)}`] : SPECIALS.includes(x) ? SPECIALS.indexOf(x) : linkOf(x),
      );
      for (const word of words) if (typeof word === "string") this.#link(word);
      return this.#address(`v${JSON.stringify(words)}`);
    }
    this.#checkScratch();
    this.#scratch = Math.max(this.#scratch, values.length);
    values.forEach((v, n) => this.#store(this.#as(v, "V"), 2, 8 * n));
    return 2;
  }
  #checkScratch() {
    if (this.#announcesScratch) throw new Error("a call lacks the list of its arguments");
  }

  // Values

  #repOf(type: number): Rep {
    return !type
      ? "V"
      : type === BOOL
        ? "B"
        : within(type, INTEGER)
          ? "I"
          : this.#hasHot && within(type, NUMBER)
            ? "D"
            : "V";
  }
  /** Each use that needs the object fills it again, so there should only be one. */
  #mayStayUnmade() {
    const { flow } = this;
    if (!this.#isWarm || this.around.without.includes("scalars")) return false;
    const users = flow.usersOf(this.#instr.dst).flatMap(use => (use.op === "mov" ? flow.usersOf(use.dst) : use));
    return users.filter(({ op, args }) => op !== "nonnull" && (op !== "get" || !flow.constants[args[1]])).length <= 1;
  }
  #isOnlyRead() {
    return this.#mayStayUnmade() && isOnlyUsed(this.flow, this.#instr.dst, readsObject, this.around.otherFunction);
  }
  #partOf({ unmade }: Value, index: Value) {
    const key = unmade?.keys && nameIn(index);
    if (!key || key.startsWith(HIDDEN)) return;
    const lacks = !(key in Object.prototype);
    return unmade.parts[unmade.keys!.lastIndexOf(key)] ?? (lacks ? UNDEFINED : undefined);
  }
  #filled(v: Value): Value {
    return v.unmade ? (v.unmade.fill(), { ...v, unmade: undefined }) : v;
  }
  #repIn(r: Reg, types = this.flow.types): Rep {
    return this.flow.proofs?.isBoxed[r] ? "V" : this.#repOf(types[r]);
  }
  #made(line: Line, rep: Rep = "V", type = this.flow.resultOf(this.#instr) || ANY): Value {
    if (rep === "V") this.claims?.types.set(line, type);
    if (this.#instr.type) this.claims?.solved.add(line);
    return { line, rep, type };
  }
  #constant({ op, x }: RegInstr): Value {
    return { type: op === "word" ? WORD : typeOf(x), rep: "V", constant: x };
  }
  #variable(r: Reg) {
    const { variables, flow } = this.#body;
    if (variables.has(r)) return variables.get(r)!;
    if (flow.types[r] === INT && this.#repIn(r) === "I") this.#hints.ints.add(this.#nextVariable);
    return (variables.set(r, this.#nextVariable), this.#nextVariable++);
  }
  #value(r: Reg): Value {
    const v = this.#contents(r);
    if (FINDS_DANGLING && v.rep === "V" && v.line && v.type & (STRING | OBJECT) && !this.around.records)
      this.#stub("in_use", v.line);
    const { op, args, fact } = this.#instr;
    let known = fact && v.line !== undefined && v.type !== WORD && this.flow.proofs!.known[r];
    if (!known || this.#body.methods.has(r)) return v;
    const isSubject = r === args[+(op === "call")] && op !== "new" && known !== UNKNOWN;
    if (isSubject && fact!.subject.may && within(fact!.subject.may, known.may)) known = fact!.subject;
    if (v.rep === "V") this.claims?.known.push({ line: v.line!, known, from: this.lines.length });
    // The caller of an inlined function may know better.
    if (!known.may || (v.known && within(v.known.may, known.may) && !known.kind)) return v;
    const type = v.rep === "V" && v.type & (known.type | (known.type & NUMBER && NUMBER));
    return { ...v, known, type: type || v.type };
  }
  #contents(r: Reg): Value {
    const { constants, types, lowering } = this.flow;
    if (constants[r]) return this.#constant(constants[r]);
    const [type, slot] = [types[r] || ANY, this.#body.slots?.get(r)];
    if (r <= lowering.sentValue && this.#body.generator) return r === lowering.sentMode ? constantOf(0) : UNDEFINED;
    if (r <= lowering.sentValue) return { type, rep: "V", line: this.#parameters[r && r + 1] };
    const rep = !slot ? this.#repIn(r) : this.flow.biased.includes(r) ? "I" : "V";
    return (
      this.#body.values.get(r) ??
      this.#body.unmade?.get(r) ??
      this.#body.fixed?.get(r) ?? {
        type,
        rep,
        line: !slot
          ? this.#line(`Get ${KINDS[rep]} ${this.#variable(r)}`)
          : rep === "I"
            ? this.#op("Sub", this.#loadSlot(slot), this.#int(INTEGER_BIAS))
            : this.#inSlot(type, this.#loadSlot(slot)),
      }
    );
  }
  #forget(first: number, bits: number) {
    const [frame, offsets] = [this.#parameters[0], [] as number[]];
    for (let rest = bits; rest; rest &= rest - 1) offsets.push(first + 8 * (31 - Math.clz32(rest & -rest)));
    if (offsets.length > (this.#isWarm ? 6 : 2))
      this.#stub("forget", this.#op("Add", frame, this.#int(first)), this.#int(bits));
    else for (const offset of offsets) this.#store(this.#int(0), frame, offset, CONTENTS);
  }
  /** A frame has the counter of a loop inverted, or a long loop would reach the addresses of the heap. */
  #inSlot(type: number, line: Line) {
    this.claims?.types.set(line, type);
    return type === WORD ? this.#op("BitXor", line, this.#int(-1)) : line;
  }
  #loadSlot(slot: number) {
    return this.#placed(this.#places.ofVariable(slot), this.#load(this.#parameters[0], slot));
  }
  #forSlot(r: Reg, v: Value, flow = this.flow) {
    return flow.biased.includes(r) ? this.#op("Add", this.#as(v, "I"), this.#int(INTEGER_BIAS)) : this.#as(v, "V");
  }
  /** The value of an operand, with the kinds that it has had. */
  #watched(r: Reg): Value {
    const [v, key] = [this.#value(r), keyOfOperand(this.#block, this.#instr, r)];
    if (v.line === undefined || v.type === STRING || v.type === WORD || within(v.type, NUMBER | BOOL)) return v;
    if (this.around.records) this.#stub("noting_value", v, this.#int(key));
    const facts = this.#count && this.around.profile!.factsOf(this.#instr, key);
    if (!facts || commonKinds(facts.kinds) !== commonKinds(facts.kinds, 16)) this.#mayFail = this.#instr;
    const possible = v.known ? provenKinds(v.known) : 255;
    const usual = facts
      ? commonKinds(facts.kinds)
      : this.#isWarm && this.around.forecast?.kindsOf(this.flow, this.#instr, r, this.#hedges);
    const seen = (usual || 0) & possible || (possible === 255 ? 0 : possible);
    return seen ? { ...v, seen } : v;
  }
  #operands(i: RegInstr) {
    const { types } = this.flow;
    const isPlain =
      i.op === "is"
        ? !(i.x in TAGS) && i.x !== "object"
        : i.op === "seq" &&
          i.args.some(r => (this.flow.constants[r] && types[r] !== STRING) || within(types[r], OTHER | BOOL | OBJECT));
    const watches = (WATCHED.has(i.op) && !isPlain) || (i.op === "runtime" && /^(iterate|taken?|close)$/.test(i.x));
    const values: Value[] = [];
    for (let n = 0; n < i.args.length; n++) values.push(watches ? this.#watched(i.args[n]) : this.#value(i.args[n]));
    return values;
  }
  /** In chaos, every other function tests what has been proven of a value. The calls could hide a fault of the rest. */
  #expect(v: Value, type = v.type) {
    const id = idOf(this.flow.lowering.fn);
    if (this.#count && isChaotic(id) && id & 8 && v.line !== undefined && !v.lent)
      this.#invoke(STUBS.get("expect")!.id, [v, this.#int(type)], false);
  }
  /** Twice a line, plus one unless it has an integer. */
  #declarations: number[] = [];
  #declare({ line, rep, type }: Value) {
    if (line && type !== WORD && (rep === "V" || rep === "I")) this.#declarations.push(2 * line + +(rep === "V"));
  }
  #canHoldUnmade(r: Reg) {
    return this.flow.sets[r] === 1 && !this.#block.scan && !this.flow.slots.has(r) && !this.#body.joined?.has(r);
  }
  #define(r: Reg, v: Value, isThrowing = false) {
    if (v.unmade && this.#canHoldUnmade(r)) return void (this.#body.unmade ??= new Map()).set(r, v);
    v = this.#filled(v);
    // A direct call leaves out the parameters that are not used.
    if (!isThrowing && !this.#body.methods.has(r) && (this.#instr.op !== "param" || this.flow.uses[r]))
      this.#expect(v, v.type & (this.flow.types[r] || ANY));
    this.#declare(v);
    this.#body.values.set(r, v);
    const slot = this.#body.slots?.get(r);
    if (slot && v.type === WORD) v = { ...v, line: this.#inSlot(WORD, this.#as(v, "V")) };
    if (slot) this.#store(this.#forSlot(r, v), this.#parameters[0], slot, CONTENTS, this.#places.ofVariable(slot));
    else if (this.flow.crossesBlocks[r]) this.#line(`Set ${this.#as(v, this.#repIn(r))} ${this.#variable(r)}`);
  }
  /** What is no number becomes a NaN that must not be boxed again. */
  #as(v: Value, rep: Rep): Line {
    v.unmade?.fill();
    const { line, constant: x } = v;
    if (line === undefined) {
      // It is no boolean if a callee has been guessed that is proven not to be called.
      if (rep === "B") return this.#word(+!!x);
      if (rep === "D") return this.#line(`Const d ${bitsOf(typeof x === "number" ? x : NaN)}`);
      // As for DToI, the caller has to test whether that is the same number.
      if (typeof x === "number" && rep === "I" && !(Number.isInteger(x) && Math.abs(x) < 2 ** 63)) return this.#int(0);
      if (typeof x === "number") return this.#int(rep === "I" || v.type === WORD ? x : bitsOf(x) + BigInt(BOX));
      return SPECIALS.includes(x) ? this.#int(SPECIALS.indexOf(x)) : this.#address(linkOf(x));
    }
    if (v.rep === rep) return line;
    this.#declare(v);
    const first = this.lines.length;
    const converted = this.#convert(v, line, rep);
    for (let n = first; n < this.lines.length; n++) this.#harmless.conversions.add(n);
    return converted;
  }
  #convert(v: Value, line: Line, rep: Rep): Line {
    if (rep === "B") return this.#op("BitAnd", this.#op("Trunc", line), this.#word(1));
    if (rep === "I") return this.#op("DToI", this.#as(v, "D"));
    if (rep === "D")
      return v.rep === "I"
        ? this.#op("IToD", line)
        : this.#op("BitwiseCast", this.#op("Sub", this.#as(v, "V"), this.#int(BOX)));
    if (v.rep === "B") return this.#op("ZExt32", this.#op("Add", line, this.#word(2)));
    return this.#op("Add", this.#op("BitwiseCast", this.#as(v, "D")), this.#int(BOX));
  }
  #isNumber(v: Value) {
    if (within(v.type, NUMBER) || !(v.type & NUMBER)) return this.#word(+!!(v.type & NUMBER));
    return this.#op("NotEqual", this.#op("ZShr", this.#as(v, "V"), this.#word(RUNTIME.ADDRESS_BITS)), this.#int(0));
  }
  #isReference(v: Value) {
    if (within(v.type, STRING | OBJECT | BIGINT)) return this.#word(1);
    if (!(v.type & NUMBER)) return this.#not(this.#below(this.#as(v, "V"), SPECIALS.length));
    return this.#isFrom(this.#as(v, "V"), 1 << 28, 28);
  }
  /** Whether it is an address from this one on. A long constant would be loaded from behind the code. */
  #isFrom(line: Line, first: number, shift: number) {
    const high = this.#op("ZShr", line, this.#word(shift));
    return this.#below(this.#op("Sub", high, this.#int(first >>> shift)), BOX / 2 ** shift - (first >>> shift));
  }
  /** Shorter, for a fast path that goes on to check a tag or a shape. The least numbers pass, and point at BLANK. */
  #needReference(v: Value, need: (condition: Line) => void, tags?: [number, number]) {
    const line = this.#as(v, "V");
    if (!within(v.type, STRING | OBJECT | BIGINT))
      need(
        RUNTIME.BLANK && v.type & NUMBER
          ? this.#is(
              this.#op("ZShr", this.#op("Sub", line, this.#int(SPECIALS.length)), this.#word(RUNTIME.ADDRESS_BITS)),
              0,
            )
          : this.#isReference(v),
      );
    if (tags) this.#needTag(v, need, tags);
  }
  #needTag(v: Value, need: Need, tags: [number, number]) {
    const proven = v.type & NUMBER ? undefined : v.type === STRING ? TAGS.string : provenTags(v.known);
    if (!proven || proven[0] < tags[0] || proven[1] > tags[1]) need(this.#hasTag(this.#as(v, "V"), tags));
  }
  #isOnHeap(line: Line) {
    return this.#isFrom(line, RUNTIME.HEAP, 24);
  }
  #hasTag(line: Line, [first, last]: [number, number]) {
    const tag = this.#tag(line);
    return first === last
      ? this.#op("Equal", tag, this.#word(first))
      : this.#op("Below", this.#op("Sub", tag, this.#word(first)), this.#word(last - first + 1));
  }
  #isKind(v: Value, kind: string): Line {
    const possible =
      TYPES[kind] ??
      (kind === "undefined" || kind === "%nullish" ? OTHER : kind === "object" ? OTHER | OBJECT : OBJECT);
    if (!(v.type & possible) || (kind in TYPES && within(v.type, possible))) return this.#word(+!!(v.type & possible));
    const line = this.#as(v, "V");
    if (kind === "undefined" || kind === "%nullish")
      return kind === "undefined" ? this.#is(line, 0) : this.#below(line, 2);
    if (kind === "number") return this.#isNumber(v);
    if (kind === "boolean") return this.#is(this.#op("BitOr", line, this.#int(1)), 3);
    const [proven, wanted] = [provenTags(v.known), TAGS[kind]];
    if (proven && wanted && wanted[0] <= proven[0] && proven[1] <= wanted[1]) return this.#isReference(v);
    const slowly = () => this.#op("Equal", this.#test("kind", line), this.#word(TYPEOF.indexOf(kind)));
    if (kind[0] !== "%" && !(this.#isWarm && (kind in TAGS || kind === "object"))) return slowly();
    const ofReference = () =>
      kind === "object"
        ? this.#op("BitAnd", this.#op("ZShr", this.#word(OBJECT_TAGS), this.#tag(line)), this.#word(1))
        : this.#hasTag(line, TAGS[kind]);
    const ofOther = () => (kind === "object" ? this.#is(line, 1) : this.#word(0));
    const anyhow = () => (kind[0] === "%" ? this.#and(this.#isReference(v), ofReference) : slowly());
    const tags = this.#isWarm && (tagsOf(v) ?? (kind === "function" && seems(v, SEEN.other) && TAGS.function));
    if (tags) {
      const answer = kind === "object" ? tags !== TAGS.string : TAGS[kind][0] <= tags[0] && tags[1] <= TAGS[kind][1];
      return this.#either("w", need => (this.#needReference(v, need, tags), this.#word(+answer)), anyhow);
    }
    if (this.#isWarm && seems(v, SEEN.small))
      return this.#either("w", need => (need(this.#below(line, 4)), ofOther()), anyhow);
    if (seems(v, ~SEEN.reference))
      return this.#cases("w", need => (need(this.#not(this.#isReference(v))), ofOther()), ofReference);
    return this.#cases("w", need => (need(this.#isReference(v)), ofReference()), ofOther, seems(v, SEEN.reference));
  }
  /** "share" is how often it has been true. */
  #truthy(v: Value, share = 0.5): Line {
    if (v.line === undefined && v.type !== BIGINT) return this.#word(+!!v.constant);
    if (v.type === OBJECT) return this.#word(1);
    if (v.type === BOOL) return this.#as(v, "B");
    if (v.rep === "I") return this.#not(this.#is(v.line!, 0));
    const isNonzero = () => {
      const [x, zero] = [this.#as(v, "D"), this.#line("Const d 0")];
      return this.#or(this.#op("GreaterThan", x, zero), () => this.#op("LessThan", x, zero));
    };
    if (v.rep === "D") return isNonzero();
    const line = this.#as(v, "V");
    if (within(v.type, OTHER | BOOL | OBJECT)) return this.#not(this.#below(line, 3));
    const expected = (need: Need, kinds = v.seen! & ~SEEN.nullish): Line => {
      if (within(kinds, SEEN.boolean)) return (need(this.#is(line, 3)), this.#word(1));
      if (kinds === SEEN.number) return (need(this.#isNumber(v)), isNonzero());
      if (within(kinds, SEEN.object))
        return (this.#needReference(v, need, tagsOf({ ...v, seen: kinds }) ?? TAGS["%object"]), this.#word(1));
      if (kinds & SEEN.boolean) return this.#or(this.#is(line, 3), () => expected(need, kinds & ~SEEN.boolean));
      if (!within(kinds, SEEN.string)) return this.#test("truthy", line);
      return (this.#needReference(v, need, TAGS.string), this.#op("NotEqual", this.#load(line, 4, "w"), this.#word(0)));
    };
    if (v.seen && (this.#isWarm || seems(v, SEEN.small))) {
      const slowly = () => this.#test("truthy", line);
      if (share % 1 && (share < 0.02 || share > 0.98)) this.#mayFail = this.#instr;
      if (seems(v, SEEN.nullish) || (share < 0.02 && seems(v, SEEN.small)))
        return this.#either("w", need => (need(this.#below(line, 3)), this.#word(0)), slowly);
      if (seems(v, SEEN.small) && share <= 0.98)
        return this.#either("w", need => (need(this.#below(line, 4)), this.#is(line, 3)), slowly);
      const rest = () => this.#either("w", expected, slowly);
      if (share > 0.98 || !(v.seen & SEEN.small)) return rest();
      return this.#choose("w", this.#below(line, 3), () => this.#word(0), rest, 1 - share);
    }
    if (!this.#isWarm) return this.#test("truthy", line);
    if (!this.#isHot || !this.#isBusy(this.#block))
      return this.#and(this.#not(this.#below(line, 3)), () =>
        this.#or(this.#is(line, 3), () => this.#test("truthy", line)),
      );
    const ofReference = () =>
      this.#either(
        "w",
        need => {
          // Up to that tag, only a string of no length is false.
          need(this.#op("Below", this.#tag(line), this.#word(TAG.bytes + 1)));
          const isNoString = this.#op("Sub", this.#tag(line), this.#word(STRING_TAG));
          return this.#op("NotEqual", this.#op("BitOr", this.#load(line, 4, "w"), isNoString), this.#word(0));
        },
        () => this.#test("truthy", line),
      );
    const ofOther = () => this.#choose("w", this.#isNumber(v), isNonzero, ofReference);
    return v.type & (OTHER | BOOL)
      ? this.#choose("w", this.#below(line, 16), () => this.#is(line, 3), ofOther)
      : ofOther();
  }
  #equals(a: Value, b: Value): Line {
    if (a.line === undefined) [a, b] = [b, a];
    const same = (rep: Rep) => this.#op("Equal", this.#as(a, rep), this.#as(b, rep));
    const either = (bits: number) => within(a.type, bits) || within(b.type, bits);
    if (either(OTHER | BOOL | OBJECT) || (a.rep === "V" && typeof b.constant === "number" && b.constant))
      return same("V");
    if (either(NUMBER)) return same(within(a.type | b.type, INTEGER) ? "I" : "D");
    const slowly = () => this.#test("seq", a, b);
    // That needs no look at either.
    if (this.#isWarm && b.line !== undefined && this.#shareOfResult() > 0.9 && seems(a, ~(SEEN.number | SEEN.text)))
      return this.#either("w", need => (need(same("V")), need(this.#not(this.#isNumber(a))), this.#word(1)), slowly);
    const expected = this.#isWarm && b.line !== undefined && this.#equalsAsSeen(a, b);
    if (expected) return this.#either("w", expected, slowly);
    if (!this.#isHot && !(typeof b.constant === "string" && this.#count >= WARM)) return slowly();
    const x = this.#as(a, "V");
    const unless = (differs: Line) => this.#either("w", need => (need(differs), this.#word(0)), slowly);
    if (b.constant === "" && seems(a, SEEN.string))
      return this.#either(
        "w",
        need => (this.#needReference(a, need, TAGS.string), this.#not(this.#load(x, 4, "w"))),
        slowly,
      );
    // Two strings of the image are equal only if they are the same.
    if (
      typeof b.constant === "string" &&
      a.seen! & SEEN.text &&
      seems(a, SEEN.string) &&
      this.#shareOfResult() > 0.02
    ) {
      const quickly = (need: Need) => {
        this.#needReference(a, need);
        const isAsLong = this.#op("Equal", this.#load(x, 4, "w"), this.#word(b.constant.length));
        return this.#choose("w", isAsLong, slowly, () => this.#word(0), this.#shareOfResult() - 0.01);
      };
      return this.#either("w", quickly, slowly);
    }
    if (typeof b.constant === "string" && a.seen! & SEEN.text && seems(a, SEEN.string))
      return this.#either(
        "w",
        need => (
          this.#needReference(a, need),
          need(this.#op("NotEqual", this.#load(x, 4, "w"), this.#word(b.constant.length))),
          this.#word(0)
        ),
        () => this.#or(same("V"), slowly),
      );
    if (typeof b.constant === "string")
      return this.#cases(
        "w",
        need => (need(this.#below(x, RUNTIME.HEAP)), same("V")),
        () =>
          this.#and(this.#not(this.#isNumber(a)), () =>
            unless(this.#op("NotEqual", this.#load(x, 4, "w"), this.#word(b.constant.length))),
          ),
      );
    return this.#choose(
      "w",
      this.#isNumber(a),
      () => same("D"),
      () =>
        this.#or(same("V"), () =>
          this.#and(this.#not(this.#below(x, 16)), () =>
            this.#and(this.#not(this.#hasTag(x, [TAG.object, TAG.bytes + 1])), () =>
              unless(this.#below(this.#op("BitOr", x, this.#as(b, "V")), RUNTIME.HEAP)),
            ),
          ),
        ),
    );
  }
  #equalsAsSeen(a: Value, b: Value): ((need: Need) => Line) | undefined {
    const [x, y] = [this.#as(a, "V"), this.#as(b, "V")];
    const same = () => this.#op("Equal", x, y);
    const [small, object, number, unique] = [SEEN.small, SEEN.object, SEEN.number, SEEN.small | SEEN.object].map(
      kinds => [a, b].find(v => seems(v, kinds)),
    );
    const isSmall = (v: Value) => this.#below(this.#as(v, "V"), 16);
    const needUnique = (v: Value, need: Need) => this.#needReference(v, need, [TAG.object, TAG.bytes + 1]);
    if (small) return need => (need(isSmall(small)), same());
    if (object) return need => (needUnique(object, need), same());
    if (number) return need => (need(this.#isNumber(number)), this.#op("Equal", this.#as(a, "D"), this.#as(b, "D")));
    if ([a, b].every(v => seems(v, SEEN.small | SEEN.atom)))
      return need => (need(this.#below(x, RUNTIME.HEAP)), need(this.#below(y, RUNTIME.HEAP)), same());
    if (unique)
      return need => (
        this.#choose(
          "v",
          this.#not(isSmall(unique)),
          () => needUnique(unique, need),
          () => {},
        ),
        same()
      );
    if ([a, b].every(v => seems(v, SEEN.string)))
      return need => {
        this.#needReference(a, need, TAGS.string);
        this.#needReference(b, need);
        const areAsLong = this.#op("Equal", this.#load(x, 4, "w"), this.#load(y, 4, "w"));
        return this.#and(areAsLong, () => this.#or(same(), () => this.#test("seq", x, y)));
      };
    if (seems(a, ~SEEN.number))
      return need => (need(this.#not(this.#isNumber(a))), this.#or(same(), () => this.#test("seq", x, y)));
  }

  // Numbers

  /** Unless the block is hot for no better reason than its shape. Then the function may not be optimized. */
  #usesIn(b: Block) {
    const { isHot, without, viewsNear } = this.around;
    const isWarm = isHot || this.#isOnFloor(b) || this.#body.counts?.[b.id]! >= WARM;
    const pays = isWarm && !without.includes("hunches") && this.#heat(b);
    return pays ? numbersOf(this.flow, viewsNear) : undefined;
  }
  /** If the current block mostly computes. */
  get #numbers() {
    const numbers = this.#usesIn(this.#block);
    return numbers?.dense.has(this.#block) ? numbers : undefined;
  }
  #roundsOf(head: Block) {
    return isLoopHead(head) ? this.#usesIn(head)?.loops.get(head) : undefined;
  }
  #guessRounds(head: Block) {
    const regs = this.#roundsOf(head);
    if (!regs) return;
    const isCounter = (r: Reg) => this.#repIn(r) === "I" && within(this.flow.types[r], INTEGER);
    const pays = ([r, bits]: Hunch) => this.#repIn(r) === "V" || (bits > 0 && (this.#repIn(r) === "D" || isCounter(r)));
    for (const r of regs.keys()) if (isCounter(r)) this.#hints.counters.add(this.#variable(r));
    const [{ profile }, operands] = [this.around, this.#usesIn(head)!.operands.get(head)!];
    const wasSo = ([r, bits]: Hunch) =>
      operands.get(r)!.every(([b, i, operand]) => {
        const kinds =
          this.#body.counts?.[b.id] && i.node?.quote && profile!.factsOf(i, keyOfOperand(b, i, operand))?.kinds;
        if (!this.#body.counts?.[b.id] && this.around.forecast?.isBoolean(this.flow, i, operand)) return false;
        return !kinds || within(commonKinds(kinds), bits === REFERENCE ? SEEN.reference : SEEN.number);
      });
    const hunches = [...regs].filter(hunch => pays(hunch) && wasSo(hunch));
    this.#hints.rounds.set(
      this.#label(head),
      hunches.map(([r, bits]) => [this.#variable(r), bits]),
    );
  }
  /** The same value. Where it fits the bits of a `Hunch`, the optimizer goes on without its box. */
  #hunch(v: Value, bits: number): Value {
    if (v.line === undefined || v.unmade || !(v.type & NUMBER) || (v.rep !== "V" && (!bits || v.type === INT)))
      return v;
    if (this.#count && v.seen! & ~SEEN.number && !v.known) return v;
    const [rep, variable, label] = [v.rep === "V" ? "V" : "D", this.#nextVariable++, this.#nextBlock++] as const;
    this.lines.push(`Set ${this.#as(v, rep)} ${variable}`, `Jump ${label}`, `Block ${label}`);
    this.#hints.hunches.set(label, [[variable, bits]]);
    return { ...v, rep, line: this.#line(`Get ${KINDS[rep]} ${variable}`) };
  }
  get #currentLabel() {
    return +this.lines.findLast(line => line.startsWith("Block"))!.slice("Block".length);
  }
  #operand(i: RegInstr, n: number, v: Value) {
    return this.#numbers?.wantsInteger(i, i.args[n]) ? this.#hunch(v, this.#numbers.bitsOf(i.args[n])) : v;
  }
  /** A call of a function of the runtime that takes doubles, returns one and does nothing else. */
  #compute(name: string, ...args: Line[]) {
    const line = this.#placed(PLACE.fixed, this.#invoke(STUBS.get(name)!.id, args, false));
    return ((this.lines[line] = this.lines[line].replace("Invoke i", "Invoke d")), line);
  }
  #madeWriter?: Writer;
  get #writer(): Writer {
    return (this.#madeWriter ??= {
      op: (name, a, b) => this.#op(name, a, b),
      int: n => this.#int(n),
      word: n => this.#word(n),
      double: x => this.#as(constantOf(x), "D"),
      as: (v, rep) => this.#as(v, rep),
      not: test => this.#not(test),
      and: (test, rest) => this.#and(test, rest),
      isNumber: v => this.#isNumber(v),
      bitsOf: (v, need) => this.#bitsOf(v, need),
      compute: (name, ...args) => this.#compute(name, ...args),
      choose: (condition, yes, no) => this.#choose("i", condition, yes, no),
      load: (op, base, offset, place) => this.#placed(place, this.#line(`${op} ${base} ${offset} 0`)),
      store: (op, value, at, place) => this.#placed(place, this.#line(`${op} ${value} ${at} 0 ${CONTENTS}`)),
      needTag: (v, tag, need) => this.#needReference(v, need, [tag, tag]),
      index: (list, index, need) => this.#index(list, index, need),
    });
  }
  /** Ends the block, if it has the first of many cases. */
  #switch() {
    const [first, { storage, totals }] = [this.#block, this.#body];
    if (!this.#isWarm || this.around.records || first.instrs.at(-2)?.op !== "seq") return false;
    const isReached = (i: RegInstr) => i.fact?.isReached !== false && !i.guards;
    const isPlain = (b: Block) =>
      !b.isRemoved &&
      b.scan === first.scan &&
      b.instrs.every(isReached) &&
      !(storage?.opens.has(b) || storage?.closes.has(b) || storage?.drops.get(b.id)) &&
      !b.succs.some(to => storage?.loops.has(to)) &&
      !b.instrs.some(i => this.#body.appends?.shares.has(i));
    if (this.#skipped.delete(first)) return false;
    const { subject, cases, otherwise } = casesFrom(this.flow, first, isPlain);
    // A case that the profile has mostly seen comes first.
    if (cases.size < MIN_CASES || (totals?.[first.id] && this.#shares()[0] > 0.4)) return false;
    for (const b of cases.values()) if (b !== first) this.#skipped.add(b);
    const [v, other] = [this.#value(subject), this.#label(otherwise)];
    if (!(v.type & NUMBER)) return false;
    const n = this.#op("Trunc", this.#as(v, "I"));
    const isInteger = this.#op("Equal", this.#op("IToD", this.#op("SExt32", n)), this.#as(v, "D"));
    this.lines.push(`Branch ${isInteger} ${this.#nextBlock} ${other}`, `Block ${this.#nextBlock++}`);
    const all = Array.from(cases, ([value, b]) => ({
      value,
      label: this.#label(b.succs[0]),
      runs: totals ? Math.min(totals[b.id], totals[b.succs[0].id] / b.succs[0].preds.length) : 0,
    })).sort((a, b) => a.value - b.value);
    // split.ts cannot move the targets of a table.
    if (!this.#isWeighed)
      return !!this.#line(`Switch ${n} ${other} ${all.map(c => `${c.value} ${c.label}`).join(" ")}`);
    const missed = (totals ? Math.min(totals[otherwise.id], totals[[...cases.values()].at(-1)!.id]) : 0) / all.length;
    const search = (some: typeof all): void => {
      if (some.length === 1) {
        const [{ value, label, runs }] = some;
        const share = runs && runs / (runs + missed);
        return this.#branch(this.#op("Equal", n, this.#word(value)), [label, other], [share, 1 - share]);
      }
      let [sum, half] = [0, 1];
      const sums = some.map(c => (sum += c.runs + missed + 1 / 64));
      while (half + 1 < some.length && sums[half] + sums[half - 1] < sum) half++;
      const [sides, share] = [[this.#nextBlock++, this.#nextBlock++], sums[half - 1] / sum];
      this.#branch(this.#op("LessThan", n, this.#word(some[half].value)), sides, [share, 1 - share]);
      (this.#line(`Block ${sides[0]}`), search(some.slice(0, half)));
      (this.#line(`Block ${sides[1]}`), search(some.slice(half)));
    };
    return (search(all), true);
  }
  /** The blocks of later cases, which nothing leads to. */
  #skipped = new Set<Block>();
  /** As a word, if it is an integer of 31 bits and not -0. */
  #natural(v: Value, need: Need) {
    return this.#op("Trunc", this.#unsigned(v, need, 2n ** 31n - 1n));
  }
  #unsigned(v: Value, need: Need, limit: bigint) {
    const isInteger = within(v.type, INTEGER);
    const n = isInteger ? this.#as(v, "I") : this.#op("DToI", this.#as(v, "D"));
    need(this.#op("Below", n, this.#int(limit)));
    if (!isInteger) need(this.#op("Equal", this.#as({ type: INT, rep: "I", line: n }, "V"), this.#as(v, "V")));
    return n;
  }
  /** Programs count on it that a missing element has no bits. */
  #mayBeSmall(v: Value, r: Reg) {
    if (v.line === undefined || !(v.type & (OTHER | BOOL))) return false;
    return v.seen ? v.seen & SEEN.small : !this.around.profile && this.#usesIn(this.#block)?.isRow(r);
  }
  #bitsOfAny(v: Value, need: Need) {
    const x = this.#as(v, "V");
    const ofNumber = (need: Need) => (process.arch === "x64" || need(this.#isNumber(v)), this.#bitsOf(v, need));
    const ofSmall = () => (need(this.#below(x, 4)), this.#is(x, 3));
    return this.#mostly("w", ofNumber, ofSmall);
  }
  /** The low 32 of a number. */
  #bitsOf(v: Value, need: Need) {
    if (within(v.type, INTEGER)) return this.#op("Trunc", this.#as(v, "I"));
    // What does not fit becomes an extreme, and so does NaN on x64.
    const n = this.#op("DToI", this.#as(v, "D"));
    if (process.arch === "x64") need(this.#op("NotEqual", n, this.#int(LEAST_INTEGER)));
    else need(this.#op("GreaterEqual", this.#op("BitXor", n, this.#op("Add", n, n)), this.#int(0)));
    return this.#op("Trunc", n);
  }
  #arithmetic(i: RegInstr, a: Value, b: Value, type = this.flow.resultOf(i) || ANY): Value {
    const [binary, operation, unary] = OPERATORS.get(i.x ?? i.op)!;
    const [isTest, isBitwise] = [i.op !== "binary", BITWISE.has(i.x)];
    const slowly = () =>
      isTest
        ? this.#made(this.#test(binary, a, b), "B")
        : this.#made(isUnary(i) ? this.#stub(unary, a) : this.#make(binary, a, b), "V", type);
    const { sites, slots, roomy } = this.#body.appends ?? {};
    if (sites?.has(i)) {
      const r = sites.get(i)!;
      return this.#made(this.#stub(roomy!.has(r) ? "extend_text" : "extend_tightly", a, b, slots!.get(r)!));
    }
    if (this.#body.appends?.operands.has(i)) return this.#sum(i, [a, b], slowly);
    const areIntegers = within(a.type | b.type, INTEGER);
    const pays = this.#isHot
      ? !seems(a, ~SEEN.number) && !seems(b, ~SEEN.number)
      : this.#isWarm && seems(a, SEEN.number) && seems(b, SEEN.number);
    if (i.x === "%" && pays && a.type & NUMBER && b.type & NUMBER) {
      const isMask = b.constant >= 1 && b.constant <= 2 ** 32 && b.constant === 2 ** Math.round(Math.log2(b.constant));
      // Some processors take far longer to divide 64 bits.
      const isLong = isMask || b.constant > 2 ** 24 || this.#usesIn(this.#block)?.mayBeLong(i.args[0]);
      const quickly = (need: Need) => {
        const x = isLong ? this.#unsigned(a, need, 2n ** 62n) : this.#natural(a, need);
        const y = isLong ? this.#unsigned(b, need, 2n ** 32n + 1n) : this.#natural(b, need);
        need(isLong ? this.#not(this.#is(y, 0)) : y);
        const isConstant = Number.isInteger(b.constant) && b.constant >= 1 && b.constant <= 2 ** 32;
        const divide = () => this.#op("Mod", x, y);
        // As in `(position + 1) % length`.
        const isStep = ({ dst, x, args }: RegInstr) => dst === i.args[0] && x === "+" && this.flow.constants[args[1]];
        const rest = isConstant
          ? remainder(this.#writer, isLong ? x : this.#op("ZExt32", x), b.constant, !!isLong)
          : this.#block.instrs.some(isStep)
            ? this.#choose(isLong ? "i" : "w", this.#op("Below", x, y), () => x, divide, 0.5)
            : divide();
        const line = this.#op("ZExt32", isLong || isConstant ? this.#op("Trunc", rest) : rest);
        return this.#as({ type: INT, rep: "I", line }, rep);
      };
      const ofDoubles = (need: Need) => {
        for (const v of [a, b]) need(this.#isNumber(v));
        return this.#as(
          { type: NUMBER, rep: "D", line: this.#compute("f64_mod", this.#as(a, "D"), this.#as(b, "D")) },
          rep,
        );
      };
      const rep = this.#repOf(type);
      const orSlowly = (first: typeof quickly) => this.#either(KINDS[rep], first, () => this.#as(slowly(), rep));
      const hasFraction = rep !== "I" && i.args.some(r => this.#numbers?.mayBeFraction(r));
      return this.#made(
        hasFraction ? this.#mostly(KINDS[rep], quickly, () => orSlowly(ofDoubles)) : orSlowly(quickly),
        rep,
      );
    }
    const isPredicted = (n: number) => i.op === "binary" && this.#forecast?.isBoolean(this.flow, i, i.args[n]);
    const areFlags = [a, b].map(
      (v, n) =>
        v.line !== undefined &&
        v.type & BOOL &&
        (within(v.type, BOOL | OTHER) || seems(v, SEEN.boolean) || isPredicted(n)),
    );
    const isNumeric = (v: Value, n: number) => areFlags[n] || (v.type & NUMBER && !seems(v, ~SEEN.number));
    const hasFlag = this.#isHot && i.x !== "%" && areFlags.some(Boolean) && [a, b].every(isNumeric);
    const numberOf = (v: Value, need: Need): Value => {
      if (v.type !== BOOL) need(this.#is(this.#op("BitOr", this.#as(v, "V"), this.#int(1)), 3));
      return { type: INT, rep: "I", line: this.#op("ZExt32", this.#as(v, "B")) };
    };
    const mayCompute =
      a.type & NUMBER &&
      b.type & NUMBER &&
      (pays || (areIntegers && (operation || (i.x === "**" && b.constant === 2))));
    if (!mayCompute && !hasFlag) return slowly();
    if (i.op === "binary" && !within(type, INTEGER))
      [a, b] = [a, b].map((v, n) => (areFlags[n] ? v : this.#operand(i, n, v)));
    const quickly = (need: Need): Value => {
      const way = (need: Need, converts: (v: Value) => boolean) =>
        compute(
          [a, b].map((v, n) => (hasFlag && areFlags[n] && converts(v) ? numberOf(v, need) : v)),
          need,
        );
      if (!hasFlag || ![a, b].some((v, n) => areFlags[n] && v.type & NUMBER)) return way(need, () => true);
      // What seems a boolean may be a number after all. Only a profile puts that second.
      const rep = isTest ? "B" : isBitwise ? "I" : "D";
      const ofFlags = (need: Need) =>
        this.#as(
          way(need, () => true),
          rep,
        );
      const ofNumbers = (need: Need) =>
        this.#as(
          way(need, v => !(v.type & NUMBER)),
          rep,
        );
      const [first, second] = this.around.profile ? [ofFlags, ofNumbers] : [ofNumbers, ofFlags];
      return this.#made(
        this.around.profile
          ? this.#mostly(KINDS[rep], first, () => second(need))
          : this.#cases(KINDS[rep], first, () => second(need)),
        rep,
      );
    };
    const compute = ([a, b]: Value[], need: Need): Value => {
      const small = isBitwise ? [a, b].filter((v, n) => this.#mayBeSmall(v, i.args[n])) : [];
      for (const v of [a, b])
        if (!within(v.type, NUMBER) && !small.includes(v) && !(isBitwise && process.arch === "x64"))
          need(this.#isNumber(v));
      const rep = areIntegers && (isTest || within(type, INTEGER)) ? "I" : "D";
      if (i.x === "**") return this.#made(power(this.#writer, a, b), "D");
      if (!isBitwise) return this.#made(this.#op(operation, this.#as(a, rep), this.#as(b, rep)), isTest ? "B" : rep);
      const [x, y] = [a, b].map(v => (small.includes(v) ? this.#bitsOfAny(v, need) : this.#bitsOf(v, need)));
      return this.#made(this.#op(i.x === ">>>" ? "ZExt32" : "SExt32", this.#op(operation, x, y)), "I");
    };
    if (areIntegers || (!isBitwise && within(a.type | b.type, NUMBER))) return quickly(() => {});
    const rep = this.#repOf(type);
    // This changes nothing, but shows how small the result is on both ways.
    const narrowed = (line: Line) => {
      if (rep !== "I" || !isBitwise || !this.#usesIn(this.#block)?.dense.size) return line;
      const [x, y] = [this.#op("Trunc", line), typeof b.constant === "number" && this.#word(b.constant | 0)];
      const same = !y || !/[&>]/.test(i.x) ? x : this.#op(operation, i.x === "&" ? x : this.#op("Shl", x, y), y);
      return this.#op(i.x === ">>>" ? "ZExt32" : "SExt32", same);
    };
    return this.#made(
      this.#either(
        KINDS[rep],
        need => this.#as(quickly(need), rep),
        () => narrowed(this.#as(slowly(), rep)),
      ),
      rep,
    );
  }

  // Objects

  #replace(base: Line, offset: number, v: Value, place?: Place) {
    const isPlain = v.line === undefined || !(v.type & (STRING | OBJECT | BIGINT));
    if (!isPlain && !this.#isWarm) return void this.#stub("store", this.#op("Add", base, this.#int(offset)), v);
    this.#store(this.#as(v, "V"), base, offset, CONTENTS, place);
    const note = () => this.#setCard(this.#op("Add", base, this.#int(offset)));
    if (isPlain || this.lines[base].startsWith("Slot") || this.#bare.has(base)) return;
    const isRare = within(v.type, NUMBER | BIGINT | STRING);
    const mayBeKnown = this.#numbers?.isComputed(this.#instr.args.at(-1)!);
    (isRare || mayBeKnown) && v.type & NUMBER
      ? this.#either("v", need => need(this.#isNumber(v)), note, isRare)
      : note();
  }
  #setCard(address: Line) {
    const card = this.#op("ZShr", address, this.#word(Math.log2(RUNTIME.CARD)));
    this.#line(`Store8 ${this.#word(255)} ${card} ${RUNTIME.CARDS} ${CARDS}`);
  }
  /** Reads of one key in one shape share a site. Nothing in it tells a value from an accessor. */
  /** Its name tells the audit whether it is for a read, a getter or a store. */
  #site(key: string, facts?: Facts, isOfAccessor = false) {
    this.#link(linkOf(key));
    const id = facts?.shape
      ? `${facts.shape}:${facts.callee ?? 0}`
      : `${this.flow.code.id}.${(facts && receiverOf(this.#instr)) ?? (this.#instr as IrInstr).index}`;
    return this.#address(`c${isOfAccessor ? 1 : this.#instr.op === "set" ? 2 : 0}${this.#reader}${id} ${key}`);
  }
  /** The library shares no site and no cell with the program. See static_tier/replaced.h. */
  get #reader() {
    return this.flow.lowering.reader;
  }
  /** Whether the library may be reading an own member of a built-in, which it must not take from its place. */
  #mayWantOriginal({ node }: RegInstr) {
    const { lowering } = this.flow;
    return lowering.reader > 0 && (lowering.runsOnce(lowering.fn) || mayBeBuiltin(node?.object?.name));
  }
  #builtinCell(path: string[]) {
    return this.#address(`B${this.#reader}${JSON.stringify(path)}`);
  }
  #hasWord(base: Line, offset: number, address: Line) {
    return this.#op("Equal", this.#load(base, offset, "w", LAYOUTS), this.#op("Trunc", address));
  }
  /** All claims about a shape stand or fall together, so one check does for them. */
  #shape(name: number, position: number, kind: number, key: string, callee = 0) {
    this.#link(claimOf(name, position, kind, key, callee));
    this.claims?.slots.add(`S${name} ${position} ${!!(kind & CLAIMS_WRITES)}`);
    if (kind & CLAIMS_INSIDE) this.claims?.slots.add(`S${name}`);
    return this.#address(`S${name}`);
  }
  /** The method or the getter of a struct, or undefined for a key that it lacks. */
  #inherited(object: Value, key: string, { shape, claims, callee = 0, kinds, roster }: Facts, need: Need): Value {
    const kind = claims! & CLAIMS_ABOVE;
    const id = kind !== CLAIMS_NOTHING_ABOVE && callee >= FIRST_FUNCTION && !(kinds & FINDS_CLOSURE) ? callee : 0;
    if (roster) this.#needListed(object, roster, need);
    else this.#needShape(object, this.#shape(shape, ABSENT, kind, key, id), need);
    if (kind === CLAIMS_NOTHING_ABOVE) return UNDEFINED;
    if (id) return (this.#link(`f${id}`), { type: OBJECT, rep: "V", constant: new Link(`f${id}`) });
    const line = this.#load(
      this.#address(roster ? `R${roster}` : claimOf(shape, ABSENT, kind | CLAIMS_ANSWER, key)),
      0,
    );
    return (this.claims?.framed.set(line, TAG.function), { type: OBJECT, rep: "V", line });
  }
  #callInherited(f: Value, { callee = 0, roster }: Facts, self: Value, args: Value[], need: Need) {
    const id = callee >= FIRST_FUNCTION ? callee : 0;
    if (id && f.line && !roster) need(this.#hasWord(f.line, 20, this.#address(`i${id}`)));
    const flow = id && this.#inlinable(id, args.length);
    if (!this.#checksStack && (!flow || makesCalls(flow.blocks))) need(this.#not(this.#isStackLow()));
    return flow ? this.#as(this.#inline(flow, [f, self, ...args]), "V") : this.#callFunction(id, f, self, args);
  }
  #mayAdd(key: string, { claims }: Facts) {
    return claims === (CLAIMS_INSIDE | CLAIMS_NOTHING_ABOVE) && !key.startsWith(HIDDEN) && key !== "lastIndex";
  }
  /** The stores that wait for the last one of their run. */
  #added: { i: RegInstr; facts: Facts; args: Value[]; verb: string }[] = [];
  /** A run of stores that add keys to a struct has one check. */
  #add(i: RegInstr, facts: Facts, args: Value[], verb: string) {
    const { instrs, handler } = this.#block;
    this.#added.push({ i, facts, args, verb });
    let n = instrs.indexOf(i) + 1;
    while (/^(mov|array|object|closure)$/.test(instrs[n].op) && instrs[n].dst !== i.args[0]) n++;
    // That is left to the store behind it.
    if (instrs[n].op === "nonnull" && !instrs[n].x && instrs[n].args[0] === i.args[0]) n++;
    const next = instrs[n];
    const goesOn =
      !handler &&
      !this.#body.appends &&
      next.op === "set" &&
      next.args[0] === i.args[0] &&
      next.fact?.slot === undefined &&
      instrs
        .slice(instrs.indexOf(i), n + 1)
        .every(i => i.fact?.isReached !== false && !i.guards?.isUnreached && !this.#body.joins?.has(i));
    const key = goesOn && this.flow.constants[next.args[1]] && nameIn(this.#contents(next.args[1]));
    const then = key && this.#factsOf(next, key);
    if (
      then &&
      then.shape === nameAfter(facts.shape, [nameIn(args[1])!, 0]) &&
      then.slot === facts.slot + 1 &&
      this.#mayAdd(key, then)
    )
      return;
    const run = this.#added.splice(0);
    const keys = run.map(({ i, args }) => [nameIn(args[1]), i.x ? 0 : CLAIMS_NOTHING_ABOVE] as [string, number]);
    this.#fill(
      args[0],
      run[0].facts,
      keys,
      run.map(({ args }) => args[2]),
      () => run.forEach(({ i, verb, args }) => ((this.#instr = i), this.#addSlowly(verb, args))),
    );
  }
  /** A forecast cannot tell whether a class gets its struct. Without one, every instance comes here. */
  #addSlowly(verb: string, [object, key, v]: Value[]) {
    if (this.#forecast) this.#stub(`${verb}_at`, object, this.#site(key.constant), v);
    else this.#stub(verb, object, key, v);
  }
  #fill(
    object: Value,
    { shape, slot }: Pick<Facts, "shape" | "slot">,
    keys: [key: string, claims: number][],
    values: Value[],
    slowly: () => void,
  ) {
    const [o, first, name] = [
      this.#as(object, "V"),
      slot - ABSENT,
      keys.reduce((name, [key]) => nameAfter(name, [key, 0]), shape),
    ];
    const [start] = this.flow.blocks;
    const entry = this.#block === start && !isLoopHead(start) ? this.#label(start) : undefined;
    const newborn = values.some(v => v.unmade) ? undefined : this.#newborn?.ifUntouched(this.lines, o, entry);
    const quickly = (need: Need) => {
      const [after] = keys.map(([key, claims], n) =>
        this.#shape(name, first + n, CLAIMS_WRITES | CLAIMS_INSIDE | claims, key),
      );
      const claim = claimOf(name, first, CLAIMS_ORIGIN | CLAIMS_ANSWER, keys.at(-1)![0]);
      const origin = this.#field(this.#address(claim), 0);
      // A load would wait for the stores that have just made it. The audit only knows that form.
      if (newborn && !this.claims)
        need(this.#op("Equal", this.#line(`Get w ${newborn.shape}`), this.#op("Trunc", origin)));
      else this.#needShape(object, origin, need);
      const offsets: number[] = [];
      values.forEach((v, n) => {
        this.#store(this.#as(v, "V"), o, 20 + 8 * (first + n), CONTENTS, newborn && this.#places.ofKey("%new"));
        if (!newborn && v.line !== undefined && v.type & (STRING | OBJECT | BIGINT)) offsets.push(20 + 8 * (first + n));
      });
      if (newborn && !this.claims) return this.#put(this.#op("Trunc", after), o, 4);
      this.#store(this.#op("Trunc", after), o, 4, LAYOUTS);
      for (let at = offsets[0]; at < offsets.at(-1)! + RUNTIME.CARD; at += RUNTIME.CARD)
        this.#setCard(this.#op("Add", o, this.#int(Math.min(at, offsets.at(-1)!))));
    };
    this.#either("v", quickly, slowly);
  }
  #needShape(v: Value, shape: Line, need: Need) {
    this.#needReference(v, need);
    need(this.#op("Equal", this.#load(this.#as(v, "V"), 4, "w", LAYOUTS), this.#op("Trunc", shape)));
  }
  #needListed(v: Value, roster: Roster, need: Need) {
    const { keys, code } = linksOf(roster);
    for (const link of keys.map(linkOf).concat(code ?? [])) this.#link(link);
    const [shape, row] = this.#rowOf(v, need);
    const entry = this.#load(this.#op("Add", row, this.#address(`Q${roster}`)), 0, "w", LAYOUTS);
    need(this.#op("Equal", shape, entry));
  }
  /** Its address. */
  #learnedSlot(object: Value, key: string, roster: Roster, need: Need) {
    this.#needListed(object, roster, need);
    const position = this.#line(`Load16Z ${this.#address(`R${roster}`)} ${offsetOfPosition(roster, key)} ${LAYOUTS}`);
    const offset = this.#op("Shl", this.#op("ZExt32", position), this.#word(3));
    return this.#op("Add", this.#pointer("Slots", this.#as(object, "V"), 12, LAYOUTS), offset);
  }
  /** The slow way of a read or a store whose shape is not as expected. */
  #missed(verb: string, { roster }: Facts, ...args: Operand[]) {
    return roster ? this.#stub(`${verb}_unlisted`, ...args, this.#address(`R${roster}`)) : this.#stub(verb, ...args);
  }
  /** If they are inside the object, a value need not wait for their address. */
  #slots(o: Line, facts: Facts, need: Need) {
    if (facts.claims! & CLAIMS_INSIDE) return this.#op("Add", o, this.#int(20));
    if (facts.whereabouts & HAS_MOVED || this.#count < HOT) return this.#pointer("Slots", o, 12, LAYOUTS);
    const inside = this.#op("Add", o, this.#int(20));
    return (need(this.#op("Equal", this.#pointer("Slots", o, 12, LAYOUTS), inside)), inside);
  }
  /** A read that needs no cache, or one for all reads of the key. */
  #getByLayout(
    object: Value,
    index: Value,
    facts: Facts,
    verb: "get" | "has" = "get",
    triesPacked = true,
  ): Line | undefined {
    const asks = verb === "has";
    const [key, o, { slot }] = [nameIn(index)!, this.#as(object, "V"), facts];
    const whereabouts = facts.whereabouts & (IS_OWN | IS_ABSENT);
    const mayLack = this.flow.lowering.part.sealed && !(key in Object.prototype) && !key.includes(HIDDEN);
    const isPlain = () => this.#hasWord(o, 8, this.#address("pObject.prototype"));
    const lacks = slot === RUNTIME.ABSENT;
    // The header of a packed literal tells all of its keys, and its prototype.
    const struct = triesPacked && this.#count >= WARM ? (structsById.get(facts.shape) ?? guessedAs(facts)) : undefined;
    if (struct?.isBodiless && (struct.names.includes(key) ? asks : mayLack)) {
      const quickly = (need: Need) => {
        (this.#needReference(object, need), need(this.#hasHeader(o, struct)));
        return this.#int(+struct.names.includes(key));
      };
      const ordinarily = () => this.#getByLayout(object, index, facts, verb, false) ?? this.#stub(verb, o, index);
      return this.#either("i", quickly, ordinarily);
    }
    if (facts.claims! & CLAIMS_ABOVE) {
      if (
        !this.#reaches(WARM) ||
        key.startsWith(HIDDEN) ||
        (asks && (facts.claims! & CLAIMS_ABOVE) !== CLAIMS_NOTHING_ABOVE)
      )
        return;
      const quickly = (need: Need) => {
        const f = this.#inherited(object, key, facts, need);
        return (facts.claims! & CLAIMS_ABOVE) === CLAIMS_GETTER
          ? this.#callInherited(f, facts, object, [], need)
          : this.#as(f, "V");
      };
      // Getters use other getters, so one read may have many inlined ones.
      const hasSite = this.#hedges && facts.roster && !(facts.claims === CLAIMS_GETTER && this.#body.call);
      if (!hasSite) return this.#either("i", quickly, () => this.#missed(verb, facts, o, index));
      // An object of no struct mostly has the same member, and then the call is still as expected.
      if (facts.claims === CLAIMS_GETTER)
        return this.#either("i", quickly, () => this.#getByAccessor(object, index, facts));
      const site = this.#site(key);
      const missed = () => this.#missed("get_at", facts, o, site);
      return this.#either("i", quickly, () => this.#getAt(object, site, 4, missed));
    }
    if (facts.roster) {
      const quickly = (need: Need) => {
        this.#needListed(object, facts.roster!, need);
        return this.#loadProperty(this.#slots(o, facts, need), 8 * slot);
      };
      return this.#either("i", quickly, () => this.#missed(verb, facts, o, index));
    }
    // A slot above that is of a store that adds the key.
    if (slot < 0 || slot > RUNTIME.ABSENT || !whereabouts || (lacks && !mayLack)) return;
    if (facts.shape) {
      const shape = this.#shape(facts.shape, slot, facts.claims!, key);
      if (!this.#reaches(WARM))
        return lacks
          ? this.#stub("get_absent", o, index, shape)
          : this.#stub("get_slot", o, index, shape, this.#int(slot));
      const quickly = (need: (condition: Line) => void) => {
        this.#needShape(object, shape, need);
        return lacks
          ? (facts.claims || need(isPlain()), this.#int(0))
          : asks
            ? this.#int(1)
            : this.#loadProperty(this.#slots(o, facts, need), 8 * slot);
      };
      return this.#either("i", quickly, () => this.#stub(verb, o, index));
    }
    if (!this.#reaches(COLUMNED) || !(object.type & OBJECT)) return;
    const column = this.#address(`K${key}`);
    const quickly = (need: Need) => {
      const position = this.#positionIn(column, object, need);
      const isOwn = () => this.#op("Below", position, this.#word(RUNTIME.COLUMN_ABSENT));
      const isAbsent = () => this.#op("Equal", position, this.#word(RUNTIME.COLUMN_ABSENT));
      const offset = () => this.#op("Shl", this.#op("ZExt32", position), this.#word(3));
      const own = () => (
        need(isOwn()),
        asks ? this.#int(1) : this.#loadProperty(this.#op("Add", this.#fixedPointer("Slots", o, 12), offset()), 0)
      );
      const isBare = () => this.#not(this.#load(o, 8, "w", LAYOUTS));
      const inheritsNone = () =>
        facts.whereabouts & IS_ELSEWHERE ? this.#op("BitOr", isPlain(), isBare()) : isPlain();
      const absent = () => (need(isAbsent()), need(inheritsNone()), this.#int(0));
      if (!mayLack) return own();
      const share = whereabouts === (IS_OWN | IS_ABSENT) ? 0.8 : 0.99;
      return lacks ? this.#choose("i", isAbsent(), absent, own, share) : this.#choose("i", isOwn(), own, absent, share);
    };
    return this.#either("i", quickly, () => this.#stub(`${verb}_column`, o, index, column));
  }
  /** Its shape, and where a column or a roster has the entry for that. */
  #rowOf(object: Value, need: Need, size = 4) {
    const shape = (this.#needReference(object, need), this.#load(this.#as(object, "V"), 4, "w", LAYOUTS));
    return [shape, this.#op("ZExt32", this.#op("BitAnd", shape, this.#word(4 * RUNTIME.COLUMN - size)))];
  }
  #positionIn(column: Line, object: Value, need: Need) {
    const [shape, row] = this.#rowOf(object, need);
    return this.#op("BitXor", this.#loadFixed(this.#op("Add", row, column), 0), shape);
  }
  /** Returns whether a shape is expected. */
  #setByLayout(i: RegInstr, object: Value, index: Value, v: Value, verb: string) {
    const key = nameIn(index)!;
    const facts = this.#factsOf(i, key);
    if (facts?.changes! > 1 || facts?.slot! >= ABSENT) this.#mayFail = i;
    // Closures share the slots of these.
    if (
      !(facts?.shape || facts?.roster) ||
      facts.slot < 0 ||
      !key ||
      (!(facts.claims! & CLAIMS_INSIDE) && /^(length|name|prototype)$/.test(key))
    )
      return false;
    const [o, { slot }] = [this.#as(object, "V"), facts];
    if (slot >= RUNTIME.ABSENT) {
      if (facts.claims! & CLAIMS_INSIDE && this.#isWarm && (i.x || this.#mayAdd(key, facts)))
        return (this.#add(i, facts, [object, index, v], verb), true);
      if (verb !== "define") return false;
      const next = this.#shape(nameAfter(facts.shape, [key, 0]), slot - ABSENT, CLAIMS_WRITES, key);
      return (this.#stub("extend", o, index, v, next, this.#int(slot - RUNTIME.ABSENT)), true);
    }
    if (this.#hedges && this.#mayLink(i, this.#block.instrs.indexOf(i), v)) return false;
    const shape = facts.shape && this.#shape(facts.shape, slot, CLAIMS_WRITES | (facts.claims! & CLAIMS_INSIDE), key);
    if (!this.#isWarm && verb === "set") return (this.#stub("set_slot", o, index, v, shape, this.#int(slot)), true);
    const quickly = (need: (condition: Line) => void) => {
      facts.roster ? this.#needListed(object, facts.roster, need) : this.#needShape(object, shape, need);
      facts.claims! & CLAIMS_INSIDE
        ? this.#replace(o, 20 + 8 * slot, v, this.#placeOfKey)
        : this.#replace(this.#pointer("Slots", o, 12, LAYOUTS), 8 * slot, v, this.#placeOfKey);
    };
    return (this.#either("v", quickly, () => this.#missed(verb, facts, o, index, v)), true);
  }
  #index(list: Line, index: Value, need: (condition: Line) => void) {
    const isInteger = within(index.type, INTEGER);
    const n = isInteger ? this.#as(index, "I") : this.#op("DToI", this.#as(index, "D"));
    if (!isInteger) need(this.#op("Equal", this.#op("IToD", n), this.#as(index, "D")));
    return (need(this.#op("Below", n, this.#length(list))), n);
  }
  #element(list: Line, index: Line, need: (condition: Line) => void) {
    const at = this.#op("Add", this.#fixedPointer("Data", list, 8), this.#op("Shl", index, this.#word(3)));
    const found = this.#placed(PLACE.elements, this.#load(at, 0));
    return (need(this.#not(this.#is(found, 4))), found);
  }
  /** The object of the prelude and the keys that a read follows. Nothing may come between one step and the next. */
  #pathOf(i: RegInstr, object: Value, key: string) {
    const [{ read, path } = {} as never, { instrs }] = [this.#builtin, this.#block];
    if (object.constant?.name === "pglobalThis") return ["globalThis", key];
    if (read?.dst === i.args[0] && path.length === 2 && instrs[instrs.indexOf(i) - 1] === read) return [...path, key];
  }
  /** The cell of a member is only filled while that of its holder is, so the first of the two reads is left to the slow path. */
  #getMemberOfGlobal(i: RegInstr, object: Value, key: Value, position: number): Value | undefined {
    const [holder, next] = [this.#holder, this.#block.instrs[position + 1]];
    if (holder) {
      const path = ["globalThis", holder.key, nameIn(key)!];
      const [first, second] = [2, 3].map(n => (this.#link(linkOf(path[n - 1])), this.#builtinCell(path.slice(0, n))));
      const found = this.#loadFixed(second, 0, "i");
      const slowly = () => {
        this.#instr = holder.read;
        const global = this.#stub("get_builtin", this.#address("pglobalThis"), first);
        return ((this.#instr = i), this.#stub("get_builtin", global, second));
      };
      this.#holder = undefined;
      return this.#made(this.#either("i", need => (need(this.#not(this.#is(found, 4))), found), slowly));
    }
    if (object.constant?.name !== "pglobalThis" || next.op !== "get" || next.args[0] !== i.dst) return;
    const name = this.flow.constants[next.args[1]]?.x;
    if (i.guards?.result || next.guards?.subject) return;
    const pays = /^(Math|Number)$/.test(key.constant)
      ? this.#isHot &&
        typeof name === "string" &&
        !/^(length|NaN)$/.test(name) &&
        Object.hasOwn(globalThis[key.constant as "Math"], name)
      : this.#count >= WARM && /^(env|platform)$/.test(name);
    if (this.flow.uses[i.dst] !== 1 || !nameIn(key) || !pays) return;
    return ((this.#holder = { read: i, key: nameIn(key)! }), object);
  }
  #getBuiltin(o: Line, path: string[], check?: (need: (condition: Line) => void) => void) {
    this.#link(linkOf(path.at(-1)!));
    const cell = this.#builtinCell(path);
    const quickly = (need: (condition: Line) => void) => {
      const found = (check?.(need), this.#loadFixed(cell, 0, "i"));
      return (need(this.#not(this.#is(found, 4))), found);
    };
    return this.#either("i", quickly, () => this.#stub("get_builtin", o, cell));
  }
  #varies(facts: Facts) {
    const counts = this.around.profile?.countsOf(idOf(this.flow.lowering.fn), this.flow.blocks.length);
    return facts.changes > (counts?.[this.#block.id] ?? 0) / 20;
  }
  #bySite(object: Value, site: Line, body: number, need: (condition: Line) => void) {
    const o = this.#as(object, "V");
    this.#needReference(object, need, body === 16 ? TAGS["%indexed"] : undefined);
    need(this.#op("Equal", this.#loadFixed(o, body, "i"), this.#loadFixed(site, 0, "i")));
    const slots = this.#op(
      "BitAnd",
      this.#fixedPointer("Slots", o, body + 8),
      this.#op("SExt32", this.#loadFixed(site, 8)),
    );
    return this.#loadProperty(this.#op("Add", slots, this.#op("ZExt32", this.#loadFixed(site, 12))), 0);
  }
  /**
   * As in `tail = tail.next = node`. What outlasts a rare call is saved in a word of the frame that nothing else overwrites.
   * So the first miss of the site would keep that node, and all that follow it, for as long as the loop runs.
   */
  #mayLink(store: RegInstr, position: number, value: Value) {
    const keepsIt = (i: RegInstr) => (i.op === "mov" || i.op === "set") && i.args.at(-1) === store.args[2];
    return (
      this.#isInLoop && !!(value.type & OBJECT) && this.#block.instrs.slice(position + 1, position + 8).some(keepsIt)
    );
  }
  /** As `store_by` of parts.h. */
  #setBySite(object: Value, site: Line, value: Value, need: Need) {
    const o = this.#as(object, "V");
    this.#needReference(object, need);
    need(this.#op("Equal", this.#loadFixed(o, 4, "i"), this.#loadFixed(site, 0, "i")));
    const [shape, offset] = [this.#loadFixed(site, 8), this.#loadFixed(site, 12)];
    const room = this.#op("Shl", this.#loadFixed(o, 16), this.#word(2));
    need(this.#op("Below", this.#op("Add", offset, this.#word(4)), room));
    this.#replace(
      this.#op("Add", this.#fixedPointer("Slots", o, 12), this.#op("ZExt32", offset)),
      0,
      value,
      this.#placeOfKey,
    );
    // In one piece, as the next store loads it.
    const reshape = () => {
      const proto = this.#op("Shl", this.#field(site, 4), this.#word(32));
      this.#store(this.#op("BitOr", proto, this.#op("ZExt32", shape)), o, 4, LAYOUTS);
    };
    if (this.#numbers?.updates.has(this.#instr))
      this.#cases(
        "v",
        need => need(this.#not(shape)),
        () => (reshape(), 0),
      );
    else this.#choose("v", shape, reshape, () => {});
  }
  #getByAccessor(object: Value, index: Value, facts: Facts): Line {
    if (!this.#isWarm || facts.kinds & (OF_LIST | OF_STRING | OF_OTHER) || this.#varies(facts))
      return this.#stub("get_accessor", object, index);
    const [site, id] = [this.#site(nameIn(index)!, facts, true), facts.callee! >= FIRST_FUNCTION ? facts.callee! : 0];
    const quickly = (need: (condition: Line) => void) => {
      const getter = this.#load(this.#pointer("Data", this.#bySite(object, site, 4, need), 8), 0);
      const [builtin] = BUILTINS.get(facts.callee!) ?? [];
      if (builtin) {
        need(this.#op("Equal", getter, this.#address(`p${builtin}`)));
        return this.#enter(facts.callee!, { type: OBJECT, rep: "V", line: getter }, object, []);
      }
      const isConstant = id && !(facts.kinds & FINDS_CLOSURE);
      need(isConstant ? this.#op("Equal", getter, this.#address(`f${id}`)) : this.#not(this.#is(getter, 0)));
      if (id && !isConstant) need(this.#op("Equal", this.#field(getter, 20), this.#address(`i${id}`)));
      if (id) this.claims?.guesses.push([this.lines.length, getter, id]);
      // Behind a roster, it has been inlined already.
      const flow = id && !facts.roster && this.#inlinable(id, 0);
      // A function that calls none does not check the stack.
      if (!this.#checksStack && (!flow || makesCalls(flow.blocks))) need(this.#not(this.#isStackLow()));
      if (flow) this.ledger.getters.add(id);
      if (flow) return this.#as(this.#inline(flow, [{ type: OBJECT, rep: "V", line: getter }, object]), "V");
      return this.#enter(id, { type: OBJECT, rep: "V", line: getter }, object, []);
    };
    return this.#either("i", quickly, () => this.#missed("get_accessor_at", facts, object, site));
  }
  /** A Buffer is like a Uint8Array, and their tags differ in one bit. */
  #isLike(o: Line, tag: number) {
    if ((tag | 8) !== BUFFER) return this.#hasTag(o, [tag, tag]);
    return this.#op("Equal", this.#op("BitOr", this.#tag(o), this.#word(8)), this.#word(BUFFER));
  }
  /** Where no tag is predicted to be the usual one, the others are not rare. */
  #mayDetour(first: number[], others: number[]) {
    if (others.length && !first.length) this.#hints.detours.push(this.#currentLabel);
  }
  /** The tags that an access has ways for if there is no profile. "r" has the element. */
  #likelyTags(i: RegInstr, r: Reg, index: Value) {
    const numbers = this.#usesIn(this.#block);
    if (!numbers) return;
    const isIndex = within(index.type, NUMBER) || numbers.isNumber(i.args[1]);
    const name = numbers.isOther(r) || !numbers.views.named.size ? "" : (nameOfArray(i.node) ?? "");
    const named = Array.from(numbers.views.named.get(name) ?? [], tagOf);
    const isOfView = numbers.views.kinds.length > 0 && (numbers.isNumber(r) || within(this.flow.types[r], NUMBER));
    // A shorter name may be that of anything.
    if (named.length && name.length > 2) return [...named, TAG.array];
    if (!isIndex && !isOfView) return;
    if (numbers.isOther(r) || !(this.#numbers || isOfView || this.#block.isTight)) return [TAG.array];
    const views = this.#viewsFor(numbers, r);
    // Bytes may come from anywhere.
    const hasBytes = this.#block.isTight || numbers.isInteger(r) || within(this.flow.types[r], INTEGER);
    const most = Math.min(Math.max(MAX_WAYS / numbers.accesses, 1), MAX_TAGS);
    const tags = [...new Set([TAG.array, ...views, ...(hasBytes ? [BUFFER] : [])])].slice(0, most);
    const first = this.#seemsArray(i)
      ? TAG.array
      : (named[0] ?? (isOfView && tags.includes(BUFFER) ? BUFFER : TAG.array));
    return [...new Set([first, TAG.array, ...tags])];
  }
  /** Of the object of an access. A row of a matrix mostly is one. */
  #seemsArray(i: RegInstr) {
    const { isArray, views } = this.#forecast?.listsOf(this.flow, i) ?? {};
    return isArray || (!views?.length && !!this.#usesIn(this.#block)?.isRow(i.args[0]));
  }
  /** The tags that are predicted, if any, and the others that its slow path has ways for. */
  #forecastTags(i: RegInstr, r: Reg, index: Value) {
    if (this.around.profile && !this.#forecast) {
      const facts = this.#factsOf(i, "");
      const [first, others] = recordedTags(facts);
      if (!first.length || facts!.position !== undefined) return [first, others];
      // What has had several kinds may get any.
      const likely = this.#likelyTags(i, r, index) ?? [TAG.array];
      return [[...new Set([...likely, ...first])], others.filter(tag => !likely.includes(tag))];
    }
    const { isArray, views = [], someViews } = this.#forecast?.listsOf(this.flow, i) ?? {};
    if (someViews) {
      const likely = this.#likelyTags(i, r, index);
      return [
        [],
        someViews
          .map(tagOf)
          .filter(tag => !likely?.includes(tag))
          .slice(0, MAX_TAGS),
      ];
    }
    const first = [...(isArray ? [TAG.array] : []), ...views.map(tagOf)].slice(0, MAX_TAGS);
    const likely = first.length && this.#hedges ? (this.#likelyTags(i, r, index) ?? [TAG.array]) : [];
    const others = likely.filter(tag => !first.includes(tag));
    // Much of what takes an array also takes bytes from somewhere else.
    if (isArray && this.#hedges) return [views.length ? [...first, ...others].slice(0, MAX_TAGS) : [], []];
    return [first, others];
  }
  #asIndex(i: RegInstr, index: Value) {
    return index.rep !== "I" && this.#numbers?.isInteger(i.args[1]) ? this.#hunch(index, INDEX) : index;
  }
  /** "use" gets the address of the element, for each tag. */
  #byTag(
    kind: string,
    object: Value,
    index: Value,
    tags: number[],
    need: Need,
    use: (tag: number, at: Line) => Line | void,
  ) {
    const o = this.#as(object, "V");
    this.#needReference(object, need);
    const n = this.#index(o, index, need);
    const dataOf = (tag: number) =>
      VIEWS.has(`${tag}`) ? this.#loadFixed(o, 8, "i") : this.#fixedPointer("Data", o, 8);
    const data = new Set(tags.map(tag => VIEWS.has(`${tag}`))).size === 1 ? dataOf(tags[0]) : undefined;
    const from = (k: number): Line | void => {
      if (k === 2) (this.#hints.extras.push(this.#currentLabel), need(this.#word(1)));
      const readsList = kind !== "v" && tags[k] === TAG.array;
      const isIt = readsList ? this.#hasTag(o, TAGS["%list"]) : this.#isLike(o, tags[k]);
      const shift = +(VIEWS.get(`${tags[k]}`)?.[1] ?? 3);
      const way = () => use(tags[k], this.#op("Add", data ?? dataOf(tags[k]), this.#op("Shl", n, this.#word(shift))));
      if (!k && tags.length > 1 && tags[0] === TAG.array && this.#seemsArray(this.#instr))
        return this.#mostly(
          kind,
          need => (need(isIt), way()),
          () => from(1),
        );
      return k + 1 < tags.length ? this.#choose(kind, isIt, way, () => from(k + 1)) : (need(isIt), way());
    };
    return from(0);
  }
  #loadFromView(tag: number, at: Line, need: Need) {
    const [load, , extend] = VIEWS.get(`${tag}`)!;
    const raw = this.#placed(PLACE.bytes, load[1] ? this.#line(`${load} ${at} 0 0`) : this.#load(at, 0, load));
    if (extend) return this.#as({ type: INT, rep: "I", line: this.#op(extend, raw) }, "V");
    const line = load === "f" ? this.#op("FloatToDouble", raw) : raw;
    // The box of some NaNs would be a reference.
    return (need(this.#op("Equal", line, line)), this.#as({ type: NUMBER, rep: "D", line }, "V"));
  }
  #storeToView(tag: number, at: Line, v: Value, need: Need) {
    const [load, shift, isInteger] = VIEWS.get(`${tag}`)!;
    if (!within(v.type, NUMBER)) need(this.#isNumber(v));
    if (tag === CLAMPED) v = clamped(this.#writer, v);
    const line = isInteger ? this.#bitsOf(v, need) : this.#as(v, "D");
    const raw = load === "f" ? this.#op("DoubleToFloat", line) : line;
    this.#placed(PLACE.bytes, this.#line(`${["Store8", "Store16"][+shift] ?? "Store"} ${raw} ${at} 0 ${CONTENTS}`));
  }
  #siteOfSymbol(i: RegInstr, object: Value, index: Value) {
    const pays = this.#isHot && !this.around.records && object.type & index.type & OBJECT && i.node?.hasSymbolKey;
    if (!pays) return;
    // No access by name may share it.
    this.#link(linkOf(""));
    return this.#address(`c${i.op === "set" ? 2 : 0}${this.flow.code.id}[${(i as IrInstr).index}] `);
  }
  #isKeyOf(site: Line, key: Value) {
    return this.#op("Equal", this.#as(key, "V"), this.#op("ZExt32", this.#load(site, 16, "w")));
  }
  #setComputed(i: RegInstr, object: Value, index: Value, v: Value, verb: string) {
    const slowly = () => {
      const site = this.#siteOfSymbol(i, object, index);
      if (!site) return this.#stub(`${verb}_computed`, object, index, v);
      const missed = () => this.#stub(`${verb}_by_symbol`, object, index, v, site);
      const cached = (need: Need) => (need(this.#isKeyOf(site, index)), this.#setBySite(object, site, v, need));
      return this.#mayLink(i, this.#block.instrs.indexOf(i), v) ? missed() : this.#either("v", cached, missed);
    };
    if (!this.#isWarm || !(index.type & NUMBER)) return slowly();
    const facts = this.#factsOf(i, "");
    const guessed = () => this.#likelyTags(i, i.args[2], index) ?? (this.#block.isTight ? [TAG.array, BUFFER] : []);
    const fits = (tag: number) => tag === TAG.array || (VIEWS.has(`${tag}`) && v.type & NUMBER);
    const [first, others] = this.#forecastTags(i, i.args[2], index).map(tags => tags.filter(fits));
    const tags = first.length ? first : (facts?.position === undefined ? guessed() : [facts.position]).filter(fits);
    if (!tags.length) return slowly();
    if (facts?.kinds) this.#mayFail = i;
    index = this.#asIndex(i, index);
    const toList = (at: Line, need: Need) => {
      need(this.#not(this.#loadFixed(this.#state("list_flags"), 0)));
      need(this.#not(this.#flagsOf(this.#as(object, "V"))));
      if (v.rep !== "V" || !(v.type & NUMBER) || !this.#numbers?.isNumber(i.args[2]))
        return this.#replace(at, 0, v, PLACE.elements);
      (need(this.#isNumber(v)), this.#store(this.#as(v, "V"), at, 0, CONTENTS, PLACE.elements));
    };
    const toTags = (tags: number[]) => (need: Need) =>
      this.#byTag("v", object, index, tags, need, (tag, at) =>
        tag === TAG.array ? toList(at, need) : this.#storeToView(tag, at, v, need),
      );
    // It may add an element.
    const mayGrow = facts ? this.#numbers && facts.kinds : this.#numbers?.fills.has(i);
    const otherwise = others.length
      ? () => (this.#mayDetour(first, others), this.#either("v", toTags(others), slowly))
      : slowly;
    const append = (need: Need) => {
      const list = this.#as(object, "V");
      if (facts) this.#hints.detours.push(this.#currentLabel);
      this.#needPlainList(object, need);
      need(this.#op("Equal", this.#as(index, "D"), this.#op("IToD", this.#length(list))));
      this.#pushInLine(list, v, need);
    };
    this.#either(
      "v",
      toTags(tags),
      mayGrow && tags.includes(TAG.array) ? () => this.#either("v", append, otherwise) : otherwise,
    );
  }

  // Facts that are not trusted. See guards.ts.

  #guardResult(v: Value, known: Known, r: Reg) {
    // What stands in for an object in variables is of no kind, and is only read.
    this.#guard(v, this.#body.scalars?.has(r) ? { ...known, kind: undefined } : known);
  }
  /** Ends the program unless the value is as the solver says. */
  #guard(v: Value, { may, kind, isPlain, functions }: Known) {
    const found = (v.line === undefined && typeOfConstant(v.constant)) || mayOfType(v.type);
    if (!(v.type & OBJECT) && within(found, may)) return;
    if (functions?.includes(v.lent ?? v.closes ?? (v.constant?.name?.[0] === "f" ? +v.constant.name.slice(1) : 0)))
      return;
    const [line, rest] = [this.#as(v, "V"), may & ~SPECIAL];
    this.hasTrap = true;
    const slowly = () => {
      const ids = this.#list(functions ? [...functions, undefined].map(constantOf) : []);
      this.#stub("guard", line, this.#int(may | (KINDS_OF_FACTS.indexOf(kind) << 16) | (+isPlain << 21)), ids);
    };
    if (!this.#isWarm) return slowly();
    const [first, last] = [31 - Math.clz32(may & -may), 31 - Math.clz32(may)];
    const isOneOf = (n: number): Line =>
      n === last
        ? this.#is(line, n)
        : (may >> n) & 1
          ? this.#or(this.#is(line, n), () => isOneOf(n + 1))
          : isOneOf(n + 1);
    const quickly = (need: Need) => {
      if (rest === MAY.string) this.#needReference(v, need, TAGS.string);
      else if (rest === (MAY.int | MAY.double)) need(this.#isNumber(v));
      else if (rest === MAY.object && kind === "array") this.#needPlainList(v, need);
      else if (rest === MAY.function && functions?.length === 1 && this.around.sourceOf(+functions[0]))
        this.#needCallee(v, { callee: functions[0], kinds: FINDS_CLOSURE } as Facts, need);
      else if (rest || !may) slowly();
      else if (may === (MAY.false | MAY.true)) need(this.#is(this.#op("BitOr", line, this.#int(1)), 3));
      else need(may & (may + 1) ? isOneOf(first) : this.#below(line, last + 1));
    };
    this.#either("v", quickly, slowly);
  }

  // What is proven needs no check.

  #provenResult(i: RegInstr): Value | undefined {
    const { may } = i.fact!.result;
    if (may & (may - 1) || !(may & SPECIAL) || !PURE.has(i.op) || this.around.records) return;
    return constantOf(SPECIALS[31 - Math.clz32(may)]);
  }
  /** Returns false if a call of the runtime is shorter, in code that no profile has seen. */
  #refuseNullish(object: Value, verb: string, ...rest: Value[]) {
    if (!(object.type & OTHER)) return true;
    if (!this.#count && !this.#isHot) return false;
    return (this.#refuse(this.#below(this.#as(object, "V"), 2), verb, object, ...rest), true);
  }
  #provenSlot(object: Value, { slot, isInline } = this.#instr.fact!): [Line, number] {
    const o = this.#as(object, "V");
    this.claims?.known.push({ line: o, known: UNKNOWN, slot, isInline, from: this.lines.length });
    return isInline ? [o, 20 + 8 * slot!] : [this.#fixedPointer("Slots", o, 12), 8 * slot!];
  }
  // Declared structs. See "Annotations" in DESIGN.md.

  /** Throws unless the value has that type. */
  #cast(v: Value, known: Known | undefined, type: number, rule: string) {
    const given = v.line === undefined && typeOfConstant(v.constant);
    const may = given || mayOfType(v.type) & (known?.may ?? -1);
    // What the solver calls an int may be unsigned.
    const found = (may & MAY.int && !given ? may | MAY.double : may) | ((known?.struct ?? 0) << RUNTIME.STRUCT_SHIFT);
    if (isWithin(found, type)) return;
    const slowly = () => this.#stub("cast", v, constantOf(rule), this.#int(type));
    if (!this.#count && !this.#isHot) return void slowly();
    const [likely, struct, tests] = [found & type, structIn(type), [] as (() => Line)[]];
    const ifReference = (test: (o: Line) => Line) => () =>
      this.#and(this.#isReference(v), () => test(this.#as(v, "V")));
    const ifTagged = (from: number, to = from) => tests.push(ifReference(o => this.#hasTag(o, [from, to])));
    if (isWithin(found & ~(MAY.int | MAY.double), type) && !(likely & (MAY.int | MAY.double)))
      tests.push(() => this.#not(this.#isNumber(v)));
    else {
      if (likely & MAY.double) tests.push(() => this.#isNumber(v));
      else if (likely & MAY.int) tests.push(() => this.#isInt32(v));
      for (let n = 0; n < 4; n++) if ((likely >> n) & 1) tests.push(() => this.#is(this.#as(v, "V"), n));
      if (likely & MAY.string) ifTagged(STRING_TAG);
      if (likely & MAY.function) ifTagged(TAG.function, TAG.function + 1);
      if (likely & MAY.object && struct) tests.push(ifReference(o => this.#hasHeader(o, struct)));
      else if (likely & MAY.object) (ifTagged(TAG.object), ifTagged(TAG.array, TAG.bytes));
    }
    const any = (n: number): Line => (n + 1 < tests.length ? this.#or(tests[n](), () => any(n + 1)) : tests[n]());
    tests.length ? this.#either("v", need => need(any(0)), slowly) : slowly();
  }
  #isInt32(v: Value) {
    const line = this.#op("SExt32", this.#op("Trunc", this.#as(v, "I")));
    const rep = v.rep === "I" ? "I" : "V";
    return this.#op("Equal", this.#as({ type: INT, rep: "I", line }, rep), this.#as(v, rep));
  }
  #hasHeader(o: Line, struct: Struct) {
    // What the build has made has the highest bit too.
    const header = this.#op("BitAnd", this.#load(o, 0, "w", LAYOUTS), this.#word(2 ** 31 - 1));
    return this.#op("Equal", header, this.#word(headerOf(struct)));
  }
  #trustStruct(line: Line, { number }: Struct) {
    return (this.claims?.known.push({ line, known: { ...UNKNOWN, struct: number }, from: this.lines.length }), line);
  }
  #loadField(o: Line, { offset, size, type }: Field): Value {
    if (size === 4 && type === MAY.int)
      return { type: INT, rep: "I", line: this.#op("SExt32", this.#load(o, offset, "w")) };
    if (size === 1) return this.#made(this.#op("ZExt32", this.#line(`Load8Z ${o} ${offset} 0`)));
    if (size === 8) return this.#made(this.#load(o, offset));
    const half = this.#pointer("Cell", o, offset);
    return (this.claims?.halves.add(half), this.#made(half));
  }
  /** The value has to have the type of the field. */
  #storeField(o: Line, { offset, size, type }: Field, v: Value, isNew = false) {
    if (!size)
      return isNew && v.line === undefined && v.constant === undefined
        ? 0
        : this.#stub("put_rare", o, this.#int(offset), v);
    if (size === 8) return isNew ? this.#store(this.#as(v, "V"), o, offset, CONTENTS) : this.#replace(o, offset, v);
    const isInt = type === MAY.int;
    const half =
      isInt && v.line === undefined
        ? this.#word(v.type & NUMBER ? v.constant | 0 : 0)
        : isInt || size === 1
          ? this.#op("Trunc", this.#as(v, isInt ? "I" : "V"))
          : this.#as(v, "V");
    this.#line(`Store${size === 1 ? 8 : isInt ? "" : "Cell"} ${half} ${o} ${offset} ${CONTENTS}`);
    if (!isNew && !isInt && size === 4 && v.line !== undefined && v.type & (STRING | OBJECT | BIGINT))
      this.#setCard(this.#op("Add", o, this.#int(offset)));
  }
  /** Reads a field, or stores "value" there, if the solver or the profile knows the struct. */
  #useField(i: RegInstr, verb: string, object: Value, key: Value, value?: Value): Value | undefined {
    if (!annotations || this.around.records || nameIn(key) === undefined) return;
    const { struct: number, may } = factOf(i).subject;
    const guess = () => structsById.get(this.#count && this.around.profile?.factsOf(i, nameIn(key)!)?.shape);
    const struct = annotations.structs[number] ?? guess();
    const [field, operands] = [usableField(struct, nameIn(key)!, !!value), value ? [key, value] : [key]];
    if (!field) return;
    if (number && (may & ~NULLISH) === MAY.object && this.#refuseNullish(object, verb, ...operands))
      return this.#accessField(this.#trustStruct(this.#as(object, "V"), struct), struct, field, value);
    // Other values have their own stubs for these keys.
    if ((!this.#count && !this.#isHot) || /^(length|lastIndex)$/.test(field.key)) return;
    return this.#byHeader([struct], object, field.key, value, () => this.#stub(verb, object, ...operands), true);
  }
  /** The same where any of the structs with that key may come, or an ordinary object. */
  #useAnyField(verb: string, object: Value, index: Value, value: Value | undefined, otherwise: () => Line) {
    const [{ profile, records }, key] = [this.around, nameIn(index)!];
    const all = structsByKey.get(key);
    if (!all || records || (profile && !(this.#count && profile.factsOf(this.#instr, key)?.whereabouts! & IS_PACKED)))
      return;
    const [o, slowly] = [this.#as(object, "V"), () => this.#stub(verb + "_declared", o, index, value ?? "-")];
    if (!this.#isHot) return this.#made(slowly());
    const few = all.length > MAX_HEADERS ? [] : all.filter(struct => usableField(struct, key, !!value));
    if (few.length) return this.#byHeader(few, object, key, value, otherwise, false);
    const number = () => this.#op("BitAnd", this.#load(o, 0, "w", LAYOUTS), this.#word(RUNTIME.PACKED_BITS));
    // A typed array has flags there.
    const isPacked = () => this.#and(number(), () => this.#hasTag(o, [TAG.object, TAG.object]));
    return this.#made(
      value ? slowly() : this.#choose("i", this.#and(this.#isReference(object), isPacked), slowly, otherwise),
    );
  }
  #byHeader(
    all: Struct[],
    object: Value,
    key: string,
    value: Value | undefined,
    otherwise: () => Line,
    isRare: boolean,
  ) {
    const [o, kind] = [this.#as(object, "V"), value ? "v" : "i"];
    const from = (n: number, need: Need): Line => {
      const [isIt, use] = [
        this.#hasHeader(o, all[n]),
        () => this.#as(this.#accessField(o, all[n], fieldAt(all[n], key)!, value, need), "V"),
      ];
      return n + 1 < all.length ? this.#choose(kind, isIt, use, () => from(n + 1, need)) : (need(isIt), use());
    };
    const result = this.#either(kind, need => (this.#needReference(object, need), from(0, need)), otherwise, isRare);
    return value ? UNDEFINED : this.#made(result);
  }
  #packed(struct: Struct, values: Value[]): Value {
    return this.#framedUnlessDeep(() => this.#packedAsPlanned(struct, values));
  }
  #packedAsPlanned(struct: Struct, values: Value[]): Value {
    const declaration = () => this.#address(`D${struct.number}`);
    const store = (o: Line) => {
      if (struct.rare) this.#storeField(o, struct.rare, UNDEFINED, true);
      // A rare field may allocate.
      for (const isRare of [false, true])
        struct.fields.forEach((field, n) => !field.size === isRare && this.#storeField(o, field, values[n], true));
      return o;
    };
    const at =
      this.#isWarm && !this.#owned?.box && this.#inFrame("object", [], undefined, (struct.size - 13) >> 3, () => {});
    if (!at) return this.#made(store(this.#trustStruct(this.#make("packed", declaration()), struct)));
    const body = () => [
      this.#op("Trunc", this.#address("pObject.prototype")),
      this.#load(this.#address("pREFUSALS"), 8, "w"),
      this.#word(0),
    ];
    const head = () => [
      this.#word(headerOf(struct)),
      this.#load(declaration(), 0, "w"),
      ...(struct.isBodiless ? [] : body()),
    ];
    const fill = () => void (head().forEach((word, n) => this.#store(word, at, 4 * n, CONTENTS)), store(at));
    const made = {
      ...this.#made(this.#trustStruct(at, struct)),
      unmade: { parts: values, fill, keys: this.#instr.x.keys, struct },
    };
    return !struct.owned.length && this.#isOnlyRead() ? made : this.#filled(made);
  }
  #accessField(o: Line, { rare, isGuessed }: Struct, field: Field, value?: Value, need?: Need) {
    if (!value && field.isRare) {
      const unset = (need: Need) => (need(this.#not(this.#load(o, rare!.offset, "w"))), this.#int(0));
      return this.#made(this.#either("i", unset, () => this.#stub("get_rare", o, this.#int(field.offset))));
    }
    if (!value) return this.#loadField(o, field);
    if (isGuessed) this.#needFit(value, field, need!);
    else this.#cast(value, value.known ?? this.flow.proofs?.known[this.#instr.args[2]], field.type, field.rule);
    return (this.#storeField(o, field, value), UNDEFINED);
  }

  // Guessed structs. See "Packing" in DESIGN.md.

  #needFit(v: Value, { type, size }: Field, need: Need) {
    if (size === 8 || (v.line === undefined && typeOfConstant(v.constant) & type)) return;
    if (type === MAY.int) need(v.type & NUMBER ? this.#isInt32(v) : this.#word(0));
    else if (size === 1) v.rep === "B" || need(this.#op("Below", this.#as(v, "V"), this.#int(4)));
    else if (v.type & NUMBER) need(this.#not(this.#isNumber(v)));
  }
  #useGuess(verb: string, object: Value, index: Value, value: Value | undefined, ordinarily: () => Line) {
    if (!guessed.length) return;
    const facts = this.#count ? this.around.profile!.factsOf(this.#instr, nameIn(index)!) : undefined;
    const all = facts?.shape && facts.slot >= ABSENT ? [] : guessedWith(nameIn(index)!, facts);
    if (!all.length || (!facts && this.#isWarm)) return;
    if (!this.#isWarm) return this.#made(this.#stub(verb + "_declared", object, index, value ?? "-"));
    return this.#byHeader(all.slice(0, MAX_HEADERS), object, nameIn(index)!, value, ordinarily, !!facts!.shape);
  }
  get #mayPack() {
    const { part } = this.flow.lowering;
    const isOnHeap = !this.#owned && !this.#body.storage?.takers.has(this.#instr);
    return part.sealed && !part.isSystem && (this.around.records || (guessed.length && this.#count && isOnHeap));
  }
  #packLiteral(i: RegInstr, values: Value[], make: () => Value): Value {
    if (!this.#mayPack || !isWholeLiteral(i)) return make();
    const struct = guessedWithKeys(i.x.keys);
    if (!struct) {
      const made = make();
      return (this.around.records && this.#stub("noting_made", this.#filled(made)), made);
    }
    const pack = (need: Need) => {
      struct.fields.forEach((field, n) => this.#needFit(values[n], field, need));
      const slowly = () => {
        const o = this.#stub("packed", this.#address(`D${struct.number}`));
        this.claims?.packed.set(o, struct);
        return (struct.fields.forEach((field, n) => this.#storeField(o, field, values[n], true)), o);
      };
      const quickly = (need: Need) => this.#takePacked(struct, this.#address("pObject.prototype"), values, need);
      return this.#takesCells && !annotations ? this.#either("i", quickly, slowly) : slowly();
    };
    return this.#made(this.#either("i", pack, () => make().line));
  }
  #packInstance(i: RegInstr, made: Value): Value {
    if (!this.#mayPackResult(i)) return made;
    const f = () => this.#value(i.args[0]);
    if (this.around.records) return (this.#stub("noting_instance_made", made, f(), this.#int(MADE)), made);
    const struct = this.#structOfInstance(i);
    if (!struct) return made;
    const declaration = () => this.#address(`D${struct.number}`);
    const slowly = () => this.#stub("pack", made, f(), declaration());
    if (this.#count < VERY_HOT || made.unmade) return this.#made(slowly());
    const quickly = (need: Need) => {
      const [shape] = struct.names.map((key, n) => this.#shape(struct.id, n, CLAIMS_WRITES, key));
      this.#needShape(made, shape, need);
      const slots = this.#pointer("Slots", this.#as(made, "V"), 12, LAYOUTS);
      const values = struct.fields.map((_, n): Value => ({ type: ANY, rep: "V", line: this.#load(slots, 8 * n) }));
      struct.fields.forEach((field, n) => this.#needFit(values[n], field, need));
      const o = this.#stub("packed_like", made, f(), declaration());
      need(this.#not(this.#is(o, 0)));
      this.claims?.packed.set(o, struct);
      return (struct.fields.forEach((field, n) => this.#storeField(o, field, values[n], true)), o);
    };
    return this.#made(this.#either("i", quickly, slowly));
  }
  #mayPackResult(i: RegInstr) {
    return this.#mayPack && !i.x.hasTarget && this.flow.constants[i.args[0]]?.x?.name?.[0] !== "p";
  }
  #structOfInstance(i: RegInstr) {
    return this.#mayPackResult(i) ? guessedAs(this.around.profile!.factsOf(i, MADE)) : undefined;
  }

  /** The registers that have undefined in place of a function, since its calls have no use for it. */
  #unread = new Set<Reg>();
  /** By call, the key of a method that does not need its function object. The loop of tail calls does. */
  #unreadMethods = new Map<RegInstr, Value>();
  #getProven(i: RegInstr, object: Value, key: Value): Value | undefined {
    const { slot, isAbsent, subject, result } = i.fact!;
    if (nameIn(key) === undefined || !runsNoCode(i) || this.around.records || mayBePacked(nameIn(key)!, slot)) return;
    const may = subject.may & ~NULLISH;
    const id = result.may === MAY.function && onlyFunction(result);
    const isOnlyCalled = (use: RegInstr) =>
      calls(use, 0, this.flow) && !use.args.includes(i.dst, 1) && (use.args[1] === i.args[0] || !isTailPlace(use.site));
    const isIdle =
      typeof id === "number" &&
      this.flow.sets[i.dst] === 1 &&
      this.around.sourceOf(id)?.ignoresSelf &&
      this.flow.usersOf(i.dst).every(isOnlyCalled);
    const isLength = key.constant === "length" && may === MAY.string;
    if (!(isIdle || isAbsent || isLength || (slot !== undefined && may === MAY.object))) return;
    if (!this.#refuseNullish(object, "get", key)) return;
    if (isIdle && !this.#body.call) this.#unread.add(i.dst);
    for (const use of isIdle ? this.flow.usersOf(i.dst) : []) this.#unreadMethods.set(use, key);
    if (isIdle || isAbsent) return UNDEFINED;
    if (isLength) return { type: INT, rep: "I", line: this.#field(this.#as(object, "V"), 4) };
    return this.#made(this.#loadProperty(...this.#provenSlot(object)));
  }
  /** On the way for one of those tags. */
  #loadElement({ dst }: RegInstr, tags: number[], tag: number, at: Line, need: Need) {
    if (tag !== TAG.array) return this.#loadFromView(tag, at, need);
    const [numbers, line] = [this.#numbers, this.#placed(PLACE.elements, this.#load(at, 0))];
    const present = () => (need(this.#not(this.#is(line, 4))), line);
    if (tags.length === 1 || !numbers?.isNumber(dst)) return present();
    this.#cases("v", need => need(this.#isNumber({ type: ANY, rep: "V", line })), present);
    // It meets the elements of typed arrays, which have no box.
    return this.#hunch({ type: ANY, rep: "V", line }, numbers.isInteger(dst) ? SHORT : ANY_NUMBER).line;
  }
  /** The next item of a loop that computes with it, or a hole. An array or a typed array stands for its iterator. */
  #nextNumber(i: RegInstr, steps: Value, count: Value, need: Need) {
    const [list, numbers] = [this.#as(steps, "V"), this.#numbers!];
    const index: Value = { type: INTEGER, rep: "I", line: this.#as(count, "V") };
    const tags = [...new Set([TAG.array, BUFFER, ...this.#viewsFor(numbers, i.dst)])].slice(0, MAX_TAGS);
    const load = (tag: number, at: Line) => this.#loadElement(i, tags, tag, at, need);
    const end = () => {
      // A typed array that has become empty is detached.
      need(this.#or(this.#hasTag(list, [TAG.array, TAG.array]), () => this.#not(this.#is(this.#length(list), 0))));
      return (need(this.#isRegular(list)), this.#int(4));
    };
    // Any other iterator leaves before the tags are tried one by one.
    need(this.#hasTag(list, TAGS["%indexed"]));
    return this.#choose(
      "i",
      this.#op("Below", index.line!, this.#length(list)),
      () => this.#byTag("i", { ...steps, type: OBJECT }, index, tags, need, load),
      end,
      1 - this.#shareOfEnd(),
    );
  }
  /** The tags of the typed arrays that the source around makes, and that the register may come from. */
  #viewsFor(numbers: Numbers, r: Reg) {
    return numbers.views.kinds.map(tagOf).filter(tag => VIEWS.get(`${tag}`)![2] || !numbers.isInteger(r));
  }
  #getComputed(i: RegInstr, object: Value, index: Value): Line {
    const o = this.#as(object, "V");
    const byStub = () => {
      const site = this.#siteOfSymbol(i, object, index);
      if (!site) return this.#stub("get_computed", o, index);
      const cached = (need: Need) => (need(this.#isKeyOf(site, index)), this.#bySite(object, site, 4, need));
      return this.#either("i", cached, () => this.#stub("get_by_symbol", o, index, site));
    };
    if (!this.#isWarm || !(index.type & NUMBER)) return byStub();
    const facts = this.#factsOf(i, "");
    const tag = facts?.position;
    if (facts?.kinds) this.#mayFail = i;
    index = this.#asIndex(i, index);
    const ofTags = (tags: number[], need: Need) =>
      this.#byTag("i", object, index, tags, need, (tag, at) => this.#loadElement(i, tags, tag, at, need)) as Line;
    const ofList = (need: Need) => this.#element(o, this.#index(o, index, need), need);

    const ofString = (need: Need) => this.#character(object, index, need);
    const isList = tag === TAG.array || tag === TAG.arguments;
    const tryTags = (tags: number[], otherwise: () => Line) =>
      tags.length ? this.#either("i", need => ofTags(tags, need), otherwise) : otherwise();
    if (tag === STRING_TAG) {
      const others = !this.#hedges ? [] : this.#block.isTight ? [TAG.array, BUFFER] : [TAG.array];
      const otherwise = () => (others.length && this.#hints.detours.push(this.#currentLabel), tryTags(others, byStub));
      return this.#either("i", ofString, otherwise);
    }
    const [first, others] = this.#forecastTags(i, i.dst, index);
    const slowly = () => (this.#mayDetour(first, others), tryTags(others, byStub));
    if (first.length) return tryTags(first, slowly);
    if (tag === undefined && this.#usesIn(this.#block)?.isContainer(i.dst)) return tryTags([TAG.array], slowly);
    const tags = VIEWS.has(`${tag}`) ? [tag!] : tag === undefined && this.#likelyTags(i, i.dst, index);
    const mayBeText = tag === undefined && this.#block.isTight && !this.#numbers?.isNumber(i.dst);
    if (tags && tags.some(tag => tag !== TAG.array)) {
      const quickly = (need: Need) => {
        if (!mayBeText) return ofTags(tags, need);
        this.#needReference(object, need);
        return this.#choose(
          "i",
          this.#hasTag(o, TAGS.string),
          () => ofString(need),
          () => ofTags(tags, need),
        );
      };
      // A digit is used as a number too.
      const mayBeDigit = tag === undefined && this.#block.isTight && !mayBeText && !this.#numbers?.isInteger(i.dst);
      return this.#either("i", quickly, mayBeDigit ? () => this.#either("i", ofString, slowly) : slowly);
    }
    if (tag !== undefined && !isList) return slowly();
    const quickly = (need: Need) => {
      this.#needReference(object, need);
      if (tag === undefined) {
        const ofOther = () =>
          this.#choose(
            "i",
            this.#hasTag(o, TAGS["%list"]),
            () => ofList(need),
            () => ofString(need),
          );
        if (this.#block.isTight)
          return this.#choose("i", this.#isLike(o, BUFFER), () => ofTags([BUFFER], need), ofOther);
        return (need(this.#hasTag(o, TAGS["%list"])), ofList(need));
      }
      return (this.#needTag(object, need, [tag, tag]), ofList(need));
    };
    return this.#either("i", quickly, slowly);
  }
  #member(key?: string): Member {
    const guesses = this.around.isHot || this.#bargains || (!this.#count && this.#isOnFloor(this.#block));
    return (key && guesses && !BUILTIN_KEYS.has(key) && this.around.memberOf(key)) || [0, ""];
  }
  /** What a profile would say of a place that only finds the function of that link. */
  #expecting(link: string) {
    const callee = +link.slice(1);
    if (callee >= FIRST_FUNCTION && this.around.sourceOf(callee)?.callee)
      return { callee, kinds: link[0] === "f" ? 0 : FINDS_CLOSURE } as Facts;
  }
  #get(i: RegInstr, object: Value, index: Value, triesPacked = true): Line {
    const [key, o] = [nameIn(index), this.#as(object, "V")];
    if (key === undefined) return this.#getComputed(i, object, index);
    const isNamed = key !== "length";
    const facts = key ? this.#factsOf(i, key) : undefined;
    if (!facts || (isNamed ? facts.changes > 1 : facts.kinds & OF_OTHER)) this.#mayFail = i;
    if (key === "lastIndex") return this.#stub("last_index", o, index);
    const inherited = isNamed && facts?.claims! & CLAIMS_ABOVE && this.#getByLayout(object, index, facts!);
    if (inherited) return inherited;
    if (isNamed && facts && facts.kinds & RUNS_CODE && (facts.slot < 0 || facts.whereabouts === IS_ELSEWHERE))
      return this.#getByAccessor(object, index, facts);

    const path = isNamed && this.#isWarm && this.#pathOf(i, object, key);
    if (path) return ((this.#builtin = { read: i, path }), this.#getBuiltin(o, path));
    const ordinarily = () => this.#get(i, object, index, false);
    const field =
      isNamed &&
      triesPacked &&
      (this.#useAnyField("get", object, index, undefined, ordinarily) ??
        this.#useGuess("get", object, index, undefined, ordinarily));
    if (field) return field.line!;
    if (facts?.learner) {
      const [site, learner] = [this.#site(key), facts.learner];
      const missed = () => this.#stub("get_at_unlisted", o, site, this.#address(`R${learner}`));
      const quickly = (need: Need) => this.#load(this.#learnedSlot(object, key, learner, need), 0);
      return this.#either("i", quickly, () => this.#getAt(object, site, 4, missed));
    }
    const found = isNamed && facts?.whereabouts && this.#getByLayout(object, index, facts);
    if (found) return found;
    const position = this.#mayWantOriginal(i) ? undefined : facts?.position;
    const slowly = () =>
      key === "length"
        ? this.#stub("length", o)
        : position !== undefined
          ? this.#stub("get_field", o, index, this.#int(position))
          : this.#stub("get", o, index);
    if (!this.#isHot && !(facts && this.#isWarm)) return slowly();
    const receiver = this.#body.call ? this.#body.call.operands[1].line : this.#parameters[1];
    const isOfObject = key === "length" && (facts ? facts.kinds === OF_OTHER : o === receiver);
    const ofObject = (need: Need) => (
      this.#needReference(object, need, [TAG.object, TAG.object]),
      this.#getAt(object, this.#site(key), 4)
    );
    if (isOfObject && triesPacked) return this.#either("i", ofObject, ordinarily, false);
    if (key === "length")
      return this.#either(
        "i",
        need => {
          this.#needReference(object, need);
          const isList = () => this.#hasTag(o, TAGS["%indexed"]);
          const ofList = () => (need(this.#isRegular(o)), this.#length(o));
          const ofString = () => (need(this.#hasTag(o, TAGS.string)), this.#length(o));
          const line =
            facts?.kinds === OF_STRING
              ? ofString()
              : facts?.kinds === OF_LIST
                ? (need(isList()), ofList())
                : facts?.kinds === OF_ARRAY
                  ? (this.#needTag(object, need, TAGS["%array"]), ofList())
                  : this.#choose("i", isList(), ofList, ofString);
          return this.#as({ type: INT, rep: "I", line }, "V");
        },
        () => {
          const isUsual = facts ? this.#numbers && facts.kinds & OF_OTHER : this.#numbers?.plainLengths.has(i);
          return (isUsual && this.#hints.detours.push(this.#currentLabel), slowly());
        },
      );
    const isMethodOf = (C: Function) =>
      i.node.type === "CallExpression" && key !== "toString" && Object.hasOwn(C.prototype, key);
    const where = !facts && i.node.type === "CallExpression" && this.#forecast?.whereIs(this.flow, i);
    const kinds = facts
      ? facts.kinds & ~FINDS_CLOSURE
      : o === receiver || where === "own"
        ? OF_OBJECT
        : isMethodOf(String)
          ? OF_STRING
          : isMethodOf(Array) || (isMethodOfViews(key) && !this.#expecting(this.#member(key)[1]))
            ? OF_LIST
            : OF_OBJECT;
    if (kinds === OF_STRING) {
      const ofString = () =>
        this.#getBuiltin(o, ["String.prototype", key], need => this.#needReference(object, need, TAGS.string));
      if (facts || !isMethodOf(Array) || !(object.type & OBJECT)) return ofString();
      const ofList = (need: Need) => (
        this.#needReference(object, need, TAGS["%indexed"]),
        this.#getAt(object, this.#site(key), 16)
      );
      return this.#either("i", ofList, ofString, false);
    }
    const varies = !!facts && this.#varies(facts);
    // Objects of many shapes often have a key in the same place.
    const byPosition = (need: (condition: Line) => void) => {
      this.#needReference(object, need, [TAG.object, TAG.object]);
      const shape = this.#pointer("Cell", o, 4);
      need(this.#op("Below", this.#word(position!), this.#load(shape, 4, "w")));
      // The upper half is the attributes.
      need(this.#op("Equal", this.#load(this.#pointer("Cell", shape, 12), 8 * position!), this.#as(index, "V")));
      return this.#loadProperty(this.#fixedPointer("Slots", o, 12), 8 * position!);
    };
    const isInherited = i.node.type === "CallExpression" && kinds === OF_OBJECT && facts?.whereabouts === IS_ELSEWHERE;
    const mayHaveMenu = varies && isInherited && !key.startsWith(HIDDEN) && this.#floorOf(this.#block) >= GRADE.hot;
    // The profile does not tell whether they have structs.
    if (mayHaveMenu && !this.around.forecast?.seemsNoStruct(this.flow, i))
      return this.#getFromMenu(object, key, this.#site(key, facts));
    if (varies || (kinds !== OF_OBJECT && kinds !== OF_LIST))
      return position === undefined ? slowly() : this.#either("i", byPosition, slowly);
    const [site, [reads, value]] = [this.#site(key, facts), this.#member(key)];
    if (reads >= MANY_READS && value === SEVERAL && i.node.type !== "CallExpression") {
      const column = this.#address(`K${key}`);
      const byColumn = (need: Need) => {
        const position = this.#positionIn(column, object, need);
        need(this.#op("Below", position, this.#word(RUNTIME.COLUMN_ABSENT)));
        const offset = this.#op("Shl", this.#op("ZExt32", position), this.#word(3));
        return this.#loadProperty(this.#op("Add", this.#fixedPointer("Slots", o, 12), offset), 0);
      };
      const missed = () => this.#stub("get_column_at", o, site, column);
      return this.#either("i", byColumn, () => this.#getAt(object, site, 4, missed));
    }
    if (kinds === OF_OBJECT && facts?.isOnMenu && !key.startsWith(HIDDEN)) return this.#getFromMenu(object, key, site);
    return this.#getAt(object, site, kinds === OF_LIST ? 16 : 4);
  }
  /** Only instances of structs are on a menu. Others have the site. */
  #getFromMenu(object: Value, key: string, site: Line) {
    const menu = () => this.#address(`M${key}`);
    const quickly = (need: Need) => {
      const [shape, row] = this.#rowOf(object, need, 8);
      const entry = this.#op("Add", row, menu());
      need(this.#op("Equal", shape, this.#load(entry, 0, "w", LAYOUTS)));
      const method = this.#pointer("Cell", entry, 4, LAYOUTS);
      return (this.claims?.halves.add(method), method);
    };
    const slowly = () => this.#stub("get_method", object, site, menu());
    const ofOther = () => this.#getAt(object, site, 4, () => this.#getAt(object, site, 16, slowly));
    return this.#either("i", quickly, this.#isInLoop ? ofOther : slowly);
  }
  #getAt(object: Value, site: Line, body: number, slowly = () => this.#stub("get_at", object, site)) {
    return this.#either("i", need => this.#bySite(object, site, body, need), slowly);
  }
  /** Whether a call of the result follows, with nothing before it that could tell when the method is read. */
  #isInvoked(read: RegInstr, position: number) {
    if (this.around.records || this.flow.uses[read.dst] !== 1) return false;
    if (this.#body.slots && (this.#count || !this.#profile) && isAwaitedMethod(this.flow, this.#block, read))
      return false;
    if (this.#count && typeof onlyFunction(factOf(read).result) === "number") return false;
    const facts = this.#factsOf(read, nameIn(this.#value(read.args[1]))!);
    if ((facts?.claims! & CLAIMS_ABOVE) === CLAIMS_METHOD && !BUILTINS.has(facts!.callee!))
      return !this.#hedges && this.#isCalledAtOnce(read, position);
    if (this.#isHot) return false;
    if (facts && ((this.#isWarm && (facts.callee || facts.shape)) || (facts.shape && facts.slot >= 0))) return false;
    return this.#isCalledAtOnce(read, position);
  }
  #isCalledAtOnce(read: RegInstr, position: number) {
    for (;;) {
      const { op, args, x, dst } = this.#block.instrs[++position];
      if (op === "call") return args[0] === read.dst && args[1] === read.args[0] && args.length <= 6 && !x.spread;
      if (this.#block.handler && this.flow.crossesBlocks[dst]) return false;
      if (
        op !== "mov" &&
        op !== "closure" &&
        op !== "object" &&
        op !== "array" &&
        !(op === "index" || (op === "runtime" && x === "pattern")) &&
        !(op === "load" && args[0] === this.flow.lowering.self)
      )
        return false;
    }
  }

  // Sealed built-ins

  /** The built-in that a read is expected to find, if it is only called and the runtime has an entry for that. */
  #sealedMethod(read: RegInstr, key: string) {
    const proven = !this.around.records && (read.guards?.found ?? onlyFunction(factOf(read).result));
    const seemsWalk = this.#guessesWalk(key) && !this.around.forecast?.seemsNoArray(this.flow, read);
    const guess = proven || (seemsWalk && `Array.prototype.${key}`);
    if (!this.flow.lowering.part.sealed || !(this.#count || guess) || read.node.type !== "CallExpression") return;
    // Both copies of a loop have to agree with what comes behind it.
    if (this.#block.scan && this.flow.crossesBlocks[read.dst]) return;
    const codes = guess ? [`${guess}`] : BUILTINS.get(this.around.profile!.factsOf(read, key)?.callee!);
    const code = codes?.find(code => code.endsWith(`.prototype.${key}`));
    const [call, other] = code ? this.flow.usersOf(read.dst) : [];
    if (other || call?.op !== "call" || call.x.spread || call.x.isCounted || this.flow.slots.has(read.dst)) return;
    const isMethod = call.args[0] === read.dst && call.args[1] === read.args[0];
    return isMethod && STUBS.has(`sealed_${SHORTCUTS.get(code!)}${call.args.length - 2}`) ? code : undefined;
  }
  /** As a build that is not sealed does. */
  #guessesWalk(key: string) {
    const isGuessed = this.#isHot && !this.#count && !this.#profile;
    return isGuessed && LOOPS.includes(key) && !this.around.without.includes("walks");
  }
  #getSealed(object: Value, key: Value, code: string) {
    const [o, [holder]] = [this.#as(object, "V"), code.split(".")];
    const quickly = (need: Need) => {
      // Where an array has its prototype, another object has a slot, which may be left from an array.
      const tag = holder === "String" ? STRING_TAG : holder === "Array" ? TAG.array : undefined;
      this.#needReference(object, need, tag === undefined ? tag : [tag, tag]);
      if (holder !== "String") {
        const proto = this.#op("Trunc", this.#address(`p${holder}.prototype`));
        need(this.#op("Equal", this.#load(o, holder === "Array" ? 20 : 8, "w"), proto));
      }
      return this.#int(4);
    };
    return this.#either("i", quickly, () => this.#stub("get", o, key));
  }
  #callSealed(i: RegInstr, self: Value, args: Value[]): Line {
    const { code, key, isLeft } = this.#body.methods.get(i.args[0])!;
    const shortly = () => this.#make(`sealed_${SHORTCUTS.get(code)}${args.length}`, key, self, ...args);
    const standard = () => {
      if (this.#isWarm && SHORTCUTS.get(code) === "code_at")
        return this.#either("i", need => this.#as(this.#intrinsic(code, self, args[0], need)!, "V"), shortly);
      const onList = this.#onList(code, self, args) ?? this.#onText(code, self, args);
      if (onList) return this.#either("i", onList, shortly);
      const affix = this.#isWarm && /sWith$/.test(code) && args.length === 1 && args[0].constant;
      if (typeof affix === "string" && /^[\0-~]{1,8}$/.test(affix) && this.#fuses)
        return this.#either("i", need => this.#hasAffix(self, affix, key.constant === "endsWith", need), shortly);
      const walks = this.#count ? LOOPS.includes(key.constant) : this.#guessesWalk(key.constant);
      const callback = walks && this.#callbackOfLoop(args[0]);
      if (!callback) return shortly();
      const walk = (need: Need) => this.#walk(key.constant, self, args, callback, need);
      // No plan has thought of a result that goes on to the next round.
      return this.#either("i", args[1] ? need => this.#onHeap(() => walk(need)) : walk, shortly);
    };
    if (isLeft) return standard();
    const f = this.#value(i.args[0]);
    return this.#cases(
      "i",
      need => (need(this.#is(this.#as(f, "V"), 4)), standard()),
      () => this.#stub(`call${args.length}`, f, self, ...args.map(v => (v.lent ? this.#stub("escaped", v) : v))),
    );
  }

  // Walks over arrays

  /** Whether a read is guessed to find that one of LOOPS, for a call with a function that is written there. */
  #seemsWalk(read: RegInstr, name: string, position: number) {
    const [{ flow }, { profile, records, without }] = [this, this.around];
    if (flow.lowering.part.sealed || records || without.includes("walks") || flow.uses[read.dst] !== 1) return false;
    if ((this.#profile && !this.#count) || !this.#isCalledAtOnce(read, position)) return false;
    const { args } = flow.usersOf(read.dst)[0];
    if (args.length !== (name === "reduce" ? 4 : 3)) return false;
    const next = this.#block.instrs;
    if (!next.some(i => i.op === "closure" && i.dst === args[2]) && flow.constants[args[2]]?.x?.name?.[0] !== "f")
      return false;
    return !this.#count || !!BUILTINS.get(profile!.factsOf(read, name)?.callee!)?.includes(`Array.prototype.${name}`);
  }
  /**
   * The call of such a method. The runtime makes the closure, in its own frame if the captures fit in registers.
   * One in this frame would make that larger for each site, and keep its captures alive until the function returns.
   */
  #callWalk(name: string, self: Value, args: Value[]): Line {
    this.#link(linkOf(name));
    const cell = this.#builtinCell(["Array.prototype", name]);
    const builtin = this.#address(`pArray.prototype.${name}`);
    const [f, ...initial] = args;
    const shortly = () => {
      const guess = this.#op("Add", this.#op("Shl", builtin, this.#word(32)), cell);
      const pass = (made: Value) => this.#stub(`walk${args.length}`, guess, self, made, ...initial);
      if (!f.unmade) return pass(f);
      const [info, captures] = [this.#address(`i${f.lent}`), f.unmade.parts];
      return args.length + captures.length <= 4
        ? this.#stub(`lend_to_walk${args.length}`, guess, self, info, ...initial, ...captures)
        : pass(this.#construct("closure", captures, [info]));
    };
    const callback = this.#callbackOfLoop(f);
    if (!callback || (f.unmade && !callback.flow)) return shortly();
    const walk = (need: Need) => (
      need(this.#op("Equal", this.#load(cell, 0), builtin)),
      this.#walk(name, self, args, callback, need)
    );
    return this.#either("i", walk, shortly);
  }
  /** If a walk with that callback is worth a loop of its own. */
  #callbackOfLoop(f: Value): Callback | undefined {
    const [{ profile }, name] = [this.around, f.constant?.name];
    const id = f.closes ?? (name?.[0] === "f" && +name.slice(1));
    if (!id) return;
    if (!this.#count) {
      const flow = !this.#profile && this.#inlinable(id, Infinity, 0, SMALL, -1);
      return flow ? { id, rounds: USUAL_ROUNDS, flow } : undefined;
    }
    const peak = f.closes && profile!.countsOf(id, 1, "peaks")?.[0];
    if (!this.#isWarm && !(peak! >= HOT)) return;
    const total = profile!.countsOf(id, 1)?.[0] ?? 0;
    const rounds = Math.min(total / (this.#body.totals![this.#block.id] || 1), f.closes ? Infinity : USUAL_ROUNDS);
    return {
      id,
      rounds,
      flow: this.#inlinable(id, Infinity, this.#count * rounds, f.closes ? 2 * MEDIUM : undefined, 0),
    };
  }
  /** One of LOOPS. */
  #walk(name: string, self: Value, [f, initial]: Value[], { id, rounds, flow }: Callback, need: Need): Line {
    this.#needPlainList(self, need);
    const [list, finds, isReversed] = [this.#as(self, "V"), name.startsWith("find"), name.includes("Last")];
    // Only the built-in asks for room.
    if (/^(map|filter|flatMap)$/.test(name))
      need(this.#op("Below", this.#field(list, 4), this.#load(this.#state("sure_elements"), 0)));
    if (!flow) f = this.#filled(f);
    const [head, step, end, done] = [0, 1, 2, 3].map(() => this.#nextBlock++);
    const [counter, result, length] = [this.#nextVariable++, this.#nextVariable++, this.#field(list, 4)];
    const counted = name === "filter" && `${[...(this.#body.result?.variables.keys() ?? [])]}` === "length";
    const out = counted
      ? 0
      : name === "map"
        ? this.#make("list", length)
        : /^(filter|flatMap)$/.test(name)
          ? this.#make("array0")
          : 0;
    if (out) this.claims?.framed.set(out, TAG.array);
    const sum = this.#nextVariable++;
    if (counted || initial) this.#line(`Set ${initial ? this.#as(initial, "V") : this.#int(0)} ${sum}`);
    const soFar = (): Value => ({
      type: counted ? INT : ANY,
      rep: counted ? "I" : "V",
      line: this.#line(`Get i ${sum}`),
    });
    const push = (v: Value) => {
      const slowly = () => this.#stub("push", out, v);
      if (!this.#isWarm || this.#count * rounds < HOT) return slowly();
      this.#either("v", need => this.#pushInLine(out, v, need), slowly);
    };
    const finish = (v: Value) => this.lines.push(`Set ${this.#as(v, "V")} ${result}`, `Jump ${done}`);
    const constant = (x: unknown): Value => ({ type: typeOf(x), rep: "V", constant: x });
    const goOn = (n: Line, share: number) => {
      this.#line(`Set ${n} ${counter}`);
      this.#branch(this.#op("Below", n, length), [head, end], [share, 1 - share], -1);
    };
    goOn(isReversed ? this.#op("Sub", length, this.#int(1)) : this.#int(0), Math.min(rounds, 0.9));
    this.#line(`Block ${head}`);
    if (this.around.stops) this.#poll();
    const n = this.#line(`Get i ${counter}`);
    const absent = () => {
      const found = this.#cases(
        "i",
        need => (this.#needPlainList(self, need), this.#int(finds ? 0 : 4)),
        () => this.#stub("walk_item", list, n, this.#int(+finds)),
      );
      const [skip, next] = [this.#nextBlock++, this.#nextBlock++];
      this.lines.push(`Branch ${this.#is(found, 4)} ${skip} ${next}`, `Block ${skip}`);
      if (name === "map") this.#stub("push", out, found);
      return (this.lines.push(`Jump ${step}`, `Block ${next}`), found);
    };
    const present = (need: Need) => (need(this.#op("Below", n, this.#field(list, 4))), this.#element(list, n, need));
    const item: Value = { type: ANY, rep: "V", line: this.#cases("i", present, absent) };
    const index: Value = { type: INT, rep: "I", line: n };
    const operands = [f, UNDEFINED, ...(initial ? [soFar()] : []), item, index, self];

    this.#builtinFrame = name === "flatMap" ? [] : [initial ? REDUCE_FRAME : WALKS.indexOf(name) + 1, 0];

    const taker: Taker =
      name === "flatMap" ? { accepts: use => use === readsEmptyList, out, step } : { accepts: () => false };
    const answer = flow
      ? this.#inline(flow, operands, this.#count * rounds, taker)
      : ({ type: ANY, rep: "V", line: this.#enter(id, f, UNDEFINED, operands.slice(2)) } as Value);
    this.#builtinFrame = [];

    if (initial) this.#line(`Set ${this.#as(answer, "V")} ${sum}`);
    else if (name === "map") push(answer);
    else if (name === "flatMap") {
      const isEmpty = (need: Need) => (
        this.#needPlainList(answer, need),
        need(this.#is(this.#field(this.#as(answer, "V"), 4), 0))
      );
      this.#either("v", isEmpty, () => this.#stub("flatten", out, answer), false);
    } else if (name !== "forEach") {
      const [isTrue, hit] = [this.#truthy({ ...answer, seen: SEEN.boolean }), this.#nextBlock++];
      const share = name === "filter" ? 0.6 : 0.3;
      this.#branch(name === "every" ? this.#not(isTrue) : isTrue, [hit, step], [share, 1 - share]);
      this.#line(`Block ${hit}`);
      if (counted) this.#line(`Set ${this.#op("Add", soFar().line!, this.#int(1))} ${sum}`);
      else if (name === "filter") push(item);
      else finish(!finds ? constant(name === "some") : name.endsWith("Index") ? index : item);
    }
    if (out || counted || initial || name === "forEach") this.#line(`Jump ${step}`);
    this.#line(`Block ${step}`);
    goOn(this.#op("Add", n, this.#int(isReversed ? -1 : 1)), 0.4);
    this.#line(`Block ${end}`);
    if (counted) this.#setScalars(this.#body.result!, new Map([["length", soFar()]]));
    finish(
      counted
        ? this.#standIn
        : initial
          ? soFar()
          : out
            ? this.#made(out)
            : constant(name.endsWith("Index") ? -1 : /some|every/.test(name) ? name === "every" : undefined),
    );
    this.#line(`Block ${done}`);
    return this.#line(`Get i ${result}`);
  }
  /** On the stack, unless something may keep it. */
  #closure(i: RegInstr, captures: Value[], next: RegInstr): Value {
    const { flow } = this;
    // The first value of `reduce` may come between.
    if (!flow.lowering.part.sealed && this.#body.methods.size) next = flow.usersOf(i.dst)[0] ?? next;
    const method = next.op === "call" && next.args[2] === i.dst && this.#body.methods.get(next.args[0]);
    const isWalked = method && flow.uses[i.dst] === 1 && LOOPS.includes(method.key.constant);
    const isGuess = isWalked && method.isGuess;
    const stays =
      this.#isWarm || isWalked
        ? flow.lowering.modestClosures.has(i.dst) &&
          (isWalked ||
            (isOnlyUsed(flow, i.dst, calls, this.around.otherFunction) &&
              !goesRound(flow, i.dst, idOf(flow.lowering.fn), this.around.otherFunction)))
        : false;
    if (!stays || captures.length > 12 || (isGuess && !this.#canHoldUnmade(i.dst))) {
      const made = this.#construct("closure", captures, [this.#address(`i${i.x}`)]);
      return isWalked && (this.#count || this.#isHot) && this.around.sourceOf(i.x)?.classNode === false
        ? { ...made, closes: i.x }
        : made;
    }
    // To the back end it is a list, so that it is no root before it is filled or after its last call.
    const slot = this.#line(slotOfValues(CAPTURES + 8 * captures.length, CAPTURES, true));
    const fill = () => {
      this.#store(this.#word((1 << 31) | TAG.function), slot, 0);
      // Nothing but the collector reads its Body. In front of a zero, the header would pass for an address in a huge string. See "is_stray".
      (this.#store(this.#int(8), slot, 4), this.#store(this.#int(0), slot, 12));
      this.#store(this.#op("Trunc", this.#address(`i${i.x}`)), slot, 20);
      captures.forEach((v, n) => this.#store(this.#as(v, "V"), slot, CAPTURES + 8 * n));
    };
    const made = { ...this.#made(slot), lent: i.x, closes: i.x, unmade: { parts: captures, fill } };
    return isGuess || this.#mayStayUnmade() ? made : this.#filled(made);
  }

  /** One object does for all evaluations of a literal that has only constants and is only read. */
  #literal(i: RegInstr, values: Value[], make: () => Value): Value {
    const [{ flow }, { out, step }] = [this, this.#body.call?.taker ?? ({} as Taker)];
    if (out && i.op === "array" && values.every(v => v.constant !== HOLE) && isReturnedAtOnce(this.#block, i)) {
      for (const v of values) this.#stub("push", out, v);
      if (this.#body.storage?.closes.has(this.#block)) this.#putBack(WHOLE);
      this.lines.push(`Jump ${step}`, `Block ${this.#nextBlock++}`);
      return UNDEFINED;
    }
    const use = i.op === "object" ? readsObject : values.length ? readsList : readsEmptyList;
    const isConstant = this.#count >= WARM && flow.lowering.part.sealed && i.args.every(r => flow.constants[r]);
    if (!isConstant || !this.#taker.accepts(use)) return make();
    const cell = this.#address(values.length ? `g%literal ${idOf(flow.lowering.fn)} ${i.dst}` : `g%${i.op}`);
    const found = this.#load(cell, 0);
    const first = (made = this.#onHeap(make)) => (this.#stub("store", cell, made), made.line!);
    return this.#made(this.#cases("i", need => (need(this.#not(this.#is(found, 0))), found), first));
  }
  /** The same for a pattern that a method of a string gets, and leaves as it was. */
  get #fuses() {
    return this.flow.lowering.part.sealed && !DOUBTS && !this.around.records && !this.around.without.includes("idioms");
  }
  /** See idioms.ts. */
  #fused(i: RegInstr, position: number) {
    const left = this.#body.fused?.get(i);
    if (left || !(i.op === "runtime" || i.op === "call" || i.op === "new") || !this.#fuses) return left;
    return this.#fusionAt(i, position);
  }
  #fusionAt(i: RegInstr, position: number): (() => Value | undefined) | undefined {
    const [body, flow] = [this.#body, this.flow];
    const [next, nothing] = [this.#block.instrs[position + 1], () => undefined];
    const leave = (other: RegInstr, emit: () => Value | undefined) => (body.fused ??= new Map()).set(other, emit);
    const values = (...all: Reg[]) => all.map(r => this.#value(r));
    const test = i.x === "shared_pattern" && testOf(flow, i);
    if (test) {
      for (const other of test.needless) leave(other, nothing);
      leave(test.call, () => ({
        type: BOOL,
        rep: "V",
        line: this.#stub("test_literal", ...values(test.key, i.args[1], test.call.args[2], i.args[0])),
      }));
      return nothing;
    }
    if (!this.#isWarm || this.#block.scan) return;
    const method = body.methods.get((i.op === "runtime" ? next : i).args[0]);
    const code = method?.isLeft ? method.code : undefined;
    if (i.x === "pattern" && next.op === "call" && replacesWith(flow, i, next, code)) {
      leave(next, () => {
        const [self, text] = values(next.args[1], next.args[3]);
        const unchanged = (need: Need) => (
          need(this.#stub("misses", this.#value(i.args[1]), self)),
          this.#as(self, "V")
        );
        const changed = () =>
          this.#callSealed(next, self, [
            { type: OBJECT, rep: "V", line: this.#pattern(i, values(...i.args), next) },
            text,
          ]);
        return this.#made(this.#either("i", unchanged, changed, false));
      });
      return nothing;
    }
    const spread = i.op !== "runtime" && spreadOf(flow, i, next, code);
    if (!spread) return;
    leave(next, () => this.#value(next.args[0]));
    const [list, source] = values(next.args[0], spread[1]);
    return () =>
      void this.#cases(
        "v",
        need => need(this.#stub(spread[0], list, source)),
        () =>
          this.#stub(
            "append",
            list,
            this.#onHeap(() => this.#call(i)),
          ),
      );
  }
  #character(text: Value, index: Value, need: Need) {
    return this.#letter(this.#intrinsic("String.prototype.charCodeAt", text, index, need)!.line!, need);
  }
  /** The common case of `charCodeAt()`, and of `charAt` in a loop. */
  #onText(builtin: string, self: Value, args: Value[]) {
    if (builtin === "String.prototype.charCodeAt" && !args.length && this.#isHot)
      return (need: Need) =>
        this.#as(this.#intrinsic(builtin, self, { type: INT, rep: "I", line: this.#int(0) }, need)!, "V");
    if (SHORTCUTS.get(builtin) !== "char_at" || !this.#isHot || !this.#isInLoop || !(args[0]?.type & NUMBER)) return;
    return (need: Need) => {
      const code = this.#intrinsic("String.prototype.charCodeAt", self, args[0], need)!.line!;
      const wide = () => this.#stub("wide_letter", code);
      return this.#either("i", need => this.#letter(code, need), wide);
    };
  }
  /** A rope has none. */
  #characters(text: Line, need: Need) {
    const start = this.#fixedPointer("Data", text, 8);
    return (need(this.#not(this.#is(start, 0))), start);
  }
  /** The image begins with the strings of one Latin-1 character. */
  #letter(code: Line, need: Need) {
    need(this.#below(code, 256));
    return this.#op("Add", this.#op("Mul", code, this.#int(20)), this.#int(RUNTIME.IMAGE));
  }
  /** This may read a little past the end of the string. */
  #hasAffix(s: Value, affix: string, isAtEnd: boolean, need: Need) {
    this.#needReference(s, need, TAGS.string);
    const text = this.#as(s, "V");
    need(this.#not(this.#op("BitAnd", this.#load(text, 12, "w"), this.#word(1))));
    const length = this.#field(text, 4);
    need(this.#not(this.#below(length, affix.length)));
    const start = this.#characters(text, need);
    const at = isAtEnd ? this.#op("Add", start, length) : start;
    const differences = affix.match(/.{1,4}/gs)!.map((piece, n) => {
      const word = this.#load(at, 4 * n - (isAtEnd ? affix.length : 0), "w");
      const wanted = this.#word(Buffer.from(piece).readUIntLE(0, piece.length));
      return this.#op("Shl", this.#op("BitXor", word, wanted), this.#word(32 - 8 * piece.length));
    });
    return this.#as(
      { type: BOOL, rep: "B", line: this.#not(differences.reduce((a, b) => this.#op("BitOr", a, b))) },
      "V",
    );
  }
  /** The common case of `push`. */
  #onList(code: string, self: Value, args: Value[]): ((need: Need) => Line) | undefined {
    // The plan knows that a primitive keeps nothing, so the item may be in the frame.
    const isShort = code === "Array.prototype.push" && args.length === 1 && self.type & OBJECT;
    if (!isShort || !this.#isHot || DOUBTS || this.around.without.includes("idioms")) return;
    return need => (this.#needPlainList(self, need), this.#pushInLine(this.#as(self, "V"), args[0], need));
  }
  #pushInLine(at: Line, v: Value, need: Need) {
    const length = this.#placed(PLACE.length, this.#load(at, 4, "w"));
    need(this.#op("Below", length, this.#op("ZShr", this.#loadFixed(at, 12), this.#word(2))));
    this.#replace(
      this.#op("Add", this.#fixedPointer("Data", at, 8), this.#op("Shl", this.#op("ZExt32", length), this.#word(3))),
      0,
      v,
      PLACE.elements,
    );
    const more = this.#op("Add", length, this.#word(1));
    this.#store(more, at, 4, CONTENTS, PLACE.length);
    return this.#as({ type: INT, rep: "I", line: this.#op("ZExt32", more) }, "V");
  }
  #pattern(i: RegInstr, args: Value[], next: RegInstr): Line {
    const slowly = () => this.#stub(i.x, ...args);
    const { code } = (next.op === "call" && next.args[2] === i.dst && this.#body.methods.get(next.args[0])) || {};
    const isLent =
      /^String.prototype.(replace|replaceAll|match|split)$/.test(code!) &&
      this.flow.uses[i.dst] === 1 &&
      i.node.regex?.flags.includes("y") === false &&
      next.args.slice(3).every(r => this.flow.types[r] === STRING);
    if (!this.#isWarm || !isLent) return slowly();
    const quickly = (need: Need) => (
      this.#needReference(this.#value(next.args[1]), need, TAGS.string),
      this.#stub("shared_pattern", ...args)
    );
    return this.#either("i", quickly, slowly);
  }

  // Calls

  /** If its direct calls were free. To follow those of every function would load much of the program for each batch. */
  #leastCostOf(flow: Flow) {
    return leastCosts.getOrInsertComputed(flow, () =>
      costOf(flow, this.around.profile?.countsOf(flow.code.id, flow.blocks.length), ({ x }) =>
        x.known ? { size: 0, runs: 0 } : undefined,
      ),
    );
  }
  #costOf(flow: Flow, depth = 0): Cost | undefined {
    if (costs.has(flow) || depth > 8) return costs.get(flow);
    costs.set(flow, undefined);
    const cost = costOf(flow, this.around.profile?.countsOf(flow.code.id, flow.blocks.length), ({ x }) => {
      const callee = x.known && !x.spread && this.around.otherFunction(x.known.id);
      const inner = callee && !callee.resume && isTiny(this.#leastCostOf(callee)) && this.#costOf(callee, depth + 1);
      return inner && isTiny(inner) ? inner : undefined;
    });
    return (costs.set(flow, cost), cost);
  }
  /** That of a copy which is entered so often. */
  #accountOf(count: number, b = this.#block): Account {
    return count < WARM && this.#isOnFloor(b) ? "onFloor" : (this.#body.call?.account ?? "usual");
  }
  /** "given" is the number of arguments. */
  #inlinable(
    id: number,
    given: number,
    count = this.#count,
    limit = count >= VERY_HOT ? MEDIUM : SMALL,
    leastShare = MAIN_CALLER,
  ) {
    const profile = count >= WARM ? this.around.profile : this.#profile;
    const account = this.#accountOf(count);
    if ((profile ? count < WARM : !this.#isHot) || this.#inlined[account] >= MAX_INLINED || DOUBTS) return;
    // The way back from a closure in a frame to the function around it may be the only call of their ring that can leave that frame.
    if (id >= FIRST_FUNCTION && positionOfId(id) < positionOfId(parseInt(this.#id)) && this.#mayCloseRing(id)) return;
    const share = profile ? count / (profile.countsOf(id, 1, "peaks")?.[0] || Infinity) : +this.#isInLoop;
    // Without a profile, much is busy that never runs. So this bounds all the copies of a function together.
    const isOneOfFew = (size: number) =>
      !profile &&
      !this.around.collects &&
      size <= (this.#isInLoop ? MEDIUM : this.#grade === GRADE.busy ? SMALL : 0) &&
      (this.#isInLoop || !this.#body.call) &&
      // The other calls of a ring may all pass something in the frame, and so cannot leave it.
      !this.#mayCloseRing(id) &&
      // What a loop has left in saved registers is not cleared everywhere. See "findStaleRegisters" in the back end.
      !flow!.blocks.some(isLoopHead) &&
      size * (this.around.forecast?.callersOf(id) ?? Infinity) <= MEDIUM;
    const flow = this.around.otherFunction(id);
    if (!flow || flow.resume || flow.lowering.runsOnce(flow.lowering.fn)) return;
    if (this.#leastCostOf(flow).size > Math.max(limit, profile ? 2 * MEDIUM : MEDIUM)) return;
    const instrs = flow.blocks.flatMap(b => b.instrs);
    const cost = this.#costOf(flow)!;
    const { size } = cost;
    const totals = this.around.profile?.countsOf(id, flow.blocks.length);
    const isShort = size <= MEDIUM && (cost.runs <= TINY || (this.#isHot && isFormula(flow)));
    // Such as the sum of two vectors, whose numbers then need no boxes.
    const computes = () =>
      !profile &&
      this.#isInLoop &&
      size <= MEDIUM &&
      !instrs.some(i => i.op === "call") &&
      instrs.some(i => i.op === "new") &&
      instrs.filter(i => i.op === "binary").length > 1;
    const isMostlyEmpty = (b: Block) =>
      2 * totals![b.id] > totals![0] &&
      b.instrs.some(i => i.op === "array" && !i.args.length && isReturnedAtOnce(b, i));
    const spares = () =>
      totals &&
      count >= HOT &&
      size <= 2 * MEDIUM &&
      ((this.#body.result && returnsLiteral(flow)) ||
        (flow.blocks.some(isMostlyEmpty) && this.#taker.accepts(readsEmptyList)));
    const pays = isShort || (size <= limit && share > leastShare) || isOneOfFew(size) || computes() || spares();
    if (!pays || !this.#canCopy(flow, given)) return;
    // Each frame of this function would have room for its objects, also on the ways that have run.
    const isFramed = (site: Site) => site.home === "frame";
    if (account === "onFloor" && [...this.around.planOf(id, 0).sites.values()].some(isFramed)) return;
    return ((this.#inlined[account] += Math.max(size, 1)), flow);
  }
  /** Without the number of arguments, the function must not look at its call. */
  #canCopy(flow: Flow, given?: number) {
    for (let body: Body | undefined = this.#body, depth = 0; body; body = body.call?.outer)
      if (idOf(body.flow.lowering.fn) === idOf(flow.lowering.fn) || ++depth > 6) return false;
    const instrs = flow.blocks.flatMap(b => b.instrs);
    // Its variables would stay as long as this frame.
    if (instrs.some(isHold)) return false;
    const callsTracer = (i: RegInstr) =>
      i.op === "call" &&
      i.x.known &&
      this.around.otherFunction(i.x.known.id)?.blocks.some(b => b.instrs.some(makesTrace));
    const needsCall = (i: RegInstr) =>
      given === undefined
        ? /^(rest|many|count|target)$/.test(i.op)
        : i.op === "rest" || ((i.op === "many" || i.op === "count") && (i.x || given > 4));
    return !instrs.some(i => needsCall(i) || makesTrace(i) || callsTracer(i)) && instrs.some(i => i.op === "ret");
  }
  /** That of the result of the current instruction. */
  get #taker(): Taker {
    const [{ flow, call }, { dst }] = [this.#body, this.#instr];
    return {
      accepts: use => isOnlyUsed(flow, dst, use, this.around.otherFunction, call?.taker.accepts),
      scalars: this.#body.result,
    };
  }
  #inline(
    flow: Flow,
    operands: Value[],
    count = this.#count,
    taker = this.#taker,
    target = UNDEFINED,
    generator?: InlinedGenerator,
    entry = flow.blocks[0],
  ): Value {
    const blocks = generator ? (reversePostorder(entry) as Block[]) : flow.blocks;
    const saved = [this.#body, this.#block, this.#instr, this.#isHot, this.#outerFrames, this.#builtinFrame] as const;
    const type = flow.blocks
      .map(b => b.instrs.at(-1)!)
      .reduce((all, i) => (i.op === "ret" ? all | (flow.types[i.args[0]] || ANY) : all), generator ? ANY : 0);
    const call = {
      outer: this.#body,
      operands,
      handler: this.#handler,
      done: this.#nextBlock++,
      result: this.#nextVariable++,
      rep: this.#repOf(type),
      taker,
      target,
      isInLoop: this.#isInLoop,
      grade: this.#grade,
      floor: this.#innerFloor,
      account: this.#accountOf(count),
    };
    [this.#outerFrames, this.#builtinFrame] = [this.#frames, []];
    const [site, depth] = [this.#owned!, this.#depthOf(idOf(flow.lowering.fn))];
    const owner: Body["owner"] = depth
      ? {
          // A callback runs many times.
          site:
            site.maker === this.#instr.op && this.#fitsFrame(site, this.#block)
              ? { ...site, home: "frame", mayGoRound: this.#mayGoRound }
              : site,
          takes: this.#body.storage!.takers.has(this.#instr),
          planned: site,
        }
      : undefined;
    const body: Body = (this.#body = { ...this.#bodyOf(flow, count), call, owner, generator });
    this.#planStorage(blocks, depth);
    this.#planAppends();
    this.#planScalars(blocks);
    this.#line(`Jump ${this.#label(entry)}`);
    // A generator enters its loops in the middle, so the only way to a block may come from a later one.
    for (let [left, before] = [blocks, Infinity]; left.length < before;) {
      before = left.length;
      left = left.filter(b => {
        const isEmitted = this.#emitBlock(b);
        body.fixed ??= new Map([...body.values].filter(([r]) => !b.handler && flow.sets[r] === 1));
        return !isEmitted;
      });
    }
    this.#endStorage();
    [this.#body, this.#block, this.#instr, this.#isHot, this.#outerFrames, this.#builtinFrame] = saved;
    this.#line(`Block ${call.done}`);
    return { type, rep: call.rep, line: this.#line(`Get ${KINDS[call.rep]} ${call.result}`) };
  }
  /** Returns the operands for the arguments. The callee ignores a fifth one, which tells the back end that the list is still needed. */
  #announce(args: Value[], target?: Value): Operand[] {
    const list = args.length > 4 ? this.#list(args) : undefined;
    if (list !== undefined) this.#store(list, this.#state("arguments"), 0, CONTENTS);
    const count = this.#int(args.length);
    const call = target
      ? this.#op("Add", this.#op("Shl", this.#as(target, "V"), this.#word(RUNTIME.TARGET_SHIFT)), count)
      : count;
    this.#store(call, this.#state("call"), 0, CONTENTS);
    return list === 2 ? [...padded(args), list] : padded(args);
  }
  /** For a call, `second` is "this". For "new", it is the target. */
  #callAny(op: string, f: Value, second: Value, args: Value[]) {
    if (args.length > 4) return this.#stub(op, f, second, ...this.#announce(args));
    return this.#stub(op + args.length, f, second, ...args);
  }
  /**
   * As any cycle, a ring of tail calls has one of a function that is no earlier in the source.
   * That may be a closure in the frame of its caller, which has to stay. So the way back from that counts too.
   */
  #mayCloseRing(id: number) {
    if (this.flow.proofs?.of.cannotRecurse || !areTailCalls(this.#frames)) return false;
    if (id < FIRST_FUNCTION) return !id || id === STUBS.get("function_call")!.id;
    const callee = this.around.sourceOf(id);
    return !!callee?.makesTailCalls && positionOfId(id) + callee.size >= positionOfId(parseInt(this.#id));
  }
  /** Calls a function with no more than it looks at. Without an id, it may be any. */
  #enter(id: number, f: Value, self: Value, args: Value[], known?: Callee) {
    const started = this.#enterGenerator(id, [f, self, ...args]);
    if (started) return started;
    if (!this.#mayCloseRing(id)) return this.#enterDirectly(id, f, self, args, known);
    const directly = () => {
      this.#isShallow = !this.around.stops;
      const result = this.#enterDirectly(id, f, self, args, known);
      return ((this.#isShallow = false), result);
    };
    const key = this.#unreadMethods.get(this.#instr);
    return this.#unlessDeep(directly, () => {
      // A closure on the stack would keep the frame.
      const free = args.map((v): Value => (v.lent ? { type: v.type, rep: "V", line: this.#stub("escaped", v) } : v));
      return this.#callAny("call", key ? { type: ANY, rep: "V", line: this.#stub("get", self, key) } : f, self, free);
    });
  }
  #unlessDeep(usually: () => Line, otherwise: () => Line): Line {
    const quickly = (need: Need) => {
      need(this.#not(this.#op("Below", this.#line("Frame"), this.#int(DEEP))));
      return usually();
    };
    return this.#either("i", quickly, otherwise);
  }
  #enterDirectly(id: number, f: Value, self: Value, args: Value[], known?: Callee) {
    if (id >= FIRST_FUNCTION && this.#isWarm) known ??= this.around.sourceOf(id)?.callee;
    const address = id ? [] : [this.#field(this.#field(this.#as(f, "V"), 20), INFO.direct)];
    const given = known && known.params >= 0 ? padded(args, known.params) : this.#announce(args);
    // See #callFunction.
    const source = id >= FIRST_FUNCTION && known && !known.usesThis ? this.around.sourceOf(id) : undefined;
    const testsThis = source?.takesThis && source.makesTailCalls;
    return this.#invoke(id >= FIRST_FUNCTION ? this.#variantOf(id) : id, [
      ...address,
      known && f.line === undefined ? "-" : f,
      !known || known.usesThis || testsThis ? self : "-",
      ...given,
    ]);
  }
  #call(i: RegInstr): Value {
    const [self, ...args] = i.args.slice(1).map(r => this.#value(r));
    // Nothing has run since a read that is left to the call.
    if (i.guards?.receiver && !this.#method && !this.#body.methods.get(i.args[0])?.isLeft)
      this.#guard(self, i.guards.receiver);
    const method = this.#body.methods.get(i.args[0]);
    if (method)
      return this.#made(
        method.isGuess ? this.#callWalk(method.key.constant, self, args) : this.#callSealed(i, self, args),
      );
    if (this.#method) {
      const key = this.#value(this.#method.args[1]);
      const facts = this.#reaches(WARM) && this.#factsOf(this.#method, nameIn(key)!);
      this.#method = undefined;
      const slowly = () => this.#stub(`invoke${args.length}`, key, self, ...args);
      if (!facts || (facts.claims! & CLAIMS_ABOVE) !== CLAIMS_METHOD) return this.#made(slowly());
      const quickly = (need: Need) =>
        this.#callInherited(this.#inherited(self, nameIn(key)!, facts, need), facts, self, args, need);
      const enrolling = () =>
        this.#stub(`invoke_unlisted${args.length}`, this.#address(`R${facts.roster}`), self, ...args);
      return this.#made(this.#either("i", quickly, facts.roster ? enrolling : slowly));
    }
    const f = this.#value(i.args[0]);
    const second = i.op === "new" && !i.x.hasTarget ? f : self;
    if (i.x.spread) return this.#made(this.#stub("apply", f, second, args[0], this.#int(+(i.op === "new"))));
    if (i.x.isCounted && typeof args[4].constant === "number" && args[4].constant + i.x.more <= 4)
      return this.#made(this.#callUnknown(f, self, args.slice(0, args[4].constant + i.x.more)));
    if (i.x.isCounted) {
      this.#store(this.#op("Add", this.#as(args[4], "I"), this.#int(i.x.more)), this.#state("call"), 0);
      return this.#made(this.#stub("call", f, self, ...args.slice(0, 4)));
    }
    const slowly = () => this.#callAny(i.op, f, second, args);
    const callee = f.known ?? this.flow.proofs?.known[i.args[0]];
    const only = !i.x.known && !f.lent && !this.around.records && onlyFunction(callee);
    const source = typeof only === "number" && this.around.sourceOf(only);
    if (
      source &&
      (i.op === "new" ? source.classNode : source.callee) &&
      (this.#count || callee!.may === MAY.function)
    ) {
      if (callee!.may !== MAY.function) this.#refuse(this.#not(this.#isReference(f)), i.op + 0, f);
      if (i.op === "new") return this.#made(this.#new(only, f, second, args));
      const flow = this.#inlinable(only, args.length);
      return flow
        ? this.#inline(flow, [f, self, ...args])
        : this.#made(this.#enter(only, f, self, args, source.callee));
    }
    const known: number | undefined =
      i.x.known?.id ??
      f.lent ??
      (i.op === "call" &&
      f.constant?.name?.[0] === "f" &&
      this.#isWarm &&
      !this.around.sourceOf(+f.constant.name.slice(1))?.classNode
        ? +f.constant.name.slice(1)
        : undefined);
    if (known) {
      // A copy needs no closure for its callback, and no object for its options.
      const flow =
        this.#count >= HOT && [f, ...args].some(v => v.unmade)
          ? this.#inlinable(known, args.length, this.#count, 2 * MEDIUM, 0.05)
          : this.#inlinable(known, args.length);
      return flow
        ? this.#inline(flow, [f, self, ...args])
        : this.#made(this.#callFunction(known, f, self, args, i.x.known));
    }
    const code = f.constant?.name?.[0] === "p" && f.constant.name.slice(1);
    const helper = SHORTCUTS.get(code);
    if (code === "Boolean" && i.op === "call" && args.length)
      return { type: BOOL, rep: "B", line: this.#truthy(args[0]) };
    if (helper === "is_array" && i.op === "call" && args.length === 1) {
      const subject = this.#watched(i.args[2]);
      const quickly = (need: Need) => this.#intrinsic(code, self, subject, need)!.line;
      const otherwise = () => this.#is(slowly(), 3);
      return { type: BOOL, rep: "B", line: this.#isWarm ? this.#either("w", quickly, otherwise) : otherwise() };
    }
    if (this.#isWarm && i.op === "new" && second === f && helper?.endsWith("_new") && args.length < 2) {
      return this.#made(this.#make(helper, f, UNDEFINED, ...this.#announce(args, f)));
    }
    if (this.around.records && !code) this.#stub("noting_callee", f, this.#int(CALLEE));
    // Only a stretch has a use for that.
    if (this.around.records && i.op === "call" && i.node.callee?.property?.name === "call")
      this.#stub("noting_callee", second, this.#int(FORWARDED));
    const facts = code ? undefined : this.#factsOf(i, CALLEE);
    if (!this.#isWarm) return this.#made(slowly());
    if (i.op === "new") {
      const expected = facts?.callee! >= FIRST_FUNCTION ? this.around.sourceOf(facts!.callee!) : undefined;
      if (!expected?.classNode && !expected?.takesThis) return this.#made(slowly());
      const quickly = (need: Need) => {
        const callee = this.#needGuess(f, facts!, need);
        return this.#new(facts!.callee!, callee, second === f ? { ...callee, type: OBJECT } : second, args);
      };
      return this.#made(this.#either("i", quickly, slowly));
    }
    const math = code || (facts?.callee ? BUILTINS.get(facts.callee)?.[0] : formulaNamed(i.node.callee));
    const compute = math && formulaOf(this.#writer, math, args);
    if (compute) {
      if (/^Math\.(min|max|abs)$/.test(math)) args.forEach((v, n) => (args[n] = this.#operand(i, n + 2, v)));
      const isIt = () => this.#op("Equal", this.#as(f, "V"), this.#address(`p${math}`));
      return this.#made(this.#either("i", need => (code || need(isIt()), compute(need)), slowly));
    }
    if (helper) {
      const lends =
        helper === "keys" &&
        this.flow.lowering.part.sealed &&
        isOnlyUsed(this.flow, i.dst, readsList, this.around.otherFunction);
      const shortly = () => this.#enter(STUBS.get(this.#maker(lends ? "lend_keys" : helper))!.id, f, self, args);
      const quickly = this.#shortcut(helper, args);
      return this.#made(quickly ? this.#either("i", quickly, shortly) : shortly());
    }
    const name = i.node.callee?.property?.name;
    const guess = facts ?? this.#expecting(this.#member(name)[1]);
    return this.#made(this.#callAsGuessed(f, self, args, guess, name));
  }
  #new(id: number, f: Value, target: Value, args: Value[]): Line {
    const { classNode, callee } = this.around.sourceOf(id)!;
    const self: Value = classNode ? UNDEFINED : { type: OBJECT, rep: "V", line: this.#instance(target, this.#int(0)) };
    if (!classNode) this.claims?.types.set(self.line!, OBJECT);
    const flow = this.#inlinable(id, args.length);
    const run = () =>
      callee && callee.params >= 0
        ? this.#enterDirectly(id, f, self, args, callee)
        : this.#invoke(this.#variantOf(id), [f, self, ...this.#announce(args, target)]);
    const result: Value = flow
      ? this.#inline(flow, [f, self, ...args], this.#count, this.#taker, target)
      : { type: ANY, rep: "V", line: run() };
    // It may have loaded "this" from a cell, to which only "super()" stores.
    if (classNode && flow && result.line && result.type & OBJECT)
      this.claims?.known.push({
        line: result.line,
        known: { ...UNKNOWN, may: MAY.object | MAY.function },
        from: this.lines.length,
      });
    if (classNode) return this.#as(result, "V");
    if (!(result.type & OBJECT)) return self.line!;
    const other = () =>
      this.#choose(
        "i",
        this.#isKind(result, "%object"),
        () => result.line,
        () => self.line,
      );
    return this.#either("i", need => (need(this.#is(result.line!, 0)), self.line), other);
  }
  #callUnknown(f: Value, self: Value, args: Value[]) {
    const slowly = () => this.#callAny("call", f, self, args);
    const quickly = (need: Need) => (
      this.#needReference(f, need, [TAG.function, TAG.function]),
      this.#enter(0, f, self, args)
    );
    return this.#isHot ? this.#either("i", quickly, slowly) : slowly();
  }
  /** "name" is that of the method, if it is one. */
  #callAsGuessed(f: Value, self: Value, args: Value[], guess?: Facts, name = ""): Line {
    const directly = (stub?: string) => this.#enter(STUBS.get(this.#maker(stub!))!.id, f, self, args);
    const id = guess?.callee ?? STUBS.get(USUAL_CALLEES.get(name)?.[0] ?? ACCESSORS.get(name)!)?.id ?? 0;
    const builtin = BUILTINS.get(id)?.find(code => code.endsWith(`.${name}`)) ?? BUILTINS.get(id)?.[0];
    if (!builtin && id < FIRST_FUNCTION) return this.#callUnknown(f, self, args);

    const guessed = (need: Need) => {
      if (!builtin) {
        const [callee, flow] = [this.#needGuess(f, guess!, need), this.#inlinable(id, args.length)];
        return flow
          ? this.#as(this.#inline(flow, [callee, self, ...args]), "V")
          : this.#callFunction(id, callee, self, args);
      }
      need(this.#op("Equal", this.#as(f, "V"), this.#address(`p${builtin}`)));
      const quickly =
        (this.#isHot && accessOf(this.#writer, SHORTCUTS.get(builtin)!, self, args)) ||
        this.#shortcut(SHORTCUTS.get(builtin)!, args);
      if (quickly) return this.#either("i", quickly, () => directly(SHORTCUTS.get(builtin)));
      const onList = this.#onList(builtin, self, args) ?? this.#onText(builtin, self, args);
      if (onList) return this.#either("i", onList, () => directly(SHORTCUTS.get(builtin)));
      const result = this.#isHot && args.length === 1 && this.#intrinsic(builtin, self, args[0], need);

      return result ? this.#as(result, "V") : directly(SHORTCUTS.get(builtin));
    };
    return this.#either("i", guessed, () => this.#callAny("call", f, self, args));
  }
  /** As `#needCallee`, where the code of that function is going to run. */
  #needGuess(f: Value, guess: Facts, need: Need) {
    const callee = this.#needCallee(f, guess, need);
    return (this.claims?.guesses.push([this.lines.length, this.#as(f, "V"), guess.callee!]), callee);
  }
  /** Returns the value as it is then known. */
  #needCallee(f: Value, { callee, kinds }: Facts, need: Need): Value {
    if (kinds & FINDS_CLOSURE) {
      this.#needReference(f, need, [TAG.function, TAG.function]);
      return (need(this.#hasWord(this.#as(f, "V"), 20, this.#address(`i${callee}`))), f);
    }
    need(this.#op("Equal", this.#as(f, "V"), this.#address(`f${callee}`)));
    return { type: OBJECT, rep: "V", constant: new Link(`f${callee}`) };
  }
  /** The common case of a function that has no receiver. */
  #shortcut(name: string, args: Value[]): ((need: Need) => Line) | undefined {
    const [a, b] = args;
    const same = () => this.#op("Equal", this.#as(a, "V"), this.#as(b, "V"));
    if (name === "to_object" && args.length === 1)
      return need => (this.#needReference(a, need, TAGS["%object"]), this.#as(a, "V"));
    if (name === "from_code" && args.length === 1 && a.type & NUMBER && this.#isHot)
      return need => {
        if (!within(a.type, NUMBER)) need(this.#isNumber(a));
        return this.#letter(this.#op("ZExt32", this.#bitsOf(a, need)), need);
      };
    if (name === "same_value" && args.length === 2) return need => (need(same()), this.#int(3));
  }
  #intrinsic(builtin: string, self: Value, a: Value, need: (condition: Line) => void): Value | undefined {
    if (builtin === "Array.isArray") {
      const o = this.#as(a, "V");
      const known = (line: Line): Value => ({ type: BOOL, rep: "B", line });
      if (seems(a, SEEN.list)) return (this.#needReference(a, need, [TAG.array, TAG.array]), known(this.#word(1)));
      if (seems(a, ~SEEN.reference)) return (need(this.#not(this.#isReference(a))), known(this.#word(0)));
      const isNoProxy = () =>
        this.#not(this.#op("BitAnd", this.#load(this.#pointer("Cell", o, 4), 0, "w"), this.#word(EXOTIC)));
      const ofOther = () => {
        const isRecord = this.#hasTag(o, [TAG.object, TAG.object + 1]);
        if (seems(a, ~SEEN.record)) need(this.#not(isRecord));
        else
          this.#choose(
            "v",
            isRecord,
            () => need(isNoProxy()),
            () => {},
          );
        return this.#word(0);
      };
      return known(this.#and(this.#isReference(a), () => this.#or(this.#hasTag(o, [TAG.array, TAG.array]), ofOther)));
    }
    if (SHORTCUTS.get(builtin) !== "code_at") return;
    this.#needReference(self, need, TAGS.string);
    const text = this.#as(self, "V");
    const n = this.#index(text, a, need);
    const at = this.#op("Add", n, this.#characters(text, need));
    const isWide = this.#op("BitAnd", this.#loadFixed(text, 12), this.#word(1));
    const narrow = () => this.#placed(PLACE.fixed, this.#line(`Load8Z ${at} 0 0`));
    const wide = () => this.#placed(PLACE.fixed, this.#line(`Load16Z ${this.#op("Add", at, n)} 0 0`));
    const code = this.#choose("w", this.#not(isWide), narrow, wide, 0.8);
    if (builtin.endsWith("codePointAt")) need(this.#op("Below", code, this.#word(0xd800)));
    return { type: INT, rep: "I", line: this.#op("ZExt32", code) };
  }
  #calleeOfSpread(list: RegInstr, { op, args }: RegInstr) {
    return op === "call" && args[2] === list.dst ? args.slice(0, 2).map(r => this.#value(r)) : [UNDEFINED, UNDEFINED];
  }
  #needPlainList(v: Value, need: Need) {
    this.#needReference(v, need, [TAG.array, TAG.array]);
    need(
      this.#op(
        "Equal",
        this.#loadFixed(this.#as(v, "V"), 16, "i"),
        this.#loadFixed(this.#state("plain_layout"), 0, "i"),
      ),
    );
  }
  #runtime(name: string, args: Value[]): Line {
    if (/^(cell|record)$/.test(name)) {
      const values = name === "cell" ? args : padded([], args[0].constant);
      return this.#framedUnlessDeep(() => this.#made(this.#inFrame(name, values) ?? this.#make(name, ...args))).line!;
    }
    if (name === "instance" && this.#takesCells && this.#maker(name) === name)
      return this.#instance(args[0], ...args.slice(1));
    const stub = (name === "append" || name === "iterate") && this.#fuses ? "sealed_" + name : name;
    const [[a, b], slowly] = [args, () => this.#make(stub, ...args)];
    if (isPlainList(a?.known) && (name === "iterate" || name === "close")) return this.#as(a, "V");
    if (!this.#isWarm || !/^(iterate|taken?|close)$/.test(name)) return slowly();
    // With nothing to go by, it is taken for an array.
    const isGuess = !this.#profile && !a.seen && a.type & OBJECT;
    if (!isGuess && !seems(a, SEEN.list)) return slowly();
    const quickly = (need: Need) => {
      const list = this.#as(a, "V");
      if (name === "iterate" || name === "take") return (this.#needPlainList(a, need), list);
      need(this.#hasTag(list, [TAG.array, TAG.array]));
      if (name === "close") return list;
      need(this.#op("Below", this.#as(b, "V"), this.#field(list, 4)));
      return this.#element(list, this.#as(b, "V"), need);
    };
    return this.#either("i", quickly, slowly);
  }
  #object(i: RegInstr, values: Value[]) {
    for (const key of i.x.keys.flat()) this.#link(linkOf(key));
    const room = Math.min(i.x.room ?? values.length, 96);
    return this.#packLiteral(i, values, () =>
      this.#construct("object", values, [this.#address(`o${JSON.stringify(i.x.keys)}`)], room),
    );
  }
  #construct(name: string, values: Value[], first: Operand[] = [], room = values.length): Value {
    const make = () => this.#constructAsPlanned(name, values, first, room);
    return name in FRAMED ? this.#framedUnlessDeep(make) : make();
  }
  #constructAsPlanned(name: string, values: Value[], first: Operand[], room: number): Value {
    const { op, x } = this.#instr;
    const waits =
      op === "object" &&
      this.#owned &&
      this.flow.lowering.part.sealed &&
      x.keys.every((key: unknown) => typeof key === "string") &&
      this.#isOnlyRead();
    let unmade: Value["unmade"];
    const framed = this.#inFrame(name, values, first[0] as Line, room, fill =>
      waits ? (unmade = { parts: values, fill, keys: x.keys }) : fill(),
    );
    if (framed) return { ...this.#made(framed), unmade };
    const slowly = () => this.#constructByCall(name, values, first, room);
    // The runtime chooses the room of an empty object.
    const isPlain = /^(object|array|closure)$/.test(name) && (values.length ? room <= values.length : name === "array");
    if (!isPlain || values.length > MAX_TAKEN || !this.#takesCells || this.#owned) return slowly();
    const quickly = (need: Need) => {
      const room = values.length || 4;
      const words = values.map(v => this.#as(v, "V"));
      const cell = this.#takeCell(FRAMED[name] + 8 * room, need);
      if (name === "object") {
        const layout = this.#layoutOf(first[0] as Line, this.#address("pObject.prototype"));
        this.#beginObject(cell, layout, this.#word(room));
      } else if (name === "array") {
        (this.#put(this.#word(TAG.array), cell, 0), this.#put(this.#word(values.length), cell, 4));
        this.#put(this.#op("Add", cell, this.#int(FRAMED.array)), cell, 8, "Data");
        this.#put(this.#word(room << 2), cell, 12);
        this.#put(this.#layoutOf(this.#address("o[]"), this.#address("pArray.prototype")), cell, 16);
        this.#put(this.#int(0), cell, 24);
      } else {
        const kind = this.#op("ZExt32", this.#loadFixed(first[0] as Line, INFO.kind));
        (this.#put(this.#word(TAG.function), cell, 0), this.#put(this.#loadFixed(kind, KIND.shape, "i"), cell, 4));
        this.#put(this.#op("ZExt32", this.#loadFixed(kind, KIND.slots)), cell, 12);
        this.#put(this.#op("Trunc", first[0] as Line), cell, 20);
      }
      words.forEach((word, n) => this.#put(word, cell, FRAMED[name] + 8 * n));
      return cell;
    };
    return this.#made(this.#either("i", quickly, () => slowly().line));
  }
  /** Whether new objects are worth the code of cells.ts here. */
  get #takesCells() {
    const { records, without } = this.around;
    if (this.#rarely || records || CENSUS || without.includes("cells")) return false;
    // Each program would pay for that with 130 KB.
    if (this.flow.lowering.part.isSystem) return false;
    if (this.#profile) return this.#count >= HOT;
    // A large program has thousands of such places, and most of them hardly run.
    const isLikely = this.around.isAllBusy ? this.#repeats : this.#isInLoop && this.#isBusy(this.#block);
    return this.#isHot && (!!this.#stretch || isLikely);
  }
  get #allocator(): Allocator {
    const place = this.#places.ofKey("%heap");
    return {
      ...this.#writer,
      select: (...operands) => this.#line(`Select ${operands.join(" ")}`),
      loadOwn: (base, offset, kind) => this.#ofAllocator(() => this.#placed(place, this.#load(base, offset, kind))),
      storeOwn: (value, base, offset) => this.#ofAllocator(() => this.#store(value, base, offset, CONTENTS, place)),
    };
  }
  #ofAllocator<T>(write: () => T) {
    const [from, result] = [this.lines.length, write()];
    for (let n = from; n < this.lines.length; n++) this.claims?.allocator.add(n);
    return result;
  }
  /** The caller fills so many bytes of it. */
  #takeCell(size: number, need: Need, bin = this.#int(binOf(Math.max(size, 16)))) {
    const cell = takeCell(this.#allocator, bin, need);
    return (this.claims?.cells.set(cell, size), this.claims?.types.set(cell, OBJECT), cell);
  }
  /** Into a cell that has just been taken. That changes nothing that has been loaded before. */
  #put(value: Line, cell: Line, offset: number, form: Form | "" = "") {
    this.#placed(this.#places.ofKey("%new"), this.#line(`Store${form} ${value} ${cell} ${offset} ${CONTENTS}`));
  }
  #layoutOf(shape: Line, proto: Line) {
    return this.#op("BitOr", shape, this.#op("Shl", proto, this.#word(32)));
  }
  /** As "object_at" of parts.h. */
  #beginObject(cell: Line, layout: Line, room: Line) {
    (this.#put(this.#word(TAG.object), cell, 0), this.#put(layout, cell, 4));
    this.#put(this.#op("Add", cell, this.#int(FRAMED.object)), cell, 12, "Slots");
    this.#put(this.#op("Add", room, room), cell, 16);
  }
  /** As "new_instance" of parts.h. Only a class makes its instance by itself, and its prototype cannot be replaced. */
  #instance(target: Value, ...fields: Operand[]): Line {
    const slowly = () => this.#stub("instance", target, ...fields);
    if (!this.#takesCells) return slowly();
    const [f, shape] = [this.#as(target, "V"), this.#nextVariable++];
    const quickly = (need: Need) => {
      const mold = this.#needMold(f, need);
      const cell = this.#takeCell(FRAMED.object, need, mold.bin);
      const layout = mold.layout();
      this.#line(`Set ${this.#op("Trunc", layout)} ${shape}`);
      return (mold.use(), this.#beginObject(cell, layout, mold.room), cell);
    };
    const made = this.#either("i", quickly, () => {
      const made = slowly();
      this.claims?.types.set(made, OBJECT);
      return (this.#line(`Set ${this.#load(made, 4, "w")} ${shape}`), made);
    });
    return ((this.#newborn = new Newborn(made, shape)), made);
  }
  #needMold(f: Line, need: Need) {
    const isOfClass = this.#instr.op === "runtime" && this.flow.lowering.fn.classNode;
    // As "own_prototype". Only a function has a mold, and neither an accessor nor a lazy value passes for its prototype.
    const needPrototype = (proto: Line) => {
      const shape = this.#pointer("Cell", f, 4);
      need(this.#op("Below", this.#word(2), this.#load(shape, 4, "w")));
      const property = this.#load(this.#pointer("Cell", shape, 12), 16, "w");
      need(this.#op("Equal", property, this.#op("Trunc", this.#address(linkOf("prototype")))));
      need(this.#op("Equal", this.#load(this.#pointer("Slots", f, 12), 16), proto));
    };
    return needMold(
      this.#allocator,
      f,
      need,
      isOfClass ? undefined : proto => this.#ofAllocator(() => needPrototype(proto)),
    );
  }
  #constructByCall(name: string, values: Value[], first: Operand[], room: number): Value {
    if (values.length <= 4 && room <= (values.length || 4))
      return this.#made(this.#make(name + values.length, ...first, ...values));
    const isOnHeap = !this.#body.storage?.takers.has(this.#instr);
    if (this.#count && isOnHeap && values.length <= 4)
      return this.#made(this.#stub("roomy_object", ...first, this.#int(Math.max(room, 4)), ...values));
    if (this.#isWarm && isOnHeap && room === values.length && STUBS.has(name + room)) {
      const rest = room > 5 ? this.#list(values.slice(4)) : values[4];
      return this.#made(this.#stub(name + room, ...first, ...values.slice(0, 4), rest));
    }
    return this.#made(
      this.#make(
        name,
        ...first,
        this.#int(values.length),
        this.#list(values),
        name === "object" ? this.#int(room) : "-",
      ),
    );
  }

  /** The last target has all the states from its own on. */
  #dispatch(state: Line, targets: Block[], first: number): undefined {
    if (targets.length === 1) return void this.#line(`Jump ${this.#label(targets[0])}`);
    const [low, high] = [this.#nextBlock++, this.#nextBlock++];
    // Each side gets half of what the profile has counted.
    let all = 0;
    const sums = targets.map(b => (all += (this.#body.totals?.[b.id] ?? 0) + 1 / 64));
    let half = 1;
    while (half + 1 < targets.length && sums[half] + sums[half - 1] < all) half++;
    const [isLow, share] = [this.#op("Below", state, this.#word(first + half)), sums[half - 1] / all];

    this.#branch(
      isLow,
      [low, high],
      [share, 1 - share].map(part => Math.max(part, 0.01)),
    );
    this.#line(`Block ${low}`);
    this.#dispatch(state, targets.slice(0, half), first);
    this.#line(`Block ${high}`);
    this.#dispatch(state, targets.slice(half), first + half);
  }

  // Records. See records/index.ts.

  #addresses = new Map<Line, Line>();
  /** Those of the records in the frame. */
  #bare = new Set<Line>();
  /** A record without a header passes for a number. The search of the stack sees through that. */
  #headless(address: Line) {
    const line = this.#op("Add", address, this.#int(BOX));
    return (this.#addresses.set(line, address), this.#made(line));
  }
  #addressOfRecord(v: Value) {
    const line = this.#as(v, "V");
    const address = this.#addresses.get(line) ?? this.#op("BitAnd", line, this.#int(BOX - 1));
    return (this.claims?.records.add(address), address);
  }
  #record(values: Value[]): Value {
    const framed = this.#inFrame("make", values);
    if (framed) return this.#made(framed);
    if (values.length <= 6) return this.#made(this.#make("make" + values.length, ...values));
    return this.#made(this.#make("make", this.#int(values.length), this.#list(values)));
  }
  /** An array that has the fields of one record after those of another. "x" is their number. */
  #ofTable({ op, x }: RegInstr, table: Value, end: Value): Value {
    const list = this.#as(table, "V");
    this.claims?.framed.set(list, TAG.array);
    if (op === "extent") return this.#made(this.#field(list, 4), "I");
    if (op === "add_row") return this.#made(this.#stub(op, list, this.#int(x)), "I");
    const behind = this.#op(
      "Add",
      this.#pointer("Data", list, 8),
      this.#op("Shl", this.#as({ ...end, type: INT }, "I"), this.#word(3)),
    );
    return this.#made(this.#op("Add", behind, this.#int(BOX - 8 * x - 8)));
  }
  /** The first operand is a count of elements, and "x" is that of one row. */
  #ofRows({ op, x }: RegInstr, given: Value, key: Value): Value {
    const length = this.#as({ ...given, type: INT }, "I");
    if (op === "next_row") return this.#made(this.#op("Add", length, this.#int(x)), "I");
    // This is exact for a multiple.
    if (op === "rows")
      return this.#made(
        this.#op("ZShr", this.#op("Mul", length, this.#int(Math.ceil(2 ** 32 / x))), this.#word(32)),
        "I",
      );
    if (op === "has_row")
      return this.#made(this.#op("Mul", this.#op("ZExt32", this.#op("Below", this.#int(0), length)), this.#int(3)));
    const slowly = () => this.#stub("row", length, key, this.#int(x));
    if (!this.#isWarm || !(key.type & NUMBER)) return this.#made(slowly(), "I");
    const quickly = (need: (condition: Line) => void) => {
      if (!within(key.type, NUMBER)) need(this.#isNumber(key));
      const isInteger = within(key.type, INTEGER);
      const n = isInteger ? this.#as(key, "I") : this.#op("DToI", this.#as(key, "D"));
      if (!isInteger) need(this.#op("Equal", this.#op("IToD", n), this.#as(key, "D")));
      const start = this.#op("Mul", n, this.#int(x));
      for (const line of [n, start]) need(this.#op("Below", line, length));
      return this.#op("Add", start, this.#int(x));
    };
    return this.#made(this.#either("i", quickly, slowly), "I");
  }

  /** What lowering knows of the first operand. */
  #claim({ op, x }: RegInstr, line: Line) {
    if (/^(load|store|poke|lazy)$/.test(op)) this.claims!.records.add(line);
    else if (/^(next|listed|taken|close)$/.test(op === "runtime" ? x : op)) this.claims!.iterators.add(line);
  }
  #frameBytes() {
    return this.#int(
      CAPTURES + 8 * (this.flow.frameSize + boxesOf(this.around.planOf(idOf(this.flow.lowering.fn), 0))),
    );
  }
  #ownerOfBox(slot: number) {
    return this.#op("Add", this.#parameters[0], this.#int(CAPTURES + 8 * (this.flow.frameSize + slot)));
  }
  /** A path that has never run leaves them to the collector if it ends the frame. */
  #dropBoxes({ op }: RegInstr) {
    const bits = this.#body.storage?.drops.get(this.#block.id);
    if (bits && (op === "suspend" || this.#count || !this.#profile))
      this.#stub("drop_boxes", this.#ownerOfBox(0), this.#int(bits));
  }
  /** What stands for an instruction of a loop whose generator is inlined. */
  #aroundGenerator(i: RegInstr, position: number): (() => Value | undefined) | undefined {
    if (i.op === "call") return this.#startGenerator(i, position);
    const starts = i.op === "runtime" && i.x === "iterate";
    const generator = this.#body.generators?.get(starts ? i.dst : i.args[0]);
    if (!generator) return;
    const { flow, count, state, above, kept } = generator;
    const inherits = (what: string) => this.#test(`inherits_${what}`, this.#line(`Get i ${above}`));
    const inline = (need: Need) => {
      need(this.#not(this.#is(this.#line(`Get i ${state}`), IS_MADE)));
      if (starts) return (need(inherits("steps")), this.#as(this.#value(i.args[0]), "V"));
      if (closesSteps(i)) return (need(inherits("return")), this.#int(0));
      const taker = { accepts: () => false };
      return this.#inline(flow, [UNDEFINED, UNDEFINED], count, taker, UNDEFINED, generator, flow.resume).line;
    };
    const really = () => {
      const [steps, ...rest] = i.args.map(r => this.#value(r));
      const suspensions = i.op === "next" ? [] : starts ? [0] : [...kept.keys()].slice(1);
      return this.#stub(i.x, this.#makeGenerator(generator, suspensions, steps), ...rest);
    };
    const isMade = closesSteps(i) && (i.x === "abandon" || hasCleanup(flow));
    // Once it has started, a step has no other way.
    return () => this.#made(isMade ? really() : this.#either("i", inline, really, true, false));
  }
  #startGenerator(i: RegInstr, position: number) {
    const [{ records, without, otherFunction, planOf }, start] = [this.around, this.#block.instrs[position + 1]];
    if (!startsLoop(this.flow, i, start) || records || DOUBTS || without.includes("futures")) return;
    if (this.#body.methods.has(i.args[0]) || this.#block.scan) return;
    const head = this.flow.blocks.find(b => b.instrs.some(i => i.op === "next" && i.args[0] === start.dst))!;
    const account = this.#accountOf(this.#body.counts?.[head.id] ?? 0, head);
    if (this.#inlined[account] >= MAX_INLINED) return;
    const [read, [, member]] = [this.#method, this.#member(i.node.callee?.property?.name)];
    const facts = read ? this.#factsOf(read, nameIn(this.#value(read.args[1]))!) : this.#factsOf(i, CALLEE);
    const id: number = i.x.known?.id ?? (facts ?? this.#expecting(member))?.callee ?? 0;
    if (!this.#heat(head) || !this.#isBusy(head) || id < FIRST_FUNCTION || !this.around.sourceOf(id)) return;
    const flow = (flagsOf(id) & (IS_ASYNC | IS_GENERATOR)) === IS_GENERATOR && otherFunction(id);
    if (!flow || !this.#canCopy(flow) || !canRunInLoop(flow, this.flow.uses[start.dst]) || this.#depthOf(id)) return;
    if (
      planOf(id, 0)
        .sites.values()
        .some(site => site.home === "coroutine")
    )
      return;
    return () => {
      const variable = (rep: Rep = "V", first = 0) => {
        const line = this.#line(`Const ${KINDS[rep]} ${first}`);
        return (this.#line(`Set ${line} ${this.#nextVariable}`), this.#nextVariable++);
      };
      const keep = (r: Reg) => {
        const rep = flow.proofs?.isBoxed[r] ? "V" : this.#repOf(flow.types[r]);
        return { r, type: flow.types[r] || ANY, rep, variable: variable(rep) };
      };
      const [state, above, item] = [variable("I", IS_MADE), variable(), variable()];
      const all = new Map<Reg, ReturnType<typeof keep>>();
      const kept = flow.kept.map(regs => regs.map(r => all.getOrInsertComputed(r, keep)));
      const generator = { flow, call: i, count: this.#count, state, above, item, kept };
      (this.#body.generators ??= new Map()).set(start.dst, generator);
      this.#inlined[account] += this.#costOf(flow)!.size;
      // The solver may have counted on the check of the generator.
      if (!this.#checksStack && makesCalls(flow.blocks) && !flow.proofs?.of.cannotRecurse) this.#checkStack();
      return this.#call(i);
    };
  }
  /** Nothing unless the call starts an inlined generator. */
  #enterGenerator(id: number, operands: Value[]) {
    const generator = this.#body.generators?.values().find(({ call }) => call === this.#instr);
    if (!generator || id !== idOf(generator.flow.lowering.fn)) return;
    return this.#inline(generator.flow, operands, this.#count, { accepts: () => false }, UNDEFINED, generator).line;
  }
  /** Gives "steps" unless it is at one of those suspensions. */
  #makeGenerator(generator: InlinedGenerator, [n, ...others]: number[], steps: Value): Line {
    if (n === undefined) return this.#as(steps, "V");
    const { flow, state, above, kept } = generator;
    const make = () => {
      const frame = this.#stub("blank_frame", this.#address(`i${idOf(flow.lowering.fn) + RESUME}`));
      this.claims?.records.add(frame);
      this.#store(this.#int(n), frame, CAPTURES);
      for (const { r, type, rep, variable } of kept[n]) {
        const line = this.#line(`Get ${KINDS[rep]} ${variable}`);
        this.claims?.kept.add(line);
        const v = { type, rep, line: rep === "V" ? this.#inSlot(type, line) : line };
        this.#store(this.#forSlot(r, v, flow), frame, flow.slots.get(r)!, CONTENTS);
      }
      this.#line(`Set ${this.#int(IS_MADE)} ${state}`);
      return this.#stub("new_generator", "-", "-", frame, this.#line(`Get i ${above}`));
    };
    const isThere = this.#is(this.#line(`Get i ${state}`), n);
    return this.#choose("i", isThere, make, () => this.#makeGenerator(generator, others, steps));
  }
  /** What stands for an instruction that uses the frame of an inlined generator. */
  #inGenerator(i: RegInstr): (() => Value | undefined) | undefined {
    const { generator, call, flow } = this.#body;
    if (!generator) return;
    const { state, above, item, kept } = generator;
    const set = (variable: number, r: Reg, rep: Rep = "V") =>
      void this.#line(`Set ${this.#as(this.#value(r), rep)} ${variable}`);
    const suspend = (n: number) => {
      for (const { r, rep, variable } of kept[n]) set(variable, r, rep);
      // The others are live too, since the next step may seem to go on from any suspension.
      for (const { type, variable } of new Set(kept.flat()).difference(new Set(kept[n])))
        if (type & (STRING | OBJECT | BIGINT)) this.#line(`Set ${this.#int(0)} ${variable}`);
      this.#line(`Set ${this.#int(n)} ${state}`);
    };
    const resume = (regs: (typeof kept)[0], n: number) => {
      const other = n + 1 < kept.length && this.#nextBlock++;
      if (other) {
        const isThere = this.#is(this.#line(`Get i ${state}`), n);
        this.lines.push(`Branch ${isThere} ${this.#nextBlock} ${other}`, `Block ${this.#nextBlock++}`);
      }
      for (const { r, type, rep, variable } of regs) {
        const line = this.#line(`Get ${KINDS[rep]} ${variable}`);
        if (rep === "V") this.claims?.types.set(line, type);
        this.claims?.kept.add(line);
        this.#line(`Set ${line} ${this.#variable(r)}`);
      }
      this.#line(`Jump ${this.#label(flow.resume!.succs[n + 1])}`);
      if (other) this.#line(`Block ${other}`);
    };
    const give = (line: Line) => void this.lines.push(`Set ${line} ${call!.result}`, `Jump ${call!.done}`);
    const isStart = this.#block.instrs[0].op === "frame";
    switch (i.op) {
      case "frame":
        // Some object has to stand for the frame and for the generator.
        return () => (suspend(0), this.#made(this.#address("pObject.prototype")));
      case "call":
        return isStart ? () => (set(above, i.args[3]), this.#value(i.args[2])) : undefined;
      case "resume":
        return () => void kept.forEach(resume);
      case "store":
        return i.args[0] === flow.lowering.frame ? () => set(item, i.args[1]) : undefined;
      case "forget":
        return () => undefined;
      case "suspend":
        return () => (suspend(i.x), give(this.#line(`Get i ${item}`)));
      case "ret":
        return isStart ? undefined : () => give(this.#int(4));
    }
  }
  /** Returns nothing if the instruction is still to be emitted as usual. */
  #ofCoroutine(i: RegInstr, position: number): Value | undefined {
    const [flow, instrs, frame] = [this.flow, this.#block.instrs, this.#parameters[0]];
    if (this.#body.slots && (i.op === "ret" || i.op === "suspend")) this.#dropBoxes(i);
    if (i.op === "ret" && this.#body.slots && flagsOf(idOf(flow.lowering.fn)) & IS_ASYNC)
      this.#stub("drop_frame", frame, this.#frameBytes());
    if (i.op === "br" && instrs.length > 2 && isDelegatedStep(flow, instrs.at(-3)!) && this.#isWarm) {
      const goesOn = this.#is(this.#as(this.#value(i.args[0]), "V"), 2);
      this.lines.push(
        `Branch ${goesOn} ${this.#label(this.#block.succs[1])} ${this.#nextBlock}`,
        `Block ${this.#nextBlock++}`,
      );
    }
    if (i.op === "runtime" && i.x === "go_on") {
      const name = flow.constants[i.args[3]]!.x ? "go_on_to_yield" : "go_on";
      return this.#made(this.#stub(name, ...i.args.slice(0, 3).map(r => this.#value(r))));
    }
    if (i.op !== "call" && (i.op !== "runtime" || i.x !== "iterate")) return;
    const [before, next] = [position ? instrs[position - 1] : undefined, instrs[position + 1]];
    const stub = i.op === "call" && FOR_SINKS.get(flow.constants[i.args[0]]?.x?.name);
    if (stub) return this.#made(this.#stub(stub, ...i.args.slice(2).map(r => this.#value(r))));
    const step = i.op === "call" && BARE_STEPS.get(flow.constants[i.args[0]]?.x?.name);
    if (step) {
      const [f, , ...args] = this.#operands(i);
      const { records, without } = this.around;
      const relays = step === "delegate_step" && !records && !without.includes("futures");
      return this.#made(relays ? this.#stub("relay_step", f, frame, ...args) : this.#stub(step, f, "-", ...args));
    }
    if (before?.op === "frame" && i.args[0] === before.dst)
      return this.#made(this.#invoke(idOf(flow.lowering.fn) + RESUME, [this.#value(before.dst)]));
    // Doubts know an object by its address.
    if (this.around.without.includes("futures") || DOUBTS) return;
    if (i.op !== "call")
      return isIteratedAtOnce(flow, before, i)
        ? this.#made(this.#stub("iterate_own", this.#value(i.args[0])))
        : undefined;
    if (!this.#body.slots) return;
    if (isDelegatedTo(flow, i, next, instrs[position + 2])) {
      const generator = this.#operation(i, position)!;
      return (this.#stub("own_generator", generator), generator);
    }
    // These have no callee yet, or may throw before they reach it.
    if (this.#method || this.#body.methods.has(i.args[0]) || i.x.spread || !isAwaitedAtOnce(flow, i, next)) return;
    const [variant, { sealed }] = [variantOf(i), flow.lowering.part];
    const bits = (next.x === "await_step" ? TAKES_ITEM : 0) | (sealed ? 0 : IS_UNSEALED);
    // Any other callee may turn out to be no function, which would leave the offer standing.
    if (variant === IS_ASYNC && sealed && i.x.known) this.#store(frame, this.#state("waiter"), 0, CONTENTS);
    else if (variant === IS_ASYNC || variant === undefined)
      this.#stub("offer_frame", this.#value(i.args[0]), this.#op("Add", frame, this.#int(bits)));
  }
  #operation(i: RegInstr, position: number): Value | undefined {
    if (i.op === "call") return this.#call(i);
    if (i.op === "new") return this.#packInstance(i, this.#call(i));
    const args = this.#operands(i);
    let [a, b, c] = [args[0], args[1], args[2]];
    if (this.claims && a?.line) this.#claim(i, a.line);
    const { succs, instrs, id } = this.#block;
    const [parameters, call, counts] = [this.#parameters, this.#body.call, this.#body.totals];
    switch (i.op) {
      case "const":
      case "word":
        return this.#constant(i);
      case "mov": {
        const [from, other] = this.#block.preds;
        const test = !position && a.type === BOOL && !other ? from?.instrs.at(-1) : undefined;
        const isTested = test && test.op === "br" && test.args[0] === i.args[0] && from.succs.includes(this.#block);
        const bits = a.rep === "V" ? this.#numbers?.carried.get(this.#block)?.get(i.dst) : undefined;
        return isTested ? constantOf(from.succs[0] === this.#block) : bits ? this.#hunch(a, bits) : a;
      }
      case "doubt": {
        const [name, ...rest] = i.x as Doubt;
        const more = rest.map(x =>
          Array.isArray(x) ? this.#list(x.map(constant => ({ ...UNDEFINED, constant }))) : this.#int(x),
        );
        return void this.#invoke(STUBS.get(name)!.id, [...args, ...more], false);
      }
      case "advance":
        return this.#made(this.#op("Add", this.#as(a, "V"), this.#int(1)));
      case "param":
        return call ? (call.operands[i.x] ?? UNDEFINED) : this.#made(parameters[i.x]);
      case "argument": {
        if (call) return call.operands[i.x + 2] ?? UNDEFINED;
        if (i.x < 4) return this.#made(parameters[i.x + 2]);
        const isGiven = this.#op("Below", this.#word(i.x), this.#argumentCount());
        return this.#made(
          this.#choose(
            "i",
            isGiven,
            () => this.#load(this.#load(this.#state("arguments"), 0), 8 * i.x),
            () => this.#int(0),
          ),
        );
      }
      case "count":
        if (call) return constantOf(call.operands.length - 2);
        return this.#made(this.#op("ZExt32", this.#argumentCount()), "I");
      case "many":
        if (call) return constantOf(call.operands.length - 2);
        if (!i.x) return this.#made(this.#stub("many0"));
      case "rest":
        if (!i.x) return this.#made(this.#make("rest0", "-", "-", ...parameters.slice(2)));
        return this.#made(this.#make(i.op, this.#int(i.x), "-", ...parameters.slice(2)));
      case "undisturbed":
        return this.#made(this.#not(this.#loadFixed(this.#state("list_flags"), 0)), "B");
      case "target":
        return call ? call.target : this.#made(this.#target!);

      case "jmp":
        return void this.#line(`Jump ${this.#label(succs[0])}`);
      case "br": {
        if (typeof a.constant === "boolean") return void this.#line(`Jump ${this.#label(succs[+!a.constant])}`);
        const dead = succs.findIndex(to => to.instrs[0].fact?.isReached === false);
        if (dead >= 0) return void this.#line(`Jump ${this.#label(succs[1 - dead])}`);
        if (this.#switch()) return;
        if (counts?.[id]) {
          const [shares, rare] = [this.#shares(), Math.min(1, counts[0] / counts[id]) / 8];
          const targets = succs.map(to => this.#label(to));
          return void this.#branch(this.#truthy(a, shares[0]), targets, shares, rare);
        }
        const [yes, no] = succs.map((to, side) => this.#fails(to) || (side && testsArrays(this.flow, this.#block)));
        return void this.#line(
          `Branch ${this.#truthy(a)} ${yes && !no ? "-" : ""}${this.#label(succs[0])} ${no && !yes ? "-" : ""}${this.#label(succs[1])}`,
        );
      }
      case "ret":
        if (this.around.records && this.flow.code.id % 8 === INITIALIZER)
          this.#invoke(STUBS.get("initialized")!.id, [this.#address(`G${this.flow.code.id}`)], false);
        if (call) return void this.lines.push(`Set ${this.#as(a, call.rep)} ${call.result}`, `Jump ${call.done}`);
        return void this.#op("Return", this.#as(a, "V"));
      case "throw":
        this.#stub("throw", a);
      case "unreachable":
        return void this.#line("Oops");
      case "frame": {
        const saved = Array.from(this.flow.saved.slice(3), (r): Value =>
          r === undefined ? UNDEFINED : { type: ANY, rep: "V", line: this.#forSlot(r, this.#value(r)) },
        );
        const info = this.#address(`i${idOf(this.flow.lowering.fn) + RESUME}`);
        const frame = this.#stub("frame", info, this.#frameBytes(), ...padded(saved, 3));
        this.claims?.records.add(frame);
        for (const [n, v] of saved.entries())
          if (n >= 3 && v !== UNDEFINED) this.#store(this.#as(v, "V"), frame, CAPTURES + 8 * (3 + n), CONTENTS);
        return this.#made(frame);
      }
      case "resume": {
        const state = this.#load(parameters[0], CAPTURES, "w");
        this.#store(this.#word(succs.length), parameters[0], CAPTURES);
        this.#setCard(parameters[0]);
        // split.ts cannot move the targets of a table.
        if (counts) return this.#dispatch(state, [...succs.slice(1), succs[0]], 0);
        return void this.#line(
          `Switch ${state} ${succs.map((to, n) => (n ? `${n - 1} ` : "") + this.#label(to)).join(" ")}`,
        );
      }
      case "forget":
        if (this.#isWarm && i.x.toString(2).replaceAll("0", "").length <= 4) {
          for (let [bits, at] = [i.x, CAPTURES]; bits; bits >>= 1n, at += 8)
            if (bits & 1n) this.#replace(parameters[0], at, UNDEFINED);
          return;
        }
        for (let [bits, at] = [i.x, CAPTURES]; bits; bits >>= 32n, at += 8 * 32)
          this.#forget(at, Number(bits & 0xffffffffn));
        return;
      case "suspend":
        if (i.idle) this.#store(this.#word(i.idle), parameters[0], IDLE_SLOTS);
        this.#store(this.#word(i.x), parameters[0], CAPTURES);
        if (this.#restart && this.#isWarm && awaitsStep(this.#block)) {
          const [isNext, other] = [this.#op("Trunc", this.#stub("take_turn", parameters[0])), this.#nextBlock++];
          this.lines.push(`Branch ${isNext} ${this.#restart} ${other}`, `Block ${other}`);
        }
        return void this.#op("Return", this.#int(3));

      case "load": {
        if (a.unmade) return a.unmade.parts[(i.x - CAPTURES) / 8];
        const isCapture = i.args[0] === this.flow.lowering.self && !this.flow.resume;
        const line = this.#load(this.#as(a, "V"), i.x, "i", isCapture ? LAYOUTS : 0);
        return this.#made(this.#placed(this.#places.ofVariable(i.x, a.constant?.name), line));
      }
      case "store": {
        const place = this.#places.ofVariable(i.x, a.constant?.name);
        // A frame has set its card.
        if (this.#body.slots && i.args[0] === this.flow.lowering.frame)
          return void this.#store(this.#as(b, "V"), this.#as(a, "V"), i.x, CONTENTS, place);
        return void this.#replace(this.#as(a, "V"), i.x, b, place);
      }
      case "make":
        return this.#framedUnlessDeep(() => this.#record(args));
      case "field":
        return this.#made(this.#load(this.#addressOfRecord(a), b.constant));
      case "put":
        return void this.#replace(this.#addressOfRecord(a), args[2].constant, b);
      case "inner":
        return this.#headless(this.#op("Add", this.#addressOfRecord(a), this.#int(i.x)));
      case "extent":
      case "add_row":
      case "elements":
        return this.#ofTable(i, a, b);
      case "row":
      case "next_row":
      case "rows":
      case "has_row":
        return this.#ofRows(i, a, b);
      case "poke":
        return void this.#store(this.#as(b, "V"), this.#as(a, "V"), i.x);
      case "reach":
        return void this.#store(this.#word(i.x), this.#as(a, "V"), 0);
      case "reached":
        return this.#made(this.#op("Below", this.#word(i.x - 1), this.#line(`Load16Z ${this.#as(a, "V")} 0 0`)), "B");
      case "lazy": {
        const slowly = () => (typeof i.x === "string" ? this.#stub(i.x, a) : this.#invoke(i.x, []));
        if (!this.#isWarm) return this.#made(slowly());
        const value = this.#placed(this.#places.ofVariable(0, a.constant?.name), this.#load(this.#as(a, "V"), 0));
        return this.#made(this.#either("i", need => (need(this.#not(this.#is(value, 4))), value), slowly));
      }
      case "nonnull": {
        const next = instrs[position + 1];
        if (!(a.type & OTHER) || (!i.x && (next.op === "get" || next.op === "set") && next.args[0] === i.args[0]))
          return;
        return void this.#refuse(this.#isKind(a, "%nullish"), i.x ?? "nonnull", a);
      }
      case "get": {
        if (i.guards?.subject) this.#guard(a, i.guards.subject);
        const member = this.#partOf(a, b) ?? this.#getMemberOfGlobal(i, a, b, position);
        if (member) return member;
        a = this.#filled(a);
        const proven = (i.fact && this.#getProven(i, a, b)) ?? this.#useField(i, "get", a, b);
        if (proven) return proven;
        if (i.guards?.result) return this.#made(this.#get(i, a, b));
        const code = nameIn(b) && this.#sealedMethod(i, nameIn(b)!);
        const isSure =
          !!code && onlyFunction(factOf(i).result) === code && i.type === OBJECT && runsNoCode(i) && !(a.type & OTHER);
        const isLeft = !!code && (isSure || this.#isCalledAtOnce(i, position));
        if (code && (isLeft || this.#isWarm)) {
          this.#body.methods.set(i.dst, { code, key: b, isLeft });
          return isLeft ? undefined : this.#made(this.#getSealed(a, b, code));
        }
        if (LOOPS.includes(b.constant) && this.#seemsWalk(i, b.constant, position)) {
          const walk = { code: `Array.prototype.${b.constant}`, key: b, isLeft: true, isGuess: true };
          // The error has the position of the read.
          if (a.type & OTHER && !this.#isInvoked(i, position))
            this.#refuse(this.#op("Below", this.#as(a, "V"), this.#int(2)), "get", a, b);
          return void this.#body.methods.set(i.dst, walk);
        }
        if ((nameIn(b) ?? "length") !== "length" && this.#isInvoked(i, position)) return void (this.#method = i);
        const read = () => this.#get(i, a, b);
        if (b.constant === "length") return this.#made(this.#repeatable("length", [a], read));
        if (!(b.type & NUMBER)) return this.#made(read());
        return this.#made(this.#repeatable("element", [a, b], read));
      }
      case "set": {
        const [verb, key] = [i.x ? "define" : this.flow.lowering.fn.isSloppy ? "offer" : "set", nameIn(b)];
        // A primitive keeps nothing, and drops.ts would follow the value into a fast path that is never taken.
        if (!(a.type & OBJECT)) return void this.#stub(key === undefined ? `${verb}_computed` : verb, a, b, c);
        if (key === undefined)
          return void (i.x ? this.#stub("define_computed", a, b, c) : this.#setComputed(i, a, b, c, verb));
        if (!i.x && this.#useField(i, verb, a, b, c)) return;
        if (key === "lastIndex" && !i.x) return void this.#stub(`${verb}_last_index`, a, b, c);
        if (
          i.fact?.slot !== undefined &&
          !mayBePacked(key, i.fact.slot) &&
          !i.x &&
          !this.around.records &&
          (i.fact.subject.may & ~NULLISH) === MAY.object
        )
          if (this.#refuseNullish(a, verb, b, c))
            return void this.#replace(...this.#provenSlot(a), c, this.#placeOfKey);
        const ordinarily = () => (this.#setByLayout(i, a, b, c, verb) ? 0 : this.#stub(verb, a, b, c));
        if (!i.x && this.#useGuess(verb, a, b, c, ordinarily)) return;
        if (this.#setByLayout(i, a, b, c, verb)) return;
        if (!i.x && this.#useAnyField(verb, a, b, c, () => this.#stub(verb, a, b, c))) return;
        if (!this.#isHot) return void this.#stub(verb, a, b, c);
        const [o, site] = [this.#as(a, "V"), this.#site(key)];
        const slowly = () => this.#stub(`${verb}_at`, o, site, c);
        const isRare = this.around.profile && this.#count < VERY_HOT && this.#floorOf(this.#block) < GRADE.hot;
        if (isRare || this.#mayLink(i, position, c)) return void slowly();
        const bySite = (otherwise: () => Line) =>
          this.#either("v", need => this.#setBySite(a, site, c, need), otherwise);
        const learner = this.#factsOf(i, key)?.learner;
        if (!learner) return void bySite(slowly);
        return void this.#either(
          "v",
          need => this.#replace(this.#learnedSlot(a, key, learner, need), 0, c),
          () => bySite(() => this.#stub(`${verb}_at_unlisted`, o, site, c, this.#address(`R${learner}`))),
        );
      }
      case "cast": {
        if (a.unmade?.struct && isWithin(typeOfStruct(a.unmade.struct), i.x)) return a;
        a = this.#filled(a);
        const type = this.flow.resultOf(i) || ANY;
        this.#cast(a, i.fact?.subject, i.x, b.constant);
        if (within(a.type, type)) return a;
        // It only has that type from here on.
        const line = this.#as(a, "V");
        this.claims?.known.push({ line, known: { ...UNKNOWN, may: mayOfType(type) }, from: this.lines.length });
        return { line, rep: "V", type };
      }
      case "packed":
        return this.#packed(annotations!.structs[i.x.room], args);
      case "construct":
        return this.#made(this.#make("packed_instance", this.#address(`D${i.x}`), a, b, c));
      case "init": {
        const struct = annotations!.structs[i.x];
        return void this.#storeField(this.#trustStruct(this.#as(a, "V"), struct), fieldAt(struct, b.constant)!, c);
      }
      case "native":
        return this.#made(this.#stub("native_with", this.#int(i.x), this.#int(args.length), this.#list(args)));
      case "member":
        return void this.#stub("member", a, b, c, this.#int(args[3].constant | (args[4].constant << 2)));
      case "listed":
        return this.#made(this.#hasTag(this.#as(a, "V"), TAGS["%array"]), "B");
      case "inside":
        return this.#made(this.#op("Below", this.#word(i.x), this.#load(this.#as(a, "V"), 4, "w")), "B");
      case "element": {
        const found = this.#placed(
          PLACE.elements,
          this.#load(this.#fixedPointer("Data", this.#as(a, "V"), 8), 8 * i.x),
        );
        const present = (need: Need) => (need(this.#not(this.#is(found, 4))), found);
        return this.#made(this.#cases("i", present, () => this.#int(0)));
      }
      case "next": {
        const slowly = () => this.#stub(i.x, a, b);
        const isList = seems(a, SEEN.list);
        if (!isList && this.#isHot && this.#numbers?.isNumber(i.dst) && !isPlainList(a.known))
          return this.#made(this.#either("i", need => this.#nextNumber(i, a, b, need), slowly));
        if (isList ? !this.#isWarm : !this.#isHot || seems(a, ~SEEN.list)) return this.#made(slowly());
        const [list, n] = args.map(v => this.#as(v, "V"));
        const quickly = (need: (condition: Line) => void) => {
          this.#needTag(a, need, [TAG.array, TAG.array]);
          return this.#choose(
            "i",
            this.#op("Below", n, this.#length(list)),
            () => this.#element(list, n, need),
            () => (need(this.#isRegular(list)), this.#int(4)),
            1 - this.#shareOfEnd(),
          );
        };
        return this.#made(this.#either("i", quickly, slowly, isList));
      }
      case "object":
        return this.#literal(i, args, () => this.#object(i, args));
      case "fields": {
        for (const key of i.x.keys.flat()) this.#link(linkOf(key));
        const [shape, values] = [this.#address(`o${JSON.stringify(i.x.keys)}`), args.slice(1)];
        const slowly = () =>
          void this.#stub("define_all", a, shape, this.#int(values.length), this.#list(values), this.#int(i.x.spare));
        const [first] = i.x.keys;
        if (!this.flow.lowering.fn.classNode || i.x.keys.some(Array.isArray)) return slowly();
        if (this.around.records) this.#stub("noting_fields", a, this.#address(linkOf(first)), shape);
        const facts = this.#isWarm && this.#factsOf(i, first);
        if (!facts || !facts.claims || facts.slot < ABSENT) return slowly();
        return void this.#fill(
          a,
          facts,
          i.x.keys.map((key: string) => [key, 0]),
          values,
          slowly,
        );
      }
      case "array":
        return i.x
          ? this.#made(this.#stub("arguments", this.#construct("array", args)))
          : this.#literal(i, args, () => this.#construct("array", args));
      case "closure":
        return this.#closure(i, args, instrs[position + 1]);
      case "concat":
        return this.#sum(i, args, () => this.#construct(i.x === "+" ? "sum" : "concat", args));

      case "not":
        return this.#made(this.#not(this.#truthy(a, 1 - this.#shareOfResult())), "B");
      case "is":
        if (i.x === "number" && within(a.type, NUMBER)) return { type: BOOL, rep: "V", constant: true };
        return this.#made(this.#isKind(a, i.x), "B");
      case "seq":
        return this.#made(this.#equals(a, b), "B");
      case "binary":
      case "lt":
      case "le":
      case "gt":
      case "ge":
        return this.#arithmetic(i, a, b);
      case "leq": {
        const ofTexts = (need: Need) => (
          this.#needReference(a.type === STRING ? b : a, need, TAGS.string),
          this.#equals(a, b)
        );
        const ofObjects = (need: Need) => {
          for (const v of [a, b]) this.#needReference(v, need, TAGS["%object"]);
          return this.#op("Equal", this.#as(a, "V"), this.#as(b, "V"));
        };
        const both = this.#isHot ? a.type & b.type : 0;
        const quickly =
          both & STRING && (a.type === STRING || b.type === STRING)
            ? ofTexts
            : both & OBJECT && this.#forecast?.areObjects(this.flow, i) && ofObjects;
        if (!quickly) return this.#arithmetic(i, a, b);
        return this.#made(
          this.#either("w", quickly, () => this.#test("leq", a, b)),
          "B",
        );
      }
      case "tonumber": {
        if (within(a.type, NUMBER)) return a;
        if (a.type === BOOL) return this.#made(this.#op("ZExt32", this.#as(a, "B")), "I");
        a = this.#operand(i, 0, a);
        const slowly = () => this.#stub(i.node.type === "UpdateExpression" ? "tonumeric" : "tonumber", a);
        const itself = (line = this.#as(a, "V")) => (this.ledger.numbers.add(this.lines.length), line);
        return this.#made(
          this.#isWarm ? this.#either("i", need => (need(this.#isNumber(a)), itself()), slowly) : slowly(),
        );
      }
      case "tostring": {
        if (a.type === STRING) return a;
        if (this.#isWarm && within(a.type, INTEGER)) return this.#made(this.#stub("numeral", this.#as(a, "I")));
        const slowly = () => this.#stub(i.x === "+" ? "addend" : "tostring", a);
        if (!this.#isWarm || !seems(a, SEEN.string)) return this.#made(slowly());
        return this.#made(
          this.#either(
            "i",
            need => {
              const line = (this.#needReference(a, need, TAGS.string), this.#as(a, "V"));
              return (this.ledger.strings.add(this.lines.length), line);
            },
            slowly,
          ),
        );
      }
      case "has": {
        const key = !i.x && this.#reaches(WARM) && nameIn(b);
        const facts = key && key !== "length" && key !== "lastIndex" && this.#factsOf(i, key);
        const found = facts && facts.whereabouts && this.#getByLayout(a, b, facts, "has");
        if (found) return this.#made(this.#op("Trunc", found), "B");
      }
      case "instanceof":
        if (
          i.op === "instanceof" &&
          this.#count &&
          this.flow.lowering.part.sealed &&
          PLAIN_CLASS.test(b.constant?.name ?? "")
        )
          return this.#made(
            this.#test("instanceof_builtin", a, b, this.#builtinCell([b.constant.name.slice(1), "prototype"])),
            "B",
          );
      case "test":
        return this.#made(this.#test(i.x ?? i.op, ...args), "B");
      case "runtime":
        if (isHold(i))
          return void this.#store(
            this.#as(a, "V"),
            this.#holds!,
            8 * b.constant,
            CONTENTS,
            this.#places.ofKey("%held"),
          );
        // Whether the list has to be copied depends on the callee and on its receiver.
        if (i.x === "spread_alone") args.push(...this.#calleeOfSpread(i, instrs[position + 1]));
        return this.#made(i.x === "pattern" ? this.#pattern(i, args, instrs[position + 1]) : this.#runtime(i.x, args));
      case "catch":
        return this.#made(
          this.around.passesStops && !i.x ? this.#stub("catch_unless_stopped", UNDEFINED) : this.#stub("catch"),
        );
      case "typeof":
      case "delete":
      case "push":
        return this.#made(this.#stub(i.x ?? i.op, ...args));
    }
    throw new Error(`cannot emit ${i.op}`);
  }
}
