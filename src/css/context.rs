use crate::css_parser as css;

use css::css_rules::media::MediaRule;

use css::css_properties::custom::{
    ColorFallbacks, CustomProperty, CustomPropertyName, LightDarkColors, TokenList,
    UnparsedProperty,
};
use css::css_properties::longhands::Longhands;
use css::css_values::color::ColorFallbackKind;
use css::media_query::{MediaCondition, MediaFeature, MediaFeatureId, MediaList, MediaQuery};

use bun_alloc::{Arena as Bump, ArenaPtr};
use bun_collections::ArrayHashMap;

/// The declarations of a rule that is generated next to the style rule in hand.
#[derive(Default)]
pub struct StagedDeclarations<'bump> {
    declarations: Vec<css::Property<'bump>>,
    important_declarations: Vec<css::Property<'bump>>,
}

impl<'bump> StagedDeclarations<'bump> {
    fn list(&mut self, important: bool) -> &mut Vec<css::Property<'bump>> {
        if important {
            &mut self.important_declarations
        } else {
            &mut self.declarations
        }
    }

    fn is_empty(&self) -> bool {
        self.declarations.is_empty() && self.important_declarations.is_empty()
    }

    fn clear(&mut self) {
        self.declarations.clear();
        self.important_declarations.clear();
    }

    pub(crate) fn append(&mut self, other: &mut Self) {
        self.declarations.append(&mut other.declarations);
        self.important_declarations
            .append(&mut other.important_declarations);
    }
}

pub struct SupportsEntry<'bump> {
    pub(crate) condition: css::SupportsCondition<'bump>,
    pub(crate) declarations: StagedDeclarations<'bump>,
}

// No explicit deinit — all fields own their storage and drop automatically.

#[derive(Copy, Clone, PartialEq, Eq)]
pub enum DeclarationContext {
    None,
    StyleRule,
    StyleAttribute,
}

pub struct PropertyHandlerContext<'a, 'bump> {
    /// The parser arena that owns the AST being minified.
    pub(crate) arena: &'bump Bump,
    pub(crate) targets: css::targets::Targets,
    pub(crate) is_important: bool,
    pub(crate) supports: Vec<SupportsEntry<'bump>>,
    /// By importance, then by the index of the declaration in the block being minified.
    color_fallbacks: [Vec<ColorFallbacks<'bump>>; 2],
    /// Whether a target cannot parse `lab()`, `oklab()` or `color()`. Only then are the colors of
    /// a custom property lowered. `compat::Feature::P3Colors` lists Safari alone, so it would
    /// lower `color(display-p3 ..)` under the default targets, which all parse it.
    pub(crate) lowers_custom_colors: bool,
    pub(crate) ltr: StagedDeclarations<'bump>,
    pub(crate) rtl: StagedDeclarations<'bump>,
    pub(crate) dark: StagedDeclarations<'bump>,
    pub(crate) context: DeclarationContext,
    pub(crate) unused_symbols: &'a ArrayHashMap<Box<[u8]>, ()>,
}

impl<'a, 'bump> PropertyHandlerContext<'a, 'bump> {
    pub(crate) fn new(
        arena: &'bump Bump,
        targets: &css::targets::Targets,
        unused_symbols: &'a ArrayHashMap<Box<[u8]>, ()>,
    ) -> Self {
        PropertyHandlerContext {
            arena,
            targets: *targets,
            is_important: false,
            supports: Vec::new(),
            color_fallbacks: Default::default(),
            lowers_custom_colors: [
                css::compat::Feature::LabColors,
                css::compat::Feature::OklabColors,
                css::compat::Feature::ColorFunction,
            ]
            .into_iter()
            .any(|feature| !targets.is_compatible(feature)),
            ltr: StagedDeclarations::default(),
            rtl: StagedDeclarations::default(),
            dark: StagedDeclarations::default(),
            context: DeclarationContext::None,
            unused_symbols,
        }
    }

    pub(crate) fn child(&self, context: DeclarationContext) -> Self {
        PropertyHandlerContext {
            arena: self.arena,
            targets: self.targets,
            is_important: false,
            supports: Vec::new(),
            color_fallbacks: Default::default(),
            lowers_custom_colors: self.lowers_custom_colors,
            ltr: StagedDeclarations::default(),
            rtl: StagedDeclarations::default(),
            dark: StagedDeclarations::default(),
            context,
            unused_symbols: self.unused_symbols,
        }
    }

