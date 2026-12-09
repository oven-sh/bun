// The part of GlobWalker.rs that has directories open. Rust closes them where they are dropped.
import { ch, Descriptor } from "dough";
import { NOTHING, Vec8 } from "../rust/bytes.ts";
import { BitSet } from "../rust/bits.ts";
import { Err, Ref, truncate } from "../rust/core.ts";
import { isAbsolute } from "../path/bytes.ts";
import { MAX_PATH_BYTES } from "../path/directory.ts";
import { ENOENT, ENOTDIR, Entries, failure, Kind, nameTooLong, openDirectory, openDirectoryAt, statusAt, SysError } from "../sys/files.ts";
import { FollowedLinkKind, GlobWalker, SyntaxHint, WorkItem, WorkItemKind } from "./components.ts";
import type { FollowedLink } from "./components.ts";

type Outcome = Err<SysError> | undefined;
const ROOT = new Uint8Array([ch("/")]);
const HERE = new Uint8Array([ch(".")]);

/** The components that are left after `.` and `..`, which are added to `path`. Null if there are none. */
function settled(walker: GlobWalker, active: BitSet, path: Vec8, hasDotDot: Ref<boolean>): BitSet | null | Err<SysError> {
  if (active.count !== 1) return active;
  const first = walker.skipSpecialComponents(active.first, path, hasDotDot);
  if (first instanceof Err) return first;
  return first < walker.patternComponents.length ? walker.singleSet(first) : null;
}

function pushDirectory(walker: GlobWalker, active: BitSet, name: Uint8Array, path: Uint8Array): void {
  const adds = new Ref<boolean>(false);
  const child = walker.evalDir(active, name, adds);
  if (child.count !== 0) walker.pushWorkItem(WorkItem.create(walker.join(path, name), child, WorkItemKind.Directory), null);
  if (adds.value && !walker.onlyFiles) walker.prepareMatchedPath(name, path);
}

function pushLink(walker: GlobWalker, active: BitSet, name: Uint8Array, path: Uint8Array): void {
  const followed = !walker.followSymlinks ? walker.evalLiteralSubset(active, name) : walker.evalImpl(active, name) ? active : null;
  if (followed !== null && followed.count !== 0) walker.pushSymlinkWorkItem(path, name, followed);
  else if (!walker.onlyFiles && walker.evalFile(active, name)) walker.prepareMatchedPath(name, path);
}

/** If only that can match */
function onlyName(walker: GlobWalker, active: BitSet): Uint8Array | null {
  const last = walker.patternComponents.length - 1;
  const isLiteral = active.count === 1 && active.first === last && walker.patternComponents[last].syntaxHint === SyntaxHint.Literal;
  return isLiteral ? walker.patternComponents[last].patternSlice(walker.pattern).slice() : null;
}

/** `entries` serves one directory after the other. */
function list(walker: GlobWalker, entries: Entries, directory: Descriptor, path: Uint8Array, active: BitSet): Outcome {
  const name = onlyName(walker, active);
  if (name !== null) {
    const status = statusAt(directory, name, true);
    if (typeof status === "number") return status === -ENOENT ? undefined : failure(-status, "fstatat", walker.join(path, name));
    if (status.kind === Kind.File || !walker.onlyFiles) walker.prepareMatchedPath(name, path);
    return;
  }
  for (;;) {
    const more = entries.advance(directory);
    if (more <= 0) return more === 0 ? undefined : failure(-more, "getdents64", path);
    const name = entries.name;
    let kind = entries.kind;
    if (kind === Kind.Unknown && walker.evalImpl(active, name)) {
      const status = statusAt(directory, name, false);
      if (typeof status !== "number") kind = status.kind;
    }
    if (kind === Kind.Directory) pushDirectory(walker, active, name, path);
    else if (kind === Kind.SymLink) pushLink(walker, active, name, path);
    else if (kind === Kind.File && walker.evalFile(active, name)) walker.prepareMatchedPath(name, path);
  }
}

/** `opened` is the directory of `item`, if that is open already. */
function enter(walker: GlobWalker, entries: Entries, cwd: Descriptor, item: WorkItem, isRoot: boolean, opened: Descriptor | null): Outcome {
  if (item.path.length >= MAX_PATH_BYTES) return new Err(nameTooLong(item.path));
  const path = Vec8.of(!isRoot || walker.absolute ? item.path : NOTHING);
  const hasDotDot = new Ref<boolean>(false);
  const active = settled(walker, item.active, path, hasDotDot);
  if (!(active instanceof BitSet)) return active ?? undefined;
  if (opened !== null || (isRoot && !hasDotDot.value)) return list(walker, entries, opened ?? cwd, path.view(), active);
  const fresh = openDirectoryAt(cwd, path.view());
  if (typeof fresh === "number") return failure(-fresh, "open", path.view());
  using directory = fresh;
  return list(walker, entries, directory, path.view(), active);
}

function resolvePendingLinks(walker: GlobWalker, cwd: Descriptor): void {
  for (let i = 0; i < walker.followedLinks.length; i++) {
    const link = walker.followedLinks[i];
    const target = link.kind === FollowedLinkKind.Pending ? statusAt(cwd, link.value, true) : -1;
    if (typeof target !== "number") walker.followedLinks[i] = { kind: FollowedLinkKind.Target, value: target };
  }
}

