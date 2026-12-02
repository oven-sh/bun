use bun_trim::UnseenCodeCause;

use super::levels::AccessColumn;
use crate::ir::generated::{
    AccessCost, AccessKind, AllocationEscapeReason, AllocationHeapCause, CodeForm, KnowledgeLevel,
    TypeOriginReason, TypeTestFailure, UnprovenCause,
};

pub(super) const DOCUMENTATION_URL: &[u8] = b"https://bun.com/docs/compiler/explain#";

pub(super) const ESCAPE_REASONS: [(AllocationEscapeReason, &str);
    AllocationEscapeReason::NAMES.len()] = [
    (AllocationEscapeReason::RETURNED, "it is returned"),
    (AllocationEscapeReason::THROWN, "it is thrown"),
];

/// What an entry is about. Each has a message, a fix and a section in the documentation.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum Topic {
    Cause(UnprovenCause),
    Origin(TypeOriginReason),
    /// `super()` reads the `__proto__` of a class.
    Inheritance,
    DynamicImport,
    DataFile,
    CommonJsExports,
    Decorator,
    /// `forEach()` or the like makes a slow call for each element.
    ListMethod,
    BoundFunction,
}

pub(super) struct Wording {
    /// What stands in front of a name and behind it.
    pub named: Option<(&'static str, &'static str)>,
    pub unnamed: &'static str,
    pub fix: &'static str,
}

impl Wording {
    pub(super) fn message(&self, name: &[u8]) -> Vec<u8> {
        match self.named {
            Some((before, after)) if !name.is_empty() => {
                [before.as_bytes(), name, after.as_bytes()].concat()
            }
            _ => self.unnamed.as_bytes().to_vec(),
        }
    }
}

/// Without that, the cause of the operation says everything that is known.
pub(super) fn says_more_than_cause(reason: TypeOriginReason) -> bool {
    !matches!(
        reason,
        TypeOriginReason::Unknown | TypeOriginReason::Untracked
    )
}

pub(super) fn topic_code(topic: Topic) -> &'static str {
    match topic {
        Topic::Cause(cause) => cause_code(cause),
        Topic::Origin(reason) => origin_code(reason),
        Topic::Inheritance => "inheritance",
        Topic::DynamicImport => "dynamic-import",
        Topic::DataFile => "data-file",
        Topic::CommonJsExports => "commonjs-exports",
        Topic::Decorator => "decorator",
        Topic::ListMethod => "list-method",
        Topic::BoundFunction => "bound-function",
    }
}

pub(super) fn topic_wording(topic: Topic) -> Wording {
    match topic {
        Topic::Cause(cause) => cause_wording(cause),
        Topic::Origin(reason) => origin_wording(reason),
        Topic::Inheritance => Wording {
            named: None,
            unnamed: "The compiler can't tell which fields this inherits",
            fix: "Hold an object of the parent class in a field instead of extending it. For an error class, leave it",
        },
        Topic::DynamicImport => Wording {
            named: None,
            unnamed: "The compiler can't tell what this module exports, because it's loaded at run time",
            fix: "If you know the path, use a static import. The module then runs before the code of this file",
        },
        Topic::DataFile => Wording {
            named: None,
            unnamed: "The compiler can't tell what this file holds",
            ..origin_wording(TypeOriginReason::BuiltinResult)
        },
        Topic::CommonJsExports => Wording {
            named: None,
            unnamed: "Code that the compiler can't see can change what this CommonJS file exports",
            fix: "Make it an ES module, with export in place of module.exports",
        },
        Topic::Decorator => Wording {
            named: None,
            unnamed: "A decorator can replace or change this class, so the compiler can't rely on its members",
            fix: "Move the fields and methods that this code uses to a class without decorators",
        },
        Topic::ListMethod => Wording {
            named: None,
            unnamed: "The compiler can't tell what kind of list this method gets",
            fix: "Write a for...of loop",
        },
        Topic::BoundFunction => Wording {
            named: None,
            unnamed: "The compiler can't follow a function or an object through bind()",
            fix: "Write an arrow function in place of bind(), like value => object.method(value)",
        },
    }
}

