mod functions;
mod jsx;

use bun_core::fmt::pow10_exp_1e4_to_1e9;
use bun_core::identifier::is_identifier;
use bun_core::printer::{StringSyntax, write_pre_quoted_string};
use bun_core::strings::{CodepointIterator, Cursor, Encoding, index_of, index_of_char_usize};
use bun_sema::atom::{Atom, known};
use bun_sema::bind::{Binding, FnOwner, InitialState, Parent, PatParent};
use bun_sema::fold::{Constant, FoldedValue};
use bun_sema::hir::{
    BinOp, Call, Chain, ExprFlags, ExprId, ExprKind, Flags, FnBody, FnId, FnKind, NameKind,
    NodeData, PatId, PatKind, PropId, PropKey, PropKind, StmtId, StmtKind, UnOp, VarDeclId,
    VarKind, end_of_expr, start_of,
};
use bun_sema::program::{FileId, Sym};
use bun_sort::SortByNumber;
use rustc_hash::FxHashMap;
use smallvec::{SmallVec, smallvec};
use std::cell::Cell;

pub(in crate::lower) use self::functions::PrintedFunctions;
use self::functions::WholeFunctions;
use super::expression::is_link_in_brackets;
use super::{FileLowering, FunctionLowering};
use crate::ir::generated::QuotedSource;
use crate::load::SourceKind;
use crate::load::hoisted_mocks::is_namespace_of_hoisted_import;
use crate::load::objects_created_below::{is_created_below, written_name_of_prototype};
use crate::load::test_runner_names::{skip_to_written_use, written_name_of_local};
use crate::modules::ImportBinding;

#[derive(Default)]
pub(in crate::lower) struct QuotedSources {
    text: Vec<u8>,
    places: FxHashMap<ExprId, (u32, u32)>,
    places_of_patterns: PlacesOfPatterns,
    is_printed: Vec<u64>,
    quoted: Vec<QuotedSource>,
    quoted_in_parts: Vec<QuotedSource>,
    line: Cell<Option<(usize, usize)>>,
    fails_after_tail_call: FxHashMap<(FileId, FnId), bool>,
}

pub(in crate::lower) struct QuotedInPart {
    text: Vec<u8>,
    quoted: Vec<QuotedSource>,
}

impl QuotedSources {
    fn keep(&mut self, printed: PrintedSource) -> Option<(u32, u32)> {
        let PrintedSource {
            text,
            places,
            places_of_patterns,
            start,
            gaps,
        } = printed;
        let end = text.len();
        self.text = text;
        self.places = places;
        self.places_of_patterns = places_of_patterns;
        (gaps == 0).then_some((start as u32, end as u32))
    }
}

fn merge_by_position(own: Vec<QuotedSource>, mut of_parts: Vec<QuotedSource>) -> Vec<QuotedSource> {
    if !of_parts.is_sorted_by_key(|quoted| quoted.position) {
        of_parts.sort_by_u32(|quoted| quoted.position);
    }
    let mut merged = Vec::with_capacity(own.len() + of_parts.len());
    let mut own = own.into_iter().peekable();
    for quoted in of_parts {
        while let Some(before) = own.next_if(|it| it.position <= quoted.position) {
            merged.push(before);
        }
        merged.push(quoted);
    }
    merged.extend(own);
    merged
}

#[derive(Default)]
struct PlacesOfPatterns {
    bound: FxHashMap<PatId, (u32, u32)>,
    assigned: FxHashMap<ExprId, (u32, u32)>,
}

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
enum Level {
    Lowest,
    Comma,
    Spread,
    Yield,
    Assign,
    Conditional,
    NullishCoalescing,
    LogicalOr,
    LogicalAnd,
    BitwiseOr,
    BitwiseXor,
    BitwiseAnd,
    Equals,
    Compare,
    Shift,
    Add,
    Multiply,
    Exponentiation,
    Prefix,
    Postfix,
    New,
    Call,
}

impl Level {
    const ALL: [Level; 22] = [
        Level::Lowest,
        Level::Comma,
        Level::Spread,
        Level::Yield,
        Level::Assign,
        Level::Conditional,
        Level::NullishCoalescing,
        Level::LogicalOr,
        Level::LogicalAnd,
        Level::BitwiseOr,
        Level::BitwiseXor,
        Level::BitwiseAnd,
        Level::Equals,
        Level::Compare,
        Level::Shift,
        Level::Add,
        Level::Multiply,
        Level::Exponentiation,
        Level::Prefix,
        Level::Postfix,
        Level::New,
        Level::Call,
    ];

    fn below(self) -> Level {
        Level::ALL[(self as usize).saturating_sub(1)]
    }
}

#[derive(Copy, Clone, Default)]
enum Within {
    #[default]
    Other,
    ExpressionWithoutIn,
    /// With where the `new` starts.
    CalleeOfNew(usize),
    /// The tag of a template in such a callee.
    TagInNew(usize),
}

#[derive(Copy, Clone, Default)]
struct Around {
    within: Within,
    has_parent_outside_chain: bool,
}

impl Around {
    fn forbidding_in(forbids_in: bool) -> Around {
        Around {
            within: match forbids_in {
                true => Within::ExpressionWithoutIn,
                false => Within::Other,
            },
            has_parent_outside_chain: false,
        }
    }

    fn forbids_in(self) -> bool {
        matches!(self.within, Within::ExpressionWithoutIn)
    }

    fn forbids_call(self) -> bool {
        matches!(self.within, Within::CalleeOfNew(_))
    }

    fn start_of_new(self) -> Option<usize> {
        match self.within {
            Within::CalleeOfNew(start) | Within::TagInNew(start) => Some(start),
            Within::Other | Within::ExpressionWithoutIn => None,
        }
    }
}

fn level_and_text_of(op: BinOp) -> (Level, &'static [u8]) {
    match op {
        BinOp::Add => (Level::Add, b"+"),
        BinOp::Sub => (Level::Add, b"-"),
        BinOp::Mul => (Level::Multiply, b"*"),
        BinOp::Div => (Level::Multiply, b"/"),
        BinOp::Rem => (Level::Multiply, b"%"),
        BinOp::Pow => (Level::Exponentiation, b"**"),
        BinOp::Shl => (Level::Shift, b"<<"),
        BinOp::Shr => (Level::Shift, b">>"),
        BinOp::UShr => (Level::Shift, b">>>"),
        BinOp::BitAnd => (Level::BitwiseAnd, b"&"),
        BinOp::BitOr => (Level::BitwiseOr, b"|"),
        BinOp::BitXor => (Level::BitwiseXor, b"^"),
        BinOp::Lt => (Level::Compare, b"<"),
        BinOp::Le => (Level::Compare, b"<="),
        BinOp::Gt => (Level::Compare, b">"),
        BinOp::Ge => (Level::Compare, b">="),
        BinOp::EqEq => (Level::Equals, b"=="),
        BinOp::NotEq => (Level::Equals, b"!="),
        BinOp::EqEqEq => (Level::Equals, b"==="),
        BinOp::NotEqEq => (Level::Equals, b"!=="),
        BinOp::In => (Level::Compare, b"in"),
        BinOp::Instanceof => (Level::Compare, b"instanceof"),
        BinOp::And => (Level::LogicalAnd, b"&&"),
        BinOp::Or => (Level::LogicalOr, b"||"),
        BinOp::Nullish => (Level::NullishCoalescing, b"??"),
        BinOp::Comma => (Level::Comma, b","),
    }
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum Purpose {
    Quote,
    QuoteOfAssignedPattern,
    Functions,
}

struct Printer<'f, 'a, 'c, 'p, 's> {
    file: &'f FileLowering<'a, 'c, 'p, 's>,
    text: Vec<u8>,
    places: FxHashMap<ExprId, (u32, u32)>,
    places_of_patterns: PlacesOfPatterns,
    purpose: Purpose,
    minifies_syntax: bool,
    gaps: u32,
    end_of_number: usize,
    place_of_decimal: (usize, usize),
    start: usize,
    start_of_statement: usize,
    start_of_arrow_body: usize,
    whole: WholeFunctions<'f>,
}

struct PrintedSource {
    text: Vec<u8>,
    places: FxHashMap<ExprId, (u32, u32)>,
    places_of_patterns: PlacesOfPatterns,
    start: usize,
    gaps: u32,
}

enum PrintedOperand {
    Left(Constant),
    Right,
}

struct OpenOperator {
    expression: ExprId,
    op: BinOp,
    right: ExprId,
    right_level: Level,
    beside: Around,
    start: usize,
    wraps: bool,
    gaps: u32,
}

fn is_part_of_name(byte: u8) -> bool {
    byte == b'_' || byte == b'$' || byte >= 0x80 || byte.is_ascii_alphanumeric()
}

/// The name `café` is printed as `caf\u{e9}`.
fn ends_in_name(text: &[u8]) -> bool {
    match text {
        [rest @ .., b'}'] => {
            let digits = rest.iter().rev().take_while(|it| it.is_ascii_hexdigit());
            rest[..rest.len() - digits.count()].ends_with(b"\\u{")
        }
        [.., last] => is_part_of_name(*last),
        [] => false,
    }
}

fn is_truthy(constant: Constant, is_empty: impl FnOnce(Atom) -> bool) -> Option<bool> {
    Some(match constant {
        Constant::Undefined | Constant::Null => false,
        Constant::Boolean(value) => value,
        Constant::Number(number) => number != 0.0 && !number.is_nan(),
        Constant::String(text) => !is_empty(text),
        Constant::BigInt(_) => return None,
    })
}