    pub(crate) fn add_dark_rule(&mut self, property: css::Property<'bump>) {
        self.dark.list(self.is_important).push(property);
    }

    pub(crate) fn add_logical_rule(
        &mut self,
        ltr: css::Property<'bump>,
        rtl: css::Property<'bump>,
    ) {
        self.ltr.list(self.is_important).push(ltr);
        self.rtl.list(self.is_important).push(rtl);
    }

    /// Whether `get_supports_rules` or `get_additional_rules` would build a rule.
    pub(crate) fn has_staged_rules(&self) -> bool {
        !(self.supports.is_empty()
            && self.ltr.is_empty()
            && self.rtl.is_empty()
            && self.dark.is_empty())
    }

    pub(crate) fn should_compile_logical(&self, feature: css::compat::Feature) -> bool {
        // Don't convert logical properties in style attributes because
        // our fallbacks rely on extra rules to define --ltr and --rtl.
        if self.context == DeclarationContext::StyleAttribute {
            return false;
        }

        self.targets.should_compile_logical(feature)
    }
}

// ─── heavy rule-building helpers ──────────────────────────────────────────

impl<'a, 'bump> PropertyHandlerContext<'a, 'bump> {
    /// Clone a std-Vec property list into a bump-allocated `DeclarationList`.
    #[inline]
    fn clone_decls(&self, list: &[css::Property<'bump>]) -> css::DeclarationList<'bump> {
        let bump = self.arena;
        bun_alloc::vec_from_iter_in(list.iter().map(|p| p.deep_clone(bump)), bump)
    }

    /// A style rule for the staged declarations, or with no selectors a nested declarations rule.
    fn staged_rule<T>(
        &self,
        selectors: Option<css::SelectorList<'bump>>,
        staged: &StagedDeclarations<'bump>,
        loc: css::Location,
    ) -> css::CssRule<'bump, T> {
        let declarations = css::DeclarationBlock {
            declarations: self.clone_decls(&staged.declarations),
            important_declarations: self.clone_decls(&staged.important_declarations),
        };
        match selectors {
            Some(selectors) => css::CssRule::Style(css::StyleRule {
                selectors,
                vendor_prefix: css::VendorPrefix::NONE,
                declarations,
                rules: css::CssRuleList::default(),
                loc,
            }),
            None => {
                css::CssRule::NestedDeclarations(css::NestedDeclarationsRule { declarations, loc })
            }
        }
    }

    pub(crate) fn get_supports_rules<T>(
        &self,
        selectors: Option<&css::SelectorList<'bump>>,
        loc: css::Location,
    ) -> Vec<css::CssRule<'bump, T>> {
        let mut dest: Vec<css::CssRule<T>> = Vec::with_capacity(self.supports.len());

        for entry in &self.supports {
            dest.push(css::CssRule::Supports(css::SupportsRule {
                condition: entry.condition.deep_clone(self.arena),
                rules: css::CssRuleList {
                    v: vec![self.staged_rule(
                        selectors.map(|list| list.deep_clone()),
                        &entry.declarations,
                        loc,
                    )],
                },
                loc,
            }));
        }

        dest
    }

    pub(crate) fn get_additional_rules<T>(
        &self,
        selectors: &css::SelectorList<'bump>,
        loc: css::Location,
    ) -> Vec<css::CssRule<'bump, T>> {
        // TODO: :dir/:lang raises the specificity of the selector. Use :where to lower it?
        let mut dest: Vec<css::CssRule<T>> = Vec::new();
        self.get_logical_rules(selectors, loc, &mut dest);
        self.get_dark_rule(Some(selectors), loc, &mut dest);
        dest
    }

    /// The `:dir(ltr)` and `:dir(rtl)` rules for the staged logical properties.
    pub(crate) fn get_logical_rules<T>(
        &self,
        selectors: &css::SelectorList<'bump>,
        loc: css::Location,
        dest: &mut Vec<css::CssRule<'bump, T>>,
    ) {
        if !self.ltr.is_empty() {
            self.get_additional_rules_helper(
                css::selector::parser::Direction::Ltr,
                &self.ltr,
                selectors,
                loc,
                dest,
            );
        }

        if !self.rtl.is_empty() {
            self.get_additional_rules_helper(
                css::selector::parser::Direction::Rtl,
                &self.rtl,
                selectors,
                loc,
                dest,
            );
        }
    }

