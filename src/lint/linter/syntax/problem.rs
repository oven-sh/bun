//! Why a parser throws.

use crate::linter::config::InvalidParserOptions;
use crate::regex;
use bun_sema::hir::{Diagnostic, Flags, VarKind};
use bun_sema::messages::{self, Arg};
use bun_sema::oxc_errors::{Loop, Oxc};
use std::borrow::Cow;

type Name = Box<[u8]>;

#[derive(PartialEq)]
pub(super) enum Problem {
    Acorn(Acorn),
    Estree(Estree),
    Oxc(Oxc),
    OxcRegex(regex::Oxc),
    ParserOptions(InvalidParserOptions),
    /// TypeScript's message `code`.
    TypeScript {
        code: u32,
        args: Box<[Name]>,
    },
    /// A message of TypeScript's that oxc has word for word, with its code.
    SharedWithOxc(u16),
}

impl Problem {
    pub(super) fn message(&self) -> Vec<u8> {
        let typescript = |code: u32, args: &[Name]| {
            let mut message = Vec::new();
            messages::format(
                &mut message,
                messages::message(code).map_or("", |it| it.1),
                args,
            );
            message
        };
        match self {
            Problem::Acorn(it) => it.message(),
            Problem::Estree(it) => it.message(),
            Problem::Oxc(it) => it.message(),
            Problem::OxcRegex(it) => format!("Invalid regular expression: {}", it.message).into(),
            Problem::ParserOptions(it) => it.message(),
            Problem::TypeScript { code, args } => typescript(*code, args),
            Problem::SharedWithOxc(code) => typescript((*code).into(), &[]),
        }
    }
}

impl From<Acorn> for Problem {
    fn from(it: Acorn) -> Problem {
        Problem::Acorn(it)
    }
}

impl From<Estree> for Problem {
    fn from(it: Estree) -> Problem {
        Problem::Estree(it)
    }
}

impl From<Oxc> for Problem {
    fn from(it: Oxc) -> Problem {
        Problem::Oxc(it)
    }
}

impl From<&Diagnostic> for Problem {
    fn from(it: &Diagnostic) -> Problem {
        match messages::message(it.code) {
            Some(_) => Problem::TypeScript {
                code: it.code,
                args: it.args.clone(),
            },
            None => Oxc::UnexpectedToken.into(),
        }
    }
}

impl Arg for regex::SyntaxError {
    fn text(&self) -> Cow<'_, [u8]> {
        self.reason().as_bytes().into()
    }
}

