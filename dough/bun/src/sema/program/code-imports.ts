"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, endsWithText, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, holdsFor, unreachable } from "../../../rust/core.ts";
import { allFrom } from "../../../rust/lists.ts";
import { Vec, partitionPoint, pinned, roomy, vecCopied } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { OfU32AndCodeImportKind, OfU32AndResolutionMode } from "../../common/manuals.ts";
import { type Cow, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { allocSliceCopy } from "../../model/alloc/mimalloc-arena.ts";
import type { DynAny } from "../../model/core/any.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { isAbsolute } from "../../paths/index.ts";
import { type Interner, KNOWN_type, KNOWN_with, type SemaAtom, __proto__, atomIsNone, embed, macro } from "../atom.ts";
import type { BoundInInArena } from "../bind/index.ts";
import type { Decisions } from "../fold.ts";
import {
  type ExprId,
  ExprKindTag,
  PropKeyKind,
  PropKind,
  ResolutionMode,
  TextRange,
  exportSpecIdFrom,
  exprIdCmp,
  exprIdFrom,
  exprIdIsNone,
  exprIdSome,
  fileInImportAttribute,
  importSpecIdFrom,
  propIdFrom,
} from "../hir.ts";
import { fileInSkipTypeAssertions } from "../hir/expr-flags.ts";
import {
  type ImportSite,
  type ImportSiteKind,
  ImportSiteKindTag,
  type ImportSpecifier,
  ImportSpecifierKind,
  ResolvedFromKind,
} from "../import-sites.ts";
import {
  findRequireCall,
  isLinkedByBundler as callSitesIsLinkedByBundler,
  isNameReadByTranspiler,
  isNameWrittenOut,
  isSiteOfHandedUrl,
} from "../import-sites/call-sites.ts";
import type { ExportedRequire } from "../import-sites/made-requires.ts";
import { findNamesFoldedByTranspiler, findWrittenArms } from "../import-sites/written-arms.ts";
import type { FileInInArena } from "../node.ts";
import { ImportRequests } from "./code-barrels.ts";
import { FileRole } from "./code-graph.ts";
import { type Analyzed, type CodeLoadContext, CodeTarget, LoadKey } from "./code-load.ts";
import { isSameFile } from "./code-types.ts";
import { type DynHost, isRelative, join } from "../resolve.ts";
import {
  CodeFailure,
  CodeFile,
  CodeImportForm,
  CodeImportKind,
  CodeRequest,
  type CodeResolution,
  CodeResolutionKind,
  type ComputedCandidate,
  ComputedCandidateKind,
  ComputedCodeRequest,
  type ComputedResolution,
  ComputedResolutionKind,
  ComputedUnknown,
  ExternalKind,
  SiteOfComputedLoad,
  type SiteResolution,
  SiteResolutionKind,
  codeImportFormFromSite,
  codeImportKindFromSite,
  equalsComputedCandidate,
} from "../resolve/code.ts";
import { type CodeHost, FinishedFile, HostResolutionKind, LoaderRequest } from "../resolve/code-host.ts";
import {
  resolverLeadsIntoPackageLeftOutside,
  resolverResolveAlternativeCode,
  resolverResolveComputedCode,
} from "../resolve/code/computed.ts";
import { resolverIsSamePackage } from "../resolve/code/manifest.ts";
import { resolverLoaderRequest, resolverResolveCode } from "../resolve/code/search.ts";
import "../session.ts";

export function resolveCodeImports(
  context: Pinned<CodeLoadContext>,
  key: LoadKey,
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  analyzed: Pinned<Analyzed>,
): LoadedCode {
  const atoms = context.atoms;
  const sites = analyzed.analysis.importSites;
  const resolutions = pinned(roomy<SiteResolution>(sites.length));
  const targets = pinned(new Vec<CodeTarget>());
  const folderOfText = context.host.directoryOf(key.path);
  const required = pinned(context.filesRequiredByUnknownNamesIn(key.path));
  for (let index = 0; index < sites.length; index++) {
    const site = sites[index];
    const pathToResolveFrom = analyzed.analysis.pathToResolveFrom(index);
    let key2: LoadKey;
    if (pathToResolveFrom !== null && pathToResolveFrom.kind === ResolvedFromKind.File) {
      const path = pathToResolveFrom.value;
      key2 = new LoadKey(context.resolver.keep(atoms.bytes(path)), key.loader);
    } else if (pathToResolveFrom !== null && pathToResolveFrom.kind === ResolvedFromKind.PathFromOwnFolder) {
      const path = pathToResolveFrom.value;
      const atomsPath = atoms.bytes(path);
      const whole = pinned(join(cowDeref_U8s(context.host.directoryOf(key.path)), atomsPath));
      if (endsWithText(atomsPath, "/")) whole.addShort(0x736a2e706f6f6e2fn, 8);
      key2 = new LoadKey(context.resolver.keep(whole.bytes()), key.loader);
    } else {
      key2 = key;
    }
    const alternatives = analyzed.analysis.alternativesOf(site.specifier);
    const decisions = analyzed.analysis.decisions;
    // The front end works out more names than the transpiler reads: `let name = "bun:os"; require(name)`.
    const specifier = site.specifier;
    const isFolded =
      !(
        specifier.kind === ImportSpecifierKind.Constant &&
        !exprIdIsNone(site.specifierNode) &&
        context.host.isNameForTranspilerAlone(atoms.bytes(specifier.value))
      ) ||
      pinned(findNamesFoldedByTranspiler(hir, decisions, site.specifierNode))
        .all()
        .includes(specifier.value);
    const isRead = isFolded && isNameReadByTranspiler(hir, bound, decisions, site.kind);
    const names = isRead ? NamesKnown.ToTranspiler : NamesKnown.ToLoader;
    const folder: Bytes = cowDeref_U8s(folderOfText);
    const attribute = loaderAttribute(hir, site);
    let holds: boolean = attribute !== null && isText(atoms.bytes(attribute), "sqlite");
    if (holds) {
      const attribute = embedAttribute(hir, site);
      holds = !(attribute !== null && isText(atoms.bytes(attribute), "true"));
    }
    const opensDatabase =
      holds &&
      !analyzed.analysis.isPathFromOwnDirectory(site.specifierNode) &&
      analyzed.analysis.findResolvedForm(site.specifierNode) === null;
    const startsAtOwnFolder = analyzed.analysis.isPathFromOwnDirectory(site.specifierNode);
    const atom = loaderAttribute(hir, site);
    const typeAttribute = atom !== null ? atoms.bytes(atom) : null;
    const isWrittenInLoad = !mayHaveUnreadType(hir, site) && isPathWrittenInLoad(hir, site, names);
    const written: SiteOfComputedLoad = new SiteOfComputedLoad(folder, typeAttribute, opensDatabase, startsAtOwnFolder, isWrittenInLoad);
    const resolution = resolveSite(context, key2, hir, site, alternatives, names, written);
    const kind = site.kind;
    let resolution2: SiteResolution;
    done2: {
      if (kind.kind === ImportSiteKindTag.Require) {
        const call = kind.value;
        let found: boolean = true;
        for (const alternative of alternatives) {
          done3: {
            if (alternative.kind === ImportSpecifierKind.Constant) {
              const name = alternative.value;
              const path = atoms.bytes(name);
              if (endsWithText(path, ".json")) {
                break done3;
              }
            }
            found = false;
            break;
          }
        }
        if (found) {
          let file: CodeFile | null;
          let candidates: Lasting<ComputedCandidate[]>;
          if (resolution.kind === SiteResolutionKind.Constant) {
            const resolution2 = resolution.value;
            file = fileOf(resolution2);
            candidates = [];
          } else {
            const resolution2 = resolution.value;
            file = null;
            candidates = candidatesOf(resolution2);
          }
          const all: Lasting<CodeFile[]> = file !== null ? [file] : [];
          let holds: boolean = true;
          outer2: {
            for (const item of all) {
              if (!endsWithText(item.path, ".json")) {
                holds = false;
                break outer2;
              }
            }
            for (const candidate of candidates) {
              const file = fileOfCandidate(candidate);
              if (file === null) continue;
              if (!endsWithText(file.path, ".json")) {
                holds = false;
                break outer2;
              }
            }
          }
          if (!holds && isSiteOfHandedUrl(hir, bound, decisions, call)) {
            const notFound: CodeResolution = { kind: CodeResolutionKind.NotFound, value: CodeFailure.ModuleNotFound } as CodeResolution;
            if (resolution.kind === SiteResolutionKind.Constant) {
              resolution2 = { kind: SiteResolutionKind.Constant, value: notFound };
            } else {
              resolution2 = {
                kind: SiteResolutionKind.Computed,
                value: { kind: ComputedResolutionKind.Candidates, candidates: [], spellings: [] },
              };
            }
            break done2;
          }
        }
      }
      resolution2 = resolution;
    }
    const arms =
      (site.specifier as ImportSpecifier).kind === ImportSpecifierKind.Unknown
        ? pinned(findWrittenArms(hir, bound, decisions, site))
        : pinned(new Vec<u32>(64));
    const resolution3 = addWrittenArms(context, key2, site, arms.all(), resolution2);
    let file: CodeFile | null;
    let candidates: Lasting<ComputedCandidate[]>;
    if (resolution3.kind === SiteResolutionKind.Constant) {
      const resolution = resolution3.value;
      file = fileOf(resolution);
      candidates = [];
    } else {
      const resolution = resolution3.value;
      file = null;
      candidates = candidatesOf(resolution);
    }
    const all: Lasting<CodeFile[]> = file !== null ? [file] : [];
    let count = 0;
    {
      for (const item of all) {
        count++;
      }
      for (const candidate of candidates) {
        if (fileOfCandidate(candidate) === null) continue;
        count++;
      }
    }
    const argument = site.specifierNode;
    const analyzedNames = analyzed.analysis.knownLoadNames;
    const names2 = subarray(
      analyzedNames,
      partitionPoint(analyzedNames, 0, analyzedNames.length, (it): boolean => exprIdCmp(it[0], argument) < 0),
    );
    const followed = pinned(new Vec<u32>(64));
    for (const item of names2) {
      if (item[0] !== argument) break;
      followed.push(item[1]);
    }
    const resolution4 = addWrittenArms(context, key2, site, followed.all(), resolution3);
    const requireFilesNoted = mayRequireFilesNoted(site.kind);
    let resolution5: SiteResolution;
    if (requireFilesNoted) {
      const attributes = LoaderAttributes.ofSite(hir, site);
      resolution5 = addFilesToUnknown(context, resolution4, () => {
        const codeFiles = required.all();
        const vec: Pinned<Vec<CodeFile>> = new Vec<CodeFile>();
        for (const codeFile of codeFiles) {
          if (!attributes.requireCode(context, codeFile.path)) continue;
          vec.push(codeFile);
        }
        return vec.all();
      });
    } else {
      resolution5 = resolution4;
    }
    resolutions.push(resolution5);
    const siteLoaderKind = loaderKind(site);
    const x =
      (site.specifier as ImportSpecifier).kind === ImportSpecifierKind.Constant && callSitesIsLinkedByBundler(hir, bound, site.kind);
    const siteLoaderAttribute = loaderAttribute(hir, site);
    const bytes = siteLoaderAttribute !== null ? atoms.bytes(siteLoaderAttribute) : null;
    const haveUnreadType = mayHaveUnreadType(hir, site);
    const siteEmbedAttribute = embedAttribute(hir, site);
    const bytes2 = siteEmbedAttribute !== null ? atoms.bytes(siteEmbedAttribute) : null;
    const siteKind = site.kind as ImportSiteKind;
    const kind2 = site.kind as ImportSiteKind;
    const origin = pinned(
      new TargetOrigin(
        siteLoaderKind,
        /* isLinkedByBundler */ x,
        /* typeAttribute */ bytes,
        haveUnreadType,
        /* embedAttribute */ bytes2,
        /* isStatement */ siteKind.kind === ImportSiteKindTag.Import ||
          siteKind.kind === ImportSiteKindTag.ExportFrom ||
          siteKind.kind === ImportSiteKindTag.ExportStar,
        /* isExport */ kind2.kind === ImportSiteKindTag.ExportFrom || kind2.kind === ImportSiteKindTag.ExportStar,
        /* increasesDepth */ alternatives.some(x => !isRelative(constantPrefix(atoms, x))),
        /* isNameFollowed */ false,
        mayImportModuleForm(hir, site.kind),
      ),
    );
    const siteResolution = resolution5 as SiteResolution;
    let file2: CodeFile | null;
    let candidates2: Lasting<ComputedCandidate[]>;
    if (siteResolution.kind === SiteResolutionKind.Constant) {
      const resolution = siteResolution.value;
      file2 = fileOf(resolution);
      candidates2 = [];
    } else {
      const resolution = siteResolution.value;
      file2 = null;
      candidates2 = candidatesOf(resolution);
    }
    const codeFiles: Lasting<CodeFile[]> = file2 !== null ? [file2] : [];
    let count2 = 0;
    {
      for (const place of codeFiles) {
        const i = count2++;
        const increasesDepth =
          origin.increasesDepth && (place.hostModule !== null || !resolverIsSamePackage(context.resolver, key2.path, place.path));
        const origin2 = pinned(
          new TargetOrigin(
            origin.kind,
            origin.isLinkedByBundler,
            origin.typeAttribute,
            origin.mayHaveUnreadType,
            origin.embedAttribute,
            origin.isStatement,
            origin.isExport,
            increasesDepth,
            /* isNameFollowed */ i >= count,
            origin.mayImportModuleForm,
          ),
        );
        addTarget(context, targets, origin2, place);
      }
      for (const place of candidates2) {
        const file = fileOfCandidate(place);
        if (file === null) continue;
        const i = count2++;
        const increasesDepth =
          (origin.increasesDepth as boolean) &&
          (file.hostModule !== null || !resolverIsSamePackage(context.resolver, key2.path, file.path));
        const origin2 = pinned(
          new TargetOrigin(
            origin.kind,
            origin.isLinkedByBundler,
            origin.typeAttribute,
            origin.mayHaveUnreadType,
            origin.embedAttribute,
            origin.isStatement,
            origin.isExport,
            increasesDepth,
            /* isNameFollowed */ i >= count,
            origin.mayImportModuleForm,
          ),
        );
        addTarget(context, targets, origin2, file);
      }
    }
  }
  const code = pinned(
    new LoadedCode(
      analyzed.moved(),
      resolutions.moved(),
      /* implied */ new Vec<CodeResolution>(),
      targets.moved(),
      /* targetsBySpecifier */ HashMap.default2(OfU32AndCodeImportKind),
      /* typesAnswers */ new Vec<[u32, ResolutionMode, u32]>(),
      /* isInTypesProgram */ false,
      ImportRequests.default(),
      new Vec<ExportedRequire>(),
    ),
  );
  code.indexTargetsBySpecifier();
  return code.moved();
}

function addWrittenArms(
  context: Pinned<CodeLoadContext>,
  key: LoadKey,
  site: ImportSite,
  arms: Lasting<SemaAtom[]>,
  resolution: SiteResolution,
): SiteResolution {
  const kind = codeImportKindFromSite(site.kind);
  const kind2 = codeImportFormFromSite(site.kind);
  return addFilesToUnknown(context, resolution, () => {
    const all = pinned(new Vec<CodeFile>());
    for (const arm of arms) {
      const specifier = resolveSpecifier(context, key, context.atoms.bytes(arm), [kind, kind2]);
      const codeFile = specifier.kind === CodeResolutionKind.File ? specifier.value : null;
      if (codeFile === null) continue;
      all.push(codeFile);
    }
    return all.all();
  });
}

function addFilesToUnknown(context: Pinned<CodeLoadContext>, resolution: SiteResolution, files: () => Lasting<CodeFile[]>): SiteResolution {
  if (!(resolution.kind === SiteResolutionKind.Computed && resolution.value.kind === ComputedResolutionKind.All)) return resolution;
  const cause = resolution.value.cause;
  const hostModules = resolution.value.hostModules;
  const candidates = pinned(vecCopied<ComputedCandidate>(hostModules));
  for (const file of files()) {
    const computedCandidate: ComputedCandidate = { kind: ComputedCandidateKind.File, value: file };
    if (!candidates.all().some(other => equalsComputedCandidate(other, computedCandidate))) {
      candidates.push({ kind: ComputedCandidateKind.File, value: file });
    }
  }
  if (candidates.length === hostModules.length) return resolution;
  return {
    kind: SiteResolutionKind.Computed,
    value: { kind: ComputedResolutionKind.All, cause, hostModules: allocSliceCopy<ComputedCandidate>(candidates.all()) },
  };
}

const enum NamesKnown {
  ToTranspiler,
  ToLoader,
}

function resolveSite(
  context: Pinned<CodeLoadContext>,
  key: LoadKey,
  hir: Pinned<FileInInArena>,
  site: ImportSite,
  alternatives: Lasting<ImportSpecifier[]>,
  names: NamesKnown,
  written: SiteOfComputedLoad,
): SiteResolution {
  const { atoms, resolver } = context;
  const kind = site.kind;
  let form: CodeImportForm;
  done: {
    if (kind.kind === ImportSiteKindTag.ImportEquals) {
      const it = kind.value;
      const list = hir.importEquals;
      const id = (list !== null ? list.all() : [])[it].stmt;
      if (hir.stmts[id].loc.equals(TextRange.default())) {
        form = CodeImportForm.WrittenByHost;
        break done;
      }
    }
    form = codeImportFormFromSite(kind);
  }
  const kind2 = codeImportKindFromSite(site.kind);
  const siteSpecifier = site.specifier;
  let specifier: Bytes;
  switch (siteSpecifier.kind) {
    case ImportSpecifierKind.Constant: {
      const siteSpecifierSpecifier = siteSpecifier.value;
      specifier = atoms.bytes(siteSpecifierSpecifier);
      break;
    }
    case ImportSpecifierKind.Pattern: {
      const { prefix, suffix } = siteSpecifier;
      const atomsPrefix = atoms.bytes(prefix);
      const atomsSuffix = atoms.bytes(suffix);
      const resolution = resolvePattern(context, key, atomsPrefix, atomsSuffix, [kind2, form], written);
      return { kind: SiteResolutionKind.Computed, value: resolution };
    }
    case ImportSpecifierKind.OneOf: {
      const texts = pinned(new Vec<[Bytes, Bytes | null]>());
      for (const alternative of alternatives) {
        let bytes: [Bytes, Bytes | null];
        switch (alternative.kind) {
          case ImportSpecifierKind.Constant: {
            const text = alternative.value;
            bytes = [atoms.bytes(text), null];
            break;
          }
          case ImportSpecifierKind.Pattern: {
            const { prefix, suffix } = alternative;
            bytes = [atoms.bytes(prefix), atoms.bytes(suffix)];
            break;
          }
          case ImportSpecifierKind.OneOf:
          case ImportSpecifierKind.Unknown:
            bytes = [NOTHING, NOTHING];
            break;
        }
        if (!(bytes[1] !== null || !(names === NamesKnown.ToLoader && context.host.isNameForTranspilerAlone(bytes[0])))) continue;
        texts.push(bytes);
      }
      const request = pinned(
        new ComputedCodeRequest(
          /* prefix */ NOTHING,
          /* suffix */ NOTHING,
          /* importer */ key.path,
          cowDeref_U8s(directoryOfRequest(context, key, form)),
          kind2,
          form,
          /* site */ written,
        ),
      );
      return { kind: SiteResolutionKind.Computed, value: resolverResolveAlternativeCode(resolver, request, texts.all()) };
    }
    case ImportSpecifierKind.Unknown: {
      const resolution = resolvePattern(context, key, NOTHING, NOTHING, [kind2, form], written);
      return {
        kind: SiteResolutionKind.Computed,
        value: { kind: ComputedResolutionKind.All, cause: ComputedUnknown.NoPattern, hostModules: candidatesOf(resolution) },
      };
    }
  }
  if (site.isHostValue) {
    return {
      kind: SiteResolutionKind.Constant,
      value: { kind: CodeResolutionKind.External, specifier: resolver.keep(specifier), what: ExternalKind.HostValue },
    };
  }
  if (isMacroImport(hir, site)) return { kind: SiteResolutionKind.Constant, value: { kind: CodeResolutionKind.Erased } };
  const x = names === NamesKnown.ToLoader && context.host.isNameForTranspilerAlone(specifier);
  const resolution: CodeResolution = x
    ? { kind: CodeResolutionKind.NotFound, value: CodeFailure.ModuleNotFound }
    : resolveSpecifier(context, key, specifier, [kind2, form]);
  const resolution2: CodeResolution = leaveOutsideWithPackage(context, key, hir, site, names, resolution) ?? resolution;
  const resolution3 = resolveFileLoadedAnotherWay(context, key, hir, site, specifier, resolution2);
  const resolution4 = resolveDataUrl(context, hir, site, names, resolution3) ?? resolution3;
  const resolution5 = resolveDatabase(context, hir, site, written, specifier, resolution4) ?? resolution4;
  const resolution6 = resolveAtRunTime(context, site, specifier, resolution5) ?? resolution5;
  return { kind: SiteResolutionKind.Constant, value: isGetBuiltinModule(site.kind) ? builtinModuleOrErased(resolution6) : resolution6 };
}

export class LoadedCode implements Value {
  constructor(
    readonly analyzed: Inline<Pinned<Analyzed>>,
    readonly resolutions: Inline<Pinned<Vec<SiteResolution>>>,
    readonly implied: Inline<Pinned<Vec<CodeResolution>>>,
    readonly targets: Inline<Pinned<Vec<CodeTarget>>>,
    readonly targetsBySpecifier: Inline<Pinned<HashMap<[SemaAtom, CodeImportKind], u32, typeof OfU32AndCodeImportKind>>>,
    readonly typesAnswers: Inline<Pinned<Vec<[SemaAtom, ResolutionMode, u32]>>>,
    public isInTypesProgram: boolean,
    readonly requests: Inline<Pinned<ImportRequests>>,
    readonly exportedRequires: Inline<Pinned<Vec<ExportedRequire>>>,
  ) {}

  moved(): LoadedCode {
    return new LoadedCode(
      this.analyzed.moved(),
      this.resolutions.moved(),
      this.implied.moved(),
      this.targets.moved(),
      this.targetsBySpecifier.moved(),
      this.typesAnswers.moved(),
      this.isInTypesProgram,
      this.requests.moved(),
      this.exportedRequires.moved(),
    );
  }

  answerTypesFromCode(this: Pinned<LoadedCode>, role: FileRole, names: Lasting<[SemaAtom, ResolutionMode, boolean][]>): boolean {
    if (role !== FileRole.Inferred || this.isInTypesProgram) return false;
    const answered = pinned(HashSet.default2<[SemaAtom, ResolutionMode], typeof OfU32AndResolutionMode>(OfU32AndResolutionMode));
    for (const [specifier, mode] of names) {
      const target = this.findTarget(specifier, mode);
      if (target !== null && answered.insert([specifier, mode])) this.typesAnswers.push([specifier, mode, target]);
    }
    return true;
  }

  forgetImplied(this: Pinned<LoadedCode>): void {
    const all = this.resolutions.all();
    let sum: usize = 0;
    for (const item of all) {
      let file: CodeFile | null;
      let candidates: Lasting<ComputedCandidate[]>;
      if (item.kind === SiteResolutionKind.Constant) {
        const resolution = item.value;
        file = fileOf(resolution);
        candidates = [];
      } else {
        const resolution = item.value;
        file = null;
        candidates = candidatesOf(resolution);
      }
      const codeFiles: Lasting<CodeFile[]> = file !== null ? [file] : [];
      let count = 0;
      for (const codeFile of codeFiles) count++;
      for (const candidate of candidates) {
        if (fileOfCandidate(candidate) === null) continue;
        count++;
      }
      sum += count;
    }
    this.targets.truncate(sum);
    this.implied.length = 0;
  }

  indexTargetsBySpecifier(this: Pinned<LoadedCode>): void {
    this.targetsBySpecifier.clear();
    let target: u32 = 0;
    const analysis = this.analyzed.analysis;
    const all = analysis.importSites;
    const siteResolutions = this.resolutions.all();
    const count = Math.min(all.length, siteResolutions.length);
    for (let i = 0; i < count; i++) {
      const site = all[i];
      const resolution = siteResolutions[i];
      if (resolution.kind === SiteResolutionKind.Constant && resolution.value.kind === CodeResolutionKind.File) {
        const specifier = site.specifier;
        if (specifier.kind === ImportSpecifierKind.Constant) {
          const specifier2 = specifier.value;
          if (analysis.pathToResolveFrom(i) === null) {
            const kind = codeImportKindFromSite(site.kind);
            this.targetsBySpecifier.findOrInsert([specifier2, kind], target);
          }
        }
      }
      const siteResolution = resolution;
      let file: CodeFile | null;
      let candidates: Lasting<ComputedCandidate[]>;
      if (siteResolution.kind === SiteResolutionKind.Constant) {
        const resolution = siteResolution.value;
        file = fileOf(resolution);
        candidates = [];
      } else {
        const resolution = siteResolution.value;
        file = null;
        candidates = candidatesOf(resolution);
      }
      const codeFiles: Lasting<CodeFile[]> = file !== null ? [file] : [];
      let count2 = 0;
      for (const codeFile of codeFiles) count2++;
      for (const candidate of candidates) {
        if (fileOfCandidate(candidate) === null) continue;
        count2++;
      }
      target = (target + (count2 >>> 0)) >>> 0;
    }
  }

  answerTypesFromDataLoader(this: Pinned<LoadedCode>, host: CodeHost, specifier: SemaAtom, mode: ResolutionMode): boolean {
    const index = this.findTarget(specifier, mode);
    if (index === null) return false;
    const key = this.targets.room[index].key;
    if (key.loader === 0 || host.loadsAsCode(key.path, key.loader)) return false;
    this.typesAnswers.push([specifier, mode, index]);
    return true;
  }

  addImplied(
    this: Pinned<LoadedCode>,
    context: Pinned<CodeLoadContext>,
    key: LoadKey,
    hir: Pinned<FileInInArena>,
    bound: Pinned<BoundInInArena>,
    payload: Ref<DynAny | null>,
  ): void {
    const { host, resolver } = context;
    const request = pinned(new FinishedFile(key.path, hir, bound, this.analyzed.analysis, context.atoms, this.resolutions.all()));
    const answers = host.finishFile(request, payload);
    for (const answer of answers.all()) {
      let resolution: CodeResolution;
      switch (answer.kind) {
        case HostResolutionKind.Path: {
          const path = answer.value;
          resolution = { kind: CodeResolutionKind.File, value: new CodeFile(resolver.keep(path.bytes()), null, null) };
          break;
        }
        case HostResolutionKind.ModuleSource: {
          const module = answer.module;
          resolution = { kind: CodeResolutionKind.File, value: new CodeFile(resolver.keep(answer.path.bytes()), module, null) };
          break;
        }
        case HostResolutionKind.Module: {
          const module = answer.value;
          resolution = { kind: CodeResolutionKind.HostModule, value: module };
          break;
        }
        default:
          continue;
      }
      this.implied.push(resolution);
      const file = fileOf(resolution);
      if (file !== null) addTarget(context, this.targets, IMPLIED_IMPORT, file);
    }
    const importSites = this.analyzed.analysis.importSites;
    const siteResolutions = this.resolutions.all();
    const count = Math.min(importSites.length, siteResolutions.length);
    const askedUnderUnreadTypes = pinned(new Vec<CodeFile>());
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const resolution = siteResolutions[i];
      if (!(mayHaveUnreadType(hir, site) && !writesOutOptionsWithoutType(hir, site))) continue;
      const codeFile = resolution.kind === SiteResolutionKind.Constant ? fileOf(resolution.value) : null;
      if (codeFile === null) continue;
      askedUnderUnreadTypes.push(codeFile);
    }
    for (const file of askedUnderUnreadTypes.all()) {
      for (const typeAttribute of host.typesAskedWhereOptionsAreUnread(file.path)) {
        const origin = pinned(
          new TargetOrigin(
            CodeImportKind.Import,
            /* isLinkedByBundler */ false,
            typeAttribute,
            /* mayHaveUnreadType */ false,
            /* embedAttribute */ null,
            /* isStatement */ false,
            /* isExport */ false,
            /* increasesDepth */ false,
            /* isNameFollowed */ false,
            /* mayImportModuleForm */ false,
          ),
        );
        this.implied.push({ kind: CodeResolutionKind.File, value: file });
        addTarget(context, this.targets, origin, file);
      }
    }
  }

  answerTypesFromNamedLoader(this: Pinned<LoadedCode>, specifier: SemaAtom, mode: ResolutionMode): void {
    "use inline";
    const index = this.findTarget(specifier, mode);
    if (index === null) return;
    if (this.targets.room[index].hasLoaderAttribute) this.typesAnswers.push([specifier, mode, index]);
  }

  programPath(this: Pinned<LoadedCode>, host: DynHost, key: [SemaAtom, ResolutionMode], found: Bytes): Bytes {
    const index = this.findTarget(key[0], key[1]);
    if (index === null) return found;
    const target = this.targets.room[index];
    if (isSameFile(host, found, target)) return target.key.path;
    return found;
  }

  findTarget(this: Pinned<LoadedCode>, specifier: SemaAtom, mode: ResolutionMode): u32 | null {
    let matching: CodeImportKind;
    let other: CodeImportKind;
    if (mode === ResolutionMode.Require) {
      matching = CodeImportKind.Require;
      other = CodeImportKind.Import;
    } else {
      matching = CodeImportKind.Import;
      other = CodeImportKind.Require;
    }
    const matching22 = matching;
    const other2 = other;
    const targets = this.targetsBySpecifier;
    const x = targets.lookUp([specifier, matching22]);
    const target = x !== undefined ? x : null;
    const x2: u32 | null = target !== null ? target : targets.get([specifier, other2]);
    return x2;
  }
}