fn cause_wording(cause: UnprovenCause) -> Wording {
    let (unnamed, fix) = match cause {
        UnprovenCause::Unknown => (
            "The compiler took a slow path here and recorded no reason",
            "This is a bug in Bun. Report it at https://github.com/oven-sh/bun/issues",
        ),
        UnprovenCause::UnknownObject => (
            "The compiler can't tell what kind of object this is",
            "Follow the object back to where it comes from. Copy data from outside with { id: Number(value.id) }, fill arrays with push(), and don't mix instances of a class with literals",
        ),
        UnprovenCause::UnknownCallee => (
            "The compiler can't tell which function gets called",
            "If it's one of yours, call it by its name, with a static import if it's in another file",
        ),
        UnprovenCause::Untracked => (
            "The compiler can't tell the type of a value that's used here",
            "Check its type first, like typeof value === \"number\", or convert it once, where you get it. For a Date, use getTime()",
        ),
    };
    Wording {
        named: None,
        unnamed,
        fix,
    }
}

fn origin_wording(reason: TypeOriginReason) -> Wording {
    let (named, unnamed, fix) = match reason {
        TypeOriginReason::Unknown | TypeOriginReason::Untracked => {
            return cause_wording(UnprovenCause::Untracked);
        }
        TypeOriginReason::BuiltinResult | TypeOriginReason::CallResult => (
            Some(("The compiler can't tell what ", " returns")),
            "The compiler can't tell what kind of value this is",
            "Copy what you need into an object of your own, like { id: Number(value.id) } or an instance of your class",
        ),
        TypeOriginReason::PropertyRead => (
            Some(("The compiler can't tell what ", " holds")),
            "The compiler can't tell what kind of value is read here",
            "If it doesn't change, read it once and convert it there, like Number(value) or String(value). For a list, push each converted item into a new array",
        ),
        TypeOriginReason::OutsideCaller => (
            Some((
                "Code that the compiler can't see calls ",
                ", so its arguments can be anything",
            )),
            "Code that the compiler can't see calls this function, so its arguments can be anything",
            "Read what you need from the arguments once, at the start of the function, and convert it, like Number(value)",
        ),
        TypeOriginReason::ExposedObject => (
            Some((
                "Code that the compiler can't see can change the fields of ",
                " objects",
            )),
            "Code that the compiler can't see can change the fields of these objects",
            "Pass on only the values that are needed, like { id: user.id }, not the object or a spread of it. Don't cast parsed data to this type",
        ),
        TypeOriginReason::ExposedVariable => (
            Some(("Code that the compiler can't see decides what ", " holds")),
            "Code that the compiler can't see decides what this variable holds",
            "If that code assigns to it, make it a const. Otherwise copy what you need into an object of your own, like { id: Number(value.id) }",
        ),
        TypeOriginReason::CaughtException => (
            None,
            "A caught error can be anything",
            "Keep it apart from your own objects, in a variable or a list of its own",
        ),
        TypeOriginReason::OtherValue => (
            Some(("Objects get mixed with values that aren't objects in ", "")),
            "Objects get mixed with values that aren't objects",
            "Use null for an empty value, and keep other values in a variable or a field of their own. Copy parsed data into an object of your own first",
        ),
        TypeOriginReason::ArrayArgument => (
            Some((
                "",
                " may not be a number, so new Array() may store it as an element",
            )),
            "This may not be a number, so new Array() may store it as an element",
            "Convert it, like new Array(Number(length))",
        ),
        TypeOriginReason::OtherBuiltin => (
            None,
            "A built-in value, like an array or a Map, isn't laid out like your own objects",
            "Keep it in a variable or a field of its own. Don't mix it with your own objects or add fields to it",
        ),
        TypeOriginReason::OtherFunction => (
            Some(("The function ", " gets mixed with objects")),
            "This function gets mixed with objects",
            "Keep it apart from your objects, in a variable or a field of its own",
        ),
        TypeOriginReason::ManyShapes => (
            Some(("Too many kinds of objects come together in ", "")),
            "Too many kinds of objects come together here",
            "Give them one class, or keep them apart",
        ),
        TypeOriginReason::ManyFunctions => (
            None,
            "More than one function can be called here",
            FIX_FOR_CALL_BY_KEY,
        ),
        TypeOriginReason::ChangedShape => (
            Some((
                "This can add, delete or redefine properties of ",
                " objects",
            )),
            "This can add, delete or redefine properties",
            "Declare every property up front and assign them one by one. To clear one, assign undefined",
        ),
        TypeOriginReason::MissingField => (
            None,
            "The object may not have this field yet",
            "Set the field on every path of the constructor, or in every object literal",
        ),
        TypeOriginReason::CheckedElement => (
            None,
            "The compiler can't prove that this element exists",
            "Fill the array with push(), and loop over it with for...of or from 0 to its length",
        ),
        TypeOriginReason::CheckedResult => (
            Some(("In rare cases, ", " can return anything")),
            "In rare cases, this call can return anything",
            "Write it out with a loop, an index or plain assignments",
        ),
        TypeOriginReason::CheckedKeys => (
            None,
            "The object may have more properties than its type says",
            "Name the properties one by one, like { x: point.x, y: point.y }",
        ),
        TypeOriginReason::StaticField => (
            None,
            "A static field is added to its class when the class is created",
            "Declare the class once, at the top level of a file",
        ),
        TypeOriginReason::ComputedName => (
            None,
            "The name of this property is only known at run time",
            "Use a Map, or an array if the keys are small integers",
        ),
        TypeOriginReason::BuiltinProperty => (
            None,
            "This is a built-in value, so the compiler can't speed up access to its properties",
            "If the result is the same on each iteration, read it before the loop. Otherwise leave it",
        ),
    };
    Wording {
        named,
        unnamed,
        fix,
    }
}