impl<'f, 'a, 'c, 'p, 's> Printer<'f, 'a, 'c, 'p, 's> {
    fn new(file: &'f mut FileLowering<'a, 'c, 'p, 's>) -> Printer<'f, 'a, 'c, 'p, 's> {
        let text = core::mem::take(&mut file.quoted_sources.text);
        let start = text.len();
        Printer {
            text,
            places: core::mem::take(&mut file.quoted_sources.places),
            places_of_patterns: core::mem::take(&mut file.quoted_sources.places_of_patterns),
            purpose: Purpose::Quote,
            minifies_syntax: file.inputs.options.removable.minifies_syntax(),
            file,
            gaps: 0,
            end_of_number: usize::MAX,
            place_of_decimal: (0, 0),
            start,
            start_of_statement: usize::MAX,
            start_of_arrow_body: usize::MAX,
            whole: WholeFunctions::default(),
        }
    }

    fn of_functions(file: &'f FileLowering<'a, 'c, 'p, 's>) -> Printer<'f, 'a, 'c, 'p, 's> {
        Printer {
            file,
            text: Vec::new(),
            places: FxHashMap::default(),
            places_of_patterns: PlacesOfPatterns::default(),
            purpose: Purpose::Functions,
            minifies_syntax: false,
            gaps: 0,
            end_of_number: usize::MAX,
            place_of_decimal: (0, 0),
            start: 0,
            start_of_statement: usize::MAX,
            start_of_arrow_body: usize::MAX,
            whole: WholeFunctions::default(),
        }
    }

    fn prints_functions(&self) -> bool {
        self.purpose == Purpose::Functions
    }

    fn finish(self) -> PrintedSource {
        PrintedSource {
            text: self.text,
            places: self.places,
            places_of_patterns: self.places_of_patterns,
            start: self.start,
            gaps: self.gaps,
        }
    }
}

impl Printer<'_, '_, '_, '_, '_> {
    fn minifies_syntax(&self) -> bool {
        self.minifies_syntax
    }

    fn brace_would_open_block(&self) -> bool {
        self.text.len() == self.start_of_statement || self.text.len() == self.start_of_arrow_body
    }

    fn space_before_name(&mut self) {
        if ends_in_name(&self.text[self.start..]) {
            self.text.push(b' ');
        }
    }

    fn word(&mut self, word: &[u8]) {
        self.space_before_name();
        self.text.extend_from_slice(word);
    }

    #[inline]
    fn few_characters(&mut self, characters: &[u8]) {
        for &character in characters {
            self.text.push(character);
        }
    }

    /// The text of a function is minified: a space stands only between two names.
    fn print(&mut self, text: &[u8]) {
        if !self.prints_functions() {
            return self.text.extend_from_slice(text);
        }
        for word in text.split(u8::is_ascii_whitespace) {
            if word.first().is_some_and(|&first| is_part_of_name(first)) {
                self.space_before_name();
            }
            self.text.extend_from_slice(word);
        }
    }

    fn space_before_operator(&mut self, op: BinOp) {
        match op {
            BinOp::In | BinOp::Instanceof if self.text.last() == Some(&b'/') => {
                self.text.push(b' ');
            }
            BinOp::In | BinOp::Instanceof => self.space_before_name(),
            // `-->` can end a comment.
            BinOp::Gt if self.text.ends_with(b"--") => self.text.push(b' '),
            _ => {}
        }
    }

    fn word_before_operand(&mut self, word: &[u8]) {
        self.word(word);
        self.print(b" ");
    }

    fn operator(&mut self, operator: &[u8]) {
        let is_joined = matches!(operator[0], b'+' | b'-')
            && self.text[self.start..].last() == Some(&operator[0]);
        // `<!--` starts a comment.
        let starts_comment = operator == b"--" && self.text.ends_with(b"<!");
        if is_joined || starts_comment {
            self.text.push(b' ');
        }
        self.few_characters(operator);
    }

    #[inline]
    fn constant_of(&self, expression: ExprId) -> Option<Constant> {
        let (hir, decisions) = (self.file.hir, self.file.decisions());
        if !decisions.is_constant_in_bun_run(hir, expression) {
            return None;
        }
        self.constant_unless_template(expression)
    }

    fn constant_unless_template(&self, expression: ExprId) -> Option<Constant> {
        let (hir, decisions) = (self.file.hir, self.file.decisions());
        let is_template = matches!(hir[expression].kind, ExprKind::Template { .. })
            || (!self.minifies_syntax()
                && hir
                    .expr_flags(expression)
                    .contains(ExprFlags::TEMPLATE_LITERAL));
        if is_template {
            return None;
        }
        match decisions.constant(hir, expression) {
            FoldedValue::Constant(constant) | FoldedValue::ConstantOutsideDeadZone(constant) => {
                Some(constant)
            }
            FoldedValue::Unknown => None,
        }
    }

    fn is_hidden(&self, constant: Atom) -> bool {
        self.prints_functions() && self.file.may_hide_constant(constant)
    }

    /// Prints an operation that gives a constant whose name a variable hides.
    fn operation_of_constant(&mut self, operation: &[u8], own: Level, level: Level) {
        let wraps = level >= own;
        if wraps {
            self.text.push(b'(');
        }
        match operation.strip_prefix(b"-") {
            Some(operation) => {
                self.operator(b"-");
                self.text.extend_from_slice(operation);
            }
            None => self.word(operation),
        }
        if wraps {
            self.text.push(b')');
        }
    }

    fn number(&mut self, number: f64, level: Level) {
        if number.is_nan() && self.is_hidden(known::NaN) {
            return self.operation_of_constant(b"0/0", Level::Multiply, level);
        }
        if number.is_infinite() && self.is_hidden(known::Infinity) {
            let operation: &[u8] = match number.is_sign_negative() {
                true => b"-1/0",
                false => b"1/0",
            };
            return self.operation_of_constant(operation, Level::Multiply, level);
        }
        if number.is_nan() {
            return self.word(b"NaN");
        }
        if number.is_infinite() {
            let wraps = number.is_sign_negative() && level >= Level::Prefix;
            if wraps {
                self.text.push(b'(');
            }
            if number.is_sign_negative() {
                self.operator(b"-");
            }
            self.word(b"Infinity");
            if wraps {
                self.text.push(b')');
            }
            return;
        }
        if !number.is_sign_negative() {
            self.space_before_name();
            self.non_negative_number(number);
        } else if level >= Level::Prefix {
            self.text.extend_from_slice(b"(-");
            self.non_negative_number(number.abs());
            self.text.push(b')');
        } else {
            self.operator(b"-");
            self.non_negative_number(number.abs());
        }
    }

    fn non_negative_number(&mut self, number: f64) {
        if self.prints_functions()
            && let Some(text) = bun_ast::number_literal::shortest_literal(&mut [0; _], number)
        {
            self.text.extend_from_slice(text);
            if !text.iter().all(u8::is_ascii_digit) {
                return;
            }
        } else {
            append_printed_number(number, &mut self.text);
        }
        self.end_of_number = self.text.len();
    }

    fn constant(&mut self, constant: Constant, level: Level) {
        match constant {
            Constant::Undefined if self.is_hidden(known::undefined) => {
                self.operation_of_constant(b"void 0", Level::Prefix, level);
            }
            Constant::Undefined => self.word(b"undefined"),
            Constant::Null => self.word(b"null"),
            Constant::Boolean(value) => self.word(if value { b"true" } else { b"false" }),
            Constant::Number(number) => self.number(number, level),
            Constant::String(text) => {
                append_printed_string(self.file.queries.atom_bytes(text), &mut self.text);
            }
            Constant::BigInt(digits) => {
                self.word(self.file.queries.atom_bytes(digits));
                if self.text.last() != Some(&b'n') {
                    self.text.push(b'n');
                }
            }
        }
    }

    fn list(&mut self, list: impl Iterator<Item = ExprId>) {
        for (index, item) in list.enumerate() {
            if index > 0 {
                self.print(b", ");
            }
            self.expression(item, Level::Comma, Around::default());
        }
    }

    fn characters(&mut self, text: Atom, quote: u8) {
        write_pre_quoted_string(
            self.file.queries.atom_bytes(text),
            &mut self.text,
            StringSyntax::Js { quote_char: quote },
            true,
            Encoding::Utf8,
        )
        .expect("a list of bytes takes every byte");
    }

    fn pattern(&mut self, pattern: PatId) {
        if self.prints_functions() {
            return self.pattern_of_function(pattern);
        }
        let hir = self.file.hir;
        let written = hir[pattern];
        let (start, gaps) = (self.text.len(), self.gaps);
        match written.kind {
            PatKind::Missing => {}
            PatKind::Ident(name) => {
                self.space_before_name();
                append_printed_name(
                    written_name_of_local(self.file.queries.atom_bytes(name)),
                    &mut self.text,
                );
            }
            PatKind::Array(_) | PatKind::Object(_)
                if !self.file.is_on_one_line(written.pos, written.end) =>
            {
                self.gaps += 1
            }
            PatKind::Array(elements) => {
                self.text.push(b'[');
                let count = elements.len();
                for (index, element) in elements.iter().enumerate() {
                    let element = hir[element];
                    if index > 0 {
                        self.text.extend_from_slice(b", ");
                    }
                    if element.is_rest {
                        self.text.extend_from_slice(b"...");
                    }
                    self.pattern(element.pat);
                    self.default_of_pattern(element.default);
                    if index + 1 == count && matches!(hir[element.pat].kind, PatKind::Missing) {
                        self.text.push(b',');
                    }
                }
                self.text.push(b']');
            }
            PatKind::Object(properties) => {
                self.text.push(b'{');
                for (index, property) in properties.iter().enumerate() {
                    let property = hir[property];
                    self.text
                        .extend_from_slice(if index > 0 { b", " } else { b" " });
                    match property.key {
                        _ if property.is_rest => self.text.extend_from_slice(b"..."),
                        PropKey::Computed(key) => {
                            self.text.push(b'[');
                            self.expression(key, Level::Comma, Around::default());
                            self.text.extend_from_slice(b"]: ");
                        }
                        PropKey::Name(key) => {
                            let key = self.file.queries.atom_bytes(key);
                            let is_named_like_key = matches!(hir[property.value].kind, PatKind::Ident(name) if self.file.queries.atom_bytes(name) == key);
                            let kind = self.name_kind_in_pattern(property.key, property.name_kind);
                            if !(is_named_like_key && self.prints_key_as_name(key, kind)) {
                                self.key(key, kind);
                                self.text.extend_from_slice(b": ");
                            }
                        }
                        PropKey::None | PropKey::Private(_) => self.gaps += 1,
                    }
                    self.pattern(property.value);
                    self.default_of_pattern(property.default);
                }
                self.text
                    .extend_from_slice(if properties.is_empty() { b"}" } else { b" }" });
            }
        }
        let is_nested = matches!(written.kind, PatKind::Array(_) | PatKind::Object(_));
        if is_nested && self.gaps == gaps {
            let place = (start as u32, self.text.len() as u32);
            self.places_of_patterns.bound.insert(pattern, place);
        }
    }

    fn default_of_pattern(&mut self, default: ExprId) {
        if default.is_some() {
            self.print(b" = ");
            self.expression(default, Level::Comma, Around::default());
        }
    }

    fn parameters(&mut self, function: FnId) {
        let hir = self.file.hir;
        let written = hir[function];
        self.text.push(b'(');
        for (index, parameter) in written.params.iter().enumerate() {
            let parameter = hir[parameter];
            if index > 0 {
                self.print(b", ");
            }
            if parameter.flags.contains(Flags::REST) {
                self.text.extend_from_slice(b"...");
            }
            self.pattern(parameter.pat);
            self.default_of_pattern(parameter.default);
        }
        self.text.push(b')');
    }

    fn function_without_statements(&mut self, function: FnId) {
        let written = self.file.hir[function];
        if written.flags.contains(Flags::ASYNC) {
            self.word(b"async ");
        }
        if written.kind != FnKind::Arrow {
            self.word(b"function");
            if written.flags.contains(Flags::GENERATOR) {
                self.text.extend_from_slice(b"* ");
            }
            if written.name != Atom::NONE {
                self.space_before_name();
                append_printed_name(
                    written_name_of_local(self.file.queries.atom_bytes(written.name)),
                    &mut self.text,
                );
            }
        }
        self.parameters(function);
        self.text
            .extend_from_slice(if written.kind == FnKind::Arrow {
                b" => {}"
            } else {
                b" {}"
            });
    }

    fn arrow(&mut self, function: FnId, body: ExprId, forbids_in: bool) {
        if self.file.hir[function].flags.contains(Flags::ASYNC) {
            self.word(b"async ");
        }
        self.parameters(function);
        self.text.extend_from_slice(b" => ");
        self.start_of_arrow_body = self.text.len();
        let around = Around::forbidding_in(forbids_in);
        self.expression(body, Level::Comma, around);
    }

    fn member_name(&mut self, name: &[u8], starts_chain: bool, brackets: Option<u8>) {
        let Some(quote) = brackets else {
            if starts_chain {
                self.text.extend_from_slice(b"?.");
            } else {
                if self.end_of_number == self.text.len() {
                    self.text.push(b' ');
                }
                self.text.push(b'.');
            }
            append_printed_name(name, &mut self.text);
            return;
        };
        self.text
            .extend_from_slice(if starts_chain { b"?.[" } else { b"[" });
        match quote {
            b'`' => {
                self.text.push(b'`');
                let syntax = StringSyntax::Js { quote_char: b'`' };
                write_pre_quoted_string(name, &mut self.text, syntax, true, Encoding::Utf8)
                    .expect("a list of bytes takes every byte");
                self.text.push(b'`');
            }
            _ => append_printed_string(name, &mut self.text),
        }
        self.text.push(b']');
    }

    fn has_dot_where_syntax_is_minified(&self, name: &[u8]) -> bool {
        self.minifies_syntax() && name.is_ascii() && is_identifier(name)
    }

    fn begin_link(&mut self, chain: Chain, around: &mut Around) -> bool {
        let wraps = is_link_in_brackets(
            chain,
            around.has_parent_outside_chain || around.forbids_call(),
        );
        if wraps {
            self.text.push(b'(');
        }
        if wraps || around.forbids_in() {
            around.within = Within::Other;
        }
        around.has_parent_outside_chain = chain == Chain::No;
        wraps
    }

    /// The key of a binding pattern never has `PreferQuotedKey`.
    fn name_kind_in_pattern(&self, key: PropKey, written_as: NameKind) -> NameKind {
        match (key, written_as) {
            (PropKey::Name(key), NameKind::StringLiteral)
                if self.file.queries.atom_bytes(key).is_ascii() =>
            {
                NameKind::Identifier
            }
            _ => written_as,
        }
    }

    fn prints_key_as_name(&self, key: &[u8], written_as: NameKind) -> bool {
        let minifies_syntax = self.file.inputs.options.removable.minifies_syntax();
        match written_as {
            NameKind::Identifier | NameKind::Jsx => is_identifier(key),
            NameKind::StringLiteral => minifies_syntax && key.is_ascii() && is_identifier(key),
            _ => false,
        }
    }

    fn key(&mut self, key: &[u8], written_as: NameKind) -> bool {
        match written_as {
            _ if self.prints_key_as_name(key, written_as) => {
                self.space_before_name();
                append_printed_name(key, &mut self.text);
                return true;
            }
            NameKind::Identifier | NameKind::StringLiteral | NameKind::Jsx => {
                append_string_literal(key, false, &mut self.text)
            }
            NameKind::NumericLiteral => self.numeric_key(key),
            NameKind::ComputedString => {
                self.text.push(b'[');
                append_printed_string(key, &mut self.text);
                self.text.push(b']');
            }
            NameKind::ComputedNumber => {
                self.text.push(b'[');
                self.numeric_key(key);
                self.text.push(b']');
            }
        }
        false
    }

    fn numeric_key(&mut self, key: &[u8]) {
        match core::str::from_utf8(key)
            .ok()
            .and_then(|key| key.parse().ok())
        {
            Some(number) => self.number(number, Level::Lowest),
            None => self.word(key),
        }
    }

    fn property(&mut self, property: PropId) {
        let hir = self.file.hir;
        let property = hir[property];
        match (property.kind, property.key) {
            (PropKind::Spread, _) => {
                self.text.extend_from_slice(b"...");
                self.expression(property.value, Level::Comma, Around::default());
            }
            (PropKind::Init | PropKind::Shorthand, PropKey::Name(key)) => {
                let value = self.file.skip_to_written_expression(property.value);
                let text = self.file.queries.atom_bytes(key);
                let is_named_like_key = match self.file.written_name_of_hoisted_import(value) {
                    Some(written) => written == text,
                    None => {
                        matches!(hir[value].kind, ExprKind::Ident(name) if written_name_of_local(self.file.queries.atom_bytes(name)) == text)
                            && self.constant_of(value).is_none()
                    }
                };
                if self.prints_functions()
                    && property.kind == PropKind::Shorthand
                    && matches!(hir[value].kind, ExprKind::Assign { .. })
                {
                    return self.expression(value, Level::Comma, Around::default());
                }
                let is_name = self.key(text, property.name_kind);
                let sets_prototype = key == known::__proto__ && property.kind == PropKind::Init;
                if is_name && is_named_like_key && !sets_prototype {
                    return;
                }
                self.print(b": ");
                self.expression(property.value, Level::Comma, Around::default());
            }
            (PropKind::Init, PropKey::Computed(key)) => {
                self.text.push(b'[');
                self.expression(key, Level::Comma, Around::default());
                self.print(b"]: ");
                self.expression(property.value, Level::Comma, Around::default());
            }
            _ => self.gaps += 1,
        }
    }

    fn call(&mut self, site: Call, mut around: Around, level: Level) -> (usize, bool) {
        let mut wraps = level >= Level::New || around.forbids_call();
        wraps |= is_link_in_brackets(site.chain, around.has_parent_outside_chain);
        if wraps {
            self.text.push(b'(');
        }
        let start = self.text.len();
        around = Around {
            has_parent_outside_chain: site.chain == Chain::No,
            ..Around::default()
        };
        self.expression(site.callee, Level::Postfix, around);
        if site.chain == Chain::Start {
            self.text.extend_from_slice(b"?.");
        }
        self.text.push(b'(');
        self.list(self.file.hir.ids(site.args));
        self.text.push(b')');
        (start, wraps)
    }

    /// Finds the one operand that is printed where a constant stands on the left of `&&`, `||` or `??`.
    fn find_printed_operand(&self, op: BinOp, left: ExprId) -> Option<PrintedOperand> {
        if !matches!(op, BinOp::And | BinOp::Or | BinOp::Nullish) {
            return None;
        }
        let constant = self.constant_of(self.file.skip_type_syntax(left))?;
        let is_empty = |text: Atom| self.file.queries.atom_bytes(text).is_empty();
        let prints_right = match op {
            BinOp::And => is_truthy(constant, is_empty)?,
            BinOp::Or => !is_truthy(constant, is_empty)?,
            _ => matches!(constant, Constant::Undefined | Constant::Null),
        };
        Some(match prints_right {
            true => PrintedOperand::Right,
            false => PrintedOperand::Left(constant),
        })
    }

    /// `true ? a : b` and `true && a` are printed as `a`.
    fn skip_to_printed_operand(&self, mut expression: ExprId) -> ExprId {
        let hir = self.file.hir;
        let is_empty = |text: Atom| self.file.queries.atom_bytes(text).is_empty();
        loop {
            expression = self.file.skip_type_syntax(expression);
            expression = match hir[expression].kind {
                ExprKind::Cond { test, branches } => {
                    let test = self.constant_of(self.file.skip_type_syntax(test));
                    match test.and_then(|test| is_truthy(test, is_empty)) {
                        Some(true) => hir.branches(branches).yes,
                        Some(false) => hir.branches(branches).no,
                        None => return expression,
                    }
                }
                ExprKind::Binary { op, left, right } => match self.find_printed_operand(op, left) {
                    Some(PrintedOperand::Right) => right,
                    Some(PrintedOperand::Left(_)) => left,
                    None => return expression,
                },
                _ => return expression,
            };
        }
    }

    fn operators(&mut self, mut expression: ExprId, mut level: Level, mut around: Around) {
        let hir = self.file.hir;
        let mut open: SmallVec<[OpenOperator; 2]> = SmallVec::new();
        loop {
            expression = self.file.skip_type_syntax(expression);
            let ExprKind::Binary {
                op,
                mut left,
                mut right,
            } = hir[expression].kind
            else {
                self.expression(expression, level, around);
                break;
            };
            let is_constant =
                |operand| (self.constant_of(self.file.skip_type_syntax(operand))).is_some();
            if self.prints_functions()
                && matches!(
                    op,
                    BinOp::EqEq | BinOp::NotEq | BinOp::EqEqEq | BinOp::NotEqEq
                )
                && is_constant(left)
                && !is_constant(right)
            {
                core::mem::swap(&mut left, &mut right);
            }
            if hir.copied_factory_of(expression).is_some() {
                expression = right;
                continue;
            }
            if let Some(constant) = self.constant_of(expression) {
                self.skip_replaced_texts_of(expression);
                self.constant(constant, level);
                break;
            }
            match self.find_printed_operand(op, left) {
                Some(PrintedOperand::Right) => {
                    if self.skip_replaced_texts_beside(right, expression) {
                        self.reference_as_value(right);
                        break;
                    }
                    expression = right;
                    continue;
                }
                Some(PrintedOperand::Left(constant)) => {
                    self.skip_replaced_texts_of(expression);
                    self.constant(constant, level);
                    break;
                }
                None => {}
            }
            let names_callee = || {
                matches!(
                    hir[self.file.skip_type_syntax(right)].kind,
                    ExprKind::Dot { .. } | ExprKind::Index { .. } | ExprKind::Ident(_)
                )
            };
            if op == BinOp::Comma
                && self.minifies_syntax()
                && self.constant_of(self.file.skip_type_syntax(left)).is_some()
                && !names_callee()
            {
                expression = right;
                continue;
            }
            let own = level_and_text_of(op).0;
            let begins_with_literal = self.brace_would_open_block()
                && matches!(
                    hir[self.file.skip_type_syntax(left)].kind,
                    ExprKind::Object(_)
                );
            let wraps =
                level >= own || (op == BinOp::In && around.forbids_in()) || begins_with_literal;
            if wraps {
                self.text.push(b'(');
            }
            let (mut left_level, mut right_level) = (own.below(), own.below());
            match op {
                BinOp::Pow => left_level = own,
                BinOp::Comma => {}
                _ => right_level = own,
            }
            let is_and_or_or = |operand: ExprId| {
                matches!(
                    hir[self.skip_to_printed_operand(operand)].kind,
                    ExprKind::Binary {
                        op: BinOp::And | BinOp::Or,
                        ..
                    }
                )
            };
            if op == BinOp::Nullish {
                if is_and_or_or(left) {
                    left_level = Level::Prefix;
                }
                if is_and_or_or(right) {
                    right_level = Level::Prefix;
                }
            }
            if op == BinOp::Pow {
                let base = self.skip_to_printed_operand(left);
                let is_prefixed = matches!(
                    hir[base].kind,
                    ExprKind::Await(_)
                        | ExprKind::Unary {
                            op: UnOp::Plus
                                | UnOp::Minus
                                | UnOp::BitNot
                                | UnOp::Not
                                | UnOp::Typeof
                                | UnOp::Void
                                | UnOp::Delete,
                            ..
                        }
                );
                if is_prefixed
                    || self.constant_of(base).is_some()
                    || self.whole.enum_member_values.contains_key(&base)
                {
                    left_level = Level::Call;
                }
            }
            let beside = Around::forbidding_in(around.forbids_in() || wraps);
            open.push(OpenOperator {
                expression,
                op,
                right,
                right_level,
                beside,
                start: self.text.len(),
                wraps,
                gaps: self.gaps,
            });
            if let ExprKind::PrivateIdentifier(name) = hir[left].kind
                && op == BinOp::In
            {
                let shown = self.file.name_shown_at(left, name);
                append_printed_name(&shown, &mut self.text);
                self.find_replaced_text(hir[left].pos, hir[left].end);
                break;
            }
            (expression, level, around) = (left, left_level, beside);
        }
        while let Some(operator) = open.pop() {
            if operator.op != BinOp::Comma {
                self.print(b" ");
            }
            if self.prints_functions() {
                self.space_before_operator(operator.op);
            }
            self.few_characters(level_and_text_of(operator.op).1);
            self.print(b" ");
            match operator.op == BinOp::NotEq && self.is_undefined(operator.right) {
                true if self.prints_functions() => self.word(b"null"),
                _ => self.expression(operator.right, operator.right_level, operator.beside),
            }
            let end = self.text.len();
            if operator.wraps {
                self.text.push(b')');
            }
            if matches!(operator.op, BinOp::In | BinOp::Instanceof)
                && self.gaps == operator.gaps
                && !self.prints_functions()
            {
                self.places
                    .insert(operator.expression, (operator.start as u32, end as u32));
            }
        }
    }

    fn unary(&mut self, op: UnOp, operand: ExprId, level: Level) -> (usize, bool) {
        let is_postfix = matches!(op, UnOp::PostInc | UnOp::PostDec);
        let wraps = level
            >= if is_postfix {
                Level::Postfix
            } else {
                Level::Prefix
            };
        if wraps {
            self.text.push(b'(');
        }
        let start = self.text.len();
        match op {
            UnOp::PostInc | UnOp::PostDec => {
                self.expression(operand, Level::Postfix.below(), Around::default());
                self.text
                    .extend_from_slice(if op == UnOp::PostInc { b"++" } else { b"--" });
                return (start, wraps);
            }
            UnOp::Typeof => self.word_before_operand(b"typeof"),
            UnOp::Void => self.word_before_operand(b"void"),
            UnOp::Delete => self.word_before_operand(b"delete"),
            UnOp::Plus => self.operator(b"+"),
            UnOp::Minus => self.operator(b"-"),
            UnOp::BitNot => self.operator(b"~"),
            UnOp::Not => self.operator(b"!"),
            UnOp::PreInc => self.operator(b"++"),
            UnOp::PreDec => self.operator(b"--"),
        }
        let constant = self.constant_of(self.file.skip_to_written_expression(operand));
        let is_printed_as_name = match constant {
            Some(Constant::Undefined) => true,
            Some(Constant::Number(number)) => !number.is_finite(),
            _ => false,
        };
        let start_of_operand = self.text.len();
        self.place_of_decimal = (0, 0);
        match op == UnOp::Delete && is_printed_as_name {
            // Strict code may not delete a name.
            true => self.operation_of_constant(b"void 0", Level::Prefix, Level::Prefix.below()),
            false => self.expression(operand, Level::Prefix.below(), Around::default()),
        }
        if op == UnOp::Minus && self.place_of_decimal == (start_of_operand, self.text.len()) {
            self.after_sign_and_decimal(start, operand);
        }
        (start, wraps)
    }

    /// `-1m` is a literal, and `-(true ? 1m : 0)` is none.
    #[cold]
    fn after_sign_and_decimal(&mut self, start: usize, operand: ExprId) {
        if self.file.hir.is_decimal_literal(operand) {
            self.place_of_decimal.0 = start;
            return;
        }
        let literal = self.text.split_off(self.place_of_decimal.0);
        self.print(b"(0, ");
        self.text.extend_from_slice(literal.trim_ascii_start());
        self.text.push(b')');
    }

    fn expression(&mut self, expression: ExprId, level: Level, mut around: Around) {
        let hir = self.file.hir;
        let expression = self.file.skip_to_written_expression(expression);
        if self.prints_functions() && self.expression_of_function(expression, level, around) {
            return;
        }
        let imported_name = self.file.written_name_of_hoisted_import(expression);
        if imported_name.is_none()
            && let Some(constant) = self.constant_of(expression)
        {
            self.skip_replaced_texts_of(expression);
            return self.constant(constant, level);
        }
        let gaps = self.gaps;
        let whole = |printer: &Printer<'_, '_, '_, '_, '_>| (printer.text.len(), false);
        let (start, wraps) = match hir[expression].kind {
            ExprKind::Ident(_) | ExprKind::Dot { .. } if imported_name.is_some() => {
                self.space_before_name();
                let start = whole(self);
                append_printed_name(imported_name.unwrap_or_default(), &mut self.text);
                start
            }
            ExprKind::Missing => whole(self),
            ExprKind::Ident(name) => {
                let written = written_name_of_local(self.file.queries.atom_bytes(name));
                if written.starts_with(b"%") {
                    self.gaps += 1;
                    whole(self)
                } else {
                    self.space_before_name();
                    let start = whole(self);
                    match self.prints_functions() {
                        true => append_printed_name(written, &mut self.text),
                        false => {
                            let file = &self.file;
                            file.append_written_identifier(expression, written, &mut self.text);
                        }
                    }
                    start
                }
            }
            ExprKind::This => {
                self.word(b"this");
                whole(self)
            }
            ExprKind::Super => {
                self.word(b"super");
                whole(self)
            }
            ExprKind::ImportMeta => {
                self.word(b"import.meta");
                whole(self)
            }
            ExprKind::NewTarget(_) => {
                self.word(b"new.target");
                whole(self)
            }
            ExprKind::Decimal(text) => {
                self.space_before_name();
                let start = whole(self);
                self.text
                    .extend_from_slice(self.file.queries.atom_bytes(text));
                self.text.push(b'm');
                self.place_of_decimal = (start.0, self.text.len());
                start
            }
            ExprKind::Regex { .. } => {
                if !self.prints_functions() {
                    self.space_before_name();
                }
                if self.text.last() == Some(&b'/') {
                    self.text.push(b' ');
                }
                let start = whole(self);
                let characters = CodepointIterator::init(
                    &hir.text[hir[expression].pos as usize..hir[expression].end as usize],
                );
                let mut cursor = Cursor::default();
                while characters.next(&mut cursor) {
                    match (u8::try_from(cursor.c), char::from_u32(cursor.c as u32)) {
                        (Ok(character), _) if character.is_ascii() => self.text.push(character),
                        (_, Some(character)) => {
                            super::context::pop_unpaired_backslash(&mut self.text);
                            for unit in character.encode_utf16(&mut [0; 2]) {
                                self.text
                                    .extend_from_slice(format!("\\u{unit:04X}").as_bytes());
                            }
                        }
                        (_, None) => self.gaps += 1,
                    }
                }
                start
            }
            ExprKind::Spread(operand) => {
                self.text.extend_from_slice(b"...");
                self.expression(operand, Level::Comma, Around::default());
                whole(self)
            }
            ExprKind::Dot {
                obj, name, chain, ..
            } => {
                let wraps = self.begin_link(chain, &mut around);
                let start = around.start_of_new().unwrap_or(self.text.len());
                self.expression(obj, Level::Postfix, around);
                let shown = self.file.name_shown_at(expression, name);
                let name = &*shown;
                let is_of_import_meta = chain == Chain::No
                    && matches!(hir[obj].kind, ExprKind::ImportMeta)
                    && name.is_ascii()
                    && is_identifier(name);
                let stays_in_brackets = hir.is_written_in_brackets(expression)
                    && !is_of_import_meta
                    && !self.has_dot_where_syntax_is_minified(name);
                let quote = stays_in_brackets.then(|| {
                    if self.minifies_syntax() {
                        b'"'
                    } else {
                        hir.text[hir.name_pos(expression) as usize]
                    }
                });
                self.member_name(name, chain == Chain::Start, quote);
                if self.prints_functions() {
                    let name = hir.name_pos(expression);
                    self.find_replaced_text(name, hir[expression].end);
                }
                (start, wraps)
            }
            ExprKind::Index { obj, index, chain } => {
                let wraps = self.begin_link(chain, &mut around);
                let start = around.start_of_new().unwrap_or(self.text.len());
                self.expression(obj, Level::Postfix, around);
                let name = match self.constant_of(self.file.skip_type_syntax(index)) {
                    Some(Constant::String(text)) => Some(self.file.queries.atom_bytes(text)),
                    _ => None,
                };
                match name.filter(|name| self.has_dot_where_syntax_is_minified(name)) {
                    Some(name) => self.member_name(name, chain == Chain::Start, None),
                    None => {
                        self.text.extend_from_slice(if chain == Chain::Start {
                            b"?.["
                        } else {
                            b"["
                        });
                        self.expression(index, Level::Lowest, Around::default());
                        self.text.push(b']');
                    }
                }
                (start, wraps)
            }
            ExprKind::Call(site) => self.call(hir[site], around, level),
            ExprKind::New(site) if is_created_below(hir, expression) => {
                let wraps = level >= Level::New || around.forbids_call();
                if wraps {
                    self.text.push(b'(');
                }
                let start = self.text.len();
                self.word(b"Object.create(");
                self.expression(hir[site].callee, Level::Comma, Around::default());
                self.text.push(b')');
                (start, wraps)
            }
            ExprKind::New(site) => {
                let site = hir[site];
                let wraps = level >= Level::Call;
                if wraps {
                    self.text.push(b'(');
                }
                self.space_before_name();
                let start = around
                    .start_of_new()
                    .filter(|_| !wraps)
                    .unwrap_or(self.text.len());
                self.word_before_operand(b"new");
                let callee = Around {
                    within: Within::CalleeOfNew(start),
                    has_parent_outside_chain: self.prints_functions(),
                };
                self.expression(site.callee, Level::New, callee);
                if !site.args.is_empty() || level >= Level::Postfix {
                    self.text.push(b'(');
                    self.list(hir.ids(site.args));
                    self.text.push(b')');
                }
                (start, wraps)
            }
            ExprKind::Unary { op, operand } => self.unary(op, operand, level),
            ExprKind::Binary { .. } => return self.operators(expression, level, around),
            ExprKind::Assign { op, target, value } => {
                let target = self.file.skip_type_syntax(target);
                let begins_with_brace = self.brace_would_open_block()
                    && matches!(hir[target].kind, ExprKind::Object(_));
                let wraps = level >= Level::Assign || begins_with_brace;
                if wraps {
                    self.text.push(b'(');
                }
                let start = self.text.len();
                let beside = Around::forbidding_in(around.forbids_in() || wraps);
                self.expression(target, Level::Assign, beside);
                self.print(b" ");
                if let Some(op) = op {
                    self.text.extend_from_slice(level_and_text_of(op).1);
                }
                self.print(b"= ");
                self.expression(value, Level::Assign.below(), beside);
                (start, wraps)
            }
            ExprKind::Cond { test, branches }
                if let Some(is_truthy) = self
                    .constant_of(self.file.skip_type_syntax(test))
                    .and_then(|known| {
                        is_truthy(known, |text| self.file.queries.atom_bytes(text).is_empty())
                    }) =>
            {
                let branches = hir.branches(branches);
                let kept = if is_truthy { branches.yes } else { branches.no };
                if self.skip_replaced_texts_beside(kept, expression) {
                    return self.reference_as_value(kept);
                }
                return self.expression(kept, level, around);
            }
            ExprKind::Cond { test, branches } => {
                let branches = hir.branches(branches);
                let wraps = level >= Level::Conditional;
                if wraps {
                    self.text.push(b'(');
                }
                let start = self.text.len();
                let beside = Around::forbidding_in(around.forbids_in() && !wraps);
                let test = match self.prints_functions() {
                    true => self.simplify_test(test),
                    false => test,
                };
                let around_test = Around {
                    has_parent_outside_chain: around.has_parent_outside_chain,
                    ..beside
                };
                self.expression(test, Level::Conditional, around_test);
                self.print(b" ? ");
                self.expression(branches.yes, Level::Yield, Around::default());
                self.print(b" : ");
                self.expression(branches.no, Level::Yield, beside);
                (start, wraps)
            }
            ExprKind::Await(operand) => {
                let wraps = level >= Level::Prefix;
                if wraps {
                    self.text.push(b'(');
                }
                self.space_before_name();
                let start = self.text.len();
                self.word_before_operand(b"await");
                self.expression(operand, Level::Prefix.below(), Around::default());
                (start, wraps)
            }
            ExprKind::String(text) => {
                let start = self.text.len();
                self.text.push(b'`');
                self.characters(text, b'`');
                self.text.push(b'`');
                (start, false)
            }
            ExprKind::Template { exprs } => {
                let start = self.text.len();
                let texts = hir.template_texts(exprs);
                self.text.push(b'`');
                self.characters(hir.id_at(texts, 0), b'`');
                for (index, substitution) in hir.ids(exprs).enumerate() {
                    self.text.extend_from_slice(b"${");
                    self.expression(substitution, Level::Lowest, Around::default());
                    self.text.push(b'}');
                    self.characters(hir.id_at(texts, index + 1), b'`');
                }
                self.text.push(b'`');
                (start, false)
            }
            ExprKind::TaggedTemplate(site)
                if hir
                    .template_parts(hir.template_of(site))
                    .iter()
                    .all(|part| self.file.queries.atom_bytes(part.raw).is_ascii()) =>
            {
                let start = around.start_of_new().unwrap_or(self.text.len());
                let tag = Around {
                    within: around
                        .start_of_new()
                        .map_or(Within::Other, Within::TagInNew),
                    has_parent_outside_chain: self.prints_functions(),
                };
                self.expression(hir[site].callee, Level::Postfix, tag);
                self.text.push(b'`');
                let mut substitutions = hir.ids(hir[site].args);
                for (index, part) in hir.template_parts(hir.template_of(site)).iter().enumerate() {
                    if index > 0 {
                        self.text.extend_from_slice(b"${");
                        match substitutions.next() {
                            Some(substitution) => {
                                self.expression(substitution, Level::Lowest, Around::default())
                            }
                            None => self.gaps += 1,
                        }
                        self.text.push(b'}');
                    }
                    self.text
                        .extend_from_slice(self.file.queries.atom_bytes(part.raw));
                }
                self.text.push(b'`');
                (start, false)
            }
            ExprKind::Yield { value, star } => {
                let wraps = level >= Level::Assign;
                if wraps {
                    self.text.push(b'(');
                }
                self.space_before_name();
                let start = self.text.len();
                self.text
                    .extend_from_slice(if star { b"yield*" } else { b"yield" });
                if let Some(value) = value.some() {
                    self.print(b" ");
                    let beside = Around::forbidding_in(around.forbids_in() && !wraps);
                    self.expression(value, Level::Yield, beside);
                }
                (start, wraps)
            }
            ExprKind::Fn(function) => {
                let wraps = match hir[function].kind {
                    FnKind::Arrow => level >= Level::Assign,
                    _ => self.text.len() == self.start_of_statement,
                };
                if wraps {
                    self.text.push(b'(');
                }
                let start = self.text.len();
                match hir[function].body {
                    FnBody::Expr(body) => self.arrow(function, body, around.forbids_in() && !wraps),
                    FnBody::Block(statements) if statements.is_empty() => {
                        self.function_without_statements(function)
                    }
                    FnBody::None | FnBody::Block(_) => self.gaps += 1,
                }
                (start, wraps)
            }
            ExprKind::Array(items)
                if items.is_empty()
                    || self
                        .file
                        .is_on_one_line(hir[expression].pos, hir[expression].end) =>
            {
                let start = self.text.len();
                self.text.push(b'[');
                let ends_in_hole = hir
                    .ids(items)
                    .last()
                    .is_some_and(|last| matches!(hir[last].kind, ExprKind::Missing));
                self.list(hir.ids(items));
                if ends_in_hole {
                    self.text.push(b',');
                }
                self.text.push(b']');
                (start, false)
            }
            ExprKind::Object(properties)
                if properties.is_empty()
                    || self
                        .file
                        .is_on_one_line(hir[expression].pos, hir[expression].end) =>
            {
                let wraps = self.brace_would_open_block();
                if wraps {
                    self.text.push(b'(');
                }
                let start = self.text.len();
                self.text.push(b'{');
                for (index, property) in properties.iter().enumerate() {
                    self.text
                        .extend_from_slice(if index > 0 { b", " } else { b" " });
                    self.property(property);
                }
                self.text
                    .extend_from_slice(if properties.is_empty() { b"}" } else { b" }" });
                (start, wraps)
            }
            _ => {
                self.gaps += 1;
                whole(self)
            }
        };
        let end = self.text.len();
        if wraps {
            self.text.push(b')');
        }
        let is_quoted = matches!(
            hir[expression].kind,
            ExprKind::Dot { .. }
                | ExprKind::Index { .. }
                | ExprKind::Call(_)
                | ExprKind::New(_)
                | ExprKind::TaggedTemplate(_)
                | ExprKind::Yield { star: true, .. }
                | ExprKind::Assign { op: None, .. }
                | ExprKind::Unary {
                    op: UnOp::Delete,
                    ..
                }
        );
        if is_quoted && self.gaps == gaps && !self.prints_functions() {
            self.places.insert(expression, (start as u32, end as u32));
        }
        let may_be_pattern = self.purpose == Purpose::QuoteOfAssignedPattern && !wraps;
        if may_be_pattern
            && self.gaps == gaps
            && matches!(
                hir[expression].kind,
                ExprKind::Array(_) | ExprKind::Object(_)
            )
        {
            let place = (start as u32, end as u32);
            self.places_of_patterns.assigned.insert(expression, place);
        }
    }
}

impl<'a, 'c, 'p, 's> FileLowering<'a, 'c, 'p, 's> {
    fn is_on_one_line(&self, start: u32, end: u32) -> bool {
        let (text, start, end) = (&self.hir.text, start as usize, end as usize);
        if start > end || end > text.len() {
            return false;
        }
        let line = match self.quoted_sources.line.get() {
            Some(line) if line.0 <= start && start <= line.1 => line,
            Some((from, line_break)) if start < from => {
                let offset = index_of_char_usize(&text[start..from], b'\n');
                (start, offset.map_or(line_break, |offset| start + offset))
            }
            _ => {
                let offset = index_of_char_usize(&text[start..], b'\n');
                (start, offset.map_or(text.len(), |offset| start + offset))
            }
        };
        self.quoted_sources.line.set(Some(line));
        end <= line.1
    }

