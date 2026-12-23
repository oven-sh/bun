// Each arm matches every number, since the name is not in scope or is misspelt.

pub const WANTED: u8 = 7;

#[cfg(proof)]
mod proof {
    pub(super) fn is_wanted(n: u8) -> bool {
        match n {
            WANTED => WANTED == n, //~ this pattern matches any value, because `WANTED` isn't a constant or variant in scope
            _ => false,
        }
    }

    pub(super) fn holds(found: Option<u8>, wanted: u8) -> bool {
        matches!(found, Some(wantd)) //~ this pattern matches any value, and `wantd` is unused
    }
}

#[mordant::ensures(proof::is_wanted(result) && proof::holds(Some(result), 7))]
pub fn other() -> u8 {
    WANTED + 1
}
