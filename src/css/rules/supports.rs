use crate as css;
use crate::css_rules::{CssRuleList, Location, MinifyContext, StyleContext};
use crate::error::MinifyErr;
use crate::properties::PropertyId;
use crate::{PrintErr, Printer};
use bun_alloc::ArenaPtr;

/// A [`<supports-condition>`](https://drafts.csswg.org/css-conditional-3/#typedef-supports-condition),
/// as used in the `@supports` and `@import` rules.
pub enum SupportsCondition<'bump> {
    /// A `not` expression.
    Not(Box<SupportsCondition<'bump>, ArenaPtr<'bump>>),

    /// An `and` expression.
    And(Vec<SupportsCondition<'bump>, ArenaPtr<'bump>>),

    /// An `or` expression.
    Or(Vec<SupportsCondition<'bump>, ArenaPtr<'bump>>),

    /// A declaration to evaluate.
    Declaration(Declaration<'bump>),

    /// A selector to evaluate.
    Selector(&'bump [u8]),

    /// An unknown condition.
    Unknown(&'bump [u8]),
}

// Named payload type for `SupportsCondition::Declaration` (enum variants
// cannot carry inherent methods).
pub struct Declaration<'bump> {
    /// The property id for the declaration.
    pub(crate) property_id: PropertyId<'bump>,
    /// The raw value of the declaration.
    ///
    /// What happens if the value is a URL? A URL in this context does nothing
    /// e.g. `@supports (background-image: url('example.png'))`
    pub(crate) value: &'bump [u8],
}

impl Declaration<'_> {
    fn deep_clone(&self, _bump: &bun_alloc::Arena) -> Self {
        // `PropertyId` is `Copy`; `value` is an arena-owned slice → identity copy.
        Self {
            property_id: self.property_id,
            value: self.value,
        }
    }
}

impl Declaration<'_> {
    fn eql(&self, other: &Self) -> bool {
        self.property_id == other.property_id && self.value == other.value
    }
}

