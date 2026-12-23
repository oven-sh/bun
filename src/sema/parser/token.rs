//! Token kinds, in the order of TypeScript's `SyntaxKind`. The parser classifies a token by
//! comparing its kind with the first and last kind of a group.

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
#[repr(u8)]
pub(crate) enum T {
    Eof,
    /// `KindUnknown`: a character that can't start a token. Like the next two, only with `recovers`.
    Invalid,
    /// `KindConflictMarkerTrivia`: JSX text and the conflict marker that ends it.
    ConflictMarker,
    /// `KindNonTextFileMarkerTrivia`: the rest of a binary file.
    NotText,
    Number,
    BigInt,
    String,
    JsxText,
    Regex,
    NoSubstitutionTemplate,
    TemplateHead,
    TemplateMiddle,
    TemplateTail,

    OpenBrace,
    CloseBrace,
    OpenParen,
    CloseParen,
    OpenBracket,
    CloseBracket,
    Dot,
    DotDotDot,
    Semicolon,
    Comma,
    QuestionDot,
    LessThan,
    LessThanSlash,
    GreaterThan,
    LessThanEquals,
    GreaterThanEquals,
    EqualsEquals,
    ExclamationEquals,
    EqualsEqualsEquals,
    ExclamationEqualsEquals,
    EqualsGreaterThan,
    Plus,
    Minus,
    Asterisk,
    AsteriskAsterisk,
    Slash,
    Percent,
    PlusPlus,
    MinusMinus,
    LessThanLessThan,
    GreaterThanGreaterThan,
    GreaterThanGreaterThanGreaterThan,
    Ampersand,
    Bar,
    Caret,
    Exclamation,
    Tilde,
    AmpersandAmpersand,
    BarBar,
    Question,
    Colon,
    At,
    QuestionQuestion,
    /// `::`. Like the next one, only with `Lexer::reads_proposals`.
    ColonColon,
    /// `|>`
    BarGreaterThan,
    // The assignment operators, from here to `CaretEquals`.
    Equals,
    PlusEquals,
    MinusEquals,
    AsteriskEquals,
    AsteriskAsteriskEquals,
    SlashEquals,
    PercentEquals,
    LessThanLessThanEquals,
    GreaterThanGreaterThanEquals,
    GreaterThanGreaterThanGreaterThanEquals,
    AmpersandEquals,
    BarEquals,
    BarBarEquals,
    AmpersandAmpersandEquals,
    QuestionQuestionEquals,
    CaretEquals,

    Identifier,
    PrivateIdentifier,

    // The reserved words, from here to `With`.
    Break,
    Case,
    Catch,
    Class,
    Const,
    Continue,
    Debugger,
    Default,
    Delete,
    Do,
    Else,
    Enum,
    Export,
    Extends,
    False,
    Finally,
    For,
    Function,
    If,
    Import,
    In,
    InstanceOf,
    New,
    Null,
    Return,
    Super,
    Switch,
    This,
    Throw,
    True,
    Try,
    TypeOf,
    Var,
    Void,
    While,
    /// A reserved word written with an escape. It's only valid as a name, and only where any word can be a name.
    EscapedReservedWord,
    With,
    // The strict-mode reserved words, from here to `Yield`.
    Implements,
    Interface,
    Let,
    Package,
    Private,
    Protected,
    Public,
    Static,
    Yield,
    // The contextual keywords.
    Abstract,
    Accessor,
    As,
    Asserts,
    Assert,
    Any,
    Async,
    Await,
    Boolean,
    Constructor,
    Declare,
    Get,
    Infer,
    Intrinsic,
    Is,
    KeyOf,
    Module,
    Namespace,
    Never,
    Out,
    Readonly,
    Require,
    NumberKeyword,
    Object,
    Satisfies,
    Set,
    StringKeyword,
    Symbol,
    Type,
    Undefined,
    Unique,
    Unknown,
    Using,
    From,
    Global,
    BigIntKeyword,
    Override,
    Of,
    Defer,
    Source,
}