pub(super) const FIX_WHERE_OBJECTS_ARE_PASSED_ON: &str = "Pass on only the values that are needed, like { id: user.id }, not the object or a spread of it";
pub(super) const FIX_WHERE_FUNCTION_GETS_THIS: &str = "The function in this field gets the object as this. If it doesn't need that, store an arrow function that calls it, like value => run(value)";
pub(super) const FIX_FOR_REPLACED_METHOD: &str = "Remove this assignment. To pass the method on, keep an arrow function in a field of its own, like onAdd = value => this.add(value)";
pub(super) const HINT_FOR_NAME_OF_FIELD: &str =
    ". If the key is the name of a field, assign that field by its name, for example in a switch";
pub(super) const FIX_FOR_CALL_BY_KEY: &str =
    "Call each function by its name, for example in a switch";
pub(super) const FIX_FOR_ACCESS_BY_KEY: &str = "If the keys are small integers, use an array. Otherwise a Map can be faster, above all if there are many keys. Measure it";
pub(super) const FIX_FOR_KEY_IN_LITERAL: &str = "Use fixed names, like { key: name, value }";
pub(super) const FIX_FOR_NAME: &str =
    "A copy has to look up the name too. A Map can be faster if there are many keys. Measure it";
pub(super) const FIX_FOR_UNKNOWN_KEY: &str = "If the key is an index, push each item into a new array once, before the loop, like copy.push(Number(item)) or copy.push({ id: Number(item.id) }). If it's a name, a copy has to look it up too, so leave it or measure a Map";
pub(super) const FIX_FOR_ENTRIES: &str = "Push each item of Object.entries(table) into a new array once, before the loop, like copy.push({ key: String(key), value: Number(value) })";
pub(super) const FIX_FOR_INNER_LISTS: &str = "Copy each row once, before the loop. Push its items into a new array, like copy.push(Number(item)) or copy.push({ id: Number(item.id) }), and push that array into another one. If the rows are text, push String(row)";
pub(super) const FIX_FOR_ELEMENTS: &str = "Convert each item once, before the loop, and push it into a new array, like copy.push(Number(item)). For text write String(item), for an object { id: Number(item.id) }";
pub(super) const FIX_FOR_EQUALITY: &str = "If it's a number or a string, convert it once, where you get it, like Number(value) or String(value). If it's an object, leave it";
pub(super) const HINT_FOR_LIST: &str = ". For a list, push a copy of each item into a new array";
pub(super) const HINT_FOR_INTEGERS: &str =
    ". For a field that only holds 32-bit integers, write value.id | 0";
pub(super) const FIX_FOR_FIELD: &str =
    "Convert the field once, before the loop, like const id = Number(value.id)";
pub(super) const FIX_FOR_BIGINT: &str =
    "Convert the value once, where you get it, with BigInt(value)";
