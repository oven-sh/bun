"use on demand";
"use among threads";
import { unreachable } from "../../../../rust/core.ts";
import { ThrownUsize, lastPositionFrom } from "../../../../rust/lists.ts";
import { type Aim, Ptr, aim, aimed, boxed } from "../../../../rust/pointers.ts";
import { Records } from "../../../../rust/records.ts";
import { makeOnce } from "../../../../rust/threads.ts";
import { Vec, mappedList, partitionPoint, pinned, searchBy, sortPart, vecCopied, vecOf } from "../../../../rust/vec.ts";
import { catchUp, subarray, u64 } from "dough";
import { typeOfExpr } from "../../../ahead.ts";
import { u32Cmp } from "../../../common/answers.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { __proto__ } from "../../atom.ts";
import {
  ClassDeclarationKind,
  ClassMember,
  type ClassMemberSource,
  ClassMemberSourceKind,
  type ClassParent,
  ClassParentKind,
  type ClassRef,
  ClassShape,
  type FunctionRef,
  GaveUp,
  type MemberName,
  ObjectMemberKind,
  OfAnswersMemberName,
  OfFunctionRef,
  PositionTypes,
  QueryLimit,
  ThrownGaveUp,
  equalsClassParent,
} from "./answers.ts";
import { isEvaluatedBeforeReturns, isEvaluatedInEveryConstruction } from "./class-stores.ts";
import { handsThisOn, isHeldByNameOrReturned, isUsedLikeConstructor } from "./constructor-evidence.ts";
import type { Queries } from "./inferred-from-use.ts";
import { memberName } from "./member-types.ts";
import {
  type EndsOfArguments,
  type FunctionCall,
  type LinkEnd,
  LinkEndKind,
  OfPrototypeLinksLinkEnd,
  PrototypeLink,
  type PrototypeLinks,
  endFinder,
  equalsLinkEnd,
  linkEndAsParent,
  listIn,
  prototypeLinks,
} from "./prototype-links.ts";
import { ask, list, noteWalkEndedBy, ownConstructorFunctionShape, queriesLimit, resolved } from "./queries.ts";
import { checkerHir } from "../index.ts";
import {
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  type FnId,
  FnKind,
  type Func,
  PropKeyKind,
  PropKind,
  exprIdSome,
  fnIdCmp,
  propIdFrom,
} from "../../hir.ts";
import { fileInRuntimePropertyKey } from "../../hir/runtime-syntax.ts";
import type { FileInInArena } from "../../node.ts";
import type { FileId } from "../../program.ts";
import { TYPE_ID_ANY, type TypeId } from "../../types.ts";
import { sharedSortByKey } from "../../util.ts";

class ToDeclaredOfParentsOfParameter extends Ptr<LinkEnd | null> {
  constructor(private readonly it: Pinned<ParentsOfParameter>) {
    super();
  }

  get(): LinkEnd | null {
    return this.it.declared;
  }

  set(x: LinkEnd | null): void {
    this.it.declared = x;
  }
}

class ToParameterOfParentsOfParameter extends Ptr<LinkEnd | null> {
  constructor(private readonly it: Pinned<ParentsOfParameter>) {
    super();
  }

  get(): LinkEnd | null {
    return this.it.parameter;
  }

  set(x: LinkEnd | null): void {
    this.it.parameter = x;
  }
}

class FunctionLink implements Value {
  constructor(
    readonly child: FnId,
    readonly parent: ClassParent | null,
  ) {}
}

export class LinkedFunctions implements Value {
  constructor(
    readonly links: Lasting<FunctionLink[]>,
    readonly ends: Lasting<FnId[]>,
  ) {}