impl T {
    /// `TokenToString`, for a keyword or a punctuator.
    pub(crate) fn text(self) -> &'static [u8] {
        match self {
            T::OpenBrace => b"{",
            T::CloseBrace => b"}",
            T::OpenParen => b"(",
            T::CloseParen => b")",
            T::OpenBracket => b"[",
            T::CloseBracket => b"]",
            T::Dot => b".",
            T::DotDotDot => b"...",
            T::Semicolon => b";",
            T::Comma => b",",
            T::LessThan => b"<",
            T::GreaterThan => b">",
            T::EqualsGreaterThan => b"=>",
            T::Bar => b"|",
            T::Question => b"?",
            T::Colon => b":",
            T::At => b"@",
            T::Equals => b"=",
            _ => {
                let is_match = |it: &&(&'static [u8], T)| it.1 == self;
                KEYWORDS.iter().find(is_match).map_or(b"", |it| it.0)
            }
        }
    }

    /// `isReservedWord`
    #[inline(always)]
    pub(crate) fn is_reserved_word(self) -> bool {
        self >= T::Break && self <= T::With
    }

    /// `TokenIsIdentifierOrKeyword`, which is also true for a private name.
    #[inline(always)]
    pub(crate) fn is_identifier_or_keyword(self) -> bool {
        self >= T::Identifier
    }

    /// True if no expression can continue with this token.
    #[inline(always)]
    pub(crate) fn ends_expression(self) -> bool {
        matches!(
            self,
            T::Comma
                | T::CloseParen
                | T::CloseBracket
                | T::CloseBrace
                | T::Semicolon
                | T::Colon
                | T::Eof
        )
    }

    /// True if this token starts a primary expression in every context and dialect, and that expression holds others.
    #[inline(always)]
    pub(crate) fn opens_primary_expression(self) -> bool {
        matches!(
            self,
            T::New
                | T::OpenParen
                | T::OpenBracket
                | T::OpenBrace
                | T::Function
                | T::Class
                | T::TemplateHead
        )
    }

    /// True if this token can start a member access, a call, a `!`, type arguments, a template, a `::b`,
    /// or the braces of Flow's `match (a) { }` and `R { a: 1 }`.
    #[inline(always)]
    pub(crate) fn can_follow_member_expression(self) -> bool {
        matches!(
            self,
            T::Dot
                | T::OpenBrace
                | T::OpenParen
                | T::OpenBracket
                | T::Exclamation
                | T::QuestionDot
                | T::NoSubstitutionTemplate
                | T::TemplateHead
                | T::LessThan
                | T::LessThanLessThan
                | T::ColonColon
        )
    }

    /// `IsAssignmentOperator`
    #[inline(always)]
    pub(crate) fn is_assignment_operator(self) -> bool {
        self >= T::Equals && self <= T::CaretEquals
    }

    /// `IsModifierKind`
    #[inline]
    pub(crate) fn is_modifier(self) -> bool {
        IS_MODIFIER[self as usize]
    }

    /// `GetBinaryOperatorPrecedence`, or 0 for a token that isn't a binary operator. The comma and
    /// the assignment operators get 0 too, because the parser handles them where it parses them.
    #[inline(always)]
    pub(crate) fn binary_precedence(self) -> u8 {
        PRECEDENCE[self as usize]
    }
}

const COUNT: usize = T::Source as usize + 1;

const IS_MODIFIER: [bool; COUNT] = {
    let mut table = [false; COUNT];
    table[T::Abstract as usize] = true;
    table[T::Accessor as usize] = true;
    table[T::Async as usize] = true;
    table[T::Const as usize] = true;
    table[T::Declare as usize] = true;
    table[T::Default as usize] = true;
    table[T::Export as usize] = true;
    table[T::In as usize] = true;
    table[T::Public as usize] = true;
    table[T::Private as usize] = true;
    table[T::Protected as usize] = true;
    table[T::Readonly as usize] = true;
    table[T::Static as usize] = true;
    table[T::Out as usize] = true;
    table[T::Override as usize] = true;
    table
};

const PRECEDENCE: [u8; COUNT] = {
    let mut table = [0u8; COUNT];
    table[T::QuestionQuestion as usize] = 1;
    table[T::BarBar as usize] = 2;
    table[T::AmpersandAmpersand as usize] = 3;
    table[T::Bar as usize] = 4;
    table[T::Caret as usize] = 5;
    table[T::Ampersand as usize] = 6;
    table[T::EqualsEquals as usize] = 7;
    table[T::ExclamationEquals as usize] = 7;
    table[T::EqualsEqualsEquals as usize] = 7;
    table[T::ExclamationEqualsEquals as usize] = 7;
    table[T::LessThan as usize] = 8;
    table[T::GreaterThan as usize] = 8;
    table[T::LessThanEquals as usize] = 8;
    table[T::GreaterThanEquals as usize] = 8;
    table[T::InstanceOf as usize] = 8;
    table[T::In as usize] = 8;
    table[T::As as usize] = 8;
    table[T::Satisfies as usize] = 8;
    table[T::LessThanLessThan as usize] = 9;
    table[T::GreaterThanGreaterThan as usize] = 9;
    table[T::GreaterThanGreaterThanGreaterThan as usize] = 9;
    table[T::Plus as usize] = 10;
    table[T::Minus as usize] = 10;
    table[T::Asterisk as usize] = 11;
    table[T::Slash as usize] = 11;
    table[T::Percent as usize] = 11;
    table[T::AsteriskAsterisk as usize] = 12;
    table
};

