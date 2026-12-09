"use on demand";
"use among threads";
import { Buf, concat, indexOfChar, stripPrefix, stripSuffix, stripSuffixBytes } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiGraphic,
  isSame,
  isText,
  lower,
  startsWithText,
  upper,
} from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, orNull, orderOf, unreachable } from "../../../rust/core.ts";
import { numberClamp, numberFract, numberMax, numberMin, usizeOfFloat } from "../../../rust/formatting.ts";
import { isAscii } from "../../../rust/highway.ts";
import { checkedMulUsize, parseUsize, saturatingAddU32, saturatingMulU32 } from "../../../rust/integers.ts";
import { ThrownUsize, allFrom, anyFrom, positionFrom } from "../../../rust/lists.ts";
import { type Aim, type One, aimed, oneOf } from "../../../rust/pointers.ts";
import { checkedShrU32, mappedBytes } from "../../../rust/rare.ts";
import { Records, recordsOf, recordsOver, roomyRecords } from "../../../rust/records.ts";
import {
  type ListLike,
  Vec,
  filled,
  isSameList,
  mappedList,
  partitionPoint,
  pinned,
  reversePart,
  roomy,
  searchBy,
  sortPart,
  vecOf,
} from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, bitsOf, ch, latin1, letters, subarray, u64 } from "dough";
import { ThrownParseIntError, parseInt } from "../../bun-core/fmt.ts";
import {
  containsChar,
  immutableCountChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfCharUsize,
  lastIndexOf,
  split,
} from "../../bun-core/string/immutable.ts";
import { pushWtf8 } from "../../bun-core/string/immutable/wtf8-text.ts";
import {
  alternativesHeldAndSmallVecAlternativesConditionAndBools2Ne,
  executionStateAndBoolNe,
  executionStateAndExecutionFlowNe,
  executionStateAndExecutionValueNe,
  executionStateAndUnitNe,
  executionStateAndVecExecutionValueNe,
  executionStateAndVecVecU8AndExecutionValueNe,
  onceCellVecAtomAtomAndExprIdDefault,
  partsHashOne,
  u32AndReverseU32CmpOrd2,
  u32AndU32CmpOrd2,
  u32Cmp,
  u32Hash,
  usizeTryFromTryFrom,
  usizeTryFromWide,
} from "../../common/answers.ts";
import {
  OfAlternativesMemberNameAndMaybeU32,
  OfBuf,
  OfBytes4,
  OfExprIdAndExprId,
  OfExprIdAndU32,
  OfU32 as ManualsOfU32,
  OfU32AndBoolean,
  OfU32AndFnIdAndU32AndU32,
  OfU32AndFollowedKey,
  OfU644,
} from "../../common/manuals.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Rc } from "../../model/alloc/rcs/rc.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import { RSplit, RSplitN, Split } from "../../model/core/slice/iter.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { sortByU32 } from "../../model/sort-by-number.ts";
import { type Entry, EntryKind, HashMap, type VacantEntry } from "../../model/std/collections/hash/map.ts";
import { HashSet, IntoIter as SetIntoIter, Iter } from "../../model/std/collections/hash/set.ts";
import {
  KNOWN_Map,
  KNOWN_Object,
  KNOWN_String,
  KNOWN_arguments,
  KNOWN_eval,
  KNOWN_get,
  KNOWN_process,
  KNOWN_set,
  KNOWN_undefined,
  OfU32 as AtomOfU32,
  type SemaAtom,
  env,
  exports,
  freeze,
  global,
  globalThis,
  hash,
  join,
  main,
  meta_dir,
  meta_dirname,
  meta_filename,
  module,
  node_process,
  parse,
  path as atomPath,
  push,
  require,
  resolve,
  search,
  url,
} from "../atom.ts";
import {
  type BoundInInArena,
  type Decl,
  DeclKind,
  FnOwnerKind,
  MemberOwnerKind,
  OfSymbolId,
  type Parent,
  ParentKind,
  PatParentKind,
  SYMBOL_ID_NONE,
  type SymbolId,
  UNREACHABLE,
  equalsParent,
  fnOwnerTextOfExpressionOrDeclaration,
  getValueOfDecl,
  symbolIdCmp,
  symbolIdIsNone,
  symbolIdIsSome,
} from "../bind/index.ts";
import {
  type Binding,
  BindingInitializerKind,
  BindingKind,
  BindingStability,
  BindingTag,
  CommonJsVariable,
  FUNCTION_FLAGS_HAS_DIRECT_EVAL,
  FUNCTION_FLAGS_USES_ARGUMENTS,
  type PrivateNameId,
  type StoreKind,
  StoreKindTag,
  type SymbolStore,
  equalsBinding,
  equalsStoreKind,
} from "../bind/runtime.ts";
import {
  type Constant,
  ConstantKind,
  FoldedValueKind,
  applyBinary,
  applyTemplate,
  equalsConstant,
  getValueOfConstant,
  getValueOfConstant_2,
  getValueOfFoldedValue,
} from "../fold.ts";
import { outermostCast } from "../fold/known-sets.ts";
import {
  Passes,
  PathBelowFolder,
  PathEnd,
  findExportOfModuleWith,
  trimLeadSurrogateAtEnd,
  trimToLastSegment,
  trimTrailSurrogateAtStart,
} from "../fold/string-affixes.ts";
import {
  BinOp,
  type Call,
  type CallId,
  Chain,
  type ClassId,
  type ExprId,
  ExprKindTag,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_PARAMETER_PROPERTY,
  FLAGS_PRIVATE,
  FLAGS_READONLY,
  FLAGS_REST,
  FLAGS_STATIC,
  FnBodyKind,
  type FnId,
  FnKind,
  type IdList,
  type Member,
  type MemberId,
  MemberKind,
  OfClassId,
  OfExprId,
  type PatElemId,
  type PatId,
  PatKindTag,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  type StmtId,
  type StmtKind,
  StmtKindTag,
  type TextOfDataFile,
  type TextOfOtherFile,
  UnOp,
  atomFrom,
  equalsPropKey,
  exprIdCmp,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  fileInBranches,
  fileInIdAt,
  fileInTemplateOf,
  fileInTemplateTexts,
  memberIdFrom,
  paramIdFrom,
  patElemIdFrom,
  patPropIdFrom,
  propIdFrom,
  stmtIdFrom,
  varDeclIdFrom,
} from "../hir.ts";
import {
  type MemberKey,
  MemberKeyKind,
  equalsMemberKey,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../hir/expr-flags.ts";
import { fileInRuntimeBindingKey, fileInRuntimePropertyKey, isProtoSetter } from "../hir/runtime-syntax.ts";
import {
  ImportSiteKindTag,
  type ImportSpecifier,
  ImportSpecifierKind,
  ResolvedForm,
  type ScanInputs,
  resolvedFormHash,
  writeQuestionWhereFileLies,
} from "../import-sites.ts";
import {
  type ExecutionValue,
  type Flow,
  type State,
  equalsFlow,
  equalsValue,
  findExecutedValues,
  flowHash,
  valueHash,
} from "./alternatives/execution.ts";
import { callSiteArguments, callSiteKind, exprKind as callSitesExprKind, isFreeCommonJs, isFreeName, isProcess } from "./call-sites.ts";
import { findListIteratedByRead, findNameResolvedAtRunTime } from "./changed-files.ts";
import {
  findImportedExport,
  findMentionsOf,
  followSettledBindings,
  mayBeModified,
  namesOwnFile as madeRequiresNamesOwnFile,
  settledSymbol,
} from "./made-requires.ts";
import {
  ExportedNames,
  findArgumentsWhereWritten,
  findNameOf,
  findOnlyNameOf,
  findParameterKeyPath,
  findParameterPlace,
  findValuesPassedByCall,
  findValuesPassedForPattern,
  findValuesPassedUnderName,
  isExported,
} from "./parameters.ts";
import { isOnlyTested, standsInFunctionWithArguments } from "./touched-exports.ts";
import { type FileInInArena, NodeDataKind } from "../node.ts";
import { sharedSortUnstable, sharedSortUnstable6, sharedSortUnstableByKey, sharedSortUnstable_VecU8AndOptionVecU8 } from "../util.ts";

const PATH_MODULES: [Bytes, Bytes, Bytes, Bytes] = [
  letters("path"),
  letters("node:path"),
  letters("path/posix"),
  letters("node:path/posix"),
];

const FIND_EXPORT_OF_PATH_TABLE: Lasting<Bytes[]> = [PATH_MODULES[0], PATH_MODULES[1], PATH_MODULES[2], PATH_MODULES[3]];

const NAMES_OWN_DIRECTORY_TABLE: Lasting<Bytes[]> = [letters("path"), letters("node:path")];

const NAMES_WORKING_DIRECTORY_TABLE: Lasting<Bytes[]> = [letters("process"), letters("node:process")];

const VALUES_OF_CONVERSION_TABLE: Lasting<Bytes[]> = [letters("url"), letters("node:url")];

const VALUES_OF_REAL_PATH_TABLE: Lasting<Bytes[]> = [letters("fs"), letters("node:fs")];

function heldNe(self: Held, other: Held): boolean {
  return !equalsHeld(self, other);
}

export function memberNameEq(self: MemberName, other: MemberName): boolean {
  return equalsMemberName(self, other);
}

export function cloneHeld(held: Held): Held {
  switch (held.kind) {
    case HeldKind.Text:
      return { kind: HeldKind.Text, value: pinned(held.value.clone()) };
    case HeldKind.Resolved:
      return { kind: HeldKind.Resolved, first: pinned(held.first.clone()), second: held.second };
    case HeldKind.Url:
      return { kind: HeldKind.Url, value: pinned(held.value.clone()) };
    case HeldKind.Primitive:
      return { kind: HeldKind.Primitive, value: held.value };
    case HeldKind.List:
      return {
        kind: HeldKind.List,
        value: pinned(vecOf(held.value.all().map(x => pinned(vecOf(x.all().map(x => cloneHeld(x))))))),
      };
    case HeldKind.ListOf:
      return { kind: HeldKind.ListOf, value: pinned(vecOf(held.value.all().map(x => cloneHeld(x)))) };
    case HeldKind.SetOf:
      return { kind: HeldKind.SetOf, value: pinned(vecOf(held.value.all().map(x => cloneHeld(x)))) };
    case HeldKind.MapOf:
      return { kind: HeldKind.MapOf, value: Rc.another(held.value.it) };
    case HeldKind.Object:
      return { kind: HeldKind.Object, value: held.value };
    case HeldKind.Function:
      return { kind: HeldKind.Function, value: held.value };
    case HeldKind.Process:
      return { kind: HeldKind.Process };
    case HeldKind.ImportMeta:
      return { kind: HeldKind.ImportMeta };
    case HeldKind.Os:
      return { kind: HeldKind.Os };
    case HeldKind.FunctionOfOs:
      return { kind: HeldKind.FunctionOfOs, value: held.value };
    case HeldKind.PlainPattern:
      return { kind: HeldKind.PlainPattern, letters: pinned(held.letters.clone()), isAtEnd: held.isAtEnd };
    case HeldKind.Data:
      return { kind: HeldKind.Data, specifier: held.specifier, path: pinned(held.path.clone()), isNamespace: held.isNamespace };
    case HeldKind.Other:
      return { kind: HeldKind.Other };
    case HeldKind.Itself:
      return { kind: HeldKind.Itself, value: held.value };
    case HeldKind.BelowItself:
      return { kind: HeldKind.BelowItself, value: held.value };
  }
}

function clonePartOfPath(partOfPath: PartOfPath): PartOfPath {
  switch (partOfPath.kind) {
    case PartOfPathKind.Written:
      return { kind: PartOfPathKind.Written, value: partOfPath.value };
    case PartOfPathKind.Held:
      return { kind: PartOfPathKind.Held, value: pinned(vecOf(partOfPath.value.all().map(x => cloneHeld(x)))) };
  }
}

export function equalsCondition(condition: Condition, condition2: Condition): boolean {
  switch (condition.kind) {
    case ConditionKind.Test:
      return condition2.kind === ConditionKind.Test && condition.value === condition2.value;
    case ConditionKind.Constant:
      return condition2.kind === ConditionKind.Constant && condition.value === condition2.value;
    case ConditionKind.Environment:
      return condition2.kind === ConditionKind.Environment && condition.value === condition2.value;
  }
}

export function equalsHeld(held: Held, held2: Held): boolean {
  switch (held.kind) {
    case HeldKind.Text:
      return held2.kind === HeldKind.Text && held.value.equals(held2.value);
    case HeldKind.Resolved:
      return held2.kind === HeldKind.Resolved && held.first.equals(held2.first) && held.second === held2.second;
    case HeldKind.Url:
      return held2.kind === HeldKind.Url && held.value.equals(held2.value);
    case HeldKind.Primitive:
      return held2.kind === HeldKind.Primitive && equalsConstant(held.value, held2.value);
    case HeldKind.List:
      return (
        held2.kind === HeldKind.List &&
        isSameList(held.value.all(), held2.value.all(), (x, y) => isSameList(x.all(), y.all(), (x, y) => equalsHeld(x, y)))
      );
    case HeldKind.ListOf:
      return held2.kind === HeldKind.ListOf && isSameList(held.value.all(), held2.value.all(), (x, y) => equalsHeld(x, y));
    case HeldKind.SetOf:
      return held2.kind === HeldKind.SetOf && isSameList(held.value.all(), held2.value.all(), (x, y) => equalsHeld(x, y));
    case HeldKind.MapOf:
      return held2.kind === HeldKind.MapOf && isSameList(held.value.it.value.all(), held2.value.it.value.all(), (x, y) => equalsHeld(x, y));
    case HeldKind.Object:
      return held2.kind === HeldKind.Object && held.value === held2.value;
    case HeldKind.Function:
      return held2.kind === HeldKind.Function && held.value === held2.value;
    case HeldKind.Process:
      return held2.kind === HeldKind.Process;
    case HeldKind.ImportMeta:
      return held2.kind === HeldKind.ImportMeta;
    case HeldKind.Os:
      return held2.kind === HeldKind.Os;
    case HeldKind.FunctionOfOs:
      return held2.kind === HeldKind.FunctionOfOs && held.value === held2.value;
    case HeldKind.PlainPattern:
      return held2.kind === HeldKind.PlainPattern && isSame(held.letters.bytes(), held2.letters.bytes()) && held.isAtEnd === held2.isAtEnd;
    case HeldKind.Data:
      return (
        held2.kind === HeldKind.Data &&
        held.specifier === held2.specifier &&
        isSame(held.path.bytes(), held2.path.bytes()) &&
        held.isNamespace === held2.isNamespace
      );
    case HeldKind.Other:
      return held2.kind === HeldKind.Other;
    case HeldKind.Itself:
      return held2.kind === HeldKind.Itself && equalsPlace(held.value, held2.value);
    case HeldKind.BelowItself:
      return held2.kind === HeldKind.BelowItself && equalsPlace(held.value, held2.value);
  }
}

export function equalsMemberName(memberName: MemberName, memberName2: MemberName): boolean {
  switch (memberName.kind) {
    case MemberNameKind.Public:
      return memberName2.kind === MemberNameKind.Public && memberName.value === memberName2.value;
    case MemberNameKind.Private:
      return memberName2.kind === MemberNameKind.Private && memberName.value === memberName2.value;
  }
}

function equalsPlace(place: Place, place2: Place): boolean {
  switch (place.kind) {
    case PlaceKind.Variable:
      return place2.kind === PlaceKind.Variable && place.value === place2.value;
    case PlaceKind.Property:
      return place2.kind === PlaceKind.Property && place.first === place2.first && place.second === place2.second;
    case PlaceKind.Field:
      return (
        place2.kind === PlaceKind.Field &&
        equalsMemberName(place.first, place2.first) &&
        place.second === place2.second &&
        place.third === place2.third
      );
  }
}

export function equalsFollowedKey(followedKey: FollowedKey, followedKey2: FollowedKey): boolean {
  switch (followedKey.kind) {
    case FollowedKeyKind.Expr:
      return followedKey2.kind === FollowedKeyKind.Expr && followedKey.value === followedKey2.value;
    case FollowedKeyKind.Symbol:
      return followedKey2.kind === FollowedKeyKind.Symbol && followedKey.value === followedKey2.value;
    case FollowedKeyKind.Property:
      return (
        followedKey2.kind === FollowedKeyKind.Property &&
        followedKey.first === followedKey2.first &&
        followedKey.second === followedKey2.second
      );
    case FollowedKeyKind.AnyProperty:
      return followedKey2.kind === FollowedKeyKind.AnyProperty && followedKey.value === followedKey2.value;
    case FollowedKeyKind.Passed:
      return (
        followedKey2.kind === FollowedKeyKind.Passed &&
        followedKey.first === followedKey2.first &&
        followedKey.second === followedKey2.second
      );
  }
}

export function followedKeyEq(self: FollowedKey, other: FollowedKey): boolean {
  return equalsFollowedKey(self, other);
}

function getValueOfHeld(helds: Held): Pinned<Vec<Held>> {
  switch (helds.kind) {
    case HeldKind.ListOf:
    case HeldKind.SetOf:
      return helds.value;
    default:
      unreachable();
  }
}

function getValueOfHeld_2(held: Held): Pinned<Text> {
  switch (held.kind) {
    case HeldKind.Text:
    case HeldKind.Url:
      return held.value;
    default:
      unreachable();
  }
}

function getValueOfHeld_3(held: Held): Constant {
  switch (held.kind) {
    case HeldKind.Primitive:
      return held.value;
    default:
      unreachable();
  }
}

const EXPRESSIONS_FOLLOWED_IN_ANY_FILE: u32 = 0x1000;

const MOST_TEXTS_MADE: u32 = 0x1000;

/** How many values of a property are joined onto again. Each store that may be skipped doubles them. */
const MOST_VALUES_JOINED: usize = 0x100;

/** The same of a variable. Every mention of it makes a path of each. */
const MOST_VALUES_ASSIGNED: usize = 16;

const MOST_VALUES_KEPT_FOR_READ: usize = 64;

const MOST_STORES_FOLLOWED: u32 = 1 << 16;

/** How many expressions of one file are followed for what other code passes or makes. */
const MOST_PASSED_IN_FILE: u32 = 1 << 16;

const DEEPEST_EXPRESSION: u32 = 64;

const FEW_ENOUGH_TO_COMPARE: usize = 16;

function mostExpressionsFollowed(hir: Pinned<FileInInArena>): u32 {
  "use inline";
  const twiceTheFile = saturatingMulU32(hir.exprs.length, 2);
  return Math.max(twiceTheFile, EXPRESSIONS_FOLLOWED_IN_ANY_FILE);
}

/**
 * What leans on something in progress is followed again wherever it is met. All that a file may spend in vain on that
 * is linear in the file: each time it has not sufficed, the next argument has a
 * quarter of it.
 */
function maxRevisitedExpressions(hir: Pinned<FileInInArena>, runOuts: u32): u32 {
  "use inline";
  const quartered = checkedShrU32(mostExpressionsFollowed(hir), saturatingMulU32(runOuts, 2));
  return Math.max(quartered ?? 0, EXPRESSIONS_FOLLOWED_IN_ANY_FILE);
}

export class Text implements Value {
  constructor(
    readonly start: Inline<Pinned<Buf>>,
    public end: Pinned<Buf> | null,
    public startsAtOwnDirectory: boolean,
    public isFileUrl: boolean,
  ) {}

  moved(): Text {
    return new Text(this.start.moved(), this.end, this.startsAtOwnDirectory, this.isFileUrl);
  }

  become(this: Pinned<Text>, other: Text): void {
    this.start.become(other.start);
    this.end = other.end;
    this.startsAtOwnDirectory = other.startsAtOwnDirectory;
    this.isFileUrl = other.isFileUrl;
  }

  ne(this: Pinned<Text>, other: Pinned<Text>): boolean {
    return !this.equals(other);
  }

  clone(this: Pinned<Text>): Text {
    const end = this.end;
    return new Text(this.start.clone(), end !== null ? end.clone() : null, this.startsAtOwnDirectory, this.isFileUrl);
  }

  equals(this: Pinned<Text>, text: Pinned<Text>): boolean {
    return (
      isSame(this.start.bytes(), text.start.bytes()) &&
      (this.end === null || text.end === null ? this.end === null && text.end === null : isSame(this.end.bytes(), text.end.bytes())) &&
      this.startsAtOwnDirectory === text.startsAtOwnDirectory &&
      this.isFileUrl === text.isFileUrl
    );
  }

  hash(this: Pinned<Text>, state: Pinned<FxHasher>): void {
    state.writeUsize(this.start.length);
    state.write(this.start.bytes());
    const end = this.end;
    state.writeIsize(bitOf(end !== null));
    if (end !== null) {
      state.writeUsize(end.length);
      state.write(end.bytes());
    }
    state.writeU8(bitOf(this.startsAtOwnDirectory));
    state.writeU8(bitOf(this.isFileUrl));
  }

  static whole(text: Bytes): Text {
    return new Text(/* start */ Buf.of(text), /* end */ null, /* startsAtOwnDirectory */ false, /* isFileUrl */ false);
  }

  static unknown(): Text {
    "use inline";
    return new Text(/* start */ new Buf(), /* end */ new Buf(), /* startsAtOwnDirectory */ false, /* isFileUrl */ false);
  }

  push(this: Pinned<Text>, next: Pinned<Text>): void {
    if (this.end === null && this.start.length === 0) {
      this.become(next.clone());
      return;
    }
    if (this.end === null && isText(this.start.bytes(), "file://") && next.startsAtOwnDirectory && !next.isFileUrl) {
      this.become(next.clone());
      this.isFileUrl = true;
      return;
    }
    const next2 = next.startsAtOwnDirectory ? pinned(Text.unknown()) : next;
    const end = this.end;
    const end2 = next2.end;
    if (end === null) {
      pushWtf8(this.start, next2.start.bytes());
      this.end = end2 !== null ? end2.clone() : null;
      return;
    }
    if (end !== null && end2 === null) {
      pushWtf8(end, next2.start.bytes());
      return;
    }
    if (!(end !== null && end2 !== null)) unreachable();
    end.become(end2.clone());
  }

  len(this: Pinned<Text>): usize {
    "use inline";
    const end = this.end;
    return this.start.length + (end !== null ? end.length : 0);
  }
}

export const enum HeldKind {
  Text,
  Resolved,
  Url,
  Primitive,
  List,
  ListOf,
  SetOf,
  /** Its entries, each a list of a key and a value. */
  MapOf,
  Object,
  Function,
  Process,
  ImportMeta,
  Os,
  FunctionOfOs,
  PlainPattern,
  Data,
  Other,
  Itself,
  BelowItself,
}
export type Held =
  | { readonly kind: HeldKind.Text; readonly value: Pinned<Text> }
  | { readonly kind: HeldKind.Resolved; readonly first: Pinned<Text>; readonly second: ResolvedForm }
  | { readonly kind: HeldKind.Url; readonly value: Pinned<Text> }
  | { readonly kind: HeldKind.Primitive; readonly value: Constant }
  | { readonly kind: HeldKind.List; readonly value: Pinned<Vec<Pinned<Vec<Held>>>> }
  | { readonly kind: HeldKind.ListOf; readonly value: Pinned<Vec<Held>> }
  | { readonly kind: HeldKind.SetOf; readonly value: Pinned<Vec<Held>> }
  | { readonly kind: HeldKind.MapOf; readonly value: Pinned<Rc<Pinned<Vec<Held>>, Pinned<Vec<Held>>>> }
  | { readonly kind: HeldKind.Object; readonly value: ExprId }
  | { readonly kind: HeldKind.Function; readonly value: FnId }
  | { readonly kind: HeldKind.Process }
  | { readonly kind: HeldKind.ImportMeta }
  | { readonly kind: HeldKind.Os }
  | { readonly kind: HeldKind.FunctionOfOs; readonly value: SemaAtom }
  | { readonly kind: HeldKind.PlainPattern; readonly letters: Pinned<Buf>; readonly isAtEnd: boolean }
  | { readonly kind: HeldKind.Data; readonly specifier: SemaAtom; readonly path: Pinned<Buf>; readonly isNamespace: boolean }
  | { readonly kind: HeldKind.Other }
  | { readonly kind: HeldKind.Itself; readonly value: Place }
  | { readonly kind: HeldKind.BelowItself; readonly value: Place };

function heldCanBeChanged(self: Held): boolean {
  "use inline";
  switch (self.kind) {
    case HeldKind.List:
    case HeldKind.ListOf:
    case HeldKind.SetOf:
    case HeldKind.MapOf:
    case HeldKind.Object:
      return true;
    default:
      return false;
  }
}

export function heldHash(self: Held, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case HeldKind.Text:
      self.value.hash(state);
      return;
    case HeldKind.Url:
      self.value.hash(state);
      return;
    case HeldKind.Resolved: {
      const { first: text, second: form } = self;
      text.hash(state);
      resolvedFormHash(form, state);
      return;
    }
    case HeldKind.Primitive: {
      const constant = self.value;
      state.writeIsize(constant.kind);
      switch (constant.kind) {
        case ConstantKind.Undefined:
        case ConstantKind.Null:
          return;
        case ConstantKind.Boolean: {
          const truth = constant.value;
          state.writeU8(bitOf(truth));
          return;
        }
        case ConstantKind.Number: {
          const number = constant.value;
          state.writeU64(bitsOf(number + 0));
          return;
        }
        case ConstantKind.String: {
          const text = constant.value;
          u32Hash(text, state);
          return;
        }
        case ConstantKind.BigInt: {
          const text = constant.value;
          u32Hash(text, state);
          return;
        }
      }
      unreachable();
    }
    case HeldKind.List: {
      const places = self.value;
      state.writeUsize(places.length);
      for (const place of places.all()) {
        state.writeUsize(place.length);
        for (const item of place.all()) heldHash(item, state);
      }
      return;
    }
    case HeldKind.ListOf: {
      const held = self.value;
      state.writeUsize(held.length);
      for (const item of held.all()) heldHash(item, state);
      return;
    }
    case HeldKind.SetOf: {
      const held = self.value;
      state.writeUsize(held.length);
      for (const item of held.all()) heldHash(item, state);
      return;
    }
    case HeldKind.MapOf: {
      const entries = self.value;
      state.writeUsize(entries.it.value.length);
      for (const item of entries.it.value.all()) heldHash(item, state);
      return;
    }
    case HeldKind.Object: {
      const literal = self.value;
      u32Hash(literal, state);
      return;
    }
    case HeldKind.Function: {
      const function_ = self.value;
      u32Hash(function_, state);
      return;
    }
    case HeldKind.FunctionOfOs: {
      const name = self.value;
      u32Hash(name, state);
      return;
    }
    case HeldKind.PlainPattern: {
      const { letters, isAtEnd } = self;
      state.writeUsize(letters.length);
      state.write(letters.bytes());
      state.writeU8(bitOf(isAtEnd));
      return;
    }
    case HeldKind.Data: {
      const { specifier, path, isNamespace } = self;
      u32Hash(specifier, state);
      state.writeUsize(path.length);
      state.write(path.bytes());
      state.writeU8(bitOf(isNamespace));
      return;
    }
    case HeldKind.Itself: {
      const place = self.value;
      placeHash(place, state);
      return;
    }
    case HeldKind.BelowItself: {
      const place = self.value;
      placeHash(place, state);
      return;
    }
    case HeldKind.Process:
    case HeldKind.ImportMeta:
    case HeldKind.Os:
    case HeldKind.Other:
      return;
  }
}

function conditionHash(self: Condition, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case ConditionKind.Test: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case ConditionKind.Constant: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case ConditionKind.Environment: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
  }
}

/** What an `if` tests. */
export const enum ConditionKind {
  /** The test of this statement. */
  Test,
  Constant,
  /** A variable of the environment, which this file does not set. */
  Environment,
}
export type Condition =
  | { readonly kind: ConditionKind.Test; readonly value: StmtId }
  | { readonly kind: ConditionKind.Constant; readonly value: SymbolId }
  | { readonly kind: ConditionKind.Environment; readonly value: SemaAtom };

function mayHoldTogether(left: Pinned<Vec<[Condition, boolean]>>, right: Pinned<Vec<[Condition, boolean]>>): boolean {
  return !left.all().some(x => {
    return right.all().some(x2 => equalsCondition(x2[0], x[0]) && x2[1] !== x[1]);
  });
}

function addAssumptions(to: Pinned<Vec<[Condition, boolean]>>, from: Pinned<Vec<[Condition, boolean]>>): void {
  "use inline";
  for (const it of from.all()) if (!to.all().some(other => equalsCondition(other[0], it[0]) && other[1] === it[1])) to.push(it);
}

const enum PartOfPathKind {
  Written,
  Held,
}
type PartOfPath =
  | { readonly kind: PartOfPathKind.Written; readonly value: ExprId }
  | { readonly kind: PartOfPathKind.Held; readonly value: Pinned<Vec<Held>> };

export class Distinct<T, U extends ListLike<T> = Vec<T>> implements Value {
  constructor(
    readonly all: Inline<Pinned<U>>,
    readonly places: Inline<Pinned<HashMap<u64, usize, typeof OfU644>>>,
  ) {}

  static new<T>(): Distinct<T> {
    return Distinct.from<T>(new Vec<T>());
  }

  static new_2<T>(): Distinct<T> {
    return Distinct.from<T>(new Vec<T>());
  }

  static newState(): Distinct<Pinned<State>, Records<State>> {
    "use inline";
    return Distinct.from<Pinned<State>, Records<State>>(new Records<State>());
  }

  add(this: Pinned<Distinct<Held>>, value: Held): void {
    if (this.all.length < FEW_ENOUGH_TO_COMPARE) {
      if (!this.all.all().some(other => equalsHeld(other, value))) this.all.push(value);
      return;
    }
    if (this.places.rows.keys.length === 0) {
      const all = this.all.all();
      for (let place = 0; place < all.length; place++) {
        const earlier = all[place];
        const state = fxBuildHasherBuildHasher();
        heldHash(earlier, state);
        this.places.findOrInsert(state.finish(), place);
      }
    }
    const end = this.all.length;
    const state = fxBuildHasherBuildHasher();
    heldHash(value, state);
    const place = this.places.getOrInsert(state.finish(), end);
    if (place === end || (heldNe(this.all.room[place], value) && !this.all.all().some(other => equalsHeld(other, value)))) {
      this.all.push(value);
    }
  }

  add_2(this: Pinned<Distinct<[Held, Pinned<Vec<[Condition, boolean]>>]>>, value: [Held, Pinned<Vec<[Condition, boolean]>>]): void {
    if (this.all.length < FEW_ENOUGH_TO_COMPARE) {
      if (
        !this.all.all().some(other => {
          const list = other[1];
          const list2 = value[1];
          return (
            equalsHeld(other[0], value[0]) && isSameList(list.all(), list2.all(), (x, y) => equalsCondition(x[0], y[0]) && x[1] === y[1])
          );
        })
      ) {
        this.all.push(value);
      }
      return;
    }
    if (this.places.rows.keys.length === 0) {
      const all = this.all.all();
      for (let place = 0; place < all.length; place++) {
        const earlier = all[place];
        const state = fxBuildHasherBuildHasher();
        heldHash(earlier[0], state);
        const list = earlier[1];
        state.writeUsize(list.length);
        for (const item of list.all()) {
          conditionHash(item[0], state);
          state.writeU8(bitOf(item[1]));
        }
        this.places.findOrInsert(state.finish(), place);
      }
    }
    const end = this.all.length;
    const state = fxBuildHasherBuildHasher();
    heldHash(value[0], state);
    const list = value[1];
    state.writeUsize(list.length);
    for (const item of list.all()) {
      conditionHash(item[0], state);
      state.writeU8(bitOf(item[1]));
    }
    const entry = this.places.entry(state.finish());
    let x: Aim<usize>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      x = oneOf(it.rows.values.room, at);
    } else {
      const it = entry.value;
      const at = it.rows.add(it.hash, it.key, end);
      x = oneOf(it.rows.values.room, at);
    }
    const place = aimed<usize>(x);
    if (
      place === end ||
      (alternativesHeldAndSmallVecAlternativesConditionAndBools2Ne(this.all.room[place], value) &&
        !this.all.all().some(other => {
          const list = other[1];
          const list2 = value[1];
          return (
            equalsHeld(other[0], value[0]) && isSameList(list.all(), list2.all(), (x, y) => equalsCondition(x[0], y[0]) && x[1] === y[1])
          );
        }))
    ) {
      this.all.push(value);
    }
  }

  addText(this: Pinned<Distinct<Pinned<Text>, Records<Text>>>, value: Pinned<Text>): void {
    if (this.all.length < FEW_ENOUGH_TO_COMPARE) {
      if (!anyFrom(0, this.all.length, i => this.all.room[i].equals(value))) this.all.push(value);
      return;
    }
    if (this.places.rows.keys.length === 0) {
      const all = this.all.all();
      for (let place = 0; place < all.length; place++) {
        const earlier = all[place];
        const state = fxBuildHasherBuildHasher();
        earlier.hash(state);
        this.places.findOrInsert(state.finish(), place);
      }
    }
    const end = this.all.length;
    const state = fxBuildHasherBuildHasher();
    value.hash(state);
    const place = this.places.getOrInsert(state.finish(), end);
    if (place === end || (this.all.room[place].ne(value) && !anyFrom(0, this.all.length, i => this.all.room[i].equals(value)))) {
      this.all.push(value);
    }
  }

  addState(this: Pinned<Distinct<Pinned<State>, Records<State>>>, value: Pinned<State>): void {
    if (this.all.length < FEW_ENOUGH_TO_COMPARE) {
      if (!anyFrom(0, this.all.length, i => this.all.room[i].eq(value))) this.all.push(value);
      return;
    }
    if (this.places.rows.keys.length === 0) {
      const all = this.all.all();
      for (let place = 0; place < all.length; place++) {
        const earlier = all[place];
        const state = fxBuildHasherBuildHasher();
        earlier.hash(state);
        this.places.findOrInsert(state.finish(), place);
      }
    }
    const end = this.all.length;
    const state = fxBuildHasherBuildHasher();
    value.hash(state);
    const place = this.places.getOrInsert(state.finish(), end);
    if (place === end || (this.all.room[place].ne(value) && !anyFrom(0, this.all.length, i => this.all.room[i].eq(value)))) {
      this.all.push(value);
    }
  }

  addExecutionStateAndBoolean(this: Pinned<Distinct<[Pinned<State>, boolean]>>, value: [Pinned<State>, boolean]): void {
    if (this.all.length < FEW_ENOUGH_TO_COMPARE) {
      if (!this.all.all().some(other => other[0].eq(value[0]) && other[1] === value[1])) this.all.push(value);
      return;
    }
    if (this.places.rows.keys.length === 0) {
      const all = this.all.all();
      for (let place = 0; place < all.length; place++) {
        const earlier = all[place];
        const state = fxBuildHasherBuildHasher();
        earlier[0].hash(state);
        state.writeU8(bitOf(earlier[1]));
        this.places.findOrInsert(state.finish(), place);
      }
    }
    const end = this.all.length;
    const state = fxBuildHasherBuildHasher();
    value[0].hash(state);
    state.writeU8(bitOf(value[1]));
    const place = this.places.getOrInsert(state.finish(), end);
    if (
      place === end ||
      (executionStateAndBoolNe(this.all.room[place], value) &&
        !this.all.all().some(other => other[0].eq(value[0]) && other[1] === value[1]))
    ) {
      this.all.push(value);
    }
  }

  addExecutionStateAndExecutionFlow(this: Pinned<Distinct<[Pinned<State>, Flow]>>, value: [Pinned<State>, Flow]): void {
    if (this.all.length < FEW_ENOUGH_TO_COMPARE) {
      if (!this.all.all().some(other => other[0].eq(value[0]) && equalsFlow(other[1], value[1]))) this.all.push(value);
      return;
    }
    if (this.places.rows.keys.length === 0) {
      const all = this.all.all();
      for (let place = 0; place < all.length; place++) {
        const earlier = all[place];
        const state = fxBuildHasherBuildHasher();
        earlier[0].hash(state);
        flowHash(earlier[1], state);
        this.places.findOrInsert(state.finish(), place);
      }
    }
    const end = this.all.length;
    const state = fxBuildHasherBuildHasher();
    value[0].hash(state);
    flowHash(value[1], state);
    const place = this.places.getOrInsert(state.finish(), end);
    if (
      place === end ||
      (executionStateAndExecutionFlowNe(this.all.room[place], value) &&
        !this.all.all().some(other => other[0].eq(value[0]) && equalsFlow(other[1], value[1])))
    ) {
      this.all.push(value);
    }
  }

  addExecutionStateAndExecutionValue(
    this: Pinned<Distinct<[Pinned<State>, ExecutionValue]>>,
    value: [Pinned<State>, ExecutionValue],
  ): void {
    if (this.all.length < FEW_ENOUGH_TO_COMPARE) {
      if (!this.all.all().some(other => other[0].eq(value[0]) && equalsValue(other[1], value[1]))) this.all.push(value);
      return;
    }
    if (this.places.rows.keys.length === 0) {
      const all = this.all.all();
      for (let place = 0; place < all.length; place++) {
        const earlier = all[place];
        const state = fxBuildHasherBuildHasher();
        earlier[0].hash(state);
        valueHash(earlier[1], state);
        this.places.findOrInsert(state.finish(), place);
      }
    }
    const end = this.all.length;
    const state = fxBuildHasherBuildHasher();
    value[0].hash(state);
    valueHash(value[1], state);
    const place = this.places.getOrInsert(state.finish(), end);
    if (
      place === end ||
      (executionStateAndExecutionValueNe(this.all.room[place], value) &&
        !this.all.all().some(other => other[0].eq(value[0]) && equalsValue(other[1], value[1])))
    ) {
      this.all.push(value);
    }
  }

  addExecutionStateAndTrue(this: Pinned<Distinct<[Pinned<State>, true]>>, value: [Pinned<State>, true]): void {
    if (this.all.length < FEW_ENOUGH_TO_COMPARE) {
      if (!this.all.all().some(other => other[0].eq(value[0]))) this.all.push(value);
      return;
    }
    if (this.places.rows.keys.length === 0) {
      const all = this.all.all();
      for (let place = 0; place < all.length; place++) {
        const earlier = all[place];
        const state = fxBuildHasherBuildHasher();
        earlier[0].hash(state);
        this.places.findOrInsert(state.finish(), place);
      }
    }
    const end = this.all.length;
    const state = fxBuildHasherBuildHasher();
    value[0].hash(state);
    const place = this.places.getOrInsert(state.finish(), end);
    if (place === end || (executionStateAndUnitNe(this.all.room[place], value) && !this.all.all().some(other => other[0].eq(value[0])))) {
      this.all.push(value);
    }
  }

  add_9(this: Pinned<Distinct<[Pinned<State>, Pinned<Vec<ExecutionValue>>]>>, value: [Pinned<State>, Pinned<Vec<ExecutionValue>>]): void {
    if (this.all.length < FEW_ENOUGH_TO_COMPARE) {
      if (
        !this.all.all().some(other => {
          const list = other[1];
          const list2 = value[1];
          return other[0].eq(value[0]) && isSameList(list.all(), list2.all(), (x, y) => equalsValue(x, y));
        })
      ) {
        this.all.push(value);
      }
      return;
    }
    if (this.places.rows.keys.length === 0) {
      const all = this.all.all();
      for (let place = 0; place < all.length; place++) {
        const earlier = all[place];
        const state = fxBuildHasherBuildHasher();
        earlier[0].hash(state);
        const list = earlier[1];
        state.writeUsize(list.length);
        for (const item of list.all()) valueHash(item, state);
        this.places.findOrInsert(state.finish(), place);
      }
    }
    const end = this.all.length;
    const state = fxBuildHasherBuildHasher();
    value[0].hash(state);
    const list = value[1];
    state.writeUsize(list.length);
    for (const item of list.all()) valueHash(item, state);
    const entry = this.places.entry(state.finish());
    let x: Aim<usize>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      x = oneOf(it.rows.values.room, at);
    } else {
      const it = entry.value;
      const at = it.rows.add(it.hash, it.key, end);
      x = oneOf(it.rows.values.room, at);
    }
    const place = aimed<usize>(x);
    if (
      place === end ||
      (executionStateAndVecExecutionValueNe(this.all.room[place], value) &&
        !this.all.all().some(other => {
          const list = other[1];
          const list2 = value[1];
          return other[0].eq(value[0]) && isSameList(list.all(), list2.all(), (x, y) => equalsValue(x, y));
        }))
    ) {
      this.all.push(value);
    }
  }

  add_10(
    this: Pinned<Distinct<[Pinned<State>, Pinned<Vec<[Pinned<Buf>, ExecutionValue]>>]>>,
    value: [Pinned<State>, Pinned<Vec<[Pinned<Buf>, ExecutionValue]>>],
  ): void {
    if (this.all.length < FEW_ENOUGH_TO_COMPARE) {
      if (
        !this.all.all().some(other => {
          const list = other[1];
          const list2 = value[1];
          return (
            other[0].eq(value[0]) &&
            isSameList(list.all(), list2.all(), (x, y) => {
              const buffer = x[0];
              const buffer2 = y[0];
              return isSame(buffer.bytes(), buffer2.bytes()) && equalsValue(x[1], y[1]);
            })
          );
        })
      ) {
        this.all.push(value);
      }
      return;
    }
    if (this.places.rows.keys.length === 0) {
      const all = this.all.all();
      for (let place = 0; place < all.length; place++) {
        const earlier = all[place];
        const state = fxBuildHasherBuildHasher();
        earlier[0].hash(state);
        const list = earlier[1];
        state.writeUsize(list.length);
        for (const item of list.all()) {
          const buffer = item[0];
          state.writeUsize(buffer.length);
          state.write(buffer.bytes());
          valueHash(item[1], state);
        }
        this.places.findOrInsert(state.finish(), place);
      }
    }
    const end = this.all.length;
    const state = fxBuildHasherBuildHasher();
    value[0].hash(state);
    const list = value[1];
    state.writeUsize(list.length);
    for (const item of list.all()) {
      const buffer = item[0];
      state.writeUsize(buffer.length);
      state.write(buffer.bytes());
      valueHash(item[1], state);
    }
    const entry = this.places.entry(state.finish());
    let x: Aim<usize>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      x = oneOf(it.rows.values.room, at);
    } else {
      const it = entry.value;
      const at = it.rows.add(it.hash, it.key, end);
      x = oneOf(it.rows.values.room, at);
    }
    const place = aimed<usize>(x);
    if (
      place === end ||
      (executionStateAndVecVecU8AndExecutionValueNe(this.all.room[place], value) &&
        !this.all.all().some(other => {
          const list = other[1];
          const list2 = value[1];
          return (
            other[0].eq(value[0]) &&
            isSameList(list.all(), list2.all(), (x, y) => {
              const buffer = x[0];
              const buffer2 = y[0];
              return isSame(buffer.bytes(), buffer2.bytes()) && equalsValue(x[1], y[1]);
            })
          );
        }))
    ) {
      this.all.push(value);
    }
  }

  truncate(this: Pinned<Distinct<T, U>>, length: usize): void {
    "use inline";
    if (this.all.length > length) {
      this.all.truncate(length);
      this.places.retain((given, place) => place.value < length);
    }
  }

  static from<T, U extends ListLike<T> = Vec<T>>(all: Pinned<U>): Distinct<T, U> {
    "use inline";
    return new Distinct<T, U>(all.moved(), HashMap.default2(OfU644));
  }
}

const enum Listing {
  Keys,
  Values,
  Entries,
}

function countLayersThatCanBeChanged(values: Lasting<Held[]>): u32 {
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const value of values) {
    let x: u32;
    matched: {
      let held: Pinned<Vec<Held>>;
      switch (value.kind) {
        case HeldKind.List: {
          const places = value.value;
          const all = places.all();
          let best: u32 | null = null;
          let top: u32 | null = null;
          for (const item of all) {
            const layersThatCanBeChanged = countLayersThatCanBeChanged(item.all());
            if (top === null || orderOf(layersThatCanBeChanged, top) >= 0) {
              best = layersThatCanBeChanged;
              top = layersThatCanBeChanged;
            }
          }
          x = (1 + (best ?? 0)) >>> 0;
          break matched;
        }
        case HeldKind.ListOf:
          held = value.value;
          break;
        case HeldKind.SetOf:
          held = value.value;
          break;
        case HeldKind.Object:
          x = 1;
          break matched;
        default:
          x = 0;
          break matched;
      }
      x = (1 + countLayersThatCanBeChanged(held.all())) >>> 0;
    }
    if (top === null || orderOf(x, top) >= 0) {
      best = x;
      top = x;
    }
  }
  return best ?? 0;
}

function add(values: Pinned<Distinct<Held>>, value: Held): void {
  values.add(value);
}

function alternativesWith(values: Pinned<Vec<Held>>, value: Held): Vec<Held> {
  const values2 = pinned(Distinct.from<Held>(values));
  add(values2, value);
  return values2.all.moved();
}

function withUndefined(values: Pinned<Vec<Held>>): Vec<Held> {
  "use inline";
  return alternativesWith(values, { kind: HeldKind.Primitive, value: { kind: ConstantKind.Undefined } });
}

function readAbsent(key: Bytes): Held {
  "use inline";
  if (isMemberOfEveryObject(key)) return { kind: HeldKind.Other };
  return { kind: HeldKind.Primitive, value: { kind: ConstantKind.Undefined } };
}

function keepLastOfEachKey(written: Pinned<Vec<[Pinned<Buf>, ExprId]>>): void {
  const later = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  const all = written.all();
  const isLast = pinned(new Vec<boolean>());
  isLast.reserve(all.length);
  for (let i = all.length - 1; i >= 0; i--) isLast.push(later.insert(all[i][0].bytes()));
  written.retain(given => {
    const x = isLast.length > 0 ? isLast.pop() : null;
    return x ?? false;
  });
}

export class WrittenNames implements Value {
  constructor(
    public first: Pinned<Rc<Pinned<Vec<[SemaAtom, ExprId]>> | null, Gc<Ref<Pinned<Vec<[SemaAtom, ExprId]>> | null>>>>,
    readonly second: Inline<Pinned<HashMap<SymbolId, Pinned<Vec<SemaAtom>> | null, typeof OfSymbolId>>>,
    public third: Pinned<Vec<u32>> | null,
    readonly part3: Inline<Pinned<HashMap<SemaAtom, Pinned<Vec<[SymbolId, ExprId]>>, typeof AtomOfU32>>>,
    public part4: Pinned<ExportedNames> | null,
    public part5: u32,
    /** `Follower.findOverwritingStore`: syntax alone, and a file may mention a variable many times. */
    readonly part6: Inline<Pinned<HashMap<SymbolId, [Parent, u32] | null, typeof OfSymbolId>>>,
    public part7: Pinned<MembersByName> | null,
    /** The second field's, where wrappers of modules are passed. */
    readonly part8: Inline<Pinned<HashMap<SymbolId, Pinned<Vec<SemaAtom>> | null, typeof OfSymbolId>>>,
  ) {}

  become(this: Pinned<WrittenNames>, other: WrittenNames): void {
    this.first = other.first;
    this.second.become(other.second);
    this.third = other.third;
    this.part3.become(other.part3);
    this.part4 = other.part4;
    this.part5 = other.part5;
    this.part6.become(other.part6);
    this.part7 = other.part7;
    this.part8.become(other.part8);
  }

  moved(): WrittenNames {
    return new WrittenNames(
      this.first,
      this.second.moved(),
      this.third,
      this.part3.moved(),
      this.part4,
      this.part5,
      this.part6.moved(),
      this.part7,
      this.part8.moved(),
    );
  }

  static default(): WrittenNames {
    "use inline";
    return new WrittenNames(
      Rc.default_3(onceCellVecAtomAtomAndExprIdDefault),
      HashMap.default2(OfSymbolId),
      null,
      /* part3 */ HashMap.default2(AtomOfU32),
      /* part4 */ null,
      /* part5 */ 0,
      /* part6 */ HashMap.default2(OfSymbolId),
      /* part7 */ null,
      /* part8 */ HashMap.default2(OfSymbolId),
    );
  }

  /** The same names, with nothing found out about them. */
  ofSameFile(this: Pinned<WrittenNames>): WrittenNames {
    const first = Rc.another(this.first.it);
    return new WrittenNames(
      first,
      HashMap.default2(OfSymbolId),
      null,
      /* part3 */ HashMap.default2(AtomOfU32),
      /* part4 */ null,
      /* part5 */ 0,
      /* part6 */ HashMap.default2(OfSymbolId),
      /* part7 */ null,
      /* part8 */ HashMap.default2(OfSymbolId),
    );
  }

  members(this: Pinned<WrittenNames>, hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>): Pinned<MembersByName> {
    "use inline";
    return (this.part7 ??= MembersByName.new(hir, bound));
  }

  exportedNames(this: Pinned<WrittenNames>, hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>): Pinned<ExportedNames> {
    "use inline";
    return (this.part4 ??= ExportedNames.new(hir, bound));
  }

  find(this: Pinned<WrittenNames>, hir: Pinned<FileInInArena>, name: SemaAtom): Lasting<[SemaAtom, ExprId][]> {
    const box = this.first.it.value;
    if (box.value === null) {
      const all = hir.exprs;
      const count = all.length;
      const written = pinned(new Vec<[u32, u32]>());
      for (let item = 0; item < count; item++) {
        const allWritten = all[item];
        const kind = allWritten.kind;
        const atom: [SemaAtom, ExprId] | null = kind.kind === ExprKindTag.Ident ? [kind.value, item] : null;
        if (atom === null) continue;
        written.push(atom);
      }
      box.value = groupedByName(written);
    }
    const all = box.value;
    const first = partitionPoint(all.room, 0, all.length, it => it[0] < name);
    const count = partitionPoint(all.room, first, all.length, it => it[0] === name);
    return subarray(all.room, first, first + count);
  }

  findExpressions(this: Pinned<WrittenNames>, hir: Pinned<FileInInArena>, name: SemaAtom): Vec<ExprId> {
    const all = this.find(hir, name);
    const vec = pinned(new Vec<u32>());
    vec.reserve(all.length);
    for (const item of all) vec.push(item[1]);
    return vec.moved();
  }
}

export function memberNameHash_364(self: MemberName, state: Pinned<FxHasher>): void {
  "use inline";
  state.writeIsize(self.kind);
  if (self.kind === MemberNameKind.Public) {
    const self0 = self.value;
    u32Hash(self0, state);
    return;
  }
  const self0 = self.value;
  u32Hash(self0, state);
}

export const enum MemberNameKind {
  Public,
  Private,
}
export type MemberName =
  | { readonly kind: MemberNameKind.Public; readonly value: SemaAtom }
  | { readonly kind: MemberNameKind.Private; readonly value: PrivateNameId };

class MembersUnderName implements Value {
  constructor(
    readonly ofClasses: Inline<Pinned<Vec<MemberId>>>,
    readonly parameterProperties: Inline<Pinned<Vec<[FnId, usize]>>>,
    /** The members that assignments store to. */
    readonly stores: Inline<Pinned<Vec<ExprId>>>,
    /** The values in object literals, by where the literals stand. */
    readonly inLiterals: Inline<Pinned<Vec<[[u32, u32], ExprId, u32]>>>,
  ) {}

  moved(): MembersUnderName {
    return new MembersUnderName(this.ofClasses.moved(), this.parameterProperties.moved(), this.stores.moved(), this.inLiterals.moved());
  }

  become(this: Pinned<MembersUnderName>, other: MembersUnderName): void {
    this.ofClasses.become(other.ofClasses);
    this.parameterProperties.become(other.parameterProperties);
    this.stores.become(other.stores);
    this.inLiterals.become(other.inLiterals);
  }

  static default(): MembersUnderName {
    "use inline";
    return new MembersUnderName(
      /* ofClasses */ new Vec<u32>(),
      /* parameterProperties */ new Vec<[u32, usize]>(),
      /* stores */ new Vec<u32>(),
      /* inLiterals */ nestedRangesDefault(),
    );
  }
}

function nestedRangesDefault(): Vec<[[u32, u32], u32, u32]> {
  return new Vec<[[u32, u32], u32, u32]>();
}

function newNestedRanges(ranges: Pinned<Vec<[[u32, u32], u32]>>): Vec<[[u32, u32], u32, u32]> {
  sharedSortUnstableByKey<[[u32, u32], u32], [u32, u32]>(ranges.all(), it => [it[0][0], it[0][1]], u32AndReverseU32CmpOrd2);
  const nested = pinned(roomy<[[u32, u32], u32, u32]>(ranges.length));
  const open = pinned(new Vec<u32>());
  const all = ranges.all();
  for (const [range, value] of all) {
    while (open.length > 0 && nested.room[open.room[open.length - 1]][0][1] <= range[0]) if (open.length > 0) open.pop();
    const around = open.length > 0 ? open.room[open.length - 1] : 0xffffffff;
    open.push(nested.length);
    nested.push([range, value, around]);
  }
  return nested.moved();
}

/** What a file writes under each name of a member, and its calls of `super()`. */
class MembersByName implements Value {
  constructor(
    /** By the family of classes whose instance `this` is there. Without one: another object, or `this` outside of classes. */
    readonly byName: Inline<
      Pinned<
        HashMap<
          [MemberName, ClassId | null],
          Pinned<MembersUnderName>,
          typeof OfAlternativesMemberNameAndMaybeU32,
          Records<MembersUnderName>
        >
      >
    >,
    readonly families: Inline<Pinned<HashMap<MemberName, Pinned<Vec<ClassId | null>>, typeof OfAlternativesMemberName>>>,
    readonly membersOfClasses: Inline<Pinned<Vec<[[u32, u32], ClassId, u32]>>>,
    /** A family is named by the topmost class of this file that its classes extend. */
    readonly familiesOfClasses: Inline<Pinned<Vec<ClassId>>>,
    /** `new` may make no instance of these. */
    readonly familiesWithReturningConstructors: Inline<Pinned<HashSet<ClassId, typeof OfClassId>>>,
    /** In the order in which they stand. */
    readonly superCalls: Inline<Pinned<Vec<ExprId>>>,
    /** The class behind each heritage. */
    readonly heirs: Inline<Pinned<HashMap<ExprId, ClassId, typeof OfExprId>>>,
    /** `object.name(..)` by the name. */
    readonly calls: Inline<Pinned<HashMap<SemaAtom, Pinned<Vec<ExprId>>, typeof AtomOfU32>>>,
  ) {}

  moved(): MembersByName {
    return new MembersByName(
      this.byName.moved(),
      this.families.moved(),
      this.membersOfClasses.moved(),
      this.familiesOfClasses.moved(),
      this.familiesWithReturningConstructors.moved(),
      this.superCalls.moved(),
      this.heirs.moved(),
      this.calls.moved(),
    );
  }

  under(this: Pinned<MembersByName>, name: MemberName, family: ClassId | null): Pinned<MembersUnderName> {
    const family2 = family !== null && name.kind === MemberNameKind.Public ? family : null;
    const entry: Entry<
      [MemberName, ClassId | null],
      Pinned<MembersUnderName>,
      VacantEntry<[MemberName, ClassId | null], Pinned<MembersUnderName>, Records<MembersUnderName>>,
      Records<MembersUnderName>
    > = this.byName.entry([name, family2]);
    if (entry.kind === EntryKind.Occupied) {
      const known = entry.value;
      return known.rows.values.room[known.at];
    }
    const new_ = entry.value;
    const classIds = this.families.getOrInsertWith(name, () => new Vec<u32 | null>());
    classIds.push(family2);
    return new_.insert(MembersUnderName.default());
  }

  findFamilyAt(this: Pinned<MembersByName>, place: u32): ClassId | null {
    const point = partitionPoint(this.membersOfClasses.room, 0, this.membersOfClasses.length, it => it[0][0] <= place);
    const last: usize | null = point >= 1 ? point - 1 : null;
    const outward = pinned(
      new Successors<usize>(last, given => {
        const around = this.membersOfClasses.room[given][2];
        return around < this.membersOfClasses.length ? this.membersOfClasses.room[given][2] : null;
      }),
    );
    const partitionPoint2 = partitionPoint(this.membersOfClasses.room, 0, this.membersOfClasses.length, it => it[0][0] <= place);
    const last2: usize | null = partitionPoint2 >= 1 ? partitionPoint2 - 1 : null;
    const outward2 = pinned(
      new Successors<usize>(last2, given => {
        const around = this.membersOfClasses.room[given][2];
        return around < this.membersOfClasses.length ? this.membersOfClasses.room[given][2] : null;
      }),
    );
    let class_: u32 | null = null;
    for (let next: usize | null = outward2.iteratorNext(); next !== null; next = outward2.iteratorNext()) {
      const pair = this.membersOfClasses.room[next][0];
      if (!(place >= pair[0] && place < pair[1])) continue;
      class_ = this.membersOfClasses.room[next][1];
      break;
    }
    if (class_ === null) return null;
    return this.familiesOfClasses.room[class_];
  }

  static findClassFamilies(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>): Vec<ClassId> {
    const families = pinned(vecOf(filled<u32 | null>(hir.classes.length, null)));
    const below = pinned(new Vec<u32>());
    const end = hir.classes.length;
    for (let class_ = 0; class_ < end; class_++) {
      let top: ClassId = class_;
      let family: ClassId;
      for (;;) {
        const known = families.room[top];
        if (known !== null) {
          family = known;
          break;
        }
        // It ends a ring.
        families.room[top] = top;
        below.push(top);
        const f = (class2: ClassId): ClassId | null => {
          const exprId = exprIdSome(hir.classes[class2].extends_);
          if (exprId === null) return null;
          const heritage = fileInSkipTypeAssertions(hir, exprId);
          return findClassNamedBy(hir, bound, heritage);
        };
        const extended = f(top);
        if (extended !== null) {
          top = extended;
        } else {
          family = top;
          break;
        }
      }
      for (const class2 of below.drainFrom(0)) families.room[class2] = family;
    }
    const all = families.all();
    const vec = pinned(new Vec<u32>());
    for (const item of all) {
      if (item === null) continue;
      vec.push(item);
    }
    return vec.moved();
  }

  static new(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>): MembersByName {
    const familiesOfClasses = pinned(MembersByName.findClassFamilies(hir, bound));
    const members = pinned(
      new MembersByName(
        /* byName */ HashMap.default2_2(OfAlternativesMemberNameAndMaybeU32),
        /* families */ HashMap.default2(OfAlternativesMemberName),
        /* membersOfClasses */ nestedRangesDefault(),
        familiesOfClasses.moved(),
        /* familiesWithReturningConstructors */ HashSet.default2(OfClassId),
        /* superCalls */ new Vec<u32>(),
        /* heirs */ HashMap.default2(OfExprId),
        /* calls */ HashMap.default2(AtomOfU32),
      ),
    );
    const places = pinned(new Vec<[[u32, u32], u32]>());
    const end = hir.members.length;
    for (let id = 0; id < end; id++) {
      const item = bound.memberOwner[id];
      const classId: [ClassId, ClassId] | null =
        item.kind === MemberOwnerKind.Class ? [item.value, members.familiesOfClasses.room[item.value]] : null;
      if (classId === null) continue;
      const [class_, family] = classId;
      if ((hir.members[id].flags & FLAGS_AMBIENT) !== 0) continue;
      if (hir.members[id].kind === MemberKind.Constructor && returnsValue(hir, bound, hir.members[id].func))
        members.familiesWithReturningConstructors.insert(family);
      places.push([[hir.members[id].loc.pos, hir.members[id].loc.end], class_]);
      const key = hir.members[id].key;
      let name: MemberName | null;
      if (key.kind === PropKeyKind.Name) {
        const keyName = key.value;
        name = { kind: MemberNameKind.Public, value: keyName };
      } else {
        const privateNameOfMember = bound.privateNameOfMember(id);
        name = privateNameOfMember !== null ? { kind: MemberNameKind.Private, value: privateNameOfMember } : null;
      }
      if (name !== null) members.under(name, family).ofClasses.push(id);
    }
    members.membersOfClasses.become(newNestedRanges(places));
    const end2 = hir.fns.length;
    for (let function_ = 0; function_ < end2; function_++) {
      const self = hir.fns[function_].params;
      const from = self.start;
      const end = (self.start + self.len) >>> 0;
      const count = end - from;
      for (let place = 0; place < count; place++) {
        const parameter = paramIdFrom(from + place);
        const parameter2 = hir.params[parameter];
        if ((parameter2.flags & FLAGS_PARAMETER_PROPERTY) !== 0) {
          const kind = hir.pats[parameter2.pat].kind;
          if (kind.kind === PatKindTag.Ident) {
            const name = kind.value;
            const owner = bound.fns[function_].owner;
            let family: [ClassId, ClassId] | null;
            if (owner.kind === FnOwnerKind.Member) {
              const member = owner.value;
              const item = bound.memberOwner[member];
              const classId: [ClassId, ClassId] | null =
                item.kind === MemberOwnerKind.Class ? [item.value, members.familiesOfClasses.room[item.value]] : null;
              family = classId;
            } else {
              family = null;
            }
            const underName = members.under({ kind: MemberNameKind.Public, value: name }, family !== null ? family[1] : null);
            underName.parameterProperties.push([function_, place]);
          }
        }
      }
    }
    const inLiterals = pinned(HashMap.default2<SemaAtom, Pinned<Vec<[[u32, u32], ExprId]>>, typeof AtomOfU32>(AtomOfU32));
    const end3 = hir.exprs.length;
    for (let e = 0; e < end3; e++) {
      const kind = hir.exprs[e].kind;
      switch (kind.kind) {
        case ExprKindTag.Dot:
        case ExprKindTag.Index: {
          const key = fileInMemberKey(hir, e);
          let name: MemberName | null;
          if (key !== null && key[1].kind === MemberKeyKind.Name) {
            const name2 = getValueOfMemberKey(key[1]);
            name = { kind: MemberNameKind.Public, value: name2 };
          } else if (key !== null && key[1].kind === MemberKeyKind.PrivateName) {
            const privateNameOfReference = bound.privateNameOfReference(e);
            name = privateNameOfReference !== null ? { kind: MemberNameKind.Private, value: privateNameOfReference } : null;
          } else {
            name = null;
          }
          if (name !== null) {
            if (bound.getAssignmentTarget(hir, outermostCast(hir, bound, e)) !== null) {
              const key = fileInMemberKey(hir, e);
              const isOfThis = key !== null && hir.exprs[fileInSkipTypeAssertions(hir, key[0])].kind.kind === ExprKindTag.This;
              const family = isOfThis ? members.findFamilyAt(hir.exprs[e].pos) : null;
              members.under(name, family).stores.push(e);
            }
          }
          break;
        }
        case ExprKindTag.Object: {
          const properties = kind.value;
          const from = properties.start;
          const end = (properties.start + properties.len) >>> 0;
          for (let i = from; i < end; i++) {
            const id = propIdFrom(i);
            const kind = hir.props[id].kind;
            if (kind === PropKind.Init || kind === PropKind.Shorthand || kind === PropKind.Method) {
              const propertyKey = fileInRuntimePropertyKey(hir, id);
              if (propertyKey.kind === PropKeyKind.Name) {
                const name = propertyKey.value;
                const fromPos = hir.exprs[e].pos;
                const to = hir.exprs[e].end;
                const exprIds = inLiterals.getOrInsertWith(name, () => new Vec<[[u32, u32], u32]>());
                exprIds.push([[fromPos, to], hir.props[id].value]);
              }
            }
          }
          break;
        }
        case ExprKindTag.Call: {
          const call = kind.value;
          if (hir.exprs[hir.calls[call].callee].kind.kind === ExprKindTag.Super) {
            members.superCalls.push(e);
            break;
          }
          const call2 = kind.value;
          const callee = fileInSkipTypeAssertions(hir, hir.calls[call2].callee);
          const key = fileInMemberKey(hir, callee);
          if (key !== null && key[1].kind === MemberKeyKind.Name) {
            const name = getValueOfMemberKey(key[1]);
            const exprIds = members.calls.getOrInsertWith(name, () => new Vec<u32>());
            exprIds.push(e);
          }
          break;
        }
      }
    }
    const iterator = pinned(inLiterals.intoIter());
    const inLiterals2 = pinned(new Vec<[u32, Pinned<Vec<[[u32, u32], u32]>>]>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) inLiterals2.push(next);
    sharedSortUnstableByKey(inLiterals2.all(), it => it[0], u32Cmp);
    const all = inLiterals2.all();
    for (const [name, values] of all) {
      const next = pinned(newNestedRanges(values));
      members.under({ kind: MemberNameKind.Public, value: name }, null).inLiterals.become(next);
    }
    sharedSortUnstableByKey(members.superCalls.all(), given => hir.exprs[given].pos, u32Cmp);
    const end4 = hir.classes.length;
    for (let class_ = 0; class_ < end4; class_++) {
      const heritage = exprIdSome(hir.classes[class_].extends_);
      if (heritage !== null) members.heirs.insert(fileInSkipTypeAssertions(hir, heritage), class_);
    }
    return members.moved();
  }
}

export function findClassNamedBy(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, name: ExprId): ClassId | null {
  const symbolId = settledSymbol(hir, bound, name);
  if (symbolId === null) return null;
  const bindingInitializer = bound.bindingInitializer(hir, symbolId);
  if (bindingInitializer.kind === BindingInitializerKind.Class) return bindingInitializer.value;
  if (bindingInitializer.kind === BindingInitializerKind.Expression) {
    const written = bindingInitializer.value;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, written)].kind;
    if (kind.kind === ExprKindTag.Class) return kind.value;
    return null;
  }
  return null;
}

function returnsValue(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, function_: FnId): boolean {
  const range = bound.fns[function_].returns.range();
  const all = bound.ids;
  const [from, to] = range;
  let found: boolean = false;
  for (let i = from; i < to; i++) {
    const it = stmtIdFrom(all[i]);
    const kind = hir.stmts[it].kind;
    if (kind.kind === StmtKindTag.Return && exprIdSome(kind.value) !== null) {
      found = true;
      break;
    }
  }
  return found;
}

/** In the order of the names, and of the expressions with one name. */
function groupedByName(written: Pinned<Vec<[SemaAtom, ExprId]>>): Vec<[SemaAtom, ExprId]> {
  const all = written.all();
  let best: usize | null = null;
  let top: usize | null = null;
  for (const item of all) {
    const item2 = item[0] + 1;
    if (top === null || orderOf(item2, top) >= 0) {
      best = item2;
      top = item2;
    }
  }
  const nameCount = best ?? 0;
  if (nameCount > 4 * written.length) {
    sortByU32(written.all(), it => it[0]);
    return written.moved();
  }
  const nextPlaces = pinned(vecOf<u32>(filled<u32>(nameCount, 0)));
  const writtenAll = written.all();
  for (const [name] of writtenAll) nextPlaces.room[name] = (nextPlaces.room[name] + 1) >>> 0;
  let firstPlace: u32 = 0;
  const nextPlacesAll = nextPlaces.all();
  for (let i = 0; i < nextPlacesAll.length; i++) {
    const count = nextPlacesAll[i];
    nextPlacesAll[i] = firstPlace;
    firstPlace = (firstPlace + count) >>> 0;
  }
  const grouped = pinned(written.clone());
  for (const entry of written.all()) {
    const at = entry[0];
    grouped.room[nextPlaces.room[at]] = entry;
    nextPlaces.room[at] = (nextPlaces.room[at] + 1) >>> 0;
  }
  return grouped.moved();
}

export function askedOfDataFilesTake(self: Pinned<Vec<[SemaAtom, SemaAtom]>>): Vec<[SemaAtom, SemaAtom]> {
  const asked = pinned(self.taken());
  sharedSortUnstableByKey<[SemaAtom, SemaAtom], [u32, u32]>(asked.all(), it => [it[0], it[1]], u32AndU32CmpOrd2);
  asked.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  return asked.moved();
}

export function askedOfOwnExportsTake(self: Pinned<Vec<SemaAtom>>): Vec<SemaAtom> {
  "use inline";
  const asked = pinned(self.taken());
  sharedSortUnstableByKey<SemaAtom, u32>(asked.all(), it => it, u32Cmp);
  asked.dedup((x, y) => x === y);
  return asked.moved();
}

function placeHash(self: Place, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case PlaceKind.Variable: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case PlaceKind.Property: {
      const { first: self0, second: self1 } = self;
      u32Hash(self0, state);
      u32Hash(self1, state);
      return;
    }
    case PlaceKind.Field: {
      const { first: self0, second: self1, third: self2 } = self;
      memberNameHash_364(self0, state);
      state.writeIsize(bitOf(self1 !== null));
      if (self1 !== null) u32Hash(self1, state);
      state.writeIsize(bitOf(self2 !== null));
      if (self2 !== null) u32Hash(self2, state);
      return;
    }
  }
}

/** What may hold a value that is made of its own. */
const enum PlaceKind {
  Variable,
  /** Of the object literal, under the key. */
  Property,
  /** Of the instances of the family, or of the object around the value. */
  Field,
}
type Place =
  | { readonly kind: PlaceKind.Variable; readonly value: SymbolId }
  | { readonly kind: PlaceKind.Property; readonly first: ExprId; readonly second: SemaAtom }
  | { readonly kind: PlaceKind.Field; readonly first: MemberName; readonly second: ClassId | null; readonly third: ExprId | null };

export function followedKeyHash_709(self: FollowedKey, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case FollowedKeyKind.Expr: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case FollowedKeyKind.Symbol: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case FollowedKeyKind.Property: {
      const { first: self0, second: self1 } = self;
      u32Hash(self0, state);
      u32Hash(self1, state);
      return;
    }
    case FollowedKeyKind.AnyProperty: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case FollowedKeyKind.Passed: {
      const { first: self0, second: self1 } = self;
      u32Hash(self0, state);
      state.writeIsize(bitOf(self1 !== null));
      if (self1 !== null) state.writeU32(self1);
      return;
    }
  }
}

export const enum FollowedKeyKind {
  Expr,
  Symbol,
  Property,
  /** All that the object literal holds. */
  AnyProperty,
  /** The name of a method, and the place of its argument. `null` for a setter. */
  Passed,
}
export type FollowedKey =
  | { readonly kind: FollowedKeyKind.Expr; readonly value: ExprId }
  | { readonly kind: FollowedKeyKind.Symbol; readonly value: SymbolId }
  | { readonly kind: FollowedKeyKind.Property; readonly first: ExprId; readonly second: SemaAtom }
  | { readonly kind: FollowedKeyKind.AnyProperty; readonly value: ExprId }
  | { readonly kind: FollowedKeyKind.Passed; readonly first: SemaAtom; readonly second: u32 | null };

class Followed implements Value {
  constructor(
    readonly values: Pinned<Vec<Held>> | null,
    readonly openParameter: OpenParameter | null,
    readonly readsDataFile: boolean,
  ) {}
}

/** The shallowest variable and function in progress that an evaluation has met. */
class MetInProgress implements Value {
  constructor(
    /** A bit for each of the places in progress, from the outermost. The last one stands for all that are deeper. */
    public places: Wide,
    public function_: usize,
  ) {}

  copy(): MetInProgress {
    return new MetInProgress(this.places, this.function_);
  }

  moved(): MetInProgress {
    return new MetInProgress(this.places, this.function_);
  }

  become(this: Pinned<MetInProgress>, other: MetInProgress): void {
    this.places = other.places;
    this.function_ = other.function_;
  }

  meetPlace(this: Pinned<MetInProgress>, place: usize): void {
    "use inline";
    this.places = this.places.or(new Wide(1n, 0n).shl(Math.min(place, MET_IN_PROGRESS_DEEPEST)));
  }

  meetsPlace(this: Pinned<MetInProgress>, place: usize): boolean {
    "use inline";
    return this.places.shr(Math.min(place, MET_IN_PROGRESS_DEEPEST)).and(new Wide(1n, 0n)).equals(new Wide(1n, 0n));
  }

  forgetPlace(this: Pinned<MetInProgress>, place: usize): void {
    "use inline";
    if (place < MET_IN_PROGRESS_DEEPEST) this.places = this.places.and(new Wide(1n, 0n).shl(place).not());
  }
}

const MET_IN_PROGRESS_NONE: Pinned<MetInProgress> = new MetInProgress(new Wide(0n, 0n), USIZE_MAX);

const MET_IN_PROGRESS_DEEPEST: usize = 127;

export class FollowerMode implements Value {
  constructor(
    readonly folder: Folder,
    readonly followsKey: boolean,
    readonly keepsKnownAlternatives: boolean,
    readonly skipsReassignedBindings: boolean,
    readonly trustsImportMeta: boolean,
    readonly followsFields: boolean,
    readonly readsOtherFiles: boolean,
    readonly readsOwnPathsOfOthers: boolean,
    readonly readsOwnExports: boolean,
  ) {}

  equals(followerMode: FollowerMode): boolean {
    return (
      this.folder === followerMode.folder &&
      this.followsKey === followerMode.followsKey &&
      this.keepsKnownAlternatives === followerMode.keepsKnownAlternatives &&
      this.skipsReassignedBindings === followerMode.skipsReassignedBindings &&
      this.trustsImportMeta === followerMode.trustsImportMeta &&
      this.followsFields === followerMode.followsFields &&
      this.readsOtherFiles === followerMode.readsOtherFiles &&
      this.readsOwnPathsOfOthers === followerMode.readsOwnPathsOfOthers &&
      this.readsOwnExports === followerMode.readsOwnExports
    );
  }

  eq(other: FollowerMode): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  hash2(state: Pinned<FxHasher>): void {
    folderHash(this.folder, state);
    state.writeU8(bitOf(this.followsKey));
    state.writeU8(bitOf(this.keepsKnownAlternatives));
    state.writeU8(bitOf(this.skipsReassignedBindings));
    state.writeU8(bitOf(this.trustsImportMeta));
    state.writeU8(bitOf(this.followsFields));
    state.writeU8(bitOf(this.readsOtherFiles));
    state.writeU8(bitOf(this.readsOwnPathsOfOthers));
    state.writeU8(bitOf(this.readsOwnExports));
  }
}

/** What the followers of a file have found out to the end. Each of them adds to it. */
export class Findings implements Value {
  constructor(
    readonly followed: Inline<Pinned<HashMap<[u32, FollowedKey], Followed, typeof OfU32AndFollowedKey>>>,
    readonly callContexts: Inline<Pinned<HashMap<[u32, FnId, u32, u32], u32, typeof OfU32AndFnIdAndU32AndU32>>>,
    readonly keptAsWritten: Inline<Pinned<HashSet<SymbolId, typeof OfSymbolId>>>,
    readonly notKeptAsWritten: Inline<Pinned<HashSet<SymbolId, typeof OfSymbolId>>>,
    readonly askedWhoTakes: Inline<Pinned<HashMap<[ExprId, u32], boolean, typeof OfExprIdAndU32>>>,
    readonly objectsAskedWhetherTheirFunctionsSeeThem: Inline<
      Pinned<
        HashMap<
          ExprId,
          Pinned<Rc<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>, Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>> | null,
          typeof OfExprId
        >
      >
    >,
    readonly storedUnderKeys: Inline<Pinned<HashMap<ExprId, Pinned<StoredUnderKeys>, typeof OfExprId, Records<StoredUnderKeys>>>>,
    readonly storesKnown: Inline<Pinned<HashSet<[ExprId, ExprId], typeof OfExprIdAndExprId>>>,
    /** By the object literal, and whether what is passed is followed. */
    readonly writtenByKey: Inline<
      Pinned<HashMap<[ExprId, boolean], Pinned<Rc<Pinned<WrittenByKey>, Pinned<WrittenByKey>>> | null, typeof OfU32AndBoolean>>
    >,
    /** The expressions that were left where following this used them all up. */
    readonly ranOutFrom: Inline<Pinned<HashMap<[u32, FollowedKey], u32, typeof OfU32AndFollowedKey>>>,
    readonly callsOfResolvers: Inline<Pinned<HashMap<Pinned<Buf>, Pinned<CallsUnderName>, typeof OfBuf, Records<CallsUnderName>>>>,
    public passedSpent: u32,
  ) {}

  become(this: Pinned<Findings>, other: Findings): void {
    this.followed.become(other.followed);
    this.callContexts.become(other.callContexts);
    this.keptAsWritten.become(other.keptAsWritten);
    this.notKeptAsWritten.become(other.notKeptAsWritten);
    this.askedWhoTakes.become(other.askedWhoTakes);
    this.objectsAskedWhetherTheirFunctionsSeeThem.become(other.objectsAskedWhetherTheirFunctionsSeeThem);
    this.storedUnderKeys.become(other.storedUnderKeys);
    this.storesKnown.become(other.storesKnown);
    this.writtenByKey.become(other.writtenByKey);
    this.ranOutFrom.become(other.ranOutFrom);
    this.callsOfResolvers.become(other.callsOfResolvers);
    this.passedSpent = other.passedSpent;
  }

  moved(): Findings {
    return new Findings(
      this.followed.moved(),
      this.callContexts.moved(),
      this.keptAsWritten.moved(),
      this.notKeptAsWritten.moved(),
      this.askedWhoTakes.moved(),
      this.objectsAskedWhetherTheirFunctionsSeeThem.moved(),
      this.storedUnderKeys.moved(),
      this.storesKnown.moved(),
      this.writtenByKey.moved(),
      this.ranOutFrom.moved(),
      this.callsOfResolvers.moved(),
      this.passedSpent,
    );
  }

  static default(): Findings {
    "use inline";
    return new Findings(
      /* followed */ HashMap.default2(OfU32AndFollowedKey),
      /* callContexts */ HashMap.default2(OfU32AndFnIdAndU32AndU32),
      /* keptAsWritten */ HashSet.default2(OfSymbolId),
      /* notKeptAsWritten */ HashSet.default2(OfSymbolId),
      /* askedWhoTakes */ HashMap.default2(OfExprIdAndU32),
      /* objectsAskedWhetherTheirFunctionsSeeThem */ HashMap.default2(OfExprId),
      /* storedUnderKeys */ HashMap.default2_2(OfExprId),
      /* storesKnown */ HashSet.default2(OfExprIdAndExprId),
      /* writtenByKey */ HashMap.default2(OfU32AndBoolean),
      /* ranOutFrom */ HashMap.default2(OfU32AndFollowedKey),
      /* callsOfResolvers */ HashMap.default2_2(OfBuf),
      /* passedSpent */ 0,
    );
  }
}

/** What an object literal writes, as far as its syntax and constants tell. */
class WrittenByKey implements Value {
  constructor(
    /** The place among the properties and the value of the last one under each key. */
    readonly byKey: Inline<Pinned<HashMap<Pinned<Buf>, [usize, ExprId], typeof OfBuf>>>,
    /** The place, the key and the value of those whose key isn't a constant. */
    readonly computed: Inline<Pinned<Vec<[usize, ExprId, ExprId]>>>,
  ) {}

  static default(): WrittenByKey {
    "use inline";
    return new WrittenByKey(HashMap.default2(OfBuf), new Vec<[usize, u32, u32]>());
  }
}

class StoredUnderKeys implements Value {
  constructor(
    readonly inOrder: Inline<Pinned<Vec<[Pinned<Buf>, ExprId]>>>,
    readonly byKey: Inline<Pinned<HashMap<Pinned<Buf>, Pinned<Vec<ExprId>>, typeof OfBuf>>>,
  ) {}

  moved(): StoredUnderKeys {
    return new StoredUnderKeys(this.inOrder.moved(), this.byKey.moved());
  }

  become(this: Pinned<StoredUnderKeys>, other: StoredUnderKeys): void {
    this.inOrder.become(other.inOrder);
    this.byKey.become(other.byKey);
  }

  static default(): StoredUnderKeys {
    "use inline";
    return new StoredUnderKeys(new Vec<[Pinned<Buf>, u32]>(), HashMap.default2(OfBuf));
  }
}

class PlaceInProgress implements Value {
  constructor(
    public place: Place,
    /** How many questions were open where the place was entered. */
    public openQuestions: usize,
    /** What a mention of a property or a variable in progress holds. */
    readonly values: Inline<Pinned<Vec<Held>>>,
    /** What was followed and leans on a place in progress, of which this is the innermost. */
    readonly followed: Inline<Pinned<Vec<[u32, FollowedKey]>>>,
  ) {}

  moved(): PlaceInProgress {
    return new PlaceInProgress(this.place, this.openQuestions, this.values.moved(), this.followed.moved());
  }

  become(this: Pinned<PlaceInProgress>, other: PlaceInProgress): void {
    this.place = other.place;
    this.openQuestions = other.openQuestions;
    this.values.become(other.values);
    this.followed.become(other.followed);
  }
}

export class Follower {
  constructor(
    readonly inputs: Pinned<ScanInputs>,
    readonly writtenNames: Pinned<WrittenNames>,
    readonly dataFileQueries: Pinned<Vec<[SemaAtom, SemaAtom]>>,
    public otherFileQueries: Pinned<Vec<[SemaAtom, SemaAtom]>> | null,
    public ownPathQueries: Pinned<Vec<[SemaAtom, SemaAtom]>> | null,
    public ownExportQueries: Pinned<Vec<SemaAtom>> | null,
    public takesAllAsWritten: boolean,
    public keepsKnownAlternatives: boolean,
    public skipsReassignedBindings: boolean,
    public trustsImportMeta: boolean,
    public followsFields: boolean,
    /** The argument is a list, and what is asked for is what it holds. */
    public needsElements: boolean,
    public hasReadDataFile: boolean,
    /** The last read was of many objects, each of whose properties is kept. */
    public hasReadKeptObjects: boolean,
    public findingsOfFile: Pinned<HashMap<FollowerMode, Pinned<Findings>, typeof OfFollowerMode>> | null,
    readonly findings: Inline<Pinned<Findings>>,
    readonly followed: Inline<Pinned<HashMap<[u32, FollowedKey], Followed, typeof OfU32AndFollowedKey>>>,
    readonly keptAsWritten: Inline<Pinned<HashSet<SymbolId, typeof OfSymbolId>>>,
    readonly unchecked: Inline<Pinned<Vec<SymbolId>>>,
    readonly notKeptSince: Inline<Pinned<Vec<SymbolId>>>,
    readonly storedSince: Inline<Pinned<Vec<[ExprId, ExprId]>>>,
    readonly metInProgress: Inline<Pinned<MetInProgress>>,
    readonly visited: Inline<Pinned<HashSet<FollowedKey, typeof OfFollowedKey>>>,
    public revisitsLeft: u32,
    public hasRevisited: boolean,
    /** What `findValueByItself()` has not found. Remembered once something is followed again. */
    readonly plainExpressions: Inline<Pinned<HashSet<ExprId, typeof OfExprId>>>,
    /** The same of calls: their callees are names, and only what those hold tells what they return. */
    readonly plainCalls: Inline<Pinned<HashSet<ExprId, typeof OfExprId>>>,
    public hasRunOut: boolean,
    public wasEverExhausted: boolean,
    readonly placesInProgress: Inline<Pinned<Records<PlaceInProgress>>>,
    public storesLeft: u32,
    /** The expressions that are left for what other code passes or makes. */
    public passedLeft: u32,
    public isFollowingPassed: boolean,
    readonly failedWhilePassed: Inline<Pinned<HashSet<[u32, FollowedKey], typeof OfU32AndFollowedKey>>>,
    readonly foundWhilePassed: Inline<Pinned<HashMap<ExprId, Pinned<Vec<Held>> | null, typeof OfExprId>>>,
    readonly followedWhileInProgress: Inline<Pinned<HashMap<[u32, FollowedKey], [Followed, Wide], typeof OfU32AndFollowedKey>>>,
    readonly functionsInProgress: Inline<Pinned<Vec<FnId>>>,
    /** Each was reached from the previous one by evaluating only expressions of that call. */
    readonly callsInProgress: Inline<Pinned<Vec<[FnId, IdList<ExprId>]>>>,
    public expressionsLeft: u32,
    public textsLeft: u32,
    public depth: u32,
    readonly followsKey: boolean,
    readonly folder: Folder,
    readonly openParameters: Inline<Pinned<Vec<OpenParameter>>>,
    public standIn: SymbolId | null,
    public standInProperty: SemaAtom | null,
    readonly askedWhoTakes: Inline<Pinned<HashMap<[ExprId, u32], boolean, typeof OfExprIdAndU32>>>,
    readonly askedWhileOpen: Inline<Pinned<Vec<[ExprId, u32]>>>,
    readonly shallowestBeingAsked: Inline<Pinned<HashMap<ExprId, u32, typeof OfExprId>>>,
    readonly functionsWhoseAnswersAreAsked: Inline<Pinned<Vec<[FnId, u32]>>>,
  ) {}

  static new(
    inputs: Pinned<ScanInputs>,
    writtenNames: Pinned<WrittenNames>,
    dataFileQueries: Pinned<Vec<[SemaAtom, SemaAtom]>>,
    followsKey: boolean,
    folder: Folder,
  ): Follower {
    return new Follower(
      inputs,
      writtenNames,
      dataFileQueries,
      /* otherFileQueries */ null,
      /* ownPathQueries */ null,
      /* ownExportQueries */ null,
      /* takesAllAsWritten */ false,
      /* keepsKnownAlternatives */ false,
      /* skipsReassignedBindings */ false,
      /* trustsImportMeta */ false,
      /* followsFields */ false,
      /* needsElements */ false,
      /* hasReadDataFile */ false,
      /* hasReadKeptObjects */ false,
      /* findingsOfFile */ null,
      Findings.default(),
      /* followed */ HashMap.default2(OfU32AndFollowedKey),
      /* keptAsWritten */ HashSet.default2(OfSymbolId),
      /* unchecked */ new Vec<u32>(),
      /* notKeptSince */ new Vec<u32>(),
      /* storedSince */ new Vec<[u32, u32]>(),
      MET_IN_PROGRESS_NONE.copy(),
      /* visited */ HashSet.default2(OfFollowedKey),
      /* revisitsLeft */ maxRevisitedExpressions(inputs.hir, writtenNames.part5),
      /* hasRevisited */ false,
      /* plainExpressions */ HashSet.default2(OfExprId),
      /* plainCalls */ HashSet.default2(OfExprId),
      /* hasRunOut */ false,
      /* wasEverExhausted */ false,
      /* placesInProgress */ new Records<PlaceInProgress>(),
      /* storesLeft */ MOST_STORES_FOLLOWED,
      /* passedLeft */ EXPRESSIONS_FOLLOWED_IN_ANY_FILE,
      /* isFollowingPassed */ false,
      /* failedWhilePassed */ HashSet.default2(OfU32AndFollowedKey),
      /* foundWhilePassed */ HashMap.default2(OfExprId),
      /* followedWhileInProgress */ HashMap.default2(OfU32AndFollowedKey),
      /* functionsInProgress */ new Vec<u32>(),
      /* callsInProgress */ new Vec<[u32, IdList<ExprId>]>(),
      /* expressionsLeft */ mostExpressionsFollowed(inputs.hir),
      /* textsLeft */ MOST_TEXTS_MADE,
      /* depth */ 0,
      followsKey,
      folder,
      new Vec<OpenParameter>(),
      /* standIn */ null,
      /* standInProperty */ null,
      /* askedWhoTakes */ HashMap.default2(OfExprIdAndU32),
      /* askedWhileOpen */ new Vec<[u32, u32]>(),
      /* shallowestBeingAsked */ HashMap.default2(OfExprId),
      /* functionsWhoseAnswersAreAsked */ new Vec<[u32, u32]>(),
    );
  }

  mode(): FollowerMode {
    "use inline";
    return new FollowerMode(
      this.folder,
      this.followsKey,
      this.keepsKnownAlternatives,
      this.skipsReassignedBindings,
      this.trustsImportMeta,
      this.followsFields,
      /* readsOtherFiles */ this.otherFileQueries !== null,
      /* readsOwnPathsOfOthers */ this.ownPathQueries !== null,
      /* readsOwnExports */ this.ownExportQueries !== null,
    );
  }

  valuesOfArgument(argument: ExprId): Pinned<Vec<Held>> | null {
    const mode = this.mode();
    const findingsOfFile = this.findingsOfFile;
    if (findingsOfFile !== null) {
      const i = findingsOfFile.find(mode);
      const findings = i !== null ? pinned(findingsOfFile.rows.remove_2(i)) : null;
      this.findings.become(findings ?? pinned(Findings.default()));
    }
    const values = this.valuesOnceSettled(argument);
    const firstLeft = maxRevisitedExpressions(this.inputs.hir, this.writtenNames.part5);
    const hasVisitedAgain = this.revisitsLeft !== firstLeft;
    if (this.expressionsLeft === 0 && hasVisitedAgain) this.writtenNames.part5 = saturatingAddU32(this.writtenNames.part5, 1);
    if (findingsOfFile !== null) {
      const findings = pinned(this.findings.moved());
      this.findings.become(Findings.default());
      findingsOfFile.insertVec(mode, findings);
    }
    return values;
  }

  valuesOnceSettled(argument: ExprId): Pinned<Vec<Held>> | null {
    for (;;) {
      this.passedLeft = EXPRESSIONS_FOLLOWED_IN_ANY_FILE;
      this.failedWhilePassed.places.clear();
      this.failedWhilePassed.all.length = 0;
      this.foundWhilePassed.clear();
      const values = this.needsElements ? this.valuesOfElements(argument) : this.valuesOf(argument);
      const knownBefore = this.notKeptSince.length;
      const knownBefore2 = this.storedSince.length;
      while (this.unchecked.length > 0) {
        const symbol = this.unchecked.pop();
        if (!this.isKeptAsWritten(symbol) && this.findings.notKeptAsWritten.insert(symbol)) this.notKeptSince.push(symbol);
      }
      const isSettled = this.notKeptSince.length === knownBefore && this.storedSince.length === knownBefore2;
      if (this.wasEverExhausted) {
        this.forgetUnsettled();
        // What was taken to be kept as written needs no proof there.
        if (isSettled || values === null || this.needsNoContentsProof()) return values;
        return null;
      }
      if (isSettled) {
        this.settle();
        return values;
      }
      this.forgetAssumptions();
    }
  }

  forgetAssumptions(): void {
    this.visited.places.clear();
    this.visited.all.length = 0;
    this.followed.clear();
    this.keptAsWritten.places.clear();
    this.keptAsWritten.all.length = 0;
    this.askedWhoTakes.clear();
    this.findings.objectsAskedWhetherTheirFunctionsSeeThem.clear();
  }

  settle(): void {
    const findings = this.findings;
    findings.followed.extendDrain(pinned(this.followed.drain()));
    findings.keptAsWritten.extend2Drain(this.keptAsWritten.drain());
    findings.askedWhoTakes.extendDrain(pinned(this.askedWhoTakes.drain()));
    this.notKeptSince.length = 0;
    this.storedSince.length = 0;
  }

  forgetUnsettled(): void {
    this.forgetAssumptions();
    for (const symbol of this.notKeptSince.drainFrom(0)) this.findings.notKeptAsWritten.remove(symbol);
    const drainFrom = this.storedSince.drainFrom(0);
    for (let i = drainFrom.length - 1; i >= 0; i--) {
      const [literal, value] = drainFrom[i];
      this.findings.storesKnown.remove_2([literal, value]);
      const stored = this.findings.storedUnderKeys.lookUp(literal);
      if (stored !== undefined) {
        const buf = stored.inOrder.length > 0 ? stored.inOrder.pop() : null;
        if (buf !== null) {
          const key = buf[0];
          const values = stored.byKey.lookUp(key);
          if (values !== undefined) {
            if (values.length > 0) values.pop();
          }
        }
      }
    }
  }

  textOf(constant: Constant): Pinned<Text> | null {
    const atoms = this.inputs.atoms;
    if (constant.kind === ConstantKind.String) {
      const text = constant.value;
      return Text.whole(atoms.bytes(text));
    }
    const empty = atoms.intern(NOTHING);
    const template = applyTemplate(atoms, [empty, empty], [constant], USIZE_MAX);
    if (template === null) return null;
    if (template.kind === ConstantKind.String) {
      const text = template.value;
      return Text.whole(atoms.bytes(text));
    }
    return null;
  }

  heldConstant(constant: Constant): Held {
    if (constant.kind === ConstantKind.String) {
      const text = constant.value;
      return { kind: HeldKind.Text, value: Text.whole(this.inputs.atoms.bytes(text)) };
    }
    return { kind: HeldKind.Primitive, value: constant };
  }

  asText(value: Held): Pinned<Text> | null {
    switch (value.kind) {
      case HeldKind.Text:
        return value.value.clone();
      case HeldKind.Primitive: {
        const constant = value.value;
        return this.textOf(constant);
      }
      case HeldKind.Itself:
      case HeldKind.BelowItself:
      case HeldKind.Data:
        return null;
      case HeldKind.Url: {
        const name = value.value;
        return hrefOf(name);
      }
      case HeldKind.Resolved: {
        const { first: name, second: form } = value;
        if (name.end === null && endsWithText(name.start.bytes(), "/")) {
          const starts = startsWithText(name.start.bytes(), "./");
          let start: Pinned<Buf>;
          if (starts) start = name.start.clone();
          else if (!starts && startsWithText(name.start.bytes(), "../")) start = concat(letters("./"), name.start.bytes());
          else return Text.unknown();
          return new Text(start.moved(), /* end */ null, /* startsAtOwnDirectory */ true, /* isFileUrl */ form !== ResolvedForm.Path);
        }
        break;
      }
    }
    this.askWhereFileLies(value);
    return Text.unknown();
  }

  askWhereFileLies(answer: Held): void {
    if (answer.kind === HeldKind.Resolved && (answer.second === ResolvedForm.Path || answer.second === ResolvedForm.Url)) {
      const name = answer.first;
      if (name.end === null && !this.inputs.hir.runsBesideLoader) {
        const calls = this.findings.callsOfResolvers;
        const known = calls.lookUp(name.start);
        if (known === undefined) return;
        const old = known.areAskedFor;
        known.areAskedFor = true;
        if (!old) {
          const iterator: Pinned<Iter<ExprId>> = new Iter<ExprId>(known.calls.all.all(), 0);
          for (let call: ExprId | null = iterator.next(); call !== null; call = iterator.next()) {
            this.askWhereFileOfCallLies(name.start.bytes(), call);
          }
        }
      }
    }
  }

  askWhereFileOfCallLies(name: Bytes, call: ExprId): void {
    "use inline";
    const atoms = this.inputs.atoms;
    const question = atoms.intern(writeQuestionWhereFileLies(call).bytes());
    const asked = atoms.intern(name);
    this.dataFileQueries.push([asked, question]);
  }

  noteCallOfResolver(name: Bytes, call: ExprId): void {
    const calls = this.findings.callsOfResolvers;
    if (!calls.hasBytes(name)) calls.insertRecords(Buf.of(name), CallsUnderName.default());
    const known = calls.lookUpBytes(name);
    if (known === undefined) return;
    if (known.calls.insert(call) && known.areAskedFor) this.askWhereFileOfCallLies(name, call);
  }

  findWhereFileLies(call: ExprId, name: Pinned<Text>, form: ResolvedForm): Held | null {
    const { hir, atoms } = this.inputs;
    if (name.end !== null) return null;
    const question = atoms.intern(writeQuestionWhereFileLies(call).bytes());
    const asked = atoms.intern(name.start.bytes());
    const answers = hir.textsOfDataFiles;
    const all: Lasting<TextOfDataFile[]> = answers !== null ? answers.all() : [];
    const at = searchBy(all, x => orderOf(x.specifier, asked) || orderOf(x.path, question));
    const textOfDataFiles: Lasting<TextOfDataFile[]> = answers !== null ? answers.all() : [];
    const result: usize | null = at instanceof ThrownUsize ? null : at;
    if (result === null) return null;
    const known = textOfDataFiles[result];
    this.dataFileQueries.push([asked, question]);
    const base = pinned(Text.whole(atoms.bytes(known.text)));
    return {
      kind: HeldKind.Text,
      value: new Text(base.start.moved(), base.end, /* startsAtOwnDirectory */ true, form === ResolvedForm.Url),
    };
  }

  valuesApartFromItself(e: ExprId): Pinned<Vec<Held>> | null {
    const values = this.valuesOf(e);
    const helds =
      values !== null ? (!values.all().some(x => x.kind === HeldKind.Itself || x.kind === HeldKind.BelowItself) ? values : null) : null;
    return helds;
  }

  isDead(e: ExprId): boolean {
    return this.inputs.decisions.isDeadExpr(e);
  }

  noteRunOut(): void {
    "use inline";
    this.hasRunOut = true;
    this.wasEverExhausted = true;
  }

  payFor(made: usize): true | null {
    const left: u32 | null = made <= 0xffffffff ? (this.textsLeft >= made ? this.textsLeft - made : null) : null;
    if (left === null) {
      this.noteRunOut();
      return null;
    }
    this.textsLeft = left;
    return true;
  }

  payForPairs(left: usize, right: usize): true | null {
    "use inline";
    const mulUsize = checkedMulUsize(left, right);
    if (mulUsize === null) return null;
    return this.payFor(mulUsize - Math.min(Math.max(left, right), left * right));
  }

  valuesOf(e: ExprId): Pinned<Vec<Held>> | null {
    if (this.expressionsLeft < 1) {
      this.noteRunOut();
      return null;
    }
    this.expressionsLeft -= 1;
    if (this.depth === DEEPEST_EXPRESSION) {
      this.noteRunOut();
      return null;
    }
    this.depth = (this.depth + 1) >>> 0;
    const hir = this.inputs.hir;
    const written = fileInSkipTypeAssertions(hir, e);
    const kind = callSitesExprKind(hir, written);
    let values: Pinned<Vec<Held>> | null;
    if (
      kind !== null &&
      (kind.kind === ExprKindTag.Call ||
        kind.kind === ExprKindTag.New ||
        kind.kind === ExprKindTag.Dot ||
        kind.kind === ExprKindTag.Index ||
        kind.kind === ExprKindTag.Template ||
        kind.kind === ExprKindTag.Binary ||
        kind.kind === ExprKindTag.Cond)
    ) {
      const context = this.canSeeCallsInProgress(written) ? this.callContext() : 0;
      const key: FollowedKey = { kind: FollowedKeyKind.Expr, value: written };
      values = this.followOnce([context, key], written);
    } else {
      values = this.valuesOfWritten(written);
    }
    const values2 = values === null && !this.isFollowingPassed && this.followsAssignments() ? this.valuesPassedTo(written) : values;
    this.depth = (this.depth - 1) >>> 0;
    return values2;
  }

  /** What has no values without what is passed. Each expression is tried once. */
  valuesPassedTo(e: ExprId): Pinned<Vec<Held>> | null {
    const found = this.foundWhilePassed.lookUp(e);
    if (found !== undefined) {
      return found !== null ? vecOf(found.all().map(x => cloneHeld(x))) : null;
    }
    const values = this.followPassed(follower => follower.valuesOfWritten(e));
    let isApart: boolean;
    if (values !== null) {
      isApart = !values.all().some(x => {
        return x.kind === HeldKind.Itself || x.kind === HeldKind.BelowItself;
      });
    } else {
      isApart = true;
    }
    if (isApart && this.callsInProgress.length === 0)
      this.foundWhilePassed.insert_2(e, values !== null ? vecOf(values.all().map(x => cloneHeld(x))) : null);
    return values;
  }

  /** Equal for equal lists of calls in progress. 0 for none. */
  callContext(): u32 {
    let context: u32 = 0;
    const all = this.callsInProgress.all();
    for (const [function_, arguments_] of all) {
      const contexts = this.findings.callContexts;
      const next = ((contexts.rows.keys.length >>> 0) + 1) >>> 0;
      const { start: key2, len: key3 } = arguments_;
      context = contexts.getOrInsert([context, function_, key2, key3], next);
    }
    return context;
  }

  enterPlace(place: Place, values: Pinned<Vec<Held>>): void {
    "use inline";
    const openQuestions = this.countOpenQuestions();
    this.placesInProgress.push(new PlaceInProgress(place, openQuestions, values.moved(), new Vec<[u32, FollowedKey]>()));
  }

  countOpenQuestions(): usize {
    return this.askedWhileOpen.length + this.functionsWhoseAnswersAreAsked.length;
  }

  leavePlace(): void {
    if (this.placesInProgress.length === 0) return;
    const left = this.placesInProgress.pop();
    for (const key of left.followed.all()) {
      const x = this.followedWhileInProgress.find(key);
      if (x !== null) this.followedWhileInProgress.rows.remove_3<[Followed, Wide], Vec<[Followed, Wide]>, [Followed, Wide]>(x);
    }
  }

  /** `met` are the places in progress that the values are made of. While the innermost of them is, they are the same. */
  keepWhileInProgress(key: [u32, FollowedKey], followed: Followed, met: Wide): void {
    const innermost = met.checkedIlog2();
    if (innermost === null) return;
    if (innermost < MET_IN_PROGRESS_DEEPEST && innermost < this.placesInProgress.length) {
      const place = this.placesInProgress.room[innermost];
      place.followed.push(key);
      this.followedWhileInProgress.insert(key, [followed, met]);
    }
  }

  followOnce(key: [u32, FollowedKey], mention: ExprId): Pinned<Vec<Held>> | null {
    let isFollowingPassed = this.isFollowingPassed;
    if (isFollowingPassed) {
      // What has no values may have some of what is passed.
      isFollowingPassed = this.failedWhilePassed.has(key);
    }
    if (isFollowingPassed) return null;
    const x = this.followed.find(key);
    let followed: Followed | null;
    if (x !== null) {
      followed = this.followed.rows.values.room[x];
    } else {
      followed = this.findings.followed.get(key);
    }
    if (followed !== null && (!this.isFollowingPassed || followed.values !== null)) {
      const openParameter = followed.openParameter;
      if (openParameter !== null) this.openParameters.push(openParameter);
      if (followed.readsDataFile) this.hasReadDataFile = true;
      const values = followed.values;
      return values !== null ? vecOf(values.all().map(x => cloneHeld(x))) : null;
    }
    if (this.countOpenQuestions() === 0) {
      const x = this.followedWhileInProgress.find(key);
      if (x !== null) {
        const followed = this.followedWhileInProgress.rows.values.room[x][0];
        const met = this.followedWhileInProgress.rows.values.room[x][1];
        if (!this.isFollowingPassed || followed.values !== null) {
          const openParameter = followed.openParameter;
          if (openParameter !== null) this.openParameters.push(openParameter);
          if (followed.readsDataFile) this.hasReadDataFile = true;
          this.metInProgress.places = this.metInProgress.places.or(met);
          const values = followed.values;
          return values !== null ? vecOf(values.all().map(x => cloneHeld(x))) : null;
        }
      }
    }
    const leftBefore = this.expressionsLeft;
    const ranOutFrom = this.findings.ranOutFrom.get(key);
    if (ranOutFrom !== null && leftBefore <= ranOutFrom) {
      this.expressionsLeft = 0;
      this.noteRunOut();
      return null;
    }
    if (!this.isFollowingPassed && !this.visited.insert(key[1])) {
      if (this.revisitsLeft < 1) {
        this.expressionsLeft = 0;
        this.noteRunOut();
        return null;
      }
      this.revisitsLeft -= 1;
      this.hasRevisited = true;
    }
    const opened = this.openParameters.length;
    const variables = this.placesInProgress.length;
    const functions = this.functionsInProgress.length;
    const metBefore = pinned(this.metInProgress.moved());
    this.metInProgress.become(MET_IN_PROGRESS_NONE);
    const hadRunOut = this.hasRunOut;
    this.hasRunOut = false;
    const didReadDataFile = this.hasReadDataFile;
    this.hasReadDataFile = false;
    const didReadKeptObjects = this.hasReadKeptObjects;
    this.hasReadKeptObjects = false;
    const keyX = key[1];
    let values: Pinned<Vec<Held>> | null;
    switch (keyX.kind) {
      case FollowedKeyKind.Expr: {
        const written = keyX.value;
        values = this.valuesOfWritten(written);
        break;
      }
      case FollowedKeyKind.Symbol: {
        const symbol = keyX.value;
        values = this.valuesOfSymbol(mention, symbol);
        break;
      }
      case FollowedKeyKind.Property: {
        const { first: literal, second: key } = keyX;
        values = this.valuesOfProperty(literal, key);
        break;
      }
      case FollowedKeyKind.AnyProperty: {
        const literal = keyX.value;
        values = this.valuesOfAnyProperty(literal);
        break;
      }
      case FollowedKeyKind.Passed: {
        const { first: member, second: place } = keyX;
        values = this.valuesPassedUnderMember(member, place);
        break;
      }
    }
    const values2 = values !== null && (!this.isFollowingPassed || values.length <= MOST_VALUES_JOINED) ? values : null;
    const met = pinned(this.metInProgress.copy());
    const metAround =
      variables < MET_IN_PROGRESS_DEEPEST ? met.places.and(new Wide(1n, 0n).shl(variables).sub(new Wide(1n, 0n))) : met.places;
    const dependsOnlyOnItself = metAround.isZero() && met.function_ >= functions;
    // Where nothing needs to be proven, values do not lean on an open question, and what an answer finds stored is followed again.
    const isAsking = !this.needsNoContentsProof() && (this.askedWhileOpen.length !== 0 || this.functionsWhoseAnswersAreAsked.length !== 0);
    // What is made of properties that are kept is made of them again instead of being kept for each expression that reads it.
    const old = this.hasReadKeptObjects;
    this.hasReadKeptObjects = didReadKeptObjects;
    const isReadAgain = old && this.readsMember(key[1]) && values2 !== null && values2.length > MOST_VALUES_KEPT_FOR_READ;
    if (isReadAgain) this.visited.removeFollowedKey(key[1]);
    if (met.function_ >= functions && !this.hasRunOut && !isAsking && !isReadAgain) {
      const followed = new Followed(
        values2 !== null ? vecOf(values2.all().map(x => cloneHeld(x))) : null,
        opened < this.openParameters.length ? this.openParameters.room[opened] : null,
        this.hasReadDataFile,
      );
      if (dependsOnlyOnItself) this.followed.insert(key, followed);
      else this.keepWhileInProgress(key, followed, metAround);
    }
    if (dependsOnlyOnItself && this.expressionsLeft === 0 && !this.isFollowingPassed) {
      const x = this.findings.ranOutFrom.findOrInsert(key, 0);
      this.findings.ranOutFrom.rows.values.room[x] = Math.max(leftBefore, this.findings.ranOutFrom.rows.values.room[x]);
    }
    if (this.isFollowingPassed && values2 === null) this.failedWhilePassed.insert(key);
    this.metInProgress.become(new MetInProgress(metBefore.places.or(metAround), Math.min(metBefore.function_, met.function_)));
    this.hasRunOut = hadRunOut || this.hasRunOut;
    this.hasReadDataFile = didReadDataFile || this.hasReadDataFile;
    return values2;
  }

  readsMember(key: FollowedKey): boolean {
    if (key.kind === FollowedKeyKind.Expr) {
      const e = key.value;
      const kind = callSitesExprKind(this.inputs.hir, e);
      if (kind !== null && (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) return true;
    }
    return false;
  }

  /** What `e` holds wherever it stands. */
  findValueByItself(e: ExprId): Held | null {
    const { hir, bound } = this.inputs;
    const constant = this.inputs.decisions.constant(hir, e);
    if (constant.kind === FoldedValueKind.Constant || constant.kind === FoldedValueKind.ConstantOutsideDeadZone) {
      const constant2 = constant.value;
      return this.heldConstant(constant2);
    }
    if (this.namesOwnDirectory(e)) {
      const base = pinned(Text.whole(letters(".")));
      return {
        kind: HeldKind.Text,
        value: new Text(base.start.moved(), base.end, /* startsAtOwnDirectory */ true, base.isFileUrl),
      };
    }
    const ownFile = this.findOwnFile(e);
    if (ownFile !== null) return { kind: HeldKind.Text, value: ownFile };
    if (isProcess(hir, bound, e, [globalThis, global])) return { kind: HeldKind.Process };
    const kind = callSitesExprKind(hir, e);
    const mayBeExport = kind !== null && (kind.kind === ExprKindTag.Ident || (kind.kind === ExprKindTag.Dot && kind.chain === Chain.No));
    if (mayBeExport && this.namesPathSeparator(e)) return { kind: HeldKind.Text, value: Text.whole(letters("/")) };
    return (this.followsKey || this.trustsImportMeta) && isFreeName(hir, bound, e, [KNOWN_undefined])
      ? { kind: HeldKind.Primitive, value: { kind: ConstantKind.Undefined } }
      : null;
  }

  valuesOfWritten(e: ExprId): Pinned<Vec<Held>> | null {
    const hir = this.inputs.hir;
    const e2 = fileInSkipTypeAssertions(hir, e);
    if (!this.plainExpressions.has(e2)) {
      const value = this.findValueByItself(e2);
      if (value !== null) return vecOf<Held>([value]);
      if (this.hasRevisited) this.plainExpressions.insert(e2);
    }
    const kind = callSitesExprKind(hir, e2);
    if (kind === null) return null;
    const isBornHere =
      kind.kind === ExprKindTag.Call ||
      kind.kind === ExprKindTag.New ||
      kind.kind === ExprKindTag.Array ||
      kind.kind === ExprKindTag.Object;
    const canSeeCallsInProgress = this.canSeeCallsInProgress(e2);
    let values: Pinned<Vec<Held>> | null;
    if (canSeeCallsInProgress) {
      values = this.valuesOfKind(e2);
    } else {
      const calls = pinned(this.callsInProgress.taken());
      const values2 = this.valuesOfKind(e2);
      this.callsInProgress.become(calls);
      values = values2;
    }
    if (values === null) return null;
    const layers = isBornHere ? countLayersThatCanBeChanged(values.all()) : 0;
    // Asking finds what is stored there, also where no proof is needed.
    let holds: boolean = this.takesAllAsWritten || this.isFollowingPassed;
    if (!holds) {
      const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([0, layers]);
      const from = ref.value[0];
      const end = ref.value[1];
      holds = allFrom(from, end, i => this.asksWhoTakes(e2, i));
    }
    const isAsWritten = holds || this.needsNoContentsProof();
    return isAsWritten ? values : null;
  }

  /** What an object is given later is one more alternative, and those that can't be resolved are left out. */
  needsNoContentsProof(): boolean {
    return this.takesAllAsWritten || (this.followsFields && this.keepsKnownAlternatives);
  }

  /** Returns false if `e` may hold what an earlier call stored: a variable, a property, an element, a closure. */
  canSeeCallsInProgress(e: ExprId): boolean {
    const kind = callSitesExprKind(this.inputs.hir, e);
    if (
      kind !== null &&
      (kind.kind === ExprKindTag.Template ||
        kind.kind === ExprKindTag.Binary ||
        kind.kind === ExprKindTag.Cond ||
        kind.kind === ExprKindTag.Call)
    )
      return true;
    if (kind !== null && kind.kind === ExprKindTag.Ident) return this.findArgumentsInProgress(e) !== null;
    return false;
  }

  /** The arguments of the innermost call in progress, where `name` mentions a parameter of the called function that is never assigned. */
  findArgumentsInProgress(name: ExprId): IdList<ExprId> | null {
    const bound = this.inputs.bound;
    if (this.callsInProgress.length === 0) return null;
    const [called, arguments_] = this.callsInProgress.room[this.callsInProgress.length - 1];
    const binding = bound.binding(name);
    if (binding.kind !== BindingTag.Symbol) return null;
    const parameter = binding.value;
    const followedParameter = this.findFollowedParameter(name);
    let function_: FnId;
    if (followedParameter !== null) {
      const followedParameterFunction = followedParameter[0];
      function_ = followedParameterFunction;
    } else {
      const restParameter = this.findRestParameter(name);
      if (restParameter === null) return null;
      function_ = restParameter[0];
    }
    const isFollowed = bound.isStableBinding(parameter) || this.isFollowingPassed;
    return function_ === called && isFollowed ? arguments_ : null;
  }

  valuesOfKind(e: ExprId): Pinned<Vec<Held>> | null {
    const { hir, atoms } = this.inputs;
    const kind = callSitesExprKind(hir, e);
    if (kind === null) return null;
    switch (kind.kind) {
      case ExprKindTag.Template:
        return this.valuesOfTemplate(kind.exprs);
      case ExprKindTag.Binary:
        return this.valuesOfBinary(kind.op, kind.left, kind.right);
      case ExprKindTag.Cond: {
        const branches2 = fileInBranches(hir, kind.branches);
        return this.valuesOfAny([branches2.yes, branches2.no]);
      }
      case ExprKindTag.Assign:
        if (kind.op === 255) return this.valuesOf(kind.value);
        break;
      case ExprKindTag.Ident:
        return this.valuesOfName(e);
      case ExprKindTag.Dot:
        return this.valuesOfMember(e, kind.chain);
      case ExprKindTag.Index:
        return this.valuesOfMember(e, kind.chain);
      case ExprKindTag.Call: {
        const call = kind.value;
        return this.valuesOfCall(e, hir.calls[call]);
      }
      case ExprKindTag.New: {
        const call = kind.value;
        if (this.isConstructionOfSet(hir.calls[call])) return this.valuesOfNewSet(hir.calls[call]);
        const call2 = kind.value;
        if (this.isMapConstruction(hir.calls[call2])) return this.valuesOfNewMap(hir.calls[call2]);
        const call3 = kind.value;
        return this.valuesOfNewUrl(hir.calls[call3]);
      }
      case ExprKindTag.TaggedTemplate: {
        const call = kind.value;
        return this.valuesOfRawTemplate(call);
      }
      case ExprKindTag.Array:
        return this.valuesOfList(kind.value);
      case ExprKindTag.Object:
        return vecOf<Held>([{ kind: HeldKind.Object, value: e }]);
      case ExprKindTag.Fn: {
        const function_ = kind.value;
        return vecOf<Held>([{ kind: HeldKind.Function, value: function_ }]);
      }
      case ExprKindTag.ImportMeta:
        if (this.trustsImportMeta && this.folder === Folder.OfFile) return vecOf<Held>([{ kind: HeldKind.ImportMeta }]);
        break;
      case ExprKindTag.Regex: {
        const pattern = kind.pattern;
        if (atoms.bytes(kind.flags).length === 0) {
          const plainPattern = findPlainPattern(atoms.bytes(pattern));
          if (plainPattern === null) return null;
          return vecOf<Held>([plainPattern]);
        }
        break;
      }
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Minus) {
          const valuesOf = this.valuesOf(kind.operand);
          if (valuesOf === null) return null;
          const all = valuesOf.all();
          const vec = pinned(new Vec<Held>());
          const found = all.every(item => {
            const held: Held | null =
              item.kind === HeldKind.Primitive && item.value.kind === ConstantKind.Number
                ? { kind: HeldKind.Primitive, value: { kind: ConstantKind.Number, value: -item.value.value } }
                : null;
            if (held !== null) vec.push(held);
            return held !== null;
          });
          return found ? vec : null;
        }
        break;
    }
    return null;
  }

  valuesOfAlternative(e: ExprId): Pinned<Vec<Held>> | null {
    "use inline";
    const values = this.valuesOf(e);
    if (this.keepsKnownAlternatives) return values ?? pinned(new Vec<Held>());
    return values;
  }

  valuesOfAny(written: [ExprId, ExprId]): Pinned<Vec<Held>> | null {
    const values = pinned(Distinct.new<Held>());
    const all: Lasting<u32[]> = [written[0], written[1]];
    for (const e of all) {
      if (this.isDead(e)) continue;
      const valuesOfAlternative = this.valuesOfAlternative(e);
      if (valuesOfAlternative === null) return null;
      for (const value of valuesOfAlternative.all()) add(values, value);
      if (this.isFollowingPassed && values.all.length > MOST_VALUES_JOINED) return null;
    }
    return values.all;
  }

  valuesOfAnyLasting(written: Lasting<ExprId[]>): Pinned<Vec<Held>> | null {
    const values = pinned(Distinct.new<Held>());
    for (const e of written) {
      if (this.isDead(e)) continue;
      const valuesOfAlternative = this.valuesOfAlternative(e);
      if (valuesOfAlternative === null) return null;
      for (const value of valuesOfAlternative.all()) add(values, value);
      if (this.isFollowingPassed && values.all.length > MOST_VALUES_JOINED) return null;
    }
    return values.all;
  }

  valuesOfAnyVec(written: Pinned<Vec<ExprId>>): Pinned<Vec<Held>> | null {
    const values = pinned(Distinct.new<Held>());
    for (const e of written.all()) {
      if (this.isDead(e)) continue;
      const valuesOfAlternative = this.valuesOfAlternative(e);
      if (valuesOfAlternative === null) return null;
      for (const value of valuesOfAlternative.all()) add(values, value);
      if (this.isFollowingPassed && values.all.length > MOST_VALUES_JOINED) return null;
    }
    return values.all;
  }

  namesWorkingDirectory(e: ExprId): boolean {
    const { hir, bound, atoms } = this.inputs;
    const kind = callSitesExprKind(hir, e);
    if (!(kind !== null && kind.kind === ExprKindTag.Call)) return false;
    const call = kind.value;
    const call2 = hir.calls[call];
    if (call2.chain !== Chain.No || call2.args.len !== 0) return false;
    const callee = fileInSkipTypeAssertions(hir, call2.callee);
    const exportOf = this.findExportOf(callee, NAMES_WORKING_DIRECTORY_TABLE);
    if (exportOf !== null && isText(atoms.bytes(exportOf), "cwd")) return true;
    const key = fileInMemberKey(hir, callee);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const object = key[0];
      const name = getValueOfMemberKey(key[1]);
      if (isText(atoms.bytes(name), "cwd") && isProcess(hir, bound, object, [globalThis, global])) return true;
    }
    return false;
  }

  namesOwnDirectory(e: ExprId): boolean {
    const { hir, bound } = this.inputs;
    switch (this.folder) {
      case Folder.OfFile:
        break;
      case Folder.WorkingDirectory:
        return this.namesWorkingDirectory(e);
      default:
        return false;
    }
    if (isFreeCommonJs(hir, bound, e, CommonJsVariable.Dirname)) return !mayBeModified(hir, bound, CommonJsVariable.Dirname);
    const kind = callSitesExprKind(hir, e);
    if (kind !== null && kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      const call2 = hir.calls[call];
      return (
        call2.args.len === 1 &&
        this.findExportOf(call2.callee, NAMES_OWN_DIRECTORY_TABLE) === meta_dirname &&
        (madeRequiresNamesOwnFile(hir, bound, fileInIdAt(hir, call2.args, 0)) ||
          this.namesOwnModuleBy(fileInIdAt(hir, call2.args, 0), meta_filename))
      );
    }
    if (this.namesOwnModuleBy(e, atomPath)) return true;
    const exprKind2 = callSitesExprKind(hir, e);
    let holds: boolean = false;
    if (exprKind2 !== null && exprKind2.kind === ExprKindTag.Dot && exprKind2.chain === Chain.No) {
      const { obj, name } = exprKind2;
      if (name === meta_dir || name === meta_dirname) {
        const kind = callSitesExprKind(hir, fileInSkipTypeAssertions(hir, obj));
        if (kind !== null && kind.kind === ExprKindTag.ImportMeta) holds = true;
      }
    }
    return holds && !this.importMetaMayBeModified();
  }

  importMetaMayBeModified(): boolean {
    return !this.trustsImportMeta && this.inputs.bound.importMetaMayBeModified();
  }

  spellOwnFile(): Pinned<Buf> | null {
    const ownName = this.inputs.file.ownName;
    const isPlain2 = ownName.length !== 0 && ownName.every(x => isAsciiAlphanumeric(x) || x === 46 || x === 45 || x === 95);
    return isPlain2 && this.folder === Folder.OfFile ? concat(letters("./"), ownName) : null;
  }

  /** `module.filename` and `module.path`, unless what they are is to be proven. */
  namesOwnModuleBy(e: ExprId, property: SemaAtom): boolean {
    const { hir, bound } = this.inputs;
    let holds: boolean = this.needsNoContentsProof() && this.folder === Folder.OfFile;
    if (holds) {
      const kind = callSitesExprKind(hir, fileInSkipTypeAssertions(hir, e));
      const it =
        kind !== null &&
        kind.kind === ExprKindTag.Dot &&
        kind.chain === Chain.No &&
        kind.name === property &&
        isFreeCommonJs(hir, bound, fileInSkipTypeAssertions(hir, kind.obj), CommonJsVariable.Module);
      holds = it;
    }
    return holds && !mayBeModified(hir, bound, CommonJsVariable.Module);
  }

  findOwnFile(e: ExprId): Pinned<Text> | null {
    const { hir, bound } = this.inputs;
    let isFileUrl: boolean;
    if (isFreeCommonJs(hir, bound, e, CommonJsVariable.Filename)) {
      if (mayBeModified(hir, bound, CommonJsVariable.Filename)) return null;
      isFileUrl = false;
    } else if (this.namesOwnModuleBy(e, meta_filename)) {
      isFileUrl = false;
    } else {
      const kind = callSitesExprKind(hir, e);
      if (!(kind !== null && kind.kind === ExprKindTag.Dot && kind.chain === Chain.No)) return null;
      const { obj, name } = kind;
      const exprKind2 = callSitesExprKind(hir, fileInSkipTypeAssertions(hir, obj));
      const isOfImportMeta = exprKind2 !== null && exprKind2.kind === ExprKindTag.ImportMeta;
      const isOwnFile = name === url || name === meta_filename || name === atomPath;
      if (!isOfImportMeta || !isOwnFile || this.importMetaMayBeModified()) return null;
      isFileUrl = name === url;
    }
    const spellOwnFile = this.spellOwnFile();
    if (spellOwnFile === null) return null;
    const base = pinned(Text.whole(spellOwnFile.bytes()));
    return new Text(base.start.moved(), base.end, /* startsAtOwnDirectory */ true, isFileUrl);
  }

  joinParts(parts: Lasting<Pinned<Vec<Held>>[]>): Pinned<Vec<Held>> | null {
    const maxBytes = this.inputs.fold.maxStringBytes;
    let left = parts;
    let only: Pinned<Vec<Held>> | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const part = left2[0];
      const item = part.length === 1 ? part.room[0] : null;
      if (part.length === 1 && item !== null && item.kind === HeldKind.Text && item.value.len() === 0 && item.value.end === null) continue;
      only = part;
      break;
    }
    let helds: Pinned<Vec<Held>> | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const part = left2[0];
      const item = part.length === 1 ? part.room[0] : null;
      if (part.length === 1 && item !== null && item.kind === HeldKind.Text && item.value.len() === 0 && item.value.end === null) continue;
      helds = part;
      break;
    }
    if (only !== null && helds === null) {
      const texts = textsOfAnswers(only);
      if (texts !== null) return texts;
    }
    let joined: Pinned<Records<Text>> = recordsOver(recordsOf([Text.whole(NOTHING)]));
    for (let index = 0; index < parts.length; index++) {
      const part = parts[index];
      if (this.payForPairs(joined.length, part.length) === null) return null;
      const longer = pinned(Distinct.from<Pinned<Text>, Records<Text>>(roomyRecords<Text>(joined.length * part.length)));
      for (const item of joined.all()) {
        for (const item2 of part.all()) {
          const next = this.asText(item2);
          if (next === null) return null;
          let text: Pinned<Text>;
          if (index === 0) {
            text = next;
          } else {
            const text2 = pinned(item.clone());
            text2.push(next);
            text = text2;
          }
          if (text.len() > maxBytes) return null;
          longer.addText(text);
        }
      }
      joined = longer.all;
    }
    const all = joined.all();
    const vec = pinned(new Vec<Held>());
    vec.reserve(all.length);
    for (const item of all) vec.push({ kind: HeldKind.Text, value: item });
    return vec;
  }

  valuesOfTemplate(exprs: IdList<ExprId>): Pinned<Vec<Held>> | null {
    const { hir, atoms } = this.inputs;
    const range = fileInTemplateTexts(hir, exprs).range();
    const all = hir.ids;
    const [from, to] = range;
    const vec: Pinned<Vec<SemaAtom>> = new Vec<u32>();
    vec.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) vec.push(atomFrom(all[i]));
    let texts = vec.all();
    const parts = pinned(roomy<Pinned<Vec<Held>>>(2 * exprs.len + 1));
    const left = texts;
    if (left.length > 0) texts = subarray(left, 1);
    const helds: Pinned<Vec<Held>> | null =
      left.length > 0 ? vecOf([{ kind: HeldKind.Text, value: Text.whole(atoms.bytes(left[0])) }]) : null;
    if (helds !== null) parts.push(helds);
    const exprsRange = exprs.range();
    const ids = hir.ids;
    const [exprsRangeFrom, exprsRangeTo] = exprsRange;
    const count = Math.min(exprsRangeTo - exprsRangeFrom, texts.length);
    for (let i = 0; i < count; i++) {
      const substitution = exprIdFrom(ids[exprsRangeFrom + i]);
      const text = texts[i];
      parts.push(this.valuesApartFromItself(substitution) ?? someText());
      parts.push(vecOf([{ kind: HeldKind.Text, value: Text.whole(atoms.bytes(text)) }]));
    }
    return this.joinParts(parts.all());
  }

  /** `` String.raw`a${b}` `` without escapes. */
  valuesOfRawTemplate(call: CallId): Pinned<Vec<Held>> | null {
    const { hir, bound, atoms } = this.inputs;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const key = fileInMemberKey(hir, callee);
    if (key === null) return null;
    if (key[1].kind !== MemberKeyKind.Name) return null;
    const string_ = key[0];
    const method = getValueOfMemberKey(key[1]);
    const isRaw =
      this.needsNoContentsProof() &&
      isText(atoms.bytes(method), "raw") &&
      isFreeName(hir, bound, fileInSkipTypeAssertions(hir, string_), [KNOWN_String]);
    const template = fileInTemplateOf(hir, call);
    const kind = callSitesExprKind(hir, template);
    if (kind === null) return null;
    if (kind.kind !== ExprKindTag.Template) return null;
    const exprs = kind.exprs;
    const start = hir.exprs[template].pos;
    const end = hir.exprs[template].end;
    const all = cowDeref_U8s(hir.text);
    if (!(start <= end && end <= all.length)) return null;
    const written = cut(all, start, end);
    if (isRaw && !containsChar(written, ch("\\"))) return this.valuesOfTemplate(exprs);
    return null;
  }

  valuesOfBinary(op: BinOp, left: ExprId, right: ExprId): Pinned<Vec<Held>> | null {
    switch (op) {
      case BinOp.Add: {
        const operands = this.valuesApartFromItself(left);
        const operands2 = this.valuesApartFromItself(right);
        if (operands !== null && operands2 !== null) return this.addValues(operands, operands2);
        if (operands !== null && operands2 === null) {
          if (operands.all().every(x => x.kind === HeldKind.Text || x.kind === HeldKind.Url)) return this.addValues(operands, someText());
        }
        if (operands === null && operands2 !== null) {
          if (
            operands2.all().every(x => {
              return x.kind === HeldKind.Text || x.kind === HeldKind.Url;
            })
          ) {
            return this.addValues(someText(), operands2);
          }
        }
        return null;
      }
      case BinOp.Comma:
        return this.valuesOf(right);
      case BinOp.Or:
      case BinOp.And:
      case BinOp.Nullish: {
        const values2 = this.valuesOfAlternative(left);
        if (values2 === null) return null;
        values2.retain(value => this.mayBeResultOfLeft(op, value));
        const values = pinned(Distinct.from<Held>(values2));
        if (!this.isDead(right)) {
          const valuesOfAlternative = this.valuesOfAlternative(right);
          if (valuesOfAlternative === null) return null;
          for (const value of valuesOfAlternative.all()) add(values, value);
        }
        return values.all;
      }
      default:
        return null;
    }
  }

  mayBeResultOfLeft(op: BinOp, value: Held): boolean {
    let mayBeTruthy: boolean;
    let mayBeFalsy: boolean;
    let mayBeNullish: boolean;
    switch (value.kind) {
      case HeldKind.Text: {
        const text = value.value;
        if (text.end === null) {
          mayBeTruthy = text.start.length !== 0;
          mayBeFalsy = text.start.length === 0;
          mayBeNullish = false;
          break;
        }
        const text2 = value.value;
        mayBeTruthy = true;
        mayBeFalsy = text2.len() === 0;
        mayBeNullish = false;
        break;
      }
      case HeldKind.Primitive:
        if (value.value.kind === ConstantKind.Undefined || value.value.kind === ConstantKind.Null) {
          mayBeTruthy = false;
          mayBeFalsy = true;
          mayBeNullish = true;
          break;
        }
        mayBeTruthy = true;
        mayBeFalsy = true;
        mayBeNullish = false;
        break;
      case HeldKind.Other:
        mayBeTruthy = true;
        mayBeFalsy = true;
        mayBeNullish = false;
        break;
      case HeldKind.Itself:
      case HeldKind.BelowItself:
        mayBeTruthy = true;
        mayBeFalsy = true;
        mayBeNullish = true;
        break;
      default:
        mayBeTruthy = true;
        mayBeFalsy = false;
        mayBeNullish = false;
    }
    if (op === BinOp.Or) return mayBeTruthy;
    if (op === BinOp.And) return mayBeFalsy;
    return !mayBeNullish;
  }

  addValues(left: Pinned<Vec<Held>>, right: Pinned<Vec<Held>>): Pinned<Vec<Held>> | null {
    const { atoms, fold } = this.inputs;
    const sums = pinned(Distinct.new<Held>());
    if (this.payForPairs(left.length, right.length) === null) return null;
    for (const part of left.all()) {
      for (const item of right.all()) {
        let sum: Pinned<Vec<Held>>;
        if (part.kind === HeldKind.Primitive && item.kind === HeldKind.Primitive) {
          const left = part.value;
          const right = item.value;
          const sum2 = applyBinary(atoms, BinOp.Add, [left, right], fold.maxStringBytes);
          if (sum2 === null) return null;
          sum = vecOf([this.heldConstant(sum2)]);
        } else if (part.kind === HeldKind.Text || item.kind === HeldKind.Text) {
          const joinParts = this.joinParts([vecOf([cloneHeld(part)]), vecOf([cloneHeld(item)])]);
          if (joinParts === null) return null;
          sum = joinParts;
        } else {
          return null;
        }
        for (const value of sum.all()) add(sums, value);
      }
    }
    return sums.all;
  }

  valuesOfList(items: IdList<ExprId>): Pinned<Vec<Held>> | null {
    const hir = this.inputs.hir;
    const places = pinned(roomy<Pinned<Vec<Held>>>(items.len));
    let holdsSpread: boolean = false;
    const range = items.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const item = exprIdFrom(all[i]);
      const kind = callSitesExprKind(hir, item);
      if (kind === null) return null;
      let helds: Pinned<Vec<Held>>;
      if (kind.kind === ExprKindTag.Missing) {
        helds = vecOf([{ kind: HeldKind.Primitive, value: { kind: ConstantKind.Undefined } }]);
      } else if (kind.kind === ExprKindTag.Spread) {
        const spread = kind.value;
        holdsSpread = true;
        const valuesOfElements = this.valuesOfElements(spread);
        if (valuesOfElements === null) return null;
        helds = valuesOfElements;
      } else {
        helds = this.valuesApartFromItself(item) ?? someText();
      }
      places.push(helds);
    }
    if (!holdsSpread) return vecOf<Held>([{ kind: HeldKind.List, value: places }]);
    const held = pinned(Distinct.new<Held>());
    for (const part of places.all()) {
      for (const value of part.all()) add(held, value);
    }
    return vecOf<Held>([{ kind: HeldKind.ListOf, value: held.all }]);
  }

  isConstructionOfSet(call: Call): boolean {
    const { hir, bound, atoms } = this.inputs;
    const callee = fileInSkipTypeAssertions(hir, call.callee);
    return isFreeName(hir, bound, callee, [atoms.intern(letters("Set"))]);
  }

  valuesOfNewSet(call: Call): Pinned<Vec<Held>> | null {
    const range = call.args.range();
    const all = this.inputs.hir.ids;
    const [from, to] = range;
    let arguments_ = subarray(all, from, to);
    const left = arguments_;
    if (left.length > 0) arguments_ = subarray(left, 1);
    const list = left.length > 0 ? left[0] : null;
    const left2 = arguments_;
    if (left2.length > 0) arguments_ = subarray(left2, 1);
    let held: Pinned<Vec<Held>>;
    if (list === null) {
      held = new Vec<Held>();
    } else if (list !== null && left2.length === 0) {
      const valuesOfElements = this.valuesOfElements(list);
      if (valuesOfElements === null) return null;
      held = valuesOfElements;
    } else {
      return null;
    }
    return vecOf<Held>([{ kind: HeldKind.SetOf, value: held }]);
  }

  /** Maps are followed only where nothing needs to be proven. */
  isMapConstruction(call: Call): boolean {
    const { hir, bound } = this.inputs;
    const callee = fileInSkipTypeAssertions(hir, call.callee);
    return this.isFollowingPassed && isFreeName(hir, bound, callee, [KNOWN_Map]);
  }

  valuesOfNewMap(call: Call): Pinned<Vec<Held>> | null {
    const range = call.args.range();
    const all = this.inputs.hir.ids;
    const [from, to] = range;
    let arguments_ = subarray(all, from, to);
    const left = arguments_;
    if (left.length > 0) arguments_ = subarray(left, 1);
    const list = left.length > 0 ? left[0] : null;
    const left2 = arguments_;
    if (left2.length > 0) arguments_ = subarray(left2, 1);
    let entries: Pinned<Vec<Held>>;
    if (list === null) entries = new Vec<Held>();
    else if (list !== null && left2.length === 0) entries = this.valuesOfElements(list) ?? pinned(new Vec<Held>());
    else return null;
    const helds = entries.all();
    const entries2 = pinned(new Vec<Held>());
    for (const held of helds) {
      if (!(held.kind === HeldKind.List && held.value.length === 2)) continue;
      entries2.push(held);
    }
    return vecOf<Held>([{ kind: HeldKind.MapOf, value: Rc.of<Pinned<Vec<Held>>, Pinned<Vec<Held>>>(entries2) }]);
  }

  addEntriesSet(symbol: SymbolId, values: Pinned<Vec<Held>>): Vec<Held> {
    if (!values.all().some(x => x.kind === HeldKind.MapOf)) return values.moved();
    const follow = (follower: Follower): Pinned<Vec<Held>> | null => follower.entriesAfterSets(symbol, values);
    return (this.followPassed(follow) ?? values).moved();
  }

  /** `map.set(key, value)` */
  entriesAfterSets(symbol: SymbolId, values: Pinned<Vec<Held>>): Vec<Held> {
    const { hir, bound } = this.inputs;
    const entries = pinned(Distinct.new<Held>());
    for (const value of values.all()) {
      if (value.kind === HeldKind.MapOf) {
        const held = value.value;
        for (const item of held.it.value.all()) add(entries, cloneHeld(item));
      }
    }
    for (const mention of this.mentionsOf(symbol).all()) {
      const parentOfExpr = bound.parentOfExpr(mention);
      if (parentOfExpr.kind !== ParentKind.Expr) continue;
      const member = parentOfExpr.value;
      const key = fileInMemberKey(hir, member);
      if (!(key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === KNOWN_set)) continue;
      const object = key[0];
      const callOfMember = this.findCallOfMember(member);
      if (callOfMember === null) continue;
      const call = callOfMember[1];
      const range = call.args.range();
      const ids = hir.ids;
      const [from, to] = range;
      const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
      vec.reserve(Math.max(to - from, 0));
      for (let i = from; i < to; i++) vec.push(exprIdFrom(ids[i]));
      let arguments_ = vec.all();
      const x = object === mention;
      const left = arguments_;
      if (left.length > 0) arguments_ = subarray(left, 1);
      const leftKey = left.length > 0 ? left[0] : null;
      const left2 = arguments_;
      if (left2.length > 0) arguments_ = subarray(left2, 1);
      const value = left2.length > 0 ? left2[0] : null;
      const left3 = arguments_;
      if (left3.length > 0) arguments_ = subarray(left3, 1);
      if (x && leftKey !== null && value !== null && left3.length === 0) {
        const key = this.valuesApartFromItself(leftKey) ?? pinned(new Vec<Held>());
        const vec = this.valuesApartFromItself(value) ?? pinned(new Vec<Held>());
        add(entries, { kind: HeldKind.List, value: pinned(vecOf([key, vec])) });
      }
    }
    return vecOf<Held>([{ kind: HeldKind.MapOf, value: Rc.of<Pinned<Vec<Held>>, Pinned<Vec<Held>>>(entries.all) }]);
  }

  /** What `map.get(key)`, `map.values()`, `map.keys()` and `map.entries()` return. */
  valuesOfMapMethod(callee: ExprId, args: IdList<ExprId>): Pinned<Vec<Held>> | null {
    const { hir, atoms } = this.inputs;
    const key = fileInMemberKey(hir, callee);
    if (key === null) return null;
    if (key[1].kind !== MemberKeyKind.Name) return null;
    const map = key[0];
    const method = getValueOfMemberKey(key[1]);
    const listing = atoms.bytes(method);
    const isKnown =
      method === KNOWN_get
        ? args.len === 1
        : (isText(listing, "values") || isText(listing, "keys") || isText(listing, "entries")) && (args.len as usize) === 0;
    if (!this.isFollowingPassed || !isKnown) return null;
    const maps = this.valuesOf(map);
    if (maps === null) return null;
    const entries = pinned(new Vec<[Pinned<Vec<Held>>, Pinned<Vec<Held>>]>());
    for (const map of maps.all()) {
      if (map.kind !== HeldKind.MapOf) return null;
      const held = map.value;
      for (const item of held.it.value.all()) {
        const helds: [Pinned<Vec<Held>>, Pinned<Vec<Held>>] | null =
          item.kind === HeldKind.List ? [item.value.room[0], item.value.room[1]] : null;
        if (helds === null) continue;
        entries.push(helds);
      }
    }
    const values = pinned(Distinct.new<Held>());
    if (method === KNOWN_get) {
      const asked = this.valuesApartFromItself(fileInIdAt(hir, args, 0)) ?? pinned(someText());
      const found = asked.all().every(item => {
        if (item.kind === HeldKind.Text) {
          const text = item.value;
          return wholeAscii(text) !== null;
        }
        if (item.kind === HeldKind.Primitive) return true;
        return false;
      });
      const helds = entries.all();
      for (const [keys, held] of helds) {
        let holds = !found;
        if (!holds) {
          const found = keys.all().some(item => {
            let holds: boolean;
            if (item.kind === HeldKind.Text) {
              const text = item.value;
              holds = wholeAscii(text) !== null;
            } else {
              if ((item as Held).kind === HeldKind.Primitive) holds = true;
              else holds = false;
            }
            return !holds || asked.all().some(other => equalsHeld(other, item));
          });
          holds = found;
        }
        if (holds) {
          for (const item of held.all()) add(values, cloneHeld(item));
        }
      }
      return values.all;
    }
    const helds = entries.all();
    for (const [keys, held] of helds) {
      if (isText(listing, "entries")) {
        add(values, {
          kind: HeldKind.List,
          value: pinned(vecOf([vecOf(keys.all().map(x => cloneHeld(x))), vecOf(held.all().map(x => cloneHeld(x)))])),
        });
      } else if (isText(listing, "keys")) {
        for (const key of keys.all()) add(values, cloneHeld(key));
      } else {
        for (const item of held.all()) add(values, cloneHeld(item));
      }
    }
    return vecOf<Held>([{ kind: HeldKind.ListOf, value: values.all }]);
  }

  mentionsOf(symbol: SymbolId): Vec<ExprId> {
    const { hir, bound } = this.inputs;
    const name = bound.symbol(symbol).name;
    const mentionsByName = this.writtenNames.part3;
    const entry: Entry<
      SemaAtom,
      Pinned<Vec<[SymbolId, ExprId]>>,
      VacantEntry<SemaAtom, Pinned<Vec<[SymbolId, ExprId]>>>
    > = mentionsByName.entry(name);
    let mentions: Pinned<Vec<[SymbolId, ExprId]>>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      mentions = it.rows.values.room[it.at];
    } else {
      const it = entry.value;
      const all = this.writtenNames.find(hir, name);
      const mentions2 = pinned(new Vec<[u32, u32]>());
      for (const [, e] of all) {
        const binding = bound.binding(e);
        const symbolId: [SymbolId, ExprId] | null =
          binding.kind === BindingTag.Symbol && bound.isEvaluatedIdent(e) && !this.isDead(e) ? [binding.value, e] : null;
        if (symbolId === null) continue;
        mentions2.push(symbolId);
      }
      sortPart(mentions2.room, 0, mentions2.length, (x, y) => symbolIdCmp(x[0], y[0]) || exprIdCmp(x[1], y[1]));
      mentions = it.insert(mentions2);
    }
    const first = partitionPoint(mentions.room, 0, mentions.length, it => symbolIdCmp(it[0], symbol) < 0);
    const all = pinned(new Vec<u32>());
    for (let i = first; i < mentions.length; i++) {
      const mention = mentions.room[i];
      if (mention[0] !== symbol) break;
      all.push(mention[1]);
    }
    return all.moved();
  }

  outermostCast(e: ExprId): ExprId {
    return outermostCast(this.inputs.hir, this.inputs.bound, e);
  }

  valuesOfName(name: ExprId): Pinned<Vec<Held>> | null {
    const bound = this.inputs.bound;
    const binding = bound.binding(name);
    if (binding.kind !== BindingTag.Symbol) return null;
    const symbol = binding.value;
    if (bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: name }) !== null || bound.isVisibleToEval(symbol)) return null;
    if (this.standIn === symbol) {
      const folder = this.folder;
      let text: Pinned<Text>;
      switch (folder) {
        case Folder.OfFile:
        case Folder.WorkingDirectory:
          text = Text.whole(STAND_IN);
          break;
        default:
          if (this.standInProperty !== null) return null;
          text = callerUrlPlaceholder();
          break;
      }
      return vecOf<Held>([{ kind: HeldKind.Text, value: text }]);
    }
    const all = this.placesInProgress.all();
    const place = positionFrom(0, all.length, i => equalsPlace(all[i].place, { kind: PlaceKind.Variable, value: symbol }));
    if (place !== null) {
      this.metInProgress.meetPlace(place);
      const values = this.placesInProgress.room[place].values;
      if (values.length === 0) return vecOf<Held>([{ kind: HeldKind.Itself, value: { kind: PlaceKind.Variable, value: symbol } }]);
      const held = values.all();
      return vecOf<Held>(held.map(x => cloneHeld(x)));
    }
    const context = this.findArgumentsInProgress(name) !== null ? this.callContext() : 0;
    const key: FollowedKey = { kind: FollowedKeyKind.Symbol, value: symbol };
    return this.followOnce([context, key], name);
  }

  valuesOfSymbol(name: ExprId, symbol: SymbolId): Pinned<Vec<Held>> | null {
    const { hir, bound } = this.inputs;
    if (bound.bindingKind(symbol) === BindingKind.Parameter && bound.storesTo(symbol).length !== 0 && !this.isFollowingPassed) {
      const values = this.followPassed(follower => follower.valuesOfSymbol(name, symbol));
      if (values !== null) return values;
    }
    this.enterPlace({ kind: PlaceKind.Variable, value: symbol }, new Vec<Held>());
    const bindingKind = bound.bindingKind(symbol);
    let values: Pinned<Vec<Held>> | null;
    switch (bindingKind) {
      case BindingKind.Const:
      case BindingKind.Let:
      case BindingKind.Var:
        values = this.valuesOfVariable(symbol);
        break;
      case BindingKind.Parameter: {
        const writtenNames = this.writtenNames;
        const findWritten = (name: SemaAtom): Pinned<Vec<ExprId>> => {
          const all = writtenNames.find(hir, name);
          const vec = pinned(new Vec<u32>());
          vec.reserve(all.length);
          for (const item of all) vec.push(item[1]);
          return vec;
        };
        const decisions = this.inputs.decisions;
        const arguments_ = this.findArgumentsInProgress(name);
        const place = this.findFollowedParameter(name);
        let passed: [Pinned<Vec<ExprId>>, Pinned<Vec<SemaAtom>>, boolean] | null;
        if (arguments_ !== null) {
          const f = (arguments2: IdList<ExprId>): [Pinned<Vec<ExprId>>, Pinned<Vec<SemaAtom>>, boolean] | null => {
            const fnIds: [FnId, usize, Pinned<Vec<SemaAtom>>] | null = place !== null ? [place[0], place[1], place[2].clone()] : null;
            if (fnIds === null) return null;
            return findValuesPassedByCall(hir, fnIds, arguments2);
          };
          passed = f(arguments_);
        } else {
          passed = null;
        }
        // An argument is evaluated by the caller.
        const isPassedByCall = passed !== null || (arguments_ !== null && this.findRestParameter(name) !== null);
        const kept = isPassedByCall ? this.callsInProgress.length - 1 : 0;
        const calls = pinned(this.callsInProgress.splitOff(kept));
        let passed2: [Pinned<Vec<ExprId>>, Pinned<Vec<SemaAtom>>, boolean] | null;
        if (passed !== null) {
          passed2 = passed;
        } else {
          const f = (): [Pinned<Vec<ExprId>>, Pinned<Vec<SemaAtom>>, boolean] | null => {
            const fnIds: [FnId, usize, Pinned<Vec<SemaAtom>>] | null = place !== null ? [place[0], place[1], place[2].clone()] : null;
            if (fnIds === null) return null;
            return findValuesPassedForPattern(hir, bound, decisions, fnIds, findWritten, false);
          };
          passed2 = f();
        }
        const isOpen = passed2 === null;
        const isAssigned = place !== null && bound.storesTo(symbol).length !== 0;
        let passed3: [Pinned<Vec<ExprId>>, Pinned<Vec<SemaAtom>>, boolean] | null;
        if (passed2 !== null) {
          passed3 = passed2;
        } else {
          const f = (): [Pinned<Vec<ExprId>>, Pinned<Vec<SemaAtom>>, boolean] | null => {
            const fnIds: [FnId, usize, Pinned<Vec<SemaAtom>>] | null = place !== null ? [place[0], place[1], place[2].clone()] : null;
            if (fnIds === null) return null;
            const [function_, index, path] = fnIds;
            if (!this.isFollowingPassed) return null;
            const name = findNameOf(hir, bound, function_, findWritten);
            if (name === null) return null;
            const passed = pinned(this.findKnownValuesPassed(name, index));
            return passed.length !== 0 ? [passed, path, false] : null;
          };
          passed3 = f();
        }
        if (isOpen && passed3 !== null) this.openParameters.push(new OpenParameter(name, null));
        let values2: Pinned<Vec<Held>> | null;
        if (passed3 !== null) {
          const [passed, path, isLeftOut] = passed3;
          const valuesOfAnyVec = this.valuesOfAnyVec(passed);
          if (valuesOfAnyVec !== null) {
            const f = (values: Pinned<Vec<Held>>): Pinned<Vec<Held>> | null => {
              if (isLeftOut) values = withUndefined(values);
              for (const key of path.all()) {
                const key2 = pinned(Buf.of(this.inputs.atoms.bytes(key)));
                const member = this.readMember(values, [key2], Chain.No);
                if (member === null) return null;
                values = member;
              }
              return values;
            };
            values2 = f(valuesOfAnyVec);
          } else {
            values2 = null;
          }
        } else {
          const handed = this.valuesHandedByWalk(symbol);
          const valuesPassedToMember: Pinned<Vec<Held>> | null =
            handed ?? this.valuesPassedToConstructor(name) ?? this.valuesOfDefaultedProperty(symbol) ?? this.valuesPassedToMember(name);
          let handed2: Pinned<Vec<Held>> | null;
          if (valuesPassedToMember !== null) {
            handed2 = valuesPassedToMember;
          } else {
            const f = (): Pinned<Vec<Held>> | null => {
              const rest = this.findRestParameter(name);
              if (rest === null) return null;
              return this.valuesOfRestParameter(rest, arguments_);
            };
            handed2 = f();
          }
          if (handed2 === null) this.openParameters.push(new OpenParameter(name, null));
          values2 = handed2;
        }
        this.callsInProgress.add(calls.all());
        done: {
          if (place !== null) {
            const function_ = place[0];
            if (isAssigned) {
              const runsOnce = (follower: Follower, e: ExprId): boolean => {
                const holderWithoutLoop = follower.findHolderWithoutLoop(e);
                return holderWithoutLoop !== null && equalsParent(holderWithoutLoop, { kind: ParentKind.FnBody, value: function_ });
              };
              const values3 = values2 ?? pinned(new Vec<Held>());
              const all = pinned(this.valuesAfterAssignments(symbol, values3, null, runsOnce));
              values = all.length !== 0 ? all : null;
              break done;
            }
          }
          values = values2;
        }
        break;
      }
      case BindingKind.Function:
        if (bound.isStableBinding(symbol)) {
          const bindingInitializer = bound.bindingInitializer(hir, symbol);
          if (bindingInitializer.kind === BindingInitializerKind.Function) {
            const function_ = bindingInitializer.value;
            values = vecOf([{ kind: HeldKind.Function, value: function_ }]);
          } else {
            values = null;
          }
          break;
        }
        values = null;
        break;
      case BindingKind.Import: {
        const importedExport = findImportedExport(hir, bound, symbol);
        done: {
          if (importedExport !== null && importedExport[1] !== null) {
            const specifier = importedExport[0];
            const export_ = importedExport[1];
            if (isProcessModule(specifier)) {
              const key = pinned(Buf.of(this.inputs.atoms.bytes(export_)));
              values = this.readMember(vecOf([{ kind: HeldKind.Process }]), [key], Chain.No);
              break done;
            }
          }
          if (importedExport !== null && importedExport[1] === null && this.isOsModule(importedExport[0])) {
            values = vecOf([{ kind: HeldKind.Os }]);
          } else {
            done3: {
              if (importedExport !== null && importedExport[1] !== null) {
                const specifier = importedExport[0];
                const export_ = importedExport[1];
                if (this.isOsModule(specifier)) {
                  values = vecOf([{ kind: HeldKind.FunctionOfOs, value: export_ }]);
                  break done3;
                }
              }
              if (importedExport !== null) {
                const [specifier, export_] = importedExport;
                values = vecOf([
                  export_ !== null
                    ? this.readDataFile([specifier, OF_TEXT_TABLE, true], this.inputs.atoms.bytes(export_))
                    : { kind: HeldKind.Data, specifier, path: new Buf(), isNamespace: true },
                ]);
              } else {
                values = null;
              }
            }
          }
        }
        break;
      }
      default:
        values = null;
    }
    const defaults = this.valuesOfDefault(symbol);
    let values2: Pinned<Vec<Held>> | null;
    if (defaults !== null) {
      const all = pinned(Distinct.from<Held>(values ?? pinned(new Vec<Held>())));
      for (const default2 of defaults.all()) add(all, default2);
      values2 = all.all;
    } else {
      values2 = values;
    }
    this.leavePlace();
    if (values2 === null) return null;
    const values3 = closeOverItself({ kind: PlaceKind.Variable, value: symbol }, values2);
    if (values3 === null) return null;
    const holds = this.takesAllAsWritten || this.isFollowingPassed || !values3.all().some(x => heldCanBeChanged(x));
    const isAsWritten = holds || this.takeAsKeptAsWritten(symbol) || this.needsNoContentsProof();
    return isAsWritten ? values3 : null;
  }

  /** Follows what other code passes or makes, which leads anywhere in a large file. It has expressions of its own, and running out of them leaves the rest as it is. */
  followPassed(follow: (a: Follower) => Pinned<Vec<Held>> | null): Pinned<Vec<Held>> | null {
    if (this.isFollowingPassed) return follow(this);
    const left = this.expressionsLeft;
    const leftInFile = Math.max(MOST_PASSED_IN_FILE - this.findings.passedSpent, 0);
    const granted = Math.min(Math.min(left, this.passedLeft), leftInFile);
    if (!this.followsAssignments() || granted === 0) return null;
    const { textsLeft, storesLeft, revisitsLeft, hasRunOut: hadRunOut, wasEverExhausted: hadRunOut2 } = this;
    const opened = this.openParameters.length;
    this.isFollowingPassed = true;
    this.expressionsLeft = granted;
    const values = follow(this);
    // Who passes those is not asked for in turn.
    this.openParameters.truncate(opened);
    const spent = (granted - this.expressionsLeft) >>> 0;
    this.isFollowingPassed = false;
    this.passedLeft = (this.passedLeft - spent) >>> 0;
    this.findings.passedSpent = (this.findings.passedSpent + spent) >>> 0;
    this.expressionsLeft = (left - spent) >>> 0;
    this.textsLeft = textsLeft;
    this.storesLeft = storesLeft;
    this.revisitsLeft = revisitsLeft;
    this.hasRunOut = hadRunOut;
    this.wasEverExhausted = hadRunOut2;
    return values;
  }

  /** What calls of the function `name` in this file pass at `index`. Others may call it too. */
  findKnownValuesPassed(name: SymbolId, index: usize): Vec<ExprId> {
    const { hir, bound } = this.inputs;
    const values = pinned(new Vec<u32>(64));
    if (symbolIdIsNone(name) || bound.isVisibleToEval(name)) return values.moved();
    for (const mention of this.mentionsOf(name).all()) {
      if (values.length > MOST_VALUES_JOINED) return new Vec<u32>(64);
      const parentOfExpr = bound.parentOfExpr(mention);
      if (parentOfExpr.kind === ParentKind.Expr) {
        const above = parentOfExpr.value;
        const kind = hir.exprs[above].kind;
        if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New) {
          const call = kind.value;
          if (hir.calls[call].callee === mention) {
            const range = hir.calls[call].args.range();
            const ids = hir.ids;
            const [from, to] = range;
            const count = Math.min(to - from, index + 1);
            // `findCallerRelativeReads()` follows what is passed the own URL.
            const x = anyFrom(0, count, i => {
              const it = exprIdFrom(ids[from + i]);
              return hir.exprs[it].kind.kind === ExprKindTag.Spread;
            });
            const passed = x ? null : index < count ? exprIdFrom(ids[from + index]) : null;
            if (passed !== null && !this.namesOwnUrl(fileInSkipTypeAssertions(hir, passed))) values.push(passed);
          }
        }
      }
    }
    return values.moved();
  }

  /** The parameter that `name` mentions. One that is assigned is followed only where nothing needs to be proven. */
  findFollowedParameter(name: ExprId): [FnId, usize, Pinned<Vec<SemaAtom>>] | null {
    "use inline";
    const { hir, bound } = this.inputs;
    if (this.isFollowingPassed) return findParameterPlace(hir, bound, name);
    return findParameterKeyPath(hir, bound, name);
  }

  /** The rest parameter that `name` mentions: its function and place. */
  findRestParameter(name: ExprId): [FnId, usize] | null {
    const { hir, bound } = this.inputs;
    const binding = bound.binding(name);
    if (binding.kind !== BindingTag.Symbol) return null;
    const parameter = binding.value;
    const decls = bound.symbol(parameter).decls;
    const item = decls.length === 1 ? decls[0] : null;
    if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Param)) return null;
    const pattern = item.value;
    const boundItem = bound.patParent[pattern];
    if (boundItem.kind !== PatParentKind.Param) return null;
    const id = boundItem.value;
    const isKept =
      this.isFollowingPassed &&
      (hir.params[id].flags & FLAGS_REST) !== 0 &&
      bound.storesTo(parameter).length === 0 &&
      !bound.isVisibleToEval(parameter);
    const function_ = bound.paramFn[id];
    const self = hir.fns[function_].params;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    const place = positionFrom(from, end, i => paramIdFrom(i) === id);
    if (place === null) return null;
    return isKept ? [function_, place] : null;
  }

  /** The lists that the rest parameter at `place` of `function` holds: that of the call with `arguments`, or one for each call by the only name of `function`. */
  valuesOfRestParameter(given: [FnId, usize], arguments_: IdList<ExprId> | null): Pinned<Vec<Held>> | null {
    const [function_, place] = given;
    const { hir, bound } = this.inputs;
    const writtenNames = this.writtenNames;
    const findWritten = (name: SemaAtom): Pinned<Vec<ExprId>> => writtenNames.findExpressions(hir, name);
    const all: Lasting<IdList<ExprId>[]> = arguments_ !== null ? [arguments_] : [];
    const calls = pinned(vecOf(all));
    if (arguments_ === null) {
      const name = findOnlyNameOf(hir, bound, function_, findWritten, true);
      if (name !== null) {
        for (const mention of this.mentionsOf(name).all()) {
          const callOfMember = this.findCallOfMember(mention);
          if (callOfMember !== null) calls.push(callOfMember[1].args);
        }
      } else {
        const argumentsWhereWritten = findArgumentsWhereWritten(hir, bound, function_, findWritten);
        if (argumentsWhereWritten !== null) calls.push(argumentsWhereWritten);
      }
    }
    const lists = pinned(Distinct.new<Held>());
    for (const call of calls.all()) {
      const places = pinned(new Vec<Pinned<Vec<Held>>>());
      const range = call.range();
      const ids = hir.ids;
      const [from, to] = range;
      const from2 = from + place;
      for (let i = from2; i < to; i++) {
        const argument = exprIdFrom(ids[i]);
        if (hir.exprs[argument].kind.kind === ExprKindTag.Spread) return null;
        places.push(this.valuesOf(argument) ?? someText());
      }
      add(lists, { kind: HeldKind.List, value: places });
    }
    return lists.all.length !== 0 ? lists.all : null;
  }

  /** Names of files that are read, and no names of what is loaded or started. */
  followsAssignments(): boolean {
    "use inline";
    return (
      this.keepsKnownAlternatives &&
      this.followsFields &&
      !this.takesAllAsWritten &&
      !this.trustsImportMeta &&
      !this.skipsReassignedBindings
    );
  }

  /** What `symbol` holds, which held `values` first. An assignment may be made of what it held: `name = path.join(folder, name)`. `overwriting` is that of `findOverwritingStore()`. */
  valuesAfterAssignments(
    symbol: SymbolId,
    values: Pinned<Vec<Held>>,
    overwriting: [Parent, u32] | null,
    runsOnce: (a: Follower, b: ExprId) => boolean,
  ): Vec<Held> {
    const { hir, bound } = this.inputs;
    const place: Place = { kind: PlaceKind.Variable, value: symbol };
    const index = this.placesInProgress.length - 1;
    const stores = pinned(new Vec<[u32, u32]>());
    for (const store of bound.storesTo(symbol)) {
      const kind = store.kind;
      const isPlain2 =
        kind.kind === StoreKindTag.Assign ||
        (kind.kind === StoreKindTag.CompoundAssign &&
          (kind.value === BinOp.Or || kind.value === BinOp.And || kind.value === BinOp.Nullish));
      if (isPlain2 && !this.isDead(store.target)) {
        const parentOfExpr = bound.parentOfExpr(this.outermostCast(store.target));
        if (parentOfExpr.kind === ParentKind.Expr) {
          const assignment = parentOfExpr.value;
          const kind = callSitesExprKind(hir, assignment);
          if (kind !== null && kind.kind === ExprKindTag.Assign) stores.push([assignment, kind.value]);
        }
      }
    }
    sharedSortUnstableByKey(stores.all(), it => hir.exprs[it[0]].pos, u32Cmp);
    let distinct: Pinned<Distinct<Held>> = Distinct.from<Held>(values);
    const all = stores.all();
    for (const [assignment, value] of all) {
      const metBefore = pinned(this.metInProgress.moved());
      this.metInProgress.become(MET_IN_PROGRESS_NONE);
      let stored: Pinned<Vec<Held>> = this.valuesOfAlternative(value) ?? pinned(new Vec<Held>());
      const met = pinned(this.metInProgress.copy());
      this.metInProgress.become(new MetInProgress(metBefore.places.or(met.places), Math.min(metBefore.function_, met.function_)));
      if (met.meetsPlace(index) && distinct.all.length <= MOST_VALUES_ASSIGNED && runsOnce(this, assignment)) {
        this.leavePlace();
        const values = this.valuesStored(place, value, vecOf(distinct.all.all().map(x => cloneHeld(x))));
        if (values !== null) stored = values;
        this.enterPlace(place, new Vec<Held>());
      }
      if (overwriting !== null) {
        const [list, start] = overwriting;
        const parentOfExpr = bound.parentOfExpr(assignment);
        if (
          parentOfExpr.kind === ParentKind.Stmt &&
          equalsParent(bound.parentOfStmt(parentOfExpr.value), list) &&
          hir.stmts[parentOfExpr.value].start <= start
        )
          distinct = Distinct.new();
      }
      for (const item of stored.all()) add(distinct, item);
    }
    return distinct.all.moved();
  }

  /** The name by which an object's `function` is called, and whether it is a setter. */
  findMemberNameOf(function_: FnId): [SemaAtom, boolean] | null {
    const { hir, bound } = this.inputs;
    const owner = bound.fns[function_].owner;
    if (owner.kind === FnOwnerKind.Member) {
      const member = owner.value;
      const kind = hir.members[member].kind;
      const key = hir.members[member].key;
      if (kind === MemberKind.Method && key.kind === PropKeyKind.Name) {
        const name = key.value;
        return [name, false];
      }
      if (kind === MemberKind.Setter && key.kind === PropKeyKind.Name) {
        const name = key.value;
        return [name, true];
      }
      return null;
    }
    if (owner.kind === FnOwnerKind.Expr) {
      const written = owner.value;
      const parentOfExpr = bound.parentOfExpr(this.outermostCast(written));
      switch (parentOfExpr.kind) {
        case ParentKind.Prop: {
          const id = parentOfExpr.value;
          const kind = hir.props[id].kind;
          const propertyKey = fileInRuntimePropertyKey(hir, id);
          if ((kind === PropKind.Init || kind === PropKind.Method) && propertyKey.kind === PropKeyKind.Name) {
            const name = propertyKey.value;
            return [name, false];
          }
          if (kind === PropKind.Setter && propertyKey.kind === PropKeyKind.Name) {
            const name = propertyKey.value;
            return [name, true];
          }
          return null;
        }
        case ParentKind.Expr: {
          const assignment = parentOfExpr.value;
          const kind = hir.exprs[assignment].kind;
          if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
            const key = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, kind.target));
            if (key === null) return null;
            if (key[1].kind === MemberKeyKind.Name) {
              const name = getValueOfMemberKey(key[1]);
              return [name, false];
            }
            return null;
          }
          return null;
        }
        case ParentKind.MemberInit: {
          const member = parentOfExpr.value;
          const key = hir.members[member].key;
          if (key.kind === PropKeyKind.Name) {
            const name = key.value;
            return [name, false];
          }
          return null;
        }
        default:
          return null;
      }
    } else {
      return null;
    }
  }

  /** Returns what this file passes for the parameter `name` of a method, or stores through a setter. Every object's member of that name may be the one. */
  valuesPassedToMember(name: ExprId): Pinned<Vec<Held>> | null {
    if (!this.isFollowingPassed) return null;
    const followedParameter = this.findFollowedParameter(name);
    if (followedParameter === null) return null;
    const [function_, place, path] = followedParameter;
    const memberNameOf = this.findMemberNameOf(function_);
    if (memberNameOf === null) return null;
    const [member, isSetter] = memberNameOf;
    let place2: u32 | null;
    if (isSetter) {
      place2 = null;
    } else {
      if (place > 0xffffffff) return null;
      place2 = place;
    }
    const calls = pinned(this.callsInProgress.taken());
    const passed = this.followOnce([0, { kind: FollowedKeyKind.Passed, first: member, second: place2 }], name);
    this.callsInProgress.become(calls);
    if (passed === null) return null;
    let held = passed;
    for (const key of path.all()) {
      const key2 = pinned(Buf.of(this.inputs.atoms.bytes(key)));
      const member = this.readMember(held, [key2], Chain.No);
      if (member === null) return null;
      held = member;
    }
    return held;
  }

  /** What this file passes at `place` to members called `member`, or stores to them. */
  valuesPassedUnderMember(member: SemaAtom, place: u32 | null): Pinned<Vec<Held>> | null {
    const { hir, bound } = this.inputs;
    const members = this.writtenNames.members(hir, bound);
    const passed = pinned(new Vec<u32>());
    if (place === null) {
      const families = members.families.get({ kind: MemberNameKind.Public, value: member });
      const all: Lasting<Pinned<Vec<u32 | null>>[]> = families !== null ? [families] : [];
      for (const part of all) {
        for (const part2 of part.all()) {
          const k: MemberName = { kind: MemberNameKind.Public, value: member };
          const x = members.byName.lookUp([k, part2]);
          if (x === undefined) continue;
          for (const store of x.stores.all()) {
            const parentOfExpr = bound.parentOfExpr(this.outermostCast(store));
            if (parentOfExpr.kind === ParentKind.Expr) {
              const assignment = parentOfExpr.value;
              const kind = hir.exprs[assignment].kind;
              if (kind.kind === ExprKindTag.Assign) passed.push(kind.value);
            }
          }
        }
      }
    }
    if (place !== null) {
      const finish = members.calls.lookUp(member);
      const all: Lasting<Pinned<Vec<u32>>[]> = finish !== undefined ? [finish] : [];
      for (const part of all) {
        for (const call of part.all()) {
          if (passed.length > MOST_VALUES_JOINED) return null;
          const kind = hir.exprs[call].kind;
          if (kind.kind === ExprKindTag.Call) {
            const written = kind.value;
            if (!this.isDead(call)) {
              const range = hir.calls[written].args.range();
              const ids = hir.ids;
              const [from, to] = range;
              const count = Math.min(to - from, place + 1);
              if (
                !anyFrom(0, count, i => {
                  const it = exprIdFrom(ids[from + i]);
                  return hir.exprs[it].kind.kind === ExprKindTag.Spread;
                })
              ) {
                if (place < count) passed.push(exprIdFrom(ids[from + place]));
              }
            }
          }
        }
      }
    }
    const values = pinned(Distinct.new<Held>());
    for (const argument of passed.all()) {
      const held = this.valuesOfAlternative(argument) ?? pinned(new Vec<Held>());
      for (const item of held.all()) add(values, item);
    }
    return values.all.length !== 0 ? values.all : null;
  }

  /** Returns the default values of `symbol`, if its other values may stay unknown. */
  valuesOfDefault(symbol: SymbolId): Pinned<Vec<Held>> | null {
    const { hir, bound } = this.inputs;
    if (!this.keepsKnownAlternatives || !this.followsFields) return null;
    const decls = bound.symbol(symbol).decls;
    if (!(decls.length === 1 && (decls[0].kind === DeclKind.Var || decls[0].kind === DeclKind.Param))) return null;
    const pattern = getValueOfDecl(decls[0]);
    const item = bound.patParent[pattern];
    let default_: ExprId;
    switch (item.kind) {
      case PatParentKind.Param: {
        const parameter = item.value;
        default_ = hir.params[parameter].default_;
        break;
      }
      case PatParentKind.Prop: {
        const property = item.second;
        default_ = hir.patProps[property].default_;
        break;
      }
      case PatParentKind.Elem: {
        const element = item.second;
        default_ = hir.patElems[element].default_;
        break;
      }
      case PatParentKind.Var:
      case PatParentKind.None:
        return null;
    }
    const exprId = exprIdSome(default_);
    if (exprId === null) return null;
    return this.valuesOf(exprId);
  }

  /** Returns what `key` in `function f({ key = default })` holds, if this file shows every call of `f`. */
  valuesOfDefaultedProperty(symbol: SymbolId): Pinned<Vec<Held>> | null {
    const { hir, bound, decisions, atoms } = this.inputs;
    const decls = bound.symbol(symbol).decls;
    const item = decls.length === 1 ? decls[0] : null;
    if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Param)) return null;
    const pattern = item.value;
    const isKept = this.trustsImportMeta && bound.storesTo(symbol).length === 0 && !bound.isVisibleToEval(symbol);
    const boundItem = bound.patParent[pattern];
    if (boundItem.kind !== PatParentKind.Prop) return null;
    const { first: object, second: property } = boundItem;
    const item2 = bound.patParent[object];
    const bindingKey = fileInRuntimeBindingKey(hir, property);
    const default_ = exprIdSome(hir.patProps[property].default_);
    if (!(item2.kind === PatParentKind.Param && bindingKey.kind === PropKeyKind.Name && default_ !== null)) return null;
    const parameter = item2.value;
    const key = bindingKey.value;
    if (!isKept || (hir.params[parameter].flags & FLAGS_REST) !== 0) return null;
    const function_ = bound.paramFn[parameter];
    const self = hir.fns[function_].params;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    const position = positionFrom(from, end, i => paramIdFrom(i) === parameter);
    if (position === null) return null;
    const writtenNames = this.writtenNames;
    const findWritten = (name: SemaAtom): Pinned<Vec<ExprId>> => writtenNames.findExpressions(hir, name);
    const name = findOnlyNameOf(hir, bound, function_, findWritten, false);
    if (name === null) return null;
    const valuesPassedUnderName = findValuesPassedUnderName(hir, bound, decisions, [function_, position], name, findWritten);
    if (valuesPassedUnderName === null) return null;
    const passed = valuesPassedUnderName[0];
    const objects = this.valuesOfAnyVec(passed);
    if (objects === null) return null;
    const key2 = pinned(Buf.of(atoms.bytes(key)));
    const held = this.readMember(objects, [key2], Chain.No);
    if (held === null) return null;
    const values = pinned(Distinct.new<Held>());
    const defaults = this.valuesOfAlternative(default_);
    if (defaults === null) return null;
    const all = held.all();
    const helds = defaults.all();
    for (const item of all) {
      if (equalsHeld(item, { kind: HeldKind.Primitive, value: { kind: ConstantKind.Undefined } })) continue;
      add(values, item);
    }
    for (const held of helds) add(values, held);
    return values.all;
  }

  /** The statement of `list` that holds `e`, with no function between them. */
  findStatementInList(e: ExprId, list: Parent): StmtId | null {
    const bound = this.inputs.bound;
    const statementOfExpr = bound.statementOfExpr(e);
    if (statementOfExpr === null) return null;
    let statement: StmtId = statementOfExpr;
    for (;;) {
      const above = bound.parentOfStmt(statement);
      if (equalsParent(above, list)) return statement;
      if (above.kind === ParentKind.Stmt) statement = above.value;
      else return null;
    }
  }

  /** `null` if a read may come first: `symbol` is exported, or a function reads it. Where the stores are followed in their order, what they are made of is no such read. */
  findStoreBeforeReads(symbol: SymbolId, pattern: PatId, isInOrder: boolean): [Parent, u32] | null {
    const { hir, bound } = this.inputs;
    const item = bound.patParent[pattern];
    if (item.kind !== PatParentKind.Var) return null;
    const declaration = item.value;
    const boundDeclaration = bound.varStmt[declaration];
    const list = bound.parentOfStmt(boundDeclaration);
    let isSequential: boolean;
    if (list.kind === ParentKind.File || list.kind === ParentKind.FnBody) {
      isSequential = true;
    } else if (list.kind === ParentKind.Stmt) {
      const owner = list.value;
      if (hir.stmts[owner].kind.kind === StmtKindTag.Block) isSequential = true;
      else isSequential = false;
    } else {
      isSequential = false;
    }
    if (!isSequential || this.isExported(symbol)) return null;
    const stores = bound.storesTo(symbol);
    const set = pinned(HashSet.default2<ExprId, typeof OfExprId>(OfExprId));
    for (const store of stores) set.insert(store.target);
    const set2 = pinned(HashSet.default2<u32, typeof ManualsOfU32>(ManualsOfU32));
    for (const value of stores) {
      const f = (store: SymbolStore): u32 | null => {
        const parentOfExpr = bound.parentOfExpr(this.outermostCast(store.target));
        if (parentOfExpr.kind !== ParentKind.Expr) return null;
        const assignment = parentOfExpr.value;
        const boundParentOfExpr = bound.parentOfExpr(assignment);
        if (boundParentOfExpr.kind !== ParentKind.Stmt) return null;
        const statement = boundParentOfExpr.value;
        const isPlain2 =
          store.kind.kind === StoreKindTag.Assign &&
          hir.stmts[statement].kind.kind === StmtKindTag.Expr &&
          equalsParent(bound.parentOfStmt(statement), list);
        return isPlain2 ? hir.stmts[statement].start : null;
      };
      const value2 = f(value);
      if (value2 === null) continue;
      set2.insert(value2);
    }
    let firstRead: u32 = 0xffffffff;
    for (const e of this.mentionsOf(symbol).all()) {
      if (!set.has(e)) {
        const statementInList = this.findStatementInList(e, list);
        if (statementInList === null) return null;
        const start = hir.stmts[statementInList].start;
        let holds = !isInOrder;
        if (!holds) {
          holds = !set2.has(start);
        }
        if (holds) firstRead = Math.min(firstRead, start);
      }
    }
    reversePart(set2.all.room, 0, set2.all.length);
    const starts = pinned(new SetIntoIter<u32>(set2.all.moved()));
    let best: u32 | null = null;
    let top: u32 | null = null;
    while (starts.reversed.length > 0) {
      const it = starts.reversed.pop();
      if (!(hir.stmts[boundDeclaration].start < it && it < firstRead)) continue;
      if (top === null || orderOf(it, top) >= 0) {
        best = it;
        top = it;
      }
    }
    if (best === null) return null;
    return [list, best];
  }

  /** The statement list that declares `symbol`, and the start of its last plain assignment there that runs before any read: earlier stores are never seen. Depends only on `symbol`, because `followOnce` caches by symbol. */
  findOverwritingStore(symbol: SymbolId, pattern: PatId): [Parent, u32] | null {
    if (!this.keepsKnownAlternatives || this.skipsReassignedBindings) return null;
    const known = this.writtenNames.part6.lookUp(symbol);
    if (known !== undefined) return known;
    const found = this.findStoreBeforeReads(symbol, pattern, false);
    this.writtenNames.part6.insert_2(symbol, found);
    return found;
  }

  valuesOfVariable(symbol: SymbolId): Pinned<Vec<Held>> | null {
    const { hir, bound } = this.inputs;
    const bindingStability = bound.bindingStability(symbol);
    const isFollowed =
      bindingStability === BindingStability.Stable ||
      ((bindingStability === BindingStability.Stored || bindingStability === BindingStability.NotInitializedOnce) &&
        !this.skipsReassignedBindings);
    const decls = bound.symbol(symbol).decls;
    let pattern: u32;
    let declaredAgain: Lasting<Decl[]>;
    if (decls.length === 1 && (decls[0].kind === DeclKind.Var || decls[0].kind === DeclKind.Require)) {
      const pattern2 = getValueOfDecl(decls[0]);
      pattern = pattern2;
      declaredAgain = [];
    } else {
      const item = decls.length >= 1 ? decls[0] : null;
      if (decls.length >= 1 && item !== null && item.kind === DeclKind.Var) {
        const pattern2 = item.value;
        const again = subarray(decls, 1);
        pattern = pattern2;
        declaredAgain = again;
      } else {
        return null;
      }
    }
    const all = bound.runtime.redeclaredCommonjsVariables();
    const isFilledByMoreThanIsWritten =
      all.some(x => x[0] === symbol) || bound.isAppendedSymbol(symbol) || bound.runtime.isStoredByFunctionOfBlock(symbol);
    if (!isFollowed || isFilledByMoreThanIsWritten) return null;
    const overwriting = declaredAgain.length === 0 ? this.findOverwritingStore(symbol, pattern) : null;
    const leansOnItself = this.followsAssignments() && declaredAgain.length === 0 && this.hasAssignmentMadeOf(symbol);
    if (leansOnItself) {
      const values = this.valuesInOrder(symbol, pattern);
      if (values !== null) return values;
    }
    let distinct: Pinned<Distinct<Held>>;
    if (overwriting !== null) {
      distinct = Distinct.new();
    } else {
      const skipsUnknown = this.keepsKnownAlternatives && this.trustsImportMeta;
      const declared = this.valuesOfDeclaration(symbol, pattern);
      if (declared === null && declaredAgain.length === 0 && !skipsUnknown) return this.valuesInOrder(symbol, pattern);
      const helds: Pinned<Vec<Held>> | null = declared ?? (skipsUnknown ? new Vec<Held>() : null);
      if (helds === null) return null;
      distinct = Distinct.from<Held>(helds);
    }
    let values = distinct;
    for (const declaration of declaredAgain) {
      if (declaration.kind !== DeclKind.Var) return null;
      const pattern = declaration.value;
      const valuesOfDeclaration = this.valuesOfDeclaration(symbol, pattern);
      if (valuesOfDeclaration === null) return null;
      for (const value of valuesOfDeclaration.all()) add(values, value);
    }
    if (bound.bindingKind(symbol) === BindingKind.Var && overwriting === null) {
      add(values, { kind: HeldKind.Primitive, value: { kind: ConstantKind.Undefined } });
    }
    const appended = pinned(new Vec<[u32, u32]>());
    for (const store of bound.storesTo(symbol)) {
      if (this.isDead(store.target)) continue;
      const parentOfExpr = bound.parentOfExpr(this.outermostCast(store.target));
      if (parentOfExpr.kind !== ParentKind.Expr) return null;
      const assignment = parentOfExpr.value;
      const kind = callSitesExprKind(hir, assignment);
      if (!(kind !== null && kind.kind === ExprKindTag.Assign)) return null;
      const value = kind.value;
      const boundParentOfExpr = bound.parentOfExpr(assignment);
      if (overwriting !== null && boundParentOfExpr.kind === ParentKind.Stmt) {
        const [list, start] = overwriting;
        const statement = boundParentOfExpr.value;
        if (equalsParent(bound.parentOfStmt(statement), list) && hir.stmts[statement].start < start) continue;
      }
      const storeKind = store.kind;
      if (
        storeKind.kind === StoreKindTag.Assign ||
        (storeKind.kind === StoreKindTag.CompoundAssign &&
          (storeKind.value === BinOp.Or || storeKind.value === BinOp.And || storeKind.value === BinOp.Nullish))
      ) {
        const valuesOfAlternative = this.valuesOfAlternative(value);
        if (valuesOfAlternative === null) return null;
        for (const value of valuesOfAlternative.all()) add(values, value);
      } else if (storeKind.kind === StoreKindTag.CompoundAssign && storeKind.value === BinOp.Add) {
        appended.push([assignment, value]);
      } else {
        return null;
      }
    }
    if (declaredAgain.length !== 0 && appended.length !== 0) return null;
    sharedSortUnstableByKey(appended.all(), it => hir.exprs[it[0]].pos, u32Cmp);
    const appendedAll = appended.all();
    for (const [assignment, value] of appendedAll) {
      if (!this.runsOnceForEachBinding(assignment, symbol, pattern)) {
        const openAtEnd = pinned(Distinct.new<Held>());
        for (const held of values.all.all()) {
          if (held.kind !== HeldKind.Text) return null;
          const text = held.value;
          text.push(Text.unknown());
          add(openAtEnd, { kind: HeldKind.Text, value: text });
        }
        values = openAtEnd;
        continue;
      }
      const valuesOf = this.valuesOf(value);
      if (valuesOf === null) return null;
      const before = values.all.length;
      const addValues = this.addValues(values.all, valuesOf);
      if (addValues === null) return null;
      for (const sum of addValues.all()) add(values, sum);
      if (this.payFor(values.all.length - before) === null) return null;
    }
    const values2 = pinned(this.addEntriesSet(symbol, values.all));
    const values3 = this.addPushedValues(symbol, pattern, values2);
    if (values3 === null) return null;
    return this.addValuesAddedToSet(symbol, values3);
  }

  /** What the variable `symbol` holds, if its assignments are made of what it held or its declaration is unknown. */
  valuesInOrder(symbol: SymbolId, pattern: PatId): Pinned<Vec<Held>> | null {
    const stores = this.inputs.bound.storesTo(symbol);
    const isAppended: StoreKind = { kind: StoreKindTag.CompoundAssign, value: BinOp.Add };
    if (!this.followsAssignments() || stores.length === 0 || stores.some(x => equalsStoreKind(x.kind, isAppended))) return null;
    return this.followPassed(follower => {
      const overwriting = follower.findStoreBeforeReads(symbol, pattern, true);
      const declared = follower.valuesOfDeclaration(symbol, pattern);
      const runsOnce = (it: Follower, e: ExprId): boolean => it.runsOnceForEachBinding(e, symbol, pattern);
      const values = pinned(follower.valuesAfterAssignments(symbol, declared ?? pinned(new Vec<Held>()), overwriting, runsOnce));
      return values.length !== 0 ? values : null;
    });
  }

  /** Returns true if a value assigned to `symbol` mentions it. */
  hasAssignmentMadeOf(symbol: SymbolId): boolean {
    const { hir, bound } = this.inputs;
    const all = bound.storesTo(symbol);
    const assigned = pinned(new Vec<[u32, u32]>());
    for (const item of all) {
      const f = (store: SymbolStore): [u32, u32] | null => {
        const target = this.outermostCast(store.target);
        const parentOfExpr = bound.parentOfExpr(target);
        if (parentOfExpr.kind === ParentKind.Expr) {
          const assignment = parentOfExpr.value;
          const kind = callSitesExprKind(hir, assignment);
          if (kind === null) return null;
          if (kind.kind === ExprKindTag.Assign) {
            const value = kind.value;
            return [hir.exprs[value].pos, hir.exprs[value].end];
          }
          return null;
        }
        return null;
      };
      const f2 = f(item);
      if (f2 === null) continue;
      assigned.push(f2);
    }
    if (assigned.length === 0) return false;
    sharedSortUnstableByKey(assigned.all(), it => it[0], u32Cmp);
    let left = vecOf(this.mentionsOf(symbol).all()).all();
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      const place = hir.exprs[item].pos;
      const behind = partitionPoint(assigned.room, 0, assigned.length, it => it[0] <= place);
      if (behind > 0) {
        const item = assigned.room[behind - 1];
        if (place >= item[0] && place < item[1]) {
          found = true;
          break;
        }
      }
    }
    return found;
  }

  valuesOfDeclaration(symbol: SymbolId, pattern: PatId): Pinned<Vec<Held>> | null {
    const { hir, bound } = this.inputs;
    const item = bound.patParent[pattern];
    if (item.kind === PatParentKind.Var) {
      const declaration = item.value;
      const statement = bound.varStmt[declaration];
      const parentOfStmt = bound.parentOfStmt(statement);
      if (parentOfStmt.kind === ParentKind.Stmt) {
        const above = parentOfStmt.value;
        const kind = hir.stmts[above].kind;
        switch (kind.kind) {
          case StmtKindTag.ForOf:
            if (!kind.isAwait) {
              const left = kind.left;
              const expr = kind.expr;
              if (left === statement) return this.valuesOfElements(expr);
            }
            if (kind.left === statement) return null;
            break;
          case StmtKindTag.ForIn: {
            if (kind.left === statement && exprIdIsSome(hir.varDecls[declaration].init)) return null;
            const left = kind.left;
            const expr = kind.expr;
            if (left === statement) {
              const valuesOfListing = this.valuesOfListing(expr, Listing.Keys);
              if (valuesOfListing === null) return null;
              const held = valuesOfListing.length > 0 ? valuesOfListing.pop() : null;
              if (held !== null && held.kind === HeldKind.ListOf) return held.value;
              return null;
            }
            break;
          }
        }
      }
      const initializer = exprIdSome(hir.varDecls[declaration].init);
      if (initializer !== null) return this.valuesOf(initializer);
      return vecOf<Held>([{ kind: HeldKind.Primitive, value: { kind: ConstantKind.Undefined } }]);
    }
    const x = bound.patParent[pattern];
    if (x.kind === PatParentKind.Elem) {
      const { first: whole, second: element } = x;
      const item = bound.patParent[whole];
      if (!(item.kind === PatParentKind.Var || item.kind === PatParentKind.Elem)) return null;
      const lists = this.valuesOfDeclaration(symbol, whole);
      if (lists === null) return null;
      return this.valuesAtPlaceOf(whole, element, lists);
    }
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    if (bindingInitializer.kind !== BindingInitializerKind.PatternProperty) return null;
    const { source, path } = bindingInitializer;
    const parameter = this.standIn;
    if (parameter !== null && path.length === 1) {
      const name = path.room[0];
      if (
        this.standInProperty === name &&
        equalsBinding(bound.binding(source), { kind: BindingTag.Symbol, value: parameter }) &&
        bound.storesTo(symbol).length === 0
      ) {
        return vecOf<Held>([{ kind: HeldKind.Text, value: callerUrlPlaceholder() }]);
      }
    }
    const opened = this.openParameters.length;
    const values = this.valuesOf(source);
    if (path.length === 1 && opened < this.openParameters.length) {
      const name = path.room[0];
      if (this.openParameters.room[opened].mention === source)
        this.openParameters.room[opened] = this.openParameters.room[opened].withDestructuredKey(name);
    }
    if (values === null) return null;
    let values2 = values;
    for (const name of path.all()) {
      const key = pinned(Buf.of(this.inputs.atoms.bytes(name)));
      const member = this.readMember(values2, [key], Chain.No);
      if (member === null) return null;
      values2 = member;
    }
    return values2;
  }

  valuesAtPlaceOf(whole: PatId, element: PatElemId, lists: Pinned<Vec<Held>>): Pinned<Vec<Held>> | null {
    const hir = this.inputs.hir;
    const kind = hir.pats[whole].kind;
    if (kind.kind !== PatKindTag.Array) return null;
    const elements = kind.value;
    const from = elements.start;
    const end = (elements.start + elements.len) >>> 0;
    const position = positionFrom(from, end, i => patElemIdFrom(i) === element);
    if (position === null) return null;
    if (exprIdIsSome(hir.patElems[element].default_)) return null;
    const values = pinned(Distinct.new<Held>());
    for (const list of lists.all()) {
      if (list.kind !== HeldKind.List) return null;
      const places = list.value;
      if (hir.patElems[element].isRest) {
        const rest = pinned(places.splitOff(Math.min(position, places.length)));
        add(values, { kind: HeldKind.List, value: rest });
        continue;
      }
      places.all();
      const placesHelds = places.all();
      if (position < placesHelds.length) {
        const place = placesHelds[position];
        for (const item of place.all()) add(values, item);
      } else {
        add(values, { kind: HeldKind.Primitive, value: { kind: ConstantKind.Undefined } });
      }
    }
    return values.all;
  }

  valuesOfElements(list: ExprId): Pinned<Vec<Held>> | null {
    const elements = pinned(Distinct.new<Held>());
    const valuesOf = this.valuesOf(list);
    if (valuesOf === null) return null;
    for (const value of valuesOf.all()) {
      let held: Pinned<Vec<Held>>;
      matched: {
        switch (value.kind) {
          case HeldKind.List: {
            const places = value.value;
            const helds = places.all();
            const vec = pinned(new Vec<Held>());
            for (const part of helds) {
              for (const item of part.all()) vec.push(item);
            }
            held = vec;
            break matched;
          }
          case HeldKind.ListOf:
            held = value.value;
            break matched;
          case HeldKind.SetOf:
            held = value.value;
            break matched;
          case HeldKind.MapOf: {
            const entries = value.value;
            held = vecOf(entries.it.value.all().map(x => cloneHeld(x)));
            break matched;
          }
          case HeldKind.Primitive:
            if (value.value.kind === ConstantKind.Undefined || value.value.kind === ConstantKind.Null) continue;
            break;
        }
        return null;
      }
      for (const value of held.all()) add(elements, value);
    }
    return elements.all;
  }

  valuesHandedByWalk(parameter: SymbolId): Pinned<Vec<Held>> | null {
    const { hir, bound } = this.inputs;
    const decls = bound.symbol(parameter).decls;
    const item = decls.length === 1 ? decls[0] : null;
    if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Param)) return null;
    const pattern = item.value;
    const boundItem = bound.patParent[pattern];
    let id: u32;
    let takenOutOf: [u32, u32] | null;
    if (boundItem.kind === PatParentKind.Param) {
      id = boundItem.value;
      takenOutOf = null;
    } else if (boundItem.kind === PatParentKind.Elem) {
      const { first: whole, second: element } = boundItem;
      const item = bound.patParent[whole];
      if (item.kind === PatParentKind.Param) {
        id = item.value;
        takenOutOf = [whole, element];
      } else {
        return null;
      }
    } else {
      return null;
    }
    const function_ = bound.paramFn[id];
    const owner = bound.fns[function_].owner;
    if (owner.kind !== FnOwnerKind.Expr) return null;
    const written = owner.value;
    const self = hir.fns[function_].params;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    const position = positionFrom(from, end, i => paramIdFrom(i) === id);
    if (position === null) return null;
    const holdsWhatItIsHanded =
      exprIdIsNone(hir.params[id].default_) &&
      (hir.params[id].flags & FLAGS_REST) === 0 &&
      bound.storesTo(parameter).length === 0 &&
      !bound.findsItself(hir, function_);
    const parentOfExpr = bound.parentOfExpr(written);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const walk = parentOfExpr.value;
    const kind = callSitesExprKind(hir, walk);
    if (!(kind !== null && kind.kind === ExprKindTag.Call)) return null;
    const call = kind.value;
    const call2 = hir.calls[call];
    const walkOfList = this.findWalkOfList(call2);
    if (walkOfList === null) return null;
    const list = walkOfList[0];
    if (!holdsWhatItIsHanded) return null;
    const range = call2.args.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    if (!(rangeFrom < to && exprIdFrom(ids[rangeFrom]) === written)) return null;
    if ((position === 0 || position === 1) && takenOutOf === null && this.followsAssignments()) {
      const held = this.valuesOf(list);
      if (held === null) return null;
      if (!held.all().some(x => x.kind === HeldKind.MapOf)) {
        if (position === 0) return this.valuesOfElements(list);
        return null;
      }
      // `map.forEach((value, key) => ..)`
      const values = pinned(Distinct.new<Held>());
      const valuesOfElements = this.valuesOfElements(list);
      if (valuesOfElements === null) return null;
      for (const entry of valuesOfElements.all()) {
        if (entry.kind === HeldKind.List) {
          const places = entry.value;
          if (places.length === 2) {
            const handed = places.swapRemove(1 - position);
            for (const item of handed.all()) add(values, item);
          }
        }
      }
      return values.all;
    }
    if (position === 0 && takenOutOf === null) return this.valuesOfElements(list);
    if (position === 0 && takenOutOf !== null) {
      const [whole, element] = takenOutOf;
      const elements = this.valuesOfElements(list);
      if (elements === null) return null;
      return this.valuesAtPlaceOf(whole, element, elements);
    }
    if (position === 2 && takenOutOf === null) return this.valuesOf(list);
    return null;
  }

  findWalkOfList(call: Call): [ExprId, SemaAtom] | null {
    const hir = this.inputs.hir;
    const key = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, call.callee));
    if (key === null) return null;
    if (key[1].kind !== MemberKeyKind.Name) return null;
    const list = key[0];
    const name = getValueOfMemberKey(key[1]);
    const walks = isListWalk(this.inputs.atoms.bytes(name));
    return walks && call.chain === Chain.No && this.keepsWalkedListAsWritten(call) ? [list, name] : null;
  }

  keepsWalkedListAsWritten(walk: Call): boolean {
    const { hir, bound } = this.inputs;
    const range = walk.args.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    const written = rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
    const written2 = written !== null ? callSitesExprKind(hir, fileInSkipTypeAssertions(hir, written)) : null;
    if (!(written2 !== null && written2.kind === ExprKindTag.Fn)) return false;
    const function_ = written2.value;
    const parameters = hir.fns[function_].params;
    const fromStart = parameters.start;
    const end = (parameters.start + parameters.len) >>> 0;
    const hasRest = anyFrom(fromStart, end, i => (hir.params[paramIdFrom(i)].flags & FLAGS_REST) !== 0);
    if (hasRest || bound.findsItself(hir, function_)) return false;
    const parametersFrom = parameters.start;
    const end2 = (parameters.start + parameters.len) >>> 0;
    const from2 = parametersFrom + 2;
    if (from2 >= end2) return true;
    const list = paramIdFrom(from2);
    const pattern = hir.params[list].pat;
    if (hir.pats[pattern].kind.kind !== PatKindTag.Ident) return false;
    const holder = bound.declaredSymbol({ kind: DeclKind.Param, value: pattern });
    return (
      this.takeAsKeptAsWritten(holder) &&
      bound.dynamicLookupScope({ kind: NodeDataKind.Pat, value: pattern }) === null &&
      !bound.isVisibleToEval(holder)
    );
  }

  /** Returns true if the file stores to a member of `holder`, deletes one, or hands `holder` to a built-in that writes into its first argument. */
  writesMemberOf(holder: SymbolId, name: SemaAtom): boolean {
    const { hir, bound, atoms } = this.inputs;
    const mentions = pinned(findMentionsOf(hir, bound, holder, name));
    const all = mentions.all();
    let found: boolean = false;
    for (const item of all) {
      const parentOfExpr = bound.parentOfExpr(item);
      let holds: boolean;
      if (parentOfExpr.kind !== ParentKind.Expr) {
        holds = false;
      } else {
        const above = parentOfExpr.value;
        const key = fileInMemberKey(hir, above);
        if (key !== null && key[0] === item) {
          const parentOfExpr = bound.parentOfExpr(above);
          let isDeleted: boolean = false;
          if (parentOfExpr.kind === ParentKind.Expr) {
            const user = parentOfExpr.value;
            const kind = hir.exprs[user].kind;
            if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete) isDeleted = true;
          }
          holds = isDeleted || bound.getAssignmentTarget(hir, above) !== null;
        } else {
          const kind = hir.exprs[above].kind;
          if (kind.kind !== ExprKindTag.Call) {
            holds = false;
          } else {
            const call = kind.value;
            const key = fileInMemberKey(hir, hir.calls[call].callee);
            if (!(key !== null && key[1].kind === MemberKeyKind.Name)) {
              holds = false;
            } else {
              const of = key[0];
              const method = getValueOfMemberKey(key[1]);
              const isGlobal = isFreeName(hir, bound, of, [KNOWN_Object, atoms.intern(letters("Reflect"))]);
              const bytes = atoms.bytes(method);
              let writes: boolean =
                isText(bytes, "assign") ||
                isText(bytes, "defineProperty") ||
                isText(bytes, "defineProperties") ||
                isText(bytes, "setPrototypeOf");
              if (!writes) {
                const bytes = atoms.bytes(method);
                writes = isText(bytes, "set") || isText(bytes, "deleteProperty");
              }
              holds = writes && isGlobal;
              if (holds) {
                const range = hir.calls[call].args.range();
                const ids = hir.ids;
                const [rangeFrom, to] = range;
                holds = rangeFrom < to && exprIdFrom(ids[rangeFrom]) === item;
              }
            }
          }
        }
      }
      if (holds) {
        found = true;
        break;
      }
    }
    return found;
  }

  /** `list.find(fs.existsSync)`: a function of `node:fs` that reads neither changes nor keeps what a walk hands it, unless the file replaces it. What the list was written with stays one of its values even then. */
  findWalkByRead(call: Call): [ExprId, SemaAtom] | null {
    const { hir, bound } = this.inputs;
    if (findListIteratedByRead(this.inputs, call.callee, call.args) === null) return null;
    const range = call.args.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    if (rangeFrom >= to) return null;
    const handed = fileInSkipTypeAssertions(hir, exprIdFrom(ids[rangeFrom]));
    const key = fileInMemberKey(hir, handed);
    if (key !== null) {
      const module = key[0];
      const module2 = fileInSkipTypeAssertions(hir, module);
      const kind = hir.exprs[module2].kind;
      const binding = bound.binding(module2);
      if (
        !(!(kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) || !this.writesMemberOf(binding.value, kind.value)) &&
        !this.keepsKnownAlternatives
      )
        return null;
    }
    const exprId = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, call.callee));
    if (exprId === null) return null;
    if (exprId[1].kind === MemberKeyKind.Name) {
      const list = exprId[0];
      const name = getValueOfMemberKey(exprId[1]);
      return [list, name];
    }
    return null;
  }

  valuesOfWalk(call: Call): Pinned<Vec<Held>> | null {
    const byRead = this.findWalkByRead(call);
    const byRead2 = byRead !== null && call.chain === Chain.No ? byRead : null;
    const walkOfList = byRead2 ?? this.findWalkOfList(call);
    if (walkOfList === null) return null;
    const [list, name] = walkOfList;
    const bytes = this.inputs.atoms.bytes(name);
    if (isText(bytes, "filter")) {
      const valuesOfElements = this.valuesOfElements(list);
      if (valuesOfElements === null) return null;
      return vecOf<Held>([{ kind: HeldKind.ListOf, value: valuesOfElements }]);
    }
    if (isText(bytes, "find") || isText(bytes, "findLast")) {
      const values = this.valuesOfElements(list);
      if (values === null) return null;
      return withUndefined(values);
    }
    if (isText(bytes, "map")) {
      const values = pinned(Distinct.new<Held>());
      const range = call.args.range();
      const ids = this.inputs.hir.ids;
      const [rangeFrom, to] = range;
      if (rangeFrom >= to) return null;
      const valuesOf = this.valuesOf(exprIdFrom(ids[rangeFrom]));
      if (valuesOf === null) return null;
      for (const maker of valuesOf.all()) {
        if (maker.kind !== HeldKind.Function) return null;
        const maker2 = maker.value;
        const valuesReturnedBy = this.valuesReturnedBy(maker2, null);
        if (valuesReturnedBy === null) return null;
        for (const value of valuesReturnedBy.all()) add(values, value);
      }
      return vecOf<Held>([{ kind: HeldKind.ListOf, value: values.all }]);
    }
    return null;
  }

  findListingOfObject(call: Call): [ExprId, Listing] | null {
    const { hir, bound, atoms } = this.inputs;
    const key = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, call.callee));
    if (key === null) return null;
    if (key[1].kind !== MemberKeyKind.Name) return null;
    const holder = key[0];
    const name = getValueOfMemberKey(key[1]);
    const bytes = atoms.bytes(name);
    let lister: u32;
    let listing: Listing;
    if (isText(bytes, "keys") || isText(bytes, "getOwnPropertyNames")) {
      lister = KNOWN_Object;
      listing = Listing.Keys;
    } else if (isText(bytes, "ownKeys")) {
      lister = atoms.intern(letters("Reflect"));
      listing = Listing.Keys;
    } else if (isText(bytes, "values")) {
      lister = KNOWN_Object;
      listing = Listing.Values;
    } else if (isText(bytes, "entries")) {
      lister = KNOWN_Object;
      listing = Listing.Entries;
    } else {
      return null;
    }
    const holder2 = fileInSkipTypeAssertions(hir, holder);
    const range = call.args.range();
    const all = hir.ids;
    const [from, to] = range;
    let arguments_ = subarray(all, from, to);
    const left = arguments_;
    if (left.length > 0) arguments_ = subarray(left, 1);
    if (left.length === 0) return null;
    const left2 = arguments_;
    if (left2.length > 0) arguments_ = subarray(left2, 1);
    const table = left2.length === 0 ? left[0] : null;
    if (table === null) return null;
    return call.chain !== Chain.Start && isFreeName(hir, bound, holder2, [lister]) ? [table, listing] : null;
  }

  valuesOfListing(table: ExprId, listing: Listing): Pinned<Vec<Held>> | null {
    const listed = pinned(Distinct.new<Held>());
    const valuesOf = this.valuesOf(table);
    if (valuesOf === null) return null;
    for (const table of valuesOf.all()) {
      if (table.kind !== HeldKind.Object) {
        if (table.kind === HeldKind.Primitive && (table.value.kind === ConstantKind.Undefined || table.value.kind === ConstantKind.Null))
          continue;
        return null;
      }
      const literal = table.value;
      const propertiesOf = this.propertiesOf(literal);
      if (propertiesOf === null) return null;
      const bufs = propertiesOf.all();
      for (const [key, value] of bufs) {
        let held: Pinned<Vec<Held>>;
        switch (listing) {
          case Listing.Keys:
            held = vecOf([{ kind: HeldKind.Text, value: Text.whole(key.bytes()) }]);
            break;
          case Listing.Values: {
            const valuesOf = this.valuesOf(value);
            if (valuesOf === null) return null;
            held = valuesOf;
            break;
          }
          default: {
            const key2 = pinned(vecOf<Held>([{ kind: HeldKind.Text, value: Text.whole(key.bytes()) }]));
            const valuesOf = this.valuesOf(value);
            if (valuesOf === null) return null;
            held = vecOf<Held>([{ kind: HeldKind.List, value: vecOf<Pinned<Vec<Held>>>([key2, valuesOf]) }]);
            break;
          }
        }
        for (const item of held.all()) add(listed, item);
      }
    }
    return vecOf<Held>([{ kind: HeldKind.ListOf, value: listed.all }]);
  }

  runsOnceForEachBinding(code: ExprId, symbol: SymbolId, pattern: PatId): boolean {
    const { hir, bound } = this.inputs;
    const item = bound.patParent[pattern];
    if (item.kind !== PatParentKind.Var) return false;
    const declaration = item.value;
    const holder = bound.bindingKind(symbol) === BindingKind.Var ? null : bound.parentOfStmt(bound.varStmt[declaration]);
    if (holder !== null && holder.kind === ParentKind.Stmt && hir.stmts[holder.value].kind.kind === StmtKindTag.For) return false;
    const statement = bound.statementOfExpr(code);
    if (statement === null) return false;
    let statement2: StmtId = statement;
    if (isLoop(hir.stmts[statement2].kind)) return false;
    for (;;) {
      const above = bound.parentOfStmt(statement2);
      if (holder !== null && equalsParent(holder, above)) return true;
      switch (above.kind) {
        case ParentKind.Stmt: {
          const above2 = above.value;
          if (!isLoop(hir.stmts[above2].kind)) {
            statement2 = above2;
            continue;
          }
          break;
        }
        case ParentKind.Case: {
          const case_ = above.value;
          statement2 = bound.caseStmt[case_];
          continue;
        }
        case ParentKind.FnBody:
        case ParentKind.File:
          return holder === null;
      }
      return false;
    }
  }

  findCallOfMember(member: ExprId): [ExprId, Call] | null {
    const hir = this.inputs.hir;
    const parentOfExpr = this.inputs.bound.parentOfExpr(member);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const above = parentOfExpr.value;
    const kind = callSitesExprKind(hir, above);
    if (kind !== null && kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      if (hir.calls[call].callee === member) return [above, hir.calls[call]];
    }
    return null;
  }

  findPush(mention: ExprId): [ExprId, Call] | null {
    const { hir, bound } = this.inputs;
    const parentOfExpr = bound.parentOfExpr(mention);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const member = parentOfExpr.value;
    const key = fileInMemberKey(hir, member);
    if (!(key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === push)) return null;
    const object = key[0];
    const callOfMember = this.findCallOfMember(member);
    if (callOfMember === null) return null;
    const [pushing, call] = callOfMember;
    const boundParentOfExpr = bound.parentOfExpr(pushing);
    const isStatement = boundParentOfExpr.kind === ParentKind.Stmt && hir.stmts[boundParentOfExpr.value].kind.kind === StmtKindTag.Expr;
    return object === mention && call.chain === Chain.No && isStatement ? [pushing, call] : null;
  }

  findAdd(mention: ExprId): Call | null {
    const { hir, bound, atoms } = this.inputs;
    const parentOfExpr = bound.parentOfExpr(mention);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const member = parentOfExpr.value;
    const key = fileInMemberKey(hir, member);
    if (key === null) return null;
    if (key[1].kind !== MemberKeyKind.Name) return null;
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    const callOfMember = this.findCallOfMember(member);
    if (callOfMember === null) return null;
    const [adding, call] = callOfMember;
    const boundParentOfExpr = bound.parentOfExpr(adding);
    const isStatement = boundParentOfExpr.kind === ParentKind.Stmt && hir.stmts[boundParentOfExpr.value].kind.kind === StmtKindTag.Expr;
    return object === mention && isText(atoms.bytes(name), "add") && call.chain === Chain.No && isStatement ? call : null;
  }

  isInitializedWithSet(symbol: SymbolId): boolean {
    const { hir, bound } = this.inputs;
    if (!bound.isStableBinding(symbol)) return false;
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    if (bindingInitializer.kind === BindingInitializerKind.Expression) {
      const written = bindingInitializer.value;
      const kind = callSitesExprKind(hir, fileInSkipTypeAssertions(hir, written));
      if (kind !== null && kind.kind === ExprKindTag.New && this.isConstructionOfSet(hir.calls[kind.value])) return true;
    }
    return false;
  }

  addValuesAddedToSet(symbol: SymbolId, values: Pinned<Vec<Held>>): Pinned<Vec<Held>> | null {
    if (!this.isInitializedWithSet(symbol)) return values;
    let result: [Held] | null;
    try {
      if (values.length !== 1) throw new ThrownVecAlternativesHeld(values);
      result = [values.room[0]];
    } catch (e) {
      if (!(e instanceof ThrownVecAlternativesHeld)) throw e;
      result = null;
    }
    if (result === null) return null;
    if (result[0].kind !== HeldKind.SetOf) return null;
    const held = getValueOfHeld(result[0]);
    const held2 = pinned(Distinct.from<Held>(held));
    const hir = this.inputs.hir;
    for (const mention of this.mentionsOf(symbol).all()) {
      const call = this.findAdd(mention);
      if (call === null) continue;
      const range = call.args.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      let added2: u32 | null = null;
      for (let i = rangeFrom; i < to; i++) {
        added2 = exprIdFrom(ids[i]);
        break;
      }
      if (added2 !== null) {
        const kind = callSitesExprKind(hir, added2);
        if ((kind !== null && kind.kind === ExprKindTag.Spread) || kind === null) return null;
      }
      const added: Pinned<Vec<Held>> =
        added2 !== null
          ? (this.valuesApartFromItself(added2) ?? someText())
          : vecOf<Held>([{ kind: HeldKind.Primitive, value: { kind: ConstantKind.Undefined } }]);
      for (const value of added.all()) add(held2, value);
    }
    return vecOf<Held>([{ kind: HeldKind.SetOf, value: held2.all }]);
  }

  isInitializedWithList(symbol: SymbolId): boolean {
    const { hir, bound } = this.inputs;
    if (!bound.isStableBinding(symbol)) return false;
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    if (bindingInitializer.kind === BindingInitializerKind.Expression) {
      const written = bindingInitializer.value;
      const kind = callSitesExprKind(hir, fileInSkipTypeAssertions(hir, written));
      if (kind !== null && kind.kind === ExprKindTag.Array) return true;
    }
    return false;
  }

  addPushedValues(symbol: SymbolId, pattern: PatId, values: Pinned<Vec<Held>>): Pinned<Vec<Held>> | null {
    if (!this.isInitializedWithList(symbol)) return values;
    const lists = pinned(Distinct.from<Held>(values));
    let elements: Pinned<Distinct<Held>> | null = null;
    let paid: u32 = 0;
    for (const mention of this.mentionsOf(symbol).all()) {
      const push = this.findPush(mention);
      if (push === null) continue;
      const [pushing, call] = push;
      if (!this.runsOnceForEachBinding(pushing, symbol, pattern)) return null;
      const valuesOfList = this.valuesOfList(call.args);
      if (valuesOfList === null) return null;
      if (valuesOfList.length === 0) return null;
      const held = valuesOfList.pop();
      if (held.kind !== HeldKind.List) return null;
      const pushed = held.value;
      const left = this.textsLeft;
      const count = lists.all.length;
      if (elements === null && count > left) {
        this.textsLeft = (left + paid) >>> 0;
        const held = pinned(Distinct.new<Held>());
        for (const list of lists.all.all()) {
          if (list.kind !== HeldKind.List) return null;
          const places = list.value;
          for (const part of places.all()) {
            for (const item of part.all()) add(held, cloneHeld(item));
          }
        }
        elements = held;
      }
      if (elements !== null) {
        for (const part of pushed.all()) {
          for (const item of part.all()) add(elements, item);
        }
        continue;
      }
      if (this.payFor(lists.all.length) === null) return null;
      paid = (paid + count) >>> 0;
      const end = lists.all.length;
      for (let index = 0; index < end; index++) {
        const item = lists.all.room[index];
        if (item.kind !== HeldKind.List) return null;
        const places = item.value;
        const helds = places.all();
        const pushedHelds = pushed.all();
        const longer = pinned(new Vec<Pinned<Vec<Held>>>());
        for (const held of helds) longer.push(vecOf(held.all().map(x => cloneHeld(x))));
        for (const pushedHeld of pushedHelds) longer.push(vecOf(pushedHeld.all().map(x => cloneHeld(x))));
        add(lists, { kind: HeldKind.List, value: longer });
      }
    }
    return elements !== null ? vecOf([{ kind: HeldKind.ListOf, value: pinned(elements.all.moved()) }]) : lists.all;
  }

  isExported(symbol: SymbolId): boolean {
    "use inline";
    return isExported(this.inputs.hir, this.inputs.bound, symbol);
  }

  takeAsKeptAsWritten(symbol: SymbolId): boolean {
    if (this.findings.notKeptAsWritten.has(symbol)) return false;
    if (!this.findings.keptAsWritten.has(symbol) && this.keptAsWritten.insert(symbol)) this.unchecked.push(symbol);
    return true;
  }

  isKeptAsWritten(symbol: SymbolId): boolean {
    const bound = this.inputs.bound;
    const findsEveryStore = this.needsNoContentsProof();
    let isKept = !this.isExported(symbol);
    for (const mention of this.mentionsOf(symbol).all()) {
      if (!isKept && !findsEveryStore) return false;
      const keeps =
        bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: mention }) === null &&
        (this.storesWithoutHandingOn(mention) ||
          (this.findPush(mention) !== null && this.isInitializedWithList(symbol)) ||
          (this.findAdd(mention) !== null && this.isInitializedWithSet(symbol)) ||
          this.keepsAsWritten(mention));
      isKept &&= keeps;
    }
    return isKept;
  }

  storesWithoutHandingOn(mention: ExprId): boolean {
    const { hir, bound } = this.inputs;
    if (!bound.isStoreTarget(mention)) return false;
    const parentOfExpr = bound.parentOfExpr(this.outermostCast(mention));
    if (parentOfExpr.kind === ParentKind.Expr) {
      const assignment = parentOfExpr.value;
      const kind = hir.exprs[assignment].kind;
      if (
        kind.kind === ExprKindTag.Assign &&
        kind.op !== 255 &&
        ((kind.op as BinOp) === BinOp.And || (kind.op as BinOp) === BinOp.Or || (kind.op as BinOp) === BinOp.Nullish)
      )
        return this.keepsAsWritten(assignment);
    }
    return true;
  }

  standsInOptionsOfResolve(property: PropId): boolean {
    const { hir, bound } = this.inputs;
    const options = this.outermostCast(bound.propOwner[property]);
    const parentOfExpr = bound.parentOfExpr(options);
    if (parentOfExpr.kind === ParentKind.Expr) {
      const call = parentOfExpr.value;
      const siteKind = callSiteKind(hir, bound, call);
      if (siteKind !== null && siteKind.kind === ImportSiteKindTag.RequireResolve) {
        const kind = hir.exprs[call].kind;
        if (
          kind.kind === ExprKindTag.Call &&
          hir.calls[kind.value].args.len === 2 &&
          fileInIdAt(hir, hir.calls[kind.value].args, 1) === options
        )
          return true;
      }
    }
    return false;
  }

  holdsWhatCannotBeChanged(e: ExprId): boolean {
    const answer = this.hasReadonlyProperty(e);
    if (answer !== null) return answer;
    const values = this.valuesOf(e);
    return values !== null && !values.all().some(x => heldCanBeChanged(x));
  }

  /** The same of `name.key`, without a list of what the property holds for each mention. */
  hasReadonlyProperty(e: ExprId): boolean | null {
    const hir = this.inputs.hir;
    const e2 = fileInSkipTypeAssertions(hir, e);
    const kind = callSitesExprKind(hir, e2);
    if (kind === null) return null;
    if (!(kind.kind === ExprKindTag.Dot && kind.chain === Chain.No)) return null;
    const exprId = fileInMemberKey(hir, e2);
    if (exprId === null) return null;
    const [object, key] = exprId;
    const object2 = fileInSkipTypeAssertions(hir, object);
    if (this.standIn !== null) return null;
    const exprKind2 = callSitesExprKind(hir, object2);
    if (exprKind2 === null) return null;
    if (exprKind2.kind !== ExprKindTag.Ident) return null;
    const objects = this.valuesOf(object2);
    if (objects === null) return null;
    const keys = this.keysOf(key);
    if (keys === undefined) return null;
    if (keys === null) return null;
    for (const held of objects.all()) {
      if (held.kind !== HeldKind.Object) return null;
      const literal = held.value;
      for (const key of keys.all()) {
        const valuesUnderKey = this.valuesUnderKey(literal, key.bytes());
        if (valuesUnderKey === null) return null;
        if (valuesUnderKey.length === 0) return null;
        const key2 = this.inputs.atoms.intern(key.bytes());
        const known = this.callContext();
        const known2: FollowedKey = { kind: FollowedKeyKind.Property, first: literal, second: key2 };
        const x = this.followed.find([known, known2]);
        const followed: Followed | null = x !== null ? this.followed.rows.values.room[x] : this.findings.followed.get([known, known2]);
        if (followed !== null) {
          const values = followed.values;
          if (values === null) return null;
          if (values.all().some(x => heldCanBeChanged(x))) return false;
        } else {
          const valuesOfPropertyOnce = this.valuesOfPropertyOnce(literal, key2);
          if (valuesOfPropertyOnce === null) return null;
          if (valuesOfPropertyOnce.all().some(x => heldCanBeChanged(x))) return false;
        }
      }
    }
    return true;
  }

  /** Whatever the operands are, the result is no object. */
  makesText(e: ExprId): boolean {
    const hir = this.inputs.hir;
    const kind = callSitesExprKind(hir, fileInSkipTypeAssertions(hir, e));
    if (kind !== null && (kind.kind === ExprKindTag.Template || (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add))) return true;
    if (kind !== null && kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
      return this.findPathJoiningFunction(callee) !== null;
    }
    return false;
  }

  keepsAsWritten(e: ExprId): boolean {
    const { hir, bound } = this.inputs;
    const e2 = this.outermostCast(e);
    const parentOfExpr = bound.parentOfExpr(e2);
    let above: ExprId;
    switch (parentOfExpr.kind) {
      case ParentKind.Expr:
        above = parentOfExpr.value;
        break;
      case ParentKind.VarInit: {
        const declaration = parentOfExpr.value;
        const pattern = hir.varDecls[declaration].pat;
        if (hir.pats[pattern].kind.kind === PatKindTag.Ident) return this.asksName(pattern, bound.initializedBinding(pattern));
        return this.asksNamesOf(
          pattern,
          a => {
            return { kind: DeclKind.Var, value: a };
          },
          0xffffffff,
        );
      }
      case ParentKind.FnBody: {
        const function_ = parentOfExpr.value;
        return this.isAnswerOnlyTested(function_);
      }
      case ParentKind.Prop: {
        const property = parentOfExpr.value;
        return this.standsInOptionsOfResolve(property);
      }
      case ParentKind.Stmt: {
        const statement = parentOfExpr.value;
        const kind = hir.stmts[statement].kind;
        switch (kind.kind) {
          case StmtKindTag.Return: {
            const function_ = this.findFunctionAround(statement);
            if (function_ !== null) return this.isAnswerOnlyTested(function_);
            return false;
          }
          case StmtKindTag.Expr:
          case StmtKindTag.If:
          case StmtKindTag.While:
          case StmtKindTag.DoWhile:
          case StmtKindTag.For:
          case StmtKindTag.ForIn:
          case StmtKindTag.Switch:
            return true;
          case StmtKindTag.ForOf:
            if (kind.expr === e2) {
              const elements = this.valuesOfElements(e2);
              return elements !== null && !elements.all().some(x => heldCanBeChanged(x));
            }
            break;
        }
        return false;
      }
      default:
        return false;
    }
    const kind = hir.exprs[above].kind;
    switch (kind.kind) {
      case ExprKindTag.Dot:
        if (kind.obj === e2) {
          const member = this.outermostCast(above);
          const parentOfExpr = bound.parentOfExpr(member);
          let isDeleted: boolean = false;
          if (parentOfExpr.kind === ParentKind.Expr) {
            const user = parentOfExpr.value;
            const kind = hir.exprs[user].kind;
            if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete) isDeleted = true;
          }
          const boundParentOfExpr = bound.parentOfExpr(member);
          let isTag: boolean = false;
          if (boundParentOfExpr.kind === ParentKind.Expr) {
            const user = boundParentOfExpr.value;
            const kind = hir.exprs[user].kind;
            if (kind.kind === ExprKindTag.TaggedTemplate && hir.calls[kind.value].callee === member) isTag = true;
          }
          if (bound.getAssignmentTarget(hir, member) !== null) return this.joinsWhatIsStored(above, member);
          if (isDeleted || isTag) return false;
          if (this.findCallOfMember(member) !== null)
            return this.asksListWithoutChangingIt(above) || this.callsFunctionThatCannotSeeItsHolder(above);
          return this.holdsWhatCannotBeChanged(above) || this.keepsAsWritten(above);
        }
        return false;
      case ExprKindTag.Index:
        if (kind.obj === e2) {
          const member = this.outermostCast(above);
          const parentOfExpr = bound.parentOfExpr(member);
          let isDeleted: boolean = false;
          if (parentOfExpr.kind === ParentKind.Expr) {
            const user = parentOfExpr.value;
            const kind = hir.exprs[user].kind;
            if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete) isDeleted = true;
          }
          const boundParentOfExpr = bound.parentOfExpr(member);
          let isTag: boolean = false;
          if (boundParentOfExpr.kind === ParentKind.Expr) {
            const user = boundParentOfExpr.value;
            const kind = hir.exprs[user].kind;
            if (kind.kind === ExprKindTag.TaggedTemplate && hir.calls[kind.value].callee === member) isTag = true;
          }
          if (bound.getAssignmentTarget(hir, member) !== null) return this.joinsWhatIsStored(above, member);
          if (isDeleted || isTag) return false;
          if (this.findCallOfMember(member) !== null)
            return this.asksListWithoutChangingIt(above) || this.callsFunctionThatCannotSeeItsHolder(above);
          return this.holdsWhatCannotBeChanged(above) || this.keepsAsWritten(above);
        }
        return true;
      case ExprKindTag.Template:
        return true;
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Not || kind.op === UnOp.Typeof || kind.op === UnOp.Void) return true;
        return false;
      case ExprKindTag.Binary: {
        const op = kind.op;
        const left = kind.left;
        switch (op) {
          case BinOp.And:
          case BinOp.Or:
          case BinOp.Nullish:
            return this.keepsAsWritten(above);
          case BinOp.Comma:
            return left === e2 || this.keepsAsWritten(above);
          case BinOp.Instanceof:
            return left !== e2;
          default:
            return true;
        }
        break;
      }
      case ExprKindTag.Cond:
        return kind.test === e2 || this.keepsAsWritten(above);
      case ExprKindTag.Spread: {
        const parentOfExpr = bound.parentOfExpr(above);
        const isInList = parentOfExpr.kind === ParentKind.Expr && hir.exprs[parentOfExpr.value].kind.kind === ExprKindTag.Array;
        const elements = this.valuesOfElements(e2);
        return isInList && elements !== null && !elements.all().some(x => heldCanBeChanged(x));
      }
      case ExprKindTag.New: {
        const call = kind.value;
        if (this.isConstructionOfSet(hir.calls[call])) {
          const elements = this.valuesOfElements(e2);
          return hir.calls[call].callee !== e2 && elements !== null && !elements.all().some(x => heldCanBeChanged(x));
        }
        return false;
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        if (this.findListingOfObject(hir.calls[call]) !== null) {
          const listingOfObject = this.findListingOfObject(hir.calls[call]);
          const listsPairs = listingOfObject !== null && listingOfObject[1] === Listing.Entries;
          const listed = this.valuesOfElements(above);
          if (listed === null) return false;
          const all = listed.all();
          let found: boolean = true;
          for (const item of all) {
            const held = item;
            let holds: boolean;
            if (held.kind === HeldKind.List && listsPairs) {
              const helds = held.value.all();
              let holds2: boolean = false;
              outer2: for (const part of helds) {
                for (const item of part.all()) {
                  if (heldCanBeChanged(item)) {
                    holds2 = true;
                    break outer2;
                  }
                }
              }
              holds = !holds2;
            } else {
              holds = !heldCanBeChanged(held);
            }
            if (!holds) {
              found = false;
              break;
            }
          }
          return found;
        }
        const call2 = kind.value;
        if (hir.calls[call2].callee === e2) return true;
        const call3 = kind.value;
        if (this.joinsAssignedValues(e2, hir.calls[call3])) return this.keepsAsWritten(above);
        const call4 = kind.value;
        return callSiteKind(hir, bound, above) !== null || this.asksParameterThatTakes(e2, hir.calls[call4], 0xffffffff);
      }
      case ExprKindTag.ImportCall:
        return callSiteKind(hir, bound, above) !== null;
      default:
        return false;
    }
  }

  asksWhoTakes(e: ExprId, layers: u32): boolean {
    const e2 = this.outermostCast(e);
    const x = this.askedWhoTakes.find([e2, layers]);
    const x2: boolean | null = x !== null ? this.askedWhoTakes.rows.values.room[x] : this.findings.askedWhoTakes.get([e2, layers]);
    if (x2 !== null) {
      const known = x2;
      return known;
    }
    const shallowest = this.shallowestBeingAsked.get(e2);
    if (shallowest !== null && shallowest < layers) return false;
    this.askedWhoTakes.insert([e2, layers], true);
    const begun = this.askedWhileOpen.length;
    this.askedWhileOpen.push([e2, layers]);
    this.shallowestBeingAsked.insert(e2, layers);
    const isAsked = this.asksWhoStandsAround(e2, layers);
    if (shallowest !== null) {
      this.shallowestBeingAsked.insert(e2, shallowest);
    } else {
      this.shallowestBeingAsked.delete(e2);
    }
    if (!isAsked) {
      for (const leaned of this.askedWhileOpen.drainFrom(begun)) {
        const x = this.askedWhoTakes.lookUp(leaned);
        if (x !== undefined && x === true) {
          this.askedWhoTakes.delete(leaned);
        }
      }
    } else if (begun === 0) {
      this.askedWhileOpen.length = 0;
    }
    this.askedWhoTakes.insert([e2, layers], isAsked);
    return isAsked;
  }

  asksName(pattern: PatId, binding: Binding): boolean {
    const bound = this.inputs.bound;
    if (binding.kind === BindingTag.Symbol) {
      const holder = binding.value;
      return (
        this.takeAsKeptAsWritten(holder) &&
        bound.dynamicLookupScope({ kind: NodeDataKind.Pat, value: pattern }) === null &&
        !bound.isVisibleToEval(holder)
      );
    }
    return false;
  }

  fillsTheNameItDeclares(pattern: PatId, written: SemaAtom, decl: (a: PatId) => Decl): boolean {
    const { hir, bound } = this.inputs;
    let root: PatId = pattern;
    let function_: FnId;
    outer: for (;;) {
      const item = bound.patParent[root];
      switch (item.kind) {
        case PatParentKind.Prop:
          root = item.first;
          break;
        case PatParentKind.Elem:
          root = item.first;
          break;
        case PatParentKind.Param: {
          const it = item.value;
          function_ = bound.paramFn[it];
          break outer;
        }
        case PatParentKind.Var: {
          const declared: Binding = { kind: BindingTag.Symbol, value: bound.declaredSymbol(decl(pattern)) };
          return equalsBinding(bound.initializedBinding(pattern), declared);
        }
        case PatParentKind.None:
          return false;
      }
    }
    const owner = bound.fns[function_].owner;
    const text = fnOwnerTextOfExpressionOrDeclaration(owner, hir);
    if (text === null) return false;
    return this.writtenNames.find(hir, written).every(x => {
      const pos = hir.exprs[x[1]].pos;
      return !(pos >= text[0] && pos < text[1]);
    });
  }

  asksNamesOf(pattern: PatId, decl: (a: PatId) => Decl, layers: u32): boolean {
    const { hir, bound } = this.inputs;
    const kind = hir.pats[pattern].kind;
    switch (kind.kind) {
      case PatKindTag.Missing:
        return true;
      case PatKindTag.Ident: {
        const written = kind.value;
        const name = bound.declaredSymbol(decl(pattern));
        const item = bound.patParent[pattern];
        const isDestructuringSource = !(item.kind === PatParentKind.Var || item.kind === PatParentKind.Param);
        const isCopied = bound.runtime.parameterVarCopies().some(x => x.parameter === name || x.variable === name);
        const fillsAnother =
          decl(pattern).kind === DeclKind.Var &&
          !equalsBinding(bound.initializedBinding(pattern), { kind: BindingTag.Symbol, value: name });
        if (this.isExported(name) || isCopied || fillsAnother) return false;
        const isSeenHereAlone =
          bound.dynamicLookupScope({ kind: NodeDataKind.Pat, value: pattern }) === null && !bound.isVisibleToEval(name);
        const mentions = pinned(this.mentionsOf(name));
        if (mentions.length === 0) return isSeenHereAlone && this.fillsTheNameItDeclares(pattern, written, decl);
        const mention = mentions.room[0];
        const holdsNothingToChange = isDestructuringSource && isSeenHereAlone && this.holdsWhatCannotBeChanged(mention);
        return holdsNothingToChange || this.asksName(pattern, { kind: BindingTag.Symbol, value: name });
      }
      case PatKindTag.Object: {
        if (layers === 0) return true;
        const taken = kind.value;
        const from = taken.start;
        const end = (taken.start + taken.len) >>> 0;
        return allFrom(from, end, i => {
          const it = patPropIdFrom(i);
          return this.asksNamesOf(hir.patProps[it].value, decl, (layers - 1) >>> 0);
        });
      }
      case PatKindTag.Array: {
        if (layers === 0) return true;
        const taken = kind.value;
        const from = taken.start;
        const end = (taken.start + taken.len) >>> 0;
        return allFrom(from, end, i => {
          const it = patElemIdFrom(i);
          const below = (layers - bitOf(!hir.patElems[it].isRest)) >>> 0;
          return this.asksNamesOf(hir.patElems[it].pat, decl, below);
        });
      }
    }
  }

  asksParameter(function_: FnId, position: usize, layers: u32): boolean {
    const { hir, bound } = this.inputs;
    const parameters = hir.fns[function_].params;
    const from = parameters.start;
    const end = (parameters.start + parameters.len) >>> 0;
    const hasRest = anyFrom(from, end, i => (hir.params[paramIdFrom(i)].flags & FLAGS_REST) !== 0);
    const ways = FUNCTION_FLAGS_USES_ARGUMENTS | FUNCTION_FLAGS_HAS_DIRECT_EVAL;
    if (hasRest || (bound.functionFlags(function_) & ways) !== 0) return false;
    const fromStart = parameters.start;
    const end2 = (parameters.start + parameters.len) >>> 0;
    const from2 = fromStart + position;
    if (from2 >= end2) return true;
    const id = paramIdFrom(from2);
    return this.asksNamesOf(
      hir.params[id].pat,
      a => {
        return { kind: DeclKind.Param, value: a };
      },
      layers,
    );
  }

  asksParameterThatTakes(argument: ExprId, call: Call, layers: u32): boolean {
    const hir = this.inputs.hir;
    const range = call.args.range();
    const all = hir.ids;
    const [from, to] = range;
    const position = positionFrom(from, to, i => exprIdFrom(all[i]) === argument);
    if (position === null) return false;
    let holds = call.chain !== Chain.No;
    if (!holds) {
      const range = call.args.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      const count = Math.min(to - rangeFrom, position);
      holds = anyFrom(0, count, i => {
        const it = exprIdFrom(ids[rangeFrom + i]);
        const kind = callSitesExprKind(hir, it);
        return (kind !== null && kind.kind === ExprKindTag.Spread) || kind === null;
      });
    }
    if (holds) return false;
    const called = this.valuesOf(call.callee);
    if (called === null) return false;
    return called.all().every(item => item.kind === HeldKind.Function && this.asksParameter(item.value, position, layers));
  }

  findFunctionAround(statement: StmtId): FnId | null {
    const bound = this.inputs.bound;
    for (;;) {
      const parentOfStmt = bound.parentOfStmt(statement);
      switch (parentOfStmt.kind) {
        case ParentKind.Stmt:
          statement = parentOfStmt.value;
          break;
        case ParentKind.Case: {
          const case_ = parentOfStmt.value;
          statement = bound.caseStmt[case_];
          break;
        }
        case ParentKind.FnBody:
          return parentOfStmt.value;
        default:
          return null;
      }
    }
  }

  findWalkThatCalls(function_: FnId): [ExprId, ExprId, SemaAtom] | null {
    const { hir, bound } = this.inputs;
    const owner = bound.fns[function_].owner;
    if (owner.kind !== FnOwnerKind.Expr) return null;
    const written = owner.value;
    const parentOfExpr = bound.parentOfExpr(this.outermostCast(written));
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const walk = parentOfExpr.value;
    const kind = callSitesExprKind(hir, walk);
    if (!(kind !== null && kind.kind === ExprKindTag.Call)) return null;
    const call = kind.value;
    const call2 = hir.calls[call];
    const range = call2.args.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    const first = rangeFrom < to ? fileInSkipTypeAssertions(hir, exprIdFrom(ids[rangeFrom])) : null;
    const walkOfList = this.findWalkOfList(call2);
    if (!(walkOfList !== null && first === written)) return null;
    const [list, name] = walkOfList;
    return this.valuesOfElements(list) !== null ? [walk, list, name] : null;
  }

  isAnswerOnlyTested(function_: FnId): boolean {
    const walk = this.findWalkThatCalls(function_);
    return this.answersItsCaller(function_) && walk !== null && !isText(this.inputs.atoms.bytes(walk[2]), "map");
  }

  answersItsCaller(function_: FnId): boolean {
    "use inline";
    const flags = this.inputs.hir.fns[function_].flags;
    return (flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) === 0;
  }

  asksWhoTakesAnswerOf(function_: FnId, layers: u32): boolean {
    const { hir, bound } = this.inputs;
    if (!this.answersItsCaller(function_)) return false;
    const walkThatCalls = this.findWalkThatCalls(function_);
    if (walkThatCalls !== null) {
      const [walk, , name] = walkThatCalls;
      return !isText(this.inputs.atoms.bytes(name), "map") || this.asksWhoTakes(walk, (layers + 1) >>> 0);
    }
    const owner = bound.fns[function_].owner;
    let name: SymbolId;
    if (owner.kind === FnOwnerKind.Stmt) {
      name = bound.declaredSymbol({ kind: DeclKind.Fn, value: function_ });
    } else if (owner.kind === FnOwnerKind.Expr) {
      const written = owner.value;
      const parentOfExpr = bound.parentOfExpr(this.outermostCast(written));
      if (parentOfExpr.kind === ParentKind.VarInit) {
        const declaration = parentOfExpr.value;
        const initializedBinding = bound.initializedBinding(hir.varDecls[declaration].pat);
        if (initializedBinding.kind === BindingTag.Symbol) name = initializedBinding.value;
        else return false;
      } else {
        if (parentOfExpr.kind === ParentKind.Prop) {
          const property = parentOfExpr.value;
          return this.asksWhoTakesAnswerOfMember(property, layers);
        }
        return false;
      }
    } else {
      return false;
    }
    if (!bound.isStableBinding(name) || this.isExported(name) || bound.isVisibleToEval(name)) return false;
    const all = this.functionsWhoseAnswersAreAsked.all();
    let best: u32 | null = null;
    let top: u32 | null = null;
    for (const item of all) {
      if (item[0] !== function_) continue;
      const item2 = item[1];
      if (top === null || orderOf(item2, top) < 0) {
        best = item2;
        top = item2;
      }
    }
    if (best !== null && best <= layers) return best === layers;
    this.functionsWhoseAnswersAreAsked.push([function_, layers]);
    const found = this.mentionsOf(name)
      .all()
      .every(item => {
        const callee = this.outermostCast(item);
        const parentOfExpr = bound.parentOfExpr(callee);
        if (parentOfExpr.kind !== ParentKind.Expr) return false;
        const call = parentOfExpr.value;
        const kind = hir.exprs[call].kind;
        return (
          kind.kind === ExprKindTag.Call &&
          hir.calls[kind.value].callee === callee &&
          hir.calls[kind.value].chain === Chain.No &&
          this.asksWhoTakes(call, layers)
        );
      });
    if (this.functionsWhoseAnswersAreAsked.length > 0) this.functionsWhoseAnswersAreAsked.pop();
    return found;
  }

  asksWhoTakesAnswerOfMember(property: PropId, layers: u32): boolean {
    const { hir, bound } = this.inputs;
    const holder = bound.propOwner[property];
    const propertyKey = fileInRuntimePropertyKey(hir, property);
    if (propertyKey.kind !== PropKeyKind.Name) return false;
    const key = propertyKey.value;
    const parentOfExpr = bound.parentOfExpr(this.outermostCast(holder));
    if (parentOfExpr.kind !== ParentKind.VarInit) return false;
    const declaration = parentOfExpr.value;
    const initializedBinding = bound.initializedBinding(hir.varDecls[declaration].pat);
    if (initializedBinding.kind !== BindingTag.Symbol) return false;
    const name = initializedBinding.value;
    const isLiteral = hir.exprs[holder].kind.kind === ExprKindTag.Object;
    if (!isLiteral || !bound.isStableBinding(name) || this.isExported(name) || bound.isVisibleToEval(name)) return false;
    const all = this.mentionsOf(name).all();
    let found: boolean = true;
    for (const item of all) {
      let holds: boolean;
      if (bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: item }) !== null) {
        holds = false;
      } else {
        const object = this.outermostCast(item);
        const parentOfExpr = bound.parentOfExpr(object);
        if (parentOfExpr.kind !== ParentKind.Expr) {
          holds = false;
        } else {
          const read = parentOfExpr.value;
          const exprId = fileInMemberKey(hir, read);
          done: {
            if (exprId !== null && exprId[1].kind === MemberKeyKind.Name) {
              const of = exprId[0];
              const other = getValueOfMemberKey(exprId[1]);
              if (of === object && other !== key) {
                holds = true;
                break done;
              }
            }
            if (exprId !== null && exprId[1].kind === MemberKeyKind.Name && exprId[0] === object) {
              const callOfMember = this.findCallOfMember(this.outermostCast(read));
              if (callOfMember !== null) {
                const answer = callOfMember[0];
                holds = this.asksWhoTakes(answer, layers);
              } else {
                holds = false;
              }
            } else {
              holds = false;
            }
          }
        }
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    return found;
  }

  asksWhoTakesMember(read: ExprId, layers: u32): boolean {
    const { hir, bound } = this.inputs;
    const member = this.outermostCast(read);
    const parentOfExpr = bound.parentOfExpr(member);
    const user = parentOfExpr.kind === ParentKind.Expr ? hir.exprs[parentOfExpr.value].kind : null;
    const isMoreThanRead =
      user !== null && user.kind === ExprKindTag.Unary && user.op === UnOp.Delete
        ? true
        : user !== null && (user.kind === ExprKindTag.TaggedTemplate || user.kind === ExprKindTag.New)
          ? hir.calls[user.value].callee === member
          : false;
    if (isMoreThanRead || bound.getAssignmentTarget(hir, member) !== null) return false;
    const callOfMember = this.findCallOfMember(member);
    if (callOfMember === null) return layers === 0 || this.asksWhoTakes(member, (layers - 1) >>> 0);
    const [answer, call] = callOfMember;
    const byRead = this.findWalkByRead(call);
    const byRead2 = byRead !== null && call.chain === Chain.No ? byRead : null;
    const isIteratedByRead = byRead2 !== null;
    const walkOfList = byRead2 ?? this.findWalkOfList(call);
    if (walkOfList === null) {
      const key = fileInMemberKey(hir, read);
      if (key !== null && key[1].kind === MemberKeyKind.Name) {
        const name = getValueOfMemberKey(key[1]);
        if (this.onlyAsks(name)) return true;
      }
      return false;
    }
    const [list, name] = walkOfList;
    if (layers === 0) return true;
    if (!isIteratedByRead) {
      const range = call.args.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      const written = rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
      const written2 = written !== null ? callSitesExprKind(hir, fileInSkipTypeAssertions(hir, written)) : null;
      if (!(written2 !== null && written2.kind === ExprKindTag.Fn)) return false;
      const function_ = written2.value;
      const held = this.valuesOf(list);
      let walksSet: boolean;
      if (held !== null) {
        walksSet = held.all().some(x => {
          return !(x.kind === HeldKind.List || x.kind === HeldKind.ListOf);
        });
      } else {
        walksSet = true;
      }
      if (!this.asksParameter(function_, 0, (layers - 1) >>> 0) || (walksSet && !this.asksParameter(function_, 1, (layers - 1) >>> 0)))
        return false;
    }
    const bytes = this.inputs.atoms.bytes(name);
    if (isText(bytes, "filter")) return this.asksWhoTakes(answer, layers);
    if (isText(bytes, "find") || isText(bytes, "findLast")) return this.asksWhoTakes(answer, (layers - 1) >>> 0);
    return true;
  }

  asksWhoStandsAround(e: ExprId, layers: u32): boolean {
    const { hir, bound } = this.inputs;
    const parentOfExpr = bound.parentOfExpr(e);
    let above: ExprId;
    switch (parentOfExpr.kind) {
      case ParentKind.Expr:
        above = parentOfExpr.value;
        break;
      case ParentKind.VarInit: {
        const declaration = parentOfExpr.value;
        const pattern = hir.varDecls[declaration].pat;
        return this.asksNamesOf(
          pattern,
          a => {
            return { kind: DeclKind.Var, value: a };
          },
          layers,
        );
      }
      case ParentKind.Prop: {
        const property = parentOfExpr.value;
        const holder = bound.propOwner[property];
        return hir.exprs[holder].kind.kind === ExprKindTag.Object && this.asksWhoTakes(holder, (layers + 1) >>> 0);
      }
      case ParentKind.FnBody: {
        const function_ = parentOfExpr.value;
        return this.asksWhoTakesAnswerOf(function_, layers);
      }
      case ParentKind.ParamDefault: {
        const id = parentOfExpr.value;
        const function_ = bound.paramFn[id];
        const self = hir.fns[function_].params;
        const from = self.start;
        const end = (self.start + self.len) >>> 0;
        const position = positionFrom(from, end, i => paramIdFrom(i) === id);
        return position !== null && this.asksParameter(function_, position, layers);
      }
      case ParentKind.Stmt: {
        const statement = parentOfExpr.value;
        const kind = hir.stmts[statement].kind;
        switch (kind.kind) {
          case StmtKindTag.Expr:
          case StmtKindTag.If:
          case StmtKindTag.While:
          case StmtKindTag.DoWhile:
          case StmtKindTag.For:
          case StmtKindTag.ForIn:
          case StmtKindTag.Switch:
            return true;
          case StmtKindTag.ForOf:
            if (!kind.isAwait) {
              const left = kind.left;
              if (kind.expr === e) {
                if (layers === 0) return true;
                const kind2 = hir.stmts[left].kind;
                let holds: boolean;
                if (kind2.kind === StmtKindTag.Var) {
                  const declared = kind2.value;
                  const from = declared.start;
                  const end = (declared.start + declared.len) >>> 0;
                  holds = allFrom(from, end, i => {
                    const it = varDeclIdFrom(i);
                    return this.asksNamesOf(
                      hir.varDecls[it].pat,
                      a => {
                        return { kind: DeclKind.Var, value: a };
                      },
                      (layers - 1) >>> 0,
                    );
                  });
                } else {
                  holds = false;
                }
                return holds;
              }
            }
            break;
          case StmtKindTag.Return: {
            const function_ = this.findFunctionAround(statement);
            if (function_ !== null) return this.asksWhoTakesAnswerOf(function_, layers);
            return false;
          }
        }
        return false;
      }
      default:
        return false;
    }
    const kind = hir.exprs[above].kind;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.Dot:
          if (kind.obj === e) return this.asksWhoTakesMember(above, layers);
          break;
        case ExprKindTag.Index:
          if (kind.obj === e) return this.asksWhoTakesMember(above, layers);
          break;
        case ExprKindTag.Cond:
          return kind.test === e || this.asksWhoTakes(above, layers);
        case ExprKindTag.Binary: {
          const op = kind.op;
          const left = kind.left;
          switch (op) {
            case BinOp.And:
            case BinOp.Or:
            case BinOp.Nullish:
              return this.asksWhoTakes(above, layers);
            case BinOp.Comma:
              return left === e || this.asksWhoTakes(above, layers);
            case BinOp.Instanceof:
              return left !== e;
            default:
              return true;
          }
          break matched;
        }
        case ExprKindTag.Unary:
          if (kind.op === UnOp.Not || kind.op === UnOp.Typeof || kind.op === UnOp.Void) return true;
          break;
        case ExprKindTag.Assign:
          if (
            kind.op === 255 ||
            (kind.op !== 255 &&
              ((kind.op as BinOp) === BinOp.Or || (kind.op as BinOp) === BinOp.And || (kind.op as BinOp) === BinOp.Nullish))
          ) {
            const target = kind.target;
            if (kind.value === e) {
              const kind2 = hir.exprs[target].kind;
              const binding = bound.binding(target);
              let isAsked: boolean;
              if (kind2.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) {
                const holder = binding.value;
                isAsked =
                  this.takeAsKeptAsWritten(holder) &&
                  bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: target }) === null &&
                  !bound.isVisibleToEval(holder);
              } else {
                isAsked = this.takesExportAsWritten(target);
              }
              return isAsked && this.asksWhoTakes(above, layers);
            }
          }
          break;
        case ExprKindTag.Array:
          return this.asksWhoTakes(above, (layers + 1) >>> 0);
        case ExprKindTag.Spread: {
          const parentOfExpr = bound.parentOfExpr(above);
          if (parentOfExpr.kind === ParentKind.Expr) {
            const list = parentOfExpr.value;
            if (hir.exprs[list].kind.kind === ExprKindTag.Array) return layers === 0 || this.asksWhoTakes(list, layers);
          }
          return false;
        }
        case ExprKindTag.New: {
          const call = kind.value;
          if (this.isConstructionOfSet(hir.calls[call]))
            return hir.calls[call].callee !== e && (layers === 0 || this.asksWhoTakes(above, layers));
          break;
        }
        case ExprKindTag.Call: {
          const call = kind.value;
          if (hir.calls[call].callee === e) return true;
          const call2 = kind.value;
          const listingOfObject = this.findListingOfObject(hir.calls[call2]);
          if (listingOfObject !== null && listingOfObject[1] === Listing.Keys) return true;
          if (listingOfObject !== null && listingOfObject[1] === Listing.Values) return layers === 0 || this.asksWhoTakes(above, layers);
          if (listingOfObject !== null && listingOfObject[1] === Listing.Entries)
            return layers === 0 || this.asksWhoTakes(above, (layers + 1) >>> 0);
          return callSiteKind(hir, bound, above) !== null || this.asksParameterThatTakes(e, hir.calls[call2], layers);
        }
        case ExprKindTag.ImportCall:
          return callSiteKind(hir, bound, above) !== null;
      }
      return false;
    }
  }

  takesExportAsWritten(target: ExprId): boolean {
    const hir = this.inputs.hir;
    const exprId = fileInMemberKey(hir, target);
    const asked = this.ownExportQueries;
    if (!(exprId !== null && exprId[1].kind === MemberKeyKind.Name && asked !== null)) return false;
    const key = getValueOfMemberKey(exprId[1]);
    if (!this.namesAnExport(target)) return false;
    const isReachedByNameAlone = this.reachesExportsByTheirNameAlone(target);
    if (isReachedByNameAlone) asked.push(key);
    if (!isReachedByNameAlone || (hir.exportsThatOthersTouch !== null ? hir.exportsThatOthersTouch.all() : []).includes(key))
      this.hasReadDataFile = true;
    return true;
  }

  namesAnExport(target: ExprId): boolean {
    const { hir, bound } = this.inputs;
    const key = fileInMemberKey(hir, target);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const holder = key[0];
      const key2 = getValueOfMemberKey(key[1]);
      if (
        (key2 === exports && isFreeCommonJs(hir, bound, holder, CommonJsVariable.Module)) ||
        isFreeCommonJs(hir, bound, holder, CommonJsVariable.Exports)
      )
        return true;
      const exprId = fileInMemberKey(hir, holder);
      return (
        exprId !== null &&
        exprId[1].kind === MemberKeyKind.Name &&
        getValueOfMemberKey(exprId[1]) === exports &&
        isFreeCommonJs(hir, bound, exprId[0], CommonJsVariable.Module)
      );
    }
    return false;
  }

  reachesExportsByTheirNameAlone(target: ExprId): boolean {
    const { hir, bound } = this.inputs;
    const exprId = fileInMemberKey(hir, target);
    if (!(exprId !== null && exprId[1].kind === MemberKeyKind.Name)) return false;
    const holder = exprId[0];
    const key = getValueOfMemberKey(exprId[1]);
    const isWhole = key === exports && isFreeCommonJs(hir, bound, holder, CommonJsVariable.Module);
    const all = this.writtenNames.find(hir, module);
    const all2 = this.writtenNames.find(hir, exports);
    const all3 = this.writtenNames.find(hir, require);
    const all4 = this.writtenNames.find(hir, KNOWN_arguments);
    const all5 = this.writtenNames.find(hir, KNOWN_process);
    const all6: Lasting<u32[]> = [globalThis, global, KNOWN_eval];
    const exprs = hir.exprs;
    const count = exprs.length;
    let holds: boolean = isWhole || isFreeCommonJs(hir, bound, holder, CommonJsVariable.Exports);
    if (!holds) {
      const key = fileInMemberKey(hir, holder);
      holds =
        key !== null &&
        key[1].kind === MemberKeyKind.Name &&
        getValueOfMemberKey(key[1]) === exports &&
        isFreeCommonJs(hir, bound, key[0], CommonJsVariable.Module);
    }
    let holds2 = holds;
    if (holds2) {
      const found = all.every(item => {
        const parentOfExpr = bound.parentOfExpr(item[1]);
        let holds: boolean;
        if (parentOfExpr.kind !== ParentKind.Expr) {
          holds = !isFreeCommonJs(hir, bound, item[1], CommonJsVariable.Module);
        } else {
          const above = parentOfExpr.value;
          holds = !isFreeCommonJs(hir, bound, item[1], CommonJsVariable.Module) || this.isOnlyTested(item[1]);
          if (!holds) {
            const key = fileInMemberKey(hir, above);
            holds = key !== null && key[0] === item[1] && this.isOnlyTested(above);
          }
          if (!holds) {
            const exprId = fileInMemberKey(hir, above);
            const it =
              exprId !== null &&
              exprId[1].kind === MemberKeyKind.Name &&
              getValueOfMemberKey(exprId[1]) === exports &&
              isFreeCommonJs(hir, bound, exprId[0], CommonJsVariable.Module);
            holds = it && (isWhole ? above === target : this.readsAnotherExport(above, key, target));
          }
        }
        return holds;
      });
      holds2 = found;
    }
    return (
      holds2 &&
      all2.every(
        x =>
          isWhole ||
          !isFreeCommonJs(hir, bound, x[1], CommonJsVariable.Exports) ||
          this.isOnlyTested(x[1]) ||
          this.readsAnotherExport(x[1], key, target),
      ) &&
      all3.every(x => this.handsOutNoModule(x[1])) &&
      all4.every(x => standsInFunctionWithArguments(hir, bound, x[1])) &&
      all5.every(x => this.readsNoModuleOffProcess(x[1])) &&
      all6.every(x2 => this.writtenNames.find(hir, x2).every(x => !isFreeName(hir, bound, x[1], [x2]))) &&
      allFrom(0, count, i => {
        const written = exprs[i];
        return written.kind.kind === ExprKindTag.This
          ? isWhole || this.isOnlyTested(i) || this.readsAnotherExport(i, key, target)
          : !this.mayLoadOwnFile(i);
      })
    );
  }

  readsNoModuleOffProcess(host: ExprId): boolean {
    const { hir, bound, atoms } = this.inputs;
    if (!isFreeName(hir, bound, host, [KNOWN_process])) return true;
    const parentOfExpr = bound.parentOfExpr(host);
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const above = parentOfExpr.value;
    const key = fileInMemberKey(hir, above);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const of = key[0];
      const read = getValueOfMemberKey(key[1]);
      if (of === host && !isText(atoms.bytes(read), "mainModule")) return true;
    }
    return false;
  }

  handsOutNoModule(loader: ExprId): boolean {
    const { hir, bound } = this.inputs;
    if (!isFreeCommonJs(hir, bound, loader, CommonJsVariable.Require)) return true;
    const parentOfExpr = bound.parentOfExpr(loader);
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const above = parentOfExpr.value;
    const kind = hir.exprs[above].kind;
    const key = fileInMemberKey(hir, above);
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      return hir.calls[call].callee === loader;
    }
    if (key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === resolve) return true;
    if (key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === main) return this.isOnlyTested(above);
    return false;
  }

  mayLoadOwnFile(call: ExprId): boolean {
    const { hir, bound, decisions, file, atoms } = this.inputs;
    const kind = hir.exprs[call].kind;
    const isCall = kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.ImportCall;
    if (!isCall || callSiteKind(hir, bound, call) === null) return false;
    const arguments_ = callSiteArguments(hir, bound, call);
    if (arguments_ === null) return false;
    const range = arguments_.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    const exprId = rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
    if (exprId === null) return false;
    if (madeRequiresNamesOwnFile(hir, bound, exprId)) return true;
    const constant = decisions.constant(hir, exprId);
    if (!(
      (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String) ||
      (constant.kind === FoldedValueKind.ConstantOutsideDeadZone && constant.value.kind === ConstantKind.String)
    ))
      return false;
    const name2 = getValueOfConstant(getValueOfFoldedValue(constant));
    const atomsName = atoms.bytes(name2);
    const parts = pinned(new RSplit(new Split<u8, Bytes>(atomsName, given => given === ch("/") || given === ch("\\"), false)));
    const last = parts.value.nextBack() ?? atomsName;
    const iterator: Pinned<RSplitN> = new RSplitN(file.ownName, 2, given => given === ch("."));
    let sum: Bytes | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) sum = next;
    const stem = sum ?? file.ownName;
    return (
      file.ownName.length !== 0 &&
      (isSame(last, file.ownName) ||
        isSame(last, stem) ||
        (isText(stem, "index") && (last.length === 0 || (last.length === 1 && last[0] === ch(".")) || isText(last, ".."))))
    );
  }

  isOnlyTested(e: ExprId): boolean {
    return isOnlyTested(this.inputs.hir, this.inputs.bound, e);
  }

  readsAnotherExport(exports: ExprId, key: SemaAtom, target: ExprId): boolean {
    const { hir, bound } = this.inputs;
    const parentOfExpr = bound.parentOfExpr(exports);
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const above = parentOfExpr.value;
    const exprId = fileInMemberKey(hir, above);
    if (exprId !== null && exprId[1].kind === MemberKeyKind.Name) {
      const of = exprId[0];
      const other = getValueOfMemberKey(exprId[1]);
      if (of === exports) {
        const member = this.outermostCast(above);
        const parentOfExpr = bound.parentOfExpr(member);
        let isTag: boolean = false;
        if (parentOfExpr.kind === ParentKind.Expr) {
          const user = parentOfExpr.value;
          const kind = hir.exprs[user].kind;
          if (kind.kind === ExprKindTag.TaggedTemplate && hir.calls[kind.value].callee === member) isTag = true;
        }
        const isCalled = isTag || this.findCallOfMember(member) !== null;
        const handsThemOn = mayChangeOrHandOnItsObject(this.inputs.atoms.bytes(other));
        const boundParentOfExpr = bound.parentOfExpr(member);
        let storesWhatMayTakeThem: boolean = false;
        if (boundParentOfExpr.kind === ParentKind.Expr) {
          const user = boundParentOfExpr.value;
          const kind = hir.exprs[user].kind;
          if (kind.kind === ExprKindTag.Assign && kind.target === member && !this.isWrittenHereOrNoFunction(kind.value)) {
            storesWhatMayTakeThem = true;
          }
        }
        return above === target || (other !== key && !isCalled && !handsThemOn && !storesWhatMayTakeThem);
      }
    }
    const kind = hir.exprs[above].kind;
    if (kind.kind !== ExprKindTag.Call) return false;
    const call = kind.value;
    const memberKey2 = fileInMemberKey(hir, hir.calls[call].callee);
    let defines: boolean;
    if (memberKey2 !== null && memberKey2[1].kind === MemberKeyKind.Name) {
      const object = memberKey2[0];
      const name = getValueOfMemberKey(memberKey2[1]);
      defines = isText(this.inputs.atoms.bytes(name), "defineProperty") && isFreeName(hir, bound, object, [KNOWN_Object]);
    } else {
      defines = false;
    }
    const range = hir.calls[call].args.range();
    const all = hir.ids;
    const [from, to] = range;
    let arguments_ = subarray(all, from, to);
    if (!defines) return false;
    const left = arguments_;
    if (left.length > 0) arguments_ = subarray(left, 1);
    if (!(left.length > 0 && left[0] === exports)) return false;
    const left2 = arguments_;
    if (left2.length > 0) arguments_ = subarray(left2, 1);
    const exprKind = left2.length > 0 ? hir.exprs[left2[0]].kind : null;
    if (!(exprKind !== null && exprKind.kind === ExprKindTag.String && exprKind.value !== key)) return false;
    const left3 = arguments_;
    if (left3.length > 0) arguments_ = subarray(left3, 1);
    if (!(left3.length > 0 && this.describesWithWhatIsWrittenThere(left3[0]))) return false;
    const boundParentOfExpr = bound.parentOfExpr(above);
    return boundParentOfExpr.kind === ParentKind.Stmt && hir.stmts[boundParentOfExpr.value].kind.kind === StmtKindTag.Expr;
  }

  describesWithWhatIsWrittenThere(descriptor: ExprId): boolean {
    const hir = this.inputs.hir;
    const kind = hir.exprs[descriptor].kind;
    if (kind.kind !== ExprKindTag.Object) return false;
    const properties = kind.value;
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    return allFrom(from, end, i => {
      const it = propIdFrom(i);
      const property = hir.props[it];
      const isFunction = hir.exprs[fileInSkipTypeAssertions(hir, property.value)].kind.kind === ExprKindTag.Fn;
      const kind = property.kind;
      const propertyKey = fileInRuntimePropertyKey(hir, it);
      return (kind === PropKind.Init || kind === PropKind.Method) &&
        propertyKey.kind === PropKeyKind.Name &&
        (propertyKey.value === KNOWN_get || propertyKey.value === KNOWN_set)
        ? isFunction
        : kind === PropKind.Init && propertyKey.kind === PropKeyKind.Name && this.isWrittenHereOrNoFunction(property.value);
    });
  }

  isWrittenHereOrNoFunction(value: ExprId): boolean {
    const { hir, bound } = this.inputs;
    const value2 = fileInSkipTypeAssertions(hir, value);
    const kind = hir.exprs[value2].kind;
    switch (kind.kind) {
      case ExprKindTag.Fn:
      case ExprKindTag.Class:
      case ExprKindTag.Object:
      case ExprKindTag.Array:
      case ExprKindTag.Null:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Number:
      case ExprKindTag.String:
      case ExprKindTag.BigInt:
      case ExprKindTag.Regex:
      case ExprKindTag.Template:
      case ExprKindTag.Unary:
        return true;
      case ExprKindTag.Assign:
        return this.isWrittenHereOrNoFunction(kind.value);
      case ExprKindTag.Ident: {
        const binding = bound.binding(value2);
        if (binding.kind === BindingTag.Symbol) {
          const name = binding.value;
          const all = bound.symbol(name).decls;
          return bound.isStableBinding(name) && all.every(x => x.kind === DeclKind.Fn || x.kind === DeclKind.Class);
        }
        return false;
      }
      default:
        return false;
    }
  }

  joinsWhatIsStored(read: ExprId, member: ExprId): boolean {
    const { hir, bound } = this.inputs;
    const parentOfExpr = bound.parentOfExpr(member);
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const assignment = parentOfExpr.value;
    const kind = hir.exprs[assignment].kind;
    if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return false;
    const { target, value } = kind;
    const boundParentOfExpr = bound.parentOfExpr(assignment);
    const isStatement = boundParentOfExpr.kind === ParentKind.Stmt && hir.stmts[boundParentOfExpr.value].kind.kind === StmtKindTag.Expr;
    const exprId = fileInMemberKey(hir, read);
    if (exprId === null) return false;
    const [object, key] = exprId;
    const keys = this.keysOf(key);
    if (!(keys !== undefined && keys !== null)) return false;
    if (keys.length !== 1) return false;
    const keysKey = keys.room[0];
    const isPlainKey = !(isText(keysKey.bytes(), "toString") || isText(keysKey.bytes(), "valueOf") || isText(keysKey.bytes(), "__proto__"));
    if (target !== member || !isStatement || !isPlainKey || !this.storesNothingToChange(member, value)) return false;
    const holders = this.valuesOf(object);
    if (holders === null) return false;
    const all = holders.all();
    let found: boolean = true;
    for (const item of all) {
      if (item.kind === HeldKind.Object) {
        const literal = item.value;
        this.addStore(literal, keysKey.bytes(), value);
      } else if (
        item.kind === HeldKind.Primitive &&
        (item.value.kind === ConstantKind.Undefined || item.value.kind === ConstantKind.Null)
      ) {
      } else {
        found = false;
        break;
      }
    }
    return found;
  }

  /** `Object.assign(target, { dir: path.join(__dirname, "a") })` stores what is written there. */
  joinsAssignedValues(target: ExprId, call: Call): boolean {
    const { hir, bound, atoms } = this.inputs;
    const key = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, call.callee));
    if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return false;
    const holder = key[0];
    const name = getValueOfMemberKey(key[1]);
    const holder2 = fileInSkipTypeAssertions(hir, holder);
    if (!this.keepsKnownAlternatives || !isText(atoms.bytes(name), "assign") || !isFreeName(hir, bound, holder2, [KNOWN_Object]))
      return false;
    const stored = pinned(new Vec<[Pinned<Buf>, u32]>());
    const range = call.args.range();
    const all = hir.ids;
    const [from, to] = range;
    const count = to - from;
    for (let index = 0; index < count; index++) {
      const argument = exprIdFrom(all[from + index]);
      const argument2 = fileInSkipTypeAssertions(hir, argument);
      if (index === 0) {
        if (argument2 !== fileInSkipTypeAssertions(hir, target)) return false;
        continue;
      }
      const kind = callSitesExprKind(hir, argument2);
      if (!(kind !== null && kind.kind === ExprKindTag.Object)) return false;
      const properties = kind.value;
      const fromStart = properties.start;
      const end = (properties.start + properties.len) >>> 0;
      for (let i = fromStart; i < end; i++) {
        const id = propIdFrom(i);
        const property = hir.props[id];
        const kind = property.kind;
        const propertyKey = fileInRuntimePropertyKey(hir, id);
        if (!((kind === PropKind.Init || kind === PropKind.Shorthand) && propertyKey.kind === PropKeyKind.Name)) return false;
        const name = propertyKey.value;
        const key = atoms.bytes(name);
        if (
          isText(key, "toString") ||
          isText(key, "valueOf") ||
          isText(key, "__proto__") ||
          !(this.makesText(property.value) || this.holdsWhatCannotBeChanged(property.value))
        )
          return false;
        stored.push([Buf.of(key), property.value]);
      }
    }
    const holders = this.valuesOf(target);
    if (holders === null) return false;
    const helds = holders.all();
    let found: boolean = true;
    for (const held of helds) {
      let holds: boolean;
      if (held.kind === HeldKind.Object) {
        const literal = held.value;
        const bufs = stored.all();
        for (const [key, value] of bufs) this.addStore(literal, key.bytes(), value);
        holds = true;
      } else if (
        held.kind === HeldKind.Primitive &&
        (held.value.kind === ConstantKind.Undefined || held.value.kind === ConstantKind.Null)
      ) {
        holds = true;
      } else {
        holds = false;
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    return found;
  }

  addStore(literal: ExprId, key: Bytes, value: ExprId): void {
    if (this.findings.storesKnown.insert([literal, value])) {
      this.storedSince.push([literal, value]);
      const stored = this.findings.storedUnderKeys.getOrInsertWith(literal, () => StoredUnderKeys.default());
      stored.inOrder.push([Buf.of(key), value]);
      const exprIds = stored.byKey.getOrInsertWith(Buf.of(key), () => new Vec<u32>());
      exprIds.push(value);
    }
  }

  /** What `member` holds already may be stored there again. */
  storesNothingToChange(member: ExprId, value: ExprId): boolean {
    const hir = this.inputs.hir;
    const value2 = fileInSkipTypeAssertions(hir, value);
    if (this.makesText(value2) || this.readsSameProperty(member, value2)) return true;
    const kind = callSitesExprKind(hir, value2);
    if (kind !== null && kind.kind === ExprKindTag.Cond) {
      const branches2 = fileInBranches(hir, kind.branches);
      const all: Lasting<u32[]> = [branches2.yes, branches2.no];
      return all.every(x => this.isDead(x) || this.storesNothingToChange(member, x));
    }
    return this.holdsWhatCannotBeChanged(value2);
  }

  readsSameProperty(member: ExprId, read: ExprId): boolean {
    const { hir, bound } = this.inputs;
    const exprId = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, member));
    const readMemberKey = fileInMemberKey(hir, read);
    if (!(
      exprId !== null &&
      exprId[1].kind === MemberKeyKind.Name &&
      readMemberKey !== null &&
      readMemberKey[1].kind === MemberKeyKind.Name
    ))
      return false;
    const of = exprId[0];
    const key = getValueOfMemberKey(exprId[1]);
    const from = readMemberKey[0];
    const name = getValueOfMemberKey(readMemberKey[1]);
    if (key !== name) return false;
    const binding = bound.binding(fileInSkipTypeAssertions(hir, of));
    const symbolId = binding.kind === BindingTag.Symbol && bound.isStableBinding(binding.value) ? binding.value : null;
    if (symbolId !== null) {
      const binding = bound.binding(fileInSkipTypeAssertions(hir, from));
      const symbolId2 = binding.kind === BindingTag.Symbol && bound.isStableBinding(binding.value) ? binding.value : null;
      return symbolId2 === symbolId;
    }
    return false;
  }

  onlyAsks(name: SemaAtom): boolean {
    "use inline";
    if (name === join) return true;
    const bytes = this.inputs.atoms.bytes(name);
    return isText(bytes, "includes") || isText(bytes, "indexOf") || isText(bytes, "lastIndexOf") || isText(bytes, "has");
  }

  asksListWithoutChangingIt(member: ExprId): boolean {
    const key = fileInMemberKey(this.inputs.hir, member);
    if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return false;
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    const asks = this.onlyAsks(name);
    const callOfMember = this.findCallOfMember(member);
    const handsElementsOn =
      callOfMember !== null && (this.findWalkByRead(callOfMember[1]) !== null || this.findWalkOfList(callOfMember[1]) !== null);
    if (!asks && !handsElementsOn) return false;
    const elements = this.valuesOfElements(object);
    return elements !== null && (asks || (handsElementsOn && !elements.all().some(x => heldCanBeChanged(x))));
  }

  callsFunctionThatCannotSeeItsHolder(member: ExprId): boolean {
    const exprId = fileInMemberKey(this.inputs.hir, member);
    if (exprId === null) return false;
    const [object, key] = exprId;
    const holders = this.valuesOf(object);
    if (holders === null) return false;
    const keysOf = this.keysOf(key);
    const placesRead = keysOf !== undefined ? keysOf : null;
    const all = holders.all();
    let found: boolean = true;
    for (const item of all) {
      let holds: boolean;
      block: {
        const held = item;
        switch (held.kind) {
          case HeldKind.Object: {
            const literal = held.value;
            if (placesRead === null) {
              holds = false;
              break block;
            }
            const written = this.keysOfObjectOutOfSightOfItsFunctions(literal);
            if (written !== null) {
              const found = placesRead.all().every(item => {
                return written.it.value.has(item) || !mayChangeOrHandOnItsObject(item.bytes());
              });
              holds = found;
              break block;
            }
            const written2 = this.propertiesOf(literal);
            if (written2 === null) {
              holds = false;
              break block;
            }
            const bufs = placesRead.all();
            let holds2: boolean = true;
            for (const buf of bufs) {
              const bufs2 = written2.all();
              const vec: Pinned<Vec<[Pinned<Buf>, ExprId]>> = new Vec<[Pinned<Buf>, u32]>();
              for (const item of bufs2) {
                if (!isSame(item[0].bytes(), buf.bytes())) continue;
                vec.push(item);
              }
              let underKey = vec.all();
              const left = underKey;
              let holds: boolean;
              if (left.length > 0) {
                let holds2: boolean = true;
                for (;;) {
                  const left = underKey;
                  if (left.length === 0) break;
                  underKey = subarray(left, 1);
                  const it = left[0];
                  const named = this.valuesOf(it[1]);
                  if (!(named !== null && named.all().every(x => this.cannotChangeWhatItIsCalledOn(x)))) {
                    holds2 = false;
                    break;
                  }
                }
                holds = holds2;
              } else {
                holds = !mayChangeOrHandOnItsObject(buf.bytes());
              }
              if (!holds) {
                holds2 = false;
                break;
              }
            }
            holds = holds2;
            break;
          }
          case HeldKind.List: {
            const places = held.value;
            if (placesRead !== null) {
              const found = placesRead.all().every(item => {
                const index: usize | null = orNull(
                  () => parseInt<usize>(item.bytes(), 10, usizeTryFromTryFrom, usizeTryFromWide),
                  ThrownParseIntError,
                );
                const called: Pinned<Vec<Held>> | null = index !== null ? (index < places.length ? places.room[index] : null) : null;
                return called !== null && called.all().every(x => this.cannotChangeWhatItIsCalledOn(x));
              });
              holds = found;
            } else {
              holds = false;
            }
            break;
          }
          case HeldKind.Primitive:
            if (held.value.kind === ConstantKind.Undefined || held.value.kind === ConstantKind.Null) {
              holds = true;
              break;
            }
            holds = false;
            break;
          default:
            holds = false;
        }
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    return found;
  }

  cannotChangeWhatItIsCalledOn(held: Held): boolean {
    const { hir, bound } = this.inputs;
    if (held.kind !== HeldKind.Function) {
      if (held.kind === HeldKind.Text || held.kind === HeldKind.Primitive) return true;
      return false;
    }
    const function_ = held.value;
    const owner = bound.fns[function_].owner;
    const text = fnOwnerTextOfExpressionOrDeclaration(owner, hir);
    if (text === null) return false;
    return (
      (bound.functionFlags(function_) & FUNCTION_FLAGS_HAS_DIRECT_EVAL) !== FUNCTION_FLAGS_HAS_DIRECT_EVAL && !this.saysThisOrSuper(text)
    );
  }

  saysThisOrSuper(text: [u32, u32]): boolean {
    if (this.writtenNames.third === null) {
      const all = this.inputs.hir.exprs;
      const places = pinned(new Vec<u32>());
      for (const item of all) {
        const kind = item.kind;
        if (!(kind.kind === ExprKindTag.This || kind.kind === ExprKindTag.Super)) continue;
        places.push(item.pos);
      }
      sharedSortUnstable6<u32>(places.all());
      this.writtenNames.third = places;
    }
    const said = this.writtenNames.third;
    const first = partitionPoint(said.room, 0, said.length, given => given < text[0]);
    return first < said.length && said.room[first] < text[1];
  }

  keysOfObjectOutOfSightOfItsFunctions(
    literal: ExprId,
  ): Pinned<Rc<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>, Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>> | null {
    const known = this.findings.objectsAskedWhetherTheirFunctionsSeeThem.lookUp(literal);
    if (known !== undefined) {
      return known !== null ? Rc.another(known.it) : null;
    }
    const { hir, bound } = this.inputs;
    const from = hir.exprs[literal].pos;
    const to = hir.exprs[literal].end;
    const mentionsItself = this.saysThisOrSuper([from, to]);
    const written = this.propertiesOf(literal);
    let written2: Pinned<Vec<[Pinned<Buf>, ExprId]>> | null;
    if (written !== null) {
      let holds = !mentionsItself;
      if (holds) {
        const found = written.all().every(item => {
          const value = fileInSkipTypeAssertions(hir, item[1]);
          const kind = hir.exprs[value].kind;
          const x =
            kind.kind === ExprKindTag.Fn &&
            !this.saysThisOrSuper([hir.exprs[value].pos, hir.exprs[value].end]) &&
            (bound.functionFlags(kind.value) & FUNCTION_FLAGS_HAS_DIRECT_EVAL) !== FUNCTION_FLAGS_HAS_DIRECT_EVAL;
          return x;
        });
        holds = found;
      }
      written2 = holds ? written : null;
    } else {
      written2 = null;
    }
    let keys: Pinned<Rc<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>, Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>> | null;
    if (written2 !== null) {
      const all = written2.all();
      const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
      for (const item of all) set.insert(item[0]);
      keys = Rc.of<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>, Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>(set);
    } else {
      keys = null;
    }
    this.findings.objectsAskedWhetherTheirFunctionsSeeThem.insert_2(literal, keys !== null ? Rc.another(keys.it) : null);
    return keys;
  }

  keysOf(key: MemberKey): Pinned<Vec<Pinned<Buf>>> | null | undefined {
    let computed: ExprId;
    switch (key.kind) {
      case MemberKeyKind.Name: {
        const name = key.value;
        return vecOf<Pinned<Buf>>([Buf.of(this.inputs.atoms.bytes(name))]);
      }
      case MemberKeyKind.PrivateName:
        return undefined;
      case MemberKeyKind.Computed:
        computed = key.value;
        break;
    }
    const values = this.valuesApartFromItself(computed);
    if (values === null) return null;
    const keys = pinned(roomy<Pinned<Buf>>(values.length));
    for (const value of values.all()) {
      const text = this.asText(value);
      if (text === null) return undefined;
      if (text.end === null) keys.push(text.start);
      else return null;
    }
    return keys;
  }

  valuesOfMember(member: ExprId, chain: Chain): Pinned<Vec<Held>> | null {
    const exprId = fileInMemberKey(this.inputs.hir, member);
    if (exprId === null) return null;
    const [object, key] = exprId;
    const parameter = this.standIn;
    if (parameter !== null && key.kind === MemberKeyKind.Name) {
      const name = key.value;
      if (
        this.standInProperty === name &&
        equalsBinding(this.inputs.bound.binding(object), { kind: BindingTag.Symbol, value: parameter })
      ) {
        return vecOf<Held>([{ kind: HeldKind.Text, value: callerUrlPlaceholder() }]);
      }
    }
    const values = followerValuesOfFieldOfClassWrittenHere(this, object, key);
    if (values !== null) return values;
    const values2 = this.valuesOfArgumentAt(object, key);
    if (values2 !== null) return values2;
    const values3 = this.valuesOfPartOfParsedPath(object, key);
    if (values3 !== null) return values3;
    return this.valuesOfFollowedMember(object, key, chain) ?? this.valuesOfField(member, object, key);
  }

  /** `arguments[0]` */
  valuesOfArgumentAt(object: ExprId, key: MemberKey): Pinned<Vec<Held>> | null {
    const { hir, bound, decisions, atoms } = this.inputs;
    const object2 = fileInSkipTypeAssertions(hir, object);
    let followsAssignments = !this.followsAssignments();
    if (!followsAssignments) {
      const kind = callSitesExprKind(hir, object2);
      followsAssignments = !(kind !== null && kind.kind === ExprKindTag.Ident && kind.value === KNOWN_arguments);
    }
    if (followsAssignments || bound.binding(object2).kind === BindingTag.Symbol) return null;
    let place: usize;
    switch (key.kind) {
      case MemberKeyKind.Name: {
        const name = key.value;
        const result: usize | null = orNull(
          () => parseInt<usize>(atoms.bytes(name), 10, usizeTryFromTryFrom, usizeTryFromWide),
          ThrownParseIntError,
        );
        if (result === null) return null;
        place = result;
        break;
      }
      case MemberKeyKind.Computed: {
        const computed = key.value;
        const constant = decisions.constant(hir, computed);
        if (constant.kind !== FoldedValueKind.Constant || constant.value.kind !== ConstantKind.Number) return null;
        const number = constant.value.value;
        if (!(number >= 0)) return null;
        place = usizeOfFloat(number);
        break;
      }
      case MemberKeyKind.PrivateName:
        return null;
    }
    const functionOfExpression = this.findFunctionOfExpression(object2);
    if (functionOfExpression === null) return null;
    let function_: FnId = functionOfExpression;
    while (hir.fns[function_].kind === FnKind.Arrow) {
      const owner = bound.fns[function_].owner;
      if (owner.kind !== FnOwnerKind.Expr) return null;
      const written = owner.value;
      const functionOfExpression = this.findFunctionOfExpression(written);
      if (functionOfExpression === null) return null;
      function_ = functionOfExpression;
    }
    if (this.callsInProgress.length > 0) {
      const called = this.callsInProgress.room[this.callsInProgress.length - 1][0];
      const arguments_ = this.callsInProgress.room[this.callsInProgress.length - 1][1];
      if (called === function_) {
        const range = arguments_.range();
        const ids = hir.ids;
        const [rangeFrom, to] = range;
        const from2 = rangeFrom + place;
        if (from2 >= to) return null;
        const argument = exprIdFrom(ids[from2]);
        const x = this.callsInProgress.length - 1;
        const calls = pinned(this.callsInProgress.splitOff(x));
        const values = this.valuesOf(argument);
        this.callsInProgress.add(calls.all());
        return values;
      }
    }
    const writtenNames = this.writtenNames;
    const findWritten = (name: SemaAtom): Pinned<Vec<ExprId>> => writtenNames.findExpressions(hir, name);
    const name = findNameOf(hir, bound, function_, findWritten);
    if (name === null) return null;
    const passed = pinned(this.findKnownValuesPassed(name, place));
    const valuesOfAnyVec = this.valuesOfAnyVec(passed);
    return valuesOfAnyVec !== null && valuesOfAnyVec.length !== 0 ? valuesOfAnyVec : null;
  }

  valuesOfFollowedMember(object: ExprId, key: MemberKey, chain: Chain): Pinned<Vec<Held>> | null {
    const objects = this.valuesOf(object);
    if (objects === null) return null;
    const keys = this.keysOf(key);
    if (keys === undefined) return null;
    return this.readMember(objects, keys !== null ? keys.all() : null, chain);
  }

  /** Returns the values of the field that `member` reads in instances of the classes of this file. Code that gets an instance is trusted not to write its private and readonly fields. */
  valuesOfField(member: ExprId, object: ExprId, key: MemberKey): Pinned<Vec<Held>> | null {
    const { hir, bound } = this.inputs;
    if (!this.followsFields) return null;
    const private_ = bound.privateNameOfReference(member);
    let name: MemberName;
    if (key.kind === MemberKeyKind.Name) {
      const keyName = key.value;
      name = { kind: MemberNameKind.Public, value: keyName };
    } else if (key.kind === MemberKeyKind.PrivateName && private_ !== null) {
      name = { kind: MemberNameKind.Private, value: private_ };
    } else {
      return null;
    }
    const name2 = name;
    const members = this.writtenNames.members(hir, bound);
    const object2 = fileInSkipTypeAssertions(hir, object);
    const kind = callSitesExprKind(hir, object2);
    if (kind === null) return null;
    const isThis = kind.kind === ExprKindTag.This;
    const exprKind2 = callSitesExprKind(hir, object2);
    const binding = bound.binding(object2);
    let classNamed: ClassId | null;
    if (exprKind2 !== null && exprKind2.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) {
      const decls = bound.symbol(binding.value).decls;
      const item = decls.length === 1 ? decls[0] : null;
      if (decls.length === 1 && item !== null && item.kind === DeclKind.Class) {
        const class_ = item.value;
        classNamed = members.familiesOfClasses.room[class_];
      } else {
        classNamed = null;
      }
    } else {
      classNamed = null;
    }
    const isOfClassHere = isThis || classNamed !== null;
    let instance: [SymbolId, ClassId] | null = null;
    if (!isOfClassHere && private_ === null && this.keepsKnownAlternatives) {
      const instanceFamily = this.findInstanceFamily(object2);
      let symbolId: [SymbolId, ClassId] | null;
      if (instanceFamily !== null) {
        const k = instanceFamily[1];
        symbolId = members.byName.has([name2, k]) ? instanceFamily : null;
      } else {
        symbolId = null;
      }
      instance = symbolId;
    }
    const x = instance;
    const family = isThis ? members.findFamilyAt(hir.exprs[member].pos) : !isThis && x !== null ? x[1] : classNamed;
    const hasFamilyAlone = (isOfClassHere && private_ === null) || instance !== null;
    let families: Lasting<(ClassId | null)[]>;
    if (hasFamilyAlone && family !== null) {
      families = [family, null];
    } else if (hasFamilyAlone && family === null) {
      families = [null];
    } else {
      const equalsAlternativesMemberName2 = members.families.lookUp(name2);
      if (equalsAlternativesMemberName2 === undefined) return null;
      families = equalsAlternativesMemberName2.all();
    }
    const written = pinned(new Vec<Pinned<MembersUnderName>>());
    for (const family of families) {
      const x = members.byName.lookUp([name2, family]);
      if (x === undefined) continue;
      written.push(x);
    }
    if (written.length === 0) return null;
    let around: ExprId | null;
    if (isThis) {
      const membersUnderNames = written.all();
      let found: u32 | null = null;
      for (const membersUnderName of membersUnderNames) {
        const place = hir.exprs[member].pos;
        const point = partitionPoint(membersUnderName.inLiterals.room, 0, membersUnderName.inLiterals.length, it => it[0][0] <= place);
        const last: usize | null = point >= 1 ? point - 1 : null;
        const outward = pinned(
          new Successors<usize>(last, given => {
            const around = membersUnderName.inLiterals.room[given][2];
            return around < membersUnderName.inLiterals.length ? membersUnderName.inLiterals.room[given][2] : null;
          }),
        );
        const place2 = hir.exprs[member].pos;
        const partitionPoint2 = partitionPoint(
          membersUnderName.inLiterals.room,
          0,
          membersUnderName.inLiterals.length,
          it => it[0][0] <= place2,
        );
        const last2: usize | null = partitionPoint2 >= 1 ? partitionPoint2 - 1 : null;
        const outward2 = pinned(
          new Successors<usize>(last2, given => {
            const around = membersUnderName.inLiterals.room[given][2];
            return around < membersUnderName.inLiterals.length ? membersUnderName.inLiterals.room[given][2] : null;
          }),
        );
        let result: u32 | null = null;
        for (let next: usize | null = outward2.iteratorNext(); next !== null; next = outward2.iteratorNext()) {
          const pair = membersUnderName.inLiterals.room[next][0];
          if (!(place2 >= pair[0] && place2 < pair[1])) continue;
          result = membersUnderName.inLiterals.room[next][1];
          break;
        }
        if (result !== null) {
          found = result;
          break;
        }
      }
      around = found;
    } else {
      around = null;
    }
    const place: Place = { kind: PlaceKind.Field, first: name2, second: family, third: around };
    const placeInProgresss = this.placesInProgress.all();
    const found = positionFrom(0, placeInProgresss.length, i => equalsPlace(placeInProgresss[i].place, place));
    if (found !== null) {
      this.metInProgress.meetPlace(found);
      return vecOf<Held>([{ kind: HeldKind.Itself, value: place }]);
    }
    this.enterPlace(place, new Vec<Held>());
    const isOfClassHere2 = isOfClassHere || private_ !== null;
    const values = this.valuesOfMembers(member, isThis, written.all(), isOfClassHere2, instance);
    this.leavePlace();
    if (values === null) return null;
    const closed = closeOverItself(place, vecOf(values.all().map(x => cloneHeld(x))));
    if (closed !== null) return closed.length !== 0 ? closed : null;
    values.retain(
      it => !equalsHeld(it, { kind: HeldKind.Itself, value: place }) && !equalsHeld(it, { kind: HeldKind.BelowItself, value: place }),
    );
    return this.keepsKnownAlternatives && values.length !== 0 ? values : null;
  }

  /** The variable and the family of the instance that `object` names. */
  findInstanceFamily(object: ExprId): [SymbolId, ClassId] | null {
    const { hir, bound } = this.inputs;
    const symbolId = settledSymbol(hir, bound, object);
    if (symbolId === null) return null;
    const bindingInitializer = bound.bindingInitializer(hir, symbolId);
    if (bindingInitializer.kind !== BindingInitializerKind.Expression) return null;
    const made = bindingInitializer.value;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, made)].kind;
    if (kind.kind !== ExprKindTag.New) return null;
    const call = kind.value;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const class_ = findClassNamedBy(hir, bound, callee);
    if (class_ === null) return null;
    const members = this.writtenNames.members(hir, bound);
    const family = members.familiesOfClasses.room[class_];
    return !members.familiesWithReturningConstructors.has(family) ? [symbolId, family] : null;
  }

  /** Returns true if `store` stores to a member of another object than `instance`. */
  storesToAnotherObject(store: ExprId, instance: [SymbolId, ClassId]): boolean {
    const { hir, bound } = this.inputs;
    const key = fileInMemberKey(hir, store);
    if (key === null) return false;
    const object = key[0];
    const object2 = fileInSkipTypeAssertions(hir, object);
    const instanceFamily = this.findInstanceFamily(object2);
    if (instanceFamily !== null) {
      const [symbol, family] = instanceFamily;
      return symbol !== instance[0] && family !== instance[1];
    }
    const symbol = settledSymbol(hir, bound, object2);
    if (symbol === null) return false;
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    if (bindingInitializer.kind === BindingInitializerKind.Expression) {
      const typeAssertions = fileInSkipTypeAssertions(hir, bindingInitializer.value);
      if (hir.exprs[typeAssertions].kind.kind === ExprKindTag.Object) return true;
      return false;
    }
    return false;
  }

  /** `isOfClassHere` is false for a member of any object. */
  valuesOfMembers(
    member: ExprId,
    isThis: boolean,
    written: Lasting<Pinned<MembersUnderName>[]>,
    isOfClassHere: boolean,
    instance: [SymbolId, ClassId] | null,
  ): Pinned<Vec<Held>> | null {
    const { hir, bound } = this.inputs;
    const private_ = bound.privateNameOfReference(member);
    const values = pinned(Distinct.new<Held>());
    let isOnlyWrittenHere = isOfClassHere;
    for (const part of written) {
      for (const id of part.ofClasses.all()) {
        const declared = hir.members[id];
        const kind = declared.kind;
        switch (kind) {
          case MemberKind.Property: {
            isOnlyWrittenHere &&= private_ !== null || (declared.flags & (FLAGS_PRIVATE | FLAGS_READONLY)) !== 0;
            const initial = exprIdSome(declared.init);
            if (initial !== null) {
              const initial2 = this.valuesOfAlternative(initial);
              if (initial2 === null) return null;
              for (const item of initial2.all()) add(values, item);
            } else {
              add(values, { kind: HeldKind.Primitive, value: { kind: ConstantKind.Undefined } });
            }
            continue;
          }
          case MemberKind.Getter: {
            const returned = this.valuesReturnedBy(declared.func, null);
            if (returned === null) return null;
            for (const item of returned.all()) add(values, item);
            continue;
          }
          case MemberKind.Method:
            if (this.isFollowingPassed) {
              const isOnlyOne = written.length === 1 && written[0].ofClasses.length === 1;
              if (isOfClassHere || isOnlyOne) add(values, { kind: HeldKind.Function, value: declared.func });
              continue;
            }
            break;
          case MemberKind.Setter:
            if (this.isFollowingPassed) continue;
            break;
        }
        return null;
      }
    }
    for (const part of written) {
      const all = part.parameterProperties.all();
      for (const [function_, place] of all) {
        const self2 = hir.fns[function_].params;
        const fromStart = self2.start;
        const end = (self2.start + self2.len) >>> 0;
        const from2 = fromStart + place;
        if (from2 >= end) return null;
        const parameter = paramIdFrom(from2);
        isOnlyWrittenHere &&= private_ !== null || (hir.params[parameter].flags & (FLAGS_PRIVATE | FLAGS_READONLY)) !== 0;
        const passed = this.valuesPassedAtConstructions(function_, place);
        if (passed === null) return null;
        for (const item of passed.all()) add(values, item);
      }
    }
    for (const part of written) {
      for (const store of part.stores.all()) {
        if (this.isDead(store) || (instance !== null && this.storesToAnotherObject(store, instance))) continue;
        const key = fileInMemberKey(hir, store);
        let ofThis: boolean = false;
        if (key !== null) {
          const object = key[0];
          const kind = callSitesExprKind(hir, fileInSkipTypeAssertions(hir, object));
          if (kind !== null && kind.kind === ExprKindTag.This) ofThis = true;
        }
        isOnlyWrittenHere &&= ofThis || private_ !== null;
        const parentOfExpr = bound.parentOfExpr(this.outermostCast(store));
        if (parentOfExpr.kind !== ParentKind.Expr) return null;
        const assignment = parentOfExpr.value;
        const kind = hir.exprs[assignment].kind;
        if (!(
          kind.kind === ExprKindTag.Assign &&
          (kind.op === 255 || (kind.op !== 255 && ((kind.op as BinOp) === BinOp.Nullish || (kind.op as BinOp) === BinOp.Or)))
        ))
          return null;
        const stored = this.valuesOfAlternative(kind.value);
        if (stored === null) return null;
        for (const item of stored.all()) add(values, item);
      }
    }
    if (isThis && this.keepsKnownAlternatives) {
      const place = hir.exprs[member].pos;
      for (const part of written) {
        const point = partitionPoint(part.inLiterals.room, 0, part.inLiterals.length, it => it[0][0] <= place);
        const last: usize | null = point >= 1 ? point - 1 : null;
        const outward = pinned(
          new Successors<usize>(last, given => {
            const around = part.inLiterals.room[given][2];
            return around < part.inLiterals.length ? part.inLiterals.room[given][2] : null;
          }),
        );
        for (let next: usize | null = outward.iteratorNext(); next !== null; next = outward.iteratorNext()) {
          const pair = part.inLiterals.room[next][0];
          if (!(place >= pair[0] && place < pair[1])) continue;
          const value = part.inLiterals.room[next][1];
          const parentOfExpr = bound.parentOfExpr(value);
          const isMethod = parentOfExpr.kind === ParentKind.Prop && hir.props[parentOfExpr.value].kind === PropKind.Method;
          if (!this.isDead(value) && (!isMethod || this.isFollowingPassed)) {
            const held = this.valuesOfAlternative(value);
            if (held === null) return null;
            for (const item of held.all()) add(values, item);
          }
        }
      }
    }
    const isKnown = isOnlyWrittenHere || this.keepsKnownAlternatives;
    const values2 = pinned(this.withElementsPushed(member, values.all));
    return isKnown && values2.length !== 0 ? values2 : null;
  }

  /** `values` of the field that `member` reads, with what `object.field.push(..)` adds to its lists. */
  withElementsPushed(member: ExprId, values: Pinned<Vec<Held>>): Vec<Held> {
    const { hir, bound, atoms } = this.inputs;
    if (!this.followsAssignments() || !values.all().some(x => x.kind === HeldKind.List || x.kind === HeldKind.ListOf))
      return values.moved();
    const exprId = fileInMemberKey(hir, member);
    if (exprId === null) return values.moved();
    const key = exprId[1];
    const private_ = bound.privateNameOfReference(member);
    const members = this.writtenNames.members(hir, bound);
    const pushed = pinned(Distinct.new<Held>());
    const k = atoms.intern(letters("push"));
    const calls = members.calls.get(k);
    const all: Lasting<Pinned<Vec<u32>>[]> = calls !== null ? [calls] : [];
    for (const part of all) {
      for (const call of part.all()) {
        const kind = hir.exprs[call].kind;
        if (kind.kind !== ExprKindTag.Call) continue;
        const written = kind.value;
        const callee = fileInSkipTypeAssertions(hir, hir.calls[written].callee);
        if (this.isDead(call)) continue;
        const exprId = fileInMemberKey(hir, callee);
        if (exprId === null) continue;
        const list = exprId[0];
        const memberKey2 = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, list));
        const holds =
          memberKey2 !== null && memberKey2[1].kind === MemberKeyKind.PrivateName
            ? private_ !== null && bound.privateNameOfReference(fileInSkipTypeAssertions(hir, list)) === private_
            : memberKey2 !== null
              ? private_ === null && equalsMemberKey(memberKey2[1], key)
              : false;
        if (!holds) continue;
        const range = hir.calls[written].args.range();
        const ids = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const argument = exprIdFrom(ids[i]);
          const kind = hir.exprs[argument].kind;
          const held = kind.kind === ExprKindTag.Spread ? this.valuesOfElements(kind.value) : this.valuesOfAlternative(argument);
          const helds: Lasting<Pinned<Vec<Held>>[]> = held !== null ? [held] : [];
          for (const part of helds) {
            for (const item of part.all()) add(pushed, item);
          }
        }
      }
    }
    if (pushed.all.length === 0) return values.moved();
    const all2 = pinned(Distinct.new<Held>());
    for (const value of values.all()) {
      let elements: Pinned<Vec<Held>>;
      if (value.kind === HeldKind.List) {
        const places = value.value;
        const helds = places.all();
        const vec = pinned(new Vec<Held>());
        for (const part of helds) {
          for (const item of part.all()) vec.push(item);
        }
        elements = vec;
      } else if (value.kind === HeldKind.ListOf) {
        elements = value.value;
      } else {
        add(all2, value);
        continue;
      }
      for (const item of pushed.all.all()) elements.push(cloneHeld(item));
      add(all2, { kind: HeldKind.ListOf, value: elements });
    }
    return all2.all.moved();
  }

  /** Returns what the parameter that `name` mentions gets, if its function is a constructor. */
  valuesPassedToConstructor(name: ExprId): Pinned<Vec<Held>> | null {
    const { hir, bound } = this.inputs;
    if (!this.followsFields) return null;
    const parameterKeyPath = findParameterKeyPath(hir, bound, name);
    if (parameterKeyPath === null) return null;
    const [function_, place, path] = parameterKeyPath;
    const valuesPassedAtConstructions = this.valuesPassedAtConstructions(function_, place);
    if (valuesPassedAtConstructions === null) return null;
    let values = valuesPassedAtConstructions;
    for (const key of path.all()) {
      const key2 = pinned(Buf.of(this.inputs.atoms.bytes(key)));
      const member = this.readMember(values, [key2], Chain.No);
      if (member === null) return null;
      values = member;
    }
    return values;
  }

  addArgumentPassed(call: Call, place: usize, default_: ExprId, passed: Pinned<Vec<ExprId | null>>): true | null {
    const hir = this.inputs.hir;
    const range = call.args.range();
    const all = hir.ids;
    const [from, to] = range;
    const count = Math.min(to - from, place + 1);
    if (
      anyFrom(0, count, i => {
        const it = exprIdFrom(all[from + i]);
        return hir.exprs[it].kind.kind === ExprKindTag.Spread;
      })
    ) {
      return null;
    }
    const argument = place < count ? exprIdFrom(all[from + place]) : null;
    if (argument !== null || exprIdIsNone(default_)) passed.push(argument);
    return true;
  }

  /** The calls of `super()` in the constructor that `class` declares. */
  findSuperCalls(class_: ClassId): Pinned<Vec<Call>> | null {
    const { hir, bound } = this.inputs;
    const self = hir.classes[class_].members;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    const all: Pinned<Vec<MemberId>> = new Vec<u32>();
    all.reserve(Math.max(end - from, 0));
    for (let i = from; i < end; i++) all.push(memberIdFrom(i));
    let left = all.all();
    let constructor_: Member | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      const member = hir.members[item];
      if (member.kind === MemberKind.Constructor) {
        constructor_ = member;
        break;
      }
    }
    if (constructor_ === null) return null;
    const { pos: from2, end: to } = constructor_.loc;
    const calls = this.writtenNames.members(hir, bound).superCalls.all();
    const first = partitionPoint(calls, 0, calls.length, given => hir.exprs[given].pos < from2);
    const vec = pinned(new Vec<Call>());
    for (let i = first; i < calls.length; i++) {
      const call = calls[i];
      if (hir.exprs[call].pos >= to) break;
      const kind = hir.exprs[call].kind;
      const call2 = kind.kind === ExprKindTag.Call ? hir.calls[kind.value] : null;
      if (call2 === null) continue;
      vec.push(call2);
    }
    return vec;
  }

  valuesPassedAtConstructions(function_: FnId, place: usize): Pinned<Vec<Held>> | null {
    const { hir, bound, decisions } = this.inputs;
    const owner = bound.fns[function_].owner;
    if (owner.kind !== FnOwnerKind.Member) return null;
    const member = owner.value;
    const item = bound.memberOwner[member];
    if (item.kind !== MemberOwnerKind.Class) return null;
    const class_ = item.value;
    if (hir.members[member].kind !== MemberKind.Constructor) return null;
    const self2 = hir.fns[function_].params;
    const fromStart = self2.start;
    const end = (self2.start + self2.len) >>> 0;
    const from2 = fromStart + place;
    if (from2 >= end) return null;
    const default_ = hir.params[paramIdFrom(from2)].default_;
    const exprId = exprIdSome(default_);
    const all: Lasting<u32[]> = exprId !== null ? [exprId] : [];
    const passed = mappedList<u32, u32 | null>(all, item => item);
    let isSeenWhole: boolean = true;
    const heirs = this.writtenNames.members(hir, bound).heirs;
    const found = pinned(HashSet.default2<ClassId, typeof OfClassId>(OfClassId));
    found.insert(class_);
    const classes = pinned(vecOf<u32>([class_]));
    let lookedAt: usize = 0;
    for (;;) {
      if (lookedAt >= classes.length) break;
      const classesClass = classes.room[lookedAt];
      lookedAt++;
      const className = bound.declaredSymbol({ kind: DeclKind.Class, value: classesClass });
      if (symbolIdIsNone(className)) return null;
      const names = bound.innerClassSymbol(classesClass);
      const more = bound.isStableBinding(className) && !this.isExported(className);
      isSeenWhole &&= more;
      const atoms = this.writtenNames.find(hir, hir.classes[classesClass].name);
      for (const [, mention] of atoms) {
        const binding = bound.binding(mention);
        const namesClass = binding.kind === BindingTag.Symbol && (binding.value === className || binding.value === names);
        if (!namesClass || decisions.isDeadExpr(mention)) continue;
        const parentOfExpr = bound.parentOfExpr(mention);
        if (parentOfExpr.kind !== ParentKind.Expr) {
          const heir = heirs.lookUp(mention);
          if (heir !== undefined) {
            if (found.insert(heir)) {
              const calls = this.findSuperCalls(heir);
              if (calls !== null) {
                for (const call of calls.all()) if (this.addArgumentPassed(call, place, default_, passed) === null) return null;
              } else {
                classes.push(heir);
              }
              continue;
            }
          }
          isSeenWhole = false;
          continue;
        }
        const parentOfExprAbove = parentOfExpr.value;
        const above = hir.exprs[parentOfExprAbove].kind;
        switch (above.kind) {
          case ExprKindTag.New: {
            const call = above.value;
            if (hir.calls[call].callee === mention) {
              if (this.addArgumentPassed(hir.calls[call], place, default_, passed) === null) return null;
              continue;
            }
            break;
          }
          case ExprKindTag.Dot:
            if (above.obj === mention) continue;
            break;
          case ExprKindTag.Binary:
            if (above.op === BinOp.Instanceof) {
              if (above.right === mention) continue;
            }
            break;
        }
        isSeenWhole = false;
      }
    }
    if (!isSeenWhole && !this.keepsKnownAlternatives) return null;
    const values = pinned(Distinct.new<Held>());
    for (const argument of passed.all()) {
      let held: Pinned<Vec<Held>>;
      if (argument !== null) {
        const valuesOfAlternative = this.valuesOfAlternative(argument);
        if (valuesOfAlternative === null) return null;
        held = valuesOfAlternative;
      } else {
        held = vecOf([{ kind: HeldKind.Primitive, value: { kind: ConstantKind.Undefined } }]);
      }
      for (const item of held.all()) add(values, item);
    }
    return values.all.length !== 0 ? values.all : null;
  }

  readMember(objects: Pinned<Vec<Held>>, keys: Lasting<Pinned<Buf>[]> | null, chain: Chain): Pinned<Vec<Held>> | null {
    if (objects.length > MOST_VALUES_KEPT_FOR_READ || (keys === null && objects.all().some(x => x.kind === HeldKind.Object)))
      this.hasReadKeptObjects = true;
    const values = pinned(Distinct.new<Held>());
    const besideSpreads = pinned(new Vec<u32>());
    const looksBesideSpreads = this.followsFields && this.keepsKnownAlternatives;
    let addsWhatIsAbsent: boolean = true;
    for (const object of objects.all()) {
      let read: Pinned<Vec<Held>>;
      matched: {
        switch (object.kind) {
          case HeldKind.Object: {
            const literal = object.value;
            if (keys !== null && this.writesNoneOf(literal, keys)) {
              const old = addsWhatIsAbsent;
              addsWhatIsAbsent = false;
              if (!old) continue;
              const bufs = keys !== null ? keys : [];
              const vec = pinned(new Vec<Held>());
              vec.reserve(bufs.length);
              for (const buf of bufs) vec.push(readAbsent(buf.bytes()));
              read = vec;
              break matched;
            }
            const objectLiteral = object.value;
            const read2 = this.readProperty(objectLiteral, keys);
            if (read2 !== null) {
              read = read2;
            } else {
              if (read2 === null && looksBesideSpreads && keys !== null && !this.listsWhatItWrites(objectLiteral)) {
                besideSpreads.push(objectLiteral);
                continue;
              }
              return null;
            }
            break matched;
          }
          case HeldKind.List: {
            const places = object.value;
            const place = readPlace(places.all(), keys);
            if (place === null) return null;
            read = place;
            break matched;
          }
          case HeldKind.ListOf: {
            const held = object.value;
            const read2 = readPlace([held], null);
            if (read2 === null) return null;
            let holds: boolean;
            if (keys !== null) {
              let found: boolean = true;
              for (const key of keys) {
                if (
                  !!(
                    caught((): usize => parseInt(key.bytes(), 10, usizeTryFromTryFrom, usizeTryFromWide), ThrownParseIntError) instanceof
                    ThrownParseIntError
                  )
                ) {
                  found = false;
                  break;
                }
              }
              holds = !found;
            } else {
              holds = false;
            }
            if (holds) read = alternativesWith(read2, { kind: HeldKind.Other });
            else read = read2;
            break matched;
          }
          case HeldKind.SetOf:
            if (keys === null) return null;
            done: {
              if (keys.length === 1) {
                const key = keys[0];
                if (isText(key.bytes(), "size")) {
                  read = vecOf([{ kind: HeldKind.Other }]);
                  break done;
                }
              }
              return null;
            }
            break matched;
          case HeldKind.Os: {
            if (keys === null) return null;
            const vec = pinned(new Vec<Held>());
            vec.reserve(keys.length);
            for (const key of keys) vec.push({ kind: HeldKind.FunctionOfOs, value: this.inputs.atoms.intern(key.bytes()) });
            read = vec;
            break matched;
          }
          case HeldKind.Process: {
            if (keys === null) return null;
            const memberOfProcess = this.readMemberOfProcess(keys);
            if (memberOfProcess === null) return null;
            read = memberOfProcess;
            break matched;
          }
          case HeldKind.ImportMeta:
            if (keys === null) return null;
            if (keys.length === 1) {
              const key = keys[0];
              const importMetaPath = this.readImportMetaPath(this.inputs.atoms.intern(key.bytes()));
              if (importMetaPath === null) return null;
              read = importMetaPath;
            } else {
              return null;
            }
            break matched;
          case HeldKind.Data: {
            const { specifier, path, isNamespace } = object;
            if (keys === null) return null;
            if (keys.length === 1) {
              const key = keys[0];
              read = vecOf([this.readDataFile([specifier, path.bytes(), isNamespace], key.bytes())]);
            } else {
              return null;
            }
            break matched;
          }
          case HeldKind.Url: {
            const name = object.value;
            if (keys === null) return null;
            done: {
              if (keys.length === 1) {
                const key = keys[0];
                if (isText(key.bytes(), "href")) {
                  read = vecOf([{ kind: HeldKind.Text, value: hrefOf(name) }]);
                  break done;
                }
              }
              if (keys.length !== 1 || !isText(keys[0].bytes(), "pathname")) return null;
              read = vecOf([{ kind: HeldKind.Text, value: pinned(name.clone()) }]);
            }
            break matched;
          }
          case HeldKind.Resolved:
            if (object.second === ResolvedForm.UrlObject) {
              const name = object.first;
              if (keys === null) return null;
              if (keys.length === 1 && isText(keys[0].bytes(), "href")) {
                read = vecOf([{ kind: HeldKind.Resolved, first: pinned(name.clone()), second: ResolvedForm.Url }]);
              } else {
                if (keys.length !== 1 || !isText(keys[0].bytes(), "pathname")) return null;
                read = vecOf([{ kind: HeldKind.Resolved, first: pinned(name.clone()), second: ResolvedForm.Path }]);
              }
              break matched;
            }
            break;
          case HeldKind.Text: {
            const text = object.value;
            if (keys === null) return null;
            const text2 = wholeAscii(text);
            if (text2 === null || keys.length !== 1 || !isText(keys[0].bytes(), "length")) return null;
            read = vecOf([{ kind: HeldKind.Primitive, value: { kind: ConstantKind.Number, value: text2.length } }]);
            break matched;
          }
          case HeldKind.Primitive:
            if (object.value.kind === ConstantKind.Undefined || object.value.kind === ConstantKind.Null) {
              if (chain === Chain.No) read = new Vec<Held>();
              else read = vecOf([{ kind: HeldKind.Primitive, value: { kind: ConstantKind.Undefined } }]);
              break matched;
            }
            break;
        }
        return null;
      }
      for (const value of read.all()) add(values, value);
    }
    if (besideSpreads.length !== 0 && keys !== null) {
      const propertyBesideSpreads = this.readPropertyBesideSpreads(besideSpreads, keys);
      if (propertyBesideSpreads === null) return null;
      for (const value of propertyBesideSpreads.all()) add(values, value);
      if (values.all.length === 0) return null;
    }
    return values.all;
  }

  readDataFile(given: [SemaAtom, Bytes, boolean], key: Bytes): Held {
    const [specifier, path, isNamespace] = given;
    if (isNamespace && isText(key, "default")) return { kind: HeldKind.Data, specifier, path: pinned(Buf.of(path)), isNamespace: false };
    const path2 = path.length === 0 ? pinned(Buf.of(key)) : pinned(concat(path, letters("\u0000"), key));
    const { hir, atoms } = this.inputs;
    const name = atoms.intern(path2.bytes());
    const asked2 = this.ownPathQueries;
    let asked: Pinned<Vec<[SemaAtom, SemaAtom]>> | null;
    if (asked2 !== null) {
      asked = asked2;
    } else {
      if (asked2 !== null) unreachable();
      const asked3 = this.otherFileQueries;
      asked = asked3 !== null && path2.length === key.length ? asked3 : null;
    }
    if (asked !== null) {
      asked.push([specifier, name]);
      const list = hir.textsOfOtherFiles;
      const all: Lasting<TextOfOtherFile[]> = list !== null ? list.all() : [];
      const vec = pinned(new Vec<TextOfOtherFile>());
      for (const item of all) {
        if (!(item.specifier === specifier && item.export_ === name)) continue;
        vec.push(item);
      }
      let known = vec.all();
      const left = known;
      if (left.length > 0) known = subarray(left, 1);
      const leftKnown: TextOfOtherFile | null = left.length > 0 ? left[0] : null;
      const left2 = known;
      if (left2.length > 0) known = subarray(left2, 1);
      if (leftKnown !== null && left2.length === 0 && (this.folder === Folder.OfFile || !leftKnown.startsAtOwnDirectory)) {
        const base = pinned(Text.whole(atoms.bytes(leftKnown.text)));
        return {
          kind: HeldKind.Text,
          value: new Text(base.start.moved(), base.end, leftKnown.startsAtOwnDirectory, base.isFileUrl),
        };
      }
    }
    this.dataFileQueries.push([specifier, name]);
    const list = hir.textsOfDataFiles;
    const all: Lasting<TextOfDataFile[]> = list !== null ? list.all() : [];
    const known: TextOfDataFile | null = all.find(item => item.specifier === specifier && item.path === name) ?? null;
    if (known !== null) {
      this.hasReadDataFile = true;
      return { kind: HeldKind.Text, value: Text.whole(atoms.bytes(known.text)) };
    }
    return { kind: HeldKind.Data, specifier, path: path2, isNamespace: false };
  }

  readImportMetaPath(key: SemaAtom): Pinned<Vec<Held>> | null {
    let text: Pinned<Text>;
    if (key === meta_dir || key === meta_dirname) {
      text = Text.whole(letters("."));
    } else if (key === url || key === meta_filename || key === atomPath) {
      const spellOwnFile = this.spellOwnFile();
      if (spellOwnFile === null) return null;
      const path = pinned(Text.whole(spellOwnFile.bytes()));
      const isFileUrl = key === url;
      text = new Text(path.start.moved(), path.end, path.startsAtOwnDirectory, isFileUrl);
    } else {
      return null;
    }
    return vecOf<Held>([
      { kind: HeldKind.Text, value: new Text(text.start.moved(), text.end, /* startsAtOwnDirectory */ true, text.isFileUrl) },
    ]);
  }

  readMemberOfProcess(keys: Lasting<Pinned<Buf>[]>): Pinned<Vec<Held>> | null {
    const { fold, atoms } = this.inputs;
    const values = pinned(Distinct.new<Held>());
    for (const key of keys) {
      const constant = fold.constantOfMember(KNOWN_process, atoms.intern(key.bytes()));
      if (constant === null) return null;
      add(values, this.heldConstant(constant));
    }
    return values.all;
  }

  propertiesOf(literal: ExprId): Pinned<Vec<[Pinned<Buf>, ExprId]>> | null {
    const { hir, atoms } = this.inputs;
    const kind = callSitesExprKind(hir, literal);
    if (!(kind !== null && kind.kind === ExprKindTag.Object)) return null;
    const properties = kind.value;
    const written = pinned(roomy<[Pinned<Buf>, u32]>(properties.len));
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    for (let i = from; i < end; i++) {
      const id = propIdFrom(i);
      const property = hir.props[id];
      const kind = property.kind;
      let isValue: boolean;
      switch (kind) {
        case PropKind.Init:
        case PropKind.Shorthand:
        case PropKind.Method:
          isValue = true;
          break;
        case PropKind.Getter:
          isValue = this.isFollowingPassed;
          break;
        case PropKind.Setter:
          if (this.isFollowingPassed) continue;
          isValue = false;
          break;
        default:
          isValue = false;
          break;
      }
      if (!isValue || isProtoSetter(property)) return null;
      const propertyKey = fileInRuntimePropertyKey(hir, id);
      let key: Pinned<Buf>;
      switch (propertyKey.kind) {
        case PropKeyKind.Name: {
          const name = propertyKey.value;
          key = Buf.of(atoms.bytes(name));
          break;
        }
        case PropKeyKind.Computed: {
          const propertyKeyKey = propertyKey.value;
          const keysOf = this.keysOf({ kind: MemberKeyKind.Computed, value: propertyKeyKey });
          if (keysOf === undefined) return null;
          if (keysOf !== null && keysOf.length === 1) {
            const keysOfKey = keysOf.room[0];
            key = keysOfKey.clone();
          } else {
            return null;
          }
          break;
        }
        case PropKeyKind.None:
        case PropKeyKind.Private:
          return null;
      }
      if (isText(key.bytes(), "toString") || isText(key.bytes(), "valueOf")) return null;
      written.push([key, property.value]);
    }
    keepLastOfEachKey(written);
    const stored = this.findings.storedUnderKeys.lookUp(literal);
    if (stored !== undefined) {
      for (const item of stored.inOrder.all()) written.push([item[0].clone(), item[1]]);
    }
    return written;
  }

  /** What `propertiesOf` has under `key`, or `null` if that lists nothing. Only keys that aren't constants are followed again. */
  valuesUnderKey(literal: ExprId, key: Bytes): Pinned<Vec<ExprId>> | null {
    const written = this.listWritten(literal);
    if (written === null) return null;
    let last: [usize, ExprId] | null = written.it.value.byKey.getBytes(key);
    const all = written.it.value.computed.all();
    for (const [place, computed, value] of all) {
      const keys = this.keysOf({ kind: MemberKeyKind.Computed, value: computed });
      if (keys === undefined) return null;
      if (keys === null) return null;
      if (keys.length !== 1) return null;
      const found = keys.room[0];
      if (isText(found.bytes(), "toString") || isText(found.bytes(), "valueOf")) return null;
      if (isSame(found.bytes(), key)) {
        if (last === null || last[0] < place) last = [place, value];
      }
    }
    const stored = this.findings.storedUnderKeys.get(literal);
    const stored2: Pinned<Vec<ExprId>> | null = stored !== null ? stored.byKey.getBytes(key) : null;
    const all2: Lasting<u32[]> = last !== null ? [last[1]] : [];
    const all3: Lasting<Pinned<Vec<u32>>[]> = stored2 !== null ? [stored2] : [];
    const vec = pinned(new Vec<u32>());
    vec.add(all2);
    for (const part of all3) {
      for (const item of part.all()) vec.push(item);
    }
    return vec;
  }

  listsWhatItWrites(literal: ExprId): boolean {
    "use inline";
    const written = this.listWritten(literal);
    return written !== null && (written.it.value.computed.length === 0 || this.valuesUnderKey(literal, NOTHING) !== null);
  }

  listWritten(literal: ExprId): Pinned<Rc<Pinned<WrittenByKey>, Pinned<WrittenByKey>>> | null {
    const knownAs = this.isFollowingPassed;
    const known = this.findings.writtenByKey.lookUp([literal, knownAs]);
    if (known !== undefined) {
      return known !== null ? Rc.another(known.it) : null;
    }
    const listWrittenUncached = this.listWrittenUncached(literal);
    const written = listWrittenUncached !== null ? Rc.of<Pinned<WrittenByKey>, Pinned<WrittenByKey>>(listWrittenUncached) : null;
    this.findings.writtenByKey.insert_2([literal, knownAs], written !== null ? Rc.another(written.it) : null);
    return written;
  }

  listWrittenUncached(literal: ExprId): Pinned<WrittenByKey> | null {
    const { hir, atoms, decisions } = this.inputs;
    const kind = callSitesExprKind(hir, literal);
    if (!(kind !== null && kind.kind === ExprKindTag.Object)) return null;
    const properties = kind.value;
    const written = pinned(WrittenByKey.default());
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    const count = end - from;
    for (let place = 0; place < count; place++) {
      const id = propIdFrom(from + place);
      const property = hir.props[id];
      const kind = property.kind;
      let isValue: boolean;
      switch (kind) {
        case PropKind.Init:
        case PropKind.Shorthand:
        case PropKind.Method:
          isValue = true;
          break;
        case PropKind.Getter:
          isValue = this.isFollowingPassed;
          break;
        case PropKind.Setter:
          if (this.isFollowingPassed) continue;
          isValue = false;
          break;
        default:
          isValue = false;
          break;
      }
      if (!isValue || isProtoSetter(property)) return null;
      const propertyKey = fileInRuntimePropertyKey(hir, id);
      let key: Bytes;
      switch (propertyKey.kind) {
        case PropKeyKind.Name: {
          const name = propertyKey.value;
          key = atoms.bytes(name);
          break;
        }
        case PropKeyKind.Computed: {
          const propertyKeyKey = propertyKey.value;
          const constant = decisions.constant(hir, propertyKeyKey);
          if (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String) {
            const text = constant.value.value;
            key = atoms.bytes(text);
          } else {
            written.computed.push([place, propertyKeyKey, property.value]);
            continue;
          }
          break;
        }
        case PropKeyKind.None:
        case PropKeyKind.Private:
          return null;
      }
      if (isText(key, "toString") || isText(key, "valueOf")) return null;
      written.byKey.insert(Buf.of(key), [place, property.value]);
    }
    return written;
  }

  writesNoneOf(literal: ExprId, keys: Lasting<Pinned<Buf>[]>): boolean {
    if (this.findings.storedUnderKeys.find(literal) !== null) return false;
    const written = this.listWritten(literal);
    if (written !== null) {
      if (written.it.value.computed.length !== 0) return false;
      const found = keys.some(item => {
        return written.it.value.byKey.has(item);
      });
      return !found;
    }
    return false;
  }

  readProperty(literal: ExprId, keys: Lasting<Pinned<Buf>[]> | null): Pinned<Vec<Held>> | null {
    if (keys === null) {
      const key = this.callContext();
      const key2: FollowedKey = { kind: FollowedKeyKind.AnyProperty, value: literal };
      return this.followOnce([key, key2], literal);
    }
    const written = this.listWritten(literal);
    if (written === null) return null;
    if (keys.length === 0 && written.it.value.computed.length !== 0) {
      if (this.valuesUnderKey(literal, NOTHING) === null) return null;
    }
    let mayHaveOthers = written.it.value.computed.length !== 0;
    if (!mayHaveOthers) {
      mayHaveOthers = this.findings.storedUnderKeys.find(literal) !== null;
    }
    const values = pinned(Distinct.new<Held>());
    for (const key of keys) {
      let mayBeThere = mayHaveOthers;
      if (!mayBeThere) {
        mayBeThere = written.it.value.byKey.has(key);
      }
      let holds = mayBeThere;
      if (holds) {
        const valuesUnderKey = this.valuesUnderKey(literal, key.bytes());
        if (valuesUnderKey === null) return null;
        holds = valuesUnderKey.length !== 0;
      }
      if (holds) {
        const key2 = this.inputs.atoms.intern(key.bytes());
        const valuesOfPropertyOnce = this.valuesOfPropertyOnce(literal, key2);
        if (valuesOfPropertyOnce === null) return null;
        for (const value of valuesOfPropertyOnce.all()) add(values, value);
      } else {
        add(values, readAbsent(key.bytes()));
      }
    }
    return values.all;
  }

  /** A store may be made of what the property held: `o.p = path.join(o.p, "x")`. */
  valuesOfPropertyOnce(literal: ExprId, key: SemaAtom): Pinned<Vec<Held>> | null {
    const place: Place = { kind: PlaceKind.Property, first: literal, second: key };
    // Who asks what takes an object follows it by each of its names, also by one that is in progress around the question.
    const open = this.countOpenQuestions();
    const all = this.placesInProgress.all();
    const found = positionFrom(0, all.length, i => {
      const it = all[i];
      return equalsPlace(it.place, place) && it.openQuestions === open;
    });
    if (found !== null) {
      this.metInProgress.meetPlace(found);
      return vecOf<Held>(this.placesInProgress.room[found].values.all().map(x => cloneHeld(x)));
    }
    const key2 = this.callContext();
    const key3: FollowedKey = { kind: FollowedKeyKind.Property, first: literal, second: key };
    return this.followOnce([key2, key3], literal);
  }

  valuesOfAnyProperty(literal: ExprId): Pinned<Vec<Held>> | null {
    const written = this.propertiesOf(literal);
    if (written === null) return null;
    const all = written.all();
    const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
    vec.reserve(all.length);
    for (const item of all) vec.push(item[1]);
    const values = this.valuesOfAnyLasting(vec.all());
    if (values === null) return null;
    return withUndefined(values);
  }

  valuesOfProperty(literal: ExprId, key: SemaAtom): Pinned<Vec<Held>> | null {
    const underKey = this.valuesUnderKey(literal, this.inputs.atoms.bytes(key));
    if (underKey === null) return null;
    const held = underKey.all();
    if (held.length === 0) return null;
    const place: Place = { kind: PlaceKind.Property, first: literal, second: key };
    const index = this.placesInProgress.length;
    const apart = pinned(Distinct.new<Held>());
    const all = pinned(Distinct.new<Held>());
    const joined = pinned(HashSet.default2<ExprId, typeof OfExprId>(OfExprId));
    this.enterPlace(place, vecOf([{ kind: HeldKind.Itself, value: place }]));
    const metByAll = pinned(this.metInProgress.copy());
    let isWhole: boolean = true;
    for (const stored of held) {
      if (this.isDead(stored)) continue;
      if (apart.all.length > MOST_TEXTS_MADE || this.payForStores(1) === null) {
        isWhole = false;
        break;
      }
      this.metInProgress.become(MET_IN_PROGRESS_NONE);
      const getter = this.findGetter(stored);
      const values: Pinned<Vec<Held>> | null =
        getter !== null ? (this.valuesReturnedBy(getter, null) ?? pinned(new Vec<Held>())) : this.valuesOfAlternative(stored);
      const met = pinned(this.metInProgress.copy());
      metByAll.places = metByAll.places.or(met.places);
      metByAll.function_ = Math.min(metByAll.function_, met.function_);
      if (values === null) {
        this.metInProgress.become(metByAll);
        this.leavePlace();
        return null;
      }
      const isJoined = met.meetsPlace(index);
      if (isJoined) joined.insert(stored);
      for (const value of values.all()) {
        if (!isJoined) add(apart, cloneHeld(value));
        add(all, value);
      }
    }
    this.metInProgress.become(metByAll);
    this.leavePlace();
    if (apart.all.length > MOST_VALUES_JOINED) {
      if (!this.keepsKnownAlternatives) return null;
      apart.truncate(MOST_VALUES_JOINED);
    }
    if (!isWhole && !(this.keepsKnownAlternatives as boolean)) {
      this.noteRunOut();
      return null;
    }
    if (!isWhole && this.keepsKnownAlternatives) return apart.all;
    if (isWhole) {
      const keepsKnown = this.keepsKnownAlternatives;
      if (joined.all.length === 0) {
        if (!keepsKnown || held.length < 2) return apart.all;
        const stores = this.orderStores(literal, held);
        const values = stores !== null ? this.valuesAfterStores(literal, place, stores.all(), joined) : null;
        return values ?? apart.all;
      }
    }
    if (!isWhole) unreachable();
    const keepsKnown = this.keepsKnownAlternatives;
    const stores = this.orderStores(literal, held);
    if (stores !== null) return this.valuesAfterStores(literal, place, stores.all(), joined);
    if (stores === null && keepsKnown) return this.valuesOfStoresInAnyOrder(place, apart, joined);
    return closeOverItself(place, all.all);
  }

  findGetter(value: ExprId): FnId | null {
    const hir = this.inputs.hir;
    const parentOfExpr = this.inputs.bound.parentOfExpr(value);
    const kind = callSitesExprKind(hir, value);
    if (parentOfExpr.kind === ParentKind.Prop && kind !== null && kind.kind === ExprKindTag.Fn) {
      const id = parentOfExpr.value;
      const function_ = kind.value;
      if (hir.props[id].kind === PropKind.Getter) return function_;
    }
    return null;
  }

  payForStores(followed: usize): true | null {
    "use inline";
    const followed2 = followed <= 0xffffffff ? followed : 0xffffffff;
    if (this.storesLeft < followed2) return null;
    this.storesLeft -= followed2;
    return true;
  }

  /** What is known then is kept, and the other half is for who asks for it. */
  hasSpentHalf(): boolean {
    const hir = this.inputs.hir;
    const revisits = maxRevisitedExpressions(hir, this.writtenNames.part5);
    return (
      this.expressionsLeft < 0 + Math.trunc(mostExpressionsFollowed(hir) / 2) ||
      this.textsLeft < 0 + Math.trunc(MOST_TEXTS_MADE / 2) ||
      this.revisitsLeft < 0 + Math.trunc(revisits / 2)
    );
  }

  /** Follows `stored` where the property holds `values`. */
  valuesStored(place: Place, stored: ExprId, values: Pinned<Vec<Held>>): Pinned<Vec<Held>> | null {
    if (this.keepsKnownAlternatives && this.hasSpentHalf()) return null;
    if (this.payForStores(Math.max(values.length, 1)) === null) return null;
    const index = this.placesInProgress.length;
    this.enterPlace(place, values);
    const values2 = this.valuesOfAlternative(stored);
    this.leavePlace();
    this.metInProgress.forgetPlace(index);
    return values2;
  }

  /**
   * The stores by their place in the text, if each runs at most once and in that order for each time the literal is made.
   * What a file does itself it does once, also to an object that a function makes.
   */
  orderStores(literal: ExprId, held: Lasting<ExprId[]>): Pinned<Vec<ExprId>> | null {
    const hir = this.inputs.hir;
    const from = hir.exprs[literal].pos;
    const to = hir.exprs[literal].end;
    const holder = this.findHolderWithoutLoop(literal);
    const yes = pinned(new Vec<u32>());
    const no = pinned(new Vec<u32>());
    for (const item of held) {
      const pos = hir.exprs[item].pos;
      if (pos >= from && pos < to) yes.push(item);
      else no.push(item);
    }
    const isMadeByFile = holder !== null && holder.kind === ParentKind.File;
    let areInOne = no.all().every(x => {
      const holderWithoutLoop = this.findHolderWithoutLoop(x);
      return holderWithoutLoop !== null && holderWithoutLoop.kind === ParentKind.File;
    });
    if (!areInOne) {
      areInOne = !no.all().some(x => {
        const holderWithoutLoop = this.findHolderWithoutLoop(x);
        return holderWithoutLoop !== null && holderWithoutLoop.kind === ParentKind.File;
      });
    }
    let holds = !areInOne;
    if (!holds) {
      holds = !no.all().every(x => {
        const found = this.findHolderWithoutLoop(x);
        return found !== null && found.kind === ParentKind.File
          ? !isMadeByFile || hir.exprs[x].pos >= to
          : found !== null &&
              (found === null || holder === null ? found === null && holder === null : equalsParent(found, holder)) &&
              hir.exprs[x].pos >= to;
      });
    }
    if (holds) return null;
    sharedSortUnstableByKey(yes.all(), given => hir.exprs[given].pos, u32Cmp);
    sharedSortUnstableByKey(no.all(), given => hir.exprs[given].pos, u32Cmp);
    yes.add(no.all());
    return yes;
  }

  /** The function or the file that runs `e`, unless it may run it again and again. */
  findHolderWithoutLoop(e: ExprId): Parent | null {
    const { hir, bound } = this.inputs;
    const statementOfExpr = bound.statementOfExpr(e);
    if (statementOfExpr === null) return null;
    let statement: StmtId = statementOfExpr;
    for (;;) {
      if (isLoop(hir.stmts[statement].kind) || hir.stmts[statement].kind.kind === StmtKindTag.Labeled) return null;
      const holder = bound.parentOfStmt(statement);
      switch (holder.kind) {
        case ParentKind.Stmt:
          statement = holder.value;
          break;
        case ParentKind.Case: {
          const case_ = holder.value;
          statement = bound.caseStmt[case_];
          break;
        }
        case ParentKind.FnBody:
        case ParentKind.File:
          return holder;
        default:
          return null;
      }
    }
  }

  /** The variable of `literal`, and where it is first mentioned other than by `stores` or for another property. 0 if it may be read in front of them. */
  findFirstRead(literal: ExprId, place: Place, stores: Lasting<ExprId[]>): [SymbolId, u32] {
    const { hir, bound } = this.inputs;
    const parentOfExpr = bound.parentOfExpr(this.outermostCast(literal));
    if (parentOfExpr.kind !== ParentKind.VarInit) return ANYWHERE;
    const declaration = parentOfExpr.value;
    if (place.kind !== PlaceKind.Property) return ANYWHERE;
    const key = place.second;
    const pattern = hir.varDecls[declaration].pat;
    if (hir.pats[pattern].kind.kind !== PatKindTag.Ident) return ANYWHERE;
    const symbol = bound.declaredSymbol({ kind: DeclKind.Var, value: pattern });
    if (symbolIdIsNone(symbol) || !bound.isStableBinding(symbol) || this.isExported(symbol)) return ANYWHERE;
    const assignments = pinned(roomy<[u32, u32]>(stores.length));
    for (const stored of stores) {
      const parentOfExpr = bound.parentOfExpr(this.outermostCast(stored));
      if (parentOfExpr.kind === ParentKind.Expr) {
        const above = parentOfExpr.value;
        assignments.push([hir.exprs[above].pos, hir.exprs[above].end]);
      }
    }
    const kind = callSitesExprKind(hir, literal);
    let hasNoCode: boolean;
    done: {
      if (kind !== null && kind.kind === ExprKindTag.Object) {
        const properties = kind.value;
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        if (
          allFrom(from, end, i => {
            const it = propIdFrom(i);
            const kind = hir.props[it].kind;
            return kind === PropKind.Init || kind === PropKind.Shorthand;
          })
        ) {
          hasNoCode = true;
          break done;
        }
      }
      hasNoCode = false;
    }
    let first: u32 = 0xffffffff;
    for (const mention of this.mentionsOf(symbol).all()) {
      const place = hir.exprs[mention].pos;
      const behind = partitionPoint(assignments.room, 0, assignments.length, it => it[0] <= place);
      let holds: boolean = behind > 0;
      if (holds) {
        const assignment = assignments.room[behind - 1];
        holds = place >= assignment[0] && place < assignment[1];
      }
      if (holds || (hasNoCode && this.isForAnotherProperty(mention, key))) continue;
      if (this.isInHoistedFunction(mention)) return ANYWHERE;
      first = Math.min(first, place);
    }
    return [symbol, first];
  }

  /** `name.other`, and no call of it: what is called sees the whole object. */
  isForAnotherProperty(mention: ExprId, key: SemaAtom): boolean {
    const { hir, bound } = this.inputs;
    const mention2 = this.outermostCast(mention);
    const parentOfExpr = bound.parentOfExpr(mention2);
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const member = parentOfExpr.value;
    const kind = hir.exprs[member].kind;
    if (kind.kind !== ExprKindTag.Dot) return false;
    const obj = kind.obj;
    const exprId = fileInMemberKey(hir, member);
    const isOther = exprId !== null && exprId[1].kind === MemberKeyKind.Name && getValueOfMemberKey(exprId[1]) !== key;
    if (!(
      isOther &&
      fileInSkipTypeAssertions(hir, obj) === fileInSkipTypeAssertions(hir, mention2) &&
      this.findCallOfMember(this.outermostCast(member)) === null
    ))
      return false;
    const boundParentOfExpr = bound.parentOfExpr(this.outermostCast(member));
    return !(boundParentOfExpr.kind === ParentKind.Expr && hir.exprs[boundParentOfExpr.value].kind.kind === ExprKindTag.TaggedTemplate);
  }

  isInHoistedFunction(e: ExprId): boolean {
    const bound = this.inputs.bound;
    for (;;) {
      const statement = bound.statementOfExpr(e);
      if (statement === null) return true;
      let statement2: StmtId = statement;
      let function_: FnId;
      outer2: for (;;) {
        const parentOfStmt = bound.parentOfStmt(statement2);
        switch (parentOfStmt.kind) {
          case ParentKind.Stmt:
            statement2 = parentOfStmt.value;
            break;
          case ParentKind.Case: {
            const case_ = parentOfStmt.value;
            statement2 = bound.caseStmt[case_];
            break;
          }
          case ParentKind.FnBody:
            function_ = parentOfStmt.value;
            break outer2;
          case ParentKind.File:
            return false;
          default:
            return true;
        }
      }
      const owner = bound.fns[function_].owner;
      if (owner.kind === FnOwnerKind.Expr) e = owner.value;
      else return true;
    }
  }

  /** Whether the assignment of `stored` to a property of `symbol` runs whenever what is behind it does. */
  runsInListOf(literal: ExprId, stored: ExprId, symbol: SymbolId): u32 | null {
    const { hir, bound } = this.inputs;
    const parentOfExpr = bound.parentOfExpr(this.outermostCast(stored));
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const assignment = parentOfExpr.value;
    const kind = hir.exprs[assignment].kind;
    if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return null;
    const target = kind.target;
    const boundParentOfExpr = bound.parentOfExpr(assignment);
    if (boundParentOfExpr.kind !== ParentKind.Stmt) return null;
    const statement = boundParentOfExpr.value;
    const key = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, target));
    if (key === null) return null;
    const object = key[0];
    if (!equalsBinding(bound.binding(fileInSkipTypeAssertions(hir, object)), { kind: BindingTag.Symbol, value: symbol })) return null;
    const made = bound.statementOfExpr(literal);
    if (made === null) return null;
    return equalsParent(bound.parentOfStmt(statement), bound.parentOfStmt(made)) ? hir.exprs[assignment].pos : null;
  }

  /** What `test` of the statement `around` asks, and the truth that it is asked for. */
  findCondition(test: ExprId, around: StmtId): [Condition, boolean] {
    const { hir, bound } = this.inputs;
    const test2 = fileInSkipTypeAssertions(hir, test);
    let test3: ExprId = test2;
    let isTrue: boolean = true;
    for (;;) {
      const kind = hir.exprs[test3].kind;
      if (!(kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not)) break;
      test3 = fileInSkipTypeAssertions(hir, kind.operand);
      isTrue = !isTrue;
    }
    const kind = hir.exprs[test3].kind;
    const binding = bound.binding(test3);
    if (kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) {
      const symbol = binding.value;
      if (bound.bindingKind(symbol) === BindingKind.Const) return [{ kind: ConditionKind.Constant, value: symbol }, isTrue];
    }
    const key = fileInMemberKey(hir, test3);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const environment = key[0];
      const name = getValueOfMemberKey(key[1]);
      const environment2 = followSettledBindings(hir, bound, fileInSkipTypeAssertions(hir, environment));
      const exprId = fileInMemberKey(hir, environment2);
      const isEnvironment =
        exprId !== null &&
        exprId[1].kind === MemberKeyKind.Name &&
        getValueOfMemberKey(exprId[1]) === env &&
        isProcess(hir, bound, exprId[0], [globalThis, global]);
      const members = this.writtenNames.members(hir, bound);
      const families = members.families.get({ kind: MemberNameKind.Public, value: name });
      const all: Lasting<Pinned<Vec<u32 | null>>[]> = families !== null ? [families] : [];
      let found: boolean = false;
      outer: for (const part of all) {
        for (const item of part.all()) {
          const k: MemberName = { kind: MemberNameKind.Public, value: name };
          const x = members.byName.lookUp([k, item]);
          if (x !== undefined && x.stores.length !== 0) {
            found = true;
            break outer;
          }
        }
      }
      if (isEnvironment && !found) return [{ kind: ConditionKind.Environment, value: name }, isTrue];
    }
    return [{ kind: ConditionKind.Test, value: around }, isTrue];
  }

  /** The conditions under which the value `stored` is stored, and whether it surely is under them. */
  findAssumptions(stored: ExprId): [Pinned<Vec<[Condition, boolean]>>, boolean] {
    const { hir, bound } = this.inputs;
    const assumptions = pinned(new Vec<[Condition, boolean]>(64));
    const parentOfExpr = bound.parentOfExpr(this.outermostCast(stored));
    let holds: boolean = false;
    if (parentOfExpr.kind === ParentKind.Expr) {
      const assignment = parentOfExpr.value;
      const kind = hir.exprs[assignment].kind;
      if (kind.kind === ExprKindTag.Assign && kind.op === 255 && bound.parentOfExpr(assignment).kind === ParentKind.Stmt) holds = true;
    }
    let isCertain2 = holds;
    const statement = bound.statementOfExpr(stored);
    if (statement === null) return [assumptions, false];
    let statement2: StmtId = statement;
    const kind = hir.stmts[statement2].kind;
    isCertain2 &&= kind.kind === StmtKindTag.Expr;
    for (;;) {
      const parentOfStmt = bound.parentOfStmt(statement2);
      let above: StmtId;
      if (parentOfStmt.kind === ParentKind.Stmt) {
        above = parentOfStmt.value;
      } else if (parentOfStmt.kind === ParentKind.Case) {
        const case_ = parentOfStmt.value;
        above = bound.caseStmt[case_];
      } else {
        return [assumptions, isCertain2];
      }
      const kind = hir.stmts[above].kind;
      if (kind.kind === StmtKindTag.If && (statement2 === kind.yes || statement2 === kind.no)) {
        const { test, yes } = kind;
        const [condition, truth] = this.findCondition(test, above);
        const all: Lasting<[Condition, boolean][]> = [[condition, truth === (statement2 === yes)]];
        const assumed = pinned(vecOf(all));
        const more = mayHoldTogether(assumptions, assumed);
        isCertain2 &&= more;
        addAssumptions(assumptions, assumed);
      } else {
        if (kind.kind !== StmtKindTag.Block) isCertain2 = false;
      }
      statement2 = above;
    }
  }

  /** Returns true if the assignment of `stored` stores to a member of the variable `symbol`. */
  storesToMemberOf(stored: ExprId, symbol: SymbolId): boolean {
    const { hir, bound } = this.inputs;
    const parentOfExpr = bound.parentOfExpr(this.outermostCast(stored));
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const assignment = parentOfExpr.value;
    const kind = hir.exprs[assignment].kind;
    if (kind.kind !== ExprKindTag.Assign) return false;
    const target = kind.target;
    if (!symbolIdIsSome(symbol)) return false;
    const key = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, target));
    return key !== null && equalsBinding(bound.binding(fileInSkipTypeAssertions(hir, key[0])), { kind: BindingTag.Symbol, value: symbol });
  }

  /** Values that only contradicting conditions can bring together are left out. */
  valuesAfterStores(
    literal: ExprId,
    place: Place,
    stores: Lasting<ExprId[]>,
    joined: Pinned<HashSet<ExprId, typeof OfExprId>>,
  ): Pinned<Vec<Held>> | null {
    let values: Pinned<Distinct<Held>> = Distinct.new();
    let current: Pinned<Distinct<[Held, Pinned<Vec<[Condition, boolean]>>]>> = Distinct.new_2();
    let written: Pinned<Vec<Held>> | null = null;
    const [symbol, firstRead]: [SymbolId, u32] = this.findFirstRead(literal, place, stores);
    for (const stored of stores) {
      if (this.isDead(stored)) continue;
      let assumptions: Pinned<Vec<[Condition, boolean]>>;
      let isCertain2: boolean;
      if (this.keepsKnownAlternatives) {
        const assumptions2 = this.findAssumptions(stored);
        assumptions = assumptions2[0];
        isCertain2 = assumptions2[1];
      } else {
        assumptions = new Vec<[Condition, boolean]>(64);
        isCertain2 = false;
      }
      const made = pinned(new Vec<[Held, Pinned<Vec<[Condition, boolean]>>]>());
      let isFollowed: boolean = true;
      if (joined.has(stored) && current.all.length <= MOST_VALUES_JOINED) {
        const groups = pinned(new Vec<[Pinned<Vec<[Condition, boolean]>>, Pinned<Vec<Held>>]>());
        for (const item of current.all.all()) {
          if (!mayHoldTogether(item[1], assumptions)) continue;
          const [held, assumed] = item;
          const conditions = groups.all();
          let found: One<[Pinned<Vec<[Condition, boolean]>>, Pinned<Vec<Held>>]> | null = null as One<
            [Pinned<Vec<[Condition, boolean]>>, Pinned<Vec<Held>>]
          > | null;
          for (let i = 0; i < conditions.length; i++) {
            if (isSameList(conditions[i][0].all(), assumed.all(), (x, y) => equalsCondition(x[0], y[0]) && x[1] === y[1])) {
              found = oneOf(conditions, i);
              break;
            }
          }
          if (found !== null) {
            const values = found[0][1];
            values.push(cloneHeld(held));
          } else {
            groups.push([assumed.clone(), vecOf([cloneHeld(held)])]);
          }
        }
        if (current.all.length === 0) groups.push([new Vec<[Condition, boolean]>(64), new Vec<Held>()]);
        const conditions = groups.all();
        for (const [assumed, values] of conditions) {
          const values2 = this.valuesStored(place, stored, values);
          if (values2 === null) {
            isFollowed = false;
            break;
          }
          addAssumptions(assumed, assumptions);
          for (const item of values2.all()) made.push([item, assumed.clone()]);
        }
      } else {
        const finish = joined.has(stored);
        let values: Pinned<Vec<Held>> | null;
        if (!finish) {
          values = this.valuesOfAlternative(stored);
        } else if (finish && this.keepsKnownAlternatives) {
          const helds2: Pinned<Vec<Held>> | null = written !== null ? vecOf(written.all().map(x => cloneHeld(x))) : null;
          values = this.valuesStored(place, stored, helds2 ?? pinned(new Vec<Held>()));
        } else {
          values = null;
        }
        if (values !== null) {
          for (const item of values.all()) made.push([item, assumptions.clone()]);
        } else {
          isFollowed = false;
        }
      }
      if (!isFollowed) {
        if (joined.all.length === 0) return null;
        if (this.keepsKnownAlternatives) break;
        this.noteRunOut();
        return null;
      }
      const replaces = this.runsInListOf(literal, stored, symbol);
      const isBeforeReads = this.inputs.hir.exprs[stored].pos < firstRead;
      if (made.length !== 0 && replaces !== null && replaces < firstRead) {
        const next = pinned(Distinct.new_2<[Held, Pinned<Vec<[Condition, boolean]>>]>());
        values = Distinct.new();
        current = next;
        written = null;
      } else if (
        made.length !== 0 &&
        isCertain2 &&
        isBeforeReads &&
        current.all.length <= MOST_VALUES_JOINED &&
        this.storesToMemberOf(stored, symbol)
      ) {
        // What was held before is held on where the conditions do not hold.
        values = Distinct.new();
        const old = current;
        current = Distinct.new_2();
        const helds = old.all.all();
        for (const [held, assumed] of helds) {
          if (mayHoldTogether(assumed, assumptions)) {
            let left = assumptions.all();
            let found: [Condition, boolean] | null = null;
            for (;;) {
              const left2 = left;
              if (left2.length === 0) break;
              left = subarray(left2, 1);
              const item = left2[0];
              if (!!assumed.all().some(other => equalsCondition(other[0], item[0]) && other[1] === item[1])) continue;
              found = item;
              break;
            }
            const condition = found;
            let condition2: [Condition, boolean] | null = null;
            for (;;) {
              const left2 = left;
              if (left2.length === 0) break;
              left = subarray(left2, 1);
              const item = left2[0];
              if (!!assumed.all().some(other => equalsCondition(other[0], item[0]) && other[1] === item[1])) continue;
              condition2 = item;
              break;
            }
            const condition3 = condition2;
            if (condition === null) continue;
            if (condition !== null && condition3 === null) {
              const [condition2, truth] = condition;
              assumed.push([condition2, !truth]);
            }
          }
          add(values, cloneHeld(held));
          current.add_2([held, assumed]);
        }
      }
      if (written === null) {
        const helds = made.all();
        const vec = pinned(new Vec<Held>());
        vec.reserve(helds.length);
        for (const held of helds) vec.push(cloneHeld(held[0]));
        written = vec;
      }
      const helds = made.all();
      for (const [held, assumed] of helds) {
        add(values, cloneHeld(held));
        current.add_2([held, assumed]);
      }
    }
    return values.all;
  }

  /** Each store is followed for each new value. */
  valuesOfStoresInAnyOrder(
    place: Place,
    all: Pinned<Distinct<Held>>,
    joined: Pinned<HashSet<ExprId, typeof OfExprId>>,
  ): Pinned<Vec<Held>> | null {
    const iterator: Pinned<Iter<ExprId>> = new Iter<ExprId>(joined.all.all(), 0);
    const stores = pinned(new Vec<u32>());
    for (let next: ExprId | null = iterator.next(); next !== null; next = iterator.next()) stores.push(next);
    sharedSortUnstable<ExprId>(stores.all(), u32Cmp);
    let firstNew: usize = 0;
    while (firstNew < all.all.length && all.all.length <= MOST_VALUES_JOINED) {
      const new_ = pinned(vecOf(subarray(all.all.room, firstNew, all.all.length).map(x => cloneHeld(x))));
      firstNew = all.all.length;
      for (const stored of stores.all()) {
        const values = this.valuesStored(place, stored, vecOf(new_.all().map(x => cloneHeld(x))));
        if (values === null) return all.all;
        for (const value of values.all()) add(all, value);
      }
    }
    return all.all;
  }

  /**
   * `{ ...defaults, ...options }`: what can be followed is kept.
   * An object may be spread into itself: `options = { ...options, ...more }`. Each literal is looked at once, and so is each name that is spread.
   */
  readPropertyBesideSpreads(pending: Pinned<Vec<ExprId>>, keys: Lasting<Pinned<Buf>[]>): Pinned<Vec<Held>> | null {
    const { hir, bound, atoms } = this.inputs;
    const values = pinned(Distinct.new<Held>());
    const all = pending.all();
    const set = pinned(HashSet.default2<ExprId, typeof OfExprId>(OfExprId));
    for (const value of all) set.insert(value);
    const names = pinned(HashSet.default2<SymbolId, typeof OfSymbolId>(OfSymbolId));
    while (pending.length > 0) {
      const literal = pending.pop();
      const kind = callSitesExprKind(hir, literal);
      if (kind === null) return null;
      if (kind.kind !== ExprKindTag.Object) continue;
      const properties = kind.value;
      const from = properties.start;
      const end = (properties.start + properties.len) >>> 0;
      for (let i = from; i < end; i++) {
        const id = propIdFrom(i);
        const property = hir.props[id];
        const kind = property.kind;
        const propertyKey = fileInRuntimePropertyKey(hir, id);
        let isAskedFor: boolean;
        if (kind === PropKind.Spread) {
          const spread = fileInSkipTypeAssertions(hir, property.value);
          const spreadExprKind = callSitesExprKind(hir, spread);
          const binding = bound.binding(spread);
          if (spreadExprKind !== null && spreadExprKind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) {
            const name = binding.value;
            if (!names.insert(name)) continue;
          }
          isAskedFor = false;
        } else {
          done2: {
            if ((kind === PropKind.Init || kind === PropKind.Shorthand) && propertyKey.kind === PropKeyKind.Name) {
              const name = propertyKey.value;
              if (
                keys.some(x => {
                  const bytes = atoms.bytes(name);
                  return isSame(x.bytes(), bytes);
                })
              ) {
                isAskedFor = true;
                break done2;
              }
            }
            continue;
          }
        }
        const valuesOfAlternative = this.valuesOfAlternative(property.value);
        if (valuesOfAlternative === null) return null;
        for (const held of valuesOfAlternative.all()) {
          if (isAskedFor) {
            add(values, held);
          } else if (held.kind === HeldKind.Object) {
            const spread = held.value;
            if (set.insert(spread)) pending.push(spread);
          }
        }
      }
    }
    return values.all;
  }

  /** `Object.assign({}, defaults, options)` returns an object that has what any of them has. */
  valuesOfAssignedObjects(call: Call): Pinned<Vec<Held>> | null {
    const { hir, bound, atoms } = this.inputs;
    if (!this.followsFields || !this.keepsKnownAlternatives) return null;
    const key = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, call.callee));
    if (key === null) return null;
    if (key[1].kind !== MemberKeyKind.Name) return null;
    const holder = key[0];
    const name = getValueOfMemberKey(key[1]);
    const holder2 = fileInSkipTypeAssertions(hir, holder);
    if (!isFreeName(hir, bound, holder2, [KNOWN_Object])) return null;
    const written = atoms.bytes(name);
    if (this.isFollowingPassed && (name === freeze || isText(written, "seal") || isText(written, "preventExtensions"))) {
      const [from, to]: [usize, usize] = call.args.range();
      const range = call.args.range();
      const ids = hir.ids;
      const [rangeFrom, rangeTo] = range;
      if (rangeFrom >= rangeTo) return null;
      return this.valuesOfAlternative(exprIdFrom(ids[rangeFrom]));
    }
    if (!isText(written, "assign")) return null;
    const values = pinned(Distinct.new<Held>());
    const range = call.args.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const argument = exprIdFrom(all[i]);
      const held = this.valuesOfAlternative(argument);
      if (held === null) return null;
      for (const item of held.all()) {
        if (item.kind !== HeldKind.Object) continue;
        add(values, item);
      }
    }
    return values.all.length !== 0 ? values.all : null;
  }

  findRequiredModule(call: ExprId): SemaAtom | null {
    const { hir, bound, decisions } = this.inputs;
    const siteKind = callSiteKind(hir, bound, call);
    if (siteKind === null) return null;
    if (!(
      siteKind.kind === ImportSiteKindTag.Require ||
      siteKind.kind === ImportSiteKindTag.ImportMetaRequire ||
      siteKind.kind === ImportSiteKindTag.GetBuiltinModule
    ))
      return null;
    if (callSiteArguments(hir, bound, call) === null) return null;
    const siteArguments = callSiteArguments(hir, bound, call);
    if (siteArguments === null) return null;
    const range = siteArguments.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    if (rangeFrom >= to) return null;
    const name = exprIdFrom(ids[rangeFrom]);
    const constant = decisions.constant(hir, name);
    if (
      (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String) ||
      (constant.kind === FoldedValueKind.ConstantOutsideDeadZone && constant.value.kind === ConstantKind.String)
    ) {
      const name = getValueOfConstant(getValueOfFoldedValue(constant));
      return name;
    }
    return null;
  }

  valuesOfCall(e: ExprId, call: Call): Pinned<Vec<Held>> | null {
    const hir = this.inputs.hir;
    if (this.plainCalls.has(e)) return this.valuesReturnedByCallee(call);
    const left = this.expressionsLeft;
    const listingOfObject = this.findListingOfObject(call);
    if (listingOfObject !== null) {
      const [table, listing] = listingOfObject;
      return this.valuesOfListing(table, listing);
    }
    if (call.chain !== Chain.No) return null;
    const module = this.findRequiredModule(e);
    if (module !== null) {
      const processModule = isProcessModule(module);
      return vecOf<Held>([
        processModule
          ? { kind: HeldKind.Process }
          : !processModule && this.isOsModule(module)
            ? { kind: HeldKind.Os }
            : { kind: HeldKind.Data, specifier: module, path: new Buf(), isNamespace: false },
      ]);
    }
    const nameAskedOfResolver = this.findNameAskedOfResolver(e);
    if (nameAskedOfResolver !== null) {
      const [name, form] = nameAskedOfResolver;
      return this.valuesAnsweredByResolver(e, name, form);
    }
    const values = this.valuesOfWalk(call);
    if (values !== null) return values;
    const values2 = this.valuesOfAssignedObjects(call);
    if (values2 !== null) return values2;
    const callee = fileInSkipTypeAssertions(hir, call.callee);
    const values3 = this.valuesOfConversion(callee, call.args);
    if (values3 !== null) return values3;
    const values4 = this.valuesOfMethodOfText(callee, call.args);
    if (values4 !== null) return values4;
    const values5 = followerValuesOfEntryOfMapWrittenHere(this, callee, call);
    if (values5 !== null) return values5;
    const values6 = this.valuesOfMapMethod(callee, call.args);
    if (values6 !== null) return values6;
    const key = fileInMemberKey(hir, callee);
    if (key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === parse) {
      const values = this.valuesOfNewUrl(call);
      if (values !== null) return values;
    }
    const boundPathFunction = this.findBoundPathFunction(callee);
    if (boundPathFunction !== null) {
      const [isJoin, passed] = boundPathFunction;
      const range = passed.range();
      const all = hir.ids;
      const [from, to] = range;
      const from2 = from + 1;
      const callRange = call.args.range();
      const ids = hir.ids;
      const [callRangeFrom, callRangeTo] = callRange;
      const parts = pinned(new Vec<PartOfPath>());
      for (let i = from2; i < to; i++) parts.push({ kind: PartOfPathKind.Written, value: exprIdFrom(all[i]) });
      for (let i = callRangeFrom; i < callRangeTo; i++) parts.push({ kind: PartOfPathKind.Written, value: exprIdFrom(ids[i]) });
      return this.joinPartsBelowFolder(parts, isJoin);
    }
    const function_ = this.findPathJoiningFunction(callee);
    if (function_ !== null) {
      const takesOnePath = function_ !== join && function_ !== resolve;
      if (takesOnePath && call.args.len !== 1) return null;
      const isJoin = function_ !== resolve;
      const belowFolder = this.valuesOfPathBelowFolder(call.args, isJoin);
      if (belowFolder === null && this.followsKey) return this.valuesOfPathBelowSomeFolder(call.args);
      return belowFolder;
    }
    const values7 = this.valuesOfPathMadeOfParts(callee, call.args);
    if (values7 !== null) return values7;
    const values8 = this.valuesOfPathConverted(callee, call.args);
    if (values8 !== null) return values8;
    const path = this.findShortenedPath(callee, call.args);
    if (path !== null) return this.valuesOfPathBelow(path, [Buf.ofText("..")]);
    const exprId = fileInMemberKey(hir, callee);
    if (exprId !== null && exprId[1].kind === MemberKeyKind.Name && getValueOfMemberKey(exprId[1]) === join) {
      const lists = this.valuesOf(exprId[0]);
      if (lists !== null) {
        if (lists.all().every(x => x.kind === HeldKind.List)) return this.valuesOfJoinedLists(lists, call.args);
      }
    }
    const kind = callSitesExprKind(hir, callee);
    const isName = kind !== null && kind.kind === ExprKindTag.Ident;
    if (this.hasRevisited && isName && left !== 0 && this.expressionsLeft === left) this.plainCalls.insert(e);
    return this.valuesReturnedByCallee(call);
  }

  valuesReturnedByCallee(call: Call): Pinned<Vec<Held>> | null {
    const callee = fileInSkipTypeAssertions(this.inputs.hir, call.callee);
    const callees = this.valuesOf(callee);
    if (callees === null) return this.guessOwnFolder(call);
    const values = pinned(Distinct.new<Held>());
    for (const callee of callees.all()) {
      let returned: Pinned<Vec<Held>>;
      if (callee.kind === HeldKind.Function) {
        const function_ = callee.value;
        const valuesReturnedBy = this.valuesReturnedBy(function_, call.args);
        if (valuesReturnedBy === null) return null;
        returned = valuesReturnedBy;
      } else if (callee.kind === HeldKind.FunctionOfOs) {
        const name = callee.value;
        const valuesReturnedByFunctionOfOs = this.valuesReturnedByFunctionOfOs(name);
        if (valuesReturnedByFunctionOfOs === null) return null;
        returned = valuesReturnedByFunctionOfOs;
      } else {
        return this.guessOwnFolder(call);
      }
      for (const value of returned.all()) add(values, value);
    }
    return values.all;
  }

  /** `path.join.bind(path, a)`: whether it joins, and what is bound. */
  findBoundPathFunction(callee: ExprId): [boolean, IdList<ExprId>] | null {
    const { hir, bound, atoms } = this.inputs;
    if (!this.needsNoContentsProof()) return null;
    const kind = callSitesExprKind(hir, followSettledBindings(hir, bound, callee));
    if (kind === null) return null;
    if (kind.kind !== ExprKindTag.Call) return null;
    const call = kind.value;
    const maker = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const key = fileInMemberKey(hir, maker);
    if (key === null) return null;
    if (key[1].kind !== MemberKeyKind.Name) return null;
    const function_ = key[0];
    const method = getValueOfMemberKey(key[1]);
    if (!isText(atoms.bytes(method), "bind")) return null;
    const function_2 = this.findPathJoiningFunction(fileInSkipTypeAssertions(hir, function_));
    if (function_2 === null) return null;
    const range = hir.calls[call].args.range();
    const ids = hir.ids;
    const [from, to] = range;
    return !anyFrom(from, to, i => {
      const it = exprIdFrom(ids[i]);
      const kind = callSitesExprKind(hir, it);
      return kind !== null && kind.kind === ExprKindTag.Spread;
    })
      ? [function_2 !== resolve, hir.calls[call].args]
      : null;
  }

  /** `path.dirname(a)`, and `path.format({ dir: a, base: b })`. */
  valuesOfPathMadeOfParts(callee: ExprId, args: IdList<ExprId>): Pinned<Vec<Held>> | null {
    const { hir, atoms } = this.inputs;
    const function_ = this.findExportOfPath(callee);
    if (function_ === null) return null;
    if (args.len === 2 && isText(atoms.bytes(function_), "relative")) {
      // A path from the working directory leads to the same file.
      const from = followSettledBindings(hir, this.inputs.bound, fileInIdAt(hir, args, 0));
      if (this.needsNoContentsProof() && this.namesWorkingDirectory(from)) return this.valuesOf(fileInIdAt(hir, args, 1));
      return null;
    }
    if ((args.len as usize) !== 1) return null;
    const only = fileInSkipTypeAssertions(hir, fileInIdAt(hir, args, 0));
    const bytes = atoms.bytes(function_);
    if (isText(bytes, "dirname")) return this.valuesOfPathBelow(only, [Buf.ofText("..")]);
    if (isText(bytes, "format")) {
      const kind = callSitesExprKind(hir, only);
      if (kind === null) return null;
      if (kind.kind !== ExprKindTag.Object) return null;
      const properties = kind.value;
      let folder: ExprId | null = null;
      let base: ExprId | null = null;
      const from = properties.start;
      const end = (properties.start + properties.len) >>> 0;
      for (let i = from; i < end; i++) {
        const id = propIdFrom(i);
        const property = hir.props[id];
        const kind = property.kind;
        const propertyKey = fileInRuntimePropertyKey(hir, id);
        if ((kind === PropKind.Init || kind === PropKind.Shorthand) && propertyKey.kind === PropKeyKind.Name) {
          const name = propertyKey.value;
          const bytes = atoms.bytes(name);
          if (isText(bytes, "dir")) folder = property.value;
          else if (isText(bytes, "base")) base = property.value;
          else return null;
        } else {
          return null;
        }
      }
      if (!(folder !== null && base !== null)) return null;
      const names = pinned(new Vec<Pinned<Buf>>());
      const valuesOf = this.valuesOf(base);
      if (valuesOf === null) return null;
      for (const held of valuesOf.all()) {
        if (held.kind === HeldKind.Text && held.value.end === null && !held.value.startsAtOwnDirectory) {
          const text = held.value;
          names.push(text.start);
        } else {
          return null;
        }
      }
      if (this.payFor(names.length) === null) return null;
      return this.valuesOfPathBelow(folder, names.all());
    }
    return null;
  }

  /** `Bun.resolveSync("./a", folder)` and `Buffer.from(a)`. */
  valuesOfPathConverted(callee: ExprId, args: IdList<ExprId>): Pinned<Vec<Held>> | null {
    const { hir, bound, atoms } = this.inputs;
    if (!this.followsAssignments() || this.folder !== Folder.OfFile) return null;
    const nameResolvedAtRunTime = findNameResolvedAtRunTime(this.inputs, callee, args);
    if (nameResolvedAtRunTime !== null) {
      const [name, folder] = nameResolvedAtRunTime;
      const names = this.valuesOf(name);
      if (names === null) return null;
      names.retain(it => {
        if (it.kind === HeldKind.Text) {
          const text = it.value;
          if (startsWithText(text.start.bytes(), "./") || startsWithText(text.start.bytes(), "../")) return true;
        }
        return false;
      });
      if (names.length === 0) return null;
      const parts = pinned(
        vecOf<PartOfPath>([
          { kind: PartOfPathKind.Written, value: folder },
          { kind: PartOfPathKind.Held, value: names },
        ]),
      );
      return this.joinPartsBelowFolder(parts, true);
    }
    const key = fileInMemberKey(hir, callee);
    if (key === null) return null;
    if (key[1].kind !== MemberKeyKind.Name) return null;
    const buffer = key[0];
    const method = getValueOfMemberKey(key[1]);
    const makesBuffer =
      args.len === 1 &&
      isText(atoms.bytes(method), "from") &&
      isFreeName(hir, bound, fileInSkipTypeAssertions(hir, buffer), [atoms.intern(letters("Buffer"))]);
    if (!makesBuffer) return null;
    const texts = this.valuesOf(fileInIdAt(hir, args, 0));
    if (texts === null) return null;
    texts.retain(it => {
      if (it.kind === HeldKind.Text) {
        const text = it.value;
        if (text.startsAtOwnDirectory) return true;
      }
      return false;
    });
    return texts.length !== 0 ? texts : null;
  }

  /** `a` in `a.split("/").slice(0, -1).join("/")`. */
  findShortenedPath(callee: ExprId, args: IdList<ExprId>): ExprId | null {
    const { hir, decisions, atoms } = this.inputs;
    if (!this.needsNoContentsProof()) return null;
    const f = (callee: ExprId, method: Bytes): ExprId | null => {
      const callee2 = fileInSkipTypeAssertions(hir, callee);
      const key = fileInMemberKey(hir, callee2);
      if (key === null) return null;
      if (key[1].kind !== MemberKeyKind.Name) return null;
      const object = key[0];
      const name = getValueOfMemberKey(key[1]);
      const object2 = fileInSkipTypeAssertions(hir, object);
      return isSame(atoms.bytes(name), method) ? object2 : null;
    };
    const exprId = f(callee, letters("join"));
    if (exprId === null) return null;
    let holds: boolean = (args.len as usize) === 1;
    if (holds) {
      holds = this.namesPathSeparator(fileInIdAt(hir, args, 0));
      if (!holds) {
        const constant = decisions.constant(hir, fileInIdAt(hir, args, 0));
        const constant2 =
          constant.kind === FoldedValueKind.Constant || constant.kind === FoldedValueKind.ConstantOutsideDeadZone ? constant.value : null;
        if (constant2 !== null && constant2.kind === ConstantKind.String && isText(atoms.bytes(constant2.value), "/")) holds = true;
        else holds = false;
      }
    }
    const exprId2 = holds ? exprId : null;
    if (exprId2 === null) return null;
    const f2 = (e: ExprId): Call | null => {
      const kind = callSitesExprKind(hir, e);
      if (kind === null) return null;
      if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        return hir.calls[call];
      }
      return null;
    };
    const cut = f2(exprId2);
    if (cut === null) return null;
    let cutHolds = cut.args.len === 2;
    if (cutHolds) {
      const constant = decisions.constant(hir, fileInIdAt(hir, cut.args, 0));
      const constant2 =
        constant.kind === FoldedValueKind.Constant || constant.kind === FoldedValueKind.ConstantOutsideDeadZone ? constant.value : null;
      cutHolds = constant2 !== null && equalsConstant(constant2, { kind: ConstantKind.Number, value: 0 });
    }
    let isOne = cutHolds;
    if (isOne) {
      const constant = decisions.constant(hir, fileInIdAt(hir, cut.args, 1));
      const constant2 =
        constant.kind === FoldedValueKind.Constant || constant.kind === FoldedValueKind.ConstantOutsideDeadZone ? constant.value : null;
      isOne = constant2 !== null && equalsConstant(constant2, { kind: ConstantKind.Number, value: -1 });
    }
    const f3 = (callee: ExprId, method: Bytes): ExprId | null => {
      const callee2 = fileInSkipTypeAssertions(hir, callee);
      const key = fileInMemberKey(hir, callee2);
      if (key === null) return null;
      if (key[1].kind !== MemberKeyKind.Name) return null;
      const object = key[0];
      const name = getValueOfMemberKey(key[1]);
      const object2 = fileInSkipTypeAssertions(hir, object);
      return isSame(atoms.bytes(name), method) ? object2 : null;
    };
    const f33 = f3(cut.callee, letters("slice"));
    if (!(f33 !== null && isOne)) return null;
    const f4 = (e: ExprId): Call | null => {
      const kind = callSitesExprKind(hir, e);
      if (kind === null) return null;
      if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        return hir.calls[call];
      }
      return null;
    };
    const parts = f4(f33);
    if (parts === null) return null;
    const f5 = (callee: ExprId, method: Bytes): ExprId | null => {
      const callee2 = fileInSkipTypeAssertions(hir, callee);
      const key = fileInMemberKey(hir, callee2);
      if (key === null) return null;
      if (key[1].kind !== MemberKeyKind.Name) return null;
      const object = key[0];
      const name = getValueOfMemberKey(key[1]);
      const object2 = fileInSkipTypeAssertions(hir, object);
      return isSame(atoms.bytes(name), method) ? object2 : null;
    };
    const f52 = f5(parts.callee, letters("split"));
    if (f52 !== null) {
      const args = parts.args;
      let holds: boolean = (args.len as usize) === 1;
      if (holds) {
        holds = this.namesPathSeparator(fileInIdAt(hir, args, 0));
        if (!holds) {
          const constant = decisions.constant(hir, fileInIdAt(hir, args, 0));
          const constant2 =
            constant.kind === FoldedValueKind.Constant || constant.kind === FoldedValueKind.ConstantOutsideDeadZone ? constant.value : null;
          if (constant2 !== null && constant2.kind === ConstantKind.String && isText(atoms.bytes(constant2.value), "/")) holds = true;
          else holds = false;
        }
      }
      return holds ? f52 : null;
    }
    return null;
  }

  /** `path.parse(a).dir`. */
  valuesOfPartOfParsedPath(object: ExprId, key: MemberKey): Pinned<Vec<Held>> | null {
    const { hir, atoms } = this.inputs;
    const kind = callSitesExprKind(hir, fileInSkipTypeAssertions(hir, object));
    if (kind === null) return null;
    if (kind.kind !== ExprKindTag.Call) return null;
    const call = kind.value;
    if (key.kind !== MemberKeyKind.Name) return null;
    const call2 = hir.calls[call];
    const key2 = key.value;
    const callee = fileInSkipTypeAssertions(hir, call2.callee);
    let parses: boolean = call2.args.len === 1 && isText(atoms.bytes(key2), "dir");
    if (parses) {
      const exportOfPath = this.findExportOfPath(callee);
      if (exportOfPath === null) return null;
      parses = isText(atoms.bytes(exportOfPath), "parse");
    }
    if (parses) return this.valuesOfPathBelow(fileInIdAt(hir, call2.args, 0), [Buf.ofText("..")]);
    return null;
  }

  /** The whole paths of `folder` from the own folder, and what `path.resolve(folder, name)` is for each of `names`. */
  valuesOfPathBelow(folder: ExprId, names: Lasting<Pinned<Buf>[]>): Pinned<Vec<Held>> | null {
    const skipsUnknownFolders = this.needsNoContentsProof();
    const ownFile = this.findOwnFile(folder);
    let folders: Pinned<Vec<Held>>;
    if (ownFile !== null) {
      folders = vecOf([{ kind: HeldKind.Text, value: ownFile }]);
    } else {
      const valuesOf = this.valuesOf(folder);
      if (valuesOf === null) return null;
      folders = valuesOf;
    }
    const values = pinned(Distinct.new<Held>());
    for (const held of folders.all()) {
      let fromOwnFolder: Pinned<Text> | null;
      if (held.kind === HeldKind.Text && held.value.startsAtOwnDirectory && !held.value.isFileUrl) {
        // The file that is found lies in the folder that is asked for.
        fromOwnFolder = held.value;
      } else if (held.kind === HeldKind.Resolved && startsWithText(held.first.start.bytes(), "./")) {
        fromOwnFolder = held.first;
      } else {
        fromOwnFolder = null;
      }
      if (!(fromOwnFolder !== null && fromOwnFolder.end === null)) {
        if (skipsUnknownFolders) continue;
        return null;
      }
      const start = stripPrefix(fromOwnFolder.start.bytes(), ".") ?? fromOwnFolder.start.bytes();
      for (const name of names) {
        const path = pinned(PathBelowFolder.default());
        if (path.push(stripPrefix(start, "/") ?? start, true) === null) return null;
        if (path.push(name.bytes(), true) === null) return null;
        const written = pinned(path.write(new PathEnd(true, false)));
        const start2 = pinned(concat(letters("."), written.bytes()));
        const base = pinned(Text.whole(start2.bytes()));
        const below = pinned(new Text(base.start.moved(), base.end, /* startsAtOwnDirectory */ true, base.isFileUrl));
        add(values, { kind: HeldKind.Text, value: below });
      }
    }
    return values.all.length !== 0 ? values.all : null;
  }

  /** An unknown function whose only argument is the URL of this file usually returns its folder. */
  guessOwnFolder(call: Call): Pinned<Vec<Held>> | null {
    const hir = this.inputs.hir;
    if (!this.trustsImportMeta || !this.keepsKnownAlternatives || call.args.len !== 1) return null;
    const callee = fileInSkipTypeAssertions(hir, call.callee);
    const isOfPathOrUrl = this.findExportOfPath(callee) !== null || this.findExportOf(callee, VALUES_OF_CONVERSION_TABLE) !== null;
    if (isOfPathOrUrl) return null;
    const argument = fileInSkipTypeAssertions(hir, fileInIdAt(hir, call.args, 0));
    const kind = callSitesExprKind(hir, argument);
    const namesOwnFile =
      (kind !== null && kind.kind === ExprKindTag.ImportMeta) || this.namesOwnUrl(argument) || this.findOwnFile(argument) !== null;
    if (namesOwnFile && this.folder === Folder.OfFile) {
      const base = pinned(Text.whole(letters(".")));
      return vecOf<Held>([
        { kind: HeldKind.Text, value: new Text(base.start.moved(), base.end, /* startsAtOwnDirectory */ true, base.isFileUrl) },
      ]);
    }
    return null;
  }

  findNameAskedOfResolver(call: ExprId): [ExprId, ResolvedForm] | null {
    const { hir, bound, atoms } = this.inputs;
    const siteKind = callSiteKind(hir, bound, call);
    if (siteKind === null) return null;
    let form: ResolvedForm;
    if (siteKind.kind === ImportSiteKindTag.RequireResolve) form = ResolvedForm.Path;
    else if (siteKind.kind === ImportSiteKindTag.ImportMetaResolve) form = ResolvedForm.Url;
    else return null;
    const arguments_ = callSiteArguments(hir, bound, call);
    if (arguments_ === null) return null;
    let mayAskFromOwnFile = arguments_.len === 1;
    if (!mayAskFromOwnFile) {
      let holds: boolean = (form as ResolvedForm) === ResolvedForm.Path;
      if (holds) {
        const options = fileInIdAt(hir, arguments_, 1);
        const paths: PropKey = { kind: PropKeyKind.Name, value: atoms.intern(letters("paths")) };
        const kind = callSitesExprKind(hir, fileInSkipTypeAssertions(hir, options));
        let holds2: boolean = false;
        if (kind !== null && kind.kind === ExprKindTag.Object) {
          const properties = kind.value;
          const from = properties.start;
          const end = (properties.start + properties.len) >>> 0;
          if (anyFrom(from, end, i => equalsPropKey(hir.props[propIdFrom(i)].key, paths))) holds2 = true;
        }
        holds = !holds2;
      }
      mayAskFromOwnFile = holds;
    }
    return mayAskFromOwnFile && this.folder === Folder.OfFile ? [fileInIdAt(hir, arguments_, 0), form] : null;
  }

  valuesAnsweredByResolver(call: ExprId, name: ExprId, form: ResolvedForm): Pinned<Vec<Held>> | null {
    const values = pinned(Distinct.new<Held>());
    const joinsUrls = form === ResolvedForm.Url && !this.inputs.hir.runsBesideLoader;
    const valuesOf = this.valuesOf(name);
    if (valuesOf === null) return null;
    for (const name of valuesOf.all()) {
      const joined =
        name.kind === HeldKind.Text &&
        joinsUrls &&
        (startsWithText(name.value.start.bytes(), "./") || startsWithText(name.value.start.bytes(), "../"))
          ? nameFromUrlOfFolder(letters("./"), name.value)
          : null;
      if (joined !== null) {
        add(values, { kind: HeldKind.Text, value: hrefOf(fromOwnDirectory(joined)) });
        continue;
      }
      const held = name;
      {
        let name: Pinned<Text>;
        switch (held.kind) {
          case HeldKind.Text:
            name = held.value;
            break;
          case HeldKind.Resolved:
            name = held.first;
            break;
          case HeldKind.Url:
            name = held.value;
            break;
          case HeldKind.Itself:
          case HeldKind.BelowItself:
            return null;
          default:
            continue;
        }
        const known = this.findWhereFileLies(call, name, form);
        this.noteCallOfResolver(name.start.bytes(), call);
        add(values, known ?? { kind: HeldKind.Resolved, first: name, second: form });
      }
    }
    return values.all;
  }

  isOsModule(specifier: SemaAtom): boolean {
    "use inline";
    const bytes = this.inputs.atoms.bytes(specifier);
    if (isText(bytes, "os") || isText(bytes, "node:os")) return true;
    return false;
  }

  valuesReturnedByFunctionOfOs(name: SemaAtom): Pinned<Vec<Held>> | null {
    "use inline";
    const key = this.inputs.atoms.bytes(name);
    if (isText(key, "platform") || isText(key, "arch")) return this.readMemberOfProcess([Buf.of(key)]);
    return null;
  }

  findPathJoiningFunction(callee: ExprId): SemaAtom | null {
    const atoms = this.inputs.atoms;
    const member = this.findExportOfPath(callee);
    const atom =
      member !== null ? (member === join || member === resolve || isText(atoms.bytes(member), "normalize") ? member : null) : null;
    return atom;
  }

  findExportOfPath(e: ExprId): SemaAtom | null {
    const { hir, atoms } = this.inputs;
    const known: Pinned<HashMap<SymbolId, Pinned<Vec<SemaAtom>> | null, typeof OfSymbolId>> | null = this.keepsKnownAlternatives
      ? this.writtenNames.part8
      : this.writtenNames.second;
    const name: SemaAtom | null = this.findExportWith(e, FIND_EXPORT_OF_PATH_TABLE, known);
    if (name !== null) return name;
    const key = fileInMemberKey(hir, e);
    if (key === null) return null;
    if (key[1].kind !== MemberKeyKind.Name) return null;
    const object = key[0];
    const name2 = getValueOfMemberKey(key[1]);
    const object2 = fileInSkipTypeAssertions(hir, object);
    const object3: SemaAtom | null = this.findExportWith(object2, FIND_EXPORT_OF_PATH_TABLE, known);
    if (object3 === null) return null;
    return isText(atoms.bytes(object3), "posix") ? name2 : null;
  }

  /** `path.sep` itself: `parts.join(path.sep)` is another string. */
  namesPathSeparator(e: ExprId): boolean {
    const { hir, atoms } = this.inputs;
    const known: Pinned<HashMap<SymbolId, Pinned<Vec<SemaAtom>> | null, typeof OfSymbolId>> | null = this.writtenNames.second;
    const exportPassing: SemaAtom | null = this.findExportPassing(e, FIND_EXPORT_OF_PATH_TABLE, known, false);
    if (exportPassing !== null && isText(atoms.bytes(exportPassing), "sep")) return true;
    const key = fileInMemberKey(hir, e);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const object = key[0];
      const name = getValueOfMemberKey(key[1]);
      if (isText(atoms.bytes(name), "sep")) {
        const object2: SemaAtom | null = this.findExportPassing(
          fileInSkipTypeAssertions(hir, object),
          FIND_EXPORT_OF_PATH_TABLE,
          known,
          false,
        );
        return object2 !== null && isText(atoms.bytes(object2), "posix");
      }
    }
    return false;
  }

  findExportOf(callee: ExprId, names: Lasting<Bytes[]>): SemaAtom | null {
    return this.findExportWith(callee, names, null);
  }

  findExportWith(
    callee: ExprId,
    names: Lasting<Bytes[]>,
    known: Pinned<HashMap<SymbolId, Pinned<Vec<SemaAtom>> | null, typeof OfSymbolId>> | null,
  ): SemaAtom | null {
    return this.findExportPassing(callee, names, known, this.keepsKnownAlternatives);
  }

  findExportPassing(
    callee: ExprId,
    names: Lasting<Bytes[]>,
    known: Pinned<HashMap<SymbolId, Pinned<Vec<SemaAtom>> | null, typeof OfSymbolId>> | null,
    wrappers: boolean,
  ): SemaAtom | null {
    const { hir, bound, decisions, atoms } = this.inputs;
    const findConstant = (e: ExprId): Constant | null => {
      const constant = decisions.constant(hir, e);
      if (constant.kind === FoldedValueKind.Constant || constant.kind === FoldedValueKind.ConstantOutsideDeadZone) {
        const constant2 = constant.value;
        return constant2;
      }
      return null;
    };
    const isModule = (specifier: SemaAtom): boolean => {
      const bytes = atoms.bytes(specifier);
      return names.some(other => isSame(other, bytes));
    };
    const passes = new Passes(false, wrappers);
    return findExportOfModuleWith(hir, bound, callee, findConstant, isModule, passes, known);
  }

  valuesOfNewUrl(call: Call): Pinned<Vec<Held>> | null {
    const { hir, bound, atoms } = this.inputs;
    let callee: ExprId = fileInSkipTypeAssertions(hir, call.callee);
    const key = fileInMemberKey(hir, callee);
    if (key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === parse) {
      const object = key[0];
      callee = fileInSkipTypeAssertions(hir, object);
    }
    if (!isFreeName(hir, bound, callee, [atoms.intern(letters("URL"))])) return null;
    const range = call.args.range();
    const all = hir.ids;
    const [from, to] = range;
    const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
    vec.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) vec.push(exprIdFrom(all[i]));
    let arguments_ = vec.all();
    const left = arguments_;
    if (left.length > 0) arguments_ = subarray(left, 1);
    if (left.length === 0) return null;
    const leftWritten = left[0];
    const left2 = arguments_;
    if (left2.length > 0) arguments_ = subarray(left2, 1);
    const base = left2.length > 0 ? left2[0] : null;
    const kind = callSitesExprKind(hir, leftWritten);
    let holds: boolean = (kind !== null && kind.kind === ExprKindTag.Spread) || kind === null;
    if (!holds) {
      if (base !== null) {
        const kind = callSitesExprKind(hir, base);
        holds = (kind !== null && kind.kind === ExprKindTag.Spread) || kind === null;
      } else {
        holds = false;
      }
    }
    if (holds) return null;
    const written = this.valuesApartFromItself(leftWritten) ?? pinned(someText());
    if (this.trustsImportMeta) written.retain(it => !equalsHeld(it, { kind: HeldKind.Primitive, value: { kind: ConstantKind.Undefined } }));
    if (base === null) {
      const helds = written.all();
      const vec = pinned(new Vec<Held>());
      let found: boolean = true;
      for (const held of helds) {
        let held2: Held | null;
        switch (held.kind) {
          case HeldKind.Resolved:
            if (held.second === ResolvedForm.Url || held.second === ResolvedForm.UrlObject) {
              const name = held.first;
              held2 = { kind: HeldKind.Resolved, first: pinned(name.clone()), second: ResolvedForm.UrlObject };
              break;
            }
            held2 = null;
            break;
          case HeldKind.Url:
            held2 = cloneHeld(held);
            break;
          case HeldKind.Text: {
            const text = held.value;
            if (!hir.runsBesideLoader) {
              const path = pathInOwnUrl(text);
              held2 = path !== null ? { kind: HeldKind.Url, value: path } : null;
              break;
            }
            held2 = null;
            break;
          }
          default:
            held2 = null;
        }
        if (held2 !== null) vec.push(held2);
        if (held2 === null) {
          found = false;
          break;
        }
      }
      return found ? vec : null;
    }
    const namesOwnUrl = this.namesOwnUrl(base);
    let folders: Pinned<Vec<[Pinned<Buf>, boolean]>>;
    if (namesOwnUrl) {
      folders = vecOf([[Buf.ofText("./"), !hir.runsBesideLoader]]);
    } else {
      const foldersOfUrls = this.foldersOfUrls(base);
      if (foldersOfUrls === null) return null;
      folders = foldersOfUrls;
    }
    if (this.payForPairs(folders.length, written.length) === null) return null;
    const bufs = folders.all();
    const vec2 = pinned(new Vec<Held>());
    let found: boolean = true;
    outer: for (const part of bufs) {
      for (const item of written.all()) {
        const f = (given: [[Pinned<Buf>, boolean], Held]): Held | null => {
          const folder = given[0][0];
          const isWritten = given[0][1];
          const value = given[1];
          switch (value.kind) {
            case HeldKind.Text: {
              const text = value.value;
              const name = nameFromUrlOfFolder(folder.bytes(), text);
              if (name === null) return null;
              return isWritten
                ? { kind: HeldKind.Url, value: fromOwnDirectory(name) }
                : { kind: HeldKind.Resolved, first: pinned(name.clone()), second: ResolvedForm.UrlObject };
            }
            case HeldKind.Url:
              return cloneHeld(value);
            case HeldKind.Resolved:
              if (value.second === ResolvedForm.Url || value.second === ResolvedForm.UrlObject) {
                const name = value.first;
                return { kind: HeldKind.Resolved, first: pinned(name.clone()), second: ResolvedForm.UrlObject };
              }
              break;
          }
          return null;
        };
        const held = f([part, item]);
        if (held !== null) vec2.push(held);
        if (held === null) {
          found = false;
          break outer;
        }
      }
    }
    return found ? vec2 : null;
  }

  foldersOfUrls(base: ExprId): Pinned<Vec<[Pinned<Buf>, boolean]>> | null {
    const runsBesideLoader = this.inputs.hir.runsBesideLoader;
    // A relative URL without a base throws.
    const valuesOf = this.valuesOf(base);
    if (valuesOf === null) return null;
    const all = valuesOf.all();
    if (this.keepsKnownAlternatives) {
      const vec = pinned(new Vec<[Pinned<Buf>, boolean]>());
      for (const item of all) {
        if (!!(item.kind === HeldKind.Primitive && (item.value.kind === ConstantKind.Undefined || item.value.kind === ConstantKind.Null)))
          continue;
        const f = (value: Held): [Pinned<Buf>, boolean] | null => {
          let name: Pinned<Text>;
          let isWritten: boolean;
          switch (value.kind) {
            case HeldKind.Resolved:
              if (value.second === ResolvedForm.Url || value.second === ResolvedForm.UrlObject) {
                name = value.first;
                isWritten = false;
                break;
              }
              return null;
            case HeldKind.Url:
              name = value.value;
              isWritten = true;
              break;
            case HeldKind.Text: {
              const text = value.value;
              if (!runsBesideLoader) {
                const path = pathInOwnUrl(text);
                if (path === null) return null;
                name = path;
                isWritten = true;
                break;
              }
              return null;
            }
            default:
              return null;
          }
          const end = immutableLastIndexOfChar(name.start.bytes(), ch("/"));
          if (end === null) return null;
          return name.end === null ? [Buf.of(cut(name.start.room, 0, end + 1)), isWritten] : null;
        };
        const buf = f(item);
        if (buf === null) continue;
        vec.push(buf);
      }
      return vec;
    }
    const vec = pinned(new Vec<[Pinned<Buf>, boolean]>());
    let found: boolean = true;
    for (const held of all) {
      if (!!(held.kind === HeldKind.Primitive && (held.value.kind === ConstantKind.Undefined || held.value.kind === ConstantKind.Null)))
        continue;
      const f = (value: Held): [Pinned<Buf>, boolean] | null => {
        let name: Pinned<Text>;
        let isWritten: boolean;
        switch (value.kind) {
          case HeldKind.Resolved:
            if (value.second === ResolvedForm.Url || value.second === ResolvedForm.UrlObject) {
              name = value.first;
              isWritten = false;
              break;
            }
            return null;
          case HeldKind.Url:
            name = value.value;
            isWritten = true;
            break;
          case HeldKind.Text: {
            const text = value.value;
            if (!runsBesideLoader) {
              const path = pathInOwnUrl(text);
              if (path === null) return null;
              name = path;
              isWritten = true;
              break;
            }
            return null;
          }
          default:
            return null;
        }
        const end = immutableLastIndexOfChar(name.start.bytes(), ch("/"));
        if (end === null) return null;
        return name.end === null ? [Buf.of(cut(name.start.room, 0, end + 1)), isWritten] : null;
      };
      const buf = f(held);
      if (buf !== null) vec.push(buf);
      if (buf === null) {
        found = false;
        break;
      }
    }
    return found ? vec : null;
  }

  namesOwnUrl(e: ExprId): boolean {
    "use inline";
    return this.folder === Folder.OfFile && readsImportMetaUrl(this.inputs.hir, e) && !this.importMetaMayBeModified();
  }

  valuesOfMethodOfText(callee: ExprId, args: IdList<ExprId>): Pinned<Vec<Held>> | null {
    const { hir, atoms } = this.inputs;
    const key = fileInMemberKey(hir, callee);
    if (key === null) return null;
    if (key[1].kind !== MemberKeyKind.Name) return null;
    const object = key[0];
    const method = getValueOfMemberKey(key[1]);
    const atomsMethod = atoms.bytes(method);
    const isKnown =
      isText(atomsMethod, "trim") ||
      isText(atomsMethod, "trimStart") ||
      isText(atomsMethod, "trimEnd") ||
      isText(atomsMethod, "toLowerCase") ||
      isText(atomsMethod, "toUpperCase") ||
      isText(atomsMethod, "concat") ||
      isText(atomsMethod, "replace") ||
      isText(atomsMethod, "replaceAll") ||
      isText(atomsMethod, "slice") ||
      isText(atomsMethod, "substring");
    if (!isKnown) return null;
    const texts = this.valuesOf(object);
    if (texts === null) return null;
    if (texts.length === 0 || !texts.all().every(x => x.kind === HeldKind.Text)) return null;
    const given = pinned(roomy<Pinned<Vec<Held>>>(args.len));
    const range = args.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const argument = exprIdFrom(all[i]);
      const kind = callSitesExprKind(hir, argument);
      if (kind === null || (kind !== null && kind.kind === ExprKindTag.Spread)) return null;
      const isPart =
        isText(atomsMethod, "concat") ||
        (this.keepsKnownAlternatives && given.length === 1 && (isText(atomsMethod, "replace") || isText(atomsMethod, "replaceAll")));
      let helds: Pinned<Vec<Held>>;
      if (isPart) {
        helds = this.valuesApartFromItself(argument) ?? someText();
      } else {
        const valuesOf = this.valuesOf(argument);
        if (valuesOf === null) return null;
        helds = valuesOf;
      }
      given.push(helds);
    }
    if (isText(atomsMethod, "concat")) {
      const helds = given.all();
      let found: boolean = true;
      outer: for (const part of helds) {
        for (const item of part.all()) {
          if (!(item.kind === HeldKind.Text || item.kind === HeldKind.Primitive)) {
            found = false;
            break outer;
          }
        }
      }
      if (!found) return null;
      given.insert(0, texts);
      return this.joinParts(given.all());
    }
    const arguments_ = pinned(roomy<Held>(given.length));
    for (const values of given.all()) {
      if (values.length !== 1) return null;
      arguments_.push(values.room[0]);
    }
    const values = pinned(Distinct.new<Held>());
    for (const text of texts.all()) {
      if (text.kind !== HeldKind.Text) return null;
      const text2 = text.value;
      if (this.folder === Folder.OfCaller) {
        const x = STAND_IN[0];
        if (indexOfChar(text2.start.bytes(), x) !== null) return null;
      }
      const text3 = replaceByUnknown(text2, atomsMethod, arguments_.all());
      if (text3 !== null) {
        add(values, { kind: HeldKind.Text, value: text3 });
        continue;
      }
      if (text2.startsAtOwnDirectory) {
        const callMethod = callMethodOfPathBelowOwnDirectory(text2, atomsMethod, arguments_.all());
        if (callMethod === null) return null;
        add(values, { kind: HeldKind.Text, value: callMethod });
        continue;
      }
      const ascii = wholeAscii(text2);
      if (ascii === null) return null;
      const made = callMethodOfText(ascii, atomsMethod, arguments_.all());
      if (made === null) return null;
      add(values, { kind: HeldKind.Text, value: Text.whole(made.bytes()) });
    }
    return values.all;
  }

  /** An embedded file is reached through no link, so its real path is the path that is asked about. */
  valuesOfRealPath(callee: ExprId, args: IdList<ExprId>): Pinned<Vec<Held>> | null {
    const { hir, atoms } = this.inputs;
    const key = fileInMemberKey(hir, callee);
    let function_: ExprId;
    done: {
      if (key !== null && key[1].kind === MemberKeyKind.Name) {
        const keyFunction = key[0];
        const name = getValueOfMemberKey(key[1]);
        if (isText(atoms.bytes(name), "native")) {
          function_ = fileInSkipTypeAssertions(hir, keyFunction);
          break done;
        }
      }
      function_ = callee;
    }
    const export_ = this.findExportOf(function_, VALUES_OF_REAL_PATH_TABLE);
    if (export_ === null) return null;
    if (!isText(atoms.bytes(export_), "realpathSync")) return null;
    const range = args.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    if (rangeFrom >= to) return null;
    const asked = this.valuesOf(exprIdFrom(ids[rangeFrom]));
    if (asked === null) return null;
    const helds = asked.all();
    const vec = pinned(new Vec<Held>());
    let found: boolean = true;
    for (const held of helds) {
      let held2: Held | null;
      switch (held.kind) {
        case HeldKind.Text:
          held2 = held;
          break;
        case HeldKind.Resolved:
          if (held.second === ResolvedForm.Path) {
            held2 = held;
            break;
          }
          if (held.second === ResolvedForm.UrlObject) {
            const name = held.first;
            held2 = { kind: HeldKind.Resolved, first: name, second: ResolvedForm.Path };
            break;
          }
          held2 = null;
          break;
        case HeldKind.Url: {
          const name = held.value;
          held2 = { kind: HeldKind.Text, value: name };
          break;
        }
        default:
          held2 = null;
      }
      if (held2 !== null) vec.push(held2);
      if (held2 === null) {
        found = false;
        break;
      }
    }
    return found ? vec : null;
  }

  valuesOfConversion(callee: ExprId, args: IdList<ExprId>): Pinned<Vec<Held>> | null {
    const { hir, bound, atoms } = this.inputs;
    const key = fileInMemberKey(hir, callee);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const object = key[0];
      const method = getValueOfMemberKey(key[1]);
      if (args.len === 0) {
        const bytes = atoms.bytes(method);
        if (isText(bytes, "toString") || isText(bytes, "toJSON") || isText(bytes, "trim")) {
          const isTrim = isText(atoms.bytes(method), "trim");
          const isOfText = !isText(atoms.bytes(method), "toJSON");
          const valuesOf = this.valuesOf(object);
          if (valuesOf === null) return null;
          const helds = valuesOf.all();
          const vec = pinned(new Vec<Held>());
          let found: boolean = true;
          for (const held of helds) {
            let held2: Held | null;
            switch (held.kind) {
              case HeldKind.Resolved:
                if (held.second === ResolvedForm.UrlObject) {
                  const name = held.first;
                  if (!isTrim) {
                    held2 = { kind: HeldKind.Resolved, first: name, second: ResolvedForm.Url };
                    break;
                  }
                }
                if ((held.second === ResolvedForm.Path || held.second === ResolvedForm.Url) && isOfText) {
                  held2 = held;
                  break;
                }
                held2 = null;
                break;
              case HeldKind.Url: {
                const name = held.value;
                if (!isTrim) {
                  held2 = { kind: HeldKind.Text, value: hrefOf(name) };
                  break;
                }
                held2 = null;
                break;
              }
              case HeldKind.Text: {
                const text = held.value;
                if (isOfText && !isChangedByTrim(text)) {
                  held2 = held;
                  break;
                }
                held2 = null;
                break;
              }
              default:
                held2 = null;
            }
            if (held2 !== null) vec.push(held2);
            if (held2 === null) {
              found = false;
              break;
            }
          }
          return found ? vec : null;
        }
      }
    }
    const values = this.valuesOfRealPath(callee, args);
    if (values !== null) return values;
    if ((args.len as usize) !== 1) return null;
    const argument = fileInIdAt(hir, args, 0);
    if (isFreeName(hir, bound, callee, [KNOWN_String])) {
      const values = this.valuesOf(argument);
      if (values === null) return null;
      const x = values.all().every(x2 => {
        return x2.kind === HeldKind.Text;
      });
      if (x) return values;
      return textsOfAnswers(values);
    }
    const ofUrl = this.findExportOf(callee, VALUES_OF_CONVERSION_TABLE);
    const export_ = ofUrl ?? this.findExportOfPath(callee);
    if (export_ === null) return null;
    const isDirname = ofUrl === null && export_ === meta_dirname;
    const function_ = atoms.bytes(export_);
    const x = ofUrl !== null;
    let convert: (a: Held) => Held | null;
    if (x && isText(function_, "fileURLToPath")) {
      convert = (value: Held): Held | null => {
        switch (value.kind) {
          case HeldKind.Resolved:
            if (value.second === ResolvedForm.Url || value.second === ResolvedForm.UrlObject) {
              const name = value.first;
              return { kind: HeldKind.Resolved, first: name, second: ResolvedForm.Path };
            }
            break;
          case HeldKind.Url: {
            const name = value.value;
            return { kind: HeldKind.Text, value: name };
          }
          case HeldKind.Text: {
            const text = value.value;
            const path = pathInOwnUrl(text);
            return path !== null ? { kind: HeldKind.Text, value: path } : null;
          }
        }
        return null;
      };
    } else if (x && isText(function_, "pathToFileURL")) {
      convert = (value: Held): Held | null => {
        if (value.kind === HeldKind.Resolved && value.second === ResolvedForm.Path) {
          const name = value.first;
          return { kind: HeldKind.Resolved, first: name, second: ResolvedForm.UrlObject };
        }
        if (value.kind === HeldKind.Text) {
          const name = value.value;
          if (name.startsAtOwnDirectory && !name.isFileUrl) return { kind: HeldKind.Url, value: name };
        }
        return null;
      };
    } else if (!x && (isText(function_, "normalize") || isText(function_, "resolve"))) {
      convert = (value: Held): Held | null => {
        if (value.kind === HeldKind.Resolved && value.second === ResolvedForm.Path) return value;
        return null;
      };
    } else if (!x && isDirname && !hir.runsBesideLoader) {
      convert = (value: Held): Held | null => {
        if (value.kind === HeldKind.Text) {
          const path = value.value;
          const folder = folderOfPath(path);
          return folder !== null ? { kind: HeldKind.Text, value: folder } : null;
        }
        return null;
      };
    } else {
      return null;
    }
    const values2 = this.valuesOf(argument);
    if (values2 === null) return null;
    if (isDirname) {
      for (const item of values2.all()) this.askWhereFileLies(item);
    }
    const all = values2.all();
    if (!hir.runsBesideLoader) {
      const vec = pinned(new Vec<Held>());
      let found: boolean = true;
      for (const item of all) {
        const held = convert(item);
        if (held !== null) vec.push(held);
        if (held === null) {
          found = false;
          break;
        }
      }
      return found ? vec : null;
    }
    const vec = pinned(new Vec<Held>());
    let found: boolean = true;
    for (const item of all) {
      const f = (answer: Held | null): Held | null => {
        if (answer === null) return null;
        if (answer.kind === HeldKind.Url) {
          const name = answer.value;
          return { kind: HeldKind.Resolved, first: name, second: ResolvedForm.UrlObject };
        }
        if (answer.kind === HeldKind.Text) return null;
        return answer;
      };
      const held = f(convert(item));
      if (held !== null) vec.push(held);
      if (held === null) {
        found = false;
        break;
      }
    }
    return found ? vec : null;
  }

  /** The parts that `args` pass: one list for each list that is spread among them. */
  partsOfPath(args: IdList<ExprId>): Vec<Pinned<Vec<PartOfPath>>> {
    const hir = this.inputs.hir;
    let paths: Pinned<Vec<Pinned<Vec<PartOfPath>>>> = vecOf([new Vec<PartOfPath>()]);
    const range = args.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const argument = exprIdFrom(all[i]);
      const kind = hir.exprs[argument].kind;
      let lists: Pinned<Vec<Held>> | null;
      if (kind.kind === ExprKindTag.Spread && this.followsAssignments()) {
        const list = kind.value;
        lists = this.followPassed(follower => follower.valuesOf(list));
      } else {
        lists = null;
      }
      const lists2 = lists ?? pinned(new Vec<Held>());
      if (
        lists2.length === 0 ||
        !lists2.all().every(x => x.kind === HeldKind.List) ||
        this.payForPairs(paths.length, lists2.length) === null
      ) {
        for (const path of paths.all()) path.push({ kind: PartOfPathKind.Written, value: argument });
        continue;
      }
      const longer = pinned(roomy<Pinned<Vec<PartOfPath>>>(paths.length * lists2.length));
      for (const path of paths.all()) {
        for (const list of lists2.all()) {
          if (list.kind === HeldKind.List) {
            const places = list.value;
            const helds = places.all();
            const partOfPaths = path.all();
            const vec = pinned(new Vec<PartOfPath>());
            for (const partOfPath of partOfPaths) vec.push(clonePartOfPath(partOfPath));
            for (const held of helds) vec.push({ kind: PartOfPathKind.Held, value: pinned(vecOf(held.all().map(x => cloneHeld(x)))) });
            longer.push(vec);
          }
        }
      }
      paths = longer;
    }
    return paths.moved();
  }

  valuesOfPathBelowFolder(args: IdList<ExprId>, isJoin: boolean): Pinned<Vec<Held>> | null {
    const paths = pinned(this.partsOfPath(args));
    if (paths.length === 1) {
      const partOfPaths = paths.length > 0 ? paths.pop() : null;
      if (partOfPaths === null) return null;
      return this.joinPartsBelowFolder(partOfPaths, isJoin);
    }
    const values = pinned(Distinct.new<Held>());
    for (const parts of paths.all()) {
      const below = this.joinPartsBelowFolder(parts, isJoin);
      for (const item of (below ?? pinned(new Vec<Held>())).all()) add(values, item);
    }
    return values.all.length !== 0 ? values.all : null;
  }

  joinPartsBelowFolder(parts: Pinned<Vec<PartOfPath>>, isJoin: boolean): Pinned<Vec<Held>> | null {
    let arguments_ = vecOf(parts.all()).all();
    const left = arguments_;
    if (left.length > 0) arguments_ = subarray(left, 1);
    if (left.length === 0) return null;
    const partOfPath = left[0];
    let folders: Pinned<Vec<Held>>;
    if (partOfPath.kind === PartOfPathKind.Written) {
      const folder = partOfPath.value;
      const valuesOf = this.valuesOf(folder);
      if (valuesOf === null) return null;
      folders = valuesOf;
    } else {
      folders = partOfPath.value;
    }
    const belowThemselves = pinned(Distinct.new<Held>());
    folders.retain(folder => {
      if (folder.kind === HeldKind.Itself || folder.kind === HeldKind.BelowItself) {
        const place = folder.value;
        add(belowThemselves, { kind: HeldKind.BelowItself, value: place });
        return false;
      }
      return true;
    });
    const base = pinned(Text.whole(letters(".")));
    const ownDirectory = pinned(new Text(base.start.moved(), base.end, /* startsAtOwnDirectory */ true, base.isFileUrl));
    let paths: Pinned<Vec<Pinned<Records<Text>>>> = roomy<Pinned<Records<Text>>>(folders.length);
    const skipsUnknownFolders = this.needsNoContentsProof();
    for (const folder of folders.all()) {
      const held = folder;
      if (held.kind !== HeldKind.Text) {
        this.askWhereFileLies(folder);
        if (skipsUnknownFolders) continue;
        return null;
      }
      const heldFolder = held.value;
      if (!heldFolder.startsAtOwnDirectory || heldFolder.isFileUrl) {
        if (skipsUnknownFolders) continue;
        return null;
      }
      let buf: Pinned<Buf>;
      if (heldFolder.start.length === 1 && heldFolder.start.room[0] === ch(".")) {
        buf = new Buf();
      } else {
        const start = heldFolder.start.bytes();
        const rest = stripPrefix(start, "./");
        if (rest === null) return null;
        buf = Buf.of(rest);
      }
      const end = heldFolder.end;
      paths.push(
        recordsOver(
          recordsOf([
            new Text(/* start */ buf.moved(), end !== null ? end.clone() : null, /* startsAtOwnDirectory */ false, /* isFileUrl */ false),
          ]),
        ),
      );
    }
    const hasFolder = paths.length !== 0;
    if (!hasFolder) paths.push(recordsOver(recordsOf([Text.whole(NOTHING)])));
    for (const argument of arguments_) {
      const values = argument.kind === PartOfPathKind.Written ? this.valuesApartFromItself(argument.value) : argument.value;
      let values2: Pinned<Vec<Held>> = values ?? someText();
      if (this.followsAssignments()) {
        values2.retain(it => {
          if (it.kind === HeldKind.Text) return true;
          return false;
        });
        if (values2.length === 0) values2 = someText();
      }
      if (this.payForPairs(paths.length, values2.length) === null) return null;
      const longer = pinned(roomy<Pinned<Records<Text>>>(paths.length * values2.length));
      for (const part of paths.all()) {
        for (const item of values2.all()) {
          if (item.kind !== HeldKind.Text) return null;
          const text = item.value;
          const texts = part.all();
          const records = pinned(new Records<Text>());
          for (const text of texts) records.push(text.clone());
          for (const item of [text] as const) records.push(item.clone());
          longer.push(records);
        }
      }
      paths = longer;
    }
    if (belowThemselves.all.length !== 0 && paths.all().some(x => anyFrom(1, x.length, i => mayStepBack(x.room[i])))) return null;
    if (!hasFolder) return belowThemselves.all.length !== 0 ? belowThemselves.all : null;
    for (const texts of paths.all()) {
      const texts2 = texts.all();
      let count = 0;
      for (const item of texts2) {
        if (item.end !== null) break;
        count++;
      }
      const whole = subarray(texts.room, 0, count);
      const rest = subarray(texts.room, count, texts.length);
      const path = pinned(PathBelowFolder.default());
      for (let index = 0; index < whole.length; index++) {
        const text = whole[index];
        if (text.startsAtOwnDirectory) return null;
        if (path.push(text.start.bytes(), isJoin || index === 0) === null) return null;
      }
      if (this.inputs.hir.runsBesideLoader && rest.length !== 0 && path.leavesFolder()) return null;
      const joined = pinned(ownDirectory.clone());
      const buffer = pinned(path.write(new PathEnd(isJoin, rest.length !== 0)));
      joined.start.add(buffer.bytes());
      for (let index = 0; index < rest.length; index++) {
        const text = rest[index];
        if (text.startsAtOwnDirectory || (index > 0 && mayStepBack(text))) return null;
        if (index > 0) joined.push(Text.whole(letters("/")));
        joined.push(text);
      }
      add(belowThemselves, { kind: HeldKind.Text, value: joined });
    }
    return belowThemselves.all;
  }

  valuesOfPathBelowSomeFolder(args: IdList<ExprId>): Pinned<Vec<Held>> | null {
    const range = args.range();
    const ids = this.inputs.hir.ids;
    const [rangeFrom, to] = range;
    if (rangeFrom >= to) return null;
    const last = exprIdFrom(ids[to - 1 - 0]);
    const values = pinned(Distinct.new<Held>());
    const valuesApartFromItself = this.valuesApartFromItself(last);
    if (valuesApartFromItself === null) return null;
    for (const part of valuesApartFromItself.all()) {
      if (part.kind !== HeldKind.Text) return null;
      const part2 = part.value;
      const end = part2.end ?? part2.start;
      trimToLastSegment(end);
      if (immutableCountChar(end.bytes(), ch(".")) === end.length) end.length = 0;
      add(values, {
        kind: HeldKind.Text,
        value: new Text(/* start */ new Buf(), end, /* startsAtOwnDirectory */ false, /* isFileUrl */ false),
      });
    }
    return values.all;
  }

  valuesOfJoinedLists(lists: Pinned<Vec<Held>>, args: IdList<ExprId>): Pinned<Vec<Held>> | null {
    const range = args.range();
    const ids = this.inputs.hir.ids;
    const [rangeFrom, to] = range;
    let separators: Pinned<Vec<Held>>;
    if (rangeFrom < to) {
      const separator = exprIdFrom(ids[rangeFrom]);
      const valuesOf = this.valuesOf(separator);
      if (valuesOf === null) return null;
      separators = valuesOf;
    } else {
      separators = vecOf([{ kind: HeldKind.Text, value: Text.whole(letters(",")) }]);
    }
    if (!separators.all().every(x => x.kind === HeldKind.Text)) return null;
    const empty: Held = { kind: HeldKind.Text, value: Text.whole(NOTHING) };
    const values = pinned(Distinct.new<Held>());
    for (const list of lists.all()) {
      if (list.kind !== HeldKind.List) return null;
      const places = list.value;
      const parts = pinned(roomy<Pinned<Vec<Held>>>(2 * places.length));
      const helds = places.all();
      for (let index = 0; index < helds.length; index++) {
        const place = helds[index];
        if (index > 0) parts.push(vecOf(separators.all().map(x => cloneHeld(x))));
        const part = pinned(Distinct.new<Held>());
        for (const value of place.all()) {
          if (
            value.kind === HeldKind.Primitive &&
            (value.value.kind === ConstantKind.Undefined || value.value.kind === ConstantKind.Null)
          ) {
            add(part, cloneHeld(empty));
          } else if (value.kind === HeldKind.Text || value.kind === HeldKind.Primitive) {
            add(part, cloneHeld(value));
          } else {
            return null;
          }
        }
        parts.push(part.all);
      }
      const joinParts = this.joinParts(parts.all());
      if (joinParts === null) return null;
      for (const value of joinParts.all()) add(values, value);
    }
    return values.all;
  }

  valuesYieldedBy(generator: FnId): Pinned<Vec<Held>> | null {
    const all = this.inputs.hir.exprs;
    const count = all.length;
    const yields = pinned(new Vec<[u32, boolean]>());
    for (let i = 0; i < count; i++) {
      const written = all[i];
      const kind = written.kind;
      const exprId: [ExprId, ExprId, boolean] | null =
        kind.kind === ExprKindTag.Yield && exprIdIsSome(kind.value) ? [i, kind.value, kind.star] : null;
      if (exprId === null) continue;
      if (this.findFunctionOfExpression(exprId[0]) !== generator) continue;
      yields.push([exprId[1], exprId[2]]);
    }
    const elements = pinned(Distinct.new<Held>());
    const yieldsAll = yields.all();
    for (const [value, isStar] of yieldsAll) {
      const held = isStar ? this.valuesOfElements(value) : this.valuesOfAlternative(value);
      const helds: Lasting<Pinned<Vec<Held>>[]> = held !== null ? [held] : [];
      for (const part of helds) {
        for (const item of part.all()) add(elements, item);
      }
    }
    return elements.all.length !== 0 ? vecOf([{ kind: HeldKind.ListOf, value: elements.all }]) : null;
  }

  findFunctionOfExpression(e: ExprId): FnId | null {
    const bound = this.inputs.bound;
    let parent = bound.parentOfExpr(e);
    for (;;) {
      let parent3: Parent;
      switch (parent.kind) {
        case ParentKind.Expr: {
          const above = parent.value;
          parent3 = bound.parentOfExpr(above);
          break;
        }
        case ParentKind.Stmt: {
          const statement = parent.value;
          parent3 = bound.parentOfStmt(statement);
          break;
        }
        case ParentKind.VarInit: {
          const declaration = parent.value;
          parent3 = { kind: ParentKind.Stmt, value: bound.varStmt[declaration] };
          break;
        }
        case ParentKind.Prop: {
          const property = parent.value;
          parent3 = { kind: ParentKind.Expr, value: bound.propOwner[property] };
          break;
        }
        case ParentKind.Case: {
          const case_ = parent.value;
          parent3 = { kind: ParentKind.Stmt, value: bound.caseStmt[case_] };
          break;
        }
        case ParentKind.FnBody:
          return parent.value;
        default:
          return null;
      }
      parent = parent3;
    }
  }

  /** Without `arguments` the function may be a closure that an earlier call made. */
  valuesReturnedBy(function_: FnId, arguments_: IdList<ExprId> | null): Pinned<Vec<Held>> | null {
    const { hir, bound, decisions } = this.inputs;
    if ((hir.fns[function_].flags & FLAGS_GENERATOR) !== 0 && this.followsAssignments()) return this.valuesYieldedBy(function_);
    if ((hir.fns[function_].flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0) return null;
    const all = this.functionsInProgress.all();
    const place = positionFrom(0, all.length, i => all[i] === function_);
    if (place !== null) {
      this.metInProgress.function_ = Math.min(this.metInProgress.function_, place);
      return null;
    }
    this.functionsInProgress.push(function_);
    const hidden: Pinned<Vec<[FnId, IdList<ExprId>]>> =
      arguments_ !== null ? new Vec<[u32, IdList<ExprId>]>() : pinned(this.callsInProgress.taken());
    const depth = this.callsInProgress.length;
    if (arguments_ !== null) this.callsInProgress.push([function_, arguments_]);
    const body = hir.fns[function_].body;
    let values: Pinned<Vec<Held>> | null;
    switch (body.kind) {
      case FnBodyKind.Expr:
        values = this.valuesOf(body.value);
        break;
      case FnBodyKind.Block: {
        const info = bound.fns[function_];
        const values2 = pinned(Distinct.new<Held>());
        if (info.end !== UNREACHABLE) add(values2, { kind: HeldKind.Primitive, value: { kind: ConstantKind.Undefined } });
        const range = info.returns.range();
        const ids = bound.ids;
        const [from, to] = range;
        let found: boolean = true;
        for (let i = from; i < to; i++) {
          const item = stmtIdFrom(ids[i]);
          if (decisions.isDeadStmt(item)) continue;
          const f = (statement: StmtId): true | null => {
            const kind = hir.stmts[statement].kind;
            if (kind.kind !== StmtKindTag.Return) return null;
            const value = exprIdSome(kind.value);
            let returned: Pinned<Vec<Held>>;
            if (value !== null) {
              const valuesOf = this.valuesOf(value);
              if (valuesOf === null) return null;
              returned = valuesOf;
            } else {
              returned = vecOf([{ kind: HeldKind.Primitive, value: { kind: ConstantKind.Undefined } }]);
            }
            for (const item of returned.all()) add(values2, item);
            return true;
          };
          if (f(item) === null) {
            found = false;
            break;
          }
        }
        values = found ? values2.all : null;
        break;
      }
      case FnBodyKind.None:
        values = null;
        break;
    }
    if (this.functionsInProgress.length > 0) this.functionsInProgress.pop();
    this.callsInProgress.truncate(depth);
    this.callsInProgress.add(hidden.all());
    return values;
  }
}

class CallsUnderName implements Value {
  constructor(
    readonly calls: Inline<Pinned<HashSet<ExprId, typeof OfExprId>>>,
    public areAskedFor: boolean,
  ) {}

  moved(): CallsUnderName {
    return new CallsUnderName(this.calls.moved(), this.areAskedFor);
  }

  become(this: Pinned<CallsUnderName>, other: CallsUnderName): void {
    this.calls.become(other.calls);
    this.areAskedFor = other.areAskedFor;
  }

  swapWith(this: Pinned<CallsUnderName>, other: Pinned<CallsUnderName>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  static default(): CallsUnderName {
    return new CallsUnderName(HashSet.default2(OfExprId), false);
  }
}

const STAND_IN: Bytes = bytesOf("\u0000");

function folderHash(self: Folder, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

export const enum Folder {
  OfFile,
  WorkingDirectory,
  OfCaller,
}

export class Found implements Value {
  constructor(
    readonly alternatives: Inline<Pinned<Vec<ImportSpecifier>>>,
    public startAtOwnDirectory: boolean,
    public resolvedForm: ResolvedForm | null,
    public isFromDataFile: boolean,
  ) {}

  moved(): Found {
    return new Found(this.alternatives.moved(), this.startAtOwnDirectory, this.resolvedForm, this.isFromDataFile);
  }

  become(this: Pinned<Found>, other: Found): void {
    this.alternatives.become(other.alternatives);
    this.startAtOwnDirectory = other.startAtOwnDirectory;
    this.resolvedForm = other.resolvedForm;
    this.isFromDataFile = other.isFromDataFile;
  }
}

export function findTextsOfKey(
  inputs: Pinned<ScanInputs>,
  writtenNames: Pinned<WrittenNames>,
  dataFileQueries: Pinned<Vec<[SemaAtom, SemaAtom]>>,
  key: ExprId,
): Pinned<Vec<ImportSpecifier>> | null {
  const follower = Follower.new(inputs, writtenNames, dataFileQueries, true, Folder.OfFile);
  const values = follower.valuesOfArgument(key);
  if (values === null) return null;
  if (follower.hasReadDataFile) return null;
  const texts = pinned(roomy<[Pinned<Buf>, Pinned<Buf> | null]>(values.length));
  for (const value of values.all()) {
    let text: Pinned<Text>;
    switch (value.kind) {
      case HeldKind.Text: {
        const text2 = value.value;
        if (text2.isFileUrl) return null;
        text = value.value;
        break;
      }
      case HeldKind.Resolved:
        text = value.first;
        break;
      case HeldKind.Url:
        text = value.value;
        break;
      case HeldKind.Primitive:
        continue;
      default:
        return null;
    }
    const end = text.end;
    if (end !== null) {
      trimLeadSurrogateAtEnd(text.start);
      trimTrailSurrogateAtStart(end);
      if (text.start.length === 0 && end.length === 0) return null;
    }
    texts.push([text.start, text.end]);
  }
  sharedSortUnstable_VecU8AndOptionVecU8(texts.all());
  texts.dedup((x, y) => {
    const buffer = x[0];
    const buffer2 = y[0];
    const buf = x[1];
    const buf2 = y[1];
    return (
      isSame(buffer.bytes(), buffer2.bytes()) &&
      (buf === null || buf2 === null ? buf === null && buf2 === null : isSame(buf.bytes(), buf2.bytes()))
    );
  });
  const atoms = inputs.atoms;
  const bufs = texts.all();
  const vec = pinned(new Vec<ImportSpecifier>());
  vec.reserve(bufs.length);
  for (const [start, end] of bufs) {
    vec.push(
      end === null
        ? { kind: ImportSpecifierKind.Constant, value: atoms.intern(start.bytes()) }
        : { kind: ImportSpecifierKind.Pattern, prefix: atoms.intern(start.bytes()), suffix: atoms.intern(end.bytes()) },
    );
  }
  return vec;
}

export function findAlternatives(
  inputs: Pinned<ScanInputs>,
  writtenNames: Pinned<WrittenNames>,
  dataFileQueries: Pinned<Vec<[SemaAtom, SemaAtom]>>,
  argument: ExprId,
  folder: Folder,
  otherFileQueries: Pinned<Vec<[SemaAtom, SemaAtom]>> | null,
  ownExportQueries: Pinned<Vec<SemaAtom>> | null,
  findingsOfFile: Pinned<HashMap<FollowerMode, Pinned<Findings>, typeof OfFollowerMode>> | null,
): Pinned<Found> | null {
  const follower = Follower.new(inputs, writtenNames, dataFileQueries, false, folder);
  follower.otherFileQueries = otherFileQueries;
  follower.ownExportQueries = ownExportQueries;
  follower.findingsOfFile = findingsOfFile;
  return findAlternativesWith(follower, argument);
}

/** A parameter with no visible caller. */
export class OpenParameter implements Value {
  constructor(
    readonly mention: ExprId,
    /** The key that an object pattern reads from it. */
    readonly destructuredKey: SemaAtom | null,
  ) {}

  withDestructuredKey(value: SemaAtom | null): OpenParameter {
    "use inline";
    return new OpenParameter(this.mention, value);
  }
}

/** Returns the values of `argument` that can be resolved, and the parameters without a visible caller that blocked the rest. */
export function findKnownAlternatives(
  inputs: Pinned<ScanInputs>,
  writtenNames: Pinned<WrittenNames>,
  dataFileQueries: Pinned<Vec<[SemaAtom, SemaAtom]>>,
  ownPathQueries: Pinned<Vec<[SemaAtom, SemaAtom]>>,
  argument: ExprId,
  findingsOfFile: Pinned<HashMap<FollowerMode, Pinned<Findings>, typeof OfFollowerMode>>,
): [Pinned<Records<Found>>, Pinned<Vec<OpenParameter>>] {
  const follower = Follower.new(inputs, writtenNames, dataFileQueries, false, Folder.OfFile);
  follower.ownPathQueries = ownPathQueries;
  follower.keepsKnownAlternatives = true;
  follower.followsFields = true;
  follower.findingsOfFile = findingsOfFile;
  return [pinned(findAlternativesApart(follower, argument)), follower.openParameters.moved()];
}

/** What each of `operands` is wherever it is evaluated, for those of which the statements of the file tell, and whether it is nothing else. Each comes with whether a path of it is known. */
export function findExecutedAlternatives(
  inputs: Pinned<ScanInputs>,
  writtenNames: Pinned<WrittenNames>,
  dataFileQueries: Pinned<Vec<[SemaAtom, SemaAtom]>>,
  operands: Pinned<HashMap<ExprId, boolean, typeof OfExprId>>,
): HashMap<ExprId, [Pinned<Records<Found>>, boolean], typeof OfExprId> {
  const follower = Follower.new(inputs, writtenNames, dataFileQueries, false, Folder.OfFile);
  follower.keepsKnownAlternatives = true;
  follower.followsFields = true;
  const executed = pinned(findExecutedValues(follower, operands).intoIter());
  const iterator = executed;
  const map = pinned(HashMap.default2<ExprId, [Pinned<Records<Found>>, boolean], typeof OfExprId>(OfExprId));
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const [operand, executed] = next;
    const all = executed.values.all();
    const records = pinned(new Records<Found>());
    for (const item of all) {
      const alternativesAmong = findAlternativesAmong(follower, operand, vecOf([item]));
      if (alternativesAmong === null) continue;
      records.push(alternativesAmong);
    }
    map.insert(operand, [records, executed.areAll]);
  }
  return map.moved();
}

/** Returns the elements of `list` that can be resolved, as the parameter of `list.find(it => ..)` is. */
export function findKnownElements(
  inputs: Pinned<ScanInputs>,
  writtenNames: Pinned<WrittenNames>,
  dataFileQueries: Pinned<Vec<[SemaAtom, SemaAtom]>>,
  ownPathQueries: Pinned<Vec<[SemaAtom, SemaAtom]>>,
  list: ExprId,
  findingsOfFile: Pinned<HashMap<FollowerMode, Pinned<Findings>, typeof OfFollowerMode>>,
): Pinned<Found> | null {
  const follower = Follower.new(inputs, writtenNames, dataFileQueries, false, Folder.OfFile);
  follower.ownPathQueries = ownPathQueries;
  follower.keepsKnownAlternatives = true;
  follower.needsElements = true;
  follower.findingsOfFile = findingsOfFile;
  return findAlternativesWith(follower, list);
}

/** Returns true if the file stores to a member of the URL in `name` that changes which file it names. */
export function writesUrlPath(inputs: Pinned<ScanInputs>, writtenNames: Pinned<WrittenNames>, name: ExprId): boolean {
  const { hir, bound } = inputs;
  const holder = bound.binding(name);
  const kind = hir.exprs[name].kind;
  if (kind.kind !== ExprKindTag.Ident) return false;
  const written = kind.value;
  const all = writtenNames.find(hir, written);
  let found: boolean = false;
  for (const [, mention] of all) {
    let e: ExprId = mention;
    for (;;) {
      const parentOfExpr = bound.parentOfExpr(e);
      if (parentOfExpr.kind !== ParentKind.Expr) break;
      const above = parentOfExpr.value;
      if (fileInTypeAssertionOperand(hir, above) === null) break;
      e = above;
    }
    const object = e;
    const parentOfExpr = bound.parentOfExpr(object);
    if (parentOfExpr.kind === ParentKind.Expr) {
      const member = parentOfExpr.value;
      const key = fileInMemberKey(hir, member);
      let keepsPath: boolean;
      if (key !== null && key[1].kind === MemberKeyKind.Name) {
        const it = key[0];
        const name = getValueOfMemberKey(key[1]);
        keepsPath = it !== object || name === search || name === hash;
      } else if (key !== null) {
        keepsPath = key[0] !== object;
      } else {
        keepsPath = true;
      }
      if (!keepsPath && equalsBinding(bound.binding(mention), holder)) {
        let e: ExprId = member;
        for (;;) {
          const parentOfExpr = bound.parentOfExpr(e);
          if (parentOfExpr.kind !== ParentKind.Expr) break;
          const above = parentOfExpr.value;
          if (fileInTypeAssertionOperand(hir, above) === null) break;
          e = above;
        }
        if (bound.getAssignmentTarget(hir, e) !== null) {
          found = true;
          break;
        }
      }
    }
  }
  return found;
}

/** Returns true if every value of `argument` is a constant, so `findKnownAlternatives()` skips none and none has an unknown part. */
export function isFullyKnown(
  inputs: Pinned<ScanInputs>,
  writtenNames: Pinned<WrittenNames>,
  dataFileQueries: Pinned<Vec<[SemaAtom, SemaAtom]>>,
  argument: ExprId,
  findingsOfFile: Pinned<HashMap<FollowerMode, Pinned<Findings>, typeof OfFollowerMode>>,
): boolean {
  const follower = Follower.new(inputs, writtenNames, dataFileQueries, false, Folder.OfFile);
  follower.findingsOfFile = findingsOfFile;
  const found = findAlternativesWith(follower, argument);
  let holds: boolean;
  if (found !== null) {
    holds = found.alternatives.all().every(x => {
      return x.kind === ImportSpecifierKind.Constant;
    });
  } else {
    holds = false;
  }
  return holds;
}

export const enum UnknownValues {
  /** One value that can't be resolved leaves no name. */
  Reject,
  Skip,
}

/** Returns the names that the `argument` of a Worker can resolve to. They only select files to compile, so code that gets `import.meta` is trusted not to change its paths. */
export function findWorkerNames(
  inputs: Pinned<ScanInputs>,
  writtenNames: Pinned<WrittenNames>,
  dataFileQueries: Pinned<Vec<[SemaAtom, SemaAtom]>>,
  argument: ExprId,
  unknownValues: UnknownValues,
  findingsOfFile: Pinned<HashMap<FollowerMode, Pinned<Findings>, typeof OfFollowerMode>>,
): Pinned<Found> | null {
  const follower = Follower.new(inputs, writtenNames, dataFileQueries, false, Folder.OfFile);
  follower.keepsKnownAlternatives = unknownValues === UnknownValues.Skip;
  follower.trustsImportMeta = true;
  follower.followsFields = true;
  follower.findingsOfFile = findingsOfFile;
  return findAlternativesWith(follower, argument);
}

/** Returns the names that `argument` of a load can be resolved to. A binding that is assigned again is not followed: the assignment may replace a default that the load never sees. */
export function findKnownLoadNames(
  inputs: Pinned<ScanInputs>,
  writtenNames: Pinned<WrittenNames>,
  dataFileQueries: Pinned<Vec<[SemaAtom, SemaAtom]>>,
  argument: ExprId,
  findingsOfFile: Pinned<HashMap<FollowerMode, Pinned<Findings>, typeof OfFollowerMode>>,
): Pinned<Found> | null {
  const follower = Follower.new(inputs, writtenNames, dataFileQueries, false, Folder.OfFile);
  follower.keepsKnownAlternatives = true;
  follower.skipsReassignedBindings = true;
  follower.findingsOfFile = findingsOfFile;
  return findAlternativesWith(follower, argument);
}

/** `mention` names a parameter. What `argument` is where that, or its `property`, holds the `import.meta.url` of the file that calls: the own directory is that file's. */
export function findCallerRelativeAlternatives(
  inputs: Pinned<ScanInputs>,
  writtenNames: Pinned<WrittenNames>,
  dataFileQueries: Pinned<Vec<[SemaAtom, SemaAtom]>>,
  argument: ExprId,
  mention: ExprId,
  property: SemaAtom | null,
  findingsOfFile: Pinned<HashMap<FollowerMode, Pinned<Findings>, typeof OfFollowerMode>>,
): Pinned<Found> | null {
  const binding = inputs.bound.binding(mention);
  if (binding.kind !== BindingTag.Symbol) return null;
  const parameter = binding.value;
  const ofAnyCaller = Follower.new(inputs, writtenNames, dataFileQueries, false, Folder.OfFile);
  const follower = Follower.new(inputs, writtenNames, dataFileQueries, false, Folder.OfCaller);
  const result = ofAnyCaller.mode();
  const findings = findingsOfFile.lookUp(result);
  if (findings !== undefined) {
    follower.findings.keptAsWritten.become(findings.keptAsWritten.clone());
  }
  follower.standIn = parameter;
  follower.standInProperty = property;
  follower.keepsKnownAlternatives = true;
  return findAlternativesWith(follower, argument);
}

/** Methods of a list that hand each element to their callback. */
export function isListWalk(name: Bytes): boolean {
  if (
    isText(name, "forEach") ||
    isText(name, "map") ||
    isText(name, "filter") ||
    isText(name, "find") ||
    isText(name, "findLast") ||
    isText(name, "findIndex") ||
    isText(name, "findLastIndex") ||
    isText(name, "some") ||
    isText(name, "every")
  )
    return true;
  return false;
}

export function findElementsOfListThatNothingChanges(
  inputs: Pinned<ScanInputs>,
  writtenNames: Pinned<WrittenNames>,
  list: ExprId,
): IdList<ExprId> | null {
  const { hir, bound } = inputs;
  const list2 = fileInSkipTypeAssertions(hir, list);
  const kind = hir.exprs[list2].kind;
  if (kind.kind === ExprKindTag.Array) return kind.value;
  const holder = settledSymbol(hir, bound, list2);
  if (holder === null) return null;
  const bindingInitializer = bound.bindingInitializer(hir, holder);
  if (bindingInitializer.kind !== BindingInitializerKind.Expression) return null;
  const written = bindingInitializer.value;
  const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, written)].kind;
  if (kind2.kind !== ExprKindTag.Array) return null;
  const elements = kind2.value;
  const asked = pinned(new Vec<[u32, u32]>());
  const follower = Follower.new(inputs, writtenNames, asked, false, Folder.OfFile);
  const held = follower.valuesOfArgument(list2);
  if (held === null) return null;
  const item = held.length === 1 ? held.room[0] : null;
  return held.length === 1 && item !== null && item.kind === HeldKind.List && item.value.length === elements.len ? elements : null;
}

export function findNamesAsWritten(inputs: Pinned<ScanInputs>, writtenNames: Pinned<WrittenNames>, argument: ExprId): Vec<SemaAtom> {
  const asked = pinned(new Vec<[u32, u32]>());
  const follower = Follower.new(inputs, writtenNames, asked, false, Folder.OfFile);
  follower.takesAllAsWritten = true;
  const found = findAlternativesWith(follower, argument);
  const all: Lasting<Pinned<Found>[]> = found !== null ? [found] : [];
  const vec = pinned(new Vec<u32>());
  for (const part of all) {
    for (const alternative of part.alternatives.all()) {
      const atom = alternative.kind === ImportSpecifierKind.Constant ? alternative.value : null;
      if (atom === null) continue;
      vec.push(atom);
    }
  }
  return vec.moved();
}

export class PathAroundParameter implements Value {
  constructor(
    readonly mention: ExprId,
    readonly start: Pinned<Buf>,
    readonly end: Pinned<Buf>,
    readonly startsAtOwnDirectory: boolean,
  ) {}
}

export function findPathAroundParameter(
  inputs: Pinned<ScanInputs>,
  writtenNames: Pinned<WrittenNames>,
  path: ExprId,
): PathAroundParameter | null {
  const asked = pinned(new Vec<[u32, u32]>());
  const follower = Follower.new(inputs, writtenNames, asked, false, Folder.OfFile);
  follower.valuesOfArgument(path);
  if (follower.openParameters.length === 0) return null;
  const mention = follower.openParameters.room[0].mention;
  const binding = inputs.bound.binding(mention);
  if (binding.kind !== BindingTag.Symbol) return null;
  const parameter = binding.value;
  const follower2 = Follower.new(inputs, writtenNames, asked, false, Folder.OfFile);
  follower2.standIn = parameter;
  const found = findAlternativesWith(follower2, path);
  if (found === null) return null;
  const resolvedForm = found.resolvedForm;
  const item = found.alternatives.length === 1 ? found.alternatives.room[0] : null;
  if (!(
    found.alternatives.length === 1 &&
    item !== null &&
    item.kind === ImportSpecifierKind.Constant &&
    resolvedForm === null &&
    !found.isFromDataFile
  ))
    return null;
  const text = item.value;
  const inputsText = inputs.atoms.bytes(text);
  const at = indexOfCharUsize(inputsText, STAND_IN[0]);
  if (at === null) return null;
  const start = cut(inputsText, 0, at);
  const end = cut(inputsText, at + 1);
  if (containsChar(end, STAND_IN[0])) return null;
  return new PathAroundParameter(mention, Buf.of(start), Buf.of(end), /* startsAtOwnDirectory */ found.startAtOwnDirectory);
}

function findAlternativesWith(follower: Follower, argument: ExprId): Pinned<Found> | null {
  "use inline";
  const values = follower.valuesOfArgument(argument);
  if (values === null) return null;
  return findAlternativesAmong(follower, argument, values);
}

/** What each value is written as, without those that are no path of one kind. */
function findAlternativesApart(follower: Follower, argument: ExprId): Records<Found> {
  const values = follower.valuesOfArgument(argument) ?? pinned(new Vec<Held>());
  const all = values.all();
  const records = pinned(new Records<Found>());
  for (const item of all) {
    const alternativesAmong = findAlternativesAmong(follower, argument, vecOf([item]));
    if (alternativesAmong === null) continue;
    records.push(alternativesAmong);
  }
  return records.moved();
}

function findAlternativesAmong(follower: Follower, argument: ExprId, values: Pinned<Vec<Held>>): Pinned<Found> | null {
  const inputs = follower.inputs;
  const texts = pinned(roomyRecords<Text>(values.length));
  const forms = pinned(roomy<ResolvedForm | null>(values.length));
  for (const value of values.all()) {
    let text: Pinned<Text>;
    let form: ResolvedForm | null;
    switch (value.kind) {
      case HeldKind.Text: {
        const text2 = value.value;
        if (text2.isFileUrl) {
          const part = text2.start.bytes();
          const holds =
            !!part.some(x => x === 37 || x === 63 || x === 35) ||
            !(text2.end === null || !text2.end.bytes().some(x => x === 37 || x === 63 || x === 35));
          if (holds) return null;
          text = text2;
          form = ResolvedForm.Url;
          break;
        }
        text = value.value;
        form = null;
        break;
      }
      case HeldKind.Resolved: {
        const { first: text2, second: form2 } = value;
        text = text2;
        form = form2;
        break;
      }
      case HeldKind.Url:
        text = value.value;
        form = ResolvedForm.UrlObject;
        break;
      case HeldKind.Primitive:
      case HeldKind.Function:
      case HeldKind.Other:
        continue;
      default:
        return null;
    }
    texts.push(text);
    forms.push(form);
  }
  if (forms.length === 0) return null;
  const resolvedForm = forms.room[0];
  if (forms.all().some(x => x !== resolvedForm)) return null;
  let startAtOwnDirectory: boolean;
  if (resolvedForm !== null) {
    startAtOwnDirectory = false;
  } else {
    if (texts.length === 0) return null;
    startAtOwnDirectory = texts.room[0].startsAtOwnDirectory;
  }
  if (inputs.decisions.isPathFromOwnDirectory(argument) && !startAtOwnDirectory) return null;
  const alternatives = pinned(roomy<[Pinned<Buf>, Pinned<Buf> | null]>(texts.length));
  for (const text of texts.all()) {
    const isBelowFolder = startsWithText(text.start.bytes(), "./") || (text.end === null && isText(text.start.bytes(), "."));
    if ((resolvedForm === null && text.startsAtOwnDirectory !== startAtOwnDirectory) || (text.startsAtOwnDirectory && !isBelowFolder))
      return null;
    const isAskedOfResolver = resolvedForm !== null && !inputs.hir.runsBesideLoader;
    if (isAskedOfResolver && startsWithText(text.start.bytes(), "./../")) text.start.cut(0, 2);
    const end = text.end;
    if (end !== null) {
      trimLeadSurrogateAtEnd(text.start);
      trimTrailSurrogateAtStart(end);
      if (text.start.length === 0) return null;
    }
    if (follower.folder === Folder.OfCaller) {
      const x = STAND_IN[0];
      if (indexOfChar(text.start.bytes(), x) !== null) continue;
    }
    alternatives.push([text.start, text.end]);
  }
  sharedSortUnstable_VecU8AndOptionVecU8(alternatives.all());
  alternatives.dedup((x, y) => {
    const buffer = x[0];
    const buffer2 = y[0];
    const buf = x[1];
    const buf2 = y[1];
    return (
      isSame(buffer.bytes(), buffer2.bytes()) &&
      (buf === null || buf2 === null ? buf === null && buf2 === null : isSame(buf.bytes(), buf2.bytes()))
    );
  });
  const atoms = inputs.atoms;
  const bufs = alternatives.all();
  const vec = pinned(new Vec<ImportSpecifier>());
  vec.reserve(bufs.length);
  for (const [start, end] of bufs) {
    vec.push(
      end === null
        ? { kind: ImportSpecifierKind.Constant, value: atoms.intern(start.bytes()) }
        : { kind: ImportSpecifierKind.Pattern, prefix: atoms.intern(start.bytes()), suffix: atoms.intern(end.bytes()) },
    );
  }
  return new Found(/* alternatives */ vec.moved(), startAtOwnDirectory, resolvedForm, /* isFromDataFile */ follower.hasReadDataFile);
}

function followerValuesOfFieldOfClassWrittenHere(self: Follower, object: ExprId, key: MemberKey): Pinned<Vec<Held>> | null {
  "use alone";
  "use among threads";
  const { hir, decisions, atoms } = self.inputs;
  const kind = callSitesExprKind(hir, fileInSkipTypeAssertions(hir, object));
  if (kind === null) return null;
  let class_: u32;
  let isStatic: boolean;
  if (kind.kind === ExprKindTag.Class) {
    class_ = kind.value;
    isStatic = true;
  } else {
    if (kind.kind === ExprKindTag.New && hir.calls[kind.value].args.isEmpty()) {
      const call = kind.value;
      const exprKind2 = callSitesExprKind(hir, fileInSkipTypeAssertions(hir, hir.calls[call].callee));
      if (exprKind2 === null) return null;
      if (exprKind2.kind === ExprKindTag.Class) {
        class_ = exprKind2.value;
        isStatic = false;
      } else {
        return null;
      }
    } else {
      return null;
    }
  }
  const class2 = pinned(hir.classes[class_].copy());
  if (exprIdIsSome(class2.extends_) || (hir.decorators !== null ? hir.decorators.all() : []).length !== 0) return null;
  const keys = self.keysOf(key);
  if (keys === undefined) return null;
  if (keys === null) return null;
  if (keys.length !== 1) return null;
  const keysKey = keys.room[0];
  let held: Held | null = null;
  const from = class2.members.start;
  const end = (class2.members.start + class2.members.len) >>> 0;
  for (let i = from; i < end; i++) {
    const member = hir.members[memberIdFrom(i)];
    const key = member.key;
    if (key.kind !== PropKeyKind.Name) return null;
    const name = key.value;
    const isAskedFor = isSame(atoms.bytes(name), keysKey.bytes()) && ((member.flags & FLAGS_STATIC) !== 0) === isStatic;
    const kind = member.kind;
    let constant: Constant;
    matched: {
      switch (kind) {
        case MemberKind.Method:
          if (!isAskedFor) continue;
          break;
        case MemberKind.Property: {
          if (exprIdIsNone(member.init)) {
            constant = { kind: ConstantKind.Undefined };
            break matched;
          }
          const decisionsConstant = decisions.constant(hir, member.init);
          if (decisionsConstant.kind === FoldedValueKind.Constant) {
            const decisionsConstantConstant = decisionsConstant.value;
            constant = decisionsConstantConstant;
          } else {
            return null;
          }
          break matched;
        }
      }
      return null;
    }
    if (isAskedFor) held = self.heldConstant(constant);
  }
  if (held === null) return null;
  return vecOf<Held>([held]);
}

function followerValuesOfEntryOfMapWrittenHere(self: Follower, callee: ExprId, call: Call): Pinned<Vec<Held>> | null {
  "use alone";
  "use among threads";
  const { hir, bound } = self.inputs;
  const key = fileInMemberKey(hir, callee);
  if (key === null) return null;
  if (!(key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === KNOWN_get)) return null;
  const map = key[0];
  const kind = callSitesExprKind(hir, fileInSkipTypeAssertions(hir, map));
  if (kind === null) return null;
  if (kind.kind !== ExprKindTag.New) return null;
  const made = kind.value;
  const call2 = hir.calls[made];
  if (!isFreeName(hir, bound, fileInSkipTypeAssertions(hir, call2.callee), [KNOWN_Map])) return null;
  const range = call2.args.range();
  const all = hir.ids;
  const [from, to] = range;
  const callRange = call.args.range();
  const ids = hir.ids;
  const [callRangeFrom, callRangeTo] = callRange;
  const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
  vec.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) vec.push(exprIdFrom(all[i]));
  let madeOf = vec.all();
  let askedFor = subarray(ids, callRangeFrom, callRangeTo);
  const left = madeOf;
  if (left.length > 0) madeOf = subarray(left, 1);
  const leftEntries = left.length > 0 ? left[0] : null;
  const left2 = madeOf;
  if (left2.length > 0) madeOf = subarray(left2, 1);
  const exprId = left2.length > 0 ? left2[0] : null;
  const left3 = askedFor;
  if (left3.length > 0) askedFor = subarray(left3, 1);
  const askedFor2 = left3.length > 0 ? left3[0] : null;
  const left4 = askedFor;
  if (left4.length > 0) askedFor = subarray(left4, 1);
  if (!(leftEntries !== null && exprId === null && askedFor2 !== null && left4.length === 0)) return null;
  const exprKind2 = callSitesExprKind(hir, fileInSkipTypeAssertions(hir, leftEntries));
  if (exprKind2 === null) return null;
  if (exprKind2.kind !== ExprKindTag.Array) return null;
  const entries = exprKind2.value;
  const written = pinned(new Vec<[Pinned<Buf>, u32]>());
  const entriesRange = entries.range();
  const ids2 = hir.ids;
  const [entriesRangeFrom, entriesRangeTo] = entriesRange;
  for (let i = entriesRangeFrom; i < entriesRangeTo; i++) {
    const entry = exprIdFrom(ids2[i]);
    const kind = callSitesExprKind(hir, fileInSkipTypeAssertions(hir, entry));
    if (kind === null) return null;
    if (kind.kind !== ExprKindTag.Array) return null;
    const entry2 = kind.value;
    const range = entry2.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    let vecEntry = subarray(ids, rangeFrom, to);
    const left = vecEntry;
    if (left.length > 0) vecEntry = subarray(left, 1);
    const leftKey = left.length > 0 ? left[0] : null;
    const left2 = vecEntry;
    if (left2.length > 0) vecEntry = subarray(left2, 1);
    const value = left2.length > 0 ? left2[0] : null;
    const left3 = vecEntry;
    if (left3.length > 0) vecEntry = subarray(left3, 1);
    if (!(leftKey !== null && value !== null && left3.length === 0)) return null;
    const valuesOf = self.valuesOf(leftKey);
    if (valuesOf === null) return null;
    const item = valuesOf.length === 1 ? valuesOf.room[0] : null;
    if (!(valuesOf.length === 1 && item !== null && item.kind === HeldKind.Text)) return null;
    const key = item.value;
    const ascii = wholeAscii(key);
    if (ascii === null) return null;
    const key2 = pinned(Buf.of(ascii));
    written.push([key2, value]);
  }
  keepLastOfEachKey(written);
  const askedFor3 = self.valuesApartFromItself(askedFor2);
  let keys: Pinned<Vec<Pinned<Buf>>> | null;
  if (askedFor3 !== null) {
    const helds = askedFor3.all();
    const vec = pinned(new Vec<Pinned<Buf>>());
    const found = helds.every(item => {
      let buf: Pinned<Buf> | null;
      if (item.kind === HeldKind.Text) {
        const text = item.value;
        const ascii = wholeAscii(text);
        buf = ascii !== null ? Buf.of(ascii) : null;
      } else {
        buf = null;
      }
      if (buf !== null) vec.push(buf);
      return buf !== null;
    });
    keys = found ? vec : null;
  } else {
    keys = null;
  }
  if (keys === null) {
    const bufs = written.all();
    const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
    vec.reserve(bufs.length);
    for (const buf of bufs) vec.push(buf[1]);
    const values = self.valuesOfAnyLasting(vec.all());
    if (values === null) return null;
    return withUndefined(values);
  }
  const bufs = written.all();
  const map2 = pinned(HashMap.default2<Bytes, ExprId, typeof OfBytes4>(OfBytes4));
  for (const buf of bufs) {
    const k = buf[0].bytes();
    const v = buf[1];
    map2.insert(k, v);
  }
  const values = pinned(Distinct.new<Held>());
  for (const key of keys.all()) {
    const isSame2 = map2.lookUp(key.bytes());
    if (isSame2 !== undefined) {
      const valuesOf = self.valuesOf(isSame2);
      if (valuesOf === null) return null;
      for (const value of valuesOf.all()) add(values, value);
    } else {
      add(values, { kind: HeldKind.Primitive, value: { kind: ConstantKind.Undefined } });
    }
  }
  return values.all;
}

const ANYWHERE: [SymbolId, u32] = [SYMBOL_ID_NONE, 0];

function textsOfAnswers(values: Pinned<Vec<Held>>): Pinned<Vec<Held>> | null {
  const all = values.all();
  const vec = pinned(new Vec<Held>());
  let found: boolean = true;
  for (const item of all) {
    let held: Held | null;
    switch (item.kind) {
      case HeldKind.Resolved:
        if (item.second === ResolvedForm.UrlObject) {
          const name = item.first;
          held = { kind: HeldKind.Resolved, first: pinned(name.clone()), second: ResolvedForm.Url };
          break;
        }
        held = cloneHeld(item);
        break;
      case HeldKind.Url: {
        const name = item.value;
        held = { kind: HeldKind.Text, value: hrefOf(name) };
        break;
      }
      default:
        held = null;
    }
    if (held !== null) vec.push(held);
    if (held === null) {
      found = false;
      break;
    }
  }
  return found ? vec : null;
}

function folderOfPath(path: Pinned<Text>): Pinned<Text> | null {
  const isWholePath = path.startsAtOwnDirectory && !path.isFileUrl && path.end === null;
  const slash = immutableLastIndexOfChar(path.start.bytes(), ch("/"));
  if (slash === null) return null;
  const x = cut(path.start.room, slash + 1, path.start.length);
  const isName = !(x.length === 0 || (x.length === 1 && x[0] === ch(".")) || isText(x, ".."));
  if (isWholePath && isName) {
    const base = pinned(Text.whole(cut(path.start.room, 0, slash)));
    return new Text(base.start.moved(), base.end, /* startsAtOwnDirectory */ true, base.isFileUrl);
  }
  return null;
}

function readsImportMetaUrl(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  const kind = callSitesExprKind(hir, fileInSkipTypeAssertions(hir, e));
  if (kind !== null && kind.kind === ExprKindTag.Dot && kind.chain === Chain.No) {
    const obj = kind.obj;
    if (kind.name === url) {
      const exprKind2 = callSitesExprKind(hir, fileInSkipTypeAssertions(hir, obj));
      if (exprKind2 !== null && exprKind2.kind === ExprKindTag.ImportMeta) return true;
    }
  }
  return false;
}

export function namesOwnUrl(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): boolean {
  "use inline";
  return readsImportMetaUrl(hir, e) && !bound.importMetaMayBeModified();
}

function callerUrlPlaceholder(): Text {
  const path = pinned(new Buf());
  for (const item of [letters("./"), STAND_IN] as const) path.add(item);
  return hrefOf(fromOwnDirectory(Text.whole(path.bytes())));
}

function hrefOf(path: Pinned<Text>): Text {
  "use inline";
  const base = pinned(path.clone());
  return new Text(base.start.moved(), base.end, base.startsAtOwnDirectory, /* isFileUrl */ true);
}

function pathInOwnUrl(url: Pinned<Text>): Pinned<Text> | null {
  if (url.isFileUrl && url.startsAtOwnDirectory) {
    const base = pinned(url.clone());
    return new Text(base.start.moved(), base.end, base.startsAtOwnDirectory, /* isFileUrl */ false);
  }
  return null;
}

function fromOwnDirectory(name: Pinned<Text>): Text {
  if (startsWithText(name.start.bytes(), "../")) {
    const all = "./";
    const buf = pinned(new Buf());
    buf.reserve(2);
    for (let i = 0; i < 2; i++) buf.push(all.charCodeAt(i));
    name.start.splice(0, 0, buf);
  }
  name.startsAtOwnDirectory = true;
  return name.moved();
}

function closeOverItself(place: Place, values: Pinned<Vec<Held>>): Pinned<Vec<Held>> | null {
  const held: Held = { kind: HeldKind.BelowItself, value: place };
  const holdsLongerOnes = values.all().some(other => equalsHeld(other, held));
  values.retain(
    value =>
      !equalsHeld(value, { kind: HeldKind.Itself, value: place }) && !equalsHeld(value, { kind: HeldKind.BelowItself, value: place }),
  );
  if (!holdsLongerOnes) return values;
  const values2 = pinned(Distinct.from<Held>(values));
  const end = values2.all.length;
  for (let index = 0; index < end; index++) {
    const item = values2.all.room[index];
    if (item.kind !== HeldKind.Text) return null;
    const text = item.value;
    const below = pinned(text.clone());
    below.push(Text.whole(letters("/")));
    below.push(Text.unknown());
    add(values2, { kind: HeldKind.Text, value: below });
  }
  return values2.all;
}

function mayStepBack(text: Pinned<Text>): boolean {
  const all: Lasting<(Pinned<Buf> | null)[]> = [text.start, text.end];
  let found: boolean = false;
  for (const item of all) {
    if (item === null) continue;
    let char = containsChar(item.bytes(), ch("\\"));
    if (!char) {
      const iterator = split(item.bytes(), letters("/"));
      let holds: boolean = false;
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (isText(next, "..")) {
          holds = true;
          break;
        }
      }
      char = holds;
    }
    if (char) {
      found = true;
      break;
    }
  }
  return found;
}

function wholeAscii(text: Pinned<Text>): Bytes | null {
  "use inline";
  const isWhole = text.end === null && !text.startsAtOwnDirectory;
  return isWhole && isAscii(text.start.bytes()) ? text.start.bytes() : null;
}

function callMethodOfText(text: Bytes, method: Bytes, arguments_: Lasting<Held[]>): Pinned<Buf> | null {
  const length: number = text.length;
  const x = arguments_.length;
  if (isText(method, "trim") && x === 0) {
    let found: usize | null = null;
    let count = 0;
    for (const item of text) {
      let holds: boolean;
      switch (item) {
        case 9:
        case 10:
        case 11:
        case 12:
        case 13:
        case 32:
          holds = true;
          break;
        default:
          holds = false;
      }
      if (!holds) {
        found = count;
        break;
      }
      count++;
    }
    const x2 = found ?? text.length;
    const textCount = text.length;
    let result: usize | null = null;
    for (let item = textCount - 1; item >= 0; item--) {
      const byte = text[item];
      let holds: boolean;
      switch (byte) {
        case 9:
        case 10:
        case 11:
        case 12:
        case 13:
        case 32:
          holds = true;
          break;
        default:
          holds = false;
      }
      if (!holds) {
        result = item;
        break;
      }
    }
    const x3 = Math.min(x2, result !== null ? result + 1 : 0);
    const count2 = text.length;
    let found3: usize | null = null;
    for (let item = count2 - 1; item >= 0; item--) {
      const byte = text[item];
      let holds: boolean;
      switch (byte) {
        case 9:
        case 10:
        case 11:
        case 12:
        case 13:
        case 32:
          holds = true;
          break;
        default:
          holds = false;
      }
      if (!holds) {
        found3 = item;
        break;
      }
    }
    return Buf.of(cut(text, x3, found3 !== null ? found3 + 1 : 0));
  }
  if (isText(method, "trimStart") && x === 0) {
    let found: usize | null = null;
    let count = 0;
    for (const item of text) {
      let holds: boolean;
      switch (item) {
        case 9:
        case 10:
        case 11:
        case 12:
        case 13:
        case 32:
          holds = true;
          break;
        default:
          holds = false;
      }
      if (!holds) {
        found = count;
        break;
      }
      count++;
    }
    return Buf.of(cut(text, found ?? text.length));
  }
  if (isText(method, "trimEnd") && x === 0) {
    const count = text.length;
    let found: usize | null = null;
    for (let item = count - 1; item >= 0; item--) {
      const byte = text[item];
      let holds: boolean;
      switch (byte) {
        case 9:
        case 10:
        case 11:
        case 12:
        case 13:
        case 32:
          holds = true;
          break;
        default:
          holds = false;
      }
      if (!holds) {
        found = item;
        break;
      }
    }
    return Buf.of(cut(text, 0, found !== null ? found + 1 : 0));
  }
  if (isText(method, "toLowerCase") && x === 0) return mappedBytes(text, lower);
  if (isText(method, "toUpperCase") && x === 0) return mappedBytes(text, upper);
  if ((isText(method, "replace") || isText(method, "replaceAll")) && x === 2) {
    const index = 1 as usize;
    const held = index < arguments_.length ? arguments_[index] : null;
    const bytes = held !== null && held.kind === HeldKind.Text ? wholeAscii(held.value) : null;
    if (bytes === null) return null;
    const replacement = bytes;
    const x2 = arguments_[0];
    let pattern: Bytes;
    if (x2.kind === HeldKind.PlainPattern && isText(method, "replace")) {
      const letters = x2.letters;
      if (x2.isAtEnd && !containsChar(replacement, ch("$"))) {
        const kept = stripSuffixBytes(text, letters.bytes());
        return kept !== null ? concat(kept, replacement) : Buf.of(text);
      }
      pattern = letters.bytes();
    } else {
      const index = 0 as usize;
      const held = index < arguments_.length ? arguments_[index] : null;
      const bytes = held !== null && held.kind === HeldKind.Text ? wholeAscii(held.value) : null;
      if (bytes === null) return null;
      pattern = bytes;
    }
    if (pattern.length === 0 || containsChar(replacement, ch("$"))) return null;
    const made = pinned(new Buf(text.length));
    let rest = text;
    for (;;) {
      const at = indexOf(rest, pattern);
      if (at === null) break;
      made.add(cut(rest, 0, at));
      made.add(replacement);
      rest = cut(rest, at + pattern.length);
      if (isText(method, "replace")) break;
    }
    made.add(rest);
    return made;
  }
  if (isText(method, "slice") && x <= 2) {
    const index = 0 as usize;
    const leftOut: number = 0;
    const held = index < arguments_.length ? arguments_[index] : null;
    let x2: number | null;
    if (held === null || (held !== null && held.kind === HeldKind.Primitive && held.value.kind === ConstantKind.Undefined)) {
      x2 = leftOut;
    } else {
      done3: {
        if (held !== null && held.kind === HeldKind.Primitive && held.value.kind === ConstantKind.Number) {
          const place = held.value.value;
          if (numberFract(+place) === 0) {
            x2 = place;
            break done3;
          }
        }
        x2 = null;
      }
    }
    if (x2 === null) return null;
    const place = x2;
    const start: number = place < 0 ? numberMax(+(length + place), +0) : numberMin(+place, +length);
    const index2 = 1 as usize;
    const held2 = index2 < arguments_.length ? arguments_[index2] : null;
    let place2: number | null;
    if (held2 === null || (held2 !== null && held2.kind === HeldKind.Primitive && held2.value.kind === ConstantKind.Undefined)) {
      place2 = length;
    } else {
      done3: {
        if (held2 !== null && held2.kind === HeldKind.Primitive && held2.value.kind === ConstantKind.Number) {
          const place = held2.value.value;
          if (numberFract(+place) === 0) {
            place2 = place;
            break done3;
          }
        }
        place2 = null;
      }
    }
    if (place2 === null) return null;
    const end: number = place2 < 0 ? numberMax(+(length + place2), +0) : numberMin(+place2, +length);
    return Buf.of(cut(text, usizeOfFloat(start), usizeOfFloat(numberMax(+end, +start))));
  }
  if (isText(method, "substring") && x <= 2) {
    const index = 0 as usize;
    const leftOut: number = 0;
    const held = index < arguments_.length ? arguments_[index] : null;
    let x2: number | null;
    if (held === null || (held !== null && held.kind === HeldKind.Primitive && held.value.kind === ConstantKind.Undefined)) {
      x2 = leftOut;
    } else {
      done3: {
        if (held !== null && held.kind === HeldKind.Primitive && held.value.kind === ConstantKind.Number) {
          const place = held.value.value;
          if (numberFract(+place) === 0) {
            x2 = place;
            break done3;
          }
        }
        x2 = null;
      }
    }
    if (x2 === null) return null;
    const one = numberClamp(+x2, +0, +length);
    const index2 = 1 as usize;
    const held2 = index2 < arguments_.length ? arguments_[index2] : null;
    let x3: number | null;
    if (held2 === null || (held2 !== null && held2.kind === HeldKind.Primitive && held2.value.kind === ConstantKind.Undefined)) {
      x3 = length;
    } else {
      done3: {
        if (held2 !== null && held2.kind === HeldKind.Primitive && held2.value.kind === ConstantKind.Number) {
          const place = held2.value.value;
          if (numberFract(+place) === 0) {
            x3 = place;
            break done3;
          }
        }
        x3 = null;
      }
    }
    if (x3 === null) return null;
    const other = numberClamp(+x3, +0, +length);
    return Buf.of(cut(text, usizeOfFloat(numberMin(+one, +other)), usizeOfFloat(numberMax(+one, +other))));
  }
  return null;
}

/** `"pages/NAME.html".replace("NAME", name)` */
function replaceByUnknown(text: Pinned<Text>, method: Bytes, arguments_: Lasting<Held[]>): Pinned<Text> | null {
  if (!(arguments_.length === 2 && arguments_[0].kind === HeldKind.Text && arguments_[1].kind === HeldKind.Text)) return null;
  const replaced = getValueOfHeld_2(arguments_[0]);
  const replacement = getValueOfHeld_2(arguments_[1]);
  if (text.end !== null || replaced.end !== null || replaced.start.length === 0) return null;
  if (replacement.end === null) return null;
  const first = indexOf(text.start.bytes(), replaced.start.bytes());
  if (first === null) return null;
  let last: usize;
  if (isText(method, "replace")) {
    last = first;
  } else {
    const lastIndex = lastIndexOf(text.start.bytes(), replaced.start.bytes());
    if (lastIndex === null) return null;
    last = lastIndex;
  }
  const base = pinned(text.clone());
  return new Text(
    Buf.of(cut(text.start.room, 0, first)),
    /* end */ Buf.of(cut(text.start.room, last + replaced.start.length, text.start.length)),
    base.startsAtOwnDirectory,
    base.isFileUrl,
  );
}

function callMethodOfPathBelowOwnDirectory(text: Pinned<Text>, method: Bytes, arguments_: Lasting<Held[]>): Pinned<Text> | null {
  const belowFolder = stripPrefix(text.start.bytes(), ".");
  if (belowFolder === null) return null;
  if (text.end !== null || !startsWithText(belowFolder, "/") || !isAscii(belowFolder)) return null;
  let cutsEndAlone = isText(method, "slice");
  if (cutsEndAlone) {
    done: {
      if (
        arguments_.length === 2 &&
        arguments_[0].kind === HeldKind.Primitive &&
        getValueOfHeld_3(arguments_[0]).kind === ConstantKind.Number &&
        arguments_[1].kind === HeldKind.Primitive &&
        getValueOfHeld_3(arguments_[1]).kind === ConstantKind.Number
      ) {
        const start = getValueOfConstant_2(getValueOfHeld_3(arguments_[0]));
        const end = getValueOfConstant_2(getValueOfHeld_3(arguments_[1]));
        if (start === 0 && end < 0) {
          cutsEndAlone = true;
          break done;
        }
      }
      cutsEndAlone = false;
    }
  }
  if (!cutsEndAlone && !(isText(method, "replace") || isText(method, "replaceAll"))) return null;
  const made = callMethodOfText(belowFolder, method, arguments_);
  if (made === null) return null;
  if (!startsWithText(made.bytes(), "/") || isSame(made.bytes(), belowFolder)) return null;
  const base = pinned(text.clone());
  return new Text(/* start */ concat(letters("."), made.bytes()), base.end, base.startsAtOwnDirectory, base.isFileUrl);
}

function findPlainPattern(pattern: Bytes): Held | null {
  const written2 = stripSuffix(pattern, "$");
  let written: Bytes;
  let isAtEnd: boolean;
  if (written2 !== null && !endsWithText(written2, "\\")) {
    written = written2;
    isAtEnd = true;
  } else {
    written = pattern;
    isAtEnd = false;
  }
  const letters = pinned(new Buf(written.length));
  let bytes = written;
  for (;;) {
    const left = bytes;
    if (left.length > 0) bytes = cut(left, 1);
    if (left.length === 0) break;
    const byte = left[0];
    if (byte === ch("\\")) {
      const left = bytes;
      if (left.length > 0) bytes = cut(left, 1);
      if (left.length === 0) return null;
      const escaped = left[0];
      if (escaped === ch(".") || escaped === ch("/") || escaped === ch("-")) letters.push(escaped);
      else return null;
    } else if (byte === ch("-") || byte === ch("_")) {
      letters.push(byte);
    } else if (isAsciiAlphanumeric(byte)) {
      letters.push(byte);
    } else {
      return null;
    }
  }
  return letters.length !== 0 ? { kind: HeldKind.PlainPattern, letters, isAtEnd } : null;
}

function isChangedByTrim(text: Pinned<Text>): boolean {
  const end = text.end;
  const last =
    end !== null
      ? end.length > 0
        ? end.room[end.length - 1]
        : null
      : text.start.length > 0
        ? text.start.room[text.start.length - 1]
        : null;
  const byte = text.start.length > 0 ? text.start.room[0] : null;
  return (
    !(byte !== null && isAsciiGraphic(byte)) || !((last !== null && isAsciiGraphic(last)) || (text.end !== null && text.end.length === 0))
  );
}

function nameFromUrlOfFolder(folder: Bytes, text: Pinned<Text>): Pinned<Text> | null {
  const end = text.end;
  const all: Lasting<Pinned<Buf>[]> = end !== null ? [end] : [];
  if (text.startsAtOwnDirectory || startsWithText(text.start.bytes(), "/")) return null;
  let found: boolean = true;
  outer: {
    for (const item of text.start.bytes()) {
      let asciiAlphanumeric = isAsciiAlphanumeric(item);
      if (!asciiAlphanumeric) {
        switch (item) {
          case 46:
          case 47:
          case 45:
          case 95:
          case 126:
          case 64:
          case 43:
            asciiAlphanumeric = true;
            break;
          default:
            asciiAlphanumeric = false;
        }
      }
      if (!asciiAlphanumeric) {
        found = false;
        break outer;
      }
    }
    for (const part of all) {
      for (const item of part.bytes()) {
        let asciiAlphanumeric = isAsciiAlphanumeric(item);
        if (!asciiAlphanumeric) {
          switch (item) {
            case 46:
            case 47:
            case 45:
            case 95:
            case 126:
            case 64:
            case 43:
              asciiAlphanumeric = true;
              break;
            default:
              asciiAlphanumeric = false;
          }
        }
        if (!asciiAlphanumeric) {
          found = false;
          break outer;
        }
      }
    }
  }
  if (!found) return null;
  if (text.start.length === 0 && isText(folder, "./")) return null;
  const name = pinned(text.clone());
  const last = pinned(new RSplit(new Split<u8, Bytes>(name.start.bytes(), given => given === ch("/"), false))).value.nextBack();
  if (name.end === null && last !== null && ((last.length === 1 && last[0] === ch(".")) || isText(last, ".."))) name.start.push(ch("/"));
  if (isText(folder, "./") && startsWithText(name.start.bytes(), "../")) return name;
  const rest = stripPrefix(name.start.bytes(), "./");
  const below: Pinned<Buf> | null = rest !== null ? Buf.of(rest) : null;
  name.start.become(concat(folder, (below ?? name.start).bytes()));
  return name;
}

function someText(): Vec<Held> {
  "use inline";
  return vecOf<Held>([{ kind: HeldKind.Text, value: Text.unknown() }]);
}

function isProcessModule(specifier: SemaAtom): boolean {
  "use inline";
  return specifier === KNOWN_process || specifier === node_process;
}

function isLoop(statement: StmtKind): boolean {
  "use inline";
  switch (statement.kind) {
    case StmtKindTag.For:
    case StmtKindTag.ForIn:
    case StmtKindTag.ForOf:
    case StmtKindTag.While:
    case StmtKindTag.DoWhile:
      return true;
    default:
      return false;
  }
}

function readPlace(places: Lasting<Pinned<Vec<Held>>[]>, keys: Lasting<Pinned<Buf>[]> | null): Pinned<Vec<Held>> | null {
  const values = pinned(Distinct.new<Held>());
  if (keys === null) {
    for (const part of places) {
      for (const item of part.all()) add(values, cloneHeld(item));
    }
    add(values, { kind: HeldKind.Primitive, value: { kind: ConstantKind.Undefined } });
    return values.all;
  }
  for (const key of keys) {
    const bytes = key.bytes();
    if (!isUtf8(bytes)) return null;
    const index = parseUsize(latin1(bytes), 10);
    if (index === null) return null;
    if (index < places.length) {
      const place = places[index];
      for (const item of place.all()) add(values, cloneHeld(item));
    } else {
      add(values, { kind: HeldKind.Primitive, value: { kind: ConstantKind.Undefined } });
    }
  }
  return values.all;
}

export function mayChangeOrHandOnItsObject(key: Bytes): boolean {
  if (
    isText(key, "__defineGetter__") ||
    isText(key, "__defineSetter__") ||
    isText(key, "__lookupGetter__") ||
    isText(key, "__lookupSetter__") ||
    isText(key, "__proto__") ||
    isText(key, "constructor") ||
    isText(key, "toLocaleString") ||
    isText(key, "toString") ||
    isText(key, "valueOf")
  )
    return true;
  return false;
}

function isMemberOfEveryObject(key: Bytes): boolean {
  if (
    isText(key, "__defineGetter__") ||
    isText(key, "__defineSetter__") ||
    isText(key, "__lookupGetter__") ||
    isText(key, "__lookupSetter__") ||
    isText(key, "__proto__") ||
    isText(key, "constructor") ||
    isText(key, "hasOwnProperty") ||
    isText(key, "isPrototypeOf") ||
    isText(key, "propertyIsEnumerable") ||
    isText(key, "toLocaleString") ||
    isText(key, "toString") ||
    isText(key, "valueOf")
  )
    return true;
  return false;
}

class ThrownVecAlternativesHeld {
  constructor(readonly error: Pinned<Vec<Held>>) {}
}

class OfAlternativesMemberName {
  static hashOne(self: MemberName): u64 {
    "use inline";
    return partsHashOne<MemberName>(self, memberNameHash_364);
  }

  static eq(self: MemberName, other: MemberName): boolean {
    "use inline";
    return memberNameEq(self, other);
  }
}

export class OfFollowerMode {
  static hashOne(self: FollowerMode): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: FollowerMode, other: FollowerMode): boolean {
    "use inline";
    return self.eq(other);
  }
}

export class OfFollowedKey {
  static hashOne(self: FollowedKey): u64 {
    "use inline";
    return partsHashOne<FollowedKey>(self, followedKeyHash_709);
  }

  static eq(self: FollowedKey, other: FollowedKey): boolean {
    "use inline";
    return followedKeyEq(self, other);
  }
}
