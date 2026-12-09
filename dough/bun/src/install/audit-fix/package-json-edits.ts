"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { Ref, orderOf } from "../../../rust/core.ts";
import { Vec, partitionPoint, pinned } from "../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { EString } from "../../ast/e.ts";
import { type Data, Expr, dataEObjectMut } from "../../ast/expr.ts";
import { LOC_EMPTY } from "../../ast/index.ts";
import { trim } from "../../bun-alloc/index.ts";
import { WHITESPACE_CHARS, immutableLastIndexOfChar } from "../../bun-core/string/immutable.ts";
import { sortVecBy } from "../../collections/index-sort.ts";
import { vecSliceMut } from "../../collections/vec-ext.ts";
import { DEPENDENCY_GROUP_FOUR } from "../../install-types/resolver-hooks.ts";
import type { FixPlan } from "../audit-fix.ts";
import { withoutNpmProtocol } from "../dependency.ts";
import { ThrownInstallErrorError } from "../error.ts";
import { CatalogMap } from "../lockfile/catalog-map.ts";
import { Field, type OverrideRule, OverrideRuleKind, fieldOf } from "../lockfile/override-map.ts";
import {
  type PackageSelector,
  ThrownOverrideSelectorSelectorError,
  parsePackageSegment,
  parseSelector,
} from "../lockfile/override-selector.ts";
import { WorkspaceTarget, fetchEntryRoot, storeEntry } from "../package-manager/add-remove-with-filter.ts";
import { record } from "../package-manager/package-json-write-back.ts";
import { forEachCatalogObject } from "../package-manager/package-jsoneditor.ts";
import type { PackageManager } from "../package-manager/process-dependency-list.ts";
import { allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { stringSlice } from "../../semver/index.ts";
import { PinnedVersion, versionTypeWhichVersionIsPinned } from "../../semver/version.ts";

function cloneEditSite(editSite: EditSite): EditSite {
  switch (editSite.kind) {
    case EditSiteKind.Dependencies:
      return { kind: EditSiteKind.Dependencies };
    case EditSiteKind.Catalog:
      return { kind: EditSiteKind.Catalog, value: kept(editSite.value) };
    case EditSiteKind.Override:
      return { kind: EditSiteKind.Override, value: editSite.value.clone() };
  }
}

function equalsEditSite(editSite: EditSite, editSite2: EditSite): boolean {
  switch (editSite.kind) {
    case EditSiteKind.Dependencies:
      return editSite2.kind === EditSiteKind.Dependencies;
    case EditSiteKind.Catalog:
      return editSite2.kind === EditSiteKind.Catalog && isSame(editSite.value, editSite2.value);
    case EditSiteKind.Override:
      return editSite2.kind === EditSiteKind.Override && editSite.value.equals(editSite2.value);
  }
}

export class PackageJsonEdit implements Value {
  constructor(
    public owner: u32,
    public file: Bytes,
    public site: EditSite,
    /** The package whose range is rewritten. */
    public key: Bytes,
    public oldLiteral: Bytes,
    public newLiteral: Bytes,
  ) {}

  moved(): PackageJsonEdit {
    return new PackageJsonEdit(this.owner, this.file, this.site, this.key, this.oldLiteral, this.newLiteral);
  }

  become(this: Pinned<PackageJsonEdit>, other: PackageJsonEdit): void {
    this.owner = other.owner;
    this.file = other.file;
    this.site = other.site;
    this.key = other.key;
    this.oldLiteral = other.oldLiteral;
    this.newLiteral = other.newLiteral;
  }

  clone(this: Pinned<PackageJsonEdit>): PackageJsonEdit {
    return new PackageJsonEdit(
      this.owner,
      kept(this.file),
      cloneEditSite(this.site),
      kept(this.key),
      kept(this.oldLiteral),
      kept(this.newLiteral),
    );
  }

  sameSite(this: Pinned<PackageJsonEdit>, other: Pinned<PackageJsonEdit>): boolean {
    "use inline";
    return (
      this.owner === other.owner &&
      equalsEditSite(this.site, other.site) &&
      isSame(this.key, other.key) &&
      isSame(this.oldLiteral, other.oldLiteral)
    );
  }
}

export const enum EditSiteKind {
  /** `key` in whichever of the four dependency groups of `file` declares `oldLiteral`. */
  Dependencies,
  /** `key` is in this catalog of the root package.json. An empty name means the default catalog. */
  Catalog,
  /** The rule for `key` in the root package.json's `overrides` (or `resolutions`). */
  Override,
}
export type EditSite =
  | { readonly kind: EditSiteKind.Dependencies }
  | { readonly kind: EditSiteKind.Catalog; readonly value: Bytes }
  | { readonly kind: EditSiteKind.Override; readonly value: OverrideSelector };

/** A rule as `OverrideMap` normalizes it, minus the target name (the edit's `key`). */
export class OverrideSelector implements Value {
  constructor(
    /**
     * The name and range of the dependent that the rule is scoped to. An empty range matches any
     * version.
     */
    readonly parent: [Bytes, Bytes] | null,
    /** Empty when the rule applies whatever range the dependent declares. */
    readonly targetRange: Bytes,
  ) {}

  clone(): OverrideSelector {
    const parent = this.parent;
    return new OverrideSelector(parent !== null ? [kept(parent[0]), kept(parent[1])] : null, kept(this.targetRange));
  }

  equals(overrideSelector: OverrideSelector): boolean {
    return (
      (this.parent === null || overrideSelector.parent === null
        ? this.parent === null && overrideSelector.parent === null
        : isSame(this.parent[0], overrideSelector.parent[0]) && isSame(this.parent[1], overrideSelector.parent[1])) &&
      isSame(this.targetRange, overrideSelector.targetRange)
    );
  }

  static fromRule(rule: OverrideRule, buf: Bytes): OverrideSelector {
    if (rule.kind !== OverrideRuleKind.Scoped) return new OverrideSelector(null, NOTHING);
    const rule2 = rule.value;
    const parent = rule2.parent;
    return new OverrideSelector(
      parent !== null ? [kept(stringSlice(parent.name, buf)), kept(stringSlice(parent.version.literal, buf))] : null,
      kept(stringSlice(rule2.targetRange.literal, buf)),
    );
  }

  /** A plain `"name": ...` rule, as opposed to one scoped to a parent or to a declared range. */
  isBare(): boolean {
    "use inline";
    return this.parent === null && this.targetRange.length === 0;
  }

  /** `parent@range>name@range`, the form bun.lock writes and `overrides` also accepts. */
  key(name: Bytes): Bytes {
    const out = pinned(new Buf());
    const parent = this.parent;
    if (parent !== null) {
      const [parent2, parentRange] = parent;
      pushSegment(out, parent2, parentRange);
      out.push(ch(">"));
    }
    pushSegment(out, name, this.targetRange);
    return out.bytes();
  }

  matches(name: Bytes, parent: PackageSelector | null, target: PackageSelector): boolean {
    const parent2 = this.parent;
    const ownParent: [Bytes, Bytes] | null = parent2 !== null ? [parent2[0], parent2[1]] : null;
    if (!(isSame(target.name, name) && isSame(target.range, this.targetRange))) return false;
    const bytes: [Bytes, Bytes] | null = parent !== null ? [parent.name, parent.range] : null;
    return bytes === null || ownParent === null
      ? bytes === null && ownParent === null
      : isSame(bytes[0], ownParent[0]) && isSame(bytes[1], ownParent[1]);
  }
}

function pushSegment(out: Pinned<Buf>, name: Bytes, range: Bytes): void {
  "use inline";
  out.add(name);
  if (range.length !== 0) {
    out.push(ch("@"));
    out.add(range);
  }
}

export function newLiteralFor(oldLiteral: Bytes, to: Bytes, exact: boolean): Bytes {
  const old = withoutNpmProtocol(trim(oldLiteral, WHITESPACE_CHARS));
  const out = pinned(new Buf(old.length + to.length + 2));
  const alias = stripPrefix(old, "npm:");
  let range2: Bytes;
  if (alias !== null) {
    const i = immutableLastIndexOfChar(alias, ch("@"));
    if (i !== null && i > 0) {
      out.add(cut(old, 0, 4 + i + 1));
      range2 = cut(alias, i + 1);
    } else {
      out.add(old);
      out.push(ch("@"));
      range2 = NOTHING;
    }
  } else {
    range2 = old;
  }
  const range = trim(range2, WHITESPACE_CHARS);
  if (startsWithText(range, "=")) {
    out.push(ch("="));
  } else if (!exact) {
    switch (versionTypeWhichVersionIsPinned(range)) {
      case PinnedVersion.Patch:
        break;
      case PinnedVersion.Minor:
        out.push(ch("~"));
        break;
      default:
        out.push(ch("^"));
        break;
    }
  }
  out.add(to);
  return out.bytes();
}

export function apply(manager: PackageManager, plan: Pinned<FixPlan>): true | ThrownInstallErrorError {
  const all = plan.fixes.all();
  const edits = pinned(new Vec<Pinned<PackageJsonEdit>>());
  for (const part of all) {
    for (const edit of part.edits.all()) edits.push(edit);
  }
  if (edits.length === 0) return true;
  sortVecBy(edits, (a, b) => orderOf(a.owner, b.owner));
  let start: usize = 0;
  while (start < edits.length) {
    const owner = edits.room[start].owner;
    const end = start + partitionPoint(edits.room, start, edits.length, edit => edit.owner === owner);
    const owned = subarray(edits.room, start, end);
    start = end;
    const target = WorkspaceTarget.ofLockfilePackage(manager.lockfile, owner);
    if (target === null) continue;
    const result = applyToTarget(manager, target, owned);
    if (result instanceof ThrownInstallErrorError) return result;
    record(manager, target, false);
  }
  return true;
}

function applyToTarget(
  manager: PackageManager,
  target: WorkspaceTarget,
  edits: Lasting<Pinned<PackageJsonEdit>[]>,
): true | ThrownInstallErrorError {
  const root = fetchEntryRoot(manager, target);
  for (const edit of edits) {
    const site = edit.site;
    switch (site.kind) {
      case EditSiteKind.Dependencies:
        for (const group of [
          DEPENDENCY_GROUP_FOUR[0],
          DEPENDENCY_GROUP_FOUR[1],
          DEPENDENCY_GROUP_FOUR[2],
          DEPENDENCY_GROUP_FOUR[3],
        ] as const) {
          const query = root.asProperty(group.prop);
          if (query !== null) {
            let query2 = query;
            const ref = new Ref<Expr>(query2.expr);
            ref.value = rewriteProperty(ref.value, edit);
            query2 = query2.withExpr(ref.value);
          }
        }
        break;
      case EditSiteKind.Catalog: {
        const catalog = site.value;
        forEachCatalogObject(root, (catalogName, object) => {
          if (CatalogMap.sameName(catalogName, catalog)) {
            const ref = new Ref<Expr>(object);
            ref.value = rewriteProperty(ref.value, edit);
            object = ref.value;
          }
        });
        break;
      }
      case EditSiteKind.Override: {
        const selector = site.value;
        forEachOverrideValue(root, edit.key, selector, value => {
          value.value = rewriteValue(value.value, edit);
        });
        break;
      }
    }
  }
  storeEntry(manager, target, root);
  return true;
}

function rewriteProperty(object: Expr, edit: Pinned<PackageJsonEdit>): Expr {
  const ref = new Ref<Data>(object.data);
  const object2 = dataEObjectMut(ref);
  object = object.withData(ref.value);
  if (object2 === null) return object;
  for (const prop of vecSliceMut(object2.properties)) {
    const propKey = prop.key;
    const key = propKey !== null ? propKey.asUtf8StringLiteral() : null;
    if (key === null) continue;
    if (isSame(key, edit.key)) prop.value = rewriteValue(prop.value, edit);
  }
  return object;
}

function rewriteValue(value: Expr | null, edit: Pinned<PackageJsonEdit>): Expr | null {
  const literal = value !== null ? value.asUtf8StringLiteral() : null;
  if (literal === null) return value;
  if (!isSame(trim(literal, WHITESPACE_CHARS), edit.oldLiteral)) return value;
  value = Expr.allocate(pinned(EString.init(allocSliceCopy2(edit.newLiteral))), LOC_EMPTY);
  return value;
}

export function rootPackageJson(manager: PackageManager): Expr {
  return fetchEntryRoot(manager, WorkspaceTarget.root());
}

/** When several entries spell the same rule, the last one, which `OverrideMap` keeps. */
export function overrideLiteral(root: Expr, name: Bytes, selector: OverrideSelector): Bytes | null {
  let literal: Bytes | null = null as Bytes | null;
  forEachOverrideValue(root, name, selector, value => {
    const expr = value.value;
    const text = expr !== null ? expr.asUtf8StringLiteral() : null;
    if (text !== null) {
      literal = kept(trim(text, WHITESPACE_CHARS));
      return;
    }
  });
  return literal;
}

/** In file order, every entry `OverrideMap.parseAppend` reads as `selector` for `name`. */
function forEachOverrideValue(root: Expr, name: Bytes, selector: OverrideSelector, f: (a: Ref<Expr | null>) => void): void {
  const field = fieldOf(root);
  if (field !== null) {
    const [field2, rules] = field;
    const nested = field2 === Field.Overrides;
    let rules2 = rules.expr;
    const ref = new Ref<Data>(rules2.data);
    const object2 = dataEObjectMut(ref);
    rules2 = rules2.withData(ref.value);
    if (object2 === null) return;
    for (const prop of vecSliceMut(object2.properties)) {
      const propKey = prop.key;
      const key = propKey !== null ? propKey.asUtf8StringLiteral() : null;
      if (key === null) continue;
      if (!(nested && prop.value !== null && prop.value.isObject())) {
        const r = parseSelector(key);
        if (!(r instanceof ThrownOverrideSelectorSelectorError) && selector.matches(name, r.parent, r.target)) {
          const ref = new Ref<Expr | null>(prop.value);
          f(ref);
          prop.value = ref.value;
        }
        continue;
      }
      const parent = parsePackageSegment(key);
      if (!!(parent instanceof ThrownOverrideSelectorSelectorError)) continue;
      if (prop.value === null) continue;
      const ref = new Ref<Data>(prop.value.data);
      const objectMut = dataEObjectMut(ref);
      prop.value = prop.value.withData(ref.value);
      if (objectMut === null) continue;
      for (const child of vecSliceMut(objectMut.properties)) {
        const key = child.key;
        const childKey = key !== null ? key.asUtf8StringLiteral() : null;
        if (childKey === null) continue;
        const childKeySelector = parseSelector(childKey);
        let ruleParent: PackageSelector | null;
        let target: PackageSelector;
        if (isText(childKey, ".")) {
          ruleParent = null;
          target = parent;
        } else if (!(childKeySelector instanceof ThrownOverrideSelectorSelectorError) && childKeySelector.parent === null) {
          const childKeySelectorTarget = childKeySelector.target;
          ruleParent = parent;
          target = childKeySelectorTarget;
        } else {
          continue;
        }
        if (selector.matches(name, ruleParent, target)) {
          const ref = new Ref<Expr | null>(child.value);
          f(ref);
          child.value = ref.value;
        }
      }
    }
  }
}
