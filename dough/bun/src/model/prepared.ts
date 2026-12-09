"use on demand";
import { Buf, concat } from "../../rust/buf.ts";
import { type Bytes, bytesOf, isSame } from "../../rust/bytes.ts";
import { Ref, orNull } from "../../rust/core.ts";
import { Records } from "../../rust/records.ts";
import { beginOnce, endOnce } from "../../rust/threads.ts";
import { Vec, only, pinned } from "../../rust/vec.ts";
import { Relaxed, addressOfElement, letters } from "dough";
import { OfBuf } from "../common/manuals.ts";
import { type Cow, CowKind } from "./alloc/borrow.ts";
import { ARE_ALL_THAT_IS_WANTED } from "./hints.ts";
import { decompressFrames } from "./runtime/cli/typescript-libs.ts";
import "./rustc-hash.ts";
import { HashMap } from "./std/collections/hash/map.ts";
import { decompressAllocWithPrefix } from "./zstd.ts";
import { BUNDLE, DICTIONARIES, RECORD_LEN, typescriptLibsFrame, typescriptLibsNumber } from "../runtime/cli/typescript-libs.ts";
import { AtomInternerAsIntern, Interner, RECENT, Recent } from "../sema/atom.ts";
import { BindOptions, bind, threadCachesTake as bindThreadCachesTake } from "../sema/bind/index.ts";
import { BUNDLED_LIBS, isBundled } from "../sema/driver/host.ts";
import { type Diagnostic, FileKind, FnBodyKind, type FnId, type MemberId, fileInShare } from "../sema/hir.ts";
import { summarizeWithoutComments, threadCachesTake as parserSummarizeThreadCachesTake } from "../sema/parser/summarize.ts";
import { Parse, keepList, keepList_HirDiagnostic, renamePrivateNames } from "../sema/program.ts";
import type { DynHost, Options, ParseOptions } from "../sema/resolve.ts";
import { Session } from "../sema/session.ts";
import { ThrownZstdError } from "../zstd/index.ts";

class Libraries implements Value {
  readonly areTakenAt: Inline<Lasting<boolean[]>, 1>;

  get areTaken(): boolean {
    return this.areTakenAt[0];
  }

  set areTaken(x: boolean) {
    this.areTakenAt[0] = x;
  }

  constructor(
    readonly atoms: Pinned<Interner>,
    readonly parsed: Inline<Pinned<HashMap<Pinned<Buf>, [Parse, Pinned<Buf>], typeof OfBuf>>>,
    /** One program goes on with the names. */
    areTaken: boolean,
  ) {
    this.areTakenAt = [areTaken];
  }
}

const LIBRARIES: Lasting<(Pinned<Libraries> | null)[]> = only<Pinned<Libraries> | null>(null);

export const LARGE_AND_RARE: Bytes = bytesOf("lib.webworker.d.ts");

/** With these, the binder notes all that the options of a program decide. */
const OLDEST: BindOptions = new BindOptions(
  /* emitStandardClassFields */ false,
  /* beforeEs2020 */ true,
  /* beforeEs2017 */ true,
  /* runtime */ null,
);

