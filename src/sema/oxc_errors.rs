//! The errors that oxc reports for code that it can't parse, as of oxlint 1.87.

use crate::hir::{Flags, VarKind, modifier_text};
use crate::messages::Arg;
use std::borrow::Cow;

type Name = Box<[u8]>;

/// A name that's shown with U+FFFD for what isn't UTF-8.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Lossy(Name);

impl From<&[u8]> for Lossy {
    fn from(name: &[u8]) -> Lossy {
        Lossy(name.into())
    }
}

impl Arg for Lossy {
    fn text(&self) -> Cow<'_, [u8]> {
        bstr::BStr::new(&self.0).to_string().into_bytes().into()
    }
}

/// The declared name that's closest to an undeclared one.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Similar(pub Name);

impl Arg for Similar {
    fn text(&self) -> Cow<'_, [u8]> {
        [b"Did you mean '", &self.0[..], b"'?"].concat().into()
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Loop {
    ForIn,
    ForOf,
}

impl Arg for Loop {
    fn text(&self) -> Cow<'_, [u8]> {
        Cow::Borrowed(match self {
            Loop::ForIn => b"in",
            Loop::ForOf => b"of",
        })
    }
}

/// oxc's `ModifierKind`, in oxc's order. A help text lists modifiers in this order, and when several earlier modifiers
/// conflict with one, the message names the first in this order.
pub const MODIFIERS: [Flags; 15] = [
    Flags::AMBIENT,
    Flags::PRIVATE,
    Flags::PROTECTED,
    Flags::PUBLIC,
    Flags::STATIC,
    Flags::READONLY,
    Flags::ABSTRACT,
    Flags::OVERRIDE,
    Flags::ASYNC,
    Flags::CONST,
    Flags::IN,
    Flags::OUT,
    Flags::DEFAULT,
    Flags::ACCESSOR,
    Flags::EXPORT,
];

/// The modifiers that are allowed where another one isn't.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct Allowed(pub Flags);

impl Arg for Allowed {
    fn text(&self) -> Cow<'_, [u8]> {
        let mut names = MODIFIERS
            .iter()
            .filter(|&&it| self.0.contains(it))
            .map(|&it| modifier_text(it));
        let text = match (names.next(), self.0.bits().count_ones()) {
            (None, _) => "No modifiers are allowed here.".to_owned(),
            (Some(only), 1) => format!("Only '{only}' modifier is allowed here."),
            (Some(first), _) => names
                .fold(format!("Allowed modifiers are: {first}"), |list, it| {
                    list + ", " + it
                }),
        };
        text.into_bytes().into()
    }
}

/// [`Diagnostic::oxc`](crate::hir::Diagnostic::oxc)
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Recorded {
    pub error: Oxc,
    /// Where [`Oxc::other_label`] goes.
    pub other_label: Option<(u32, u32)>,
    /// oxc reports the error when its parser reaches this offset, which determines where oxlint prints it.
    pub noticed: Option<u32>,
}

macro_rules! oxc_errors {
    ($(
        $($code:literal)? $Name:ident $(($($fields:tt)+))? = $message:literal
        $(, label: $label:literal)? $(, other: $other:literal)? $(, help: $help:literal)? $(, note: $note:literal)?;
    )+) => {
        crate::error_table! {
            pub enum Oxc { $($Name $(($($fields)+))? = $message,)+ }
        }

        impl Oxc {
            /// 1038 for `TS(1038)`. 0 if the error has no code.
            pub fn code(&self) -> u16 {
                match self { $($(Self::$Name { .. } => $code,)?)+ _ => 0 }
            }

            /// The first label's text.
            pub fn label(&self) -> String {
                self.shown(match self { $($(Self::$Name { .. } => $label,)?)+ _ => "" })
            }

            /// The second label's text.
            pub fn other_label(&self) -> &'static str {
                match self { $($(Self::$Name { .. } => $other,)?)+ _ => "" }
            }

            pub fn help(&self) -> String {
                self.shown(match self { $($(Self::$Name { .. } => $help,)?)+ _ => "" })
            }

            pub fn note(&self) -> &'static str {
                match self { $($(Self::$Name { .. } => $note,)?)+ _ => "" }
            }

            fn shown(&self, text: &str) -> String {
                bstr::BStr::new(&self.fill(text)).to_string()
            }
        }
    };
}