  static new(file: FileId, links: Lasting<PrototypeLink[]>): LinkedFunctions {
    const ofFunctions = pinned(new Vec<FunctionLink>());
    const ends = pinned(new Vec<u32>());
    for (const link of links) {
      const linkEnd = link.parent;
      if (linkEnd !== null) {
        const fnId =
          linkEnd.kind === LinkEndKind.Declaration &&
          linkEnd.value.kind === ClassDeclarationKind.Function &&
          linkEnd.value.value.file === file
            ? linkEnd.value.value.function_
            : null;
        if (fnId !== null) ends.push(fnId);
      }
      const end = link.child;
      const fnId =
        end.kind === LinkEndKind.Declaration && end.value.kind === ClassDeclarationKind.Function && end.value.value.file === file
          ? end.value.value.function_
          : null;
      if (fnId === null) continue;
      ends.push(fnId);
      if (link.isPlainLiteral) continue;
      const prototypeLinksLinkEnd = link.parent;
      const parent = prototypeLinksLinkEnd !== null ? linkEndAsParent(prototypeLinksLinkEnd) : null;
      ofFunctions.push(new FunctionLink(fnId, parent));
    }
    sharedSortByKey(ofFunctions.all(), link => link.child, u32Cmp);
    sortPart(ends.room, 0, ends.length, (x, y) => fnIdCmp(x, y));
    ends.dedup((x, y) => x === y);
    return new LinkedFunctions(listIn(ofFunctions.all()), listIn(ends.all()));
  }

  linksOf(function_: FnId): Lasting<FunctionLink[]> {
    const links = this.links;
    const start = partitionPoint(links, 0, links.length, link => fnIdCmp(link.child, function_) < 0);
    const len = partitionPoint(links, start, links.length, link => link.child === function_);
    return subarray(links, start, start + len);
  }

  findOnlyParent(function_: FnId): ClassParent | null {
    let links = this.linksOf(function_);
    const left = links;
    if (left.length > 0) links = subarray(left, 1);
    if (left.length === 0) return null;
    const parent = left[0].parent;
    if (parent === null) return null;
    let found: boolean = true;
    for (;;) {
      const left = links;
      if (left.length === 0) break;
      links = subarray(left, 1);
      const leftParent = left[0].parent;
      if (!(leftParent !== null && equalsClassParent(leftParent, parent))) {
        found = false;
        break;
      }
    }
    return found ? parent : null;
  }

  isEnd(function_: FnId): boolean {
    "use inline";
    return !(searchBy(this.ends, x => fnIdCmp(x, function_)) instanceof ThrownUsize);
  }
}

class ParentsOfParameter implements Value {
  constructor(
    public declared: LinkEnd | null,
    public parameter: LinkEnd | null,
    public isUnknown: boolean,
  ) {}

  moved(): ParentsOfParameter {
    return new ParentsOfParameter(this.declared, this.parameter, this.isUnknown);
  }

  become(this: Pinned<ParentsOfParameter>, other: ParentsOfParameter): void {
    this.declared = other.declared;
    this.parameter = other.parameter;
    this.isUnknown = other.isUnknown;
  }

  static default(): ParentsOfParameter {
    return new ParentsOfParameter(null, null, false);
  }
}

class LinksOfParameters implements Value {
  constructor(
    readonly links: Inline<Pinned<Vec<PrototypeLink>>>,
    readonly parents: Inline<
      Pinned<HashMap<LinkEnd, Pinned<ParentsOfParameter>, typeof OfPrototypeLinksLinkEnd, Records<ParentsOfParameter>>>
    >,
  ) {}

  moved(): LinksOfParameters {
    return new LinksOfParameters(this.links.moved(), this.parents.moved());
  }

  become(this: Pinned<LinksOfParameters>, other: LinksOfParameters): void {
    this.links.become(other.links);
    this.parents.become(other.parents);
  }

  static default(): LinksOfParameters {
    "use inline";
    return new LinksOfParameters(new Vec<PrototypeLink>(), HashMap.default2_2(OfPrototypeLinksLinkEnd));
  }

