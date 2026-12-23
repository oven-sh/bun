// An attribute can't rely on the crate's own methods or `PartialEq` impl.

#[derive(Clone, Copy)]
pub struct Own(u8);

impl Own {
    pub fn same(&self, _: &Own) -> bool {
        true
    }
}

impl PartialEq for Own {
    fn eq(&self, _: &Own) -> bool {
        true
    }
}

#[mordant::ensures(result.same(&it))] //~ not supported by `prove`: calling `attribute_leans_on_code::Own::same` in an attribute or proof, because it is not in a `#[cfg(proof)]` module
pub fn method(it: Own) -> Own {
    Own(it.0 ^ 1)
}

#[mordant::ensures(result == Some(it))] //~ not supported by `prove`: calling `<attribute_leans_on_code::Own as core::cmp::PartialEq>::eq` in an attribute or proof, because it is not in a `#[cfg(proof)]` module, inside `<core::option::Option<T> as core::cmp::PartialEq>::eq`
pub fn through_std(it: Own) -> Option<Own> {
    Some(Own(it.0 ^ 1))
}