impl<'bump> SupportsCondition<'bump> {
    pub(crate) fn deep_clone(&self, bump: &'bump bun_alloc::Arena) -> SupportsCondition<'bump> {
        let alloc = ArenaPtr::new(bump);
        match self {
            Self::Not(c) => Self::Not(Box::new_in(c.deep_clone(bump), alloc)),
            Self::And(v) => Self::And(Self::clone_vec_in(v, bump, alloc)),
            Self::Or(v) => Self::Or(Self::clone_vec_in(v, bump, alloc)),
            Self::Declaration(d) => Self::Declaration(d.deep_clone(bump)),
            Self::Selector(s) => Self::Selector(s),
            Self::Unknown(s) => Self::Unknown(s),
        }
    }

    fn clone_vec_in(
        v: &[SupportsCondition<'bump>],
        bump: &'bump bun_alloc::Arena,
        alloc: ArenaPtr<'bump>,
    ) -> Vec<SupportsCondition<'bump>, ArenaPtr<'bump>> {
        let mut out = Vec::with_capacity_in(v.len(), alloc);
        out.extend(v.iter().map(|c| c.deep_clone(bump)));
        out
    }
}

impl<'bump> SupportsCondition<'bump> {
    pub fn eql(&self, other: &SupportsCondition<'bump>) -> bool {
        match (self, other) {
            (Self::Not(a), Self::Not(b)) => a.eql(b),
            (Self::And(a), Self::And(b)) | (Self::Or(a), Self::Or(b)) => {
                a.len() == b.len() && a.iter().zip(b.iter()).all(|(l, r)| l.eql(r))
            }
            (Self::Declaration(a), Self::Declaration(b)) => a.eql(b),
            (Self::Selector(a), Self::Selector(b)) => *a == *b,
            (Self::Unknown(a), Self::Unknown(b)) => *a == *b,
            _ => false,
        }
    }
}

impl SupportsCondition<'_> {
    /// The color features that every browser in which the condition holds has.
    fn tested_color_features(&self, arena: &bun_alloc::Arena) -> css::Features {
        use css::css_values::color::{CssColor, LABColor, PredefinedColor};
        let color = match self {
            Self::And(conditions) => {
                return conditions
                    .iter()
                    .fold(css::Features::empty(), |features, condition| {
                        features | condition.tested_color_features(arena)
                    });
            }
            // Any value is valid for a custom property, so that tests nothing.
            Self::Declaration(declaration)
                if matches!(declaration.property_id, PropertyId::Custom(_)) =>
            {
                return css::Features::empty();
            }
            Self::Declaration(declaration) => {
                css::parse_utility::parse_string(arena, declaration.value, CssColor::parse)
            }
            // `parse_in_parens` keeps `(property: value)` as raw text.
            Self::Unknown(group) => css::parse_utility::parse_string(arena, group, |input| {
                input.expect_parenthesis_block()?;
                input.parse_nested_block(|input| {
                    if input.expect_ident()?.starts_with(b"--") {
                        return Err(input.new_custom_error(css::ParserError::invalid_value));
                    }
                    input.expect_colon()?;
                    CssColor::parse(input)
                })
            }),
            Self::Not(_) | Self::Or(_) | Self::Selector(_) => return css::Features::empty(),
        };
        match color {
            Ok(CssColor::Lab(lab)) => match *lab {
                // No browser has `lab()` without P3.
                LABColor::Lab(_) | LABColor::Lch(_) => {
                    css::Features::LAB_COLORS | css::Features::P3_COLORS
                }
                LABColor::Oklab(_) | LABColor::Oklch(_) => css::Features::OKLAB_COLORS,
            },
            Ok(CssColor::Predefined(color)) => match *color {
                // Safari 10.1 to 14 has `color(display-p3 ..)` and no other space.
                PredefinedColor::DisplayP3(_) => css::Features::P3_COLORS,
                _ => css::Features::COLOR_FUNCTION,
            },
            _ => css::Features::empty(),
        }
    }

    fn needs_parens(&self, parent: &SupportsCondition) -> bool {
        match self {
            SupportsCondition::Not(_) => true,
            SupportsCondition::And(_) => !matches!(parent, SupportsCondition::And(_)),
            SupportsCondition::Or(_) => !matches!(parent, SupportsCondition::Or(_)),
            _ => false,
        }
    }

    pub(crate) fn to_css_with_parens_if_needed(
        &self,
        dest: &mut Printer,
        needs_parens: bool,
    ) -> core::result::Result<(), PrintErr> {
        if needs_parens {
            dest.write_str(b"(")?;
        }
        self.to_css(dest)?;
        if needs_parens {
            dest.write_str(b")")?;
        }
        Ok(())
    }

    pub fn to_css(&self, dest: &mut Printer) -> core::result::Result<(), PrintErr> {
        match self {
            SupportsCondition::Not(condition) => {
                dest.write_str(b"not ")?;
                condition.to_css_with_parens_if_needed(dest, condition.needs_parens(self))?;
            }
            SupportsCondition::And(conditions) => {
                dest.write_separated(
                    conditions.iter(),
                    |d| d.write_str(b" and "),
                    |d, cond| cond.to_css_with_parens_if_needed(d, cond.needs_parens(self)),
                )?;
            }
            SupportsCondition::Or(conditions) => {
                dest.write_separated(
                    conditions.iter(),
                    |d| d.write_str(b" or "),
                    |d, cond| cond.to_css_with_parens_if_needed(d, cond.needs_parens(self)),
                )?;
            }
            SupportsCondition::Declaration(decl) => {
                Self::declaration_to_css(decl, dest)?;
            }
            SupportsCondition::Selector(sel) => {
                dest.write_str(b"selector(")?;
                // Raw parser-input slice: may span newlines. `write_bytes`
                // tracks line/col across them; `write_str` would assert.
                dest.write_bytes(sel)?;
                dest.write_char(b')')?;
            }
            SupportsCondition::Unknown(unk) => {
                // Raw parser-input slice (see above).
                dest.write_bytes(unk)?;
            }
        }
        Ok(())
    }

    fn declaration_to_css(
        decl: &Declaration,
        dest: &mut Printer,
    ) -> core::result::Result<(), PrintErr> {
        let property_id = &decl.property_id;
        let value = decl.value;

        dest.write_char(b'(')?;

        let prefix: css::VendorPrefix = property_id.prefix().or_none();
        if prefix != css::VendorPrefix::NONE {
            dest.write_char(b'(')?;
        }

        let name = property_id.name();
        // Iterate the ordered single-bit VendorPrefix table directly (same
        // pattern as rules/style.rs).
        dest.write_separated(
            css::VendorPrefix::FIELDS
                .iter()
                .copied()
                .filter(|f| prefix.contains(*f)),
            |d| d.write_str(b") or ("),
            |d, flag| {
                flag.to_css(d)?;
                d.serialize_name(name)?;
                d.delim(b':', false)?;
                // Raw parser-input slice: may span newlines.
                d.write_bytes(value)
            },
        )?;

        if prefix != css::VendorPrefix::NONE {
            dest.write_char(b')')?;
        }
        dest.write_char(b')')?;
        Ok(())
    }
}

// ─── parse bodies ─────────────────────────────────────────────────────────
impl<'bump> SupportsCondition<'bump> {
    pub fn parse(
        input: &mut css::Parser<'_, 'bump>,
    ) -> css::Result<'bump, SupportsCondition<'bump>> {
        use bun_collections::ArrayHashMap;

        if input.try_parse(|i| i.expect_ident_matching(b"not")).is_ok() {
            let in_parens = SupportsCondition::parse_in_parens(input)?;
            return Ok(SupportsCondition::Not(Box::new_in(
                in_parens,
                ArenaPtr::new(input.arena()),
            )));
        }

        let in_parens: SupportsCondition = SupportsCondition::parse_in_parens(input)?;
        let mut expected_type: Option<i32> = None;
        let mut conditions: Vec<SupportsCondition, ArenaPtr> =
            Vec::new_in(ArenaPtr::new(input.arena()));
        // `SeenDeclKey` below carries the custom Hash/Eq impls for this map.
        let mut seen_declarations: ArrayHashMap<SeenDeclKey, usize> = ArrayHashMap::new();

        loop {
            // A closure capturing `&mut expected_type` threads the expected
            // type through the parse attempt.
            let _condition =
                input.try_parse(|i: &mut css::Parser| -> css::Result<SupportsCondition> {
                    let location = i.current_source_location();
                    let s = i.expect_ident()?;
                    let found_type: i32 = crate::match_ignore_ascii_case! { s, {
                        b"and" => 1,
                        b"or" => 2,
                        _ => return Err(location.new_unexpected_token_error(css::Token::Ident(s))),
                    }};

                    if let Some(expected) = expected_type {
                        if found_type != expected {
                            return Err(location.new_unexpected_token_error(css::Token::Ident(s)));
                        }
                    } else {
                        expected_type = Some(found_type);
                    }

                    SupportsCondition::parse_in_parens(i)
                });

            match _condition {
                Ok(condition) => {
                    if conditions.is_empty() {
                        conditions.push(in_parens.deep_clone(input.arena()));
                        if let SupportsCondition::Declaration(decl) = &in_parens {
                            let property_id = &decl.property_id;
                            let value = decl.value;
                            let _ = seen_declarations.put(
                                SeenDeclKey(
                                    property_id.with_prefix(css::VendorPrefix::NONE),
                                    value,
                                ),
                                0,
                            );
                        }
                    }

                    if let SupportsCondition::Declaration(decl) = &condition {
                        // Merge multiple declarations with the same property id (minus prefix) and value together.
                        let property_id_ = &decl.property_id;
                        let value = decl.value;

                        let property_id = property_id_.with_prefix(css::VendorPrefix::NONE);
                        let key = SeenDeclKey(property_id, value);
                        if let Some(index) = seen_declarations.get(&key) {
                            let cond = &mut conditions[*index];
                            if let SupportsCondition::Declaration(d) = cond {
                                d.property_id.add_prefix(property_id.prefix());
                            }
                        } else {
                            let _ = seen_declarations.put(key, conditions.len());
                            conditions.push(SupportsCondition::Declaration(Declaration {
                                property_id,
                                value,
                            }));
                        }
                    } else {
                        conditions.push(condition);
                    }
                }
                Err(_) => break,
            }
        }

        if conditions.len() == 1
            && let Some(ret) = conditions.pop()
        {
            return Ok(ret);
        }

        if expected_type == Some(1) {
            return Ok(SupportsCondition::And(conditions));
        }
        if expected_type == Some(2) {
            return Ok(SupportsCondition::Or(conditions));
        }
        Ok(in_parens)
    }