  add(this: Pinned<LinksOfParameters>, link: PrototypeLink): boolean {
    if (link.isPlainLiteral) {
      const isNew = !this.links.all().some(other => other.equals(link));
      if (isNew) this.links.push(link);
      return isNew;
    }
    const parents = this.parents.getOrInsertWith(link.child, () => ParentsOfParameter.default());
    if (parents.isUnknown) return false;
    const parent = link.parent;
    const kept: Aim<LinkEnd | null> =
      parent !== null && parent.kind === LinkEndKind.Parameter
        ? new ToParameterOfParentsOfParameter(parents)
        : new ToDeclaredOfParentsOfParameter(parents);
    if (link.parent !== null) {
      const linkEnd: LinkEnd | null = aimed(kept);
      if (linkEnd === null || link.parent === null ? linkEnd === null && link.parent === null : equalsLinkEnd(linkEnd, link.parent))
        return false;
    }
    const isFirstOfItsKind = link.parent !== null && aimed<LinkEnd | null>(kept) === null;
    aim<LinkEnd | null>(kept, link.parent);
    parents.isUnknown = !isFirstOfItsKind;
    const linkParent = link.parent;
    this.links.push(new PrototypeLink(link.child, linkParent !== null && isFirstOfItsKind ? linkParent : null, false));
    return true;
  }

  list(this: Pinned<LinksOfParameters>): Vec<PrototypeLink> {
    const all = this.links.all();
    const vec = pinned(new Vec<PrototypeLink>());
    for (const item of all) {
      if (item.parent !== null) {
        if (!!this.parents.rows.values.room[this.parents.find(item.child)!].isUnknown) continue;
      }
      vec.push(item);
    }
    return vec.moved();
  }
}

class CallOfHelperClosedWithIt implements Value {
  constructor(
    public caller: usize,
    public call: FunctionCall,
    public arguments_: Pinned<EndsOfArguments> | null,
    public linksTaken: usize,
  ) {}

  moved(): CallOfHelperClosedWithIt {
    return new CallOfHelperClosedWithIt(this.caller, this.call, this.arguments_, this.linksTaken);
  }

  become(this: Pinned<CallOfHelperClosedWithIt>, other: CallOfHelperClosedWithIt): void {
    this.caller = other.caller;
    this.call = other.call;
    this.arguments_ = other.arguments_;
    this.linksTaken = other.linksTaken;
  }
}

function addLinksAppliedTo(
  arguments_: Pinned<EndsOfArguments>,
  caller: FunctionRef,
  ofCallee: Lasting<PrototypeLink[]>,
  links: Pinned<LinksOfParameters>,
): boolean {
  let saysMore: boolean = false;
  for (const link of ofCallee) {
    const link2 = arguments_.applyTo(link);
    if (link2 === null) continue;
    const child = link2.child;
    const isOfFunction = child.kind === LinkEndKind.Parameter && child.function_ === caller.function_;
    if (isOfFunction) {
      const more = links.add(link2);
      saysMore ||= more;
    }
  }
  return saysMore;
}

class HelperOnTheWay implements Value {
  constructor(
    readonly function_: FunctionRef,
    readonly calls: Lasting<[FnId, FunctionCall][]>,
    readonly nextCall: usize,
    readonly number: u32,
    readonly lowestNumberLedBackTo: u32,
  ) {}

  withNextCall(value: usize): HelperOnTheWay {
    "use inline";
    return new HelperOnTheWay(this.function_, this.calls, /* nextCall */ value, this.number, this.lowestNumberLedBackTo);
  }

  withLowestNumberLedBackTo(value: u32): HelperOnTheWay {
    "use inline";
    return new HelperOnTheWay(this.function_, this.calls, this.nextCall, this.number, /* lowestNumberLedBackTo */ value);
  }
}

function canBeConstructorFunction(function_: Func): boolean {
  "use inline";
  const kind = function_.kind;
  return (kind === FnKind.Decl || kind === FnKind.Expr) && (function_.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) === 0;
}

function findPosition(hir: Pinned<FileInInArena>, source: ClassMemberSource): u32 {
  switch (source.kind) {
    case ClassMemberSourceKind.Member: {
      const member = source.value;
      return hir.members[member].namePos;
    }
    case ClassMemberSourceKind.ParameterProperty: {
      const parameter = source.value;
      return hir.params[parameter].pos;
    }
    case ClassMemberSourceKind.ThisStore: {
      const store = source.value;
      return hir.exprs[store].pos;
    }
    case ClassMemberSourceKind.PrototypeStore: {
      const store = source.value;
      return hir.exprs[store].pos;
    }
    case ClassMemberSourceKind.StaticStore: {
      const store = source.value;
      return hir.exprs[store].pos;
    }
  }
}

