use crate::css_parser::BlockType;
use crate::css_rules::{Location, StyleContext, nesting};
use crate::{Parser, PrintErr, Printer, Token};

/// A rule or declaration that did not parse. A browser may know its syntax, so it is passed through.
pub struct UnparsedRule<'bump> {
    pieces: Vec<Piece<'bump>>,
    pub(crate) loc: Location,
}

#[derive(Clone, Copy)]
enum Piece<'bump> {
    Text(&'bump [u8]),
    /// The string in a `url()`, by import record.
    Url(u32),
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    AtRule,
    CustomProperty,
    /// Starts with a name and a colon, as `a:hover {}` does too.
    Declaration,
    QualifiedRule,
}

impl<'bump> UnparsedRule<'bump> {
    /// Consumes one rule or declaration: https://drafts.csswg.org/css-syntax/#consume-block-contents
    ///
    /// `None` if it is malformed or cut off. In a bundle it could take the text around it along.
    pub(crate) fn parse(
        input: &mut Parser<'_, 'bump>,
        allow_declarations: bool,
        loc: Location,
    ) -> Option<Self> {
        let start = input.state();
        let kind = match input.next().copied() {
            Ok(Token::AtKeyword(_)) => Kind::AtRule,
            Ok(Token::Ident(name)) if allow_declarations && input.expect_colon().is_ok() => {
                match name {
                    [b'-', b'-', ..] => Kind::CustomProperty,
                    _ => Kind::Declaration,
                }
            }
            _ => Kind::QualifiedRule,
        };
        input.reset(&start);

        let mut pieces = Vec::new();
        let mut blocks: Vec<BlockType> = Vec::new();
        let mut is_malformed = false;
        let mut is_after_url_function = false;
        let has_block = loop {
            if blocks.is_empty() && input.next_byte().is_none() && !input.input.tokenizer.is_eof() {
                break false;
            }
            let position = input.position();
            let token = input.input.tokenizer.next().ok()?;
            let text = input.slice_from(position);
            let is_in_value = matches!(kind, Kind::Declaration | Kind::CustomProperty)
                || blocks.first() == Some(&BlockType::CurlyBracket);
            let mut import = |url| {
                let end = input.position();
                let record = input.add_import_record(url, position, end, bun_ast::ImportKind::Url);
                record.ok().map(Piece::Url)
            };
            match token {
                Token::Whitespace(_) => {
                    pieces.push(Piece::Text(b" "));
                    continue;
                }
                Token::Comment(_) => pieces.push(Piece::Text(b"/**/")),
                Token::Semicolon if blocks.is_empty() => {
                    if allow_declarations || kind == Kind::AtRule {
                        break false;
                    }
                    is_malformed = true;
                }
                Token::UnquotedUrl(url) if is_in_value && let Some(url) = import(url) => {
                    pieces.extend([Piece::Text(b"url("), url, Piece::Text(b")")]);
                }
                Token::QuotedString(url) if is_in_value && is_after_url_function => {
                    pieces.push(import(url).unwrap_or(Piece::Text(text)));
                }
                _ => pieces.push(Piece::Text(text)),
            }
            is_after_url_function =
                matches!(token, Token::Function(name) if name.eq_ignore_ascii_case(b"url"));

            blocks.extend(BlockType::opening(&token));
            match blocks.pop_if(|open| Some(*open) == BlockType::closing(&token)) {
                Some(BlockType::CurlyBracket)
                    if blocks.is_empty() && kind != Kind::CustomProperty =>
                {
                    break true;
                }
                Some(_) => {}
                None => is_malformed |= token.is_parse_error() || text == b"\\",
            }
        };
        if !has_block {
            is_malformed |= kind == Kind::QualifiedRule;
            pieces.pop_if(|last| matches!(last, Piece::Text(b" ")));
            pieces.push(Piece::Text(b";"));
        }
        (!is_malformed).then_some(Self { pieces, loc })
    }

    pub(crate) fn to_css(
        &self,
        dest: &mut Printer,
        ctx: Option<&StyleContext>,
    ) -> Result<(), PrintErr> {
        if nesting::enclosing_selectors_to_css(dest, ctx)? {
            return dest.block(|dest| {
                dest.newline()?;
                self.to_css(dest, None)
            });
        }
        for piece in &self.pieces {
            match *piece {
                Piece::Text(text) => dest.write_bytes(text)?,
                Piece::Url(record) => {
                    let (url, _) = dest.get_import_record_url(record)?;
                    dest.serialize_string(url)?;
                }
            }
        }
        Ok(())
    }

    pub(crate) fn deep_clone(&self, _bump: &bun_alloc::Arena) -> Self {
        Self {
            pieces: self.pieces.clone(),
            loc: self.loc,
        }
    }
}
