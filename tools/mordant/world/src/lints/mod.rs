mod bare_bool_args;
mod bool_named_like_variant;
mod bool_picks_one_of_two;
mod bool_tags_result;
mod bools;
mod closed_sets;
mod const_param_copies_code;
mod dead;
mod derived_constant;
mod dropped_by_default;
mod duplicate_body;
mod enum_collapsed_to_bool;
mod error_never_returned;
mod failure_as_success;
mod forbidden_effect;
mod forgotten_field;
mod found_then_looked_up;
mod generic_body_not_generic;
mod impossible_state;
mod leaked_on_exit;
mod made_then_dropped;
mod never_read;
mod never_set;
mod not_ended;
mod null_means_absent;
mod one_sided_call;
mod option_bool_as_enum;
mod pending_error;
mod promise_abandoned;
mod repeated_condition;
mod result_let_go;
mod siblings;
mod tested_then_unwrapped;
mod unhandled_variant;
mod unread_error;
mod variant_never_arrives;

use crate::bools::names::Pair;
use crate::calls::{Foreign, ForeignCall};
use crate::owners::Owners;
use crate::pending::PendingError;
use crate::{Finding, Lint, Pass, Patterns, World};

macro_rules! config {
    ($($(#[$doc:meta])* $key:ident: $ty:ty,)*) => {
        /// The keys of the `[mordant]` table that tell these lints about the workspace.
        #[derive(Default, Debug, PartialEq, serde::Deserialize)]
        #[serde(rename_all = "kebab-case", default, deny_unknown_fields)]
        pub struct Config {
            $($(#[$doc])* pub $key: $ty,)*
        }

        impl Config {
            pub fn has_key(key: &str) -> bool {
                [$(stringify!($key)),*].contains(&key.replace('-', "_").as_str())
            }
        }
    };
}

config! {
    /// No code outside the workspace uses its libraries, so `pub` items are judged too. A package
    /// with `publish = false` counts as closed without it.
    closed_workspace: bool,
    /// Types that hold their first type argument the way `Cell` does.
    cell_types: Patterns,
    /// Containers that store each field of their first type argument in a column of its own.
    column_types: Patterns,
    /// Pairs of words, as `a/b`, of which whatever is not the one is the other. A word in
    /// parentheses is too common to say so on its own.
    opposite_names: Vec<Pair>,
    /// Functions that run code the workspace does not control, which can call back into it.
    /// After a `!`, a function that never does, whatever it calls.
    reentry_points: Patterns,
    /// Foreign functions that call the function pointers they are given before they return.
    foreign_callback_runners: Patterns,
    /// The functions of the workspace that a foreign function calls before it returns.
    foreign_calls: Vec<ForeignCall>,
    /// Functions without a body in the workspace that only read what they are given.
    pure_functions: Patterns,
    /// How many statements of MIR the instances of generic code have to repeat for a finding.
    copied_code_min_statements: Option<u64>,
    /// Macros and functions that do nothing in an optimized build.
    debug_only_code: Patterns,
    /// MIR statements below which `reimplemented_helper` does not compare a function.
    reimplemented_helper_min_statements: Option<usize>,
    /// The bytes of source that copies have to add for `duplicate_body` to report them.
    duplicate_body_min_bytes: Option<usize>,
    /// Functions that make a long-lived value fit for its next use.
    full_resets: Vec<forgotten_field::FullReset>,
    /// Fields, as `Type::field`, that `forgotten_field` does not ask for.
    fields_left_out_on_purpose: Patterns,
    /// Functions that write their last argument down, for a decoder to read it back.
    encoders: Patterns,
    /// Functions that return, in a `Result`, what an encoder wrote.
    decoders: Patterns,
    /// Errors that stand for state that is kept somewhere else.
    pending_errors: Vec<PendingError>,
    /// `Copy` types that stand for something that has to be closed, such as a file descriptor.
    handle_types: Patterns,
    /// Functions whose result the caller has to release by hand. What wraps them is inferred.
    acquire_fns: Patterns,
    /// Functions that release their first pointer or handle, or else their first argument.
    release_fns: Patterns,
    /// Functions that keep nothing of what they are given, such as most system calls. After a
    /// `!`, an exception.
    borrow_fns: Patterns,
    /// Functions that make a promise, whose failure is reported if no one has looked at it.
    promise_fns: Patterns,
    /// Functions that say that the failure of a promise needs no report.
    promise_handled_fns: Patterns,
    /// Functions that resolve or reject their first argument.
    settle_fns: Patterns,
    /// Types whose values have to be ended by one of their methods. Without any, `not_ended` is off.
    must_end_types: Patterns,
    /// Functions that keep such a value, or see to it that it is ended.
    must_end_keepers: Patterns,
    /// Constructors of an empty placeholder, which may be dropped.
    must_end_empty_fns: Patterns,
    /// Error types that someone has to look at. After a `!`, an exception. Without any,
    /// `result_let_go` and `failed_write_let_go` are off.
    let_go_errors: Patterns,
    /// Functions whose failure leaves nothing to do, such as a write to the terminal. After a
    /// `!`, an exception.
    best_effort_fns: Patterns,
    /// Functions that change files or other data that outlasts the process. A function that
    /// calls one itself and returns a `Result` counts too. After a `!`, an exception.
    writing_fns: Patterns,
    /// Functions that parse what a user wrote. After a `!`, an exception.
    input_parsers: Patterns,
    /// Error types that stand for many causes, such as those of system calls. Without any,
    /// `error_taken_as_absent` and `listing_ends_on_error` are off.
    system_errors: Patterns,
    /// Functions that open or read something that may not be there. After a `!`, an exception.
    lookup_fns: Patterns,
    /// Opt-in: run `made_then_dropped`. Off by default because what it finds costs time, not
    /// correctness, and most of it is on ways that are seldom taken.
    made_then_dropped_enabled: bool,
    /// Functions that change nothing and whose result costs an allocation or a system call, beside
    /// those of the standard library.
    costly_fns: Patterns,
    /// Types whose contents never change, although they are behind a raw pointer.
    immutable_types: Patterns,
    /// Functions that report a failure. A way that calls one of them is a way that fails.
    failure_fns: Patterns,
    /// What has which effect, and which functions must never have it.
    effects: forbidden_effect::Effects,
}

impl Config {
    pub fn foreign(&self) -> Foreign {
        Foreign {
            runners: self.foreign_callback_runners.clone(),
            calls: self.foreign_calls.clone(),
        }
    }
}

pub const LINTS: &[Lint] = &[
    bare_bool_args::LINT,
    impossible_state::BOOL_BESIDE_OPTION,
    impossible_state::BOOL_CLUSTER,
    bool_named_like_variant::LINT,
    bool_picks_one_of_two::LINT,
    bool_tags_result::LINT,
    const_param_copies_code::LINT,
    impossible_state::DERIVED_FIELD,
    dropped_by_default::LINT,
    duplicate_body::DUPLICATE_BODY,
    enum_collapsed_to_bool::LINT,
    error_never_returned::LINT,
    unread_error::ABSENT,
    pending_error::ESCAPES,
    result_let_go::WRITE,
    failure_as_success::LINT,
    impossible_state::FIELD_VALID_ONLY_WHEN,
    forbidden_effect::LINT,
    forgotten_field::LINT,
    found_then_looked_up::LINT,
    generic_body_not_generic::LINT,
    leaked_on_exit::LINT,
    unread_error::LISTING,
    made_then_dropped::LINT,
    never_read::LINT,
    never_set::LINT,
    not_ended::LINT,
    null_means_absent::LINT,
    closed_sets::NUMBER_AS_ENUM,
    one_sided_call::LINT,
    option_bool_as_enum::LINT,
    impossible_state::OPTIONS_AS_ENUM,
    pending_error::DROPPED,
    pending_error::PANICS,
    promise_abandoned::LINT,
    duplicate_body::REIMPLEMENTED_HELPER,
    repeated_condition::LINT,
    result_let_go::LINT,
    closed_sets::STRINGLY_STATE,
    tested_then_unwrapped::ASSERTED,
    tested_then_unwrapped::INDEXED,
    tested_then_unwrapped::LINT,
    unhandled_variant::LINT,
    variant_never_arrives::LINT,
];

/// The analyses that report for a lint that is on.
pub(crate) fn passes<'a>(
    config: &'a Config,
    is_on: &dyn Fn(&Lint) -> bool,
) -> Vec<Box<dyn Pass + 'a>> {
    let mut passes: Vec<Box<dyn Pass + 'a>> = Vec::new();
    let mut add = |lints: &[Lint], pass| passes.extend(lints.iter().any(is_on).then_some(pass));
    add(
        impossible_state::LINTS,
        Box::new(impossible_state::ImpossibleState {
            config,
            groups: Default::default(),
        }),
    );
    add(
        &[impossible_state::DERIVED_FIELD],
        Box::<derived_constant::DerivedConstant>::default(),
    );
    add(
        &bools::LINTS,
        Box::new(bools::BoolLints::new(config, is_on)),
    );
    let min = config.copied_code_min_statements.unwrap_or(1000);
    let debug_only = &config.debug_only_code;
    add(
        &[const_param_copies_code::LINT],
        Box::new(const_param_copies_code::ConstParamCopiesCode {
            min,
            debug_only,
            known: Default::default(),
        }),
    );
    add(
        &[generic_body_not_generic::LINT],
        Box::new(generic_body_not_generic::GenericBodyNotGeneric {
            min,
            debug_only,
            known: Default::default(),
        }),
    );
    add(
        duplicate_body::LINTS,
        Box::new(duplicate_body::DuplicateBody {
            config,
            seen: Default::default(),
        }),
    );
    add(
        closed_sets::LINTS,
        Box::new(closed_sets::ClosedSets::new(config)),
    );
    add(
        &[error_never_returned::LINT],
        Box::<error_never_returned::ErrorNeverReturned>::default(),
    );
    add(
        &[null_means_absent::LINT],
        Box::new(null_means_absent::NullMeansAbsent {
            config,
            verdicts: Default::default(),
            users: Default::default(),
        }),
    );
    add(
        &[found_then_looked_up::LINT],
        Box::new(found_then_looked_up::FoundThenLookedUp {
            pure: &config.pure_functions,
            found: Default::default(),
            untested: Default::default(),
        }),
    );
    add(
        tested_then_unwrapped::LINTS,
        Box::<tested_then_unwrapped::TestedThenUnwrapped>::default(),
    );
    add(&siblings::LINTS, Box::new(siblings::Siblings::new(config)));
    add(&dead::LINTS, Box::new(dead::Dead::new(config)));
    add(
        &pending_error::LINTS,
        Box::new(pending_error::PendingErrors(config)),
    );
    add(
        &[failure_as_success::LINT],
        Box::new(failure_as_success::FailureAsSuccess),
    );
    add(&[not_ended::LINT], Box::new(not_ended::NotEnded(config)));
    add(
        &[dropped_by_default::LINT],
        Box::new(dropped_by_default::DroppedByDefault),
    );
    add(
        result_let_go::LINTS,
        Box::new(result_let_go::ResultLetGo {
            config,
            found: Default::default(),
        }),
    );
    add(
        unread_error::LINTS,
        Box::new(unread_error::UnreadError(config)),
    );
    add(
        &[made_then_dropped::LINT],
        Box::new(made_then_dropped::MadeThenDropped {
            config,
            verdicts: Default::default(),
        }),
    );
    add(
        &[forbidden_effect::LINT],
        Box::new(forbidden_effect::ForbiddenEffect(config)),
    );
    add(
        &[leaked_on_exit::LINT, promise_abandoned::LINT],
        Box::new(Ownership(config)),
    );
    passes
}

struct Ownership<'a>(&'a Config);

impl Pass for Ownership<'_> {
    fn check(&mut self, world: &World, found: &mut Vec<Finding>) {
        let owners = Owners::new(world, self.0);
        leaked_on_exit::check(&owners, found);
        promise_abandoned::check(&owners, found);
    }
}