function leaveOutsideWithPackage(
  context: Pinned<CodeLoadContext>,
  key: LoadKey,
  hir: Pinned<FileInInArena>,
  site: ImportSite,
  names: NamesKnown,
  resolution: CodeResolution,
): CodeResolution | null {
  const siteSpecifier = site.specifier;
  if (!(resolution.kind === CodeResolutionKind.File && siteSpecifier.kind === ImportSpecifierKind.Constant)) return null;
  const file = resolution.value;
  const specifier = siteSpecifier.value;
  const kind = site.kind;
  const loads =
    kind.kind === ImportSiteKindTag.ImportCall ||
    kind.kind === ImportSiteKindTag.Require ||
    kind.kind === ImportSiteKindTag.ImportMetaRequire;
  if (!loads || !context.host.leavesPackagesOutside()) return null;
  const form = codeImportFormFromSite(site.kind);
  const request = new CodeRequest(
    context.atoms.bytes(specifier),
    /* importer */ key.path,
    cowDeref_U8s(directoryOfRequest(context, key, form)),
    codeImportKindFromSite(site.kind),
    form,
  );
  const resolver = context.resolver;
  if (!resolverLeadsIntoPackageLeftOutside(resolver, request, file.path)) return null;
  const isReadByBundler = names === NamesKnown.ToTranspiler && isNameWrittenOut(hir, site.specifierNode);
  return !isReadByBundler
    ? { kind: CodeResolutionKind.External, specifier: resolver.keep(request.specifier), what: ExternalKind.UncompiledCode }
    : null;
}