export function prepareLibraries(): void {
  "use tool";
  const session = pinned(Session.new());
  const atoms = Interner.newIn(session);
  const parsed = pinned(HashMap.default2<Pinned<Buf>, [Parse, Pinned<Buf>], typeof OfBuf>(OfBuf));
  const name = DICTIONARIES[0];
  const nameFrame = typescriptLibsFrame(name);
  const buf: Pinned<Buf> | null = nameFrame !== null ? decompressFrames(nameFrame[0]) : null;
  const buf2 = buf ?? pinned(new Buf());
  const name2 = DICTIONARIES[1];
  const frame2 = typescriptLibsFrame(name2);
  const buf3: Pinned<Buf> | null = frame2 !== null ? decompressFrames(frame2[0]) : null;
  const buf4 = buf3 ?? pinned(new Buf());
  const to = 4 + typescriptLibsNumber(BUNDLE) * RECORD_LEN;
  const length = to - 4;
  const units = BUNDLE.subarray(4, to);
  const count = Math.trunc(length / 52);
  for (let i = 0; i < count; i++) {
    const record = units.subarray(i * 52, (i + 1) * 52);
    const name = record.subarray(1, 1 + record[0]);
    const nameFrame = typescriptLibsFrame(name);
    let text: Pinned<Buf> | null;
    if (nameFrame !== null && !isSame(name, LARGE_AND_RARE) && nameFrame[1] === 0) {
      const frames = nameFrame[0];
      text = decompressFrames(frames);
    } else if (nameFrame !== null && !isSame(name, LARGE_AND_RARE)) {
      const [frame, of] = nameFrame;
      text = orNull(() => decompressAllocWithPrefix(frame, [buf2, buf4][of - 1].bytes()), ThrownZstdError);
    } else {
      text = null;
    }
    if (text === null) continue;
    const path = pinned(concat(BUNDLED_LIBS, letters("/"), name));
    const hir = summarizeWithoutComments(path.bytes(), null, text.bytes(), atoms, false, false, false);
    hir.comments = [];
    const bound = bind(hir, OLDEST, new AtomInternerAsIntern(atoms));
    let hasCode2: boolean = hir.kind !== FileKind.Declaration;
    if (!hasCode2) {
      hasCode2 = hir.fns.some(x => {
        return x.body.kind !== FnBodyKind.None;
      });
    }
    if (hasCode2 || hir.hasErrors || bound.ranOutOfStack || bound.requiresScopeChange.some(other => other === true)) continue;
    renamePrivateNames(hir, bound, atoms, path.bytes());
    const ref = new Ref<Cow<Lasting<Diagnostic[]>, Pinned<Records<Diagnostic>>>>(hir.diagnostics);
    keepList_HirDiagnostic(session, ref);
    hir.diagnostics = ref.value;
    const ref2 = new Ref<Cow<Lasting<[MemberId, Bytes][]>, Pinned<Vec<[MemberId, Bytes]>>>>(hir.jsdocMemberComments);
    keepList<[MemberId, Bytes]>(session, ref2);
    hir.jsdocMemberComments = ref2.value;
    const ref3 = new Ref<Cow<Lasting<[FnId, Pinned<Diagnostic>][]>, Pinned<Vec<[FnId, Pinned<Diagnostic>]>>>>(hir.jsdocParamErrors);
    keepList<[FnId, Pinned<Diagnostic>]>(session, ref3);
    hir.jsdocParamErrors = ref3.value;
    parsed.insert(path, [new Parse(hir.moved(), bound.moved(), true), Buf.of(text.bytes())]);
  }
  parserSummarizeThreadCachesTake();
  bindThreadCachesTake();
  const localkey = RECENT();
  localkey.value.become(Recent.EMPTY());
  const given = pinned(new Libraries(atoms, parsed.moved(), false));
  let isSet = false;
  const turn = beginOnce(addressOfElement(LIBRARIES, 0));
  try {
    if (LIBRARIES[0] === null) {
      LIBRARIES[0] = given;
      isSet = true;
    }
  } finally {
    endOnce(turn);
  }
}

/** For a program that shares its files with no other, and is not compiled */
export function namesOfProgram(session: Pinned<Session>, options: Pinned<Options>): Pinned<Interner> {
  const isForIt = isBundled(options.libDir.bytes()) && !options.noLib && (!options.keepsComments || ARE_ALL_THAT_IS_WANTED[0]);
  const all = LIBRARIES[0];
  if (all !== null && isForIt && !Relaxed.exchange(all.areTakenAt, 0, true))
    return new Interner(session, all.atoms.tables, all.atoms.base, all.atoms.first, all.atoms.number);
  return Interner.newIn(session);
}

function find(host: DynHost, atoms: Pinned<Interner>, path: Bytes, isLib: boolean): [Parse, Pinned<Buf>] | null {
  const all = LIBRARIES[0];
  if (!(all !== null && isLib && all.atoms.number === atoms.number)) return null;
  const allIsSame = all.parsed.findBytes(path);
  return allIsSame !== null && host.scriptKind(path) === null ? all.parsed.rows.values.room[allIsSame] : null;
}

export function isPrepared(host: DynHost, atoms: Pinned<Interner>, path: Bytes, isLib: boolean): boolean {
  return find(host, atoms, path, isLib) !== null;
}

export function preparedLibrary(
  session: Pinned<Session>,
  host: DynHost,
  atoms: Pinned<Interner>,
  path: Bytes,
  isLib: boolean,
  options: ParseOptions,
): Parse | null {
  const parse = find(host, atoms, path, isLib);
  if (parse === null) return null;
  const [found, text] = parse;
  const hir = fileInShare(found.hir, session);
  hir.legacyDecorators = options.experimentalDecorators;
  if (options.keepsLibraryText) hir.text = { kind: CowKind.Borrowed, value: text.bytes() } as Cow<Bytes, Pinned<Buf>>;
  return new Parse(hir, found.bound.share(), true);
}
