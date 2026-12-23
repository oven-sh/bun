//! The React Compiler's diagnostics for a function, with spans into the file's text.

use bun_core::strings;
use bun_lint::span::Span;
use bun_react_compiler::diagnostics::{CompilerSuggestionKind, ErrorCategory};
use std::fmt;

/// Which of the compiler's two types a [`Finding`] was.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FindingKind {
    /// `CompilerDiagnostic`
    Diagnostic,
    /// `CompilerErrorDetail`, which has one span and no separate message.
    ErrorDetail,
}

/// One of the compiler's `CompilerDiagnostic`s or `CompilerErrorDetail`s.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Finding {
    pub category: ErrorCategory,
    pub reason: Reason,
    pub description: Option<Description>,
    /// In the order the compiler added them. A `CompilerErrorDetail` has exactly one, a
    /// [`Detail::Error`] without a message.
    pub details: Vec<Detail>,
    pub suggestions: Vec<Suggestion>,
    pub kind: FindingKind,
    /// oxc's `FunctionNode::diagnostic_span()` for the compiled function. A diagnostic without a
    /// span is reported there.
    pub function_span: Option<Span>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Detail {
    Error {
        span: Option<Span>,
        message: Option<Message>,
    },
    Hint {
        message: Message,
    },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Suggestion {
    pub range: Span,
    pub kind: CompilerSuggestionKind,
}

/// What `text` has in place of each `{hole}` of `template`. `None` if the words around the holes differ.
fn fill_ins<'t>(template: &str, text: &'t str) -> Option<[&'t str; 3]> {
    let words = strings::split_any(template.as_bytes(), b"{}").step_by(2);
    let mut words = words.peekable();
    let mut rest = text.as_bytes().strip_prefix(words.next()?)?;
    let mut found = [""; 3];
    for slot in &mut found {
        let Some(next) = words.next() else { break };
        let hole;
        (hole, rest) = match words.peek() {
            Some(_) => strings::split_once(rest, next)?,
            None => (rest.strip_suffix(next)?, &[][..]),
        };
        *slot = std::str::from_utf8(hole).ok()?;
    }
    rest.is_empty().then_some(found)
}

/// The compiler has only text for a failure. `from` tells which one it is, and `Display` gives the same text back.
/// `own` has what this crate says itself. A variant's fields are in the order of the holes.
///
/// test/internal/source-lints/react-compiler-texts.test.ts looks for each literal in the compiler, so a text that the
/// compiler puts together is split where it does that.
macro_rules! texts {
    (
        $name:ident {
            $($known:ident $({ $($hole:ident),+ })? = $($text:literal)+,)*
        } own {
            $($own:ident $({ $($field:ident),+ })? = $own_text:literal,)*
        }
    ) => {
        #[derive(Clone, Debug, PartialEq, Eq)]
        pub enum $name {
            $($known $({ $($hole: String),+ })?,)*
            $($own $({ $($field: String),+ })?,)*
            /// Anything else that the compiler says.
            #[cfg_attr(mordant, allow(stringly_error))] // It's only printed.
            Upstream(String),
        }

        impl From<String> for $name {
            fn from(text: String) -> Self {
                $(if let Some([$($($hole,)+)? ..]) = fill_ins(concat!($($text),+), &text) {
                    return $name::$known $({ $($hole: $hole.to_owned()),+ })?;
                })*
                $name::Upstream(text)
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                match self {
                    $($name::$known $({ $($hole),+ })? => write!(f, concat!($($text),+) $($(, $hole = $hole)+)?),)*
                    $($name::$own $({ $($field),+ })? => write!(f, $own_text),)*
                    $name::Upstream(text) => f.write_str(text),
                }
            }
        }
    };
}

