"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, cut } from "../../../rust/bytes.ts";
import { Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { format_VecU8, message } from "../messages.ts";
import { type FileId, type Files, IncludeReasonKind, Included, type Reference, type Visit } from "../program.ts";
import { type DynHost, Resolver } from "../resolve.ts";
import { Session } from "../session.ts";

/**
 * Returns the output lines. `hasMadeDiagnostics`: `includeProcessor.getDiagnostics` has
 * already been called. `toRelativeFileName`: `toRelativeFileName`.
 */
export function filesExplainFiles(
  self: Files,
  host: DynHost,
  hasMadeDiagnostics: boolean,
  toRelativeFileName: (a: Bytes) => Pinned<Buf>,
): Vec<Pinned<Buf>> {
  const explainedInDiagnostics = hasMadeDiagnostics
    ? pinned(vecOf<Pinned<Buf>>(self.explainedInDiagnostics.map(x => x.clone())))
    : pinned(new Vec<Pinned<Buf>>());
  const included = pinned(
    new Included(
      host,
      self.options,
      self.atoms,
      self.modules.all(),
      self.byPath,
      /* roots */ self.rootFileNames,
      self.starts,
      self.libsEnd,
      self.rootsEnd,
      self.rootOfStart,
      explainedInDiagnostics.moved(),
      /* topElementsInConfiguration */ undefined,
      /* fileSpecByPath */ null,
    ),
  );
  using resolving = pinned(Session.new());
  const resolver = pinned(Resolver.new(resolving, host, self.options));
  const isRequested = pinned(vecOf<boolean>(filled<boolean>(self.modules.length, true)));
  isRequested.push(false);
  const visits = pinned(included.visits(resolver, isRequested.all()));
  const lines = pinned(new Vec<Pinned<Buf>>());
  const explainFile = (name: Bytes, file: FileId): void => {
    // `name` is `file`'s name, or the name of a `redirectsFile` whose target is `file`.
    const module = self.modules.room[file].module.module;
    lines.push(toRelativeFileName(name));
    for (const visit of included.byPathOf(visits.room[file].all(), name).all()) {
      const [code, args]: [u32, Pinned<Vec<Pinned<Buf>>>] = included.reasonMessage(visit, toRelativeFileName);
      const reason = visit.reason;
      if (reason.kind === IncludeReasonKind.Reference) {
        const it = reason.value;
        const f = (it: Reference): Pinned<Buf> | null => {
          // `referenceFileLocation.text`, for a file whose text wasn't retained.
          const from = self.modules.room[it.from];
          if (it.isSynthetic() || cowDeref_U8s(from.trees().hir.text).length !== 0) return null;
          const text = host.read(from.module.module.path.pretty);
          if (text === null) return null;
          const all = cowDeref_U8s(text);
          if (!(it.start <= it.end && it.end <= all.length)) return null;
          return Buf.of(cut(all, it.start, it.end));
        };
        const text = f(it);
        if (text !== null) args.room[0].become(text);
      }
      const args2 = args.all();
      // `fileIncludeReasons[path]`
      // `fmt.Fprintln(w, "  ", message)`
      const line = pinned(Buf.ofText("   "));
      const category = message(code);
      if (category !== null) {
        const text = category[1];
        format_VecU8(line, text, args2);
      }
      lines.push(line);
    }
    const toFileName: ((a: Bytes) => Pinned<Buf>) | null = toRelativeFileName;
    const explained = pinned(included.explainRedirectAndImpliedFormat(resolver, module, name, toFileName));
    const bufs = explained.all();
    for (const [code, args] of bufs) {
      const args2 = args.all();
      const line = pinned(Buf.ofText("   "));
      const category = message(code);
      if (category !== null) {
        const text = category[1];
        format_VecU8(line, text, args2);
      }
      lines.push(line);
    }
  };
  // The visit at which `collectFiles` descends into the file's references.
  const all = self.modules.all();
  const first = pinned(new Vec<Pinned<Visit> | null>());
  first.reserve(all.length);
  for (let i = 0; i < all.length; i++) {
    const includedVisits = pinned(included.byPathOf(visits.room[i >>> 0].all(), all[i].module.module.path.pretty));
    first.push(includedVisits.length > 0 ? includedVisits.room[0] : null);
  }
  const order = self.order;
  let count = 0;
  for (const item of order) {
    if (!self.modules.room[item].module.module.isLib) continue;
    count++;
  }
  let sourceFiles = self.order;
  let filesExplained: usize = 0;
  const packageCopies = self.packageCopies;
  for (let redirects = 0; redirects < packageCopies.length; redirects++) {
    const [name, target] = packageCopies[redirects];
    const list = pinned(included.byPathOf(visits.room[target].all(), name));
    if (list.length === 0) continue;
    const visit = list.room[0];
    // `redirectsFile.index`. `files` holds every file `collectFiles` reached earlier,
    // except the ones it's still in the middle of.
    const unfinished = pinned(new Vec<u32>());
    let by: Pinned<Visit> | null = visit;
    for (;;) {
      if (!(by !== null && by.reason.kind === IncludeReasonKind.Reference)) break;
      const it: Reference = by.reason.value;
      unfinished.push(it.from);
      by = first.room[it.from];
    }
    const order = self.order;
    let count2 = 0;
    for (let i = count; i < order.length; i++) {
      const file = order[i];
      const item = first.room[file];
      if (!(item !== null && item.order < visit.order && !unfinished.all().includes(file))) break;
      count2++;
    }
    const index = count + count2 + redirects;
    while (filesExplained < index) {
      const left = sourceFiles;
      if (left.length > 0) sourceFiles = subarray(left, 1);
      if (left.length === 0) break;
      const file = left[0];
      explainFile(self.modules.room[file].module.module.path.pretty, file);
      filesExplained++;
    }
    explainFile(name, target);
    filesExplained++;
  }
  for (const file of sourceFiles) explainFile(self.modules.room[file].module.module.path.pretty, file);
  return lines.moved();
}