function findStoreIntoThis(member: ClassMember): ExprId | null {
  "use inline";
  const source = member.source;
  if (source.kind === ClassMemberSourceKind.ThisStore) {
    const store = source.value;
    if (!member.isStatic) return store;
  }
  return null;
}

class MembersByPosition implements Value {
  constructor(
    readonly instanceNames: Inline<Pinned<HashSet<MemberName, typeof OfAnswersMemberName>>>,
    readonly byPosition: Inline<Pinned<Vec<[u32, ClassMember]>>>,
    readonly namesStoredInPrototype: Inline<Pinned<Vec<MemberName>>>,
  ) {}

  add(this: Pinned<MembersByPosition>, position: u32, member: ClassMember): void {
    "use inline";
    if (this.instanceNames.insert(member.name)) this.byPosition.push([position, member]);
  }
}

export function constructorFunctionParent(self: Pinned<Queries>, function_: FunctionRef): ClassParent | null {
  const parent = findLinkedParent(self, function_);
  if (parent === null) return null;
  let ancestor = parent;
  const end = queriesLimit(self, QueryLimit.ConstructorParentsFollowed);
  for (let i: u64 = 0n; i < end; i++) {
    let above: ClassParent | null;
    switch (ancestor.kind) {
      case ClassParentKind.Declared:
        if (ancestor.value.kind === ClassDeclarationKind.Function) {
          const linked = ancestor.value.value;
          above = findLinkedParent(self, linked);
          break;
        }
        if (ancestor.value.kind === ClassDeclarationKind.Class) {
          const class_ = ancestor.value.value;
          above = classParent(self, class_);
          break;
        }
        unreachable();
      case ClassParentKind.Library:
        above = null;
        break;
    }
    if (above !== null) ancestor = above;
    else return parent;
  }
  noteWalkEndedBy(self, QueryLimit.ConstructorParentsFollowed);
  return null;
}

function classParent(self: Pinned<Queries>, class_: ClassRef): ClassParent | null {
  const heritage = exprIdSome(checkerHir(self.c, class_.file).classes[class_.class_].extends_);
  if (heritage === null) return null;
  const ends = endFinder(self, class_.file);
  const parameter = ends.findEnd(heritage);
  if (parameter === null) return null;
  let parent: LinkEnd;
  if (parameter.kind === LinkEndKind.Parameter) {
    const calls = prototypeLinks(self, class_.file).calls;
    const onlyEndPassed = ends.findOnlyEndPassed(calls, parameter);
    if (onlyEndPassed === null) return null;
    parent = onlyEndPassed;
  } else {
    parent = parameter;
  }
  const parent2 = linkEndAsParent(parent);
  if (parent2 === null) return null;
  return !equalsClassParent(parent2, { kind: ClassParentKind.Declared, value: { kind: ClassDeclarationKind.Class, value: class_ } })
    ? parent2
    : null;
}

function isEndOfPrototypeLink(self: Pinned<Queries>, function_: FunctionRef): boolean {
  return linkedFunctions(self, function_.file).isEnd(function_.function_);
}

function findLinkedParent(self: Pinned<Queries>, function_: FunctionRef): ClassParent | null {
  return linkedFunctions(self, function_.file).findOnlyParent(function_.function_);
}

function linkedFunctions(self: Pinned<Queries>, file: FileId): LinkedFunctions {
  const ofFile = prototypeLinks(self, file);
  makeOnce(ofFile.linkedFunctionsAt, 0, () => computeLinkedFunctions(self, file, ofFile));
  catchUp();
  return ofFile.linkedFunctionsAt[0]!;
}

