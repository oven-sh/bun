//! Checks that formatting didn't change the program. Used by `bun fmt --debug-check`.
//!
//! The output is parsed, and its syntax tree is compared with the input's ([`tree`]). So are the comments
//! ([`comments`]). Anything that isn't in the tree may change: whitespace, semicolons, redundant parentheses,
//! the comma after a list's last element, the separators between the members of interfaces and type literals.
//! Parentheses that matter produce a different tree.
//!
//! The changes that the formatter makes to the tree are allowed:
//!
//! - A string's quotes, and the escaping of quotes inside it. A property name without escapes can gain or
//!   lose its quotes.
//! - How numbers are written: `0XAB`, `1.0`, `.5`, `1E5`.
//! - The order of a regular expression's flags.
//! - The order of modifiers: `readonly abstract` equals `abstract readonly`.
//! - `a && (b && c)` equals `a && b && c`, and the same for `||` and `??`.
//! - Empty statements in a statement list are dropped.
//! - `new A` equals `new A()`.
//! - The `|` or `&` before a single type.
//! - Whitespace in JSX text, `{" "}`, and the quotes around attribute values.
//! - The empty braces of `import a, {} from "a"`.
//! - Escapes in names: `\u0061b` equals `ab`.
//! - The text of a template in another language, like `` css`a{}` ``, and the whitespace in the table of a ``
//!   describe.each`..` ``.
//! - Line breaks in templates: `\r\n` becomes `\n`.
//! - The indentation of lines in block comments, and the order of comments.
//! - With the matching options, the order of imports and of the names in them, and everything inside JSDoc
//!   comments.

mod comments;
mod tree;

pub use tree::{Program, Scratch, compare};

use bun_lint::ast::{Expr, ExprKind, Node};

/// A difference between the two programs.
#[derive(Debug)]
pub struct Difference {
    pub what: What,
    /// The offset in the input, and the text there.
    pub before: (u32, Vec<u8>),
    /// The same for the output.
    pub after: (u32, Vec<u8>),
}

impl Difference {
    /// `before` and `after` are each a program's text and the offset of the difference in it.
    #[optimize(size)]
    fn new(what: What, before: (&[u8], u32), after: (&[u8], u32)) -> Difference {
        // The rest of the line, cut off at 40 bytes.
        let excerpt = |(text, at): (&[u8], u32)| {
            let rest = text.get(at as usize..).unwrap_or_default();
            let line = rest
                .get(..bun_core::strings::index_of_char_usize(rest, b'\n').unwrap_or(rest.len()))
                .unwrap_or(rest);
            (
                at.min(text.len() as u32),
                line.get(..40).unwrap_or(line).to_vec(),
            )
        };
        Difference {
            what,
            before: excerpt(before),
            after: excerpt(after),
        }
    }
}

impl std::fmt::Display for Difference {
    #[optimize(size)]
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "{}: `{}` at {} is `{}` at {}",
            self.what.text(),
            bstr::BStr::new(&self.before.1),
            self.before.0,
            bstr::BStr::new(&self.after.1),
            self.after.0
        )
    }
}

