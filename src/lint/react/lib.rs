//! The `react`, `react-perf`, `jsx-a11y` and `nextjs` rules, and the React Compiler's rules. With an oxlint config each
//! rule is a port of oxlint 1.87's rule of the same name, otherwise of the ESLint plugin's rule: same options, same
//! messages, same locations. The `react-perf` rules only exist with an oxlint config. So do the `jsx-a11y` and
//! `nextjs` rules, except those that are [two ports in one](bun_lint::rule::Meta::oxlint_without_eslint): the rules
//! that `eslint-config-next` turns on. With an ESLint config those are eslint-plugin-jsx-a11y's and
//! @next/eslint-plugin-next's rules.
//! - https://github.com/oxc-project/oxc (Copyright VoidZero Inc. and contributors, MIT License)
//! - https://github.com/jsx-eslint/eslint-plugin-react (Copyright Yannick Croissant, MIT License),
//!   https://github.com/cvazac/eslint-plugin-react-perf (Copyright Charles Vazac, MIT License),
//!   https://github.com/jsx-eslint/eslint-plugin-jsx-a11y (Copyright Ethan Cohen, MIT License) and
//!   https://github.com/vercel/next.js/tree/canary/packages/eslint-plugin-next (Copyright Vercel, Inc., MIT License)
//! - What the rules of those two call: https://github.com/jsx-eslint/jsx-ast-utils (Copyright Ethan Cohen, MIT
//!   License), https://github.com/A11yance/aria-query and https://github.com/A11yance/axobject-query (Copyright
//!   A11yance, Apache License 2.0), https://github.com/tad-lispy/node-damerau-levenshtein (Copyright Tadeusz Łazurski,
//!   BSD 2-Clause License), https://github.com/mrmlnc/fast-glob (Copyright Denis Malinochkin, MIT License) and
//!   https://github.com/micromatch/picomatch, https://github.com/micromatch/braces (Copyright Jon Schlinkert, MIT
//!   License)

#![forbid(unsafe_code)]
#![deny(clippy::iter_over_hash_type)]

mod a11y;
mod a11y_get_element_type;
mod a11y_get_suggestion;
mod a11y_implicit_roles;
mod aria_query_data;
mod aria_query_props;
mod aria_query_roles;
mod fast_glob;
mod jsx;
mod jsx_ast_utils;
mod nextjs;
mod react;
mod util_annotations;
mod util_ast;
mod util_component_util;
mod util_components;
mod util_components_list;
mod util_components_related;
mod util_default_props;
mod util_eslint;
mod util_get_token_before_closing_bracket;
mod util_is_create_context;
mod util_is_create_element;
mod util_is_destructured_from_pragma_import;
mod util_is_first_letter_capitalized;
mod util_jsx;
mod util_lifecycle_methods;
mod util_link_components;
mod util_make_no_method_set_state_rule;
mod util_pragma;
mod util_prop_types;
mod util_prop_types_declaration;
mod util_prop_wrapper;
mod util_props;
mod util_used_prop_types;
mod util_variable;
mod util_version;