bun_sema::error_table! {
    /// What acorn, espree and Babel throw.
    pub(super) enum Acorn {
        AccessorConstructor = "Constructor can't have get/set modifier",
        AccessorInPattern = "Object pattern can't contain getter or setter",
        AngleInJsxText = "Unexpected token `>`. Did you mean `&gt;` or `{\">\"}`?",
        ArgumentsInField = "Cannot use 'arguments' in class field initializer",
        ArgumentsInStaticBlock = "Cannot use arguments in class static initialization block",
        AssignedChain = "Optional chaining cannot appear in left-hand side",
        AssignedRvalue = "Assigning to rvalue",
        AsyncBeforeOf = "The left-hand side of a for-of loop may not be 'async'.",
        AsyncConstructor = "Constructor can't be an async method",
        AsyncFunctionAsBody = "Async functions can only be declared at the top level or inside a block",
        AwaitDefault = "Await expression cannot be a default value",
        AwaitInAsync = "Cannot use 'await' as identifier inside an async function",
        AwaitInStaticBlock = "Cannot use await in class static initialization block",
        AwaitOutsideAsync = "Cannot use keyword 'await' outside an async function",
        BabelExpectedBrace = "Unexpected token, expected \"{\"",
        BabelMissingSemicolon = "Missing semicolon.",
        BadCharacterEscape = "Bad character escape sequence",
        BraceInJsxText = "Unexpected token `}`. Did you mean `&rbrace;` or `{\"}\"}`?",
        CommaAfterRest = "Comma is not permitted after the rest element",
        CompoundDefault = "Only '=' operator can be used for specifying default value.",
        ConstructorField = "Classes can't have a field named 'constructor'",
        DeferredImport = "Only `import defer * as x` is valid",
        DeletedPrivateField = "Private fields can not be deleted",
        DoubledSeparator = "Numeric separator must be exactly one underscore",
        DuplicateExport(name: Name) = "Duplicate export '{0}'",
        DuplicateParameter = "Argument name clash",
        DuplicateRegexFlag = "Duplicate regular expression flag",
        DuplicateRegexModifiers(pattern: Name) = "Invalid regular expression: /{0}/: Duplicate regular expression modifiers",
        EscapedImportMeta = "'import.meta' must not contain escaped characters",
        EscapedNewTarget = "'new.target' must not contain escaped characters",
        ExpectedUnicodeEscape = "Expecting Unicode escape sequence \\uXXXX",
        ExportedString = "A string literal cannot be used as an exported binding without `from`.",
        GeneratorConstructor = "Constructor can't be a generator",
        GetterParameters = "getter should have no params",
        IllegalUseStrict = "Illegal 'use strict' directive in function with non-simple parameter list",
        ImportArguments = "`import()` requires exactly one or two arguments",
        ImportMetaInScript = "Cannot use 'import.meta' outside a module",
        ImportMetaProperty = "The only valid meta property for import is 'import.meta'",
        InvalidEscape = "Invalid escape sequence",
        InvalidNumber = "Invalid number",
        InvalidRegex(pattern: Name, reason: regex::SyntaxError) = "Invalid regular expression: /{0}/: {1}",
        InvalidRegexFlag = "Invalid regular expression flag",
        InvalidRegexModifiers(pattern: Name) = "Invalid regular expression: /{0}/: Invalid regular expression modifiers",
        InvalidUnicodeEscape = "Invalid Unicode escape",
        LeadingDecorators = "Leading decorators must be attached to a class declaration",
        LeadingSeparator = "Numeric separator is not allowed at the first of digits",
        LexicalAsBody = "Lexical declaration cannot appear in a single-statement context",
        LexicalLet = "let is disallowed as a lexically bound name",
        LineBreakAfterThrow = "Illegal newline after throw",
        LineBreakBeforeArrow = "No line break is allowed before '=>'",
        LoneSurrogate = "An export name cannot include a lone surrogate.",
        LoopInitializer(kind: Loop) = "for-{0} loop variable declaration may not have an initializer",
        MisplacedBreak = "Unsyntactic break",
        MisplacedContinue = "Unsyntactic continue",
        MixedCoalesce = "Logical expressions and coalesce expressions cannot be mixed. Wrap either by parentheses",
        ModuleSyntaxInScript = "'import' and 'export' may appear only with 'sourceType: module'",
        NameAfterNumber = "Identifier directly after number",
        NestedModuleSyntax = "'import' and 'export' may only appear at the top level",
        NewImport = "Cannot use new with import",
        NewMetaProperty = "The only valid meta property for new is 'new.target'",
        NewTargetOutsideFunction = "'new.target' can only be used in functions and class static block",
        PrivateConstructor = "Classes can't have an element named '#constructor'",
        PrivateFieldOnSuper = "Private fields can't be accessed on super",
        Redeclared(name: Name) = "Identifier '{0}' has already been declared",
        RedeclaredLabel(name: Name) = "Label '{0}' is already declared",
        RedeclaredPrivateName(name: Name) = "Identifier '{0}' has already been declared",
        ReservedKeyword(word: Name) = "The keyword '{0}' is reserved",
        RestDefault = "Rest elements cannot have a default value",
        ReturnOutsideFunction = "'return' outside of function",
        SecondConstructor = "Duplicate constructor in the same class",
        SecondDefaultClause = "Multiple default clauses",
        SecondProto = "Redefinition of __proto__ property",
        SeparatorInOctal = "Numeric separator is not allowed in legacy octal numeric literals",
        SequenceInJsx = "Sequence expressions cannot be directly nested inside JSX",
        SetterParameters = "setter should have exactly one param",
        SetterRest = "Setter cannot use rest params",
        ShorthandInitializer = "Shorthand property assignments are valid only in destructuring patterns",
        SpreadInImport = "`...` is not allowed in `import()`",
        StaticPrototype = "Classes may not have a static property named prototype",
        StaticPrototypeField = "Classes can't have a static field named 'prototype'",
        StrictAssignment(name: Name) = "Assigning to {0} in strict mode",
        StrictBinding(name: Name) = "Binding {0} in strict mode",
        StrictDelete = "Deleting local variable in strict mode",
        StrictOctal = "Octal literal in strict mode",
        StrictWith = "'with' in strict mode",
        SuperCallOutsideConstructor = "super() call outside constructor of a subclass",
        SuperOutsideMethod = "'super' keyword outside a method",
        TaggedChain = "Optional chaining cannot appear in the tag of tagged template expressions",
        TemplateAtEnd = "Unterminated template literal",
        TopLevelUsing = "Using declaration cannot appear in the top level when source type is `script` or in the bare case statement",
        TrailingCommaInImport = "Trailing comma is not allowed in import()",
        TrailingSeparator = "Numeric separator is not allowed at the last of digits",
        TryWithoutHandler = "Missing catch or finally clause",
        UndeclaredPrivateField(name: Name) = "Private field '{0}' must be declared in an enclosing class",
        UndefinedExport(name: Name) = "Export '{0}' is not defined",
        Unexpected = "Unexpected token",
        UnexpectedCharacter(character: Name) = "Unexpected character '{0}'",
        UnexpectedKeyword(word: Name) = "Unexpected keyword '{0}'",
        UnexpectedToken(token: Name) = "Unexpected token {0}",
        UninitializedAwaitUsing = "Missing initializer in await using declaration",
        UninitializedPattern = "Complex binding patterns require an initialization value",
        UninitializedUsing = "Missing initializer in using declaration",
        UnterminatedComment = "Unterminated comment",
        UnterminatedRegex = "Unterminated regular expression",
        UnterminatedString = "Unterminated string constant",
        UnterminatedTemplate = "Unterminated template",
        UsingAsBody = "Using declaration is not allowed in single-statement positions",
        UsingInForIn = "Using declaration is not allowed in for-in loops",
        UsingPattern = "Using declaration cannot have destructuring patterns",
        YieldDefault = "Yield expression cannot be a default value",
        YieldInGenerator = "Cannot use 'yield' as identifier inside a generator",
    }
}