function computeLinkedFunctions(self: Pinned<Queries>, file: FileId, ofFile: Pinned<PrototypeLinks>): LinkedFunctions {
  const ends = endFinder(self, file);
  const links = pinned(vecCopied<PrototypeLink>(ofFile.linksOfDeclarations));
  for (const call of ofFile.calls) {
    const ofParameters = findLinksOfParameters(self, call.callee);
    if (ofParameters === null) continue;
    if (ofParameters.length === 0) continue;
    const arguments_ = pinned(ends.findEndsOfArguments(call));
    for (const ofParameter of ofParameters) {
      const link = arguments_.applyTo(ofParameter);
      if (link === null) continue;
      if (link.child.kind !== LinkEndKind.Declaration) continue;
      links.push(link);
    }
  }
  const prototypeLinks = links.all();
  for (let i = 0; i < prototypeLinks.length; i++) {
    const parent = prototypeLinks[i].parent;
    if (parent !== null && parent.kind === LinkEndKind.Parameter) {
      const passed = ends.findOnlyEndPassed(ofFile.calls, parent);
      if (passed !== null) prototypeLinks[i] = prototypeLinks[i].withParent(passed);
    }
  }
  return LinkedFunctions.new(file, links.all());
}

function linksOrHandsOnItsParameters(self: Pinned<Queries>, function_: FunctionRef): boolean {
  "use inline";
  const ofFile = prototypeLinks(self, function_.file);
  return ofFile.linksOfParametersOf(function_.function_).length !== 0 || ofFile.callsPassingParametersOf(function_.function_).length !== 0;
}

function linksOfParametersFound(self: Pinned<Queries>, function_: FunctionRef): Lasting<PrototypeLink[]> | null {
  "use inline";
  const ofFile = prototypeLinks(self, function_.file);
  return ofFile.linksOfParametersFollowedOf(function_.function_);
}

function findLinksOfParameters(self: Pinned<Queries>, asked: FunctionRef): Lasting<PrototypeLink[]> | null {
  if (!linksOrHandsOnItsParameters(self, asked)) return null;
  const found = linksOfParametersFound(self, asked);
  if (found !== null) return found;
  const numbers = pinned(HashMap.default2<FunctionRef, u32, typeof OfFunctionRef>(OfFunctionRef));
  const open = pinned(new Vec<FunctionRef>());
  const way = pinned(new Vec<HelperOnTheWay>());
  let entered: FunctionRef | null = asked;
  for (;;) {
    const function_ = entered;
    entered = null;
    if (function_ !== null) {
      const number = numbers.rows.keys.length >>> 0;
      numbers.insert(function_, number);
      open.push(function_);
      const ofFile = prototypeLinks(self, function_.file);
      way.push(new HelperOnTheWay(function_, ofFile.callsPassingParametersOf(function_.function_), /* nextCall */ 0, number, number));
    }
    const last = way.length - 1;
    if (way.length === 0) break;
    const all = way.room[last].calls;
    const at = way.room[last].nextCall;
    if (at < all.length) {
      const call = all[at][1];
      way.room[last] = way.room[last].withNextCall(way.room[last].nextCall + 1);
      const number = numbers.lookUp(call.callee);
      if (number !== undefined) {
        if (linksOfParametersFound(self, call.callee) === null) {
          const last = way.length - 1;
          if (way.length > 0)
            way.room[last] = way.room[last].withLowestNumberLedBackTo(Math.min(way.room[last].lowestNumberLedBackTo, number));
        }
      } else if (linksOrHandsOnItsParameters(self, call.callee) && linksOfParametersFound(self, call.callee) === null) {
        entered = call.callee;
      }
      continue;
    }
    if (way.length === 0) break;
    const left = way.pop();
    const wayLast = way.length - 1;
    if (way.length > 0)
      way.room[wayLast] = way.room[wayLast].withLowestNumberLedBackTo(
        Math.min(way.room[wayLast].lowestNumberLedBackTo, left.lowestNumberLedBackTo),
      );
    if (left.lowestNumberLedBackTo === left.number) {
      const functionRefs = open.all();
      const first = lastPositionFrom(0, functionRefs.length, i => functionRefs[i].equals(left.function_));
      const together = pinned(open.splitOff(first!));
      closeHelpersThatLeadBackToOneAnother(self, together.all());
    }
  }
  return linksOfParametersFound(self, asked);
}