crate::syntax_error::messages! {
    /// The part of the programs that differs.
    enum What;
    Asserts = "`asserts`",
    AttributesOfImport = "the attributes of an import",
    AwaitAfterFor = "`await` after `for`",
    Bigint = "a bigint",
    BracesOfChildOfElement = "the braces of a child of an element",
    BracesOfImport = "the braces of an import",
    BracesOfValueOfAttribute = "the braces of the value of an attribute",
    ChainOfCall = "the `?.` of a call",
    ChainOfMemberAccess = "the `?.` of a member access",
    ChildrenOfElement = "the children of an element",
    ClosingTagOfElement = "the closing tag of an element",
    Comma = "a comma",
    Comment = "a comment",
    Diagnostics = "what the parser says",
    EmptyDeclaration = "a declaration of nothing",
    ExportSpecifier = "a name of an export",
    FormOfElementOfTuple = "the form of an element of a tuple",
    FormOfImportType = "the form of an import type",
    FormOfPropertyOfPattern = "the form of a property of a pattern",
    Hashbang = "the `#!` line",
    ImportSpecifier = "a name of an import",
    Imports = "the imports",
    Key = "a key",
    KeywordOfDeclaration = "the keyword of a declaration",
    KeywordOfImportAttributes = "the keyword of import attributes",
    KeywordsOfExport = "the keywords of an export",
    KeywordsOfImport = "the keywords of an import",
    KeywordsOfNamespace = "the keywords of a namespace",
    KindOfBodyOfFunction = "the kind of the body of a function",
    KindOfExpression = "the kind of an expression",
    KindOfFunction = "the kind of a function",
    KindOfKey = "the kind of a key",
    KindOfMember = "the kind of a member",
    KindOfName = "the kind of a name",
    KindOfNamespace = "the kind of a namespace",
    KindOfPattern = "the kind of a pattern",
    KindOfProperty = "the kind of a property",
    KindOfStatement = "the kind of a statement",
    KindOfType = "the kind of a type",
    Label = "a label",
    MissingCall = "a call is missing",
    MissingCase = "a case is missing",
    MissingClass = "a class is missing",
    MissingDeclaration = "a declaration is missing",
    MissingElement = "an element is missing",
    MissingElementOfPattern = "an element of a pattern is missing",
    MissingElementOfTuple = "an element of a tuple is missing",
    MissingEnum = "an enum is missing",
    MissingExport = "an export is missing",
    MissingExportSpecifier = "a name of an export is missing",
    MissingExpression = "an expression is missing",
    MissingFunction = "a function is missing",
    MissingImport = "an import is missing",
    MissingImportSpecifier = "a name of an import is missing",
    MissingInterface = "an interface is missing",
    MissingMappedType = "a mapped type is missing",
    MissingMember = "a member is missing",
    MissingMemberOfEnum = "a member of an enum is missing",
    MissingNamespace = "a namespace is missing",
    MissingParameter = "a parameter is missing",
    MissingPattern = "a pattern is missing",
    MissingProperty = "a property is missing",
    MissingPropertyOfPattern = "a property of a pattern is missing",
    MissingStatement = "a statement is missing",
    MissingType = "a type is missing",
    MissingTypeAlias = "a type alias is missing",
    MissingTypeParameter = "a type parameter is missing",
    Modifiers = "the modifiers",
    ModifiersOfClass = "the modifiers of a class",
    ModifiersOfEnum = "the modifiers of an enum",
    ModifiersOfImport = "the modifiers of an import",
    ModifiersOfInterface = "the modifiers of an interface",
    ModifiersOfMappedType = "the modifiers of a mapped type",
    ModifiersOfParameter = "the modifiers of a parameter",
    ModifiersOfTypeAlias = "the modifiers of a type alias",
    ModifiersOfTypeParameter = "the modifiers of a type parameter",
    ModuleSpecifier = "a module specifier",
    Name = "a name",
    NameInTypePredicate = "the name in a type predicate",
    NameOfClass = "the name of a class",
    NameOfDefaultImport = "the name of a default import",
    NameOfElementOfTuple = "the name of an element of a tuple",
    NameOfEnum = "the name of an enum",
    NameOfExport = "the name of an export",
    NameOfFunction = "the name of a function",
    NameOfImport = "the name of an import",
    NameOfInterface = "the name of an interface",
    NameOfMember = "the name of a member",
    NameOfMemberOfEnum = "the name of a member of an enum",
    NameOfNamespace = "the name of a namespace",
    NameOfNamespaceImport = "the name of a namespace import",
    NameOfTypeAlias = "the name of a type alias",
    NameOfTypeParameter = "the name of a type parameter",
    NestedTooDeeply = "the code is nested too deeply to compare it",
    Number = "a number",
    NumberOfCases = "the number of cases",
    NumberOfComments = "the number of comments",
    NumberOfDeclarations = "the number of declarations",
    NumberOfDirectives = "the number of directives",
    NumberOfElementsOfPattern = "the number of elements of a pattern",
    NumberOfElementsOfTuple = "the number of elements of a tuple",
    NumberOfExportSpecifiers = "the number of names of an export",
    NumberOfExpressionsInList = "the number of expressions in a list",
    NumberOfImportAttributes = "the number of import attributes",
    NumberOfImportSpecifiers = "the number of names of an import",
    NumberOfJsDocComments = "the number of JSDoc comments",
    NumberOfMembers = "the number of members",
    NumberOfMembersOfEnum = "the number of members of an enum",
    NumberOfModifiers = "the number of modifiers",
    NumberOfNames = "the number of names",
    NumberOfNonNullAssertions = "the number of `!`",
    NumberOfOperands = "the number of operands",
    NumberOfParameters = "the number of parameters",
    NumberOfProperties = "the number of properties",
    NumberOfPropertiesOfPattern = "the number of properties of a pattern",
    NumberOfStatements = "the number of statements",
    NumberOfTypeParameters = "the number of type parameters",
    NumberOfTypesInList = "the number of types in a list",
    NumberOfWithStatements = "the number of `with` statements",
    Operator = "an operator",
    ParenthesesAroundAsync = "the parentheses around `async`",
    PhaseOfImport = "the phase of an import",
    Programs = "the programs differ",
    QuotesOfTemplate = "the quotes of a template",
    RegularExpression = "a regular expression",
    RestOfPattern = "the `...` of an element of a pattern",
    SignOfBigint = "the sign of a bigint",
    SpellingOfKey = "how a key is written",
    SpellingOfNumber = "how a number is written",
    SpellingOfString = "how a string is written",
    StarOfYield = "the `*` of `yield`",
    String = "a string",
    SyntaxError = "a syntax error",
    TextOfTemplate = "the text of a template",
    Type = "a type",
    TypeArgumentsOfTypeof = "the type arguments of `typeof`",
    ValueOfAttribute = "the value of an attribute",
    WhatIsImported = "what is imported",
    WordAfterJsDocComment = "what follows a JSDoc comment",
    WordOfTextOfElement = "a word of the text of an element",
}

