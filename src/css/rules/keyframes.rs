use crate as css;
use crate::css_rules::Location;
use crate::css_values::ident::{CustomIdent, is_reserved_custom_ident};
use crate::css_values::percentage::Percentage;
use crate::{DeclarationBlock, PrintErr, Printer, VendorPrefix};

use super::ArrayList;

// ──────────────────────────────────────────────────────────────────────────
// KeyframesName
// ──────────────────────────────────────────────────────────────────────────

/// `<keyframes-name> = <custom-ident> | <string>`
pub enum KeyframesName<'bump> {
    /// `<custom-ident>` of a `@keyframes` name.
    Ident(CustomIdent<'bump>),
    /// `<string>` of a `@keyframes` name.
    Custom(&'bump [u8]),
}

impl<'bump> KeyframesName<'bump> {
    /// The error is a CSS-wide keyword or `none`, which is a name only in quotes.
    fn to_ident(&self) -> core::result::Result<&'bump [u8], &'bump [u8]> {
        match *self {
            KeyframesName::Ident(ident) => Ok(ident.v),
            KeyframesName::Custom(name)
                if bun_core::strings::eql_case_insensitive_ascii_check_length(name, b"none")
                    || is_reserved_custom_ident(name) =>
            {
                Err(name)
            }
            KeyframesName::Custom(name) => Ok(name),
        }
    }

    pub(crate) fn as_ident(&self) -> Option<&'bump [u8]> {
        self.to_ident().ok()
    }

    pub fn to_css(&self, dest: &mut Printer) -> core::result::Result<(), PrintErr> {
        let is_local = dest
            .css_module
            .as_ref()
            .is_some_and(|css_module| css_module.config.animation);
        match self.to_ident() {
            Ok(ident) => dest.write_ident(ident, is_local),
            Err(keyword) => dest.serialize_string(keyword),
        }
    }
}

impl KeyframesName<'_> {
    pub(crate) fn deep_clone(&self, bump: &bun_alloc::Arena) -> Self {
        match self {
            Self::Ident(i) => Self::Ident(i.deep_clone(bump)),
            Self::Custom(s) => Self::Custom(s),
        }
    }
}

