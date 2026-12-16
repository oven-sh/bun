#![warn(unused_must_use)]
use crate::lexer::{T, range_of_identifier};
use crate::p::P;
use crate::parser::TypeArgumentsIn;
use bstr::BStr;
use bun_alloc::{ArenaVecExt as _, AstAlloc};
use bun_ast::expr::Data as ExprData;
use bun_ast::op::Level;
use bun_ast::{E, Expr, G, Loc, Range, flags};
use bun_core::strings;

struct JSXTag<'a> {
    /// `None` is a fragment
    expr: Option<Expr>,
    range: Range,
    name: &'a [u8],
}

fn join_jsx_names<'a>(
    arena: &'a bun_alloc::Arena,
    left: &[u8],
    separator: &[u8],
    right: &[u8],
) -> &'a [u8] {
    let mut name =
        bun_alloc::ArenaVec::with_capacity_in(left.len() + separator.len() + right.len(), arena);
    for part in [left, separator, right] {
        name.extend_from_slice(part);
    }
    name.into_bump_slice()
}

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    /// A name with a namespace ("a:b") is always a string, never an identifier.
    fn parse_jsx_namespaced_name(&mut self) -> crate::CrateResult<(Range, &'a [u8])> {
        let mut range = self.lexer.range();
        let name = self.lexer.identifier;
        self.lexer
            .expect_inside_jsx_element_with_name(T::TIdentifier, b"JSX element name")?;
        if self.lexer.token != T::TColon {
            return Ok((range, name));
        }

        let after_colon = self.lexer.range().end();
        self.lexer.next_inside_jsx_element()?;
        if self.lexer.token != T::TIdentifier {
            self.log().add_error_fmt(
                Some(self.source),
                after_colon,
                format_args!(
                    "Expected identifier after \"{}:\" in namespaced JSX name",
                    BStr::new(name)
                ),
            );
            return Err(crate::Error::SyntaxError);
        }
        range.len = self.lexer.range().end().start - range.loc.start;
        let name = join_jsx_names(self.arena, name, b":", self.lexer.identifier);
        self.lexer.next_inside_jsx_element()?;
        Ok((range, name))
    }

    fn parse_jsx_tag(&mut self) -> crate::CrateResult<JSXTag<'a>> {
        let p = self;
        let loc = p.lexer.loc();

        // A missing tag is a fragment
        if p.lexer.token == T::TGreaterThan {
            return Ok(JSXTag {
                expr: None,
                range: Range { loc, len: 0 },
                name: b"",
            });
        }

        let (mut range, mut name) = p.parse_jsx_namespaced_name()?;

        // Certain identifiers are strings
        if strings::contains_any(name, b"-:")
            || (p.lexer.token != T::TDot && name.first().is_some_and(u8::is_ascii_lowercase))
        {
            let expr = Some(p.new_expr(E::String::init(name), loc));
            return Ok(JSXTag { expr, range, name });
        }

        let ref_ = p.store_name_in_ref(name);
        let mut tag = p.new_expr(E::Identifier::init(ref_), loc);

        // Parse a member expression chain
        while p.lexer.token == T::TDot {
            p.lexer.next_inside_jsx_element()?;
            let member_range = p.lexer.range();
            let member = p.lexer.identifier;
            p.lexer.expect_inside_jsx_element(T::TIdentifier)?;

            if let Some(index) = strings::index_of_char(member, b'-') {
                let start = member_range.loc.start.saturating_add_unsigned(index);
                p.log()
                    .add_error(Some(p.source), Loc { start }, b"Unexpected \"-\"");
                return Err(crate::Error::SyntaxError);
            }

            name = join_jsx_names(p.arena, name, b".", member);
            range.len = member_range.end().start - range.loc.start;
            tag = p.new_expr(
                E::Dot {
                    target: tag,
                    name: member.into(),
                    name_loc: member_range.loc,
                    ..Default::default()
                },
                loc,
            );
        }

        let expr = Some(tag);
        Ok(JSXTag { expr, range, name })
    }

    /// The current string literal token
    fn jsx_text(&mut self, loc: Loc) -> crate::CrateResult<Expr> {
        if self.options.jsx.preserve {
            let raw = self.lexer.raw().into();
            return Ok(self.new_expr(E::JSXText { raw }, self.lexer.loc()));
        }
        let string = self.lexer.to_e_string()?;
        Ok(self.new_expr(string, loc))
    }

    /// `None` if the attribute is ignored.
    fn parse_jsx_attribute(
        &mut self,
        previous_string_with_backslash_loc: &mut Loc,
    ) -> crate::CrateResult<Option<G::Property>> {
        let p = self;
        let (key_range, name) = p.parse_jsx_namespaced_name()?;

        let mut flags = flags::PROPERTY_NONE;
        let value = if p.lexer.token != T::TEquals {
            if p.options.jsx.preserve {
                flags.insert(flags::Property::WasShorthand);
            } else if name == b"key" {
                // Unlike Babel, we're going to just warn here and move on.
                p.log().add_warning(
                    Some(p.source),
                    key_range.loc,
                    b"\"key\" prop ignored. Must be a string, number or symbol.",
                );
                return Ok(None);
            }

            // Implicitly true value
            p.new_expr(E::Boolean { value: true }, key_range.end())
        } else {
            // Use NextInsideJSXElement() not Next() so we can parse a JSX-style string literal
            p.lexer.next_inside_jsx_element()?;
            let loc = p.lexer.loc();
            match p.lexer.token {
                T::TStringLiteral => {
                    if p.lexer.previous_backslash_quote_in_jsx.loc.start > loc.start {
                        *previous_string_with_backslash_loc = loc;
                    }
                    let text = p.jsx_text(loc)?;
                    p.lexer.next_inside_jsx_element()?;
                    text
                }
                T::TLessThan => {
                    p.lexer.next_inside_jsx_element()?;
                    let element = p.parse_jsx_element(loc)?;
                    // parseJSXElement() doesn't consume the last TGreaterThan
                    p.lexer.next_inside_jsx_element()?;
                    element
                }
                _ => {
                    // Use Expect() not ExpectInsideJSXElement() so we can parse expression tokens
                    p.lexer.expect(T::TOpenBrace)?;
                    let value = p.parse_jsx_expr(Level::Lowest)?;
                    p.lexer.expect_inside_jsx_element(T::TCloseBrace)?;
                    value
                }
            }
        };

        Ok(Some(G::Property {
            key: Some(p.new_expr(E::EString::init(name), key_range.loc)),
            value: Some(value),
            flags,
            ..Default::default()
        }))
    }

    /// A comment in front of it can be meant for the compiler of preserved JSX, such as Solid's `/*@once*/`.
    #[inline]
    fn parse_jsx_expr(&mut self, level: Level) -> crate::CrateResult<Expr> {
        match self.options.jsx.preserve {
            true => self.parse_expr_and_save_comments(level),
            false => self.parse_expr(level),
        }
    }

    fn warn_about_duplicate_jsx_attributes(&self, properties: &[G::Property]) {
        let names = properties.iter().filter_map(|property| {
            let key = property.key.as_ref()?;
            match &key.data {
                ExprData::EString(name) if name.is_utf8() => Some((name.slice8(), key.loc)),
                _ => None,
            }
        });

        // Nearly every element has no duplicate, which one bit for each name shows. esbuild goes straight to the map.
        let mut seen = [0u64; 16];
        let may_have_duplicate = names.clone().any(|(name, _)| {
            let hash =
                (name.iter()).fold(0usize, |hash, &c| hash.wrapping_mul(31) ^ usize::from(c));
            let (word, bit) = (&mut seen[hash / 64 % seen.len()], 1 << (hash % 64));
            core::mem::replace(word, *word | bit) & bit != 0
        });
        if !may_have_duplicate {
            return;
        }

        let mut keys = bun_collections::HashMap::<&[u8], Loc>::default();
        for (name, loc) in names {
            if let Some(original) = keys.insert(name, loc)
                && self.warns_about_weird_code()
            {
                let name = BStr::new(name);
                self.log().add_range_warning_fmt_with_note(
                    Some(self.source),
                    range_of_identifier(self.source, loc),
                    format_args!("Duplicate \"{name}\" attribute in JSX element"),
                    format_args!("The original \"{name}\" attribute is here:"),
                    range_of_identifier(self.source, original),
                );
            }
        }
    }

    /// ">" and "}" technically aren't valid in JSX text, and usually are a typo
    fn warn_about_invalid_jsx_text(&self) {
        let text = self.lexer.raw();
        if let Some(index) = strings::index_of_any(text, b">}")
            && let Some(c) = text.get(index).copied().map(char::from)
            && self.warns_about_weird_code()
        {
            self.log().add_warning_fmt(
                Some(self.source),
                bun_ast::usize2loc(self.lexer.start + index),
                format_args!(
                    "The character \"{c}\" is not valid inside a JSX element. Did you mean to escape it as \"{{'{c}'}}\"?"
                ),
            );
        }
    }

    pub(crate) fn parse_jsx_element(&mut self, loc: Loc) -> crate::CrateResult<Expr> {
        let p = self;
        // Nested child elements (`<a><b><c>...`) recurse back into this function,
        // so guard the stack the same way the other recursive parse entry points do.
        if !p.stack_check.is_safe_to_recurse() {
            return Err(crate::Error::StackOverflow);
        }
        p.needs_jsx_import = true;

        let tag = p.parse_jsx_tag()?;

        // The tag may have TypeScript type arguments: "<Foo<T>/>"
        if TYPESCRIPT {
            // Pass a flag to the type argument skipper because we need to call
            let _ = p.skip_type_script_type_arguments::<{ TypeArgumentsIn::JsxElement }>()?;
        }

        let mut previous_string_with_backslash_loc = Loc::default();
        let mut properties = AstAlloc::vec();
        let mut flags = flags::JSXElementBitset::empty();
        if p.fn_or_arrow_data_parse.allow_super_call {
            flags.insert(flags::JSXElement::IsInDerivedClassCtor);
        }

        // Fragments don't have props
        // Fragments of the form "React.Fragment" are not parsed as fragments.
        if tag.expr.is_some() {
            let mut props: Vec<G::Property> = Vec::new();
            'parse_attributes: loop {
                if p.lexer.has_newline_before {
                    flags.insert(flags::JSXElement::IsTagMultiLine);
                }

                match p.lexer.token {
                    T::TIdentifier => {
                        props.extend(
                            p.parse_jsx_attribute(&mut previous_string_with_backslash_loc)?,
                        );
                    }
                    T::TOpenBrace => {
                        // Use Next() not ExpectInsideJSXElement() so we can parse "..."
                        p.lexer.next()?;

                        match p.lexer.token {
                            T::TDotDotDot => {
                                p.lexer.next()?;
                                let value = p.parse_jsx_expr(Level::Comma)?;
                                props.push(G::Property {
                                    value: Some(value),
                                    kind: G::PropertyKind::Spread,
                                    ..Default::default()
                                });
                            }
                            // This implements
                            //  <div {foo} />
                            //  ->
                            //  <div foo={foo} />
                            T::TIdentifier => {
                                // we need to figure out what the key they mean is
                                // to do that, we must determine the key name
                                let expr = p.parse_jsx_expr(Level::Lowest)?;

                                let key = 'brk: {
                                    match &expr.data {
                                        ExprData::EImportIdentifier(ident) => {
                                            break 'brk p.new_expr(
                                                E::EString::init(p.load_name_from_ref(ident.ref_)),
                                                expr.loc,
                                            );
                                        }
                                        ExprData::ECommonjsExportIdentifier(ident) => {
                                            break 'brk p.new_expr(
                                                E::EString::init(p.load_name_from_ref(ident.ref_)),
                                                expr.loc,
                                            );
                                        }
                                        ExprData::EIdentifier(ident) => {
                                            break 'brk p.new_expr(
                                                E::EString::init(p.load_name_from_ref(ident.ref_)),
                                                expr.loc,
                                            );
                                        }
                                        ExprData::EDot(dot) => {
                                            break 'brk p.new_expr(
                                                E::EString::init(&dot.name),
                                                dot.name_loc,
                                            );
                                        }
                                        ExprData::EIndex(index) => {
                                            if matches!(index.index.data, ExprData::EString(_)) {
                                                break 'brk index.index;
                                            }
                                        }
                                        _ => {}
                                    }

                                    // If we get here, it's invalid
                                    p.log().add_error(
                                        Some(p.source),
                                        expr.loc,
                                        b"Invalid JSX prop shorthand, must be identifier, dot or string",
                                    );
                                    return Err(crate::Error::SyntaxError);
                                };

                                props.push(G::Property {
                                    value: Some(expr),
                                    key: Some(key),
                                    kind: G::PropertyKind::Normal,
                                    ..Default::default()
                                });
                            }
                            // This implements
                            //  <div {"foo"} />
                            //  <div {'foo'} />
                            //  ->
                            //  <div foo="foo" />
                            // note: template literals are not supported, operations on strings are not supported either
                            T::TStringLiteral => {
                                let key_loc = p.lexer.loc();
                                let key_str = p.lexer.to_e_string()?;
                                let key = p.new_expr(key_str, key_loc);
                                p.lexer.next()?;
                                props.push(G::Property {
                                    value: Some(key),
                                    key: Some(key),
                                    kind: G::PropertyKind::Normal,
                                    ..Default::default()
                                });
                            }

                            _ => p.lexer.unexpected()?,
                        }

                        p.lexer.next_inside_jsx_element()?;
                    }
                    _ => {
                        break 'parse_attributes;
                    }
                }
            }

            if props.len() > 1 && p.warns_about_weird_code() {
                p.warn_about_duplicate_jsx_attributes(&props);
            }
            properties = AstAlloc::vec_from_iter(props);
        }

        // People sometimes try to use the output of "JSON.stringify()" as a JSX
        // attribute when automatically-generating JSX code. Doing so is incorrect
        // because JSX strings work like XML instead of like JS (since JSX is XML-in-
        // JS). Specifically, using a backslash before a quote does not cause it to
        // be escaped:
        //
        //   JSX ends the "content" attribute here and sets "content" to 'some so-called \\'
        //                                          v
        //         <Button content="some so-called \"button text\"" />
        //                                                      ^
        //       There is no "=" after the JSX attribute "text", so we expect a ">"
        //
        // This code special-cases this error to provide a less obscure error message.
        if p.lexer.token == T::TSyntaxError
            && p.lexer.raw() == b"\\"
            && previous_string_with_backslash_loc.start > 0
        {
            let r = p.lexer.range();
            // Not dealing with this right now.
            p.log().add_range_error(
                Some(p.source),
                r,
                b"Invalid JSX escape - use XML entity codes quotes or pass a JavaScript string instead",
            );
            return Err(crate::Error::SyntaxError);
        }

        // A slash here is a self-closing element
        if p.lexer.token == T::TSlash {
            let close_tag_loc = p.lexer.loc();
            // Use NextInsideJSXElement() not Next() so we can parse ">>" as ">"

            p.lexer.next_inside_jsx_element()?;

            if p.lexer.token != T::TGreaterThan {
                p.lexer.expected(T::TGreaterThan)?;
            }

            return Ok(p.new_expr(
                E::JSXElement {
                    tag: tag.expr,
                    properties,
                    flags,
                    close_tag_loc,
                    ..Default::default()
                },
                loc,
            ));
        }

        // Use ExpectJSXElementChild() so we parse child strings
        p.lexer.expect_jsx_element_child(T::TGreaterThan)?;
        let mut children: Vec<Expr> = Vec::new();

        loop {
            match p.lexer.token {
                T::TStringLiteral => {
                    // Skip this token if it turned out to be empty after trimming
                    if p.options.jsx.preserve || !p.lexer.is_empty_jsx_text() {
                        p.warn_about_invalid_jsx_text();
                        children.push(p.jsx_text(loc)?);
                    }
                    p.lexer.next_jsx_element_child()?;
                }
                T::TOpenBrace => {
                    // Use Next() instead of NextJSXElementChild() here since the next token is an expression
                    p.lexer.next()?;

                    let is_spread = p.lexer.token == T::TDotDotDot;
                    if is_spread {
                        p.lexer.next()?;
                    }

                    // The expression is optional, and may be absent
                    if is_spread || p.lexer.token != T::TCloseBrace {
                        let mut item = p.parse_jsx_expr(Level::Lowest)?;
                        if is_spread {
                            let loc = if p.options.jsx.preserve {
                                item.loc
                            } else {
                                loc
                            };
                            item = p.new_expr(E::Spread { value: item }, loc);
                        }
                        children.push(item);
                    } else {
                        children.push(p.new_expr(E::Missing {}, p.lexer.loc()));
                    }

                    // Use ExpectJSXElementChild() so we parse child strings
                    p.lexer.expect_jsx_element_child(T::TCloseBrace)?;
                }
                T::TLessThan => {
                    let less_than_loc = p.lexer.loc();
                    p.lexer.next_inside_jsx_element()?;

                    if p.lexer.token != T::TSlash {
                        // This is a child element

                        let child = Self::parse_jsx_element(p, less_than_loc)?;
                        children.push(child);

                        // The call to parseJSXElement() above doesn't consume the last
                        // TGreaterThan because the caller knows what Next() function to call.
                        // Use NextJSXElementChild() here since the next token is an element
                        // child.
                        p.lexer.next_jsx_element_child()?;
                        continue;
                    }

                    // This is the closing element
                    p.lexer.next_inside_jsx_element()?;
                    let end_tag = p.parse_jsx_tag()?;

                    if end_tag.name != tag.name {
                        p.log().add_range_error_fmt_with_note(
                            Some(p.source),
                            end_tag.range,
                            format_args!(
                                "Expected closing JSX tag to match opening tag \"<{}>\"",
                                BStr::new(tag.name)
                            ),
                            format_args!("Opening tag here:"),
                            tag.range,
                        );
                        return Err(crate::Error::SyntaxError);
                    }

                    if p.lexer.token != T::TGreaterThan {
                        p.lexer.expected(T::TGreaterThan)?;
                    }

                    return Ok(p.new_expr(
                        E::JSXElement {
                            tag: tag.expr,
                            children: AstAlloc::vec_from_iter(children),
                            properties,
                            flags,
                            close_tag_loc: end_tag.range.loc,
                        },
                        loc,
                    ));
                }
                _ => {
                    p.lexer.unexpected()?;
                    return Err(crate::Error::SyntaxError);
                }
            }
        }
    }
}