macro_rules! keywords {
    ($($text:literal => $kind:ident,)*) => {
        /// The keyword spelled `text`, or `Identifier`.
        pub(crate) fn keyword(text: &[u8]) -> T {
            match text {
                $($text => T::$kind,)*
                _ => T::Identifier,
            }
        }

        pub(crate) const KEYWORDS: &[(&[u8], T)] = &[$(($text, T::$kind),)*];
    };
}

keywords! {
    b"break" => Break,
    b"case" => Case,
    b"catch" => Catch,
    b"class" => Class,
    b"const" => Const,
    b"continue" => Continue,
    b"debugger" => Debugger,
    b"default" => Default,
    b"delete" => Delete,
    b"do" => Do,
    b"else" => Else,
    b"enum" => Enum,
    b"export" => Export,
    b"extends" => Extends,
    b"false" => False,
    b"finally" => Finally,
    b"for" => For,
    b"function" => Function,
    b"if" => If,
    b"import" => Import,
    b"in" => In,
    b"instanceof" => InstanceOf,
    b"new" => New,
    b"null" => Null,
    b"return" => Return,
    b"super" => Super,
    b"switch" => Switch,
    b"this" => This,
    b"throw" => Throw,
    b"true" => True,
    b"try" => Try,
    b"typeof" => TypeOf,
    b"var" => Var,
    b"void" => Void,
    b"while" => While,
    b"with" => With,
    b"implements" => Implements,
    b"interface" => Interface,
    b"let" => Let,
    b"package" => Package,
    b"private" => Private,
    b"protected" => Protected,
    b"public" => Public,
    b"static" => Static,
    b"yield" => Yield,
    b"abstract" => Abstract,
    b"accessor" => Accessor,
    b"as" => As,
    b"asserts" => Asserts,
    b"assert" => Assert,
    b"any" => Any,
    b"async" => Async,
    b"await" => Await,
    b"boolean" => Boolean,
    b"constructor" => Constructor,
    b"declare" => Declare,
    b"get" => Get,
    b"infer" => Infer,
    b"intrinsic" => Intrinsic,
    b"is" => Is,
    b"keyof" => KeyOf,
    b"module" => Module,
    b"namespace" => Namespace,
    b"never" => Never,
    b"out" => Out,
    b"readonly" => Readonly,
    b"require" => Require,
    b"number" => NumberKeyword,
    b"object" => Object,
    b"satisfies" => Satisfies,
    b"set" => Set,
    b"string" => StringKeyword,
    b"symbol" => Symbol,
    b"type" => Type,
    b"undefined" => Undefined,
    b"unique" => Unique,
    b"unknown" => Unknown,
    b"using" => Using,
    b"from" => From,
    b"global" => Global,
    b"bigint" => BigIntKeyword,
    b"override" => Override,
    b"of" => Of,
    b"defer" => Defer,
    b"source" => Source,
}

#[cfg(test)]
mod tests {
    use super::{IS_MODIFIER, KEYWORDS};

    #[test]
    fn the_modifiers_are_these_keywords() {
        let mut modifiers: Vec<&str> = KEYWORDS
            .iter()
            .filter(|(_, kind)| kind.is_modifier())
            .map(|(text, _)| core::str::from_utf8(text).unwrap())
            .collect();
        modifiers.sort_unstable();
        assert_eq!(
            modifiers,
            [
                "abstract",
                "accessor",
                "async",
                "const",
                "declare",
                "default",
                "export",
                "in",
                "out",
                "override",
                "private",
                "protected",
                "public",
                "readonly",
                "static",
            ]
        );
        assert_eq!(
            IS_MODIFIER
                .iter()
                .filter(|&&is_modifier| is_modifier)
                .count(),
            modifiers.len()
        );
    }
}