pub(super) const HINT_FOR_BIGINT: &str = ". For a BigInt, write BigInt() in place of Number()";
pub(super) const HINT_FOR_KEY: &str =
    ". If the key is a name and not an index, a Map can be faster";
pub(super) const DOUBT_ABOUT_NUMBERS: &str =
    "A short loop over an array of numbers or over a string may be fast already, so measure it. ";
pub(super) const DOUBT_ABOUT_INNER_LOOP: &str =
    "It may gain little if the inner loop has many iterations, so measure it. ";
pub(super) const DOUBT_ABOUT_FUNCTION: &str =
    "It may gain little if the function does a lot of work, so measure it. ";
pub(super) const DOUBT_ABOUT_COPIES: &str = "A copy takes longer than a check. If this line runs on many iterations, the copies cost more than they save, so measure it. ";
pub(super) const DOUBT_ABOUT_BOUND_FUNCTION: &str =
    "The compiler calls the function directly here, which may be fast already, so measure it. ";
pub(super) const DOUBT_ABOUT_YIELD: &str = "It may gain little next to the yield, so measure it. ";
pub(super) const DOUBT_ABOUT_BIGINTS: &str =
    "It may gain little next to the arithmetic on BigInts, so measure it. ";
pub(super) const DOUBT_ABOUT_INTEGERS: &str = "32-bit integers are fast already, and a conversion in the loop slows them down, so measure it. ";
pub(super) const DOUBT_ABOUT_SAME_OBJECT: &str =
    "The compiler tends to do the slow part once, in front of the loop, so measure it. ";
pub(super) const FIX_FOR_MAP_OF_UNKNOWN_LIST: &str =
    "Fill a new array with push() in place of this map(), so that the compiler knows it's an array";
pub(super) const FIX_FOR_RESULT_OF_LIST_METHOD: &str =
    "Wrap this call in [...], so that the compiler knows the result is an array";
pub(super) const FIX_FOR_FLAT_MAP: &str = "Fill a new array with push() in place of this flatMap()";
pub(super) const FIX_FOR_PAIR: &str = "Fill a Map with set(key, value) in a loop. Anywhere else, write an object like { key, value } in place of the pair";
pub(super) const WORK_OF_LIST_METHOD: &str = "runs the function the slow way for each element,";
pub(super) const WORDING_OF_ITEMS_IN_CALLBACK: Wording = Wording {
    named: None,
    unnamed: "The compiler can't tell what this method passes to the function",
    fix: "Push a copy of each item into a new array once, where you get the list, like copy.push(Number(item)) or copy.push({ id: Number(item.id) }). Go through the copy with for...of",
};

pub(super) const WORDING_OF_SORTED_ITEMS: Wording = Wording {
    fix: FIX_FOR_ELEMENTS,
    ..WORDING_OF_ITEMS_IN_CALLBACK
};

pub(super) const WORDING_OF_SHARED_TYPE: Wording = Wording {
    named: Some((
        "Data from outside gets the type ",
        ", so the compiler can't trust the fields of your own objects",
    )),
    unnamed: "Data from outside gets the type of your own objects, so the compiler can't trust their fields",
    fix: "Type it as any or unknown, and copy what you need into an object of your own, like { id: Number(value.id) } or an instance of your class",
};

pub(super) const WORDING_OF_DIRECT_EVAL: Wording = Wording {
    named: None,
    unnamed: "This eval() sees your variables, so it can change them and the objects in them",
    fix: "Write (0, eval)(code), which doesn't see them. If the code needs a value, pass it in, like new Function(\"id\", code)(id)",
};

pub(super) const WORDING_OF_ACCESSOR_IN_LITERAL: Wording = Wording {
    named: None,
    unnamed: "A getter or a setter in an object literal has no fixed place in the object",
    fix: "Use a class, or a plain property",
};

/// An operator needs the type of its operand, not an object of a known kind.
pub(super) fn fix_for_operand(topic: Topic) -> Option<&'static str> {
    use TypeOriginReason::{BuiltinResult, CallResult, PropertyRead};
    matches!(
        topic,
        Topic::DataFile | Topic::Origin(BuiltinResult | CallResult | PropertyRead)
    )
    .then_some(
        "Convert the value once, where you get it, like Number(value) or String(value). For a list, push each converted item into a new array",
    )
}

