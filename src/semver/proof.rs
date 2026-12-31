use crate::query::Group;
use crate::range::Op;

/// The range is one set of one comparator, and that is `=`.
pub(crate) fn names_one_version(group: &Group) -> bool {
    let set = &group.head.head;
    group.head.next.is_none()
        && set.next.is_none()
        && set.range.left.op == Op::Eql
        && set.range.right.op == Op::Unset
}