function resolveFileLoadedAnotherWay(
  context: Pinned<CodeLoadContext>,
  key: LoadKey,
  hir: Pinned<FileInInArena>,
  site: ImportSite,
  specifier: Bytes,
  resolution: CodeResolution,
): CodeResolution {
  const isOutside = resolution.kind === CodeResolutionKind.External;
  const typeAttribute = loaderAttribute(hir, site);
  if (!(typeAttribute !== null && isOutside)) return resolution;
  const kind = codeImportKindFromSite(site.kind);
  const codeResolution = resolveSpecifier(context, key, specifier, [kind, CodeImportForm.Macro]);
  let path: Bytes;
  if (codeResolution.kind !== CodeResolutionKind.External || codeResolution.what !== ExternalKind.HostValue) return resolution;
  const codeResolutionPath = codeResolution.specifier;
  if (!context.host.leavesToRunTime(codeResolutionPath)) return resolution;
  path = codeResolutionPath;
  const contextTypeAttribute: Bytes | null = context.atoms.bytes(typeAttribute);
  const siteKind = loaderKind(site);
  const request = resolverLoaderRequest(context.resolver, path, siteKind, contextTypeAttribute, null);
  const loaderOf = context.host.loaderOf(request);
  const kind2 = loaderKind(site);
  const request2 = resolverLoaderRequest(context.resolver, path, kind2, null, null);
  if (loaderOf === context.host.loaderOf(request2)) return resolution;
  return { kind: CodeResolutionKind.File, value: new CodeFile(path, null, null) };
}