bun_lint::rules! {
    jsx_a11y_alt_text::AltText,
    jsx_a11y_anchor_ambiguous_text::AnchorAmbiguousText,
    jsx_a11y_anchor_has_content::AnchorHasContent,
    jsx_a11y_anchor_is_valid::AnchorIsValid,
    jsx_a11y_aria_activedescendant_has_tabindex::AriaActivedescendantHasTabindex,
    jsx_a11y_aria_props::AriaProps,
    jsx_a11y_aria_proptypes::AriaProptypes,
    jsx_a11y_aria_role::AriaRole,
    jsx_a11y_aria_unsupported_elements::AriaUnsupportedElements,
    jsx_a11y_autocomplete_valid::AutocompleteValid,
    jsx_a11y_click_events_have_key_events::ClickEventsHaveKeyEvents,
    jsx_a11y_control_has_associated_label::ControlHasAssociatedLabel,
    jsx_a11y_heading_has_content::HeadingHasContent,
    jsx_a11y_html_has_lang::HtmlHasLang,
    jsx_a11y_iframe_has_title::IframeHasTitle,
    jsx_a11y_img_redundant_alt::ImgRedundantAlt,
    jsx_a11y_interactive_supports_focus::InteractiveSupportsFocus,
    jsx_a11y_label_has_associated_control::LabelHasAssociatedControl,
    jsx_a11y_lang::Lang,
    jsx_a11y_media_has_caption::MediaHasCaption,
    jsx_a11y_mouse_events_have_key_events::MouseEventsHaveKeyEvents,
    jsx_a11y_no_access_key::NoAccessKey,
    jsx_a11y_no_aria_hidden_on_focusable::NoAriaHiddenOnFocusable,
    jsx_a11y_no_autofocus::NoAutofocus,
    jsx_a11y_no_distracting_elements::NoDistractingElements,
    jsx_a11y_no_interactive_element_to_noninteractive_role::NoElementToOtherRole,
    jsx_a11y_no_noninteractive_element_interactions::NoNoninteractiveElementInteractions,
    jsx_a11y_no_noninteractive_element_to_interactive_role::NoElementToOtherRole = jsx_a11y_no_interactive_element_to_noninteractive_role<true>,
    jsx_a11y_no_noninteractive_tabindex::NoNoninteractiveTabindex,
    jsx_a11y_no_redundant_roles::NoRedundantRoles,
    jsx_a11y_no_static_element_interactions::NoStaticElementInteractions,
    jsx_a11y_prefer_tag_over_role::PreferTagOverRole,
    jsx_a11y_role_has_required_aria_props::RoleHasRequiredAriaProps,
    jsx_a11y_role_supports_aria_props::RoleSupportsAriaProps,
    jsx_a11y_scope::Scope,
    jsx_a11y_tabindex_no_positive::TabindexNoPositive,
    nextjs_google_font_display::GoogleFontDisplay,
    nextjs_google_font_preconnect::GoogleFontPreconnect,
    nextjs_inline_script_id::InlineScriptId,
    nextjs_next_script_for_ga::NextScriptForGa,
    nextjs_no_assign_module_variable::NoAssignModuleVariable,
    nextjs_no_async_client_component::NoAsyncClientComponent,
    nextjs_no_before_interactive_script_outside_document::NoBeforeInteractiveScriptOutsideDocument,
    nextjs_no_css_tags::NoCssTags,
    nextjs_no_document_import_in_page::NoDocumentImportInPage,
    nextjs_no_duplicate_head::NoDuplicateHead,
    nextjs_no_head_element::NoHeadElement,
    nextjs_no_head_import_in_document::NoHeadImportInDocument,
    nextjs_no_html_link_for_pages::NoHtmlLinkForPages,
    nextjs_no_img_element::NoImgElement,
    nextjs_no_location_assign_relative_destination::NoLocationAssignRelativeDestination,
    nextjs_no_page_custom_font::NoPageCustomFont,
    nextjs_no_script_component_in_head::NoElementInHead,
    nextjs_no_styled_jsx_in_document::NoStyledJsxInDocument,
    nextjs_no_sync_scripts::NoSyncScripts,
    nextjs_no_title_in_document_head::NoElementInHead = nextjs_no_script_component_in_head<true>,
    nextjs_no_typos::NoTypos,
    nextjs_no_unwanted_polyfillio::NoUnwantedPolyfillio,
    react_boolean_prop_naming::BooleanPropNaming,
    react_button_has_type::ButtonHasType,
    react_capitalized_calls::CompilerRule,
    react_checked_requires_onchange_or_readonly::CheckedRequiresOnchangeOrReadonly,
    react_default_props_match_prop_types::DefaultPropsMatchPropTypes,
    react_destructuring_assignment::DestructuringAssignment,
    react_display_name::DisplayName,
    react_error_boundaries::CompilerRule = react_capitalized_calls<2>,
    react_exhaustive_effect_dependencies::CompilerRule = react_capitalized_calls<3>,
    react_forbid_component_props::ForbidComponentProps,
    react_forbid_dom_props::ForbidDomProps,
    react_forbid_elements::ForbidElements,
    react_forbid_foreign_prop_types::ForbidForeignPropTypes,
    react_forbid_prop_types::ForbidPropTypes,
    react_forward_ref_uses_ref::ForwardRefUsesRef,
    react_function_component_definition::FunctionComponentDefinition,
    react_globals::CompilerRule = react_capitalized_calls<6>,
    react_hook_use_state::HookUseState,
    react_hooks::CompilerRule = react_capitalized_calls<7>,
    react_hooks_capitalized_calls::CompilerRule = react_capitalized_calls<26>,
    react_hooks_component_hook_factories::ComponentHookFactories,
    react_hooks_config::CompilerRule = react_capitalized_calls<27>,
    react_hooks_error_boundaries::CompilerRule = react_capitalized_calls<28>,
    react_hooks_exhaustive_effect_dependencies::CompilerRule = react_capitalized_calls<29>,
    react_hooks_fbt::CompilerRule = react_capitalized_calls<30>,
    react_hooks_gating::CompilerRule = react_capitalized_calls<31>,
    react_hooks_globals::CompilerRule = react_capitalized_calls<32>,
    react_hooks_hooks::CompilerRule = react_capitalized_calls<33>,
    react_hooks_immutability::CompilerRule = react_capitalized_calls<34>,
    react_hooks_incompatible_library::CompilerRule = react_capitalized_calls<35>,
    react_hooks_invariant::CompilerRule = react_capitalized_calls<36>,
    react_hooks_memo_dependencies::CompilerRule = react_capitalized_calls<37>,
    react_hooks_memoized_effect_dependencies::CompilerRule = react_capitalized_calls<38>,
    react_hooks_no_deriving_state_in_effects::CompilerRule = react_capitalized_calls<39>,
    react_hooks_preserve_manual_memoization::CompilerRule = react_capitalized_calls<40>,
    react_hooks_purity::CompilerRule = react_capitalized_calls<41>,
    react_hooks_refs::CompilerRule = react_capitalized_calls<42>,
    react_hooks_rule_suppression::CompilerRule = react_capitalized_calls<43>,
    react_hooks_set_state_in_effect::CompilerRule = react_capitalized_calls<44>,
    react_hooks_set_state_in_render::CompilerRule = react_capitalized_calls<45>,
    react_hooks_static_components::CompilerRule = react_capitalized_calls<46>,
    react_hooks_syntax::CompilerRule = react_capitalized_calls<47>,
    react_hooks_todo::CompilerRule = react_capitalized_calls<48>,
    react_hooks_unsupported_syntax::CompilerRule = react_capitalized_calls<49>,
    react_hooks_use_memo::CompilerRule = react_capitalized_calls<50>,
    react_hooks_void_use_memo::CompilerRule = react_capitalized_calls<51>,
    react_iframe_missing_sandbox::IframeMissingSandbox,
    react_immutability::CompilerRule = react_capitalized_calls<8>,
    react_incompatible_library::CompilerRule = react_capitalized_calls<9>,
    react_invariant::CompilerRule = react_capitalized_calls<10>,
    react_jsx_boolean_value::JsxBooleanValue,
    react_jsx_child_element_spacing::JsxChildElementSpacing,
    react_jsx_closing_bracket_location::JsxClosingBracketLocation,
    react_jsx_closing_tag_location::JsxClosingTagLocation,
    react_jsx_curly_brace_presence::JsxCurlyBracePresence,
    react_jsx_curly_newline::JsxCurlyNewline,
    react_jsx_curly_spacing::JsxCurlySpacing,
    react_jsx_equals_spacing::JsxEqualsSpacing,
    react_jsx_filename_extension::JsxFilenameExtension,
    react_jsx_first_prop_new_line::JsxFirstPropNewLine,
    react_jsx_fragments::JsxFragments,
    react_jsx_handler_names::JsxHandlerNames,
    react_jsx_indent::JsxIndent,
    react_jsx_indent_props::JsxIndentProps,
    react_jsx_key::JsxKey,
    react_jsx_max_depth::JsxMaxDepth,
    react_jsx_max_props_per_line::JsxMaxPropsPerLine,
    react_jsx_newline::JsxNewline,
    react_jsx_no_bind::JsxNoBind,
    react_jsx_no_comment_textnodes::JsxNoCommentTextnodes,
    react_jsx_no_constructed_context_values::JsxNoConstructedContextValues,
    react_jsx_no_duplicate_props::JsxNoDuplicateProps,
    react_jsx_no_leaked_render::JsxNoLeakedRender,
    react_jsx_no_literals::JsxNoLiterals,
    react_jsx_no_script_url::JsxNoScriptUrl,
    react_jsx_no_target_blank::JsxNoTargetBlank,
    react_jsx_no_undef::JsxNoUndef,
    react_jsx_no_useless_fragment::JsxNoUselessFragment,
    react_jsx_one_expression_per_line::JsxOneExpressionPerLine,
    react_jsx_pascal_case::JsxPascalCase,
    react_jsx_props_no_multi_spaces::JsxPropsNoMultiSpaces,
    react_jsx_props_no_spread_multi::JsxPropsNoSpreadMulti,
    react_jsx_props_no_spreading::JsxPropsNoSpreading,
    react_jsx_sort_default_props::SortDefaultProps = react_sort_default_props<true>,
    react_jsx_sort_props::JsxSortProps,
    react_jsx_tag_spacing::JsxTagSpacing,
    react_jsx_uses_react::JsxUsesReact,
    react_jsx_uses_vars::JsxUsesVars,
    react_jsx_wrap_multilines::JsxWrapMultilines,
    react_memo_dependencies::CompilerRule = react_capitalized_calls<11>,
    react_no_access_state_in_setstate::NoAccessStateInSetstate,
    react_no_adjacent_inline_elements::NoAdjacentInlineElements,
    react_no_array_index_key::NoArrayIndexKey,
    react_no_arrow_function_lifecycle::NoArrowFunctionLifecycle,
    react_no_children_prop::NoChildrenProp,
    react_no_clone_element::NoCloneElement,
    react_no_danger::NoDanger,
    react_no_danger_with_children::NoDangerWithChildren,
    react_no_deprecated::NoDeprecated,
    react_no_deriving_state_in_effects::CompilerRule = react_capitalized_calls<13>,
    react_no_did_mount_set_state::NoMethodSetState,
    react_no_did_update_set_state::NoMethodSetState = react_no_did_mount_set_state<1>,
    react_no_direct_mutation_state::NoDirectMutationState,
    react_no_find_dom_node::NoFindDomNode,
    react_no_invalid_html_attribute::NoInvalidHtmlAttribute,
    react_no_is_mounted::NoIsMounted,
    react_no_multi_comp::NoMultiComp,
    react_no_namespace::NoNamespace,
    react_no_object_type_as_default_prop::NoObjectTypeAsDefaultProp,
    react_no_react_children::NoReactChildren,
    react_no_redundant_should_component_update::NoRedundantShouldComponentUpdate,
    react_no_render_return_value::NoRenderReturnValue,
    react_no_set_state::NoSetState,
    react_no_string_refs::NoStringRefs,
    react_no_this_in_sfc::NoThisInSfc,
    react_no_typos::NoTypos,
    react_no_unescaped_entities::NoUnescapedEntities,
    react_no_unknown_property::NoUnknownProperty,
    react_no_unsafe::NoUnsafe,
    react_no_unstable_nested_components::NoUnstableNestedComponents,
    react_no_unused_class_component_methods::NoUnusedClassComponentMethods,
    react_no_unused_prop_types::NoUnusedPropTypes,
    react_no_unused_state::NoUnusedState,
    react_no_will_update_set_state::NoMethodSetState = react_no_did_mount_set_state<2>,
    react_only_export_components::OnlyExportComponents,
    react_perf_jsx_no_jsx_as_prop::JsxNoNewAsProp,
    react_perf_jsx_no_new_array_as_prop::JsxNoNewAsProp = react_perf_jsx_no_jsx_as_prop<1>,
    react_perf_jsx_no_new_function_as_prop::JsxNoNewAsProp = react_perf_jsx_no_jsx_as_prop<2>,
    react_perf_jsx_no_new_object_as_prop::JsxNoNewAsProp = react_perf_jsx_no_jsx_as_prop<3>,
    react_prefer_es6_class::PreferEs6Class,
    react_prefer_exact_props::PreferExactProps,
    react_prefer_function_component::PreferFunctionComponent,
    react_prefer_read_only_props::PreferReadOnlyProps,
    react_prefer_stateless_function::PreferStatelessFunction,
    react_preserve_manual_memoization::CompilerRule = react_capitalized_calls<14>,
    react_prop_types::PropTypes,
    react_purity::CompilerRule = react_capitalized_calls<15>,
    react_react_in_jsx_scope::ReactInJsxScope,
    react_refs::CompilerRule = react_capitalized_calls<16>,
    react_require_default_props::RequireDefaultProps,
    react_require_optimization::RequireOptimization,
    react_require_render_return::RequireRenderReturn,
    react_rule_suppression::CompilerRule = react_capitalized_calls<17>,
    react_self_closing_comp::SelfClosingComp,
    react_set_state_in_effect::CompilerRule = react_capitalized_calls<18>,
    react_set_state_in_render::CompilerRule = react_capitalized_calls<19>,
    react_sort_comp::SortComp,
    react_sort_default_props::SortDefaultProps,
    react_sort_prop_types::SortPropTypes,
    react_state_in_constructor::StateInConstructor,
    react_static_components::CompilerRule = react_capitalized_calls<20>,
    react_static_property_placement::StaticPropertyPlacement,
    react_style_prop_object::StylePropObject,
    react_syntax::CompilerRule = react_capitalized_calls<21>,
    react_todo::CompilerRule = react_capitalized_calls<22>,
    react_unsupported_syntax::CompilerRule = react_capitalized_calls<23>,
    react_use_memo::CompilerRule = react_capitalized_calls<24>,
    react_void_dom_elements_no_children::VoidDomElementsNoChildren,
    react_void_use_memo::CompilerRule = react_capitalized_calls<25>,
}