texts! {
    Reason {
        ConditionalHook = "Hooks must always be called in a consistent order, and may not be called conditionally. \
            See the Rules of Hooks (https://react.dev/warnings/invalid-hook-call-warning)",
        HookUsedAsValue = "Hooks may not be referenced as normal values, they must be called. See \
            https://react.dev/reference/rules/react-calls-components-and-hooks#never-pass-around-hooks-as-regular-values",
        DynamicHook = "Hooks must be the same function on every render, but this value may change over time to a \
            different function. See \
            https://react.dev/reference/rules/react-calls-components-and-hooks#dont-dynamically-use-hooks",
        HookInFunctionExpression = "Hooks must be called at the top level in the body of a function component or \
            custom hook, and may not be called within function expressions. See the Rules of Hooks \
            (https://react.dev/warnings/invalid-hook-call-warning)",

        MemoFunctionNotInline = "Expected the first argument to be an inline function expression",
        MemoDependenciesNotSimple =
            "Expected the dependency list to be an array of simple expressions (e.g. `x`, `x.y.z`, `x?.y?.z`)",
        MemoDependenciesNotArray { hook } = "Expected the dependency list for {hook} to be an array literal",
        MemoCallbackParameters = "useMemo() callbacks may not accept parameters",
        AsyncOrGeneratorMemoCallback = "useMemo() callbacks may not be async or generator functions",
        MemoReassignsOuterVariable = "useMemo() callbacks may not reassign variables declared outside of the callback",
        MemoReturnsNothing = "useMemo() callbacks must return a value",
        MissingMemoDependencies = "Found " "missing" " memoization dependencies",
        MissingEffectDependencies = "Found " "missing" " effect dependencies",

        ImmutableValue = "This value cannot be modified",
        AccessedBeforeDeclaration = "Cannot access variable before it is declared",
        ReassignedAfterRender = "Cannot reassign variable after render completes",
        ReassignedInAsyncFunction = "Cannot reassign variable in async function",
        KnownMutableFunction = "Cannot modify local variables after render completes",
        SetStateInMemo = "Calling setState from useMemo may trigger an infinite loop",
        SetStateInRender = "Cannot call setState during render",

        EmptyGoto = "Unexpected empty block with `goto` terminal",
        NoBindingForDeclaration = "(BuildHIR::lowerAssignment) Could not find binding for declaration.",
        UnexpectedHoistedFunction = "[PruneHoistedContexts] Unexpected hoisted function",

        TryWithoutCatch = "(BuildHIR::lowerStatement) Handle TryStatement without a catch clause",
        TryWithFinally = "(BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause",
        ForAwait = "(BuildHIR::lowerStatement) Handle for-await loops",
        ClassExpression = "(BuildHIR::lowerExpression) Handle ClassExpression expressions",
        ComputedKeyInPattern = "(BuildHIR::lowerAssignment) Handle computed properties in ObjectPattern",
        ObjectMethod { kind } = "(BuildHIR::lowerExpression) Handle {kind} functions in ObjectExpression",
        ObjectPatternRest { kind } = "(BuildHIR::lowerAssignment) Handle {kind} rest element in ObjectPattern",
        CannotBeReordered { kind } =
            "(BuildHIR::node.lowerReorderableExpression) Expression type `{kind}` cannot be safely reordered",
        UnreachableCode = "Support functions with unreachable code that may contain hoisted declarations",
        UpdateOfOuterVariable = "(BuildHIR::lowerExpression) Support UpdateExpression where argument is a global",
        UpdateOfGlobal = "UpdateExpression where argument is a global is not yet supported",
        LogicalAssignment = "Logical assignment operators (||=, &&=, ??=) are not yet supported",
        LocalFbt = "Support local variables named `fbt`",
        UsedBeforeDefined = "[hoisting] EnterSSA: Expected identifier to be defined before being used",
        DestructuredContextVariable = "Support destructuring of context variables",
        TooDeep = "Support functions of this size",

        ConstReassignment = "Cannot reassign a `const` variable",
        ColonInJsxNamespace = "Expected JSXNamespacedName to have no colons in the namespace or name",
        DeleteOfNonProperty = "Only object properties can be deleted",
        Eval = "The 'eval' function is not supported",
        With = "JavaScript 'with' syntax is not supported",
        InlineClass = "Inline `class` declarations are not supported",
    } own {
        ImplicitArguments = "Implicit 'arguments' is not supported",
        DynamicImport = "(BuildHIR::lowerExpression) Handle Import expressions",
        DuplicateFbtTags = "Support duplicate fbt tags",
        Suppression =
            "React Compiler has skipped optimizing this component because one or more React ESLint rules were disabled",
    }
}

texts! {
    Description {
        MayBeComponent { name } = "{name} may be a component",
        ModifiesProps =
            "Modifying component props or hook arguments is not allowed. Consider using a local variable instead",
        AccessedBeforeDeclaration { variable } = "`{variable}` is accessed before it is declared, which prevents the \
            earlier access from updating when this value changes over time",
        ImpureFunction { name } = "`{name}` is an impure function. "
            "Calling an impure function can produce unstable results that update unpredictably when the component \
            happens to re-render. \
            (https://react.dev/reference/rules/components-and-hooks-must-be-pure#components-and-hooks-must-be-idempotent)",
        DependenciesDiffer { inferred, listed, difference } = "React Compiler has skipped optimizing this component \
            because the existing manual memoization could not be preserved. The inferred dependencies did not match \
            the manually specified dependencies, which could cause the value to change more or less frequently than \
            expected."
            " The inferred dependency was `" "{inferred}" "`, but the source dependencies were [" "{listed}" "]. "
            "{difference}",
        Undefined { name } = "Identifier {name} is undefined",
        DeclaredAsConst { name } = "`{name}` is declared as const",
        TooDeep = "The function body is nested too deeply",
    } own {
        ImplicitArguments =
            "React Compiler does not support compiling functions that reference the implicit arguments object",
        DuplicateFbtTags { tag, name } = "Support `<{tag}>` tags with multiple `<{tag}:{name}>` values",
        Suppression { comment } = "React Compiler only works when your components follow all the rules of React, \
            disabling them may result in unexpected or incorrect behavior. Found suppression `{comment}`",
    }
}

texts! {
    Message {
        Unmemoized = "Could not preserve existing memoization",
        DependenciesDiffer = "Could not preserve existing manual memoization",
        MissingDependency { name, hint } = "Missing dependency `{name}`{hint}",
        InferredDependencies { list } = "Inferred dependencies: `{list}`",
        CannotBeModified { variable } = "`{variable}` cannot be modified",
        CannotBeReassigned { variable } = "`{variable}` cannot be reassigned",
        AccessedBeforeDeclaration { variable } = "{variable} accessed before it is declared",
        ReassignedAfterRender { variable } = "Cannot reassign `{variable}` after render completes",
        ReassignedInAsyncFunction { variable } = "Cannot reassign `{variable}`",
        Modifies { variable } = "This modifies {variable}",
        RefUpdate = "Cannot update ref during render",
        RefPassedToFunction = "Passing a ref to a function may read its value during render",
        FunctionAccessesRef = "This function accesses a ref value",
        RefAccessedHere = "The ref is accessed here",
        RefUpdatedHere = "The ref is updated here",
        IncompatibleVirtualizer =
            "TanStack Virtual's `useVirtualizer()` API returns functions that cannot be memoized safely",
    } own {
        ImplicitArguments = "Implicit 'arguments' is not supported",
        DuplicateFbtTag { tag, name } = "Multiple `<{tag}:{name}>` tags found",
        Suppression = "Found React rule suppression",
    }
}