function resolveDataUrl(
  context: Pinned<CodeLoadContext>,
  hir: Pinned<FileInInArena>,
  site: ImportSite,
  names: NamesKnown,
  resolution: CodeResolution,
): CodeResolution | null {
  if (!(resolution.kind === CodeResolutionKind.External && resolution.what === ExternalKind.UncompiledCode)) return null;
  const specifier = resolution.specifier;
  const hasType = loaderAttribute(hir, site) !== null || mayHaveUnreadType(hir, site);
  if (hasType || !isPathWrittenInLoad(hir, site, names)) return null;
  const path = context.host.createModuleFromDataUrl(specifier);
  if (path === null) return null;
  return { kind: CodeResolutionKind.File, value: new CodeFile(context.resolver.keep(path.bytes()), null, null) };
}

/** Whether a bundler reads the path, which is written out where it is loaded. */
function isPathWrittenInLoad(hir: Pinned<FileInInArena>, site: ImportSite, names: NamesKnown): boolean {
  switch (site.kind.kind) {
    case ImportSiteKindTag.Import:
    case ImportSiteKindTag.ExportFrom:
    case ImportSiteKindTag.ExportStar:
    case ImportSiteKindTag.ImportEquals:
      return true;
    case ImportSiteKindTag.ImportCall:
    case ImportSiteKindTag.Require:
      return names === NamesKnown.ToTranspiler && isNameWrittenOut(hir, site.specifierNode);
    default:
      return false;
  }
}