function addLinksOfCallee(
  self: Pinned<Queries>,
  caller: FunctionRef,
  call: FunctionCall,
  ofCallee: Lasting<PrototypeLink[]>,
  links: Pinned<LinksOfParameters>,
): void {
  "use inline";
  if (ofCallee.length !== 0) {
    const arguments_ = pinned(endFinder(self, caller.file).findEndsOfArguments(call));
    addLinksAppliedTo(arguments_, caller, ofCallee, links);
  }
}

function closeHelpersThatLeadBackToOneAnother(self: Pinned<Queries>, together: Lasting<FunctionRef[]>): void {
  let places: Pinned<HashMap<FunctionRef, usize, typeof OfFunctionRef>>;
  if (together.length === 1) {
    places = HashMap.default2(OfFunctionRef);
  } else {
    const count = together.length;
    const map = pinned(HashMap.default2<FunctionRef, usize, typeof OfFunctionRef>(OfFunctionRef));
    for (let i = 0; i < count; i++) {
      const k = together[i];
      map.insert(k, i);
    }
    places = map;
  }
  const places2 = places;
  const linksOf = pinned(new Records<LinksOfParameters>());
  const x = (): Pinned<LinksOfParameters> => {
    return LinksOfParameters.default();
  };
  linksOf.resizeWith(together.length, x);
  const callersOf = pinned(new Vec<Pinned<Records<CallOfHelperClosedWithIt>>>());
  const x2 = (): Pinned<Records<CallOfHelperClosedWithIt>> => {
    return new Records<CallOfHelperClosedWithIt>();
  };
  callersOf.resizeWith(together.length, x2);
  const waiting = pinned(new Vec<usize>());
  for (let place = 0; place < together.length; place++) {
    const function_ = together[place];
    const ofFile = prototypeLinks(self, function_.file);
    const all = ofFile.linksOfParametersOf(function_.function_);
    for (const [, link] of all) linksOf.room[place].add(link);
    const callsPassingParametersOf = ofFile.callsPassingParametersOf(function_.function_);
    for (const [, call] of callsPassingParametersOf) {
      const callFunction = call.callee;
      let callee: usize | null;
      if (together.length === 1) {
        const only = together[0];
        callee = only.equals(callFunction) ? 0 : null;
      } else {
        callee = places2.get(callFunction);
      }
      if (callee !== null) {
        callersOf.room[callee].push(new CallOfHelperClosedWithIt(/* caller */ place, call, /* arguments_ */ null, /* linksTaken */ 0));
      } else {
        const ofCallee = linksOfParametersFound(self, call.callee);
        if (ofCallee !== null) addLinksOfCallee(self, function_, call, ofCallee, linksOf.room[place]);
      }
    }
  }
  const all = callersOf.all();
  const hasCallers = pinned(new Vec<boolean>());
  hasCallers.reserve(all.length);
  for (const item of all) hasCallers.push(item.length !== 0);
  const isWaiting = pinned(hasCallers.clone());
  const end = together.length;
  for (let item = 0; item < end; item++) {
    if (!hasCallers.room[item]) continue;
    waiting.push(item);
  }
  while (waiting.length > 0) {
    const callee = waiting.pop();
    isWaiting.room[callee] = false;
    for (const item of callersOf.room[callee].all()) {
      const linksOfLinks = linksOf.room[callee].links;
      const newLinks = pinned(vecCopied(subarray(linksOfLinks.room, item.linksTaken, linksOfLinks.length)));
      if (newLinks.length === 0) continue;
      item.linksTaken += newLinks.length;
      const caller = together[item.caller];
      if (item.arguments_ === null) item.arguments_ = endFinder(self, caller.file).findEndsOfArguments(item.call);
      const arguments_ = item.arguments_;
      const at = item.caller;
      const links = linksOf.room[at];
      const saysMore = addLinksAppliedTo(arguments_, caller, newLinks.all(), links);
      if (saysMore && hasCallers.room[item.caller] && !isWaiting.room[item.caller]) {
        isWaiting.room[item.caller] = true;
        waiting.push(item.caller);
      }
    }
  }
  const linksOfParameterss = linksOf.all();
  const count = Math.min(together.length, linksOfParameterss.length);
  for (let i = 0; i < count; i++) {
    const function_ = together[i];
    const links = linksOfParameterss[i];
    const links2 = listIn(links.list().all());
    const ofFile = prototypeLinks(self, function_.file);
    ofFile.keepLinksOfParametersFollowed(function_.function_, links2);
  }
}