    pub(crate) fn parse_declaration(
        input: &mut css::Parser<'_, 'bump>,
    ) -> css::Result<'bump, SupportsCondition<'bump>> {
        let property_id = PropertyId::parse(input)?;
        input.expect_colon()?;
        input.skip_whitespace();
        let pos = input.position();
        input.expect_no_error_token()?;
        let value = input.slice_from(pos);
        Ok(SupportsCondition::Declaration(Declaration {
            property_id,
            value,
        }))
    }

    fn parse_in_parens(
        input: &mut css::Parser<'_, 'bump>,
    ) -> css::Result<'bump, SupportsCondition<'bump>> {
        use bun_core::strings;
        input.skip_whitespace();
        let location = input.current_source_location();
        let pos = input.position();
        let tok = *input.next()?;
        match tok {
            css::Token::Function(f) => {
                if strings::eql_case_insensitive_ascii_check_length(b"selector", f) {
                    let res = input.try_parse(|i| {
                        i.parse_nested_block(|i2| {
                            let p = i2.position();
                            i2.expect_no_error_token()?;
                            let s = i2.slice_from(p);
                            Ok(SupportsCondition::Selector(s))
                        })
                    });
                    if res.is_ok() {
                        return res;
                    }
                }
            }
            css::Token::OpenParen => {
                let res = input.try_parse(|i| i.parse_nested_block(SupportsCondition::parse));
                if res.is_ok() {
                    return res;
                }
            }
            _ => return Err(location.new_unexpected_token_error(tok)),
        }

        input.parse_nested_block(|i| i.expect_no_error_token())?;

        let s = input.slice_from(pos);
        Ok(SupportsCondition::Unknown(s))
    }
}

// Dedup key for `@supports` declaration conditions; manual Hash/PartialEq
// (wrapping_add of string hash and enum int).
struct SeenDeclKey<'bump>(PropertyId<'bump>, &'bump [u8]);

impl core::hash::Hash for SeenDeclKey<'_> {
    fn hash<H: core::hash::Hasher>(&self, state: &mut H) {
        // wyhash of the value bytes +% the property-id tag.
        // `hash_string` returns u32 directly — no narrowing cast.
        let h: u32 = bun_collections::array_hash_map::hash_string(self.1);
        state.write_u32(h.wrapping_add(self.0.tag() as u32));
    }
}