function resolveDatabase(
  context: Pinned<CodeLoadContext>,
  hir: Pinned<FileInInArena>,
  site: ImportSite,
  written: SiteOfComputedLoad,
  specifier: Bytes,
  resolution: CodeResolution,
): CodeResolution | null {
  const isPath = startsWithText(specifier, "./") || startsWithText(specifier, "../");
  let isOpenedAtRun: boolean;
  if (resolution.kind === CodeResolutionKind.File) {
    const file = resolution.value;
    isOpenedAtRun = file.hostModule === null && written.opensDatabase;
  } else if (resolution.kind === CodeResolutionKind.NotFound && resolution.value === CodeFailure.ModuleNotFound) {
    const value = loaderAttribute(hir, site);
    isOpenedAtRun = value !== null && isText(context.atoms.bytes(value), "sqlite");
    if (isOpenedAtRun) {
      const value = embedAttribute(hir, site);
      isOpenedAtRun = !(value !== null && isText(context.atoms.bytes(value), "true"));
    }
  } else {
    isOpenedAtRun = false;
  }
  if (!isPath || !isOpenedAtRun) return null;
  let path: Pinned<Buf>;
  if (written.startsAtOwnFolder) {
    const fileOfDatabase = context.host.createFileOfDatabase(join(written.folder, specifier).bytes());
    if (fileOfDatabase === null) return null;
    path = fileOfDatabase;
  } else {
    const fileOfDatabase = context.host.createFileOfDatabase(specifier);
    if (fileOfDatabase === null) return null;
    path = fileOfDatabase;
  }
  return { kind: CodeResolutionKind.File, value: new CodeFile(context.resolver.keep(path.bytes()), null, null) };
}

