use crate::css_rules::{CssRuleList, Location, StyleContext};
use crate::{Parser, PrintErr, Printer, Token};

/// A [@-moz-document](https://www.w3.org/TR/2012/WD-css3-conditional-20120911/#at-document) rule.
pub struct MozDocumentRule<'bump, R> {
    /// The source text of the conditions. `url-prefix(https://a.b/1.0)` does not survive as tokens.
    pub(crate) prelude: &'bump [u8],
    /// Nested rules within the `@-moz-document` rule.
    pub(crate) rules: CssRuleList<'bump, R>,
    /// The location of the rule in the source file.
    pub(crate) loc: Location,
}

impl<'bump, R> MozDocumentRule<'bump, R> {
    pub(crate) fn to_css(
        &self,
        dest: &mut Printer,
        ctx: Option<&StyleContext<'_, 'bump>>,
    ) -> Result<(), PrintErr> {
        dest.write_str("@-moz-document ")?;
        dest.write_bytes(self.prelude)?;
        dest.block(|d| {
            d.newline()?;
            self.rules.to_css(d, ctx)
        })
    }
}

impl<'bump, R> MozDocumentRule<'bump, R> {
    pub(crate) fn deep_clone(&self, bump: &'bump bun_alloc::Arena) -> Self
    where
        R: crate::generics::DeepClone<'bump>,
    {
        Self {
            prelude: self.prelude,
            rules: self.rules.deep_clone(bump),
            loc: self.loc,
        }
    }
}

pub(crate) fn parse_prelude<'bump>(
    input: &mut Parser<'_, 'bump>,
) -> crate::Result<'bump, &'bump [u8]> {
    input.skip_whitespace();
    let start = input.position();
    input.parse_comma_separated(|input| match *input.next()? {
        Token::Function(_) | Token::UnquotedUrl(_) => Ok(()),
        token => Err(input.new_unexpected_token_error(token)),
    })?;
    Ok(match input.slice_from(start).trim_ascii_end() {
        br#"url-prefix("")"# | b"url-prefix('')" => b"url-prefix()",
        prelude => prelude,
    })
}