export function completeConstructorFunctionShape(self: Pinned<Queries>, function_: FunctionRef): ClassShape | null {
  const ofFile = prototypeLinks(self, function_.file);
  if (ofFile.sharesPrototypeObject(function_.function_)) return null;
  const own = ownConstructorFunctionShape(self, function_);
  const calls = ofFile.callsPassingThisOf(function_.function_);
  const literals = ofFile.copiedLiteralsOf(function_.function_);
  const storesIntoThisOnly = own !== null && own.namesStoredInPrototype.length === 0 && literals.length === 0;
  if (storesIntoThisOnly && !isEndOfPrototypeLink(self, function_) && !isUsedLikeConstructor(self, function_)) return null;
  if (own !== null && calls.length === 0 && literals.length === 0) return own;
  const hir = checkerHir(self.c, function_.file);
  if (own === null) {
    if (!canBeConstructorFunction(hir.fns[function_.function_])) return null;
    const isPrototypeObjectUsed = literals.length !== 0 || isEndOfPrototypeLink(self, function_);
    if (
      !isPrototypeObjectUsed &&
      !(handsThisOn(self, function_) && isHeldByNameOrReturned(self, function_) && isUsedLikeConstructor(self, function_))
    )
      return null;
  }
  const ownMembers: Lasting<ClassMember[]> = own !== null ? own.members : [];
  const set = pinned(HashSet.default2<MemberName, typeof OfAnswersMemberName>(OfAnswersMemberName));
  for (const value of ownMembers) {
    if (value.isStatic) continue;
    set.insert(value.name);
  }
  const all = mappedList<ClassMember, [u32, ClassMember]>(ownMembers, item => [findPosition(hir, item.source), item]);
  const members = pinned(
    new MembersByPosition(set.moved(), all.moved(), own !== null ? vecCopied(own.namesStoredInPrototype) : new Vec<MemberName>()),
  );
  const givenThis = pinned(vecOf([function_]));
  for (const [, call] of calls) {
    const fields = pinned(new Vec<ClassMember>());
    const isUnconditional = isEvaluatedInEveryConstruction(self, function_, call.call);
    addFieldsStoredBy(self, call.callee, isUnconditional, givenThis, fields);
    for (const field of fields.all()) {
      const field2: ClassMember = new ClassMember(
        field.name,
        field.kind,
        { kind: ClassMemberSourceKind.ThisStore, value: call.call },
        field.types,
        field.isStatic,
        field.isOptional,
      );
      members.add(hir.exprs[call.call].pos, field2);
    }
  }
  for (const [, literal] of literals) addCopiedMembers(self, function_.file, literal, members);
  sharedSortByKey<[u32, ClassMember], u32>(
    members.byPosition.all(),
    given => {
      const position = given[0];
      return position;
    },
    u32Cmp,
  );
  const namesStoredInPrototype = list<MemberName>(self, members.namesStoredInPrototype.all());
  const classMembers = members.byPosition.all();
  const members2 = pinned(new Vec<ClassMember>());
  members2.reserve(classMembers.length);
  for (const classMember of classMembers) members2.push(classMember[1]);
  const box = boxed(
    new ClassShape(
      { kind: ClassDeclarationKind.Function, value: function_ },
      list(self, members2.all()),
      namesStoredInPrototype,
      own !== null && own.hasComputedInstanceName,
    ),
  );
  return box.value;
}