function resolveAtRunTime(
  context: Pinned<CodeLoadContext>,
  site: ImportSite,
  specifier: Bytes,
  resolution: CodeResolution,
): CodeResolution | null {
  const kind = site.kind;
  const isLoad =
    kind.kind === ImportSiteKindTag.ImportCall ||
    kind.kind === ImportSiteKindTag.Require ||
    kind.kind === ImportSiteKindTag.RequireResolve ||
    kind.kind === ImportSiteKindTag.ImportMetaRequire;
  const siteKind = site.kind;
  const isDeclaration =
    siteKind.kind === ImportSiteKindTag.Import ||
    siteKind.kind === ImportSiteKindTag.ExportFrom ||
    siteKind.kind === ImportSiteKindTag.ExportStar ||
    siteKind.kind === ImportSiteKindTag.ImportEquals;
  if (!isLoad && !isDeclaration) return null;
  const contextKind = context.host.kindOfFileMissingAtBuild();
  if (contextKind === null) return null;
  const isAbsent =
    resolution.kind === CodeResolutionKind.NotFound && resolution.value === CodeFailure.ModuleNotFound
      ? isLoad && isAbsolute(specifier)
      : resolution.kind === CodeResolutionKind.NotFound &&
        resolution.value === CodeFailure.QueryString &&
        contextKind === ExternalKind.UncompiledCode;
  return isAbsent ? { kind: CodeResolutionKind.External, specifier: context.resolver.keep(specifier), what: contextKind } : null;
}

function isGetBuiltinModule(kind: ImportSiteKind): boolean {
  "use inline";
  if (kind.kind === ImportSiteKindTag.GetBuiltinModule) return true;
  return false;
}

function builtinModuleOrErased(resolution: CodeResolution): CodeResolution {
  switch (resolution.kind) {
    case CodeResolutionKind.HostModule:
      return resolution;
    case CodeResolutionKind.External:
      if (resolution.what === ExternalKind.HostValue) return resolution;
      if (resolution.what === ExternalKind.UncompiledCode) return { kind: CodeResolutionKind.Erased };
      unreachable();
    case CodeResolutionKind.File: {
      const file = resolution.value;
      if (file.hostModule !== null) return resolution;
      return { kind: CodeResolutionKind.Erased };
    }
    case CodeResolutionKind.Erased:
    case CodeResolutionKind.NotFound:
      return { kind: CodeResolutionKind.Erased };
  }
}

function directoryOfRequest(context: Pinned<CodeLoadContext>, key: LoadKey, form: CodeImportForm): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  switch (form) {
    case CodeImportForm.Dynamic:
      return context.host.directoryOfDynamicImports(key.path);
    default:
      return context.host.directoryOf(key.path);
  }
}

