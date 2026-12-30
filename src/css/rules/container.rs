use crate as css;
use crate::css_rules::{CssRuleList, Location, StyleContext};
use crate::css_values::ident::{CustomIdent, CustomIdentFns};
use crate::media_query::{
    self, MediaFeatureType, Operator, QueryCondition, QueryFeature, ToCss, negation_to_css,
    operation_to_css,
};
use crate::properties::Property;
use crate::properties::custom::{CustomProperty, CustomPropertyName, LightDarkColors};
use crate::{PrintErr, Printer};

/// A [`<container-name>`](https://drafts.csswg.org/css-contain-3/#typedef-container-name).
pub struct ContainerName<'bump> {
    pub(crate) v: CustomIdent<'bump>,
}

impl ContainerName<'_> {
    pub fn to_css(&self, dest: &mut Printer) -> core::result::Result<(), PrintErr> {
        // Global in a CSS module, like the name in `container` and `container-name`.
        CustomIdentFns::to_css_with_options(&self.v, dest, false)
    }
}

impl ContainerName<'_> {
    #[inline]
    pub(crate) fn deep_clone(&self, bump: &bun_alloc::Arena) -> Self {
        Self {
            v: self.v.deep_clone(bump),
        }
    }
}

// ─── ContainerName parse ──────────────────────────────────────────────────
impl<'bump> ContainerName<'bump> {
    pub fn parse(input: &mut css::Parser<'_, 'bump>) -> css::Result<'bump, ContainerName<'bump>> {
        use bun_core::strings;
        let ident = CustomIdentFns::parse(input)?;

        let v = ident.v;
        // todo_stuff.match_ignore_ascii_case;
        if strings::eql_any_case_insensitive_ascii(v, &[b"none", b"and", b"not", b"or"]) {
            return Err(input.new_unexpected_token_error(css::Token::Ident(v)));
        }

        Ok(ContainerName { v: ident })
    }
}

pub(crate) type ContainerSizeFeature<'bump> = QueryFeature<'bump, ContainerSizeFeatureId>;

#[derive(Clone, Copy, PartialEq, Eq, css::DefineEnumProperty)]
pub enum ContainerSizeFeatureId {
    /// The [width](https://w3c.github.io/csswg-drafts/css-contain-3/#width) size container feature.
    Width,
    /// The [height](https://w3c.github.io/csswg-drafts/css-contain-3/#height) size container feature.
    Height,
    /// The [inline-size](https://w3c.github.io/csswg-drafts/css-contain-3/#inline-size) size container feature.
    InlineSize,
    /// The [block-size](https://w3c.github.io/csswg-drafts/css-contain-3/#block-size) size container feature.
    BlockSize,
    /// The [aspect-ratio](https://w3c.github.io/csswg-drafts/css-contain-3/#aspect-ratio) size container feature.
    AspectRatio,
    /// The [orientation](https://w3c.github.io/csswg-drafts/css-contain-3/#orientation) size container feature.
    Orientation,
}

// `QueryFeature<FeatureId>` requires `FeatureId: FeatureIdTrait` at the type
// level, so this impl must be present for `ContainerSizeFeature` to resolve.
// `to_css`/`from_str` delegate to `enum_property_util` (driven by the
// `EnumProperty` derive).
impl crate::media_query::FeatureIdTrait for ContainerSizeFeatureId {
    fn value_type(&self) -> MediaFeatureType {
        match self {
            Self::Width => MediaFeatureType::Length,
            Self::Height => MediaFeatureType::Length,
            Self::InlineSize => MediaFeatureType::Length,
            Self::BlockSize => MediaFeatureType::Length,
            Self::AspectRatio => MediaFeatureType::Ratio,
            Self::Orientation => MediaFeatureType::Ident,
        }
    }

    fn to_css(&self, dest: &mut Printer) -> core::result::Result<(), PrintErr> {
        css::enum_property_util::to_css(self, dest)
    }

    fn from_str(s: &[u8]) -> Option<Self> {
        <Self as css::EnumProperty>::from_ascii_case_insensitive(s)
    }
}