pub(super) fn is_fixed_by_copy(topic: Topic) -> bool {
    use TypeOriginReason::{BuiltinResult, CallResult};
    matches!(
        topic,
        Topic::DataFile | Topic::Origin(BuiltinResult | CallResult)
    )
}

/// The fix gains little, doesn't always apply, or makes the code worse to read.
pub(super) fn is_optional(topic: Topic) -> bool {
    matches!(
        topic,
        Topic::Inheritance
            | Topic::DynamicImport
            | Topic::Origin(
                TypeOriginReason::BuiltinProperty
                    | TypeOriginReason::CheckedElement
                    | TypeOriginReason::CheckedKeys
                    | TypeOriginReason::CheckedResult
                    | TypeOriginReason::ManyFunctions
                    | TypeOriginReason::StaticField
            )
    )
}

/// The fix has to read the value too.
pub(super) fn comes_from_outside(topic: Topic) -> bool {
    matches!(
        topic,
        Topic::DataFile
            | Topic::Cause(UnprovenCause::UnknownObject)
            | Topic::Origin(
                TypeOriginReason::BuiltinResult
                    | TypeOriginReason::CallResult
                    | TypeOriginReason::OutsideCaller
                    | TypeOriginReason::PropertyRead
            )
    )
}

pub(super) fn entry_point_sentence(reason: TypeOriginReason) -> &'static str {
    match reason {
        TypeOriginReason::ArrayArgument => "It's passed to new Array() here",
        _ => "It ends up among objects here",
    }
}

pub(super) fn operation_subject(kind: AccessKind) -> &'static str {
    match kind {
        AccessKind::Unknown => "This operation",
        AccessKind::Read => "This read",
        AccessKind::Store | AccessKind::Define => "This write",
        AccessKind::Has => "This 'in' check",
        AccessKind::Delete => "This delete",
        AccessKind::Call | AccessKind::Construct => "This call",
        AccessKind::Truthiness => "This condition",
        AccessKind::Equality | AccessKind::Comparison => "This comparison",
        AccessKind::Arithmetic => "This operator",
        AccessKind::Conversion => "This conversion",
        AccessKind::TypeOf => "This typeof",
        AccessKind::InstanceOf => "This instanceof",
        AccessKind::Iteration => "This loop",
        AccessKind::Spread => "This spread",
    }
}

pub(super) fn extra_work(kind: AccessKind, cost: AccessCost) -> &'static str {
    match (kind, cost) {
        (_, AccessCost::Free | AccessCost::TestsSlot | AccessCost::TestsReceiver) => {
            "needs an extra check"
        }
        (
            AccessKind::Read
            | AccessKind::Store
            | AccessKind::Define
            | AccessKind::Has
            | AccessKind::Delete,
            _,
        ) => "does a slow lookup",
        (AccessKind::Call | AccessKind::Construct, _) => "has to find out which function to run",
        (AccessKind::Iteration | AccessKind::Spread, _) => "has to find out how to iterate",
        (
            AccessKind::Unknown
            | AccessKind::Truthiness
            | AccessKind::Equality
            | AccessKind::Arithmetic
            | AccessKind::Comparison
            | AccessKind::Conversion
            | AccessKind::TypeOf
            | AccessKind::InstanceOf,
            _,
        ) => "has to find out which types it got",
    }
}

pub(super) fn origin_code(reason: TypeOriginReason) -> &'static str {
    match reason {
        TypeOriginReason::Unknown => "",
        TypeOriginReason::Untracked => "untracked-value",
        TypeOriginReason::BuiltinResult => "builtin-result",
        TypeOriginReason::CallResult => "call-result",
        TypeOriginReason::PropertyRead => "property-read",
        TypeOriginReason::OutsideCaller => "outside-caller",
        TypeOriginReason::ExposedObject => "exposed-object",
        TypeOriginReason::ExposedVariable => "exposed-variable",
        TypeOriginReason::CaughtException => "caught-exception",
        TypeOriginReason::OtherValue => "other-value",
        TypeOriginReason::ArrayArgument => "array-argument",
        TypeOriginReason::OtherBuiltin => "other-builtin",
        TypeOriginReason::OtherFunction => "other-function",
        TypeOriginReason::ManyShapes => "many-shapes",
        TypeOriginReason::ManyFunctions => "many-functions",
        TypeOriginReason::ChangedShape => "changed-shape",
        TypeOriginReason::MissingField => "missing-field",
        TypeOriginReason::CheckedElement => "checked-element",
        TypeOriginReason::CheckedResult => "checked-result",
        TypeOriginReason::CheckedKeys => "checked-keys",
        TypeOriginReason::StaticField => "static-field",
        TypeOriginReason::BuiltinProperty => "builtin-property",
        TypeOriginReason::ComputedName => "computed-name",
    }
}

