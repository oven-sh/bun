#![warn(unused_must_use)]
use crate as css;

use css::css_properties::Property;
use css::{PrintErr, Printer, PropertyHandlerContext};

// bumpalo::Bump re-export (CSS is an arena crate)

bitflags::bitflags! {
    /// A value for the [color-scheme](https://drafts.csswg.org/css-color-adjust/#color-scheme-prop) property.
    #[derive(Clone, Copy, PartialEq, Eq, Default)]
    pub struct ColorScheme: u8 {
        /// Indicates that the element supports a light color scheme.
        const LIGHT = 1 << 0;
        /// Indicates that the element supports a dark color scheme.
        const DARK  = 1 << 1;
        /// Forbids the user agent from overriding the color scheme for the element.
        const ONLY  = 1 << 2;
        /// `dark light`: the order is the author's preference.
        const DARK_FIRST = 1 << 3;
    }
}

impl ColorScheme {
    pub(crate) fn parse<'bump>(
        input: &mut css::Parser<'_, 'bump>,
    ) -> css::Result<'bump, ColorScheme> {
        let mut res = ColorScheme::empty();
        let mut eat = |keyword: &[u8]| {
            input
                .try_parse(|i| i.expect_ident_matching(keyword))
                .is_ok()
        };

        if eat(b"normal") {
            return Ok(res);
        }

        if eat(b"only") {
            res.insert(ColorScheme::ONLY);
        }

        loop {
            if eat(b"light") {
                if res.contains(ColorScheme::DARK) && !res.contains(ColorScheme::LIGHT) {
                    res.insert(ColorScheme::DARK_FIRST);
                }
                res.insert(ColorScheme::LIGHT);
            } else if eat(b"dark") {
                res.insert(ColorScheme::DARK);
            } else {
                // Any other ident stays in the input, so the value is kept as written.
                break;
            }
        }

        // Only is allowed at the start or the end.
        if !res.contains(ColorScheme::ONLY) && eat(b"only") {
            res.insert(ColorScheme::ONLY);
        }

        if !res.intersects(ColorScheme::LIGHT | ColorScheme::DARK) {
            return Err(input.new_custom_error(css::ParserError::invalid_value));
        }

        Ok(res)
    }

    pub(crate) fn to_css(self, dest: &mut Printer) -> Result<(), PrintErr> {
        if self == ColorScheme::empty() {
            return dest.write_str("normal");
        }

        let dark_first = self.contains(ColorScheme::DARK_FIRST);
        if dark_first {
            dest.write_str("dark ")?;
        }

        if self.contains(ColorScheme::LIGHT) {
            dest.write_str("light")?;
            if self.contains(ColorScheme::DARK) && !dark_first {
                dest.write_char(b' ')?;
            }
        }

        if self.contains(ColorScheme::DARK) && !dark_first {
            dest.write_str("dark")?;
        }

        if self.contains(ColorScheme::ONLY) {
            dest.write_str(" only")?;
        }

        Ok(())
    }
}

#[derive(Default)]
pub struct ColorSchemeHandler;

// `define_var` needs no arena because `TokenList.v` is a std `Vec<TokenOrValue>`.
impl ColorSchemeHandler {
    pub(crate) fn handle_property(
        &mut self,
        property: &Property,
        dest: &mut css::DeclarationList,
        context: &mut PropertyHandlerContext,
    ) -> bool {
        match property {
            Property::ColorScheme(color_scheme_) => {
                let color_scheme: ColorScheme = *color_scheme_;
                if context
                    .targets
                    .should_compile_same(css::compat::Feature::LightDark)
                {
                    if color_scheme.contains(ColorScheme::LIGHT) {
                        dest.push(define_var(b"--buncss-light", css::Token::Ident(b"initial")));
                        dest.push(define_var(b"--buncss-dark", css::Token::Whitespace(b" ")));

                        if color_scheme.contains(ColorScheme::DARK) {
                            context.add_dark_rule(define_var(
                                b"--buncss-light",
                                css::Token::Whitespace(b" "),
                            ));
                            context.add_dark_rule(define_var(
                                b"--buncss-dark",
                                css::Token::Ident(b"initial"),
                            ));
                        }
                    } else if color_scheme.contains(ColorScheme::DARK) {
                        dest.push(define_var(b"--buncss-light", css::Token::Whitespace(b" ")));
                        dest.push(define_var(b"--buncss-dark", css::Token::Ident(b"initial")));
                    }
                }
                // ColorScheme is `Copy` (bitflags u8), so reconstruct the variant directly.
                dest.push(Property::ColorScheme(color_scheme));
                true
            }
            _ => false,
        }
    }

    pub(crate) fn finalize(
        &mut self,
        _: &mut css::DeclarationList,
        _: &mut PropertyHandlerContext,
    ) {
    }
}

fn define_var<'bump>(name: &'bump [u8], value: css::Token<'bump>) -> Property<'bump> {
    // `TokenList.v` is `Vec<TokenOrValue>` (std Vec — see custom.rs:320), so no arena
    // threading is needed here.
    Property::Custom(css::css_properties::custom::CustomProperty {
        name: css::css_properties::custom::CustomPropertyName::from_str(name),
        value: css::TokenList {
            v: vec![css::css_properties::custom::TokenOrValue::Token(value)],
        },
    })
}