bun_sema::error_table! {
    /// What typescript-estree throws.
    pub(super) enum Estree {
        AbstractAccessorBody = "An abstract accessor cannot have an implementation.",
        AbstractInitializer = "Abstract property cannot have an initializer.",
        AbstractMethodBody(name: Name) = "Method '{0}' cannot have an implementation because it is marked abstract.",
        AmbientAsync = "'async' modifier cannot be used in an ambient context.",
        AmbientGenerator = "Generators are not allowed in an ambient context.",
        AmbientImplementation = "An implementation cannot be declared in ambient contexts.",
        AmbientInitializer = "Initializers are not permitted in ambient contexts.",
        CatchInitializer = "Catch clause variable cannot have an initializer.",
        ComputedEnumMember = "Computed property names are not allowed in enums.",
        ConstructorField = "Classes may not have a field named 'constructor'.",
        DeclareOnClassElement = "'declare' modifier cannot appear on class elements of this kind.",
        DeclaredUsing(kind: VarKind) = "'declare' modifier cannot appear on a '{0}' declaration.",
        DecoratedOverload = "A decorator can only decorate a method implementation, not an overload.",
        DeferredDefaultImport = "Default imports are not allowed in a deferred import.",
        DeferredNamedImports = "Named imports are not allowed in a deferred import.",
        DefiniteProperty = "A property assignment cannot have an exclamation token.",
        DefiniteShorthand = "A shorthand property assignment cannot have an exclamation token.",
        DefiniteWithInitializer = "Declarations with initializers cannot also have definite assignment assertions.",
        DefiniteWithoutType = "Declarations with definite assignment assertions must also have type annotations.",
        EmptyDeclarationList = "A variable declaration list must have at least one variable declarator.",
        EmptyHeritage(keyword: Name) = "'{0}' list cannot be empty.",
        EmptyThrow = "A throw statement must throw an expression.",
        EmptyTypeArguments = "Type argument list cannot be empty.",
        EmptyTypeParameters = "Type parameter list cannot be empty.",
        ExportedString = "A string literal cannot be used as a local exported binding without `from`.",
        ExtendsAfterImplements = "'extends' clause must precede 'implements' clause.",
        GeneratorSignature = "A function signature cannot be declared as a generator.",
        ImplementsExpression = "A class can only implement an identifier/qualified-name with optional type arguments.",
        ImportArguments = "Dynamic import requires exactly one or two arguments.",
        ImportMetaProperty(name: Name) = "'{0}' is not a valid meta-property for keyword 'import'.",
        InterfaceExtendsExpression = "Interface declaration can only extend an identifier/qualified name with optional type arguments.",
        InterfaceImplements = "Interface declaration cannot have 'implements' clause.",
        LoopDeclarations(kind: Loop) = "Only a single variable declaration is allowed in a 'for...{0}' statement.",
        LoopInitializer(kind: Loop) = "The variable declaration of a 'for...{0}' statement cannot have an initializer.",
        LoopTarget(kind: Loop) = "The left-hand side of a 'for...{0}' statement must be a variable or a property access.",
        LoopTypeAnnotation(kind: Loop) = "The variable declaration of a 'for...{0}' statement cannot have a type annotation.",
        MappedTypeMember = "A mapped type may not declare properties or methods.",
        MethodWithoutBody = "'{' expected.",
        MisplacedAbstract = "'abstract' modifier can only appear on a class, method, or property declaration.",
        MisplacedAccessor = "'accessor' modifier can only appear on a property declaration.",
        MisplacedDecorator = "Decorators are not valid here.",
        MisplacedDefinite = "A definite assignment assertion '!' is not permitted in this context.",
        MisplacedReadonly = "'readonly' modifier can only appear on a property declaration or index signature.",
        MisplacedVariance(modifier: Flags) = "'{0}' modifier can only appear on a type parameter of a class, interface or type alias",
        ModifierHere(modifier: Flags) = "'{0}' modifier cannot be used here.",
        ModifierOnIndexSignature(modifier: Flags) = "'{0}' modifier cannot appear on an index signature",
        ModifierOnModuleElement(modifier: Flags) = "'{0}' modifier cannot appear on a module or namespace element.",
        ModifierOnParameter(modifier: Flags) = "'{0}' modifier cannot appear on a parameter.",
        ModifierOnTypeMember(modifier: Flags) = "'{0}' modifier cannot appear on a type member",
        ModifierOnTypeParameter(modifier: Flags) = "'{0}' modifier cannot appear on a type parameter",
        ModuleSpecifier = "Module specifier must be a string literal.",
        NumericEnumMember = "An enum member cannot have a numeric name.",
        OptionalProperty = "A property assignment cannot have a question token.",
        OptionalShorthand = "A shorthand property assignment cannot have a question token.",
        ParameterPropertyOutsideConstructor = "A parameter property is only allowed in a constructor implementation.",
        ParameterPropertyPattern = "A parameter property may not be declared using a binding pattern.",
        PrivateNameAfterOperator = "Private identifiers are only allowed on the left-hand-side of an 'in' expression.",
        PrivateNameBeforeOperator = "Private identifiers cannot appear on the right-hand-side of an 'in' expression.",
        RestParameterProperty = "A parameter property cannot be a rest parameter.",
        SecondAccessibility = "Accessibility modifier already seen.",
        SecondBaseClass = "Classes can only extend a single class.",
        SecondDefaultClause = "A 'default' clause cannot appear more than once in a 'switch' statement.",
        SecondExtends = "'extends' clause already seen.",
        SecondImplements = "'implements' clause already seen.",
        SignatureInitializer = "A property signature cannot have an initializer.",
        SourcePhaseBindings = "Named and namespace imports are not allowed in a source phase import.",
        StringLiteralExpected = "String literal expected.",
        TaggedChain = "Tagged template expressions are not permitted in an optional chain.",
        TypeOnlyAlias = "An import alias cannot use 'import type'",
        TypeOnlyDefaultAndNamed = "A type-only import can specify a default import or named bindings, but not both.",
        UncalledImportDefer = "'import.defer' is only valid when called. Use 'import.defer()' instead.",
        UncalledImportSource = "'import.source' is only valid when called. Use 'import.source()' instead.",
        UninitializedUsing(kind: VarKind) = "'{0}' declarations must be initialized.",
        UnnamedClass = "A class declaration without the 'default' modifier must have a name.",
        UpdateTarget = "Invalid left-hand side expression in unary operation",
        UsingInForIn(kind: VarKind) = "The left-hand side of a 'for...in' statement cannot be a '{0}' declaration.",
        UsingPattern(kind: VarKind) = "'{0}' declarations may not have binding patterns.",
    }
}