/// Represents a style query within a container condition.
pub enum StyleQuery<'bump> {
    /// A style feature, implicitly parenthesized.
    Feature(Box<Property<'bump>>),

    /// A negation of a condition.
    Not(Box<StyleQuery<'bump>>),

    /// A set of joint operations.
    Operation {
        /// The operator for the conditions.
        operator: Operator,
        /// The conditions for the operator.
        // PERF: could use bun_alloc::ArenaVec<'bump, _> instead of global Vec — profile if hot.
        conditions: Vec<StyleQuery<'bump>>,
    },
}

impl ToCss for StyleQuery<'_> {
    fn to_css(&self, dest: &mut Printer) -> core::result::Result<(), PrintErr> {
        match self {
            Self::Feature(feature) => feature.to_css(dest, false),
            Self::Not(condition) => negation_to_css(&**condition, dest),
            Self::Operation {
                operator,
                conditions,
            } => operation_to_css(*operator, conditions, dest),
        }
    }
}

impl<'bump> QueryCondition<'bump> for StyleQuery<'bump> {
    fn parse_feature(input: &mut css::Parser<'_, 'bump>) -> css::Result<'bump, Self> {
        let property_id = crate::properties::PropertyId::parse(input)?;
        input.expect_colon()?;
        input.skip_whitespace();
        let opts = css::ParserOptions::default(None);
        let feature = StyleQuery::Feature(Box::new(Property::parse(property_id, input, &opts)?));
        let _ = input.try_parse(css::css_parser::parse_important);
        Ok(feature)
    }
    fn create_negation(condition: Box<Self>) -> Self {
        StyleQuery::Not(condition)
    }
    fn create_operation(operator: Operator, conditions: Vec<Self>) -> Self {
        StyleQuery::Operation {
            operator,
            conditions,
        }
    }
    fn parse_style_query(input: &mut css::Parser<'_, 'bump>) -> css::Result<'bump, Self> {
        Err(input.new_error_for_next_token())
    }
    fn needs_parens(&self, parent_operator: Option<Operator>, _targets: &css::Targets) -> bool {
        match self {
            StyleQuery::Not(_) => true,
            StyleQuery::Operation { operator, .. } => Some(*operator) != parent_operator,
            StyleQuery::Feature(_) => true,
        }
    }
}

impl<'bump> StyleQuery<'bump> {
    fn deep_clone(&self, bump: &'bump bun_alloc::Arena) -> Self {
        match self {
            Self::Feature(p) => Self::Feature(Box::new(p.deep_clone(bump))),
            Self::Not(c) => Self::Not(Box::new(c.deep_clone(bump))),
            Self::Operation {
                operator,
                conditions,
            } => Self::Operation {
                operator: *operator,
                conditions: conditions.iter().map(|c| c.deep_clone(bump)).collect(),
            },
        }
    }
}

impl<'bump> StyleQuery<'bump> {
    fn add_lowered_custom_colors(&mut self, bump: &'bump bun_alloc::Arena, targets: &css::Targets) {
        let widest = match self {
            Self::Feature(feature) => Self::widest_fallback(feature, bump, targets),
            Self::Not(condition) => return condition.add_lowered_custom_colors(bump, targets),
            Self::Operation {
                operator,
                conditions,
            } => {
                let mut added = Vec::new();
                for condition in conditions.iter_mut() {
                    match condition {
                        Self::Feature(feature) if *operator == Operator::Or => {
                            added.extend(Self::widest_fallback(feature, bump, targets));
                        }
                        _ => condition.add_lowered_custom_colors(bump, targets),
                    }
                }
                if added.is_empty() {
                    return;
                }
                // Output that is minified again has the added features. A browser compares the
                // text, and so does this: printing rounded the colors of those features.
                let mut printed = bun_collections::StringSet::new();
                for condition in conditions.iter() {
                    if let Self::Feature(feature) = condition
                        && let Property::Custom(custom) = &**feature
                        && let Some(text) = Self::print(custom, bump)
                    {
                        printed.insert(&text);
                    }
                }
                for widest in added {
                    // A value with a `url()` does not print here. It is not compared, so its
                    // feature is also added to output that is minified again.
                    if let Some(text) = Self::print(&widest, bump) {
                        if printed.contains(&text) {
                            continue;
                        }
                        printed.insert(&text);
                    }
                    conditions.push(Self::Feature(Box::new(Property::Custom(widest))));
                }
                return;
            }
        };
        if let Some(widest) = widest {
            let or = |conditions| Self::Operation {
                operator: Operator::Or,
                conditions,
            };
            let written = core::mem::replace(self, or(Vec::new()));
            let widest = Self::Feature(Box::new(Property::Custom(widest)));
            *self = or(vec![written, widest]);
        }
    }