    /// The `prefers-color-scheme: dark` rule for the staged `color-scheme` variables.
    pub(crate) fn get_dark_rule<T>(
        &self,
        selectors: Option<&css::SelectorList<'bump>>,
        loc: css::Location,
        dest: &mut Vec<css::CssRule<'bump, T>>,
    ) {
        if !self.dark.is_empty() {
            dest.push(css::CssRule::Media(MediaRule {
                query: MediaList {
                    media_queries: {
                        // Arena-backed to match `MediaList.media_queries: Vec<_, ArenaPtr>`.
                        let mut list: Vec<MediaQuery, ArenaPtr> =
                            Vec::with_capacity_in(1, ArenaPtr::new(self.arena));

                        list.push(MediaQuery {
                            qualifier: None,
                            media_type: css::media_query::MediaType::All,
                            condition: Some(MediaCondition::Feature(Box::new_in(
                                MediaFeature::Plain {
                                    name: css::media_query::MediaFeatureName::Standard(
                                        MediaFeatureId::PrefersColorScheme,
                                    ),
                                    value: css::media_query::MediaFeatureValue::Ident(css::Ident {
                                        v: b"dark",
                                    }),
                                },
                                ArenaPtr::new(self.arena),
                            ))),
                        });

                        list
                    },
                },
                rules: css::CssRuleList {
                    v: vec![self.staged_rule(
                        selectors.map(|list| list.deep_clone()),
                        &self.dark,
                        loc,
                    )],
                },
                loc,
            }));
        }
    }

    fn get_additional_rules_helper<T>(
        &self,
        dir: css::selector::parser::Direction,
        decls: &StagedDeclarations<'bump>,
        selectors: &css::SelectorList<'bump>,
        loc: css::Location,
        dest: &mut Vec<css::CssRule<'bump, T>>,
    ) {
        let mut selectors = selectors.deep_clone();
        for selector in selectors.v.slice_mut() {
            selector.append(
                if self
                    .targets
                    .is_compatible(css::compat::Feature::DirSelector)
                {
                    css::Component::NonTsPseudoClass(css::PseudoClass::Dir { direction: dir })
                } else {
                    css::selector::downlevel_dir(dir, &self.targets)
                },
            );
        }

        dest.push(self.staged_rule(Some(selectors), decls, loc));
    }
}

impl PropertyHandlerContext<'_, '_> {
    pub(crate) fn reset(&mut self) {
        // Per-element `deinit()` calls dropped — Vec::clear drops each element,
        // and SupportsEntry / Property own their resources via Drop.
        self.supports.clear();
        self.ltr.clear();
        self.rtl.clear();
        self.dark.clear();
    }
}

impl<'a, 'bump> PropertyHandlerContext<'a, 'bump> {
    /// `index` is where `unparsed` goes in the list of declarations.
    pub(crate) fn add_unparsed_fallbacks(
        &mut self,
        bump: &'bump bun_alloc::Arena,
        unparsed: &mut UnparsedProperty<'bump>,
        index: usize,
    ) {
        self.add_token_list_fallbacks(bump, &mut unparsed.value, index, LightDarkColors::Lowered);
    }

    /// `index` is where the custom property with `value` goes in the list of declarations.
    pub(crate) fn add_custom_property_fallbacks(
        &mut self,
        value: &mut TokenList<'bump>,
        index: usize,
    ) {
        let light_dark = LightDarkColors::of_custom_property(&self.targets);
        self.add_token_list_fallbacks(self.arena, value, index, light_dark);
    }

    fn add_token_list_fallbacks(
        &mut self,
        bump: &'bump bun_alloc::Arena,
        value: &mut TokenList<'bump>,
        index: usize,
        light_dark: LightDarkColors,
    ) {
        if self.context != DeclarationContext::StyleRule
            && self.context != DeclarationContext::StyleAttribute
        {
            return;
        }

        let fallbacks = value.get_fallbacks(bump, &self.targets, light_dark);
        if self.context == DeclarationContext::StyleRule && fallbacks.iter().any(Option::is_some) {
            let list = &mut self.color_fallbacks[usize::from(self.is_important)];
            list.resize_with(list.len().max(index + 1), Default::default);
            list[index] = fallbacks;
        }
    }

