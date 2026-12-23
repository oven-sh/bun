pub fn pointer() -> fn(u32) -> u32 {
    below::half //~ this has a `requires` or builds a type with an invariant, so it can only be called directly //~ not supported by `prove`: passing or returning a closure or function to code that isn't inlined
}