    fn widest_fallback(
        feature: &Property<'bump>,
        bump: &'bump bun_alloc::Arena,
        targets: &css::Targets,
    ) -> Option<CustomProperty<'bump>> {
        let Property::Custom(CustomProperty {
            name: name @ CustomPropertyName::Custom(_),
            value,
        }) = feature
        else {
            return None;
        };
        let light_dark = LightDarkColors::of_custom_property(targets);
        Some(CustomProperty {
            name: *name,
            value: value.widest_fallback(bump, targets, light_dark)?,
        })
    }

    fn print(custom: &CustomProperty<'bump>, bump: &bun_alloc::Arena) -> Option<Vec<u8>> {
        let symbols = bun_ast::symbol::Map::init_list(Default::default());
        let options = css::PrinterOptions::default_with_minify(true);
        let mut text = Vec::from(custom.name.as_str());
        text.push(b':');
        let mut printer = Printer::new(
            bump,
            bun_alloc::ArenaVec::new_in(bump),
            &mut text,
            &options,
            None,
            None,
            &symbols,
        );
        custom.value.to_css(&mut printer).ok()?;
        drop(printer);
        Some(text)
    }
}

pub enum ContainerCondition<'bump> {
    /// A size container feature, implicitly parenthesized.
    Feature(Box<ContainerSizeFeature<'bump>>),
    /// A negation of a condition.
    Not(Box<ContainerCondition<'bump>>),
    /// A set of joint operations.
    Operation {
        /// The operator for the conditions.
        operator: Operator,
        /// The conditions for the operator.
        // PERF: could use bun_alloc::ArenaVec<'bump, _> instead of global Vec — profile if hot.
        conditions: Vec<ContainerCondition<'bump>>,
    },
    /// A style query.
    Style(StyleQuery<'bump>),
    /// `<general-enclosed>`, as its source text.
    Unknown(&'bump [u8]),
}

impl ToCss for ContainerCondition<'_> {
    fn to_css(&self, dest: &mut Printer) -> core::result::Result<(), PrintErr> {
        match self {
            Self::Feature(feature) => feature.to_css(dest),
            Self::Not(condition) => negation_to_css(&**condition, dest),
            Self::Operation {
                operator,
                conditions,
            } => operation_to_css(*operator, conditions, dest),
            Self::Style(query) => {
                dest.write_str("style(")?;
                query.to_css(dest)?;
                dest.write_char(b')')
            }
            Self::Unknown(raw) => dest.write_bytes(raw),
        }
    }
}

impl<'bump> QueryCondition<'bump> for ContainerCondition<'bump> {
    const GENERAL_ENCLOSED: Option<fn(&'bump [u8]) -> Self> = Some(ContainerCondition::Unknown);

    fn parse_feature(input: &mut css::Parser<'_, 'bump>) -> css::Result<'bump, Self> {
        let feature = QueryFeature::<ContainerSizeFeatureId>::parse(input)?;
        Ok(ContainerCondition::Feature(Box::new(feature)))
    }
    fn create_negation(condition: Box<Self>) -> Self {
        ContainerCondition::Not(condition)
    }
    fn create_operation(operator: Operator, conditions: Vec<Self>) -> Self {
        ContainerCondition::Operation {
            operator,
            conditions,
        }
    }
    fn parse_style_query(input: &mut css::Parser<'_, 'bump>) -> css::Result<'bump, Self> {
        use crate::media_query::QueryConditionFlags;
        input.parse_nested_block(|i| {
            if let Ok(res) = i.try_parse(|i2| {
                media_query::parse_query_condition::<StyleQuery>(i2, QueryConditionFlags::ALLOW_OR)
            }) {
                return Ok(ContainerCondition::Style(res));
            }
            Ok(ContainerCondition::Style(StyleQuery::parse_feature(i)?))
        })
    }
    fn needs_parens(&self, parent_operator: Option<Operator>, targets: &css::Targets) -> bool {
        match self {
            ContainerCondition::Not(_) => true,
            ContainerCondition::Operation { operator, .. } => Some(*operator) != parent_operator,
            ContainerCondition::Feature(f) => f.needs_parens(parent_operator, targets),
            ContainerCondition::Style(_) | ContainerCondition::Unknown(_) => false,
        }
    }
}

