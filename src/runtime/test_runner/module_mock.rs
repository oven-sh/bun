use super::bun_test::{self, AddedInPhase};
use super::jest::Jest;
use bun_jsc::JSGlobalObject;

/// Also true inside a hook that a preload registered, because a preload's `beforeAll` runs once for all test files.
#[unsafe(no_mangle)]
extern "C" fn JSMock__isInPreload(global: &JSGlobalObject) -> bool {
    if global.bun_vm().is_in_preload.get() {
        return true;
    }
    if Jest::runner().is_none() {
        return false;
    }
    bun_removable_features::removable_body_behind_value!(Test, {
        let Some(buntest) = bun_test::clone_active_strong() else {
            return false;
        };
        if buntest.phase.get() != bun_test::Phase::Execution
            || buntest.execution.active_group().is_none()
        {
            return false;
        }
        buntest
            .get_current_state_data()
            .entry(&buntest)
            .is_some_and(|entry| buntest.entry_of(entry).added_in_phase == AddedInPhase::Preload)
    })
}

unsafe extern "C" {
    safe fn JSMock__isInPreloadForAllTestFiles(global: &JSGlobalObject) -> bool;
}

/// Whether what the caller sets up has to outlast the test file, because no preload code sets it up again for the next one.
pub(crate) fn is_in_preload_that_runs_once(global: &JSGlobalObject) -> bool {
    if !JSMock__isInPreloadForAllTestFiles(global) {
        return false;
    }
    if global.bun_vm().is_in_preload.get() {
        return true;
    }
    // The hooks run again for each file with --isolate=modules, for example. Each file is then the last one too.
    bun_removable_features::removable_body_behind_value!(Test, {
        bun_test::clone_active_strong().is_some_and(|buntest| !buntest.first_last.last)
    })
}
