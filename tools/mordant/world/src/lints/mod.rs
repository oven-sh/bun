mod derived_constant;
mod impossible_state;

use crate::{Lint, Pass, Patterns};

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
    /// Functions that run code the workspace does not control, which can call back into it.
    reentry_points: Patterns,
}

pub const LINTS: &[Lint] = &[
    impossible_state::BOOL_BESIDE_OPTION,
    impossible_state::BOOL_CLUSTER,
    impossible_state::DERIVED_FIELD,
    impossible_state::FIELD_VALID_ONLY_WHEN,
    impossible_state::OPTIONS_AS_ENUM,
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
    passes
}