impl<'bump> ContainerCondition<'bump> {
    pub(crate) fn deep_clone(&self, bump: &'bump bun_alloc::Arena) -> Self {
        // `QueryFeature<F>` routes through `dc::query_feature` (Clone is
        // faithful — see note there); `Operator` is `Copy`.
        match self {
            Self::Feature(f) => Self::Feature(Box::new(super::dc::query_feature(f, bump))),
            Self::Not(c) => Self::Not(Box::new(c.deep_clone(bump))),
            Self::Operation {
                operator,
                conditions,
            } => Self::Operation {
                operator: *operator,
                conditions: conditions.iter().map(|c| c.deep_clone(bump)).collect(),
            },
            Self::Style(q) => Self::Style(q.deep_clone(bump)),
            Self::Unknown(raw) => Self::Unknown(raw),
        }
    }
}

impl<'bump> ContainerCondition<'bump> {
    /// A browser that evaluates `style(--name: value)` reads the last `@supports` fallback of a
    /// lowered `--name` declaration. A declaration that is not lowered keeps the value as
    /// written, so the query tests for either.
    pub(crate) fn add_lowered_custom_colors(
        &mut self,
        bump: &'bump bun_alloc::Arena,
        targets: &css::Targets,
    ) {
        match self {
            Self::Style(query) => query.add_lowered_custom_colors(bump, targets),
            Self::Not(condition) => condition.add_lowered_custom_colors(bump, targets),
            Self::Operation { conditions, .. } => {
                for condition in conditions {
                    condition.add_lowered_custom_colors(bump, targets);
                }
            }
            Self::Feature(_) | Self::Unknown(_) => {}
        }
    }
}

// ─── ContainerCondition parse ─────────────────────────────────────────────
impl<'bump> ContainerCondition<'bump> {
    pub fn parse(
        input: &mut css::Parser<'_, 'bump>,
    ) -> css::Result<'bump, ContainerCondition<'bump>> {
        use crate::media_query::QueryConditionFlags;
        media_query::parse_query_condition::<ContainerCondition>(
            input,
            QueryConditionFlags::ALLOW_OR | QueryConditionFlags::ALLOW_STYLE,
        )
    }
}

/// A [@container](https://drafts.csswg.org/css-contain-3/#container-rule) rule.
pub struct ContainerRule<'bump, R> {
    /// The name of the container.
    pub name: Option<ContainerName<'bump>>,
    /// The container condition. `None` when the rule has only a name.
    pub(crate) condition: Option<ContainerCondition<'bump>>,
    /// The rules within the `@container` rule.
    pub(crate) rules: CssRuleList<'bump, R>,
    /// The location of the rule in the source file.
    pub(crate) loc: Location,
}

impl<'bump, R> ContainerRule<'bump, R> {
    pub(crate) fn to_css(
        &self,
        dest: &mut Printer,
        ctx: Option<&StyleContext<'_, 'bump>>,
    ) -> core::result::Result<(), PrintErr> {
        dest.write_str("@container ")?;
        if let Some(name) = &self.name {
            name.to_css(dest)?;
            if self.condition.is_some() {
                dest.write_char(b' ')?;
            }
        }

        if let Some(condition) = &self.condition {
            // Don't downlevel range syntax in container queries.
            let exclude = dest.targets.exclude;
            dest.targets.exclude.insert(css::Features::MEDIA_QUERIES);
            condition.to_css(dest)?;
            dest.targets.exclude = exclude;
        }

        dest.block(|d| {
            d.newline()?;
            self.rules.to_css(d, ctx)
        })
    }
}

impl<'bump, R> ContainerRule<'bump, R> {
    pub(crate) fn deep_clone(&self, bump: &'bump bun_alloc::Arena) -> Self
    where
        R: css::generics::DeepClone<'bump>,
    {
        Self {
            name: self.name.as_ref().map(|n| n.deep_clone(bump)),
            condition: self.condition.as_ref().map(|c| c.deep_clone(bump)),
            rules: self.rules.deep_clone(bump),
            loc: self.loc,
        }
    }
}
