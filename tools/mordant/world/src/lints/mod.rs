mod bare_bool_args;
mod bool_named_like_variant;
mod bool_picks_one_of_two;
mod bool_tags_result;
mod bools;
mod closed_sets;
mod const_param_copies_code;
mod dead;
mod derived_constant;
mod duplicate_body;
mod enum_collapsed_to_bool;
mod error_never_returned;
mod failure_as_success;
mod forgotten_field;
mod found_then_looked_up;
mod generic_body_not_generic;
mod impossible_state;
mod leaked_on_exit;
mod never_read;
mod never_set;
mod null_means_absent;
mod one_sided_call;
mod option_bool_as_enum;
mod pending_error;
mod promise_abandoned;
mod repeated_condition;
mod siblings;
mod stringly_error;
mod tested_then_unwrapped;
mod unhandled_variant;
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
    /// The string types of the workspace.
    text_types: Patterns,
    /// Fields, as `Type::field`, that hold a message to show. `message_matched` reports tests of it.
    logged_messages: Patterns,
    /// `stringly_error` also reports `Box<dyn Error>`.
    stringly_error_include_box_dyn: bool,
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
    duplicate_body::DUPLICATE_BODY,
    enum_collapsed_to_bool::LINT,
    error_never_returned::LINT,
    pending_error::ESCAPES,
    failure_as_success::LINT,
    impossible_state::FIELD_VALID_ONLY_WHEN,
    forgotten_field::LINT,
    found_then_looked_up::LINT,
    generic_body_not_generic::LINT,
    leaked_on_exit::LINT,
    stringly_error::MESSAGE_MATCHED,
    never_read::LINT,
    never_set::LINT,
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
    stringly_error::STRINGLY_ERROR,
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
    add(
        stringly_error::LINTS,
        Box::new(stringly_error::StringlyError(config)),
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
