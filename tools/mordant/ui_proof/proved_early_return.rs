// Both returns satisfy the `ensures`.

#[mordant::ensures(match result {
    Ok(byte) => *at == old(*at) + 1 && byte == text[old(*at)],
    Err(()) => *at == old(*at) && *at >= text.len(),
})]
pub fn read(text: &[u8], at: &mut usize) -> Result<u8, ()> {
    let byte = *text.get(*at).ok_or(())?;
    *at += 1;
    Ok(byte)
}
//~ note: `proved_early_return`: proved 1 function(s), and checked 0 caller(s)
