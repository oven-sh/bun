mod body;
mod closures;
mod header;
mod original_asked_for;
mod text;
mod text_of_heads;
mod text_of_jsx;
mod text_read_back;
mod text_replaced_by_bundling;
mod this;

pub(crate) use self::header::{
    create_header, declare_source_function, declare_source_function_with,
};
pub(in crate::lower) use self::header::{
    create_header_of_copy, create_header_of_missing_function, end_of_function,
};
pub(in crate::lower) use self::original_asked_for::{
    ConstsOfPrefixes, StatementsThatNest, ValuesThatConstsWereFollowedTo,
};
pub(in crate::lower) use self::text::{
    else_of_dead_branch, inside_of_dead_branch, print_number, print_string,
};
use crate::ir::ValueId;

#[derive(Copy, Clone, Default)]
pub(crate) struct EntryArguments<'x> {
    pub(crate) this: Option<ValueId>,
    pub(crate) new_target: Option<ValueId>,
    pub(crate) parameters: &'x [ValueId],
}