    #[inline]
    fn skip_to_written_expression(&self, expression: ExprId) -> ExprId {
        let written = self.skip_type_syntax(expression);
        match self.hir[written].kind {
            ExprKind::Cond { .. } => {
                skip_to_written_use(self.hir, |name| self.queries.atom_bytes(name), written)
            }
            ExprKind::Dot { .. } => written_name_of_prototype(self.hir, written).unwrap_or(written),
            ExprKind::Binary { right, .. } if self.hir.copied_factory_of(written).is_some() => {
                right
            }
            ExprKind::Binary {
                op: BinOp::Comma,
                left,
                right,
            } if self.hir[left].pos == self.hir[left].end
                && self.written_name_of_hoisted_import(right).is_some() =>
            {
                right
            }
            _ => written,
        }
    }

    pub(in crate::lower) fn written_name_of_hoisted_import(
        &self,
        expression: ExprId,
    ) -> Option<&'a [u8]> {
        if !self.inputs.options.runs_tests {
            return None;
        }
        let hir = self.hir;
        let written = hir[expression];
        let namespace = match written.kind {
            ExprKind::Dot { obj, .. }
                if hir[obj].pos == written.pos && hir[obj].end == written.end =>
            {
                obj
            }
            _ => expression,
        };
        match hir[namespace].kind {
            ExprKind::Ident(name)
                if is_namespace_of_hoisted_import(self.queries.atom_bytes(name)) =>
            {
                hir.text.get(written.pos as usize..written.end as usize)
            }
            _ => None,
        }
    }

