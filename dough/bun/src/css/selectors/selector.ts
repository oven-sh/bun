"use on demand";
"use among threads";
import { bytesOf64 } from "../../../rust/buf.ts";
import { type Bytes, isSame, startsWithText } from "../../../rust/bytes.ts";
import { failureOf, unreachable } from "../../../rust/core.ts";
import { type One, ToPlace, oneOf } from "../../../rust/pointers.ts";
import { Vec, pinned, roomy, vecCopied, vecOf } from "../../../rust/vec.ts";
import { ch, int, letters, subarray, u64 } from "dough";
import type { AstSymbol } from "../../ast/symbol.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { vecWriteAll } from "../../bun-core/util.ts";
import type { ArrayHashMap } from "../../collections/array-hash-map.ts";
import { smallListAt, smallListLen, smallListSlice } from "../../collections/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { ownWriteAll } from "../../common/traits.ts";
import { Feature as CssCompatFeature } from "../compat.ts";
import type { CssModule } from "../css-modules.ts";
import { serializeIdentifier, serializeString, vendorPrefixToCss } from "../css-parser.ts";
import { PrinterErrorKind } from "../error.ts";
import {
  VENDOR_PREFIX_MOZ,
  VENDOR_PREFIX_MS,
  VENDOR_PREFIX_NONE,
  VENDOR_PREFIX_WEBKIT,
  type VendorPrefix,
  internalBitFlagsDefault,
  vendorPrefixOr,
  vendorPrefixOrNone,
} from "../index.ts";
import { Feature as CssPrefixesFeature } from "../prefixes.ts";
import type { Printer } from "../printer.ts";
import { Direction, directionToCss } from "../properties/text.ts";
import type { StyleContext } from "../rules/index.ts";
import {
  Combinator,
  type GenericComponent,
  GenericComponentKind,
  GenericSelector,
  type GenericSelectorList,
  NthType,
  ParsedAttrSelectorOperationKind,
  ParsedCaseSensitivity,
  type PseudoClass,
  PseudoClassKind,
  type PseudoElement,
  PseudoElementTag,
  Specificity,
  WebKitScrollbarPseudoClass,
  WebKitScrollbarPseudoElement,
  attrSelectorOperatorToCss,
  genericComponentAsCombinator,
  genericComponentEql,
  genericComponentIsCombinator,
  pseudoClassGetNecessaryPrefixes,
  pseudoClassGetPrefix,
  pseudoClassIsEquivalent,
  pseudoElementGetNecessaryPrefixes,
  pseudoElementGetPrefix,
  pseudoElementIsEquivalent,
} from "./parser.ts";
import type { Targets } from "../targets.ts";
import { cssStringFnsToCss } from "../values/css-string.ts";
import { type IdentOrRef, identOrRefAsOriginalString, identToCss } from "../values/ident.ts";
import { DiscardingWriter } from "../../io/write.ts";
import { Wyhash11 } from "../../wyhash/index.ts";

const IS_COMPATIBLE_TABLE: Inline<Lasting<CssCompatFeature[]>, 6> = [172, 172, 172, 173, 173, 173];

const RTL_LANGS_TABLE: Lasting<Bytes[]> = [
  letters("ae"),
  letters("ar"),
  letters("arc"),
  letters("bcc"),
  letters("bqi"),
  letters("ckb"),
  letters("dv"),
  letters("fa"),
  letters("glk"),
  letters("he"),
  letters("ku"),
  letters("mzn"),
  letters("nqo"),
  letters("pnb"),
  letters("ps"),
  letters("sd"),
  letters("ug"),
  letters("ur"),
  letters("yi"),
];

/** Returns whether two selector lists are equivalent, i.e. the same minus any vendor prefix differences. */
export function isEquivalent(selectors: Lasting<Pinned<GenericSelector>[]>, other: Lasting<Pinned<GenericSelector>[]>): boolean {
  if (selectors.length !== other.length) return false;
  for (let i = 0; i < selectors.length; i++) {
    const a = selectors[i];
    const b = other[i];
    if (a.len() !== b.len()) return false;
    const all = a.components.all();
    const genericComponents = b.components.all();
    const count = Math.min(all.length, genericComponents.length);
    for (let i2 = 0; i2 < count; i2++) {
      const aComp = all[i2];
      const bComp = genericComponents[i2];
      if (aComp.kind === GenericComponentKind.NonTsPseudoClass && bComp.kind === GenericComponentKind.NonTsPseudoClass) {
        const aPc = aComp.value;
        const bPc = bComp.value;
        if (!pseudoClassIsEquivalent(aPc, bPc)) return false;
      } else {
        const genericComponent = aComp;
        const genericComponent2 = bComp;
        if (genericComponent.kind === GenericComponentKind.PseudoElement && genericComponent2.kind === GenericComponentKind.PseudoElement) {
          const aPe = genericComponent.value;
          const bPe = genericComponent2.value;
          if (!pseudoElementIsEquivalent(aPe, bPe)) return false;
        } else {
          const genericComponent = aComp;
          const genericComponent2 = bComp;
          if (
            (genericComponent.kind === GenericComponentKind.Any && genericComponent2.kind === GenericComponentKind.Is) ||
            (genericComponent.kind === GenericComponentKind.Is && genericComponent2.kind === GenericComponentKind.Any) ||
            (genericComponent.kind === GenericComponentKind.Any && genericComponent2.kind === GenericComponentKind.Any) ||
            (genericComponent.kind === GenericComponentKind.Is && genericComponent2.kind === GenericComponentKind.Is)
          ) {
            const genericComponent3 = aComp;
            let aSelectors: Lasting<Pinned<GenericSelector>[]>;
            if (genericComponent3.kind === GenericComponentKind.Any) {
              const selectors = genericComponent3.selectors;
              aSelectors = selectors;
            } else if (genericComponent3.kind === GenericComponentKind.Is) {
              const v = genericComponent3.value;
              aSelectors = v;
            } else {
              unreachable();
            }
            const genericComponent4 = bComp;
            let bSelectors: Lasting<Pinned<GenericSelector>[]>;
            if (genericComponent4.kind === GenericComponentKind.Any) {
              const selectors = genericComponent4.selectors;
              bSelectors = selectors;
            } else if (genericComponent4.kind === GenericComponentKind.Is) {
              const v = genericComponent4.value;
              bSelectors = v;
            } else {
              unreachable();
            }
            if (!isEquivalent(aSelectors, bSelectors)) return false;
          } else {
            if (!genericComponentEql(aComp, bComp)) return false;
          }
        }
      }
    }
  }
  return true;
}

/**
 * Downlevels the given selectors to be compatible with the given browser targets.
 * Returns the necessary vendor prefixes.
 */
export function downlevelSelectors(selectors: Lasting<Pinned<GenericSelector>[]>, targets: Pinned<Targets>): VendorPrefix {
  "use inline";
  const any_ = pinned(AnyLowering.default());
  let necessaryPrefixes: VendorPrefix = downlevelSelectorList(selectors, targets, any_);
  if (!any_.blocked) necessaryPrefixes |= any_.prefixes;
  return necessaryPrefixes;
}

/**
 * The `:-webkit-any()` / `:-moz-any()` copies that one style rule gets. A copy repeats the
 * whole selector list, so one `:is()` that has to stay `:is()` blocks them.
 */
class AnyLowering implements Value {
  constructor(
    public prefixes: VendorPrefix,
    public blocked: boolean,
  ) {}

  static default(): AnyLowering {
    return new AnyLowering(internalBitFlagsDefault(), false);
  }

  request(this: Pinned<AnyLowering>, selectors: Lasting<Pinned<GenericSelector>[]>, targets: Pinned<Targets>): void {
    "use inline";
    if (canDownlevelIsToAny(selectors)) {
      this.prefixes |= targets.prefixes(VENDOR_PREFIX_NONE, CssPrefixesFeature.AnyPseudo);
      return;
    }
    this.blocked = true;
  }
}

function downlevelSelectorList(
  selectors: Lasting<Pinned<GenericSelector>[]>,
  targets: Pinned<Targets>,
  any_: Pinned<AnyLowering>,
): VendorPrefix {
  let necessaryPrefixes: VendorPrefix = 0;
  for (const selector of selectors) {
    const all = selector.components.all();
    for (let i = 0; i < all.length; i++) {
      const other = downlevelComponent(oneOf<GenericComponent>(all, i), targets, any_);
      necessaryPrefixes |= other;
    }
  }
  return necessaryPrefixes;
}