/// True if the text of template `e` may be formatted as CSS, GraphQL, HTML or Markdown.
#[optimize(size)]
pub(crate) fn is_in_another_language(e: Expr<'_>) -> bool {
    let has_tag = match e.parent() {
        Node::Expr(parent) => match parent.kind() {
            ExprKind::TaggedTemplate(call) => {
                matches!(
                    call.callee().text(),
                    b"gql" | b"graphql" | b"graphql.experimental" | b"md" | b"markdown"
                ) || matches!(
                    crate::css::embed::root_name_of_tag(call.callee()),
                    Some(b"css" | b"styled" | b"gql" | b"graphql")
                )
            }
            ExprKind::Call(call) => call.callee().text() == b"graphql",
            _ => false,
        },
        _ => false,
    };
    let before = e
        .file()
        .text()
        .get(..e.span().start as usize)
        .unwrap_or_default();
    has_tag
        || before.trim_ascii_end().ends_with(b"/* GraphQL */")
        || crate::css::embed::is_embed_css(e)
        || crate::html::in_js::can_be_html(e)
}

/// True if template `e` is the table of a `` describe.each`..` ``.
#[optimize(size)]
pub(crate) fn is_table(e: Expr<'_>) -> bool {
    matches!(e.parent(), Node::Expr(parent) if matches!(parent.kind(), ExprKind::TaggedTemplate(call)
        if call.template() == Some(e) && call.callee().text().ends_with(b".each")))
}

/// `name` with escapes like `\u0061` and `\u{61}` decoded.
pub(crate) fn without_unicode_escapes(name: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(name.len());
    let mut rest = name;
    while let Some((&byte, after)) = rest.split_first() {
        rest = after;
        let Some(escape) = after.strip_prefix(b"u").filter(|_| byte == b'\\') else {
            out.push(byte);
            continue;
        };
        let (digits, after) = match escape.strip_prefix(b"{") {
            Some(braced) => {
                let end =
                    bun_core::strings::index_of_char_usize(braced, b'}').unwrap_or(braced.len());
                (&braced[..end], braced.get(end + 1..).unwrap_or_default())
            }
            None => escape.split_at(escape.len().min(4)),
        };
        let code_point = digits.iter().try_fold(0u32, |all, &digit| {
            Some(all.checked_mul(16)? + char::from(digit).to_digit(16)?)
        });
        bun_core::strings::push_codepoint_wtf8(&mut out, code_point.unwrap_or(0xFFFD));
        rest = after;
    }
    out
}
