//! JSX that the parser preserved.

use crate::__gated_printer::Printer;
use crate::{ExprFlag, WriterTrait};
use bun_ast::op::Level;
use bun_ast::{E, Expr, ExprData, G, Loc, Ref, flags};
use bun_core::strings;

/// Bun's `{a["b c"]}` shorthand can name a prop that an attribute cannot.
fn is_attribute_name(name: &[u8]) -> bool {
    let name: Vec<u8> = (name.iter().enumerate())
        .map(|(i, &c)| if i > 0 && c == b'-' { b'_' } else { c })
        .collect();
    strings::count_char(&name, b':') <= 1
        && strings::split(&name, b":").all(crate::lexer::is_identifier)
}

impl<W: WriterTrait> Printer<'_, W> {
    /// Not `print_symbol`: a JSX name cannot contain an escape sequence.
    fn print_jsx_symbol(&mut self, ref_: Ref) {
        let name = self.name_for_symbol(ref_);
        self.print(name);
    }

    fn print_jsx_tag(&mut self, tag: Option<Expr>) {
        let Some(mut tag) = tag else {
            return;
        };
        let mut members = Vec::new();
        while let ExprData::EDot(dot) = tag.data {
            members.push(dot);
            tag = dot.target;
        }

        self.add_source_mapping(tag.loc);
        match tag.data {
            ExprData::EString(name) => self.print(name.slice8()),
            ExprData::EIdentifier(id) => self.print_jsx_symbol(id.ref_),
            ExprData::EImportIdentifier(id) => {
                let symbols = self.symbols();
                let symbol = symbols.get_const(symbols.follow(id.ref_));
                match symbol.is_some_and(|symbol| symbol.namespace_alias.is_some()) {
                    true => self.print_expr(tag, Level::Lowest, ExprFlag::none()),
                    false => self.print_jsx_symbol(id.ref_),
                }
            }
            _ => self.print_expr(tag, Level::Lowest, ExprFlag::none()),
        }

        for dot in members.iter().rev() {
            self.print(b".");
            self.add_source_mapping(dot.name_loc);
            self.print(dot.name.slice());
        }
    }

    fn print_jsx_expression(&mut self, open: &[u8], value: Expr) {
        self.print(open);
        self.print_expr_comments_at_loc(value.loc);
        self.print_expr(value, Level::Comma, ExprFlag::none());
        self.print(b"}");
    }

    fn print_jsx_attribute(&mut self, property: &G::Property) {
        let Some(value) = property.value else {
            return;
        };
        let Some(key) = property.key else {
            return self.print_jsx_expression(b"{...", value);
        };

        match key.data {
            ExprData::EString(name) if name.is_utf8() && is_attribute_name(name.slice8()) => {
                self.add_source_mapping(key.loc);
                self.print(name.slice8());
            }
            _ => {
                self.print(b"{...{");
                self.print_property(property);
                self.print(b"}}");
                return;
            }
        }

        match value.data {
            // Implicit "true" value
            ExprData::EBoolean(_) if property.flags.contains(flags::Property::WasShorthand) => {}
            ExprData::EJsxText(_) => {
                self.print(b"=");
                self.print_expr(value, Level::Lowest, ExprFlag::none());
            }
            _ => self.print_jsx_expression(b"={", value),
        }
    }

    #[cold]
    #[inline(never)]
    pub(crate) fn print_jsx_element(&mut self, loc: Loc, e: &E::JSXElement, level: Level) {
        // TypeScript does not parse "<a />.b", and "a<<b />" is a shift
        let wrap = level.gte(Level::Postfix)
            || (self.writer.written() > 0 && self.writer.prev_char() == b'<');
        if wrap {
            self.print(b"(");
        }

        self.add_source_mapping(loc);
        self.print(b"<");
        self.print_jsx_tag(e.tag);

        let is_multi_line = e.flags.contains(flags::JSXElement::IsTagMultiLine)
            && !e.properties.is_empty()
            && !self.options.minify_whitespace;
        if is_multi_line {
            self.indent();
        }
        for property in e.properties.iter() {
            if is_multi_line {
                self.print_newline();
                self.print_indent();
            } else {
                self.print(b" ");
            }
            self.print_jsx_attribute(property);
        }
        if is_multi_line {
            self.unindent();
            self.print_newline();
            self.print_indent();
        }

        if e.tag.is_some() && e.children.is_empty() {
            if !is_multi_line {
                self.print_space();
            }
            self.add_source_mapping(e.close_tag_loc);
            self.print(b"/>");
        } else {
            self.print(b">");
            for &child in e.children.iter() {
                match child.data {
                    ExprData::EJsxElement(_) | ExprData::EJsxText(_) => {
                        self.print_expr(child, Level::Lowest, ExprFlag::none());
                    }
                    _ => self.print_jsx_expression(b"{", child),
                }
            }
            self.add_source_mapping(e.close_tag_loc);
            self.print(b"</");
            self.print_jsx_tag(e.tag);
            self.print(b">");
        }

        if wrap {
            self.print(b")");
        }
    }
}
