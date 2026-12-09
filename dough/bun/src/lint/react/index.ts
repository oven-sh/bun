"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { Vec } from "../../../rust/vec.ts";
import { u64 } from "dough";
import type { OfU32 } from "../../common/manuals.ts";
import type { Expr } from "../ast/expr.ts";
import type { Name, OfNameName } from "../ast/name.ts";
import type { Stmt } from "../ast/stmt.ts";
import { AltText } from "./rules/jsx-a11y-alt-text.ts";
import { AnchorAmbiguousText, type Normalized } from "./rules/jsx-a11y-anchor-ambiguous-text.ts";
import { AnchorHasContent } from "./rules/jsx-a11y-anchor-has-content.ts";
import { AnchorIsValid } from "./rules/jsx-a11y-anchor-is-valid.ts";
import { AriaActivedescendantHasTabindex } from "./rules/jsx-a11y-aria-activedescendant-has-tabindex.ts";
import { AriaProps } from "./rules/jsx-a11y-aria-props.ts";
import { AriaProptypes } from "./rules/jsx-a11y-aria-proptypes.ts";
import { AriaRole } from "./rules/jsx-a11y-aria-role.ts";
import { AriaUnsupportedElements } from "./rules/jsx-a11y-aria-unsupported-elements.ts";
import { AutocompleteValid } from "./rules/jsx-a11y-autocomplete-valid.ts";
import { ClickEventsHaveKeyEvents } from "./rules/jsx-a11y-click-events-have-key-events.ts";
import { ControlHasAssociatedLabel } from "./rules/jsx-a11y-control-has-associated-label.ts";
import { HeadingHasContent } from "./rules/jsx-a11y-heading-has-content.ts";
import { HtmlHasLang } from "./rules/jsx-a11y-html-has-lang.ts";
import { IframeHasTitle } from "./rules/jsx-a11y-iframe-has-title.ts";
import { ImgRedundantAlt } from "./rules/jsx-a11y-img-redundant-alt.ts";
import { InteractiveSupportsFocus } from "./rules/jsx-a11y-interactive-supports-focus.ts";
import { LabelHasAssociatedControl } from "./rules/jsx-a11y-label-has-associated-control.ts";
import { Lang } from "./rules/jsx-a11y-lang.ts";
import { MediaHasCaption } from "./rules/jsx-a11y-media-has-caption.ts";
import { MouseEventsHaveKeyEvents } from "./rules/jsx-a11y-mouse-events-have-key-events.ts";
import { NoAccessKey } from "./rules/jsx-a11y-no-access-key.ts";
import { NoAriaHiddenOnFocusable } from "./rules/jsx-a11y-no-aria-hidden-on-focusable.ts";
import { NoAutofocus } from "./rules/jsx-a11y-no-autofocus.ts";
import { NoDistractingElements } from "./rules/jsx-a11y-no-distracting-elements.ts";
import { NoElementToOtherRole } from "./rules/jsx-a11y-no-interactive-element-to-noninteractive-role.ts";
import { NoNoninteractiveElementInteractions } from "./rules/jsx-a11y-no-noninteractive-element-interactions.ts";
import { NoNoninteractiveTabindex } from "./rules/jsx-a11y-no-noninteractive-tabindex.ts";
import { NoRedundantRoles } from "./rules/jsx-a11y-no-redundant-roles.ts";
import { NoStaticElementInteractions } from "./rules/jsx-a11y-no-static-element-interactions.ts";
import { PreferTagOverRole } from "./rules/jsx-a11y-prefer-tag-over-role.ts";
import { RoleHasRequiredAriaProps } from "./rules/jsx-a11y-role-has-required-aria-props.ts";
import { RoleSupportsAriaProps } from "./rules/jsx-a11y-role-supports-aria-props.ts";
import { Scope } from "./rules/jsx-a11y-scope.ts";
import { TabindexNoPositive } from "./rules/jsx-a11y-tabindex-no-positive.ts";
import { GoogleFontDisplay } from "./rules/nextjs-google-font-display.ts";
import { GoogleFontPreconnect } from "./rules/nextjs-google-font-preconnect.ts";
import { InlineScriptId } from "./rules/nextjs-inline-script-id.ts";
import { NextScriptForGa } from "./rules/nextjs-next-script-for-ga.ts";
import { NoAssignModuleVariable } from "./rules/nextjs-no-assign-module-variable.ts";
import { NoAsyncClientComponent } from "./rules/nextjs-no-async-client-component.ts";
import { NoBeforeInteractiveScriptOutsideDocument } from "./rules/nextjs-no-before-interactive-script-outside-document.ts";
import { NoCssTags } from "./rules/nextjs-no-css-tags.ts";
import { NoDocumentImportInPage } from "./rules/nextjs-no-document-import-in-page.ts";
import { NoDuplicateHead } from "./rules/nextjs-no-duplicate-head.ts";
import { NoHeadElement } from "./rules/nextjs-no-head-element.ts";
import { NoHeadImportInDocument } from "./rules/nextjs-no-head-import-in-document.ts";
import { NoHtmlLinkForPages } from "./rules/nextjs-no-html-link-for-pages.ts";
import { NoImgElement } from "./rules/nextjs-no-img-element.ts";
import { NoPageCustomFont, type State as RulesNextjsNoPageCustomFontState } from "./rules/nextjs-no-page-custom-font.ts";
import { NoElementInHead } from "./rules/nextjs-no-script-component-in-head.ts";
import { NoStyledJsxInDocument } from "./rules/nextjs-no-styled-jsx-in-document.ts";
import { NoSyncScripts } from "./rules/nextjs-no-sync-scripts.ts";
import { NoTypos as RulesNextjsNoTyposNoTypos } from "./rules/nextjs-no-typos.ts";
import { NoUnwantedPolyfillio } from "./rules/nextjs-no-unwanted-polyfillio.ts";
import { BooleanPropNaming } from "./rules/react-boolean-prop-naming.ts";
import { ButtonHasType, type State as RulesReactButtonHasTypeState } from "./rules/react-button-has-type.ts";
import { CompilerRule } from "./rules/react-capitalized-calls.ts";
import { CheckedRequiresOnchangeOrReadonly } from "./rules/react-checked-requires-onchange-or-readonly.ts";
import { DefaultPropsMatchPropTypes } from "./rules/react-default-props-match-prop-types.ts";
import { DestructuringAssignment, type State as RulesReactDestructuringAssignmentState } from "./rules/react-destructuring-assignment.ts";
import { DisplayName } from "./rules/react-display-name.ts";
import { ForbidComponentProps } from "./rules/react-forbid-component-props.ts";
import { ForbidDomProps } from "./rules/react-forbid-dom-props.ts";
import { ForbidElements } from "./rules/react-forbid-elements.ts";
import { ForbidForeignPropTypes, type State as RulesReactForbidForeignPropTypesState } from "./rules/react-forbid-foreign-prop-types.ts";
import { ForbidPropTypes, type State as RulesReactForbidPropTypesState } from "./rules/react-forbid-prop-types.ts";
import { ForwardRefUsesRef } from "./rules/react-forward-ref-uses-ref.ts";
import {
  FunctionComponentDefinition,
  type State as RulesReactFunctionComponentDefinitionState,
} from "./rules/react-function-component-definition.ts";
import { HookUseState, type ReactImports } from "./rules/react-hook-use-state.ts";
import { ComponentHookFactories } from "./rules/react-hooks-component-hook-factories.ts";
import { IframeMissingSandbox } from "./rules/react-iframe-missing-sandbox.ts";
import { JsxBooleanValue } from "./rules/react-jsx-boolean-value.ts";
import { JsxChildElementSpacing } from "./rules/react-jsx-child-element-spacing.ts";
import { JsxClosingBracketLocation } from "./rules/react-jsx-closing-bracket-location.ts";
import { JsxClosingTagLocation } from "./rules/react-jsx-closing-tag-location.ts";
import { JsxCurlyBracePresence } from "./rules/react-jsx-curly-brace-presence.ts";
import { JsxCurlyNewline } from "./rules/react-jsx-curly-newline.ts";
import { JsxCurlySpacing } from "./rules/react-jsx-curly-spacing.ts";
import { JsxEqualsSpacing } from "./rules/react-jsx-equals-spacing.ts";
import { JsxFilenameExtension } from "./rules/react-jsx-filename-extension.ts";
import { JsxFirstPropNewLine } from "./rules/react-jsx-first-prop-new-line.ts";
import { JsxFragments, type Names } from "./rules/react-jsx-fragments.ts";
import { JsxHandlerNames, type TextSearchCache } from "./rules/react-jsx-handler-names.ts";
import { JsxIndent } from "./rules/react-jsx-indent.ts";
import { JsxIndentProps } from "./rules/react-jsx-indent-props.ts";
import { JsxKey, type State as RulesReactJsxKeyState } from "./rules/react-jsx-key.ts";
import { JsxMaxDepth, type State as RulesReactJsxMaxDepthState } from "./rules/react-jsx-max-depth.ts";
import { JsxMaxPropsPerLine } from "./rules/react-jsx-max-props-per-line.ts";
import { JsxNewline } from "./rules/react-jsx-newline.ts";
import { JsxNoBind, type State as RulesReactJsxNoBindState } from "./rules/react-jsx-no-bind.ts";
import { JsxNoCommentTextnodes } from "./rules/react-jsx-no-comment-textnodes.ts";
import {
  JsxNoConstructedContextValues,
  type State as RulesReactJsxNoConstructedContextValuesState,
} from "./rules/react-jsx-no-constructed-context-values.ts";
import { JsxNoDuplicateProps } from "./rules/react-jsx-no-duplicate-props.ts";
import { JsxNoLeakedRender } from "./rules/react-jsx-no-leaked-render.ts";
import { JsxNoLiterals, type State as RulesReactJsxNoLiteralsState } from "./rules/react-jsx-no-literals.ts";
import { JsxNoScriptUrl } from "./rules/react-jsx-no-script-url.ts";
import { JsxNoTargetBlank, type State as RulesReactJsxNoTargetBlankState } from "./rules/react-jsx-no-target-blank.ts";
import { JsxNoUndef } from "./rules/react-jsx-no-undef.ts";
import { JsxNoUselessFragment, type Pragmas as RulesReactJsxNoUselessFragmentPragmas } from "./rules/react-jsx-no-useless-fragment.ts";
import { JsxOneExpressionPerLine } from "./rules/react-jsx-one-expression-per-line.ts";
import { JsxPascalCase } from "./rules/react-jsx-pascal-case.ts";
import { JsxPropsNoMultiSpaces } from "./rules/react-jsx-props-no-multi-spaces.ts";
import { JsxPropsNoSpreadMulti } from "./rules/react-jsx-props-no-spread-multi.ts";
import { JsxPropsNoSpreading } from "./rules/react-jsx-props-no-spreading.ts";
import { JsxSortProps } from "./rules/react-jsx-sort-props.ts";
import { JsxTagSpacing } from "./rules/react-jsx-tag-spacing.ts";
import { JsxUsesReact, type Pragmas as RulesReactJsxUsesReactPragmas } from "./rules/react-jsx-uses-react.ts";
import { JsxUsesVars } from "./rules/react-jsx-uses-vars.ts";
import { JsxWrapMultilines } from "./rules/react-jsx-wrap-multilines.ts";
import { NoAccessStateInSetstate } from "./rules/react-no-access-state-in-setstate.ts";
import { NoAdjacentInlineElements } from "./rules/react-no-adjacent-inline-elements.ts";
import { NoArrayIndexKey, type State as RulesReactNoArrayIndexKeyState } from "./rules/react-no-array-index-key.ts";
import { NoArrowFunctionLifecycle } from "./rules/react-no-arrow-function-lifecycle.ts";
import { NoChildrenProp } from "./rules/react-no-children-prop.ts";
import { NoCloneElement } from "./rules/react-no-clone-element.ts";
import { NoDanger } from "./rules/react-no-danger.ts";
import { NoDangerWithChildren, type State as RulesReactNoDangerWithChildrenState } from "./rules/react-no-danger-with-children.ts";
import { NoDeprecated, type State as RulesReactNoDeprecatedState } from "./rules/react-no-deprecated.ts";
import { NoMethodSetState, type State as RulesReactNoDidMountSetStateState } from "./rules/react-no-did-mount-set-state.ts";
import { NoDirectMutationState, type State as RulesReactNoDirectMutationStateState } from "./rules/react-no-direct-mutation-state.ts";
import { NoFindDomNode } from "./rules/react-no-find-dom-node.ts";
import { NoInvalidHtmlAttribute } from "./rules/react-no-invalid-html-attribute.ts";
import { NoIsMounted } from "./rules/react-no-is-mounted.ts";
import { NoMultiComp, type State as RulesReactNoMultiCompState } from "./rules/react-no-multi-comp.ts";
import { NoNamespace } from "./rules/react-no-namespace.ts";
import {
  NoObjectTypeAsDefaultProp,
  type State as RulesReactNoObjectTypeAsDefaultPropState,
} from "./rules/react-no-object-type-as-default-prop.ts";
import { NoReactChildren } from "./rules/react-no-react-children.ts";
import {
  NoRedundantShouldComponentUpdate,
  type State as RulesReactNoRedundantShouldComponentUpdateState,
} from "./rules/react-no-redundant-should-component-update.ts";
import { NoRenderReturnValue, type State as RulesReactNoRenderReturnValueState } from "./rules/react-no-render-return-value.ts";
import { NoSetState, type State as RulesReactNoSetStateState } from "./rules/react-no-set-state.ts";
import { NoStringRefs, type State as RulesReactNoStringRefsState } from "./rules/react-no-string-refs.ts";
import { NoThisInSfc, type State as NoThisInSfcState } from "./rules/react-no-this-in-sfc.ts";
import { NoTypos as RulesReactNoTyposNoTypos, type State as RulesReactNoTyposState } from "./rules/react-no-typos.ts";
import { NoUnescapedEntities } from "./rules/react-no-unescaped-entities.ts";
import { NoUnknownProperty } from "./rules/react-no-unknown-property.ts";
import { NoUnsafe, type State as RulesReactNoUnsafeState } from "./rules/react-no-unsafe.ts";
import {
  NoUnstableNestedComponents,
  type State as RulesReactNoUnstableNestedComponentsState,
} from "./rules/react-no-unstable-nested-components.ts";
import { NoUnusedClassComponentMethods } from "./rules/react-no-unused-class-component-methods.ts";
import { NoUnusedPropTypes } from "./rules/react-no-unused-prop-types.ts";
import { NoUnusedState } from "./rules/react-no-unused-state.ts";
import { OnlyExportComponents } from "./rules/react-only-export-components.ts";
import { JsxNoNewAsProp, type State as RulesReactPerfJsxNoJsxAsPropState } from "./rules/react-perf-jsx-no-jsx-as-prop.ts";
import { PreferEs6Class, type State as RulesReactPreferEs6ClassState } from "./rules/react-prefer-es6-class.ts";
import { PreferExactProps } from "./rules/react-prefer-exact-props.ts";
import { PreferFunctionComponent, type State as RulesReactPreferFunctionComponentState } from "./rules/react-prefer-function-component.ts";
import { PreferReadOnlyProps } from "./rules/react-prefer-read-only-props.ts";
import { PreferStatelessFunction } from "./rules/react-prefer-stateless-function.ts";
import { PropTypes } from "./rules/react-prop-types.ts";
import { type Pragma, ReactInJsxScope } from "./rules/react-react-in-jsx-scope.ts";
import { RequireDefaultProps } from "./rules/react-require-default-props.ts";
import { RequireOptimization } from "./rules/react-require-optimization.ts";
import { RequireRenderReturn } from "./rules/react-require-render-return.ts";
import { SelfClosingComp } from "./rules/react-self-closing-comp.ts";
import { SortComp } from "./rules/react-sort-comp.ts";
import { SortDefaultProps } from "./rules/react-sort-default-props.ts";
import { SortPropTypes } from "./rules/react-sort-prop-types.ts";
import { StateInConstructor, type StateInConstructorState } from "./rules/react-state-in-constructor.ts";
import { type State as RulesReactStaticPropertyPlacementState, StaticPropertyPlacement } from "./rules/react-static-property-placement.ts";
import { type State as RulesReactStylePropObjectState, StylePropObject } from "./rules/react-style-prop-object.ts";
import { VoidDomElementsNoChildren } from "./rules/react-void-dom-elements-no-children.ts";
import type { RuleEntry } from "../runner.ts";
import { RuleMadeBy, RuleOf, RuleOfNullable, RuleOfOptional } from "../../model/lint/runner.ts";
import type { AncestorMemo } from "../utils/ancestor-memo.ts";
import type { HashMap } from "../../model/std/collections/hash/map.ts";
import type { Json } from "../../sema/json.ts";