function resolveSpecifier(
  context: Pinned<CodeLoadContext>,
  key: LoadKey,
  specifier: Bytes,
  given: [CodeImportKind, CodeImportForm],
): CodeResolution {
  const [kind, form] = given;
  return resolverResolveCode(
    context.resolver,
    new CodeRequest(specifier, /* importer */ key.path, cowDeref_U8s(directoryOfRequest(context, key, form)), kind, form),
  );
}

function resolvePattern(
  context: Pinned<CodeLoadContext>,
  key: LoadKey,
  prefix: Bytes,
  suffix: Bytes,
  given: [CodeImportKind, CodeImportForm],
  site: SiteOfComputedLoad,
): ComputedResolution {
  const [kind, form] = given;
  return resolverResolveComputedCode(
    context.resolver,
    new ComputedCodeRequest(
      prefix,
      suffix,
      /* importer */ key.path,
      cowDeref_U8s(directoryOfRequest(context, key, form)),
      kind,
      form,
      site,
    ),
  );
}

function constantPrefix(atoms: Pinned<Interner>, specifier: ImportSpecifier): Bytes {
  "use inline";
  if (specifier.kind === ImportSpecifierKind.Constant || specifier.kind === ImportSpecifierKind.Pattern) {
    const text =
      specifier.kind === ImportSpecifierKind.Constant
        ? specifier.value
        : specifier.kind === ImportSpecifierKind.Pattern
          ? specifier.prefix
          : unreachable();
    return atoms.bytes(text);
  }
  return NOTHING;
}

function typeAttribute(hir: Pinned<FileInInArena>, site: ImportSite): SemaAtom | null {
  "use inline";
  const attributes = exprIdSome(site.attributes);
  if (attributes === null) return null;
  return fileInImportAttribute(hir, attributes, KNOWN_type);
}

function isMacroImport(hir: Pinned<FileInInArena>, site: ImportSite): boolean {
  const kind = site.kind;
  if (kind.kind === ImportSiteKindTag.Import || kind.kind === ImportSiteKindTag.ExportFrom || kind.kind === ImportSiteKindTag.ExportStar)
    return typeAttribute(hir, site) === macro;
  return false;
}

function loaderAttribute(hir: Pinned<FileInInArena>, site: ImportSite): SemaAtom | null {
  const attribute = typeAttribute(hir, site);
  return attribute !== null && attribute !== macro ? attribute : null;
}

function mayHaveUnreadType(hir: Pinned<FileInInArena>, site: ImportSite): boolean {
  const kind = site.kind;
  if (kind.kind !== ImportSiteKindTag.ImportCall) return false;
  const call = kind.value;
  const kind2 = hir.exprs[call].kind;
  const hasOptions = kind2.kind !== ExprKindTag.ImportCall || kind2.args.len > 1;
  return hasOptions && typeAttribute(hir, site) === null;
}

/** Whether a `require()` has options that may name a type that the build doesn't know. */
export function mayNameTypeAtRunTime(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  site: ImportSite,
): boolean {
  const kind = site.kind;
  if (!(kind.kind === ImportSiteKindTag.Require || kind.kind === ImportSiteKindTag.ImportMetaRequire)) return false;
  const call = kind.value;
  const kind2 = hir.exprs[call].kind;
  if (kind2.kind !== ExprKindTag.Call) return false;
  const call2 = kind2.value;
  const call3 = hir.calls[call2];
  const { callee, args } = call3;
  const found = findRequireCall(hir, bound, decisions, callee, args);
  const arguments_ = found !== null ? found.args : args;
  const range = arguments_.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  const from2 = rangeFrom + 1;
  if (from2 >= to) return false;
  const options = exprIdFrom(ids[from2]);
  const namesType = writtenMember(hir, options, KNOWN_type).kind !== WrittenMemberKind.Absent;
  return namesType && typeAttribute(hir, site) === null;
}

const enum WrittenMemberKind {
  Unread,
  Absent,
  Value,
}
type WrittenMember =
  | { readonly kind: WrittenMemberKind.Unread }
  | { readonly kind: WrittenMemberKind.Absent }
  | { readonly kind: WrittenMemberKind.Value; readonly value: ExprId };

function writtenMember(hir: Pinned<FileInInArena>, object: ExprId, name: SemaAtom): WrittenMember {
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, object)].kind;
  if (kind.kind !== ExprKindTag.Object) return { kind: WrittenMemberKind.Unread };
  const props = kind.value;
  let found: WrittenMember = { kind: WrittenMemberKind.Absent };
  const from = props.start;
  const end = (props.start + props.len) >>> 0;
  for (let i = from; i < end; i++) {
    const prop = hir.props[propIdFrom(i)];
    const { kind: x, key: x2 } = prop;
    if (x === PropKind.Spread || x2.kind === PropKeyKind.Computed) return { kind: WrittenMemberKind.Unread };
    if (x2.kind === PropKeyKind.Name) {
      const key = x2.value;
      if (key === __proto__) return { kind: WrittenMemberKind.Unread };
    }
    if (x === PropKind.Init && x2.kind === PropKeyKind.Name && x2.value === name) {
      found = { kind: WrittenMemberKind.Value, value: prop.value } as WrittenMember;
    } else if (x2.kind === PropKeyKind.Name) {
      const key = x2.value;
      if (key === name) return { kind: WrittenMemberKind.Unread };
    }
  }
  return found;
}

export function writesOutOptionsWithoutType(hir: Pinned<FileInInArena>, site: ImportSite): boolean {
  const kind = site.kind;
  if (kind.kind !== ImportSiteKindTag.ImportCall) return false;
  const call = kind.value;
  const kind2 = hir.exprs[call].kind;
  if (kind2.kind !== ExprKindTag.ImportCall) return false;
  const range = kind2.args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  const from2 = rangeFrom + 1;
  if (from2 >= to) return false;
  const options = exprIdFrom(ids[from2]);
  const member = writtenMember(hir, options, KNOWN_with);
  switch (member.kind) {
    case WrittenMemberKind.Unread:
      return false;
    case WrittenMemberKind.Absent:
      return true;
    case WrittenMemberKind.Value: {
      const with_ = member.value;
      if (writtenMember(hir, with_, KNOWN_type).kind === WrittenMemberKind.Absent) return true;
      return false;
    }
  }
}

function embedAttribute(hir: Pinned<FileInInArena>, site: ImportSite): SemaAtom | null {
  "use inline";
  const attributes = exprIdSome(site.attributes);
  if (attributes === null) return null;
  return fileInImportAttribute(hir, attributes, embed);
}

export function mayRequireFilesNoted(site: ImportSiteKind): boolean {
  "use inline";
  if (site.kind === ImportSiteKindTag.Require || site.kind === ImportSiteKindTag.ImportMetaRequire) return true;
  return false;
}