    /// The declaration meant for index `from` replaces the earlier one at `to`.
    pub(crate) fn move_unparsed_fallbacks(&mut self, from: usize, to: usize) {
        let list = &mut self.color_fallbacks[usize::from(self.is_important)];
        let moved = list.get_mut(from).map(core::mem::take);
        if let Some(replaced) = list.get_mut(to) {
            *replaced = moved.unwrap_or_default();
        }
    }

    /// The `:dir()` rules print after the rule, so they would beat the `all` that resets them.
    pub(crate) fn remove_logical_rules(&mut self) {
        // No context: a merged rule, minified again while the next rule's `:dir()` rules are staged.
        if self.context == DeclarationContext::StyleRule {
            self.ltr.list(self.is_important).clear();
            self.rtl.list(self.is_important).clear();
        }
    }

    /// The `@supports` rules print after the rule, so they repeat what overrides a part of them.
    pub(crate) fn stage_supports_rules(&mut self, block: &css::DeclarationBlock<'bump>) {
        if self.color_fallbacks.iter().all(Vec::is_empty) {
            return;
        }
        let mut color_fallbacks = core::mem::take(&mut self.color_fallbacks);
        let lists = [&block.declarations, &block.important_declarations];

        for (list, fallbacks) in lists.into_iter().zip(&mut color_fallbacks) {
            if fallbacks.is_empty() {
                continue;
            }
            let mut overridden = Longhands::default();
            // `all` does not reset a custom property. Only a later declaration of its name does.
            let mut overridden_custom = ArrayHashMap::<&[u8], ()>::new();
            for (index, declaration) in list.iter().enumerate().rev() {
                let is_overridden = match declaration {
                    css::Property::Custom(CustomProperty {
                        name: CustomPropertyName::Custom(name),
                        ..
                    }) if self.lowers_custom_colors => {
                        overridden_custom.insert(name.v, ()).is_some()
                    }
                    _ => overridden.contains(Longhands::of(declaration.property_id())),
                };
                if is_overridden && let Some(fallbacks) = fallbacks.get_mut(index) {
                    *fallbacks = Default::default();
                }
                overridden.insert(Longhands::always_set_by(declaration));
            }
        }

        for (level, kind) in [ColorFallbackKind::P3, ColorFallbackKind::LAB]
            .into_iter()
            .enumerate()
        {
            let [declarations, important_declarations] = [0, 1].map(|importance| {
                self.supports_declarations(lists[importance], &color_fallbacks[importance], level)
            });
            let declarations = StagedDeclarations {
                declarations,
                important_declarations,
            };
            if !declarations.is_empty() {
                self.supports.push(SupportsEntry {
                    condition: kind.supports_condition(),
                    declarations,
                });
            }
        }
    }

    fn supports_declarations(
        &self,
        list: &[css::Property<'bump>],
        fallbacks: &[ColorFallbacks<'bump>],
        level: usize,
    ) -> Vec<css::Property<'bump>> {
        use crate::generics::DeepClone as _;

        let mut staged = Vec::new();
        let mut staged_longhands = Longhands::default();
        for (index, declaration) in list.iter().enumerate() {
            let property_id = declaration.property_id();
            let longhands = Longhands::of(property_id).in_any_writing_mode();
            let fallbacks = fallbacks.get(index).map_or(&[][..], |all| &all[..=level]);
            if !matches!(fallbacks.last(), Some(Some(_))) && !staged_longhands.intersects(longhands)
            {
                continue;
            }

            staged_longhands.insert(longhands);
            // No browser has `lab()` without P3.
            staged.push(
                match (fallbacks.iter().flatten().next_back(), declaration) {
                    (Some(value), css::Property::Custom(custom)) => {
                        css::Property::Custom(CustomProperty {
                            name: custom.name,
                            value: value.deep_clone(self.arena),
                        })
                    }
                    (Some(value), _) => css::Property::Unparsed(UnparsedProperty {
                        property_id,
                        value: value.deep_clone(self.arena),
                    }),
                    (None, _) => declaration.deep_clone(self.arena),
                },
            );
        }
        staged
    }
}
