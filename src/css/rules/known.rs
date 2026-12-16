use crate as css;
use crate::css_rules::Location;
use crate::generics::DeepClone as _;
use crate::properties::custom::{CustomPropertyName, TokenList};
use crate::properties::{Property, PropertyId};
use crate::{BasicParseErrorKind, Parser, ParserOptions, PrintErr, Printer};

/// An at-rule of which only the shape is known: its block is a list of declarations.
pub struct KnownAtRule<'bump> {
    pub(crate) name: &'bump [u8],
    pub(crate) prelude: TokenList<'bump>,
    pub(crate) items: Vec<Item<'bump>>,
    pub(crate) loc: Location,
}

pub(crate) enum Item<'bump> {
    Declaration(Box<Property<'bump>>),
    /// `@styleset` and the like, in `@font-feature-values`.
    Rule(KnownAtRule<'bump>),
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Contents {
    Properties,
    Descriptors,
    DescriptorsAndRules,
}

impl<'bump> KnownAtRule<'bump> {
    pub(crate) fn parse_block(
        name: &'bump [u8],
        input: &mut Parser<'_, 'bump>,
        options: &ParserOptions,
        loc: Location,
    ) -> css::Result<'bump, Self> {
        let contents = crate::match_ignore_ascii_case! { name, {
            b"font-feature-values" => Contents::DescriptorsAndRules,
            b"position-try" => Contents::Properties,
            b"view-transition" => Contents::Descriptors,
            _ => return Err(input.new_error(BasicParseErrorKind::at_rule_invalid(name))),
        }};
        Self::parse_items(name, contents, input, options, loc)
    }

    #[optimize(size)]
    fn parse_items(
        name: &'bump [u8],
        contents: Contents,
        input: &mut Parser<'_, 'bump>,
        options: &ParserOptions,
        loc: Location,
    ) -> css::Result<'bump, Self> {
        let mut items = Vec::new();
        while let Ok(&token) = input.next() {
            match token {
                css::Token::Semicolon => {}
                css::Token::Ident(name) => {
                    input.expect_colon()?;
                    let id = match contents {
                        Contents::Properties => PropertyId::from_string(name),
                        _ => PropertyId::Custom(CustomPropertyName::from_str(name)),
                    };
                    let parse = |i: &mut Parser<'_, 'bump>| Property::parse(id, i, options);
                    let property = input.parse_until_after(css::Delimiters::SEMICOLON, parse)?;
                    items.push(Item::Declaration(Box::new(property)));
                }
                css::Token::AtKeyword(name) if contents == Contents::DescriptorsAndRules => {
                    input.expect_curly_bracket_block()?;
                    items.push(Item::Rule(input.parse_nested_block(|i| {
                        Self::parse_items(name, Contents::Descriptors, i, options, loc)
                    })?));
                }
                _ => return Err(input.new_unexpected_token_error(token)),
            }
        }
        Ok(Self {
            name,
            prelude: TokenList::default(),
            items,
            loc,
        })
    }

    pub(crate) fn to_css(&self, dest: &mut Printer) -> Result<(), PrintErr> {
        dest.write_char(b'@')?;
        dest.serialize_identifier(self.name)?;
        if !self.prelude.v.is_empty() {
            dest.write_char(b' ')?;
            dest.in_unknown_rule = true;
            self.prelude.to_css(dest)?;
            dest.in_unknown_rule = false;
        }
        dest.block(|dest| {
            for (i, item) in self.items.iter().enumerate() {
                dest.newline()?;
                match item {
                    Item::Rule(rule) => rule.to_css(dest)?,
                    Item::Declaration(property) => {
                        property.to_css(dest, false)?;
                        if !dest.minify || i + 1 < self.items.len() {
                            dest.write_char(b';')?;
                        }
                    }
                }
            }
            Ok(())
        })
    }

    pub(crate) fn deep_clone(&self, bump: &'bump bun_alloc::Arena) -> Self {
        let clone = |item: &Item<'bump>| match item {
            Item::Declaration(property) => {
                Item::Declaration(Box::new(Property::deep_clone(property, bump)))
            }
            Item::Rule(rule) => Item::Rule(rule.deep_clone(bump)),
        };
        Self {
            name: self.name,
            prelude: self.prelude.deep_clone(bump),
            items: self.items.iter().map(clone).collect(),
            loc: self.loc,
        }
    }
}
