"use dough";
// RFC 5280, section 6.1, for somebody who takes any policy: all that matters is whether one holds all the way if that is asked for.
import { latin1 } from "dough";
import { Reader, Tag, malformed, only } from "./reader.ts";
import { checkId, checkInteger, checkQualifier } from "./shapes.ts";
import { Certificate, countIn, OnPolicies } from "./x509.ts";

const ANY = "\x55\x1d\x20\x00";

function ruling(c: Certificate, id: OnPolicies, tag: u8): Reader | null {
  const all = c.rulings.filter(r => r.id === id);
  if (all.length > 1) malformed();
  return all.length === 0 ? null : only(all[0].value, tag);
}

function idIn(from: Reader): string {
  const id = from.contents(Tag.Id);
  checkId(id);
  return latin1(id);
}

function count(from: Reader): int {
  checkInteger(from.rest);
  if (from.tag() > 127) malformed();
  return countIn(from.tag() === 0 ? from.rest.subarray(1) : from.rest);
}

function policiesOf(c: Certificate): string[] {
  const list = ruling(c, OnPolicies.Policies, Tag.Sequence), all: string[] = [];
  if (list?.isEmpty() === true) malformed();
  while (list !== null && !list.isEmpty()) {
    const policy = list.inside(Tag.Sequence);
    all.push(idIn(policy));
    for (const list = new Reader(policy.optional(Tag.Sequence)); !list.isEmpty(); ) checkQualifier(list.inside(Tag.Sequence));
    policy.finish();
  }
  return new Set(all).size === all.length ? all : malformed();
}

/** What each policy is called below */
function mappingsOf(c: Certificate): Map<string, string[]> {
  const list = ruling(c, OnPolicies.Mappings, Tag.Sequence), all = new Map<string, string[]>();
  if (list?.isEmpty() === true) malformed();
  while (list !== null && !list.isEmpty()) {
    const pair = list.inside(Tag.Sequence), above = idIn(pair), below = idIn(pair);
    pair.finish();
    if (above === ANY || below === ANY) malformed();
    all.set(above, [below].concat(all.get(above) ?? []));
  }
  return all;
}

class Walk {
  private expected = new Set<string>([ANY]);
  /** How many more certificates may come before it takes effect */
  private untilExplicit: int;
  private untilNoMapping: int;
  private untilNoAny: int;

  constructor(length: int) {
    this.untilExplicit = this.untilNoMapping = this.untilNoAny = length + 1;
  }

  get isLost(): boolean {
    return this.untilExplicit === 0 && this.expected.size === 0;
  }

  /** What is trusted need not name any. */
  begin(c: Certificate, isAlone: boolean): void {
    const named = policiesOf(c);
    if (named.length > 0) this.expected = new Set<string>(named);
    if (!isAlone) this.map(c);
    this.obey(c);
  }

  enter(c: Certificate, isLeaf: boolean): void {
    const named = policiesOf(c), before = this.expected;
    const takesAny = named.includes(ANY) && (this.untilNoAny > 0 || (!isLeaf && c.isSelfIssued()));
    const valid = new Set<string>(named.filter(it => it !== ANY && (before.has(it) || before.has(ANY))));
    if (takesAny) for (const it of before) valid.add(it);
    this.expected = valid;
  }

  map(c: Certificate): void {
    const mappings = mappingsOf(c), valid = this.expected;
    const expected = new Set<string>([...valid].filter(it => !mappings.has(it)));
    for (const [above, below] of mappings) if (this.untilNoMapping > 0 && (valid.has(above) || valid.has(ANY))) for (const it of below) expected.add(it);
    this.expected = expected;
  }

  leave(c: Certificate, isLeaf: boolean): void {
    if (isLeaf || !c.isSelfIssued()) {
      this.untilExplicit = Math.max(this.untilExplicit - 1, 0);
      this.untilNoMapping = Math.max(this.untilNoMapping - 1, 0);
      this.untilNoAny = Math.max(this.untilNoAny - 1, 0);
    }
    this.obey(c);
  }

  private obey(c: Certificate): void {
    const constraints = ruling(c, OnPolicies.Constraints, Tag.Sequence), noAny = ruling(c, OnPolicies.NoneForAny, Tag.Integer);
    if (constraints !== null) {
      if (constraints.isEmpty()) malformed();
      if (constraints.tag() === Tag.Implicit) this.untilExplicit = Math.min(this.untilExplicit, count(constraints.inside(Tag.Implicit)));
      if (constraints.tag() === Tag.Implicit + 1) this.untilNoMapping = Math.min(this.untilNoMapping, count(constraints.inside(Tag.Implicit + 1)));
      constraints.finish();
    }
    if (noAny !== null) this.untilNoAny = Math.min(this.untilNoAny, count(noAny));
  }
}

/** The last of `path` is what is trusted. */
export function flawInPolicies(path: Certificate[]): string {
  try {
    const walk = new Walk(path.length), top = path.length - 1;
    walk.begin(path[top], top === 0);
    for (let i = top - 1; i >= 0; i--) {
      walk.enter(path[i], i === 0);
      if (walk.isLost) return "NO_EXPLICIT_POLICY";
      if (i > 0) walk.map(path[i]);
      walk.leave(path[i], i === 0);
    }
    return walk.isLost ? "NO_EXPLICIT_POLICY" : "";
  } catch {
    return "INVALID_POLICY_EXTENSION";
  }
}