/** Whether going into `directory` does not close a cycle. */
function notesLink(walker: GlobWalker, cwd: Descriptor, directory: Descriptor, path: Uint8Array): boolean {
  let link: FollowedLink | null = { kind: FollowedLinkKind.Pending, value: path.slice() };
  if (walker.followedLinks.length > 0) {
    const target = statusAt(directory, HERE, true);
    if (typeof target === "number") return true;
    resolvePendingLinks(walker, cwd);
    link = walker.checkFollowedLink({ kind: FollowedLinkKind.Target, value: target });
  }
  if (link === null) return false;
  walker.followedLinks.push(link);
  return true;
}

function follow(walker: GlobWalker, entries: Entries, cwd: Descriptor, item: WorkItem): Outcome {
  if (item.path.length >= MAX_PATH_BYTES) return new Err(nameTooLong(item.path));
  const whole = Vec8.of(item.path);
  const active = settled(walker, item.active, whole, new Ref<boolean>(false));
  if (!(active instanceof BitSet)) return active ?? undefined;
  const path = whole.view();
  const name = path.subarray(item.entryStart);
  const opened = openDirectoryAt(cwd, path);
  if (typeof opened === "number") {
    const isBroken = opened !== -ENOTDIR;
    if (isBroken && walker.errorOnBrokenSymlinks) return failure(-opened, "open", path);
    if (!(isBroken && walker.onlyFiles) && walker.evalFile(active, name)) walker.prepareMatchedPathSymlink(path);
    return;
  }
  using directory = opened;
  const adds = new Ref<boolean>(false);
  const child = walker.evalDir(active, name, adds);
  const descends = child.count !== 0 && notesLink(walker, cwd, directory, path);
  if (adds.value && !walker.onlyFiles) walker.prepareMatchedPathSymlink(path);
  return descends ? enter(walker, entries, cwd, WorkItem.create(item.path.slice(), child, WorkItemKind.Directory), false, directory) : undefined;
}

function walkFrom(walker: GlobWalker, root: WorkItem, isRoot: boolean): Outcome {
  if (root.path.length >= MAX_PATH_BYTES) return new Err(nameTooLong(root.path));
  const opened = openDirectory(root.path);
  if (typeof opened === "number") return failure(-opened, "open", root.path);
  using cwd = opened;
  const entries = new Entries(32768);
  let outcome = enter(walker, entries, cwd, root, isRoot, null);
  while (outcome === undefined) {
    const item = walker.workbuf.pop();
    if (item === undefined) break;
    truncate(walker.followedLinks, item.followedLinksLen);
    outcome = item.kind === WorkItemKind.Directory ? enter(walker, entries, cwd, item, false, null) : follow(walker, entries, cwd, item);
  }
  return outcome;
}

/** One that the system does not have, without links */
export interface Tree {
  kindAt(directory: Uint8Array, name: Uint8Array): Kind;
  namesIn(root: Uint8Array, directory: Uint8Array): Uint8Array[];
}

function enterIn(tree: Tree, walker: GlobWalker, cwd: Uint8Array, item: WorkItem, isRoot: boolean): Outcome {
  const path = Vec8.of(!isRoot || walker.absolute ? item.path : NOTHING);
  const active = settled(walker, item.active, path, new Ref<boolean>(false));
  if (!(active instanceof BitSet)) return active ?? undefined;
  const only = onlyName(walker, active);
  const kind = only === null ? Kind.Unknown : tree.kindAt(cwd, walker.join(path.view(), only));
  if (only !== null && (kind === Kind.File || (kind === Kind.Directory && !walker.onlyFiles))) walker.prepareMatchedPath(only, path.view());
  if (only !== null) return;
  for (const name of tree.namesIn(cwd, path.view())) {
    if (tree.kindAt(cwd, walker.join(path.view(), name)) === Kind.Directory) pushDirectory(walker, active, name, path.view());
    else if (walker.evalFile(active, name)) walker.prepareMatchedPath(name, path.view());
  }
}

function walkIn(tree: Tree, walker: GlobWalker, root: WorkItem, isRoot: boolean): Outcome {
  const kind = tree.kindAt(root.path, HERE);
  if (kind !== Kind.Directory) return failure(kind === Kind.File ? ENOTDIR : ENOENT, "open", root.path);
  let outcome = enterIn(tree, walker, root.path, root, isRoot);
  while (outcome === undefined) {
    const item = walker.workbuf.pop();
    if (item === undefined) break;
    outcome = enterIn(tree, walker, root.path, item, false);
  }
  return outcome;
}

/** What it finds is in `matchedPaths`. */
export function walk(walker: GlobWalker, tree: Tree | null = null): Outcome {
  const begin = (path: Own<Uint8Array>, first: u32, isRoot: boolean): Outcome => {
    const root = WorkItem.create(path, walker.singleSet(first), WorkItemKind.Directory);
    return tree === null ? walkFrom(walker, root, isRoot) : walkIn(tree, walker, root, isRoot);
  };
  if (walker.patternComponents.length === 0) return;
  if (!isAbsolute(walker.pattern)) return begin(walker.cwd.slice(), 0, true);
  const literal = walker.pattern.slice(0, walker.endByteOfBasenameExcludingSpecialSyntax);
  const first = walker.basenameExcludingSpecialSyntaxComponentIdx + (literal.length === 0 ? 0 : 1);
  if (literal.length === 0 || first < walker.patternComponents.length)
    return begin(literal.length === 0 ? ROOT.slice() : literal, first, false);
  const opened = openDirectory(literal);
  if (typeof opened !== "number") opened[Symbol.dispose]();
  else if (opened !== -ENOTDIR && opened !== -ENOENT) return failure(-opened, "open", literal);
}