function downlevelComponent(component: One<GenericComponent>, targets: Pinned<Targets>, any_: Pinned<AnyLowering>): VendorPrefix {
  const x = component[0];
  switch (x.kind) {
    case GenericComponentKind.NonTsPseudoClass: {
      let pc = x.value;
      const x2 = pc;
      if (x2.kind === PseudoClassKind.Dir) {
        const direction = x2.direction;
        if (targets.shouldCompileSame(CssCompatFeature.DirSelector)) {
          const next = downlevelDir(direction, targets);
          component[0] = next;
          return downlevelComponent(component, targets, any_);
        }
        return 0;
      }
      if (x2.kind === PseudoClassKind.Lang) {
        const languages = x2.languages;
        // :lang() with multiple languages is not supported everywhere.
        // compile this to :is(:lang(a), :lang(b)) etc.
        if (languages.length > 1 && targets.shouldCompileSame(CssCompatFeature.LangSelectorList)) {
          const next: GenericComponent = { kind: GenericComponentKind.Is, value: langListToSelectors(languages.all()) };
          component[0] = next;
          return downlevelComponent(component, targets, any_);
        }
        return 0;
      }
      return pseudoClassGetNecessaryPrefixes(
        new ToPlace<PseudoClass>(
          () => pc,
          pseudoClass => {
            pc = pseudoClass;
            component[0] = { kind: GenericComponentKind.NonTsPseudoClass, value: pc } as GenericComponent;
          },
        ),
        targets,
      );
    }
    case GenericComponentKind.PseudoElement: {
      let pe = x.value;
      return pseudoElementGetNecessaryPrefixes(
        new ToPlace<PseudoElement>(
          () => pe,
          pseudoElement => {
            pe = pseudoElement as PseudoElement;
            component[0] = { kind: GenericComponentKind.PseudoElement, value: pe } as GenericComponent;
          },
        ),
        targets,
      );
    }
    case GenericComponentKind.Is: {
      const selectors = x.value;
      let necessaryPrefixes: VendorPrefix = downlevelSelectorList(selectors, targets, any_);
      necessaryPrefixes = necessaryPrefixes | VENDOR_PREFIX_NONE;
      // Convert :is to :-webkit-any/:-moz-any if needed.
      if (targets.shouldCompileSame(CssCompatFeature.IsSelector) && !shouldUnwrapIs(selectors)) any_.request(selectors, targets);
      return necessaryPrefixes;
    }
    case GenericComponentKind.Negation: {
      const selectors = x.value;
      let necessaryPrefixes: VendorPrefix = downlevelSelectorList(selectors, targets, any_);
      // Downlevel :not(.a, .b) -> :not(:is(.a, .b)) if not list is unsupported.
      // We need to use :is() rather than :not(.a):not(.b) to ensure the specificity is equivalent.
      // https://drafts.csswg.org/selectors/#specificity-rules
      if (selectors.length > 1 && targets.shouldCompileSame(CssCompatFeature.NotSelectorList)) {
        necessaryPrefixes = necessaryPrefixes | VENDOR_PREFIX_NONE;
        if (targets.shouldCompileSame(CssCompatFeature.IsSelector)) any_.request(selectors, targets);
        const newSelectors = pinned(roomy<Pinned<GenericSelector>>(selectors.length));
        for (const sel of selectors) newSelectors.push(sel.deepClone());
        const is = pinned(GenericSelector.fromComponent({ kind: GenericComponentKind.Is, value: newSelectors.all() }));
        const next: GenericComponent = {
          kind: GenericComponentKind.Negation,
          value: vecOf<Pinned<GenericSelector>>([is]).all(),
        };
        component[0] = next;
      }
      return necessaryPrefixes;
    }
    case GenericComponentKind.Where: {
      const s = x.value;
      return downlevelSelectorList(s, targets, any_);
    }
    case GenericComponentKind.Has: {
      const s = x.value;
      return downlevelSelectorList(s, targets, any_);
    }
    case GenericComponentKind.Any: {
      const selectors = x.selectors;
      return downlevelSelectorList(selectors, targets, any_);
    }
    default:
      return 0;
  }
}

const RTL_LANGS: Lasting<Bytes[]> = RTL_LANGS_TABLE;

function downlevelDir(dir: Direction, targets: Pinned<Targets>): GenericComponent {
  // Convert :dir to :lang. If supported, use a list of languages in a single :lang,
  // otherwise, use :is/:not, which may be further downleveled to e.g. :-webkit-any.
  if (!targets.shouldCompileSame(CssCompatFeature.LangSelectorList)) {
    const c: GenericComponent = {
      kind: GenericComponentKind.NonTsPseudoClass,
      value: { kind: PseudoClassKind.Lang, languages: pinned(vecCopied(RTL_LANGS)) },
    };
    if (dir === Direction.Ltr) {
      return {
        kind: GenericComponentKind.Negation,
        value: vecOf<Pinned<GenericSelector>>([GenericSelector.fromComponent(c)]).all(),
      };
    }
    return c;
  }
  if (dir === Direction.Ltr) return { kind: GenericComponentKind.Negation, value: langListToSelectors(RTL_LANGS) };
  return { kind: GenericComponentKind.Is, value: langListToSelectors(RTL_LANGS) };
}

function langListToSelectors(langs: Lasting<Bytes[]>): Lasting<Pinned<GenericSelector>[]> {
  const selectors = pinned(roomy<Pinned<GenericSelector>>(langs.length));
  for (const lang of langs) {
    selectors.push(
      GenericSelector.fromComponent({
        kind: GenericComponentKind.NonTsPseudoClass,
        value: { kind: PseudoClassKind.Lang, languages: pinned(vecOf([lang])) },
      }),
    );
  }
  return selectors.all();
}

/**
 * Returns the vendor prefix (if any) used in the given selector list.
 * If multiple vendor prefixes are seen, this is invalid, and an empty result is returned.
 */