/** Sorted by name. */
export const RULES: Lasting<RuleEntry[]> = [
  new RuleOf(AltText),
  new RuleOf<typeof AnchorAmbiguousText, Pinned<HashMap<u32, Normalized | null, typeof OfU32>>>(AnchorAmbiguousText),
  new RuleOf(AnchorHasContent),
  new RuleOf(AnchorIsValid),
  new RuleOf(AriaActivedescendantHasTabindex),
  new RuleOf(AriaProps),
  new RuleOf(AriaProptypes),
  new RuleOf(AriaRole),
  new RuleOf(AriaUnsupportedElements),
  new RuleOf(AutocompleteValid),
  new RuleOf(ClickEventsHaveKeyEvents),
  new RuleOf(ControlHasAssociatedLabel),
  new RuleOf(HeadingHasContent),
  new RuleOf(HtmlHasLang),
  new RuleOf(IframeHasTitle),
  new RuleOf(ImgRedundantAlt),
  new RuleOf(InteractiveSupportsFocus),
  new RuleOf(LabelHasAssociatedControl),
  new RuleOf(Lang),
  new RuleOf(MediaHasCaption),
  new RuleOf(MouseEventsHaveKeyEvents),
  new RuleOf(NoAccessKey),
  new RuleOf(NoAriaHiddenOnFocusable),
  new RuleOf<typeof NoAutofocus, Pinned<AncestorMemo<true>>>(NoAutofocus),
  new RuleOf(NoDistractingElements),
  new RuleMadeBy(NoElementToOtherRole.META(false), NoElementToOtherRole.ON, it => NoElementToOtherRole.new(it, false)),
  new RuleOf(NoNoninteractiveElementInteractions),
  new RuleMadeBy(NoElementToOtherRole.META(true), NoElementToOtherRole.ON, it => NoElementToOtherRole.new(it, true)),
  new RuleOf(NoNoninteractiveTabindex),
  new RuleOf(NoRedundantRoles),
  new RuleOf(NoStaticElementInteractions),
  new RuleOf(PreferTagOverRole),
  new RuleOf(RoleHasRequiredAriaProps),
  new RuleOf(RoleSupportsAriaProps),
  new RuleOf(Scope),
  new RuleOf(TabindexNoPositive),
  new RuleOf(GoogleFontDisplay),
  new RuleOf(GoogleFontPreconnect),
  new RuleOf(InlineScriptId),
  new RuleOf(NextScriptForGa),
  new RuleOf(NoAssignModuleVariable),
  new RuleOf(NoAsyncClientComponent),
  new RuleOfOptional<typeof NoBeforeInteractiveScriptOutsideDocument, Name | null | undefined>(NoBeforeInteractiveScriptOutsideDocument),
  new RuleOf(NoCssTags),
  new RuleOf(NoDocumentImportInPage),
  new RuleOf(NoDuplicateHead),
  new RuleOf(NoHeadElement),
  new RuleOf(NoHeadImportInDocument),
  new RuleOf(NoHtmlLinkForPages),
  new RuleOf(NoImgElement),
  new RuleOf<typeof NoPageCustomFont, Pinned<RulesNextjsNoPageCustomFontState>>(NoPageCustomFont),
  new RuleMadeBy(NoElementInHead.META(false), NoElementInHead.ON, it => NoElementInHead.new(it, false)),
  new RuleOf(NoStyledJsxInDocument),
  new RuleOf(NoSyncScripts),
  new RuleMadeBy(NoElementInHead.META(true), NoElementInHead.ON, it => NoElementInHead.new(it, true)),
  new RuleOf(RulesNextjsNoTyposNoTypos),
  new RuleOfOptional<typeof NoUnwantedPolyfillio, Name | null | undefined>(NoUnwantedPolyfillio),
  new RuleOf(BooleanPropNaming, BooleanPropNaming.validate),
  new RuleOf<typeof ButtonHasType, Pinned<RulesReactButtonHasTypeState>>(ButtonHasType),
  new RuleMadeBy(CompilerRule.META(0), CompilerRule.ON, it => CompilerRule.new(it, 0)),
  new RuleOf<typeof CheckedRequiresOnchangeOrReadonly, Bytes>(CheckedRequiresOnchangeOrReadonly),
  new RuleOf(DefaultPropsMatchPropTypes),
  new RuleOf<typeof DestructuringAssignment, Pinned<RulesReactDestructuringAssignmentState>>(DestructuringAssignment),
  new RuleOf(DisplayName),
  new RuleMadeBy(CompilerRule.META(2), CompilerRule.ON, it => CompilerRule.new(it, 2)),
  new RuleMadeBy(CompilerRule.META(3), CompilerRule.ON, it => CompilerRule.new(it, 3)),
  new RuleOf(ForbidComponentProps),
  new RuleOf(ForbidDomProps),
  new RuleOf<typeof ForbidElements, Bytes>(ForbidElements),
  new RuleOf<typeof ForbidForeignPropTypes, RulesReactForbidForeignPropTypesState>(ForbidForeignPropTypes),
  new RuleOf<typeof ForbidPropTypes, Pinned<RulesReactForbidPropTypesState>>(ForbidPropTypes),
  new RuleOf(ForwardRefUsesRef),
  new RuleOf<typeof FunctionComponentDefinition, Pinned<RulesReactFunctionComponentDefinitionState>>(FunctionComponentDefinition),
  new RuleMadeBy(CompilerRule.META(6), CompilerRule.ON, it => CompilerRule.new(it, 6)),
  new RuleOf<typeof HookUseState, Pinned<ReactImports>>(HookUseState),
  new RuleMadeBy(CompilerRule.META(7), CompilerRule.ON, it => CompilerRule.new(it, 7)),
  new RuleMadeBy(CompilerRule.META(26), CompilerRule.ON, it => CompilerRule.new(it, 26)),
  new RuleOf(ComponentHookFactories),
  new RuleMadeBy(CompilerRule.META(27), CompilerRule.ON, it => CompilerRule.new(it, 27)),
  new RuleMadeBy(CompilerRule.META(28), CompilerRule.ON, it => CompilerRule.new(it, 28)),
  new RuleMadeBy(CompilerRule.META(29), CompilerRule.ON, it => CompilerRule.new(it, 29)),
  new RuleMadeBy(CompilerRule.META(30), CompilerRule.ON, it => CompilerRule.new(it, 30)),
  new RuleMadeBy(CompilerRule.META(31), CompilerRule.ON, it => CompilerRule.new(it, 31)),
  new RuleMadeBy(CompilerRule.META(32), CompilerRule.ON, it => CompilerRule.new(it, 32)),
  new RuleMadeBy(CompilerRule.META(33), CompilerRule.ON, it => CompilerRule.new(it, 33)),
  new RuleMadeBy(CompilerRule.META(34), CompilerRule.ON, it => CompilerRule.new(it, 34)),
  new RuleMadeBy(CompilerRule.META(35), CompilerRule.ON, it => CompilerRule.new(it, 35)),
  new RuleMadeBy(CompilerRule.META(36), CompilerRule.ON, it => CompilerRule.new(it, 36)),
  new RuleMadeBy(CompilerRule.META(37), CompilerRule.ON, it => CompilerRule.new(it, 37)),
  new RuleMadeBy(CompilerRule.META(38), CompilerRule.ON, it => CompilerRule.new(it, 38)),
  new RuleMadeBy(CompilerRule.META(39), CompilerRule.ON, it => CompilerRule.new(it, 39)),
  new RuleMadeBy(CompilerRule.META(40), CompilerRule.ON, it => CompilerRule.new(it, 40)),
  new RuleMadeBy(CompilerRule.META(41), CompilerRule.ON, it => CompilerRule.new(it, 41)),
  new RuleMadeBy(CompilerRule.META(42), CompilerRule.ON, it => CompilerRule.new(it, 42)),
  new RuleMadeBy(CompilerRule.META(43), CompilerRule.ON, it => CompilerRule.new(it, 43)),
  new RuleMadeBy(CompilerRule.META(44), CompilerRule.ON, it => CompilerRule.new(it, 44)),
  new RuleMadeBy(CompilerRule.META(45), CompilerRule.ON, it => CompilerRule.new(it, 45)),
  new RuleMadeBy(CompilerRule.META(46), CompilerRule.ON, it => CompilerRule.new(it, 46)),
  new RuleMadeBy(CompilerRule.META(47), CompilerRule.ON, it => CompilerRule.new(it, 47)),
  new RuleMadeBy(CompilerRule.META(48), CompilerRule.ON, it => CompilerRule.new(it, 48)),
  new RuleMadeBy(CompilerRule.META(49), CompilerRule.ON, it => CompilerRule.new(it, 49)),
  new RuleMadeBy(CompilerRule.META(50), CompilerRule.ON, it => CompilerRule.new(it, 50)),
  new RuleMadeBy(CompilerRule.META(51), CompilerRule.ON, it => CompilerRule.new(it, 51)),
  new RuleOf<typeof IframeMissingSandbox, Bytes>(IframeMissingSandbox),
  new RuleMadeBy(CompilerRule.META(8), CompilerRule.ON, it => CompilerRule.new(it, 8)),
  new RuleMadeBy(CompilerRule.META(9), CompilerRule.ON, it => CompilerRule.new(it, 9)),
  new RuleMadeBy(CompilerRule.META(10), CompilerRule.ON, it => CompilerRule.new(it, 10)),
  new RuleOf(JsxBooleanValue),
  new RuleOf(JsxChildElementSpacing),
  new RuleOf(JsxClosingBracketLocation),
  new RuleOf(JsxClosingTagLocation),
  new RuleOf(JsxCurlyBracePresence),
  new RuleOf(JsxCurlyNewline),
  new RuleOf(JsxCurlySpacing),
  new RuleOf(JsxEqualsSpacing),
  new RuleOf<typeof JsxFilenameExtension, boolean>(JsxFilenameExtension),
  new RuleOf(JsxFirstPropNewLine),
  new RuleOf<typeof JsxFragments, Names>(JsxFragments),
  new RuleOf<typeof JsxHandlerNames, Pinned<TextSearchCache>, Pinned<JsxHandlerNames>>(JsxHandlerNames, JsxHandlerNames.validate),
  new RuleOf(JsxIndent),
  new RuleOf(JsxIndentProps),
  new RuleOf<typeof JsxKey, Pinned<RulesReactJsxKeyState>>(JsxKey),
  new RuleOf<typeof JsxMaxDepth, Pinned<RulesReactJsxMaxDepthState>>(JsxMaxDepth),
  new RuleOf(JsxMaxPropsPerLine),
  new RuleOf(JsxNewline),
  new RuleOf<typeof JsxNoBind, Pinned<RulesReactJsxNoBindState>>(JsxNoBind),
  new RuleOf(JsxNoCommentTextnodes),
  new RuleOf<typeof JsxNoConstructedContextValues, Pinned<RulesReactJsxNoConstructedContextValuesState>>(JsxNoConstructedContextValues),
  new RuleOf(JsxNoDuplicateProps),
  new RuleOf(JsxNoLeakedRender),
  new RuleOf<typeof JsxNoLiterals, Pinned<RulesReactJsxNoLiteralsState>>(JsxNoLiterals),
  new RuleOf<typeof JsxNoScriptUrl, Lasting<Json[]>>(JsxNoScriptUrl),
  new RuleOf<typeof JsxNoTargetBlank, RulesReactJsxNoTargetBlankState>(JsxNoTargetBlank),
  new RuleOf(JsxNoUndef),
  new RuleOf<typeof JsxNoUselessFragment, RulesReactJsxNoUselessFragmentPragmas>(JsxNoUselessFragment),
  new RuleOf(JsxOneExpressionPerLine),
  new RuleOf(JsxPascalCase),
  new RuleOf(JsxPropsNoMultiSpaces),
  new RuleOf(JsxPropsNoSpreadMulti),
  new RuleOf(JsxPropsNoSpreading),
  new RuleMadeBy<SortDefaultProps<true>, Pinned<Vec<Expr>>>(SortDefaultProps.META(true), SortDefaultProps.ON, it =>
    SortDefaultProps.new<true>(it),
  ),
  new RuleOf<typeof JsxSortProps, true, Pinned<JsxSortProps>>(JsxSortProps),
  new RuleOf(JsxTagSpacing),
  new RuleOf<typeof JsxUsesReact, RulesReactJsxUsesReactPragmas>(JsxUsesReact),
  new RuleOf(JsxUsesVars),
  new RuleOf(JsxWrapMultilines),
  new RuleMadeBy(CompilerRule.META(11), CompilerRule.ON, it => CompilerRule.new(it, 11)),
  new RuleOf(NoAccessStateInSetstate),
  new RuleOf<typeof NoAdjacentInlineElements, Bytes>(NoAdjacentInlineElements),
  new RuleOf<typeof NoArrayIndexKey, Pinned<RulesReactNoArrayIndexKeyState>>(NoArrayIndexKey),
  new RuleOf<typeof NoArrowFunctionLifecycle, boolean>(NoArrowFunctionLifecycle),
  new RuleOfNullable<typeof NoChildrenProp, Bytes | null>(NoChildrenProp),
  new RuleOf(NoCloneElement),
  new RuleOf(NoDanger),
  new RuleOf<typeof NoDangerWithChildren, RulesReactNoDangerWithChildrenState>(NoDangerWithChildren),
  new RuleOf<typeof NoDeprecated, Pinned<RulesReactNoDeprecatedState>>(NoDeprecated),
  new RuleMadeBy(CompilerRule.META(13), CompilerRule.ON, it => CompilerRule.new(it, 13)),
  new RuleMadeBy<NoMethodSetState<0>, Pinned<RulesReactNoDidMountSetStateState>>(NoMethodSetState.META(0), NoMethodSetState.ON, it =>
    NoMethodSetState.new(it, 0),
  ),
  new RuleMadeBy<NoMethodSetState<1>, Pinned<RulesReactNoDidMountSetStateState>>(NoMethodSetState.META(1), NoMethodSetState.ON, it =>
    NoMethodSetState.new(it, 1),
  ),
  new RuleOf<typeof NoDirectMutationState, Pinned<RulesReactNoDirectMutationStateState>>(NoDirectMutationState),
  new RuleOf(NoFindDomNode),
  new RuleOf(NoInvalidHtmlAttribute),
  new RuleOf<typeof NoIsMounted, Pinned<AncestorMemo<true>>>(NoIsMounted),
  new RuleOf<typeof NoMultiComp, Pinned<RulesReactNoMultiCompState>>(NoMultiComp),
  new RuleOfNullable<typeof NoNamespace, Bytes | null>(NoNamespace),
  new RuleOf<typeof NoObjectTypeAsDefaultProp, RulesReactNoObjectTypeAsDefaultPropState>(NoObjectTypeAsDefaultProp),
  new RuleOf(NoReactChildren),
  new RuleOf<typeof NoRedundantShouldComponentUpdate, RulesReactNoRedundantShouldComponentUpdateState>(NoRedundantShouldComponentUpdate),
  new RuleOf<typeof NoRenderReturnValue, RulesReactNoRenderReturnValueState>(NoRenderReturnValue),
  new RuleOf<typeof NoSetState, Pinned<RulesReactNoSetStateState>>(NoSetState),
  new RuleOf<typeof NoStringRefs, Pinned<RulesReactNoStringRefsState>>(NoStringRefs),
  new RuleOf<typeof NoThisInSfc, Pinned<NoThisInSfcState>>(NoThisInSfc),
  new RuleOf<typeof RulesReactNoTyposNoTypos, Pinned<RulesReactNoTyposState>>(RulesReactNoTyposNoTypos),
  new RuleOf(NoUnescapedEntities),
  new RuleOfNullable<typeof NoUnknownProperty, [u64, u64, u64] | null>(NoUnknownProperty),
  new RuleOf<typeof NoUnsafe, Pinned<RulesReactNoUnsafeState>>(NoUnsafe),
  new RuleOf<typeof NoUnstableNestedComponents, Pinned<RulesReactNoUnstableNestedComponentsState>, Pinned<NoUnstableNestedComponents>>(
    NoUnstableNestedComponents,
  ),
  new RuleOf(NoUnusedClassComponentMethods),
  new RuleOf(NoUnusedPropTypes),
  new RuleOf(NoUnusedState),
  new RuleMadeBy<NoMethodSetState<2>, Pinned<RulesReactNoDidMountSetStateState>>(NoMethodSetState.META(2), NoMethodSetState.ON, it =>
    NoMethodSetState.new(it, 2),
  ),
  new RuleOf(OnlyExportComponents),
  new RuleMadeBy<JsxNoNewAsProp<0>, RulesReactPerfJsxNoJsxAsPropState>(JsxNoNewAsProp.META(0), JsxNoNewAsProp.ON, it =>
    JsxNoNewAsProp.new(it, 0),
  ),
  new RuleMadeBy<JsxNoNewAsProp<1>, RulesReactPerfJsxNoJsxAsPropState>(JsxNoNewAsProp.META(1), JsxNoNewAsProp.ON, it =>
    JsxNoNewAsProp.new(it, 1),
  ),
  new RuleMadeBy<JsxNoNewAsProp<2>, RulesReactPerfJsxNoJsxAsPropState>(JsxNoNewAsProp.META(2), JsxNoNewAsProp.ON, it =>
    JsxNoNewAsProp.new(it, 2),
  ),
  new RuleMadeBy<JsxNoNewAsProp<3>, RulesReactPerfJsxNoJsxAsPropState>(JsxNoNewAsProp.META(3), JsxNoNewAsProp.ON, it =>
    JsxNoNewAsProp.new(it, 3),
  ),
  new RuleOf<typeof PreferEs6Class, RulesReactPreferEs6ClassState>(PreferEs6Class),
  new RuleOf(PreferExactProps),
  new RuleOf<typeof PreferFunctionComponent, RulesReactPreferFunctionComponentState>(PreferFunctionComponent),
  new RuleOf(PreferReadOnlyProps),
  new RuleOf(PreferStatelessFunction),
  new RuleMadeBy(CompilerRule.META(14), CompilerRule.ON, it => CompilerRule.new(it, 14)),
  new RuleOf(PropTypes),
  new RuleMadeBy(CompilerRule.META(15), CompilerRule.ON, it => CompilerRule.new(it, 15)),
  new RuleOf<typeof ReactInJsxScope, Pragma>(ReactInJsxScope),
  new RuleMadeBy(CompilerRule.META(16), CompilerRule.ON, it => CompilerRule.new(it, 16)),
  new RuleOf(RequireDefaultProps),
  new RuleOf(RequireOptimization),
  new RuleOf(RequireRenderReturn),
  new RuleMadeBy(CompilerRule.META(17), CompilerRule.ON, it => CompilerRule.new(it, 17)),
  new RuleOf(SelfClosingComp),
  new RuleMadeBy(CompilerRule.META(18), CompilerRule.ON, it => CompilerRule.new(it, 18)),
  new RuleMadeBy(CompilerRule.META(19), CompilerRule.ON, it => CompilerRule.new(it, 19)),
  new RuleOf<typeof SortComp, boolean>(SortComp, SortComp.validate),
  new RuleMadeBy<SortDefaultProps<false>, Pinned<Vec<Expr>>>(SortDefaultProps.META(false), SortDefaultProps.ON, it =>
    SortDefaultProps.new<false>(it),
  ),
  new RuleOfNullable<typeof SortPropTypes, Pinned<HashMap<Name, Stmt, typeof OfNameName>> | null>(SortPropTypes),
  new RuleOf<typeof StateInConstructor, Pinned<StateInConstructorState>>(StateInConstructor),
  new RuleMadeBy(CompilerRule.META(20), CompilerRule.ON, it => CompilerRule.new(it, 20)),
  new RuleOf<typeof StaticPropertyPlacement, RulesReactStaticPropertyPlacementState, Pinned<StaticPropertyPlacement>>(
    StaticPropertyPlacement,
  ),
  new RuleOf<typeof StylePropObject, Pinned<RulesReactStylePropObjectState>>(StylePropObject),
  new RuleMadeBy(CompilerRule.META(21), CompilerRule.ON, it => CompilerRule.new(it, 21)),
  new RuleMadeBy(CompilerRule.META(22), CompilerRule.ON, it => CompilerRule.new(it, 22)),
  new RuleMadeBy(CompilerRule.META(23), CompilerRule.ON, it => CompilerRule.new(it, 23)),
  new RuleMadeBy(CompilerRule.META(24), CompilerRule.ON, it => CompilerRule.new(it, 24)),
  new RuleOfNullable<typeof VoidDomElementsNoChildren, Bytes | null>(VoidDomElementsNoChildren),
  new RuleMadeBy(CompilerRule.META(25), CompilerRule.ON, it => CompilerRule.new(it, 25)),
];

// From src/lint/react/lib.rs:
// The `react`, `react-perf`, `jsx-a11y` and `nextjs` rules, and the React Compiler's rules. With an oxlint config each
// rule is a port of oxlint 1.87's rule of the same name, otherwise of the ESLint plugin's rule: same options, same
// messages, same locations. The `react-perf`, `jsx-a11y` and `nextjs` rules only exist with an oxlint config.
// - https://github.com/oxc-project/oxc (Copyright VoidZero Inc. and contributors, MIT License)
// - https://github.com/jsx-eslint/eslint-plugin-react (Copyright Yannick Croissant, MIT License),
//   https://github.com/cvazac/eslint-plugin-react-perf (Copyright Charles Vazac, MIT License),
//   https://github.com/jsx-eslint/eslint-plugin-jsx-a11y (Copyright Ethan Cohen, MIT License) and
//   https://github.com/vercel/next.js/tree/canary/packages/eslint-plugin-next (Copyright Vercel, Inc., MIT License)
