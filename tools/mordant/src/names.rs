//! The families the lints of this pack belong to. `GROUPS` drives
//! `LintStore::register_group` and `group:<name>` entries in `disabled`.

/// Every lint of the pack, in exactly one family. A family is a lint group
/// to rustc (`-A mordant_naming`, `#![warn(mordant_state)]`; see `group_id`)
/// and a `group:naming` entry in `disabled`.
const GROUPS: &[(&str, &[&str])] = &[
    (
        "state",
        &[
            "runtime_typestate",
            "always_unwrapped_option",
            "parallel_vecs",
            "parallel_params",
            "tuple_wants_struct",
            "some_still_unchecked",
            "padded_option",
        ],
    ),
    (
        "checks",
        &[
            "unchecked_construction",
            "defaulted_failure",
            "unchecked_input_len",
            "guard_blind_to_action",
            "stale_across_reentry",
            "error_collapsed_to_bool",
            "narrowed_two_ways",
            "cast_bypasses_from",
            "sentinel_integer",
            "bound_checked_only_in_debug",
        ],
    ),
    (
        "errors",
        &[
            "stringly_error",
            "stringified_error",
            "discarded_error",
            "unread_error_variant",
        ],
    ),
    (
        "enums",
        &[
            "wildcard_over_own_enum",
            "param_wider_than_callers",
            "return_wider_than_body",
        ],
    ),
    ("duplication", &["same_match_twice"]),
    (
        "naming",
        &[
            "arg_named_like_other_param",
            "interchangeable_aliases",
            "index_of_other_kind",
            "unit_mismatch",
        ],
    ),
    (
        "keys_locks",
        &[
            "key_not_identity",
            "insert_then_unwrap",
            "lock_order",
            "lock_taken_twice",
        ],
    ),
    ("comments", &["stale_safety_comment", "stale_panic_message"]),
    (
        "unsafe",
        &[
            "safe_fn_returns_shared_mut",
            "unsafe_send_covers_more_than_pointers",
            "freed_while_borrowed",
            "trusted_without_proof",
        ],
    ),
    ("size", &["compressible_embed", "wide_table"]),
    ("unused", &["unused_pub"]),
    ("custom", &["forbidden_reach"]),
];

/// Each family with all of its lints. The lints of `mordant_world` name their own.
pub fn groups() -> impl Iterator<Item = (&'static str, Vec<&'static str>)> {
    GROUPS.iter().map(|&(group, members)| {
        let world = (mordant_world::LINTS.iter()).filter(|it| it.group == group);
        let world = world.map(|it| it.name);
        (group, members.iter().copied().chain(world).collect())
    })
}

/// The group's name to rustc. rustc keeps every lint and group, its own and
/// every tool's, in one flat namespace, and a bare `errors` or `naming` in it
/// would read as anyone's, so the id carries the pack's name.
pub fn group_id(group: &str) -> String {
    format!("mordant_{group}")
}

/// The lints a `disabled` entry spelled `group:<name>` stands for; `None`
/// for any other entry, including a `group:` naming no family.
pub fn group_members(entry: &str) -> Option<Vec<&'static str>> {
    let name = entry.strip_prefix("group:")?;
    groups().find(|(g, _)| *g == name).map(|it| it.1)
}

#[cfg(test)]
mod tests {
    use super::{GROUPS, group_members};

    #[test]
    fn group_names_are_unique() {
        let names: Vec<&str> = GROUPS.iter().map(|(g, _)| *g).collect();
        for (i, g) in names.iter().enumerate() {
            assert!(!names[i + 1..].contains(g), "{g} twice");
        }
    }

    #[test]
    fn group_members_reads_only_the_group_spelling() {
        assert_eq!(
            group_members("group:duplication").as_deref(),
            Some(
                &[
                    "same_match_twice",
                    "const_param_copies_code",
                    "duplicate_body",
                    "forgotten_field",
                    "generic_body_not_generic",
                    "one_sided_call",
                    "reimplemented_helper",
                    "repeated_condition",
                ][..]
            )
        );
        assert_eq!(group_members("group:nope"), None);
        assert_eq!(group_members("duplication"), None);
        assert_eq!(group_members("lock_order"), None);
    }
}
