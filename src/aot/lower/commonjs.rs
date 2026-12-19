mod body;
mod exports;
mod path_comparisons;
mod variables;

pub(in crate::lower) use self::exports::{emit_module_value, is_erased, lower_export_reference};
pub(in crate::lower) use self::path_comparisons::PathComparison;
#[cfg(test)]
pub(in crate::lower) use self::variables::WRAPPER_PARAMETERS;
pub(in crate::lower) use self::variables::{
    BodyForm, CommonJsState, SharedState, WrapperSlots, find_wrapper_path, keeps_first_exports,
    keeps_wrapper, path_variable_key, prepare, runs_within_file_body,
    undeclared_wrapper_parameters, variables_seen_by_direct_eval, wrapper_parameter_index,
};