oxc_errors! {
    AccessorWithoutBody = "Getters and setters must have an implementation.";
    AdjacentJsxElements = "Adjacent JSX elements must be wrapped in an enclosing tag.",
        help: "Did you want a JSX fragment `<>...</>`?";
    ArgumentsInField = "'arguments' is not allowed in class field initializer",
        help: "Assign the 'arguments' variable to a temporary variable outside";
    ArgumentsInStaticBlock = "'arguments' is not allowed in static initialization block",
        help: "Assign the 'arguments' variable to a temporary variable outside";
    AssignedInClass(name: Name) = "Cannot assign to '{0}' in strict mode", note: "Classes are always strict mode code";
    AssignedInModule(name: Name) = "Cannot assign to '{0}' in strict mode", note: "Modules are always strict mode code";
    AssignedInStrictMode(name: Name) = "Cannot assign to '{0}' in strict mode", note: "This is strict mode code";
    AssignedInstantiation = "The left-hand side of an assignment expression must be a variable or a property access.";
    AsyncBeforeOf = "The left-hand side of a `for...of` statement may not be `async`",
        help: "Did you mean to use a for await...of statement?";
    AsyncFunctionAsBody = "Async functions can only be declared at the top level or inside a block";
    AwaitInAsync = "Cannot use `await` as an identifier in an async context";
    AwaitInModule = "The keyword 'await' is reserved", note: "The identifier `await` is reserved in module code";
    AwaitInParameter = "await expression not allowed in formal parameter",
        label: "await expression not allowed in formal parameter";
    AwaitInStaticBlock = "Cannot use await in class static initialization block";
    AwaitOutsideAsync = "`await` is only allowed within async functions and at the top levels of modules",
        help: "Either remove this `await` or add the `async` keyword to the enclosing function";
    AwaitUsingInStaticBlock = "Cannot use 'await using' in class static initialization block";
    AwaitWithoutOf = "await can only be used in conjunction with `for...of` statements",
        help: "Did you mean to use a for...of statement?";
    BadEscapeInTemplate = "Bad escape sequence in untagged template literal";
    BareSuper = "'super' can only be used with function calls or in property accesses",
        help: "Replace with `super()` or `super.prop` or `super[prop]`";
    CannotAssign = "Cannot assign to this expression";
    ChainAfterNew = "Invalid optional chain from new expression.";
    ChainWithoutName = "Identifier expected after '?.'", help: "Add an identifier after '?.'";
    ClassAsBody = "Invalid class declaration", help: "Classes can only be declared at top level or inside a block";
    CommaAfterRest = "A rest parameter or binding pattern may not have a trailing comma.",
        help: "Remove the trailing comma here";
    CommaInIndexSignature = "Index signature declarations may not have a trailing comma.",
        help: "Remove the trailing comma here";
    ContinueToNonLoop = "A `continue` statement can only jump to a label of an enclosing `for`, `while` or `do while` statement.",
        label: "This is an non-iteration statement",
        other: "for this label";
    DeclarationAsBody = "Declaration cannot appear in a single-statement context",
        help: "Wrap this declaration in a block statement";
    DecoratorsAroundExport = "Decorators may not appear after 'export' or 'export default' if they also appear before 'export'.";
    DefaultWithOperator = "Only '=' operator can be used for specifying default value.",
        help: "Replace this operator with `=`.";
    DeletedPrivateField = "The operand of a 'delete' operator cannot be a private identifier.";
    DuplicateExport(name: Lossy) = "Duplicated export '{0}'",
        label: "Export has already been declared here",
        other: "It cannot be redeclared here";
    DuplicateRegexFlag(flag: char) = "Flag {0} is mentioned twice in regular expression literal",
        help: "Remove the duplicated flag here";
    EmptyParentheses = "Empty parenthesized expression";
    EnumMemberWithoutInitializer = "Enum member must have initializer.";
    EscapedKeyword = "Keywords cannot contain escape characters";
    Expected(wanted: Name, found: Name) = "Expected `{0}` but found `{1}`",
        label: "`{0}` expected",
        other: "Opened here";
    ExpectedColon(found: Name) = "Expected `:` but found `{0}`",
        label: "`:` expected",
        other: "Conditional starts here";
    ExpectedInList(closer: char, found: Name) = "Expected `,` or `{0}` but found `{1}`",
        label: "`,` or `{0}` expected",
        other: "Opened here";
    ExpectedSwitchClause = "Expected switch clause",
        label: "`case` or `default` clause expected here",
        help: "If this is intended to be the condition for the switch statement, add `case` before it.";
    ExportInCommonJs = "Cannot use export statement outside a module";
    ExportedReservedWord(names: Name) = "A reserved word cannot be used as an exported binding without `from`",
        help: "Did you mean `export { {0} } from 'some-module'`?";
    ExportedUsing(name: Name) = "Using declarations cannot be exported directly.",
        help: "Remove the `export` here and add `export { {0} }` as a separate statement to export the declaration";
    ForAwaitInStaticBlock = "Cannot use 'for await' in class static initialization block";
    ForAwaitOutsideAsync = "`for await` loops are only allowed within async functions and at the top levels of modules",
        help: "Either remove this `await` or add the `async` keyword to the enclosing function";
    FunctionAsBody = "Invalid function declaration",
        help: "In non-strict mode code, functions can only be declared at top level, inside a block, or as the body of an if statement";
    FunctionWithoutBody = "Expected function body", help: "Add a function body (`{}`).";
    GeneratorAsBody = "Generators can only be declared at the top level or inside a block";
    GetterParameters = "A 'get' accessor must not have any formal parameters.", help: "Remove these parameters here";
    HtmlCommentInModule = "HTML comments are not allowed in modules";
    HyphenInJsxMember = "Identifiers in JSX cannot contain hyphens", help: "Remove the hyphen from the identifier";
    IllegalUseStrict = "Illegal 'use strict' directive in function with non-simple parameter list",
        help: "Wrap this function with an IIFE with a 'use strict' directive that returns this function";
    ImportArguments = "Dynamic imports can only accept a module specifier and an optional set of attributes as arguments";
    ImportInCommonJs = "Cannot use import statement outside a module";
    ImportMetaInScript = "Unexpected import.meta expression", help: "import.meta is only allowed in module code";
    ImportMetaProperty = "The only valid property accesses on import are `import.meta`, `import.source()`, and `import.defer()`";
    ImportWithoutSpecifier = "import() requires a specifier.";
    InvalidCharacter(character: Name) = "Invalid Character `{0}`";
    InvalidEscape = "Invalid escape sequence";
    InvalidRegexFlag(flag: char) = "Unexpected flag {0} in regular expression literal",
        help: "The allowed flags are `gimsuydv`";
    InvalidRestInAssignment = "Invalid rest element target in destructuring assignment",
        help: "Expected an identifier or member expression, like `...rest` or `...obj.prop`.";
    InvalidRestInPattern = "Invalid rest element target in destructuring pattern",
        help: "Expected an identifier, like `...rest`.";
    InvalidUnicodeEscape = "Invalid Unicode escape sequence";
    JumpOutOfFunction = "Jump target cannot cross function boundary.";
    LetBeforeOf = "The left-hand side of a `for...of` statement may not start with `let`";
    LexicalAsBody = "Lexical declaration cannot appear in a single-statement context",
        help: "Wrap this declaration in a block statement";
    LexicalLet(kind: VarKind) = "`let` cannot be declared as a variable name inside of a `{0}` declaration";
    LineBreakAfterThrow = "Illegal newline after throw",
        label: "throw starts here",
        other: "A newline is not expected here";
    LineBreakBeforeArrow = "Line terminator not permitted before arrow", help: "Remove the line break before here";
    LoopDeclarations(kind: Loop) = "Only a single declaration is allowed in a `for...{0}` statement";
    MisplacedBreak = "Illegal break statement",
        help: "A `break` statement can only be used within an enclosing iteration or switch statement.";
    MisplacedContinue = "Illegal continue statement: no surrounding iteration statement",
        help: "A `continue` statement can only be used within an enclosing `for`, `while` or `do while` ";
    MisplacedDecorator = "Decorators are not valid here.";
    MisplacedPrivateName = "Unexpected private identifier";
    MissingSemicolon = "Expected a semicolon or an implicit semicolon after a statement, but found none",
        help: "Try inserting a semicolon here";
    MixedCoalesce = "Logical expressions and coalesce expressions cannot be mixed",
        help: "Wrap either expression by parentheses";
    ModifierHere(modifier: Flags, allowed: Option<Allowed>) = "'{0}' modifier cannot be used here.", help: "{1}";
    NameAfterNumber = "Invalid characters after number";
    NestedExport = "'export statement' declaration can only be used at the top level of a module";
    NestedImport = "'import statement' declaration can only be used at the top level of a module";
    NewImport = "Cannot use new with dynamic import", help: "Wrap this with parenthesis";
    NewMetaProperty = "The only valid meta property for new is new.target";
    NewTargetOutsideFunction = "Unexpected new.target expression",
        help: "new.target is only allowed in constructors, functions, and class field initializers";
    NonStringAttribute = "Only string literals are allowed as module attribute values.", help: "Wrap this with quotes";
    OptionalAndDefinite = "A property cannot be both optional and definite.", help: "Remove either the `?` or the `!`";
    OptionalDeclaration = "Optional declaration is not allowed here", help: "Remove the `?`";
    PatternWithOperator = "Invalid left-hand side in assignment";
    PrivateFieldOnSuper = "Private fields cannot be accessed on super";
    PrivateNameAsKey(name: Name) = "Private identifier '{0}' is not allowed in property names";
    PrivateNameOutsideClass(name: Name) = "Private identifier '{0}' is not allowed outside class bodies";
    Redeclared(name: Lossy) = "Identifier `{0}` has already been declared",
        label: "`{0}` has already been declared here",
        other: "It can not be redeclared here";
    RedeclaredLabel(name: Lossy) = "Label `{0}` has already been declared",
        label: "`{0}` has already been declared here",
        other: "It can not be redeclared here";
    RegexFlagCombination = "Invalid regular expression: Invalid unicode flags combination `u` and `v`",
        help: "The `v` flag is a superset of `u`. Use only either of them";
    ReservedInClass(word: Name) = "The keyword '{0}' is reserved", note: "Classes are always strict mode code";
    ReservedInModule(word: Name) = "The keyword '{0}' is reserved", note: "Modules are always strict mode code";
    ReservedInStrictMode(word: Name) = "The keyword '{0}' is reserved",
        note: "This identifier is reserved in strict mode code";
    ReservedWordAsName(word: Name) = "Identifier expected. '{0}' is a reserved word that cannot be used here.";
    RestParameterInitializer = "A rest parameter cannot have an initializer.";
    RestParameterNotLast = "A rest parameter must be last in a parameter list";
    SecondConstructor = "Multiple constructor implementations are not allowed.",
        label: "constructor has already been declared here",
        other: "it cannot be redeclared here";
    SetterInitializer = "A 'set' accessor cannot have an initializer.";
    SetterRest = "A 'set' accessor cannot have rest parameter.";
    ShorthandInitializer = "Invalid assignment in object literal",
        help: "Did you mean to use a ':'? An '=' can only follow a property name when the containing object literal is part of a destructuring pattern.";
    SpreadNotLast = "Spread must be last element";
    StaticPrototype = "Classes may not have a static property named 'prototype'";
    StrictDelete = "Delete of an unqualified identifier in strict mode.";
    StrictEscape = "Invalid escape sequence", help: "\\8 and \\9 are not allowed in strict mode";
    StrictFunctionAsBody = "Invalid function declaration",
        help: "In strict mode code, functions can only be declared at top level or inside a block";
    StrictLeadingZero = "Decimals with leading zeros are not allowed in strict mode", help: "remove the leading zero";
    StrictOctal = "'0'-prefixed octal literals and octal escape sequences are deprecated",
        help: "for octal literals use the '0o' prefix instead";
    StrictWith = "'with' statements are not allowed";
    SuperCallInBaseClass = "'super' can only be referenced in a derived class.",
        other: "class does not have `extends`",
        help: "either remove this super, or extend the class";
    SuperOutsideMethod = "'super' can only be referenced in members of derived classes or object literal expressions.";
    TaggedChain = "Tagged template expressions are not permitted in an optional chain";
    TopLevelUsing = "'using' declarations are not allowed at the top level of a script",
        help: "Wrap this code in a block or use a module";
    TryWithoutHandler = "Missing catch or finally clause",
        help: "Either unwrap this try block or add catch / finally clause";
    UnaryBeforeExponent(operator: Name) = "A unary expression with the '{0}' operator cannot be used as the left operand of an exponentiation expression",
        help: "Wrap the unary expression in parentheses to make the precedence explicit";
    UndeclaredPrivateField(name: Name, similar: Option<Similar>) = "Private field '{0}' must be declared in an enclosing class",
        help: "{1}";
    UndefinedExport(name: Lossy, similar: Option<Similar>) = "Export '{0}' is not defined", help: "{1}";
    UndefinedLabel = "Use of undefined label";
    UnexpectedToken = "Unexpected token";
    UninitializedConst = "Missing initializer in const declaration",
        help: "Add an initializer (e.g. ` = undefined`) here";
    UninitializedPattern = "Missing initializer in destructuring declaration",
        help: "Add an initializer (e.g. ` = undefined`) here";
    UninitializedUsing = "Using declarations must have an initializer.",
        help: "Add an initializer (e.g. ` = undefined`) here";
    UnnamedClass = "A class name is required.";
    UnnamedFunction = "Expected function name",
        help: "Function name is required in function declaration or named export";
    UnterminatedComment = "Unterminated multiline comment";
    UnterminatedRegex = "Unterminated regular expression";
    UnterminatedString = "Unterminated string";
    WrongClosingTag(name: Lossy) = "Expected corresponding JSX closing tag for '{0}'.",
        label: "Expected `</{0}>`",
        other: "Opened here";
    WrongFragmentClosingTag = "Expected corresponding closing tag for JSX fragment.",
        label: "Expected `</>`",
        other: "Opened here";
    YieldBeforeOperand = "Cannot use `yield` as an identifier in a generator context",
        help: "Wrap this in parentheses if you want to use a `yield` expression here";
    YieldInGenerator = "Cannot use `yield` as an identifier in a generator context";
    YieldInParameter = "yield expression not allowed in formal parameter",
        label: "yield expression not allowed in formal parameter";
    YieldOutsideGenerator = "A 'yield' expression is only allowed in a generator body.",
        help: "Either remove this `yield` or change the enclosing function to a generator function (`function*`)";
    1009 TrailingComma = "Trailing comma not allowed.";
    1015 OptionalParameterInitializer = "A parameter cannot have a question mark and an initializer.";
    1016 RequiredAfterOptionalParameter = "A required parameter cannot follow an optional parameter.";
    1021 IndexSignatureWithoutType = "An index signature must have a type annotation.";
    1024 ModifierOutsidePropertyOrIndex(modifier: Flags, allowed: Option<Allowed>) = "'{0}' modifier can only appear on a property declaration or index signature.",
        help: "{1}";
    1028 SecondAccessibility = "Accessibility modifier already seen.", help: "Remove the duplicate modifier.";
    1029 ModifierOrder(modifier: Flags, other: Flags) = "'{0}' modifier must precede '{1}' modifier.";
    1030 RepeatedModifier(modifier: Flags) = "'{0}' modifier already seen.", help: "Remove the duplicate modifier.";
    1031 ModifierOnClassElement(modifier: Flags, allowed: Option<Allowed>) = "'{0}' modifier cannot appear on class elements of this kind.",
        help: "{1}";
    1031 ModifierOnConstructor(modifier: Flags) = "'{0}' modifier cannot appear on a constructor declaration.";
    1035 QuotedModuleName = "Only ambient modules can use quoted names.";
    1036 AmbientStatement = "Statements are not allowed in ambient contexts.";
    1038 NestedDeclare = "A 'declare' modifier cannot be used in an already ambient context.";
    1039 AmbientInitializer = "Initializers are not allowed in ambient contexts.";
    1040 AmbientModifier(modifier: Flags) = "'{0}' modifier cannot be used in an ambient context.";
    1047 OptionalRestParameter = "A rest parameter cannot be optional",
        help: "Remove this `?`. The default value is an empty array";
    1049 SetterParameters = "A 'set' accessor must have exactly one parameter.",
        help: "Remove parameters except the first one here";
    1049 SetterWithoutParameter = "A 'set' accessor must have exactly one parameter.", help: "Add a parameter here";
    1051 SetterOptionalParameter = "A 'set' accessor cannot have an optional parameter.";
    1063 ExportAssignmentInNamespace = "An export assignment cannot be used in a namespace.";
    1070 ModifierOnTypeMember(modifier: Flags, allowed: Allowed) = "'{0}' modifier cannot appear on a type member.",
        help: "{1}";
    1071 ModifierOnIndexSignature(modifier: Flags, allowed: Allowed) = "'{0}' modifier cannot appear on an index signature.",
        help: "{1}";
    1079 DeclaredImport = "A 'declare' modifier cannot be used with an import declaration.";
    1090 ModifierOnParameter(modifier: Flags, allowed: Allowed) = "'{0}' modifier cannot appear on a parameter.",
        help: "{1}";
    1092 ConstructorTypeParameters = "Type parameters cannot appear on a constructor declaration",
        help: "Instead, add type parameters to the class itself";
    1093 ConstructorReturnType = "Type annotation cannot appear on a constructor declaration.";
    1094 AccessorTypeParameters = "An accessor cannot have type parameters.";
    1095 SetterReturnType = "A 'set' accessor cannot have a return type annotation.";
    1096 IndexParameters = "An index signature must have exactly one parameter.";
    1097 EmptyExtends = "'extends' list cannot be empty.";
    1098 EmptyTypeParameters = "Type parameter list cannot be empty.";
    1113 SecondDefaultClause = "A 'default' clause cannot appear more than once in a 'switch' statement.",
        label: "First 'default' clause is here.",
        other: "Another 'default' clause cannot appear here.";
    1141 StringLiteralExpected = "String literal expected.";
    1147 ImportInNamespace = "Import declarations in a namespace cannot reference a module.";
    1164 ComputedEnumMember = "Computed property names are not allowed in enums.";
    1172 SecondExtends = "'extends' clause already seen";
    1173 ExtendsAfterImplements = "'extends' clause must precede 'implements' clause",
        label: "'implements' clause found here",
        other: "'extends' clause found here",
        help: "Move the 'extends' clause before the 'implements' clause";
    1174 SecondBaseClass = "Classes can only extend a single class.",
        help: "Remove the extra base class or use interfaces for multiple inheritance";
    1175 SecondImplements = "'implements' clause already seen",
        help: "Merge the two 'implements' clauses into one by a ','";
    1176 InterfaceImplements = "Interface declaration cannot have 'implements' clause.";
    1183 AmbientImplementation = "An implementation cannot be declared in ambient contexts.";
    1184 ModifierOnStaticBlock = "Modifiers cannot appear here.";
    1187 ParameterPropertyPattern = "A parameter property may not be declared using a binding pattern.";
    1194 ExportInNamespace = "Export declarations are not permitted in a namespace.";
    1221 AmbientGenerator = "Generators are not allowed in an ambient context.";
    1222 GeneratorOverload = "An overload signature cannot be declared as a generator.";
    1228 MisplacedTypePredicate = "A type predicate is only allowed in return type position for functions and methods.";
    1234 NestedAmbientModule = "An ambient module declaration is only allowed at the top level in a file.";
    1235 NestedNamespace = "A namespace declaration is only allowed at the top level of a namespace or module.";
    1242 MisplacedAbstract = "'abstract' modifier can only appear on a class, method, or property declaration.";
    1243 ConflictingModifiers(modifier: Flags, other: Flags, allowed: Option<Allowed>) = "'{0}' modifier cannot be used with '{1}' modifier.",
        help: "{2}";
    1244 AbstractMethodInConcreteClass = "Abstract methods can only appear within an abstract class.";
    1245 AbstractMethodBody(name: Name) = "Method '{0}' cannot have an implementation because it is marked abstract.";
    1248 ConstMember = "A class member cannot have the 'const' keyword.", help: "Did you mean `readonly`?";
    1249 DecoratedOverload = "A decorator can only decorate a method implementation, not an overload.",
        help: "Move this after all the overloads";
    1253 AbstractPropertyInConcreteClass = "Abstract properties can only appear within an abstract class.";
    1255 MisplacedDefinite = "A definite assignment assertion '!' is not permitted in this context.";
    1257 RequiredAfterOptionalElement = "A required element cannot follow an optional element.",
        label: "Required element here",
        other: "Optional element seen here";
    1263 DefiniteWithInitializer = "Declarations with initializers cannot also have definite assignment assertions.";
    1264 DefiniteWithoutType = "Declarations with definite assignment assertions must also have type annotations.";
    1267 AbstractInitializer(name: Name) = "Property '{0}' cannot have an initializer because it is marked abstract.";
    1268 IndexParameterType = "An index signature parameter type must be 'string', 'number', 'symbol', or a template literal type.";
    1273 ModifierOnTypeParameter(modifier: Flags) = "'{0}' modifier cannot be used on a type parameter.";
    1274 MisplacedVariance(modifier: Flags) = "'{0}' modifier can only appear on a type parameter of a class, interface or type alias.";
    1275 ModifierOutsideProperty(modifier: Flags, allowed: Option<Allowed>) = "'{0}' modifier can only appear on a property declaration.",
        help: "{1}";
    1276 OptionalAccessor = "An 'accessor' property cannot be declared optional.", help: "Remove this `?`";
    1277 MisplacedConstParameter = "'const' modifier can only appear on a type parameter of a function, method or class";
    1316 NestedGlobalExport = "Global module exports may only appear at top level.";
    1318 AbstractAccessorBody(name: Name) = "Accessor '{0}' cannot have an implementation because it is marked abstract.";
    1319 DefaultExportInNamespace = "A default export can only be used in an ECMAScript-style module.";
    1325 SpreadInImport = "Argument of dynamic import cannot be a spread element.";
    1337 LiteralIndexParameter = "An index signature parameter type cannot be a literal type or generic type. Consider using a mapped object type instead.";
    1338 MisplacedInfer = "'infer' declarations are only permitted in the 'extends' clause of a conditional type.";
    1354 MisplacedReadonlyType = "'readonly' type modifier is only permitted on array and tuple literal types.";
    1363 TypeOnlyDefaultAndNamed = "A type-only import can specify a default import or named bindings, but not both.";
    1392 TypeOnlyAlias = "An import alias cannot use 'import type'";
    1502 BothUnicodeFlags = "The 'u' and 'v' regular expression flags cannot be enabled at the same time",
        help: "v flag enables additional syntax over u flag";
    1545 AmbientUsing = "'using' declarations are not allowed in ambient contexts.";
    1546 AmbientAwaitUsing = "'await using' declarations are not allowed in ambient contexts.";
    2206 TypeInTypeImport = "The 'type' modifier cannot be used on a named import when 'import type' is used on its import statement.",
        help: "Remove this 'type' modifier";
    2207 TypeInTypeExport = "The 'type' modifier cannot be used on a named export when 'export type' is used on its export statement.",
        help: "Remove this 'type' modifier";
    2309 ExportAssignmentWithExports = "An export assignment cannot be used in a module with other exported elements",
        help: "If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.";
    2337 SuperCallOutsideConstructor = "Super calls are not permitted outside constructors or in nested functions inside constructors.";
    2368 ReservedTypeParameterName(name: Name) = "Type parameter name cannot be '{0}'";
    2369 ParameterPropertyInOverload = "A parameter property is only allowed in a constructor implementation.";
    2390 ConstructorWithoutImplementation = "Constructor implementation is missing.";
    2391 FunctionWithoutImplementation = "Function implementation is missing or not immediately following the declaration.";
    2398 ParameterPropertyNamedConstructor = "'constructor' cannot be used as a parameter property name.";
    2404 ForInTypeAnnotation = "The left-hand side of a 'for...in' statement cannot use a type annotation.",
        help: "This iterator's type will be inferred from the iterable. You can safely remove the type annotation.";
    2414 ReservedClassName(name: Name) = "Class name cannot be '{0}'";
    2427 ReservedInterfaceName(name: Name) = "Interface name cannot be '{0}'";
    2431 ReservedEnumName(name: Name) = "Enum name cannot be '{0}'";
    2435 AmbientModuleInModule = "Ambient modules cannot be nested in other modules or namespaces.";
    2452 NumericEnumMember = "An enum member cannot have a numeric name.";
    2457 ReservedTypeAliasName(name: Name) = "Type alias name cannot be '{0}'";
    2483 ForOfTypeAnnotation = "The left-hand side of a 'for...of' statement cannot use a type annotation.",
        help: "This iterator's type will be inferred from the iterable. You can safely remove the type annotation.";
    2499 InterfaceExtendsExpression = "An interface can only extend an identifier/qualified-name with optional type arguments.";
    2528 SecondDefaultExport = "A module cannot have multiple default exports.";
    2670 GlobalWithoutDeclare = "Augmentations for the global scope should have 'declare' modifier unless they appear in already ambient context.";
    2681 ThisParameterOfConstructor = "A constructor cannot have a `this` parameter.";
    2730 ThisParameterOfArrow = "An arrow function cannot have a `this` parameter.",
        help: "Arrow function does not bind `this` and inherits `this` from the outer scope";
    2804 StaticAndInstanceName(name: Name) = "Duplicate identifier `{0}`. Static and instance elements cannot share the same private name.",
        label: "`{0}` has already been declared here",
        other: "It can not be redeclared here";
    7059 ReservedAssertion = "This syntax is reserved in files with the .mts or .cts extension. Use an `as` expression instead.";
    7060 ReservedTypeParameter = "This syntax is reserved in files with the .mts or .cts extension. Add a trailing comma or explicit constraint.";
    8002 ImportEqualsInJavaScript = "'import ... =' can only be used in TypeScript files.",
        help: "TypeScript transforms 'import ... =' to 'const ... ='";
    8005 ImplementsInJavaScript = "'implements' clauses can only be used in TypeScript files.";
    8009 ModifierInJavaScript(modifier: Flags) = "The '{0}' modifier can only be used in TypeScript files.";
    8011 TypeArgumentsInJavaScript = "Type arguments can only be used in TypeScript files.";
    8012 ParameterModifierInJavaScript(allowed: Allowed) = "Parameter modifiers can only be used in TypeScript files.",
        help: "{0}";
    8016 AssertionInJavaScript = "Type assertion expressions can only be used in TypeScript files.";
    8037 SatisfiesInJavaScript = "Type satisfaction expressions can only be used in TypeScript files.";
    17000 EmptyJsxAttribute = "JSX attributes must only be assigned a non-empty 'expression'.";
    17019 NonNullableSuffix(inner: Name) = "'!' at the end of a type is not valid TypeScript syntax.",
        help: "Did you mean to write '{0}'?";
    17019 NullableSuffix(inner: Name) = "'?' at the end of a type is not valid TypeScript syntax.",
        help: "Did you mean to write '{0} | null | undefined'?";
    17020 NonNullablePrefix(inner: Name) = "'!' at the start of a type is not valid TypeScript syntax.",
        help: "Did you mean to write '{0}'?";
    17020 NullablePrefix(inner: Name) = "'?' at the start of a type is not valid TypeScript syntax.",
        help: "Did you mean to write '{0} | null | undefined'?";
    18010 AccessibilityOfPrivateName = "An accessibility modifier cannot be used with a private identifier.",
        help: "Private identifiers are enforced at runtime, while accessibility modifiers only affect type checking, so using both is redundant.";
    18019 AbstractPrivateName = "'abstract' modifier cannot be used with a private identifier.";
    18041 ReturnInStaticBlock = "A 'return' statement cannot be used inside a class static block.";
    18058 DeferredDefaultImport = "Default imports are not allowed in a deferred import.";
    18059 DeferredNamedImports = "Named imports are not allowed in a deferred import.";
}
