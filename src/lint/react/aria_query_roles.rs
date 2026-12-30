//! `rolesMap` and `domMap` of aria-query 5.3.2, as eslint-plugin-jsx-a11y 6.10.2 reads them. The maps themselves are
//! in `aria_query_data.rs`, which `generate-aria-query.mjs` writes.

use crate::a11y::props;
use crate::aria_query_data::{DOM, REQUIRED_PROPS, RESERVED_DOM, ROLES};
use crate::aria_query_props::{self, ARIA_PROPS};
use bun_lint_oxlint::text::contains_name;

/// `dom.has(name)`
pub(crate) fn is_dom_element(name: &[u8]) -> bool {
    contains_name(&DOM, name)
}

/// `dom.get(name)?.reserved`
pub(crate) fn is_reserved_dom_element(name: &[u8]) -> bool {
    contains_name(&RESERVED_DOM, name)
}

// `props` numbers the states and properties by oxlint's list, which has to be the keys of `aria`.
const _: () = {
    let mut index = 0;
    while index < ARIA_PROPS.len() {
        assert!(props(ARIA_PROPS[index].name.split_at(5).1) == 1 << index);
        index += 1;
    }
};

/// A role of `roles`.
#[derive(Clone, Copy)]
pub(crate) struct Role {
    name: &'static str,
    props: u64,
}

/// `roles.get(name)`
pub(crate) fn role(name: &[u8]) -> Option<Role> {
    let index = ROLES
        .binary_search_by(|it| it.0.as_bytes().cmp(name))
        .ok()?;
    let (name, props) = *ROLES.get(index)?;
    Some(Role { name, props })
}

impl Role {
    pub(crate) fn name(self) -> &'static str {
        self.name
    }

    /// `aria.has(name) && !(name in role.props)`
    pub(crate) fn lacks_aria_property(self, name: &[u8]) -> bool {
        aria_query_props::index_of(name).is_some_and(|index| self.props & (1 << index) == 0)
    }

    /// `Object.keys(role.requiredProps)`
    pub(crate) fn required_props(self) -> &'static [&'static str] {
        REQUIRED_PROPS
            .binary_search_by(|it| it.0.cmp(self.name))
            .ok()
            .and_then(|index| REQUIRED_PROPS.get(index))
            .map_or(&[], |it| it.1)
    }
}