impl PartialEq for SeenDeclKey<'_> {
    fn eq(&self, other: &Self) -> bool {
        // Tag-only equality + slice byte equality.
        self.0.tag() as u16 == other.0.tag() as u16 && self.1 == other.1
    }
}
impl Eq for SeenDeclKey<'_> {}

/// A [@supports](https://drafts.csswg.org/css-conditional-3/#at-supports) rule.
pub struct SupportsRule<'bump, R> {
    /// The supports condition.
    pub(crate) condition: SupportsCondition<'bump>,
    /// The rules within the `@supports` rule.
    pub(crate) rules: CssRuleList<'bump, R>,
    /// The location of the rule in the source file.
    pub(crate) loc: Location,
}

impl<'bump, R> SupportsRule<'bump, R> {
    pub(crate) fn minify(
        &mut self,
        context: &mut MinifyContext<'_, 'bump>,
        parent_is_unused: bool,
    ) -> core::result::Result<(), MinifyErr>
    where
        R: crate::generics::DeepClone<'bump>,
    {
        // The condition-merge/dedup port is still pending, but the nested rules
        // must be minified so compiling nesting away for the targets stays
        // bounded by `MAX_SELECTOR_EXPANSION`. `@supports` preserves the `&`
        // resolution context at print time (`to_css` below recurses into
        // `self.rules` without clearing the style context), so style rules nested
        // behind it multiply against the enclosing nesting levels exactly like
        // plain nested rules — leaving them unvisited here lets the printer
        // expand them exponentially.
        let exclude = context.handler_context.targets.exclude;
        let tested = self.condition.tested_color_features(context.arena);
        context.handler_context.targets.exclude.insert(tested);
        let result = self.rules.minify(context, parent_is_unused);
        context.handler_context.targets.exclude = exclude;
        result
    }
}

impl<'bump, R> SupportsRule<'bump, R> {
    pub fn to_css(
        &self,
        dest: &mut Printer,
        ctx: Option<&StyleContext<'_, 'bump>>,
    ) -> core::result::Result<(), PrintErr> {
        // #[cfg(feature = "sourcemap")]
        // dest.add_mapping(self.loc);

        block_to_css(&self.condition, dest, |d| self.rules.to_css(d, ctx))
    }
}

pub(crate) fn block_to_css<'p>(
    condition: &SupportsCondition,
    dest: &mut Printer<'p>,
    body: impl FnOnce(&mut Printer<'p>) -> core::result::Result<(), PrintErr>,
) -> core::result::Result<(), PrintErr> {
    dest.write_str(b"@supports ")?;
    condition.to_css(dest)?;
    dest.block(|d| {
        d.newline()?;
        body(d)
    })
}

impl<'bump, R> SupportsRule<'bump, R> {
    pub(crate) fn deep_clone(&self, bump: &'bump bun_alloc::Arena) -> Self
    where
        R: css::generics::DeepClone<'bump>,
    {
        Self {
            condition: self.condition.deep_clone(bump),
            rules: self.rules.deep_clone(bump),
            loc: self.loc,
        }
    }
}