export function getPrefix(selectors: Pinned<GenericSelectorList>): VendorPrefix {
  let prefix: VendorPrefix = 0;
  for (const selector of smallListSlice<Vec<Pinned<GenericSelector>>, Pinned<GenericSelector>>(selectors.v)) {
    for (const component of selector.components.all()) {
      let p: VendorPrefix;
      switch (component.kind) {
        case GenericComponentKind.NonTsPseudoClass: {
          const pc = component.value;
          // Return none rather than empty for these so that we call downlevel_selectors.
          if (pc.kind === PseudoClassKind.Lang) p = VENDOR_PREFIX_NONE;
          else if (pc.kind === PseudoClassKind.Dir) p = VENDOR_PREFIX_NONE;
          else p = pseudoClassGetPrefix(pc);
          break;
        }
        case GenericComponentKind.Is:
        case GenericComponentKind.Where:
        case GenericComponentKind.Has:
        case GenericComponentKind.Negation:
          p = VENDOR_PREFIX_NONE;
          break;
        case GenericComponentKind.Any:
          p = component.vendorPrefix;
          break;
        case GenericComponentKind.PseudoElement:
          p = pseudoElementGetPrefix(component.value);
          break;
        default:
          p = 0;
      }
      // A set widened by `downlevelSelectors` (`NONE | WEBKIT`) is still unprefixed.
      const p2 = (p & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE ? VENDOR_PREFIX_NONE : p;
      if (p2 !== 0) {
        // Allow none to be mixed with a prefix.
        let prefixWithoutNone: VendorPrefix = prefix;
        prefixWithoutNone &= ~VENDOR_PREFIX_NONE & 255;
        if (prefixWithoutNone === 0 || prefixWithoutNone === p2) prefix |= p2;
        else return 0;
      }
    }
  }
  return prefix;
}

/**
 * Whether `selectors` is a list in which the author wrote a vendor prefix. An engine that does
 * not know the prefix drops the whole list, which browser hacks like `.a *::-ms-backdrop, .a`
 * rely on, so such a list prints as written.
 */
export function isListWithVendorPrefix(selectors: Lasting<Pinned<GenericSelector>[]>): boolean {
  if (selectors.length <= 1) return false;
  let found: boolean = false;
  for (const selector of selectors) {
    const all = selector.components.all();
    let holds: boolean = false;
    for (const item of all) {
      let holds2: boolean;
      switch (item.kind) {
        case GenericComponentKind.NonTsPseudoClass: {
          if (item.value.kind === PseudoClassKind.Custom || item.value.kind === PseudoClassKind.CustomFunction) {
            holds2 = isVendorName(item.value.name);
            break;
          }
          const pseudo = item.value;
          holds2 = isVendor(pseudoClassGetPrefix(pseudo));
          break;
        }
        case GenericComponentKind.PseudoElement: {
          if (item.value.kind === PseudoElementTag.Custom || item.value.kind === PseudoElementTag.CustomFunction) {
            holds2 = isVendorName(item.value.name);
            break;
          }
          if (item.value.kind === PseudoElementTag.WebkitScrollbar) {
            holds2 = true;
            break;
          }
          const pseudo = item.value;
          holds2 = isVendor(pseudoElementGetPrefix(pseudo));
          break;
        }
        case GenericComponentKind.Any:
          holds2 = true;
          break;
        default:
          holds2 = false;
      }
      if (holds2) {
        holds = true;
        break;
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

function isVendorName(name: Bytes): boolean {
  "use inline";
  return startsWithText(name, "-") && !startsWithText(name, "--");
}

function isVendor(prefix: VendorPrefix): boolean {
  "use inline";
  return prefix !== 0 && (prefix & VENDOR_PREFIX_NONE) !== VENDOR_PREFIX_NONE;
}

export function isCompatible(selectors: Lasting<Pinned<GenericSelector>[]>, targets: Pinned<Targets>): boolean {
  for (const selector of selectors) {
    for (const component of selector.components.all()) {
      let feature: CssCompatFeature;
      switch (component.kind) {
        case GenericComponentKind.Id:
        case GenericComponentKind.Class:
        case GenericComponentKind.LocalName:
          continue;
        case GenericComponentKind.ExplicitAnyNamespace:
        case GenericComponentKind.ExplicitNoNamespace:
        case GenericComponentKind.DefaultNamespace:
        case GenericComponentKind.Namespace:
          feature = CssCompatFeature.Namespaces;
          break;
        case GenericComponentKind.ExplicitUniversalType:
          feature = CssCompatFeature.Selectors2;
          break;
        case GenericComponentKind.AttributeInNoNamespaceExists:
          feature = CssCompatFeature.Selectors2;
          break;
        case GenericComponentKind.AttributeInNoNamespace: {
          const { caseSensitivity, operator } = component;
          if (caseSensitivity !== ParsedCaseSensitivity.CaseSensitive) feature = CssCompatFeature.CaseInsensitive;
          else feature = IS_COMPATIBLE_TABLE[operator];
          break;
        }
        case GenericComponentKind.AttributeOther: {
          const attr = component.value;
          const operation = attr.operation;
          if (operation.kind === ParsedAttrSelectorOperationKind.Exists) {
            feature = CssCompatFeature.Selectors2;
          } else {
            const { caseSensitivity, operator } = operation;
            if (caseSensitivity !== ParsedCaseSensitivity.CaseSensitive) feature = CssCompatFeature.CaseInsensitive;
            else feature = IS_COMPATIBLE_TABLE[operator];
          }
          break;
        }
        case GenericComponentKind.Empty:
        case GenericComponentKind.Root:
          feature = CssCompatFeature.Selectors3;
          break;
        case GenericComponentKind.Negation: {
          const sels = component.value;
          // :not() selector list is not forgiving.
          if (!targets.isCompatible(CssCompatFeature.Selectors3) || !isCompatible(sels, targets)) return false;
          continue;
        }
        case GenericComponentKind.Nth: {
          const data = component.value;
          if (data.ty === NthType.Child && data.a === 0 && data.b === 1) {
            feature = CssCompatFeature.Selectors2;
          } else {
            if (data.ty === NthType.Col || data.ty === NthType.LastCol) return false;
            feature = CssCompatFeature.Selectors3;
          }
          break;
        }
        case GenericComponentKind.NthOf: {
          const n = component.value;
          if (!targets.isCompatible(CssCompatFeature.NthChildOf) || !isCompatible(n.selectors, targets)) return false;
          continue;
        }
        case GenericComponentKind.Is: {
          const sels = component.value;
          // These support forgiving selector lists, so no need to check nested selectors.
          // ... except if we are going to unwrap them.
          if (shouldUnwrapIs(sels) && isCompatible(sels, targets)) continue;
          feature = CssCompatFeature.IsSelector;
          break;
        }
        case GenericComponentKind.Where:
        case GenericComponentKind.Nesting:
          feature = CssCompatFeature.IsSelector;
          break;
        case GenericComponentKind.Any:
          return false;
        case GenericComponentKind.Has: {
          const sels = component.value;
          if (!targets.isCompatible(CssCompatFeature.HasSelector) || !isCompatible(sels, targets)) return false;
          continue;
        }
        case GenericComponentKind.Scope:
        case GenericComponentKind.Host:
        case GenericComponentKind.Slotted:
          feature = CssCompatFeature.Shadowdomv1;
          break;
        case GenericComponentKind.Part:
          feature = CssCompatFeature.PartPseudo;
          break;
        case GenericComponentKind.NonTsPseudoClass: {
          const pseudo = component.value;
          block: {
            matched2: {
              let prefix: VendorPrefix;
              switch (pseudo.kind) {
                case PseudoClassKind.Link:
                case PseudoClassKind.Visited:
                case PseudoClassKind.Active:
                case PseudoClassKind.Hover:
                case PseudoClassKind.Focus:
                case PseudoClassKind.Lang:
                  feature = CssCompatFeature.Selectors2;
                  break block;
                case PseudoClassKind.Checked:
                case PseudoClassKind.Disabled:
                case PseudoClassKind.Enabled:
                case PseudoClassKind.Target:
                  feature = CssCompatFeature.Selectors3;
                  break block;
                case PseudoClassKind.AnyLink: {
                  const prefix = pseudo.value;
                  if (prefix === VENDOR_PREFIX_NONE) {
                    feature = CssCompatFeature.AnyLink;
                    break block;
                  }
                  break matched2;
                }
                case PseudoClassKind.Indeterminate:
                  feature = CssCompatFeature.IndeterminatePseudo;
                  break block;
                case PseudoClassKind.Fullscreen: {
                  const prefix = pseudo.value;
                  if (prefix === VENDOR_PREFIX_NONE) {
                    feature = CssCompatFeature.Fullscreen;
                    break block;
                  }
                  break matched2;
                }
                case PseudoClassKind.FocusVisible:
                  feature = CssCompatFeature.FocusVisible;
                  break block;
                case PseudoClassKind.FocusWithin:
                  feature = CssCompatFeature.FocusWithin;
                  break block;
                case PseudoClassKind.Default:
                  feature = CssCompatFeature.DefaultPseudo;
                  break block;
                case PseudoClassKind.Dir:
                  feature = CssCompatFeature.DirSelector;
                  break block;
                case PseudoClassKind.Optional:
                  feature = CssCompatFeature.OptionalPseudo;
                  break block;
                case PseudoClassKind.PlaceholderShown: {
                  const prefix = pseudo.value;
                  if (prefix === VENDOR_PREFIX_NONE) {
                    feature = CssCompatFeature.PlaceholderShown;
                    break block;
                  }
                  break matched2;
                }
                case PseudoClassKind.ReadOnly:
                  prefix = pseudo.value;
                  break;
                case PseudoClassKind.ReadWrite:
                  prefix = pseudo.value;
                  break;
                case PseudoClassKind.Valid:
                case PseudoClassKind.Invalid:
                case PseudoClassKind.Required:
                  feature = CssCompatFeature.FormValidation;
                  break block;
                case PseudoClassKind.InRange:
                case PseudoClassKind.OutOfRange:
                  feature = CssCompatFeature.InOutOfRange;
                  break block;
                case PseudoClassKind.Autofill: {
                  const prefix = pseudo.value;
                  if (prefix === VENDOR_PREFIX_NONE) {
                    feature = CssCompatFeature.Autofill;
                    break block;
                  }
                  break matched2;
                }
                case PseudoClassKind.Current:
                case PseudoClassKind.Past:
                case PseudoClassKind.Future:
                case PseudoClassKind.Playing:
                case PseudoClassKind.Paused:
                case PseudoClassKind.Seeking:
                case PseudoClassKind.Stalled:
                case PseudoClassKind.Buffering:
                case PseudoClassKind.Muted:
                case PseudoClassKind.VolumeLocked:
                case PseudoClassKind.TargetWithin:
                case PseudoClassKind.LocalLink:
                case PseudoClassKind.Blank:
                case PseudoClassKind.UserInvalid:
                case PseudoClassKind.UserValid:
                case PseudoClassKind.Defined:
                  // Experimental, no browser support.
                  return false;
                case PseudoClassKind.Custom:
                  break matched2;
                default:
                  break matched2;
              }
              if (prefix === VENDOR_PREFIX_NONE) {
                feature = CssCompatFeature.ReadOnlyWrite;
                break block;
              }
            }
            return false;
          }
          break;
        }
        case GenericComponentKind.PseudoElement: {
          const pseudo = component.value;
          switch (pseudo.kind) {
            case PseudoElementTag.After:
            case PseudoElementTag.Before:
              feature = CssCompatFeature.Gencontent;
              break;
            case PseudoElementTag.FirstLine:
              feature = CssCompatFeature.FirstLine;
              break;
            case PseudoElementTag.FirstLetter:
              feature = CssCompatFeature.FirstLetter;
              break;
            case PseudoElementTag.Selection: {
              const prefix = pseudo.value;
              if (prefix === VENDOR_PREFIX_NONE) {
                feature = CssCompatFeature.Selection;
                break;
              }
              return false;
            }
            case PseudoElementTag.Placeholder: {
              const prefix = pseudo.value;
              if (prefix === VENDOR_PREFIX_NONE) {
                feature = CssCompatFeature.Placeholder;
                break;
              }
              return false;
            }
            case PseudoElementTag.Marker:
              feature = CssCompatFeature.MarkerPseudo;
              break;
            case PseudoElementTag.Backdrop: {
              const prefix = pseudo.value;
              if (prefix === VENDOR_PREFIX_NONE) {
                feature = CssCompatFeature.Dialog;
                break;
              }
              return false;
            }
            case PseudoElementTag.Cue:
              feature = CssCompatFeature.Cue;
              break;
            case PseudoElementTag.CueFunction:
              feature = CssCompatFeature.CueFunction;
              break;
            case PseudoElementTag.Custom:
              return false;
            default:
              return false;
          }
          break;
        }
        case GenericComponentKind.Combinator: {
          const combinator = component.value;
          if (combinator === Combinator.Child || combinator === Combinator.NextSibling) feature = CssCompatFeature.Selectors2;
          else if (combinator === Combinator.LaterSibling) feature = CssCompatFeature.Selectors3;
          else continue;
          break;
        }
      }
      if (!targets.isCompatible(feature)) return false;
    }
  }
  return true;
}

/**
 * Determines whether a selector list contains only unused selectors.
 * A selector is considered unused if it contains a class or id component that exists in the set of unused symbols.
 */
export function isUnused(
  selectors: Lasting<Pinned<GenericSelector>[]>,
  unusedSymbols: Pinned<ArrayHashMap<Bytes, true>>,
  symbols: Pinned<Vec<Pinned<AstSymbol>>>,
  parentIsUnused: boolean,
): boolean {
  "use inline";
  if (unusedSymbols.len() === 0) return false;
  for (const selector of selectors) if (!isSelectorUnused(selector, unusedSymbols, symbols, parentIsUnused)) return false;
  return true;
}

function isSelectorUnused(
  selector: Pinned<GenericSelector>,
  unusedSymbols: Pinned<ArrayHashMap<Bytes, true>>,
  symbols: Pinned<Vec<Pinned<AstSymbol>>>,
  parentIsUnused: boolean,
): boolean {
  for (const component of selector.components.all()) {
    let ident: IdentOrRef;
    let is: Lasting<Pinned<GenericSelector>[]>;
    arm2: {
      switch (component.kind) {
        case GenericComponentKind.Class:
          ident = component.value;
          break;
        case GenericComponentKind.Id:
          ident = component.value;
          break;
        case GenericComponentKind.Is: {
          const componentIs = component.value;
          is = componentIs;
          break arm2;
        }
        case GenericComponentKind.Where: {
          const componentIs = component.value;
          is = componentIs;
          break arm2;
        }
        case GenericComponentKind.Any: {
          const selectors = component.selectors;
          if (isUnused(selectors, unusedSymbols, symbols, parentIsUnused)) return true;
          continue;
        }
        case GenericComponentKind.Nesting:
          if (parentIsUnused) return true;
          continue;
        default:
          continue;
      }
      const actualIdent = identOrRefAsOriginalString(ident, symbols.all());
      // Look up the borrowed `&[u8]` against the map's owned
      // `Box<[u8]>` keys without allocating.
      if (unusedSymbols.containsAdapted(actualIdent, new SliceAdapter())) return true;
      continue;
    }
    if (isUnused(is, unusedSymbols, symbols, parentIsUnused)) return true;
  }
  return false;
}

class SliceAdapter implements Value {
  hash(key: Bytes): u32 {
    "use inline";
    const h = Wyhash11.init(0n);
    h.write(bytesOf64(u64(key.length)));
    h.write(key);
    return int(h.finish() & 0xffffffffn);
  }

  eql(a: Bytes, b: Bytes, given: usize): boolean {
    return isSame(a, b);
  }
}

/** Where a `&` lands in the printed selector. */
export const enum NestingPosition {
  /** Nothing comes before it. */
  SelectorStart,
  /** A combinator comes before it. */
  CompoundStart,
  /** Simple selectors come before it. */
  MidCompound,
}

/** Whether `selector` can take the place of a `&` at `position` as written. */
function fitsAt(selector: Pinned<GenericSelector>, position: NestingPosition): boolean {
  "use inline";
  switch (position) {
    case NestingPosition.SelectorStart:
      return true;
    case NestingPosition.CompoundStart:
      return isSimple(selector);
    default:
      return !hasTypeSelector(selector) && isSimple(selector);
  }
}

export function serializeSelectorList(
  list: Lasting<Pinned<GenericSelector>[]>,
  dest: Pinned<Printer>,
  context: Pinned<StyleContext> | null,
  isRelative: boolean,
): true | ThrownPrintErr {
  // A relative selector follows an implicit `:scope` and a combinator.
  const start = isRelative ? NestingPosition.CompoundStart : NestingPosition.SelectorStart;
  return dest.writeCommaSeparatedLasting(list, (d: Pinned<Printer>, sel: Pinned<GenericSelector>): true | ThrownPrintErr => {
    const result2 = serializeSelectorImpl(sel, d, context, isRelative, start);
    if (result2 instanceof ThrownPrintErr) return result2;
    return true;
  });
}

function serializeSelector(
  selector: Pinned<GenericSelector>,
  dest: Pinned<Printer>,
  context: Pinned<StyleContext> | null,
  isRelative: boolean,
): true | ThrownPrintErr {
  "use inline";
  return serializeSelectorImpl(selector, dest, context, isRelative, NestingPosition.SelectorStart);
}

/** `start` is where the first simple selector of `selector` lands. */
function serializeSelectorImpl(
  selector: Pinned<GenericSelector>,
  dest: Pinned<Printer>,
  context: Pinned<StyleContext> | null,
  isRelative_: boolean,
  start: NestingPosition,
): true | ThrownPrintErr {
  let isRelative = isRelative_;
  // `:is()` cannot hold a pseudo-element, so a parent selector with one prints as written.
  const start2 =
    context !== null &&
    start !== NestingPosition.SelectorStart &&
    smallListLen(context.selectors.v) === 1 &&
    smallListAt<Pinned<GenericSelector>>(context.selectors.v, 0).hasPseudoElement()
      ? NestingPosition.SelectorStart
      : start;
  // `GenericComponent` impls `Display` (via `BunSelectorImpl`), not `Debug`.
  // Compound selectors invert the order of their contents, so we need to
  // undo that during serialization.
  //
  // This two-iterator strategy involves walking over the selector twice.
  // We could do something more clever, but selector serialization probably
  // isn't hot enough to justify it, and the stringification likely
  // dominates anyway.
  //
  // NB: A parse-order iterator is a Rev<>, which doesn't expose as_slice(),
  // which we need for |split|. So we split by combinators on a match-order
  // sequence and then reverse.
  const combinators = pinned(new CombinatorIter(selector, 0));
  const compoundSelectors = pinned(new CompoundSelectorIter(selector, 0));
  const shouldCompileNesting = dest.targets.shouldCompileSame(CssCompatFeature.Nesting);
  let first: boolean = true;
  let combinatorsExhausted: boolean = false;
  // 4. If this is the last part of the chain of the selector and
  //    there is a pseudo-element, append "::" followed by the name of
  //    the pseudo-element, to s.
  //
  // (we handle this above)
  for (let compound_ = compoundSelectors.next(); compound_ !== null; compound_ = compoundSelectors.next()) {
    let compound = compound_;
    // Skip implicit :scope in relative selectors (e.g. :has(:scope > foo) -> :has(> foo))
    if (isRelative && compound.length >= 1 && compound[0].kind === GenericComponentKind.Scope) {
      const combinator = combinators.next();
      if (combinator !== null) {
        const result = serializeCombinator(combinator, dest);
        if (result instanceof ThrownPrintErr) return result;
      }
      compound = subarray(compound, 1);
      isRelative = false;
    }
    // https://drafts.csswg.org/cssom/#serializing-selectors
    if (compound.length === 0) continue;
    const hasLeadingNesting = first && compound[0].kind === GenericComponentKind.Nesting;
    const firstIndex = hasLeadingNesting ? 1 : 0;
    const compoundPosition = first ? start2 : NestingPosition.CompoundStart;
    first = false;
    // 1. If there is only one simple selector in the compound selectors
    //    which is a universal selector, append the result of
    //    serializing the universal selector to s.
    //
    // Check if `!compound{}` first--this can happen if we have
    // something like `... > ::before`, because we store `>` and `::`
    // both as combinators internally.
    //
    // If we are in this case, after we have serialized the universal
    // selector, we skip Step 2 and continue with the algorithm.
    let canElideNamespace: boolean;
    let firstNonNamespace: usize;
    if (firstIndex >= compound.length) {
      canElideNamespace = true;
      firstNonNamespace = firstIndex;
    } else {
      const x = compound[0];
      if (
        x.kind === GenericComponentKind.ExplicitAnyNamespace ||
        x.kind === GenericComponentKind.ExplicitNoNamespace ||
        x.kind === GenericComponentKind.Namespace
      ) {
        canElideNamespace = false;
        firstNonNamespace = firstIndex + 1;
      } else if (x.kind === GenericComponentKind.DefaultNamespace) {
        canElideNamespace = true;
        firstNonNamespace = firstIndex + 1;
      } else {
        canElideNamespace = true;
        firstNonNamespace = firstIndex;
      }
    }
    let performStep: boolean = true;
    const nextCombinator = combinators.next();
    if (firstNonNamespace === compound.length - 1) {
      // We have to be careful here, because if there is a
      // pseudo element "combinator" there isn't really just
      // the one simple selector. Technically this compound
      // selector contains the pseudo element selector as well
      // -- Combinator::PseudoElement, just like
      // Combinator::SlotAssignment, don't exist in the
      // spec.
      // do nothing
      if (!(
        nextCombinator === Combinator.PseudoElement &&
        genericComponentAsCombinator(compound[firstNonNamespace]) === Combinator.SlotAssignment
      )) {
        if (compound[firstNonNamespace].kind === GenericComponentKind.ExplicitUniversalType) {
          // do nothing
          // Iterate over everything so we serialize the namespace
          // too.
          const swapNesting = hasLeadingNesting && shouldCompileNesting;
          // Swap nesting and type selector (e.g. &div -> div&).
          const slice = swapNesting ? subarray(compound, Math.min(1, compound.length)) : compound;
          for (const simple of slice) {
            const result = serializeComponent(simple, dest, context, NestingPosition.MidCompound);
            if (result instanceof ThrownPrintErr) return result;
          }
          if (swapNesting) {
            const result = serializeNesting(dest, context, NestingPosition.MidCompound);
            if (result instanceof ThrownPrintErr) return result;
          }
          // Skip step 2, which is an "otherwise".
          performStep = false;
        }
      }
    }
    // 2. Otherwise, for each simple selector in the compound selectors
    //    that is not a universal selector of which the namespace prefix
    //    maps to a namespace that is not the default namespace
    //    serialize the simple selector and append the result to s.
    //
    // See https://github.com/w3c/csswg-drafts/issues/1606, which is
    // proposing to change this to match up with the behavior asserted
    // in cssom/serialize-namespaced-type-selectors.html, which the
    // following code tries to match.
    if (performStep) {
      let i: usize = 0;
      if (
        hasLeadingNesting &&
        shouldCompileNesting &&
        isTypeSelector(firstNonNamespace < compound.length ? compound[firstNonNamespace] : null)
      ) {
        // Swap nesting and type selector (e.g. &div -> div&).
        // This ensures that the compiled selector is valid. e.g. (div.foo is valid, .foodiv is not).
        const nesting = compound[i];
        i++;
        const local = compound[i];
        i++;
        const result = serializeComponent(local, dest, context, NestingPosition.MidCompound);
        if (result instanceof ThrownPrintErr) return result;
        // Also check the next item in case of namespaces.
        if (firstNonNamespace > firstIndex) {
          const local = compound[i];
          i++;
          const component = serializeComponent(local, dest, context, NestingPosition.MidCompound);
          if (component instanceof ThrownPrintErr) return component;
        }
        const component = serializeComponent(nesting, dest, context, NestingPosition.MidCompound);
        if (component instanceof ThrownPrintErr) return component;
      } else if (hasLeadingNesting && shouldCompileNesting) {
        // Nesting selector may serialize differently if it is leading, due to type selectors.
        i++;
        const result = serializeNesting(dest, context, compoundPosition);
        if (result instanceof ThrownPrintErr) return result;
      }
      if (i < compound.length) {
        // Stays at the start of the compound until something is written.
        let position: NestingPosition = i === 0 ? compoundPosition : NestingPosition.MidCompound;
        for (let i2 = i; i2 < compound.length; i2++) {
          const simple = compound[i2];
          if (simple.kind === GenericComponentKind.ExplicitUniversalType) {
            // Can't have a namespace followed by a pseudo-element
            // selector followed by a universal selector in the same
            // compound selector, so we don't have to worry about the
            // real namespace being in a different `compound`.
            if (canElideNamespace) continue;
          }
          const result = serializeComponent(simple, dest, context, position);
          if (result instanceof ThrownPrintErr) return result;
          position = NestingPosition.MidCompound;
        }
      }
    }
    // 3. If this is not the last part of the chain of the selector
    //    append a single SPACE (U+0020), followed by the combinator
    //    ">", "+", "~", ">>", "||", as appropriate, followed by another
    //    single SPACE (U+0020) if the combinator was not whitespace, to
    //    s.
    if (nextCombinator !== null) {
      const result = serializeCombinator(nextCombinator, dest);
      if (result instanceof ThrownPrintErr) return result;
    } else {
      combinatorsExhausted = true;
    }
  }
  return true;
}

function serializeComponent(
  component: GenericComponent,
  dest: Pinned<Printer>,
  context: Pinned<StyleContext> | null,
  position: NestingPosition,
): true | ThrownPrintErr {
  switch (component.kind) {
    case GenericComponentKind.Combinator:
      return serializeCombinator(component.value, dest);
    case GenericComponentKind.AttributeInNoNamespace: {
      const { localName, operator, value, caseSensitivity } = component;
      const result = dest.writeChar(ch("["));
      if (result instanceof ThrownPrintErr) return result;
      const css = identToCss(localName, dest);
      if (css instanceof ThrownPrintErr) return css;
      const operatorCss = attrSelectorOperatorToCss(operator, dest);
      if (operatorCss instanceof ThrownPrintErr) return operatorCss;
      if (dest.minify) {
        // Serialize as both an identifier and a string and choose the shorter one.
        // Identifier form goes into the printer's reusable scratch
        // buffer; the quoted-string length is counted in a null
        // sink, so picking the shorter form allocates nothing.
        dest.scratchbuf.length = 0;
        failureOf(() => serializeIdentifier(value, dest.scratchbuf, vecWriteAll), ThrownErrorError);
        const idLen = dest.scratchbuf.length;
        const counter = DiscardingWriter.new();
        failureOf(() => serializeString(value, counter, ownWriteAll), ThrownErrorError);
        if (idLen > 0 && idLen < counter.count) {
          const writeScratchbuf = dest.writeScratchbuf([0, idLen]);
          if (writeScratchbuf instanceof ThrownPrintErr) return writeScratchbuf;
        } else {
          const destSerializeString = dest.serializeString(value);
          if (destSerializeString instanceof ThrownPrintErr) return destSerializeString;
        }
      } else {
        const css = cssStringFnsToCss(value, dest);
        if (css instanceof ThrownPrintErr) return css;
      }
      switch (caseSensitivity) {
        case ParsedCaseSensitivity.CaseSensitive:
        case ParsedCaseSensitivity.AsciiCaseInsensitiveIfInHtmlElementInHtmlDocument:
          break;
        case ParsedCaseSensitivity.AsciiCaseInsensitive: {
          const writeStr = dest.writeStr(letters(" i"));
          if (writeStr instanceof ThrownPrintErr) return writeStr;
          break;
        }
        default: {
          const writeStr = dest.writeStr(letters(" s"));
          if (writeStr instanceof ThrownPrintErr) return writeStr;
          break;
        }
      }
      return dest.writeChar(ch("]"));
    }
    case GenericComponentKind.Is:
    case GenericComponentKind.Where:
    case GenericComponentKind.Negation:
    case GenericComponentKind.Any: {
      switch (component.kind) {
        case GenericComponentKind.Where: {
          const result = dest.writeStr(letters(":where("));
          if (result instanceof ThrownPrintErr) return result;
          break;
        }
        case GenericComponentKind.Is: {
          const selectors = component.value;
          // If there's only one simple selector, serialize it directly.
          if (shouldUnwrapIs(selectors) && fitsAt(selectors[0], position)) {
            return serializeSelectorImpl(selectors[0], dest, context, false, position);
          }
          const vp = dest.vendorPrefix;
          if (((vp & VENDOR_PREFIX_WEBKIT) === VENDOR_PREFIX_WEBKIT || (vp & VENDOR_PREFIX_MOZ) !== 0) && canDownlevelIsToAny(selectors)) {
            const result = dest.writeChar(ch(":"));
            if (result instanceof ThrownPrintErr) return result;
            const css = vendorPrefixToCss(vp, dest);
            if (css instanceof ThrownPrintErr) return css;
            const writeStr = dest.writeStr(letters("any("));
            if (writeStr instanceof ThrownPrintErr) return writeStr;
          } else {
            const result = dest.writeStr(letters(":is("));
            if (result instanceof ThrownPrintErr) return result;
          }
          break;
        }
        case GenericComponentKind.Negation: {
          const result = dest.writeStr(letters(":not("));
          if (result instanceof ThrownPrintErr) return result;
          break;
        }
        case GenericComponentKind.Any: {
          const vendorPrefix = component.vendorPrefix;
          const vp = vendorPrefixOr(dest.vendorPrefix, vendorPrefix);
          if ((vp & VENDOR_PREFIX_WEBKIT) === VENDOR_PREFIX_WEBKIT || (vp & VENDOR_PREFIX_MOZ) !== 0) {
            const result = dest.writeChar(ch(":"));
            if (result instanceof ThrownPrintErr) return result;
            const css = vendorPrefixToCss(vp, dest);
            if (css instanceof ThrownPrintErr) return css;
            const writeStr = dest.writeStr(letters("any("));
            if (writeStr instanceof ThrownPrintErr) return writeStr;
          } else {
            const result = dest.writeStr(letters(":is("));
            if (result instanceof ThrownPrintErr) return result;
          }
          break;
        }
        default:
          unreachable();
      }
      let list: Lasting<Pinned<GenericSelector>[]>;
      if (
        component.kind === GenericComponentKind.Where ||
        component.kind === GenericComponentKind.Is ||
        component.kind === GenericComponentKind.Negation
      ) {
        list = component.value;
      } else if (component.kind === GenericComponentKind.Any) {
        const selectors = component.selectors;
        list = selectors;
      } else {
        unreachable();
      }
      const result = serializeSelectorList(list, dest, context, false);
      if (result instanceof ThrownPrintErr) return result;
      return dest.writeStr(letters(")"));
    }
    case GenericComponentKind.Has: {
      const list = component.value;
      const result = dest.writeStr(letters(":has("));
      if (result instanceof ThrownPrintErr) return result;
      const selectorList = serializeSelectorList(list, dest, context, true);
      if (selectorList instanceof ThrownPrintErr) return selectorList;
      return dest.writeStr(letters(")"));
    }
    case GenericComponentKind.NonTsPseudoClass: {
      const pseudo = component.value;
      return serializePseudoClass(pseudo, dest, context);
    }
    case GenericComponentKind.PseudoElement: {
      const pseudo = component.value;
      return serializePseudoElement(pseudo, dest, context);
    }
    case GenericComponentKind.Nesting:
      return serializeNesting(dest, context, position);
    case GenericComponentKind.Class: {
      const class_ = component.value;
      const result = dest.writeChar(ch("."));
      if (result instanceof ThrownPrintErr) return result;
      return dest.writeIdentOrRef(class_);
    }
    case GenericComponentKind.Id: {
      const id = component.value;
      const result = dest.writeChar(ch("#"));
      if (result instanceof ThrownPrintErr) return result;
      return dest.writeIdentOrRef(id);
    }
    case GenericComponentKind.Host: {
      const selector = component.value;
      const result = dest.writeStr(letters(":host"));
      if (result instanceof ThrownPrintErr) return result;
      if (selector !== null) {
        const writeChar = dest.writeChar(ch("("));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
        const serializeSelector2 = serializeSelector(selector, dest, context, false);
        if (serializeSelector2 instanceof ThrownPrintErr) return serializeSelector2;
        const destWriteChar = dest.writeChar(ch(")"));
        if (destWriteChar instanceof ThrownPrintErr) return destWriteChar;
      }
      return true;
    }
    case GenericComponentKind.Slotted: {
      const selector = component.value;
      const result = dest.writeStr(letters("::slotted("));
      if (result instanceof ThrownPrintErr) return result;
      const serializeSelector2 = serializeSelector(selector, dest, context, false);
      if (serializeSelector2 instanceof ThrownPrintErr) return serializeSelector2;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case GenericComponentKind.Part: {
      const partNames = component.value;
      const result = dest.writeStr(letters("::part("));
      if (result instanceof ThrownPrintErr) return result;
      for (let i = 0; i < partNames.length; i++) {
        const name = partNames[i];
        if (i !== 0) {
          const writeChar = dest.writeChar(ch(" "));
          if (writeChar instanceof ThrownPrintErr) return writeChar;
        }
        const css = identToCss(name, dest);
        if (css instanceof ThrownPrintErr) return css;
      }
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case GenericComponentKind.LocalName: {
      const localName = component.value;
      const result = localName.toCss(dest);
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case GenericComponentKind.ExplicitUniversalType: {
      const result = dest.writeChar(ch("*"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case GenericComponentKind.DefaultNamespace:
      break;
    case GenericComponentKind.ExplicitNoNamespace: {
      const result = dest.writeChar(ch("|"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case GenericComponentKind.ExplicitAnyNamespace: {
      const result = dest.writeStr(letters("*|"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case GenericComponentKind.Namespace: {
      const result = identToCss(component.prefix, dest);
      if (result instanceof ThrownPrintErr) return result;
      const writeChar = dest.writeChar(ch("|"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case GenericComponentKind.AttributeInNoNamespaceExists: {
      const localName = component.localName;
      const result = dest.writeChar(ch("["));
      if (result instanceof ThrownPrintErr) return result;
      const css = identToCss(localName, dest);
      if (css instanceof ThrownPrintErr) return css;
      const writeChar = dest.writeChar(ch("]"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case GenericComponentKind.AttributeOther: {
      const attrSelector = component.value;
      const result = attrSelector.toCss(dest);
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case GenericComponentKind.Root: {
      const result = dest.writeStr(letters(":root"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case GenericComponentKind.Empty: {
      const result = dest.writeStr(letters(":empty"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case GenericComponentKind.Scope: {
      const result = dest.writeStr(letters(":scope"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case GenericComponentKind.Nth: {
      const nthData = component.value;
      const result = nthData.writeStart(dest, nthData.getIsFunction());
      if (result instanceof ThrownPrintErr) return result;
      if (nthData.getIsFunction()) {
        const writeAffine = nthData.writeAffine(dest);
        if (writeAffine instanceof ThrownPrintErr) return writeAffine;
        const writeChar = dest.writeChar(ch(")"));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
      }
      break;
    }
    case GenericComponentKind.NthOf: {
      const nthOfData = component.value;
      const result = nthOfData.data.writeStart(dest, true);
      if (result instanceof ThrownPrintErr) return result;
      const writeAffine = nthOfData.data.writeAffine(dest);
      if (writeAffine instanceof ThrownPrintErr) return writeAffine;
      const writeStr = dest.writeStr(letters(" of "));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const selectorList = serializeSelectorList(nthOfData.selectors, dest, context, false);
      if (selectorList instanceof ThrownPrintErr) return selectorList;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
  }
  return true;
}

function serializeCombinator(combinator: Combinator, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (combinator) {
    case Combinator.Child: {
      const result = dest.delim(ch(">"), true);
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case Combinator.Descendant: {
      const result = dest.writeStr(letters(" "));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case Combinator.NextSibling: {
      const result = dest.delim(ch("+"), true);
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case Combinator.LaterSibling: {
      const result = dest.delim(ch("~"), true);
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case Combinator.Deep: {
      const result = dest.writeStr(letters(" /deep/ "));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case Combinator.DeepDescendant: {
      const result = dest.whitespace();
      if (result instanceof ThrownPrintErr) return result;
      const writeStr = dest.writeStr(letters(">>>"));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const whitespace = dest.whitespace();
      if (whitespace instanceof ThrownPrintErr) return whitespace;
      break;
    }
    default:
      return true;
  }
  return true;
}

function serializePseudoClass(
  pseudoClass: PseudoClass,
  dest: Pinned<Printer>,
  context: Pinned<StyleContext> | null,
): true | ThrownPrintErr {
  if (pseudoClass.kind === PseudoClassKind.Lang) {
    const languages = pseudoClass.languages;
    const result = dest.writeStr(letters(":lang("));
    if (result instanceof ThrownPrintErr) return result;
    const all = languages.all();
    const destResult = dest.writeSeparated(
      all,
      d => {
        const delim = d.delim(ch(","), false);
        if (delim instanceof ThrownPrintErr) return delim;
        return true;
      },
      (d: Pinned<Printer>, lang: Bytes): true | ThrownPrintErr => {
        return d.serializeIdentifier(lang);
      },
    );
    if (destResult instanceof ThrownPrintErr) return destResult;
    return dest.writeStr(letters(")"));
  }
  if (pseudoClass.kind === PseudoClassKind.Dir) {
    const direction = pseudoClass.direction;
    const result = dest.writeStr(letters(":dir("));
    if (result instanceof ThrownPrintErr) return result;
    const css = directionToCss(direction, dest);
    if (css instanceof ThrownPrintErr) return css;
    return dest.writeStr(letters(")"));
  }
  const pseudoClass2 = pseudoClass as PseudoClass;
  switch (pseudoClass2.kind) {
    case PseudoClassKind.Hover: {
      const pseudoClasses = dest.pseudoClasses;
      const class_ = pseudoClasses !== null ? pseudoClasses.hover : null;
      if (class_ !== null) {
        const result = dest.writeChar(ch("."));
        if (result instanceof ThrownPrintErr) return result;
        const serializeIdentifier = dest.serializeIdentifier(class_);
        if (serializeIdentifier instanceof ThrownPrintErr) return serializeIdentifier;
      } else {
        const result = dest.writeStr(letters(":hover"));
        if (result instanceof ThrownPrintErr) return result;
      }
      break;
    }
    case PseudoClassKind.Active: {
      const pseudoClasses = dest.pseudoClasses;
      const class_ = pseudoClasses !== null ? pseudoClasses.active : null;
      if (class_ !== null) {
        const result = dest.writeChar(ch("."));
        if (result instanceof ThrownPrintErr) return result;
        const serializeIdentifier = dest.serializeIdentifier(class_);
        if (serializeIdentifier instanceof ThrownPrintErr) return serializeIdentifier;
      } else {
        const result = dest.writeStr(letters(":active"));
        if (result instanceof ThrownPrintErr) return result;
      }
      break;
    }
    case PseudoClassKind.Focus: {
      const pseudoClasses = dest.pseudoClasses;
      const class_ = pseudoClasses !== null ? pseudoClasses.focus : null;
      if (class_ !== null) {
        const result = dest.writeChar(ch("."));
        if (result instanceof ThrownPrintErr) return result;
        const serializeIdentifier = dest.serializeIdentifier(class_);
        if (serializeIdentifier instanceof ThrownPrintErr) return serializeIdentifier;
      } else {
        const result = dest.writeStr(letters(":focus"));
        if (result instanceof ThrownPrintErr) return result;
      }
      break;
    }
    case PseudoClassKind.FocusVisible: {
      const pseudoClasses = dest.pseudoClasses;
      const class_ = pseudoClasses !== null ? pseudoClasses.focusVisible : null;
      if (class_ !== null) {
        const result = dest.writeChar(ch("."));
        if (result instanceof ThrownPrintErr) return result;
        const serializeIdentifier = dest.serializeIdentifier(class_);
        if (serializeIdentifier instanceof ThrownPrintErr) return serializeIdentifier;
      } else {
        const result = dest.writeStr(letters(":focus-visible"));
        if (result instanceof ThrownPrintErr) return result;
      }
      break;
    }
    case PseudoClassKind.FocusWithin: {
      const pseudoClasses = dest.pseudoClasses;
      const class_ = pseudoClasses !== null ? pseudoClasses.focusWithin : null;
      if (class_ !== null) {
        const result = dest.writeChar(ch("."));
        if (result instanceof ThrownPrintErr) return result;
        const serializeIdentifier = dest.serializeIdentifier(class_);
        if (serializeIdentifier instanceof ThrownPrintErr) return serializeIdentifier;
      } else {
        const result = dest.writeStr(letters(":focus-within"));
        if (result instanceof ThrownPrintErr) return result;
      }
      break;
    }
    case PseudoClassKind.Current: {
      // https://drafts.csswg.org/selectors-4/#useraction-pseudos
      // https://drafts.csswg.org/selectors-4/#time-pseudos
      const result = dest.writeStr(letters(":current"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Past: {
      const result = dest.writeStr(letters(":past"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Future: {
      const result = dest.writeStr(letters(":future"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Playing: {
      // https://drafts.csswg.org/selectors-4/#resource-pseudos
      const result = dest.writeStr(letters(":playing"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Paused: {
      const result = dest.writeStr(letters(":paused"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Seeking: {
      const result = dest.writeStr(letters(":seeking"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Buffering: {
      const result = dest.writeStr(letters(":buffering"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Stalled: {
      const result = dest.writeStr(letters(":stalled"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Muted: {
      const result = dest.writeStr(letters(":muted"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.VolumeLocked: {
      const result = dest.writeStr(letters(":volume-locked"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Fullscreen: {
      const prefix = pseudoClass2.value;
      // https://fullscreen.spec.whatwg.org/#:fullscreen-pseudo-class
      const result = dest.writeChar(ch(":"));
      if (result instanceof ThrownPrintErr) return result;
      const vp = dest.vendorPrefix !== 0 ? vendorPrefixOrNone(dest.vendorPrefix & prefix) : prefix;
      const css = vendorPrefixToCss(vp, dest);
      if (css instanceof ThrownPrintErr) return css;
      if (vp === VENDOR_PREFIX_WEBKIT || vp === VENDOR_PREFIX_MOZ) {
        const writeStr = dest.writeStr(letters("full-screen"));
        if (writeStr instanceof ThrownPrintErr) return writeStr;
      } else {
        const writeStr = dest.writeStr(letters("fullscreen"));
        if (writeStr instanceof ThrownPrintErr) return writeStr;
      }
      break;
    }
    case PseudoClassKind.Open: {
      // https://drafts.csswg.org/selectors/#display-state-pseudos
      const result = dest.writeStr(letters(":open"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Closed: {
      const result = dest.writeStr(letters(":closed"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Modal: {
      const result = dest.writeStr(letters(":modal"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.PictureInPicture: {
      const result = dest.writeStr(letters(":picture-in-picture"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.PopoverOpen: {
      // https://html.spec.whatwg.org/multipage/semantics-other.html#selector-popover-open
      const result = dest.writeStr(letters(":popover-open"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Defined: {
      // https://drafts.csswg.org/selectors-4/#the-defined-pseudo
      const result = dest.writeStr(letters(":defined"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.AnyLink: {
      const prefix = pseudoClass2.value;
      // https://drafts.csswg.org/selectors-4/#location
      const result = serializePseudoClassWritePrefixed(dest, prefix, letters("any-link"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Link: {
      const result = dest.writeStr(letters(":link"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.LocalLink: {
      const result = dest.writeStr(letters(":local-link"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Target: {
      const result = dest.writeStr(letters(":target"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.TargetWithin: {
      const result = dest.writeStr(letters(":target-within"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Visited: {
      // https://drafts.csswg.org/selectors-4/#input-pseudos
      const result = dest.writeStr(letters(":visited"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Enabled: {
      const result = dest.writeStr(letters(":enabled"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Disabled: {
      const result = dest.writeStr(letters(":disabled"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.ReadOnly: {
      const prefix = pseudoClass2.value;
      const result = serializePseudoClassWritePrefixed(dest, prefix, letters("read-only"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.ReadWrite: {
      const prefix = pseudoClass2.value;
      const result = serializePseudoClassWritePrefixed(dest, prefix, letters("read-write"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.PlaceholderShown: {
      const prefix = pseudoClass2.value;
      const result = serializePseudoClassWritePrefixed(dest, prefix, letters("placeholder-shown"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Default: {
      const result = dest.writeStr(letters(":default"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Checked: {
      const result = dest.writeStr(letters(":checked"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Indeterminate: {
      const result = dest.writeStr(letters(":indeterminate"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Blank: {
      const result = dest.writeStr(letters(":blank"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Valid: {
      const result = dest.writeStr(letters(":valid"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Invalid: {
      const result = dest.writeStr(letters(":invalid"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.InRange: {
      const result = dest.writeStr(letters(":in-range"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.OutOfRange: {
      const result = dest.writeStr(letters(":out-of-range"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Required: {
      const result = dest.writeStr(letters(":required"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Optional: {
      const result = dest.writeStr(letters(":optional"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.UserValid: {
      const result = dest.writeStr(letters(":user-valid"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.UserInvalid: {
      const result = dest.writeStr(letters(":user-invalid"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Autofill: {
      const prefix = pseudoClass2.value;
      // https://html.spec.whatwg.org/multipage/semantics-other.html#selector-autofill
      const result = serializePseudoClassWritePrefixed(dest, prefix, letters("autofill"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Local: {
      const result = serializeSelector(pseudoClass2.selector, dest, context, false);
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Global: {
      const selector = pseudoClass2.selector;
      const cssModule = dest.cssModule;
      dest.cssModule = null as CssModule | null;
      const result = serializeSelector(selector, dest, context, false);
      if (result instanceof ThrownPrintErr) return result;
      dest.cssModule = cssModule;
      break;
    }
    case PseudoClassKind.WebkitScrollbar: {
      const s = pseudoClass2.value;
      // https://webkit.org/blog/363/styling-scrollbars/
      let bytes: Bytes;
      switch (s) {
        case WebKitScrollbarPseudoClass.Horizontal:
          bytes = letters(":horizontal");
          break;
        case WebKitScrollbarPseudoClass.Vertical:
          bytes = letters(":vertical");
          break;
        case WebKitScrollbarPseudoClass.Decrement:
          bytes = letters(":decrement");
          break;
        case WebKitScrollbarPseudoClass.Increment:
          bytes = letters(":increment");
          break;
        case WebKitScrollbarPseudoClass.Start:
          bytes = letters(":start");
          break;
        case WebKitScrollbarPseudoClass.End:
          bytes = letters(":end");
          break;
        case WebKitScrollbarPseudoClass.DoubleButton:
          bytes = letters(":double-button");
          break;
        case WebKitScrollbarPseudoClass.SingleButton:
          bytes = letters(":single-button");
          break;
        case WebKitScrollbarPseudoClass.NoButton:
          bytes = letters(":no-button");
          break;
        default:
          bytes = letters(":corner-present");
          break;
      }
      const result = dest.writeStr(bytes);
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.WindowInactive: {
      const result = dest.writeStr(letters(":window-inactive"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoClassKind.Lang:
      unreachable();
    case PseudoClassKind.Dir:
      unreachable();
    case PseudoClassKind.Custom: {
      const name = pseudoClass2.name;
      const result = dest.writeChar(ch(":"));
      if (result instanceof ThrownPrintErr) return result;
      return dest.serializeIdentifier(name);
    }
    case PseudoClassKind.CustomFunction: {
      const { name, arguments_ } = pseudoClass2;
      const result = dest.writeChar(ch(":"));
      if (result instanceof ThrownPrintErr) return result;
      const serializeIdentifier = dest.serializeIdentifier(name);
      if (serializeIdentifier instanceof ThrownPrintErr) return serializeIdentifier;
      const writeChar = dest.writeChar(ch("("));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const cssRaw = arguments_.toCssRaw(dest);
      if (cssRaw instanceof ThrownPrintErr) return cssRaw;
      const destWriteChar = dest.writeChar(ch(")"));
      if (destWriteChar instanceof ThrownPrintErr) return destWriteChar;
      break;
    }
  }
  return true;
}

function serializePseudoClassWritePrefixed(d: Pinned<Printer>, prefix: VendorPrefix, val: Bytes): true | ThrownPrintErr {
  "use inline";
  const result = d.writeChar(ch(":"));
  if (result instanceof ThrownPrintErr) return result;
  // If the printer has a vendor prefix override, use that.
  const vp = d.vendorPrefix !== 0 ? vendorPrefixOrNone(d.vendorPrefix & prefix) : prefix;
  const css = vendorPrefixToCss(vp, d);
  if (css instanceof ThrownPrintErr) return css;
  return d.writeStr(val);
}

function serializePseudoElement(
  pseudoElement: PseudoElement,
  dest: Pinned<Printer>,
  context: Pinned<StyleContext> | null,
): true | ThrownPrintErr {
  switch (pseudoElement.kind) {
    case PseudoElementTag.After: {
      // CSS2 pseudo elements support a single colon syntax in addition
      // to the more correct double colon for other pseudo elements.
      // We use that here because it's supported everywhere and is shorter.
      const result = dest.writeStr(letters(":after"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoElementTag.Before: {
      const result = dest.writeStr(letters(":before"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoElementTag.FirstLine: {
      const result = dest.writeStr(letters(":first-line"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoElementTag.FirstLetter: {
      const result = dest.writeStr(letters(":first-letter"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoElementTag.Marker: {
      const result = dest.writeStr(letters("::marker"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoElementTag.Selection: {
      const prefix = pseudoElement.value;
      const result = serializePseudoElementWritePrefixed(dest, prefix, letters("selection"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoElementTag.Cue: {
      const result = dest.writeStr(letters("::cue"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoElementTag.CueRegion: {
      const result = dest.writeStr(letters("::cue-region"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoElementTag.CueFunction: {
      const selector = pseudoElement.selector;
      const result = dest.writeStr(letters("::cue("));
      if (result instanceof ThrownPrintErr) return result;
      const serializeSelector2 = serializeSelector(selector, dest, context, false);
      if (serializeSelector2 instanceof ThrownPrintErr) return serializeSelector2;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case PseudoElementTag.CueRegionFunction: {
      const selector = pseudoElement.selector;
      const result = dest.writeStr(letters("::cue-region("));
      if (result instanceof ThrownPrintErr) return result;
      const serializeSelector2 = serializeSelector(selector, dest, context, false);
      if (serializeSelector2 instanceof ThrownPrintErr) return serializeSelector2;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case PseudoElementTag.Placeholder: {
      const prefix = pseudoElement.value;
      const vp = writePrefix(dest, prefix);
      if (vp instanceof ThrownPrintErr) return vp;
      if (vp === VENDOR_PREFIX_WEBKIT || vp === VENDOR_PREFIX_MS) {
        const writeStr = dest.writeStr(letters("input-placeholder"));
        if (writeStr instanceof ThrownPrintErr) return writeStr;
      } else {
        const writeStr = dest.writeStr(letters("placeholder"));
        if (writeStr instanceof ThrownPrintErr) return writeStr;
      }
      break;
    }
    case PseudoElementTag.Backdrop: {
      const prefix = pseudoElement.value;
      const result = serializePseudoElementWritePrefixed(dest, prefix, letters("backdrop"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoElementTag.FileSelectorButton: {
      const prefix = pseudoElement.value;
      const vp = writePrefix(dest, prefix);
      if (vp instanceof ThrownPrintErr) return vp;
      if (vp === VENDOR_PREFIX_WEBKIT) {
        const writeStr = dest.writeStr(letters("file-upload-button"));
        if (writeStr instanceof ThrownPrintErr) return writeStr;
      } else if (vp === VENDOR_PREFIX_MS) {
        const writeStr = dest.writeStr(letters("browse"));
        if (writeStr instanceof ThrownPrintErr) return writeStr;
      } else {
        const writeStr = dest.writeStr(letters("file-selector-button"));
        if (writeStr instanceof ThrownPrintErr) return writeStr;
      }
      break;
    }
    case PseudoElementTag.WebkitScrollbar: {
      const s = pseudoElement.value;
      let bytes: Bytes;
      switch (s) {
        case WebKitScrollbarPseudoElement.Scrollbar:
          bytes = letters("::-webkit-scrollbar");
          break;
        case WebKitScrollbarPseudoElement.Button:
          bytes = letters("::-webkit-scrollbar-button");
          break;
        case WebKitScrollbarPseudoElement.Track:
          bytes = letters("::-webkit-scrollbar-track");
          break;
        case WebKitScrollbarPseudoElement.TrackPiece:
          bytes = letters("::-webkit-scrollbar-track-piece");
          break;
        case WebKitScrollbarPseudoElement.Thumb:
          bytes = letters("::-webkit-scrollbar-thumb");
          break;
        case WebKitScrollbarPseudoElement.Corner:
          bytes = letters("::-webkit-scrollbar-corner");
          break;
        default:
          bytes = letters("::-webkit-resizer");
          break;
      }
      const result = dest.writeStr(bytes);
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoElementTag.ViewTransition: {
      const result = dest.writeStr(letters("::view-transition"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoElementTag.ViewTransitionGroup: {
      const part = pseudoElement.part;
      const result = dest.writeStr(letters("::view-transition-group("));
      if (result instanceof ThrownPrintErr) return result;
      const css = part.toCss(dest);
      if (css instanceof ThrownPrintErr) return css;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case PseudoElementTag.ViewTransitionImagePair: {
      const part = pseudoElement.part;
      const result = dest.writeStr(letters("::view-transition-image-pair("));
      if (result instanceof ThrownPrintErr) return result;
      const css = part.toCss(dest);
      if (css instanceof ThrownPrintErr) return css;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case PseudoElementTag.ViewTransitionOld: {
      const part = pseudoElement.part;
      const result = dest.writeStr(letters("::view-transition-old("));
      if (result instanceof ThrownPrintErr) return result;
      const css = part.toCss(dest);
      if (css instanceof ThrownPrintErr) return css;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case PseudoElementTag.ViewTransitionNew: {
      const part = pseudoElement.part;
      const result = dest.writeStr(letters("::view-transition-new("));
      if (result instanceof ThrownPrintErr) return result;
      const css = part.toCss(dest);
      if (css instanceof ThrownPrintErr) return css;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case PseudoElementTag.ViewTransitionGroupChildren: {
      const part = pseudoElement.part;
      const result = dest.writeStr(letters("::view-transition-group-children("));
      if (result instanceof ThrownPrintErr) return result;
      const css = part.toCss(dest);
      if (css instanceof ThrownPrintErr) return css;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case PseudoElementTag.DetailsContent: {
      const result = dest.writeStr(letters("::details-content"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoElementTag.PickerIcon: {
      const result = dest.writeStr(letters("::picker-icon"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoElementTag.Checkmark: {
      const result = dest.writeStr(letters("::checkmark"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case PseudoElementTag.PickerFunction: {
      const identifier = pseudoElement.identifier;
      const result = dest.writeStr(letters("::picker("));
      if (result instanceof ThrownPrintErr) return result;
      const css = identToCss(identifier, dest);
      if (css instanceof ThrownPrintErr) return css;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case PseudoElementTag.Custom: {
      const name = pseudoElement.name;
      const result = dest.writeStr(letters("::"));
      if (result instanceof ThrownPrintErr) return result;
      return dest.serializeIdentifier(name);
    }
    case PseudoElementTag.CustomFunction: {
      const { name, arguments_ } = pseudoElement;
      const result = dest.writeStr(letters("::"));
      if (result instanceof ThrownPrintErr) return result;
      const serializeIdentifier = dest.serializeIdentifier(name);
      if (serializeIdentifier instanceof ThrownPrintErr) return serializeIdentifier;
      const writeChar = dest.writeChar(ch("("));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const cssRaw = arguments_.toCssRaw(dest);
      if (cssRaw instanceof ThrownPrintErr) return cssRaw;
      const destWriteChar = dest.writeChar(ch(")"));
      if (destWriteChar instanceof ThrownPrintErr) return destWriteChar;
      break;
    }
  }
  return true;
}

function writePrefix(d: Pinned<Printer>, prefix: VendorPrefix): VendorPrefix | ThrownPrintErr {
  const result = d.writeStr(letters("::"));
  if (result instanceof ThrownPrintErr) return result;
  // If the printer has a vendor prefix override, use that.
  const vp = d.vendorPrefix !== 0 ? vendorPrefixOrNone(d.vendorPrefix & prefix) : prefix;
  const css = vendorPrefixToCss(vp, d);
  if (css instanceof ThrownPrintErr) return css;
  return vp;
}

function serializePseudoElementWritePrefixed(d: Pinned<Printer>, prefix: VendorPrefix, val: Bytes): true | ThrownPrintErr {
  "use inline";
  const result = writePrefix(d, prefix);
  if (result instanceof ThrownPrintErr) return result;
  return d.writeStr(val);
}

/**
 * Maximum number of parent-selector substitutions allowed while
 * serializing a single rule prelude with compiled nesting.
 *
 * When the targets don't support CSS nesting, every `&` is replaced with
 * the parent selector, which may itself contain `&` referring to the
 * grandparent, and so on. A selector with multiple `&` references per
 * nesting level therefore expands to (references per level)^depth copies
 * of its ancestors, so a few KB of deeply nested input can print
 * gigabytes of output. Real-world nesting needs at most a handful of
 * substitutions per rule; anything past this limit is a runaway
 * expansion, so bail out with an error instead of allocating without
 * bound.
 */
const MAX_NESTING_EXPANSIONS: u32 = 0x10000;

export function serializeNesting(
  dest: Pinned<Printer>,
  context: Pinned<StyleContext> | null,
  position: NestingPosition,
): true | ThrownPrintErr {
  if (context !== null) {
    dest.nestingExpansions = (dest.nestingExpansions + 1) >>> 0;
    if (dest.nestingExpansions > MAX_NESTING_EXPANSIONS) return dest.newError(PrinterErrorKind.maximum_nesting_expansion);
    // If there's only one simple selector, just serialize it directly.
    // Otherwise, use an :is() pseudo class.
    // Type selectors are only allowed at the start of a compound selector,
    // so use :is() if that is not the case.
    if (smallListLen(context.selectors.v) === 1 && fitsAt(smallListAt<Pinned<GenericSelector>>(context.selectors.v, 0), position)) {
      // A `&` that leads the parent selector lands where this `&` does.
      const result = serializeSelectorImpl(
        smallListAt<Pinned<GenericSelector>>(context.selectors.v, 0),
        dest,
        context.parent,
        false,
        position,
      );
      if (result instanceof ThrownPrintErr) return result;
    } else {
      const result = dest.writeStr(letters(":is("));
      if (result instanceof ThrownPrintErr) return result;
      const selectorList = serializeSelectorList(
        smallListSlice<Vec<Pinned<GenericSelector>>, Pinned<GenericSelector>>(context.selectors.v),
        dest,
        context.parent,
        false,
      );
      if (selectorList instanceof ThrownPrintErr) return selectorList;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
    }
  } else if (dest.targets.shouldCompileSame(CssCompatFeature.Nesting)) {
    // `&` has no specificity, but only a browser with `@scope` is sure to have `:where()`.
    const result = dest.writeStr(dest.inScopeRule ? letters(":where(:scope)") : letters(":scope"));
    if (result instanceof ThrownPrintErr) return result;
  } else {
    const result = dest.writeChar(ch("&"));
    if (result instanceof ThrownPrintErr) return result;
  }
  return true;
}

function shouldUnwrapIs(selectors: Lasting<Pinned<GenericSelector>[]>): boolean {
  "use inline";
  if (selectors.length === 1) {
    const first = selectors[0];
    if (!hasTypeSelector(first) && isSimple(first)) return true;
  }
  return false;
}

/**
 * `:-webkit-any()` takes no combinators and always weighs (0,1,0) in Blink and WebKit, so a
 * copy of a lighter list such as `:is(span, p)` would outrank the `:is()` rule.
 */
function canDownlevelIsToAny(selectors: Lasting<Pinned<GenericSelector>[]>): boolean {
  let max: u32 = 0;
  for (const selector of selectors) {
    if (selector.hasCombinator()) return false;
    max = Math.max(max, selector.specificityAndFlags.specificity);
  }
  const max2 = pinned(Specificity.fromU32(max));
  return max2.idSelectors > 0 || max2.classLikeSelectors > 0;
}

function hasTypeSelector(selector: Pinned<GenericSelector>): boolean {
  const iter = pinned(selector.iterRawMatchOrder());
  const first = iter.next();
  if (isNamespace(first)) return isTypeSelector(iter.next());
  return isTypeSelector(first);
}

function isNamespace(component: GenericComponent | null): boolean {
  if (component !== null) {
    if (
      component.kind === GenericComponentKind.ExplicitAnyNamespace ||
      component.kind === GenericComponentKind.ExplicitNoNamespace ||
      component.kind === GenericComponentKind.Namespace ||
      component.kind === GenericComponentKind.DefaultNamespace
    )
      return true;
    return false;
  }
  return false;
}

function isTypeSelector(component: GenericComponent | null): boolean {
  "use inline";
  if (component !== null) {
    if (component.kind === GenericComponentKind.LocalName || component.kind === GenericComponentKind.ExplicitUniversalType) return true;
    return false;
  }
  return false;
}

function isSimple(selector: Pinned<GenericSelector>): boolean {
  const iter = pinned(selector.iterRawParseOrderFrom(0));
  let anyIsCombinator: boolean;
  block: {
    for (let component = iter.next(); component !== null; component = iter.next()) {
      if (genericComponentIsCombinator(component)) {
        anyIsCombinator = true;
        break block;
      }
    }
    anyIsCombinator = false;
    break block;
  }
  return !anyIsCombinator;
}

class CombinatorIter implements Value {
  constructor(
    public sel: Pinned<GenericSelector>,
    public i: usize,
  ) {}

  /**
   * Original source has this iterator defined like so:
   * ```rs
   * selector
   *   .iter_raw_match_order() // just returns an iterator
   *   .rev() // reverses the iterator
   *   .filter_map(|x| x.as_combinator()) // returns only entries which are combinators
   * ```
   */
  next(this: Pinned<CombinatorIter>): Combinator | null {
    while (this.i < this.sel.components.length) {
      const idx = this.sel.components.length - 1 - this.i;
      this.i++;
      const combinator = genericComponentAsCombinator(this.sel.components.room[idx]);
      if (combinator === null) continue;
      return combinator;
    }
    return null;
  }
}

class CompoundSelectorIter implements Value {
  constructor(
    public sel: Pinned<GenericSelector>,
    public i: usize,
  ) {}

  /**
   * This iterator is basically like doing `selector.components.splitByCombinator()`.
   *
   * For example:
   * ```css
   * div > p.class
   * ```
   *
   * The iterator would return:
   * ```text
   * First slice:
   *   [ LocalName("div") ]
   *
   * Second slice:
   *   [ LocalName("p"), Class("class") ]
   * ```
   *
   * BUT, the selectors are stored in reverse order, so this code needs to split the components backwards.
   *
   * Original source has this iterator defined like so:
   * ```rs
   * selector
   *  .iter_raw_match_order()
   *  .as_slice()
   *  .split(|x| x.is_combinator()) // splits the slice into subslices by elements that match over the predicate
   *  .rev() // reverse
   * ```
   */
  next(this: Pinned<CompoundSelectorIter>): Lasting<GenericComponent[]> | null {
    // Since we iterating backwards, we convert all indices into "backwards form" by doing `self.sel.components.len() - 1 - i`
    const items = this.sel.components.all();
    if (this.i < items.length) {
      let nextIndex: usize | null;
      block: {
        const from = this.i;
        const end = items.length;
        for (let j = from; j < end; j++) {
          if (genericComponentIsCombinator(items[items.length - 1 - j])) {
            nextIndex = j;
            break block;
          }
        }
        nextIndex = null;
        break block;
      }
      if (nextIndex !== null) {
        const start = nextIndex === 0 ? 0 : nextIndex - 1;
        const end = this.i;
        const slice = subarray(items, items.length - 1 - start, items.length - end);
        this.i = nextIndex + 1;
        return slice;
      }
      const slice = subarray(items, 0, items.length - 1 - this.i + 1);
      this.i = items.length;
      return slice;
    }
    return null;
  }
}