// ─── KeyframesName parse ──────────────────────────────────────────────────
impl<'bump> KeyframesName<'bump> {
    pub fn parse(input: &mut css::Parser<'_, 'bump>) -> css::Result<'bump, KeyframesName<'bump>> {
        use bun_core::strings;
        let tok = *input.next()?;
        match tok {
            css::Token::Ident(s) => {
                // CSS-wide keywords without quotes throws an error.
                if !strings::eql_case_insensitive_ascii_check_length(s, b"none")
                    && let Some(ident) = CustomIdent::new(s)
                {
                    Ok(KeyframesName::Ident(ident))
                } else {
                    Err(input.new_unexpected_token_error(css::Token::Ident(s)))
                }
            }
            css::Token::QuotedString(s) => Ok(KeyframesName::Custom(s)),
            t => Err(input.new_unexpected_token_error(t)),
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// KeyframeSelector
// ──────────────────────────────────────────────────────────────────────────

/// A [named timeline range](https://drafts.csswg.org/scroll-animations-1/#view-timelines-ranges).
#[derive(Clone, Copy, css::DefineEnumProperty)]
pub enum TimelineRangeName {
    Cover,
    Contain,
    Entry,
    Exit,
    EntryCrossing,
    ExitCrossing,
    Scroll,
}

pub enum KeyframeSelector {
    /// An explicit percentage.
    Percentage(Percentage),
    /// The `from` keyword. Equivalent to 0%.
    From,
    /// The `to` keyword. Equivalent to 100%.
    To,
    /// A [named timeline range selector](https://drafts.csswg.org/scroll-animations-1/#named-range-keyframes).
    TimelineRangePercentage(TimelineRangeName, Percentage),
}

impl KeyframeSelector {
    fn to_css(&self, dest: &mut Printer) -> core::result::Result<(), PrintErr> {
        match self {
            KeyframeSelector::Percentage(p) => {
                if dest.minify && p.v == 1.0 {
                    dest.write_str("to")?;
                } else {
                    p.to_css(dest)?;
                }
            }
            KeyframeSelector::From => {
                if dest.minify {
                    dest.write_str("0%")?;
                } else {
                    dest.write_str("from")?;
                }
            }
            KeyframeSelector::To => {
                dest.write_str("to")?;
            }
            KeyframeSelector::TimelineRangePercentage(name, percentage) => {
                name.to_css(dest)?;
                dest.write_char(b' ')?;
                percentage.to_css(dest)?;
            }
        }
        Ok(())
    }
}

impl KeyframeSelector {
    fn deep_clone(&self, _bump: &bun_alloc::Arena) -> Self {
        match self {
            Self::Percentage(p) => Self::Percentage(*p),
            Self::From => Self::From,
            Self::To => Self::To,
            Self::TimelineRangePercentage(name, p) => Self::TimelineRangePercentage(*name, *p),
        }
    }
}

// ─── KeyframeSelector parse ───────────────────────────────────────────────

impl KeyframeSelector {
    fn parse<'bump>(input: &mut css::Parser<'_, 'bump>) -> css::Result<'bump, KeyframeSelector> {
        if let Ok(p) = input.try_parse(Percentage::parse) {
            return Ok(KeyframeSelector::Percentage(p));
        }
        let location = input.current_source_location();
        let ident = input.expect_ident()?;
        if bun_core::eql_case_insensitive_ascii_check_length(ident, b"from") {
            Ok(KeyframeSelector::From)
        } else if bun_core::eql_case_insensitive_ascii_check_length(ident, b"to") {
            Ok(KeyframeSelector::To)
        } else if let Some(name) =
            <TimelineRangeName as css::EnumProperty>::from_ascii_case_insensitive(ident)
        {
            Ok(KeyframeSelector::TimelineRangePercentage(
                name,
                Percentage::parse(input)?,
            ))
        } else {
            Err(location.new_unexpected_token_error(css::Token::Ident(ident)))
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Keyframe
// ──────────────────────────────────────────────────────────────────────────

/// An individual keyframe within an `@keyframes` rule.
///
/// See [KeyframesRule](KeyframesRule).
pub struct Keyframe<'bump> {
    /// A list of keyframe selectors to associate with the declarations in this keyframe.
    pub(crate) selectors: ArrayList<KeyframeSelector>,
    /// The declarations for this keyframe.
    pub(crate) declarations: DeclarationBlock<'bump>,
}

impl Keyframe<'_> {
    fn to_css(&self, dest: &mut Printer) -> core::result::Result<(), PrintErr> {
        dest.write_comma_separated(self.selectors.iter(), |d, sel| sel.to_css(d))?;
        super::decl_block_to_css(&self.declarations, dest)
    }
}

impl<'bump> Keyframe<'bump> {
    fn deep_clone(&self, bump: &'bump bun_alloc::Arena) -> Self {
        Self {
            selectors: self.selectors.iter().map(|s| s.deep_clone(bump)).collect(),
            declarations: super::dc::decl_block(&self.declarations, bump),
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// KeyframesRule
// ──────────────────────────────────────────────────────────────────────────

pub struct KeyframesRule<'bump> {
    /// The animation name.
    /// <keyframes-name> = <custom-ident> | <string>
    pub name: KeyframesName<'bump>,
    /// Whether a CSS module scopes `name`.
    pub(crate) is_local: bool,
    /// A list of keyframes in the animation.
    pub(crate) keyframes: ArrayList<Keyframe<'bump>>,
    /// A vendor prefix for the rule, e.g. `@-webkit-keyframes`.
    pub(crate) vendor_prefix: VendorPrefix,
    /// The location of the rule in the source file.
    pub(crate) loc: Location,
}

impl KeyframesRule<'_> {
    pub(crate) fn to_css(&self, dest: &mut Printer) -> core::result::Result<(), PrintErr> {
        let mut first_rule = true;

        // VendorPrefix is `bitflags!`, so iterate the flag constants directly
        // and use `.contains()`.
        const PREFIXES: [VendorPrefix; 5] = [
            VendorPrefix::WEBKIT,
            VendorPrefix::MOZ,
            VendorPrefix::MS,
            VendorPrefix::O,
            VendorPrefix::NONE,
        ];

        for prefix in PREFIXES {
            if self.vendor_prefix.contains(prefix) {
                if first_rule {
                    first_rule = false;
                } else {
                    if !dest.minify {
                        dest.write_char(b'\n')?; // no indent
                    }
                    dest.newline()?;
                }

                dest.write_char(b'@')?;
                super::vendor_prefix_to_css(prefix, dest)?;
                dest.write_str("keyframes ")?;
                let css_module = dest.css_module.take_if(|_| !self.is_local);
                self.name.to_css(dest)?;
                dest.css_module = dest.css_module.take().or(css_module);
                dest.whitespace()?;
                dest.write_char(b'{')?;
                dest.indent();

                dest.write_separated(
                    self.keyframes.iter(),
                    |d| {
                        if d.minify {
                            Ok(())
                        } else {
                            d.write_char(b'\n')
                        }
                    }, // no indent
                    |d, kf| {
                        d.newline()?;
                        kf.to_css(d)
                    },
                )?;
                dest.dedent();
                dest.newline()?;
                dest.write_char(b'}')?;
            }
        }
        Ok(())
    }
}

impl<'bump> KeyframesRule<'bump> {
    pub(crate) fn deep_clone(&self, bump: &'bump bun_alloc::Arena) -> Self {
        Self {
            name: self.name.deep_clone(bump),
            is_local: self.is_local,
            keyframes: self.keyframes.iter().map(|k| k.deep_clone(bump)).collect(),
            vendor_prefix: self.vendor_prefix,
            loc: self.loc,
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// KeyframesListParser
// ──────────────────────────────────────────────────────────────────────────

pub(crate) struct KeyframesListParser;

const _: () = {
    use css::css_parser::{
        AtRuleParser, DeclarationParser, QualifiedRuleParser, RuleBodyItemParser,
    };
    use css::{BasicParseErrorKind, Parser, ParserOptions, ParserState, Result};

    impl<'bump> DeclarationParser<'bump> for KeyframesListParser {
        type Declaration = Keyframe<'bump>;

        fn parse_value(
            _this: &mut Self,
            name: &'bump [u8],
            input: &mut Parser<'_, 'bump>,
        ) -> Result<'bump, Self::Declaration> {
            Err(
                input.new_error(BasicParseErrorKind::unexpected_token(css::Token::Ident(
                    name,
                ))),
            )
        }
    }

    impl RuleBodyItemParser<'_> for KeyframesListParser {
        fn parse_qualified(_this: &Self) -> bool {
            true
        }

        fn parse_declarations(_this: &Self) -> bool {
            false
        }
    }

    impl<'bump> AtRuleParser<'bump> for KeyframesListParser {
        type Prelude = ();
        type AtRule = Keyframe<'bump>;
    }

    impl<'bump> QualifiedRuleParser<'bump> for KeyframesListParser {
        type Prelude = ArrayList<KeyframeSelector>;
        type QualifiedRule = Keyframe<'bump>;

        fn parse_prelude(
            _this: &mut Self,
            input: &mut Parser<'_, 'bump>,
        ) -> Result<'bump, Self::Prelude> {
            input.parse_comma_separated(KeyframeSelector::parse)
        }

        fn parse_block(
            _this: &mut Self,
            prelude: Self::Prelude,
            _start: &ParserState,
            input: &mut Parser<'_, 'bump>,
        ) -> Result<'bump, Self::QualifiedRule> {
            let mut options = ParserOptions::default(None);
            // Unlike lightningcss: a browser drops an invalid item and keeps the keyframe.
            options.error_recovery = true;
            let declarations = DeclarationBlock::parse(input, &options)?;
            Ok(Keyframe {
                selectors: prelude,
                declarations,
            })
        }
    }
};
