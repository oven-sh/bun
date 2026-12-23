// The middle element would have to differ from itself.

#[mordant::requires(!text.is_empty())]
#[mordant::requires(forall(0, text.view().len(), |i| text.view()[i] != text.view()[text.view().len() - 1 - i]))]
#[mordant::requires(text.len() % 2 == 1)]
#[mordant::ensures(true)]
fn never(text: &[u8]) -> usize { //~ no input was found that satisfies `requires` and the type invariants
    text.len()
}