export class LoaderAttributes implements Value {
  constructor(
    readonly typeAttribute: SemaAtom | null,
    readonly embedAttribute: SemaAtom | null,
  ) {}

  equals(loaderAttributes: LoaderAttributes): boolean {
    return this.typeAttribute === loaderAttributes.typeAttribute && this.embedAttribute === loaderAttributes.embedAttribute;
  }

  static ofSite(hir: Pinned<FileInInArena>, site: ImportSite): LoaderAttributes {
    return new LoaderAttributes(loaderAttribute(hir, site), embedAttribute(hir, site));
  }

  isEmpty(): boolean {
    "use inline";
    return this.typeAttribute === null && this.embedAttribute === null;
  }

  requireCode(context: Pinned<CodeLoadContext>, path: Bytes): boolean {
    if (this.isEmpty()) return true;
    const value = this.typeAttribute;
    const typeAttribute = value !== null ? context.atoms.bytes(value) : null;
    const embedAttribute = this.embedAttribute;
    const embedAttribute2 = embedAttribute !== null ? context.atoms.bytes(embedAttribute) : null;
    const base = resolverLoaderRequest(context.resolver, path, CodeImportKind.Require, typeAttribute, embedAttribute2);
    const request = pinned(new LoaderRequest(base.path, base.kind, /* isLinkedByBundler */ false, base.typeAttribute, base.embedAttribute));
    const loader = context.host.loaderOf(request);
    return context.host.loadsAsCode(path, loader);
  }
}

function loaderKind(site: ImportSite): CodeImportKind {
  "use inline";
  const kind = site.kind;
  if (
    kind.kind === ImportSiteKindTag.ImportEquals ||
    kind.kind === ImportSiteKindTag.Require ||
    kind.kind === ImportSiteKindTag.ImportMetaRequire
  )
    return CodeImportKind.Require;
  return CodeImportKind.Import;
}

/** Whether the site loads a file as an ES module and names none of its exports. */
function mayImportModuleForm(hir: Pinned<FileInInArena>, site: ImportSiteKind): boolean {
  switch (site.kind) {
    case ImportSiteKindTag.Import: {
      const import_ = site.value;
      const self = hir.imports[import_].named;
      const from = self.start;
      const end = (self.start + self.len) >>> 0;
      return atomIsNone(hir.imports[import_].default_) && allFrom(from, end, i => hir.importSpecs[importSpecIdFrom(i)].typeOnly);
    }
    case ImportSiteKindTag.ExportFrom: {
      const export_ = site.value;
      const self = hir.exports[export_].items;
      const from = self.start;
      const end = (self.start + self.len) >>> 0;
      return allFrom(from, end, i => hir.exportSpecs[exportSpecIdFrom(i)].typeOnly);
    }
    case ImportSiteKindTag.ExportStar:
    case ImportSiteKindTag.ImportCall:
    case ImportSiteKindTag.ImportByTestRunner:
      return true;
    default:
      return false;
  }
}

class TargetOrigin implements Value {
  constructor(
    readonly kind: CodeImportKind,
    public isLinkedByBundler: boolean,
    readonly typeAttribute: Bytes | null,
    readonly mayHaveUnreadType: boolean,
    readonly embedAttribute: Bytes | null,
    readonly isStatement: boolean,
    readonly isExport: boolean,
    readonly increasesDepth: boolean,
    readonly isNameFollowed: boolean,
    readonly mayImportModuleForm: boolean,
  ) {}
}

const IMPLIED_IMPORT: Pinned<TargetOrigin> = new TargetOrigin(
  CodeImportKind.Import,
  /* isLinkedByBundler */ true,
  /* typeAttribute */ null,
  /* mayHaveUnreadType */ false,
  /* embedAttribute */ null,
  /* isStatement */ true,
  /* isExport */ false,
  /* increasesDepth */ false,
  /* isNameFollowed */ false,
  /* mayImportModuleForm */ false,
);

function addTarget(context: Pinned<CodeLoadContext>, targets: Pinned<Vec<CodeTarget>>, origin: Pinned<TargetOrigin>, file: CodeFile): u32 {
  const { host, resolver } = context;
  const {
    kind,
    isLinkedByBundler,
    typeAttribute,
    mayHaveUnreadType,
    embedAttribute,
    isStatement,
    isExport,
    increasesDepth,
    isNameFollowed,
    mayImportModuleForm,
  } = origin;
  const base = resolverLoaderRequest(resolver, file.path, kind, typeAttribute, embedAttribute);
  const request = pinned(new LoaderRequest(base.path, base.kind, isLinkedByBundler, base.typeAttribute, base.embedAttribute));
  const hasNoType = typeAttribute === null && embedAttribute === null;
  const moduleForm = mayImportModuleForm && hasNoType && file.hostModule === null ? context.loaderOfModuleForm(file.path) : null;
  const loader = moduleForm ?? host.loaderOf(request);
  const key = new LoadKey(file.path, loader);
  const index = targets.length;
  const hasTypeOfSharedKind = mayHaveUnreadType || (typeAttribute !== null && !isText(typeAttribute, "json"));
  const isCodeExport =
    isExport &&
    hasTypeOfSharedKind &&
    host.loadsAsCode(file.path, loader) &&
    holdsFor(resolverLoaderRequest(resolver, file.path, kind, null, null), untyped => host.loadsAsCode(file.path, host.loaderOf(untyped)));
  const required = file.required;
  targets.push(
    new CodeTarget(
      key,
      file.hostModule,
      required !== null && loader === 0 ? required : null,
      increasesDepth,
      /* hasLoaderAttribute */ typeAttribute !== null,
      isLinkedByBundler,
      /* isLoadedWithImporter */ isStatement,
      /* hasSharedType */ isStatement && hasTypeOfSharedKind,
      hasTypeOfSharedKind,
      isCodeExport,
      isNameFollowed,
    ),
  );
  return index;
}

export function fileOf(resolution: CodeResolution): CodeFile | null {
  "use inline";
  if (resolution.kind === CodeResolutionKind.File) return resolution.value;
  return null;
}

export function fileOfCandidate(candidate: ComputedCandidate): CodeFile | null {
  "use inline";
  if (candidate.kind === ComputedCandidateKind.File) return candidate.value;
  return null;
}

export function candidatesOf(resolution: ComputedResolution): Lasting<ComputedCandidate[]> {
  "use inline";
  if (resolution.kind === ComputedResolutionKind.Candidates) {
    const candidates = resolution.candidates;
    return candidates;
  }
  const hostModules = resolution.hostModules;
  return hostModules;
}