pub(super) fn heap_cause_sentence(cause: AllocationHeapCause) -> Option<&'static str> {
    match cause {
        AllocationHeapCause::None => None,
        AllocationHeapCause::NotTracked => Some("escape analysis doesn't track it"),
        AllocationHeapCause::Escapes => Some("it can outlive the call that creates it"),
        AllocationHeapCause::LiveAcrossSuspension => Some("it is live across an await or a yield"),
        AllocationHeapCause::RetainedAcrossIterations => {
            Some("an object that outlives one loop iteration references it")
        }
    }
}

pub(super) fn unseen_code_sentence(cause: UnseenCodeCause) -> &'static str {
    match cause {
        UnseenCodeCause::ProgramNotCompiled => "the program wasn't built with --aot",
        UnseenCodeCause::ReportMissing => "the compiler didn't report which APIs are used",
        UnseenCodeCause::FlowResultDisabled => "a developer option turned the analysis off",
        UnseenCodeCause::EvaluatesText => "the program calls eval() or new Function()",
        UnseenCodeCause::ImportsUncompiledCode => {
            "the program imports a module that isn't in the executable"
        }
        UnseenCodeCause::LoadsModuleByName | UnseenCodeCause::LoadsCodeByName => {
            "the program calls import() or require() with a dynamic path"
        }
        UnseenCodeCause::RunsUnseenCode => "the program can run code that isn't in the executable",
        UnseenCodeCause::RunsMachineCode => "the program loads a native addon or a shared library",
        UnseenCodeCause::OptionAdmitsCode => {
            "a build option lets the executable load code at run time"
        }
    }
}

pub(super) fn level_label(level: KnowledgeLevel) -> &'static str {
    match level {
        KnowledgeLevel::Proven => "proven",
        KnowledgeLevel::Expected => "guarded",
        KnowledgeLevel::Unknown => "unknown",
    }
}

pub(super) fn column_key(column: AccessColumn) -> &'static str {
    match column {
        AccessColumn::Free => "free",
        AccessColumn::Tested => "tested",
        AccessColumn::ByName => "byName",
    }
}

pub(super) fn form_label(form: CodeForm) -> &'static str {
    match form {
        CodeForm::Open => "open",
        CodeForm::Closed => "closed",
        CodeForm::Generic => "generic",
    }
}

pub(super) fn cause_code(cause: UnprovenCause) -> &'static str {
    match cause {
        UnprovenCause::Unknown => "unknown",
        UnprovenCause::UnknownObject => "unknown-object",
        UnprovenCause::UnknownCallee => "unknown-callee",
        UnprovenCause::Untracked => "lost-track",
    }
}

pub(super) fn failure_code(failure: TypeTestFailure) -> &'static str {
    match failure {
        TypeTestFailure::TakesGenericPath => "rejoins",
        TypeTestFailure::Throws => "throws",
        TypeTestFailure::ExitsToSlowVersion => "leaves",
    }
}

pub(super) fn trim_blocker_code(cause: UnseenCodeCause) -> &'static str {
    match cause {
        UnseenCodeCause::ProgramNotCompiled => "no-aot",
        UnseenCodeCause::ReportMissing => "no-report",
        UnseenCodeCause::FlowResultDisabled => "analysis-disabled",
        UnseenCodeCause::EvaluatesText => "eval",
        UnseenCodeCause::ImportsUncompiledCode => "external-import",
        UnseenCodeCause::LoadsModuleByName | UnseenCodeCause::LoadsCodeByName => "dynamic-import",
        UnseenCodeCause::RunsUnseenCode => "runtime-code",
        UnseenCodeCause::RunsMachineCode => "native-code",
        UnseenCodeCause::OptionAdmitsCode => "build-option",
    }
}

#[cfg(test)]
mod tests;