    fn is_printed(&self, expression: ExprId) -> bool {
        let written = self.hir[expression];
        match written.kind {
            ExprKind::Array(_) | ExprKind::Object(_) => {
                self.is_on_one_line(written.pos, written.end)
            }
            ExprKind::Fn(function) => match self.hir[function].body {
                FnBody::Expr(_) => true,
                FnBody::Block(statements) => statements.is_empty(),
                FnBody::None => false,
            },
            ExprKind::Class(_)
            | ExprKind::Jsx(_)
            | ExprKind::JsxText(_)
            | ExprKind::ImportCall { .. }
            | ExprKind::PrivateIdentifier(_) => false,
            _ => true,
        }
    }

    fn expression_around(&self, expression: ExprId) -> Option<ExprId> {
        match self.bound.parent_of_expr(expression) {
            Parent::Expr(around) => Some(around),
            Parent::Prop(property) | Parent::PropKey(property) => {
                self.bound.prop_owner[property.idx()].some()
            }
            Parent::FnBody(function) => match self.bound.fns[function.idx()].owner {
                FnOwner::Expr(around) => Some(around),
                _ => None,
            },
            _ => None,
        }
    }

    fn outermost_printed_expression_around(&self, expression: ExprId) -> ExprId {
        let mut outermost = expression;
        while let Some(around) = self
            .expression_around(outermost)
            .filter(|&around| self.is_printed(around))
        {
            outermost = around;
        }
        outermost
    }

