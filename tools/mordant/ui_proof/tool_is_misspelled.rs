#![register_tool(mordent)] //~ attributes of this tool aren't checked. Did you mean `mordant`?

#[mordent::ensures(result == 1)]
pub fn zero() -> u8 {
    0
}
//~ note: `tool_is_misspelled` has nothing to prove