function addFieldsStoredBy(
  self: Pinned<Queries>,
  function_: FunctionRef,
  isUnconditional: boolean,
  givenThis: Pinned<Vec<FunctionRef>>,
  fields: Pinned<Vec<ClassMember>>,
): void {
  if (givenThis.all().some(other => other.equals(function_))) return;
  if (u64(givenThis.length) >= queriesLimit(self, QueryLimit.FunctionsGivenThis)) {
    noteWalkEndedBy(self, QueryLimit.FunctionsGivenThis);
    return;
  }
  givenThis.push(function_);
  const hir = checkerHir(self.c, function_.file);
  const own = ownConstructorFunctionShape(self, function_);
  const ownMembers: Lasting<ClassMember[]> = own !== null ? own.members : [];
  const ofFile = prototypeLinks(self, function_.file);
  let calls = ofFile.callsPassingThisOf(function_.function_);
  for (const member of ownMembers) {
    const store = findStoreIntoThis(member);
    if (store === null) continue;
    for (;;) {
      const left = calls;
      if (left.length === 0) break;
      const x = left[0];
      if (hir.exprs[x[1].call].pos >= hir.exprs[store].pos) break;
      calls = subarray(left, 1);
      const fnId: [FnId, FunctionCall] | null = left[0];
      if (fnId === null) break;
      const call = fnId[1];
      const isUnconditional2 = isUnconditional && isEvaluatedBeforeReturns(self, function_, call.call);
      addFieldsStoredBy(self, call.callee, isUnconditional2, givenThis, fields);
    }
    const isStored = !member.isOptional && isUnconditional && isEvaluatedBeforeReturns(self, function_, store);
    fields.push(new ClassMember(member.name, member.kind, member.source, member.types, member.isStatic, /* isOptional */ !isStored));
  }
  for (const [, call] of calls) {
    const isUnconditional2 = isUnconditional && isEvaluatedBeforeReturns(self, function_, call.call);
    addFieldsStoredBy(self, call.callee, isUnconditional2, givenThis, fields);
  }
}

function typeOfStoredValue(self: Pinned<Queries>, file: FileId, value: ExprId): TypeId | ThrownGaveUp {
  if (file === self.file) {
    const result = ask<TypeId | ThrownGaveUp>(self, queries => {
      const ty = typeOfExpr(queries.c, file, value);
      const result2 = resolved(queries, ty);
      if (result2 instanceof ThrownGaveUp) return result2;
      return result2;
    });
    if (result instanceof ThrownGaveUp) return result;
    return result;
  }
  return new ThrownGaveUp(GaveUp.Unresolved);
}

function addCopiedMembers(self: Pinned<Queries>, file: FileId, literal: ExprId, members: Pinned<MembersByPosition>): void {
  const hir = checkerHir(self.c, file);
  const kind = hir.exprs[literal].kind;
  if (kind.kind !== ExprKindTag.Object) return;
  const properties = kind.value;
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  for (let i = from; i < end; i++) {
    const id = propIdFrom(i);
    const property = hir.props[id];
    const propertyKey = fileInRuntimePropertyKey(hir, id);
    if (!(propertyKey.kind === PropKeyKind.Name && propertyKey.value !== __proto__)) continue;
    const propertyKeyName = propertyKey.value;
    const name = memberName(self, propertyKeyName);
    if (property.kind !== PropKind.Spread) members.namesStoredInPrototype.push(name);
    if (members.instanceNames.has(name)) continue;
    const kind2 = hir.exprs[property.value].kind;
    const isMethod = kind2.kind === ExprKindTag.Fn && hir.fns[kind2.value].kind !== FnKind.Arrow;
    let kind: ObjectMemberKind;
    let isStoredValue: boolean;
    switch (property.kind) {
      case PropKind.Spread:
        continue;
      case PropKind.Getter:
      case PropKind.Setter:
        kind = ObjectMemberKind.Field;
        isStoredValue = false;
        break;
      case PropKind.Method:
        kind = ObjectMemberKind.Method;
        isStoredValue = true;
        break;
      default:
        if (isMethod) {
          kind = ObjectMemberKind.Method;
          isStoredValue = true;
          break;
        }
        kind = ObjectMemberKind.Field;
        isStoredValue = true;
        break;
    }
    const checked = isStoredValue ? typeOfStoredValue(self, file, property.value) : TYPE_ID_ANY;
    const member: ClassMember = new ClassMember(
      name,
      kind,
      { kind: ClassMemberSourceKind.PrototypeStore, value: property.value },
      PositionTypes.unwritten(checked),
      /* isStatic */ false,
      /* isOptional */ true,
    );
    members.add(hir.exprs[property.value].pos, member);
  }
}