    fn print_quoted_source(
        &mut self,
        print: impl FnOnce(&mut Printer<'_, 'a, 'c, 'p, 's>),
    ) -> Option<(u32, u32)> {
        let mut printer = Printer::new(self);
        print(&mut printer);
        let printed = printer.finish();
        self.quoted_sources.keep(printed)
    }

    #[inline]
    fn should_quote_source(&self) -> bool {
        !self.inputs.options.obfuscates && self.inputs.options.embeds_function_source
    }

    /// Returns false if the callee is always a function that the program declares. Such a call fails only inside the function, so no error quotes the call.
    fn may_callee_fail(&mut self, call: Call) -> bool {
        let Some(function) = self.find_declared_callee(self.file, call) else {
            return true;
        };
        if let Some(&fails) = self.quoted_sources.fails_after_tail_call.get(&function) {
            return fails;
        }
        let fails = self.may_fail_after_tail_call(function);
        let found = &mut self.quoted_sources.fails_after_tail_call;
        found.insert(function, fails);
        fails
    }

    /// A strict function that ends in a call leaves the stack before it. If what it calls fails, the message quotes the call of the
    /// function itself.
    fn may_fail_after_tail_call(&self, function: (FileId, FnId)) -> bool {
        const MAX_FUNCTIONS: usize = 32;
        let files = self.queries.files();
        let mut functions: SmallVec<[(FileId, FnId); 8]> = smallvec![function];
        let mut index = 0;
        while let Some(&(file, function)) = functions.get(index) {
            index += 1;
            let (hir, bound) = (files.hir(file), files.bound(file));
            let written = hir[function];
            if !written.is_strict() || written.flags.intersects(Flags::ASYNC | Flags::GENERATOR) {
                continue;
            }
            let mut ends: SmallVec<[ExprId; 8]> = match written.body {
                FnBody::Expr(body) => smallvec![body],
                FnBody::Block(_) => bound
                    .ids(bound.fns[function.idx()].returns)
                    .filter_map(|statement| match hir[statement].kind {
                        StmtKind::Return(value) => value.some(),
                        _ => None,
                    })
                    .collect(),
                FnBody::None => return true,
            };
            while let Some(end) = ends.pop() {
                let end = hir.skip_type_assertions(end);
                let call = match hir[end].kind {
                    ExprKind::Call(call) => hir[call],
                    ExprKind::TaggedTemplate(_) => return true,
                    ExprKind::Cond { branches, .. } => {
                        let branches = hir.branches(branches);
                        ends.extend([branches.yes, branches.no]);
                        continue;
                    }
                    ExprKind::Binary {
                        op: BinOp::And | BinOp::Or | BinOp::Nullish | BinOp::Comma,
                        right,
                        ..
                    } => {
                        ends.push(right);
                        continue;
                    }
                    _ => continue,
                };
                match self.find_declared_callee(file, call) {
                    Some(callee) if functions.contains(&callee) => {}
                    Some(callee) if functions.len() < MAX_FUNCTIONS => functions.push(callee),
                    _ => return true,
                }
            }
        }
        false
    }

    fn find_declared_callee(&self, file: FileId, call: Call) -> Option<(FileId, FnId)> {
        let files = self.queries.files();
        let (hir, bound) = (files.hir(file), files.bound(file));
        let callee = hir.skip_type_assertions(call.callee);
        let (ExprKind::Ident(_), Binding::Symbol(named)) =
            (hir[callee].kind, bound.binding(callee))
        else {
            return None;
        };
        let modules = self.inputs.modules;
        let variable = match modules.import_binding(file, named) {
            ImportBinding::Local => Sym { file, id: named },
            ImportBinding::Variable(variable) => variable,
            _ => return None,
        };
        let mut arguments = hir.ids(call.args);
        let is_known = !arguments.any(|it| matches!(hir[it].kind, ExprKind::Spread(_)))
            && bound.dynamic_lookup_scope(NodeData::Expr(callee)).is_none()
            && self.inputs.sources.kind(variable.file) == SourceKind::Program
            && !modules.is_replaceable(variable);
        let (hir, bound) = (files.hir(variable.file), files.bound(variable.file));
        if !is_known
            || !bound.is_stable_binding(variable.id)
            || bound.initial_state(variable.id) == InitialState::Undefined
        {
            return None;
        }
        let function = bound.binding_initializer(hir, variable.id).function(hir)?;
        let has_body = !matches!(hir[function].body, FnBody::None);
        has_body.then_some((variable.file, function))
    }

    fn quote_known_evaluation_at(&mut self, position: u32, expression: ExprId) {
        let (written, own) = (self.hir[expression], &mut self.quoted_sources);
        let text = &self.hir.text[written.pos as usize..written.end as usize];
        let start = own.text.len() as u32;
        own.text.extend_from_slice(text);
        own.quoted.push(QuotedSource {
            position,
            start,
            end: own.text.len() as u32,
        });
    }

    fn quote_at(&mut self, position: u32, expression: ExprId) {
        if self.is_in_known_evaluation(expression) {
            return self.quote_known_evaluation_at(position, expression);
        }
        let expression = self.skip_to_written_expression(expression);
        let mut place = self.quoted_sources.places.get(&expression).copied();
        if place.is_none() {
            let outermost = self.outermost_printed_expression_around(expression);
            let is_printed = &mut self.quoted_sources.is_printed;
            if is_printed.is_empty() {
                is_printed.resize(self.hir.exprs.len().div_ceil(64), 0);
            }
            let word = &mut is_printed[outermost.idx() / 64];
            let bit = 1 << (outermost.idx() % 64);
            if *word & bit != 0 {
                return;
            }
            *word |= bit;
            let is_statement = matches!(self.bound.parent_of_expr(outermost), Parent::Stmt(statement) if matches!(self.hir[statement].kind, StmtKind::Expr(_)));
            self.print_quoted_source(|printer| {
                if is_statement {
                    printer.start_of_statement = printer.start;
                }
                printer.expression(outermost, Level::Lowest, Around::default());
            });
            place = self.quoted_sources.places.get(&expression).copied();
        }
        if let Some((start, end)) = place {
            self.quoted_sources.quoted.push(QuotedSource {
                position,
                start,
                end,
            });
        }
    }

    fn find_expression_quoted_for_member(&self, access: ExprId) -> ExprId {
        let mut operand = access;
        while let Parent::Expr(around) = self.bound.parent_of_expr(operand) {
            match self.hir[around].kind {
                _ if self.hir.type_assertion_operand(around) == Some(operand) => operand = around,
                ExprKind::Assign {
                    op: None, target, ..
                } if target == operand => return around,
                ExprKind::Unary {
                    op: UnOp::Delete, ..
                } => return around,
                _ => break,
            }
        }
        access
    }

    pub(in crate::lower) fn operator_position_of(&self, binary: ExprId) -> u32 {
        let hir = self.hir;
        let ExprKind::Binary { op, left, right } = hir[binary].kind else {
            return hir[binary].pos;
        };
        let is_simple = matches!(
            hir[right].kind,
            ExprKind::Ident(_) | ExprKind::This | ExprKind::String(_) | ExprKind::Number(_)
        );
        if is_simple && !self.shares_last_token(binary) {
            return hir[right].pos;
        }
        let from = end_of_expr(hir, left);
        let between = hir.text.get(from as usize..start_of(hir, right) as usize);
        let written = between.and_then(|between| index_of(between, level_and_text_of(op).1));
        written.map_or(hir[binary].pos, |written| from + written as u32)
    }

    fn array_pattern_position(&self, pattern: PatId) -> u32 {
        let hir = self.hir;
        let found = match self.bound.pat_parent[pattern.idx()] {
            PatParent::Prop(_, property)
                if matches!(hir.runtime_binding_key(property), PropKey::Name(_)) =>
            {
                Some(hir[property].pos)
            }
            PatParent::Var(declaration) => self.start_of_declarations(declaration),
            _ => None,
        };
        found.unwrap_or(hir[pattern].pos)
    }

    fn start_of_declarations(&self, declaration: VarDeclId) -> Option<u32> {
        let (hir, bound) = (self.hir, self.bound);
        let statement = bound.var_stmt[declaration.idx()];
        let StmtKind::Var(declarations) = hir[statement].kind else {
            return None;
        };
        let is_list_element = match bound.parent_of_stmt(statement) {
            Parent::Stmt(parent) => matches!(hir[parent].kind, StmtKind::Block(_)),
            Parent::FnBody(_) | Parent::File => true,
            _ => false,
        };
        let start = hir[statement].start;
        let may_be_joined = declaration.0.checked_sub(1).is_some_and(|before| {
            let before = hir[VarDeclId(before)];
            let between = hir.text.get(before.loc.end as usize..start as usize);
            before.kind == hir[declaration].kind
                && between.is_some_and(|between| {
                    let mut written = between
                        .iter()
                        .filter(|byte| !byte.is_ascii_whitespace() && **byte != b';');
                    matches!(written.next(), None | Some(b'/'))
                })
        });
        (is_list_element && !may_be_joined && declarations.iter().next() == Some(declaration))
            .then_some(start)
    }

    fn move_out_of_copies(&self, quoted: &mut [QuotedSource]) {
        if !self.hir.copied_factories.is_empty() {
            for quoted in quoted {
                quoted.position = self.hir.written_position(quoted.position);
            }
        }
    }

    pub(in crate::lower) fn take_quoted_in_part(&mut self) -> QuotedInPart {
        let QuotedSources {
            text, mut quoted, ..
        } = core::mem::take(&mut self.quoted_sources);
        self.move_out_of_copies(&mut quoted);
        quoted.sort_by_u32(|quoted| quoted.position);
        QuotedInPart { text, quoted }
    }

    pub(in crate::lower) fn add_quoted_in_part(&mut self, part: QuotedInPart) {
        let own = &mut self.quoted_sources;
        let start = own.text.len() as u32;
        own.text.extend_from_slice(&part.text);
        own.quoted_in_parts
            .extend(part.quoted.into_iter().map(|quoted| QuotedSource {
                start: quoted.start + start,
                end: quoted.end + start,
                ..quoted
            }));
    }

    pub(in crate::lower) fn take_quoted_sources(&mut self) -> (Vec<QuotedSource>, Vec<u8>) {
        let QuotedSources {
            text,
            mut quoted,
            quoted_in_parts,
            ..
        } = core::mem::take(&mut self.quoted_sources);
        let text_of = |quoted: &QuotedSource| &text[quoted.start as usize..quoted.end as usize];
        self.move_out_of_copies(&mut quoted);
        quoted.sort_by_u32(|quoted| quoted.position);
        if !quoted_in_parts.is_empty() {
            quoted = merge_by_position(quoted, quoted_in_parts);
        }
        let mut kept: Vec<QuotedSource> = Vec::with_capacity(quoted.len());
        let mut index = 0;
        while let Some(first) = quoted.get(index) {
            let (mut earliest, mut is_one_text) = (first, true);
            index += 1;
            while let Some(next) = quoted.get(index)
                && next.position == first.position
            {
                is_one_text = is_one_text && text_of(next) == text_of(first);
                if next.start < earliest.start {
                    earliest = next;
                }
                index += 1;
            }
            if is_one_text {
                kept.push(QuotedSource { ..*earliest });
            }
        }
        (kept, text)
    }

    pub(in crate::lower) fn append_identifier(
        &self,
        identifier: ExprId,
        name: Atom,
        text: &mut Vec<u8>,
    ) {
        if !self.append_short_binding_name(self.bound.binding(identifier), text) {
            append_printed_name(written_name_of_local(self.queries.atom_bytes(name)), text);
        }
    }

    fn append_written_identifier(&self, identifier: ExprId, written: &[u8], text: &mut Vec<u8>) {
        if !self.append_short_binding_name(self.bound.binding(identifier), text) {
            append_printed_name(written, text);
        }
    }
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    #[inline]
    pub(in crate::lower) fn quote_if_next_fails(&mut self, expression: ExprId) {
        if self.file.should_quote_source() {
            let position = self.position();
            self.file.quote_at(position, expression);
        }
    }

    pub(in crate::lower) fn quote_call_if_callee_fails(&mut self, call: ExprId, site: Call) {
        if self.file.should_quote_source() && self.file.may_callee_fail(site) {
            self.quote_if_next_fails(call);
        }
    }

    pub(in crate::lower) fn report_at_member(&mut self, access: ExprId) {
        let Some((object, _)) = self.file.hir.member_key(access) else {
            unreachable!("report_at_member takes a Dot or an Index expression");
        };
        self.set_position(self.file.last_token_position_of(object));
        let reads_import = self.file.written_name_of_hoisted_import(access).is_some();
        if self.file.should_quote_source() && !reads_import {
            let quoted = self.file.find_expression_quoted_for_member(access);
            self.quote_if_next_fails(quoted);
        }
    }

    pub(in crate::lower) fn report_at_deletion(&mut self, access: ExprId) {
        let Some((object, _)) = self.file.hir.member_key(access) else {
            unreachable!("report_at_deletion takes a Dot or an Index expression");
        };
        let reported = match self.file.shares_last_token(access) {
            true => object,
            false => access,
        };
        self.set_position(self.file.last_token_position_of(reported));
        if self.file.should_quote_source() {
            let quoted = self.file.find_expression_quoted_for_member(access);
            self.quote_if_next_fails(quoted);
        }
    }

    pub(in crate::lower) fn report_at_operator(&mut self, binary: ExprId) {
        self.set_position(self.file.operator_position_of(binary));
        self.quote_if_next_fails(binary);
    }

    pub(in crate::lower) fn quote_head_of_loop_if_next_fails(
        &mut self,
        left: StmtId,
        subject: ExprId,
    ) {
        let hir = self.file.hir;
        self.quote_printed_if_next_fails(|printer| {
            match hir[left].kind {
                StmtKind::Var(declarations) => match declarations.iter().next() {
                    Some(declaration) => {
                        let declaration = hir[declaration];
                        if !matches!(hir[declaration.pat].kind, PatKind::Ident(_)) {
                            printer.text.extend_from_slice(match declaration.kind {
                                VarKind::Var => b"var ".as_slice(),
                                VarKind::Let => b"let ",
                                VarKind::Const => b"const ",
                                VarKind::Using => b"using ",
                                VarKind::AwaitUsing => b"await using ",
                            });
                        }
                        printer.pattern(declaration.pat);
                    }
                    None => printer.gaps += 1,
                },
                StmtKind::Expr(target) => {
                    printer.expression(target, Level::Postfix, Around::default())
                }
                _ => printer.gaps += 1,
            }
            printer.text.extend_from_slice(b" of ");
            printer.expression(subject, Level::Comma, Around::default());
        });
    }

    pub(in crate::lower) fn quote_pattern_if_next_fails(&mut self, pattern: PatId) {
        self.set_position(self.file.array_pattern_position(pattern));
        let places = &self.file.quoted_sources.places_of_patterns.bound;
        match places.get(&pattern).copied() {
            Some(place) => self.quote_failing_place(place),
            None => self.quote_printed_if_next_fails(|printer| printer.pattern(pattern)),
        }
    }

    pub(in crate::lower) fn quote_assigned_pattern_if_next_fails(&mut self, pattern: ExprId) {
        self.set_position(self.file.hir[pattern].pos);
        let places = &self.file.quoted_sources.places_of_patterns.assigned;
        match places.get(&pattern).copied() {
            Some(place) => self.quote_failing_place(place),
            None => self.quote_printed_if_next_fails(|printer| {
                printer.purpose = Purpose::QuoteOfAssignedPattern;
                printer.expression(pattern, Level::Assign, Around::default())
            }),
        }
    }

    fn quote_failing_place(&mut self, (start, end): (u32, u32)) {
        let position = self.position();
        self.file.quoted_sources.quoted.push(QuotedSource {
            position,
            start,
            end,
        });
    }

    fn quote_printed_if_next_fails(
        &mut self,
        print: impl FnOnce(&mut Printer<'_, '_, '_, '_, '_>),
    ) {
        let position = self.position();
        if !self.file.should_quote_source() {
            return;
        }
        if let Some((start, end)) = self.file.print_quoted_source(print) {
            self.file.quoted_sources.quoted.push(QuotedSource {
                position,
                start,
                end,
            });
        }
    }
}

pub(in crate::lower) fn append_printed_string(text: &[u8], printed: &mut Vec<u8>) {
    append_string_literal(text, true, printed);
}

fn append_string_literal(text: &[u8], may_be_template: bool, printed: &mut Vec<u8>) {
    let (mut single_cost, mut double_cost, mut backtick_cost) = (0, 0, 0);
    let mut bytes = text.iter().take(1024).enumerate();
    while let Some((index, &byte)) = bytes.next() {
        match byte {
            b'\'' => single_cost += 1,
            b'"' => double_cost += 1,
            b'`' => backtick_cost += 1,
            b'\n' => {
                single_cost += 1;
                double_cost += 1;
            }
            b'\\' => {
                bytes.next();
            }
            b'$' if text.get(index + 1) == Some(&b'{') => backtick_cost += 1,
            _ => {}
        }
    }
    let quote = if may_be_template && backtick_cost < single_cost.min(double_cost) {
        b'`'
    } else if single_cost < double_cost {
        b'\''
    } else {
        b'"'
    };
    printed.push(quote);
    let syntax = StringSyntax::Js { quote_char: quote };
    write_pre_quoted_string(text, printed, syntax, true, Encoding::Utf8)
        .expect("a list of bytes takes every byte");
    printed.push(quote);
}

pub(in crate::lower) fn append_printed_name(name: &[u8], printed: &mut Vec<u8>) {
    if name.is_ascii() {
        printed.extend_from_slice(name);
        return;
    }
    let characters = CodepointIterator::init(name);
    let mut cursor = Cursor::default();
    while characters.next(&mut cursor) {
        match u8::try_from(cursor.c) {
            Ok(character) if character.is_ascii() => printed.push(character),
            _ => printed.extend_from_slice(format!("\\u{{{:x}}}", cursor.c).as_bytes()),
        }
    }
}

pub(in crate::lower) fn append_printed_number(number: f64, printed: &mut Vec<u8>) {
    let is_integer = number.fract() == 0.0 && number < (u64::MAX >> 12) as f64;
    match is_integer
        .then(|| pow10_exp_1e4_to_1e9(number as u64))
        .flatten()
    {
        Some(exponent) => printed.extend_from_slice(&[b'1', b'e', b'0' + exponent]),
        None if is_integer && number.is_sign_positive() => append_digits(number as u64, printed),
        None if number > 0.0 && !(1e-6..1e21).contains(&number) => {
            printed.extend_from_slice(format!("{number:e}").as_bytes())
        }
        None => printed.extend_from_slice(format!("{number}").as_bytes()),
    }
}

fn append_digits(mut number: u64, printed: &mut Vec<u8>) {
    let mut digits = [0; 20];
    let mut first = digits.len();
    loop {
        first -= 1;
        digits[first] = b'0' + (number % 10) as u8;
        number /= 10;
        if number == 0 {
            break;
        }
    }
    for &digit in &digits[first..] {
        printed.push(digit);
    }
}

#[cfg(test)]
mod tests {
    use crate::compile::testing::{default_settings, lower_program_with_settings};

    fn quoted_source_text(source: &str) -> Vec<u8> {
        let lowered = lower_program_with_settings(&[("main.js", source)], &default_settings());
        let modules = lowered
            .into_iter()
            .map(|(_, lowered)| lowered.fragment.module);
        modules
            .flat_map(|module| module.positions.quoted_source_text)
            .collect()
    }

    #[test]
    fn sum_of_400_000_terms_is_printed() {
        let sum = vec!["holder.a"; 400_000].join(" + ");
        let source = format!("export function probe(holder) {{\n  return {sum};\n}}\n");
        assert_eq!(quoted_source_text(&source), sum.as_bytes());
    }

    #[test]
    fn property_that_sets_the_prototype_keeps_its_value() {
        let source = "export function probe(run, __proto__, key) {\n  return run({ __proto__: __proto__, key: key }, { __proto__ });\n}\n";
        let printed = "run({ __proto__: __proto__, key }, { __proto__ })";
        assert_eq!(
            String::from_utf8_lossy(&quoted_source_text(source)),
            printed
        );
    }
}
