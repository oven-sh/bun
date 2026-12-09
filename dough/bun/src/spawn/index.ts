"use on demand";
import { absent } from "../../rust/system.ts";
import {
  bunDispatchProcessExitFilterRunHandleOnProcessExit,
  bunDispatchProcessExitInstallGitOnProcessExit,
  bunDispatchProcessExitLifecycleScriptOnProcessExit,
  bunDispatchProcessExitMultiRunHandleOnProcessExit,
  bunDispatchProcessExitSecurityScanOnProcessExit,
  bunDispatchProcessExitTestParallelWorkerOnProcessExit,
} from "../ahead.ts";
import type { GitSubprocess } from "../install/git-runner.ts";
import type { LifecycleScriptSubprocess } from "../install/lifecycle-script-runner.ts";
import type { SecurityScanSubprocess } from "../install/package-manager/security-scanner.ts";
import type { Rusage } from "../model/libc/unix.ts";
import type { ProcessHandle as CliFilterRunProcessHandle } from "../runtime/cli/filter-run.ts";
import type { ProcessHandle as CliMultiRunProcessHandle } from "../runtime/cli/multi-run.ts";
import type { Worker } from "../runtime/cli/test/parallel/worker.ts";
import type { Status } from "./process.ts";

export class ProcessExit implements Value {
  constructor(
    readonly kind: ProcessExitKind,
    readonly owner: unknown,
  ) {}

  /**
   * SAFETY: `owner` must be a live `*mut T` where `T` is the
   * concrete type the `kind` variant's `link_impl_*!` was written
   * for, and must meet the contract of `of`. The dispatch methods are safe
   * given this precondition.
   */
  static new<T_>(kind: ProcessExitKind, owner: T_ | null): ProcessExit {
    return new ProcessExit(kind, owner);
  }

  /**
   * `new` with the variant taken from `T`'s
   * `link_impl_*!` registration.
   *
   * SAFETY: `owner` must be live during every dispatch through the returned handle, and while the handle
   * is borrowed. While a body holds `&T`, `owner` must not be mutably borrowed and, unless `T: Sync`,
   * must belong to the calling thread.
   */
  static of<T_, TClass extends { readonly KIND: ProcessExitKind }>(owner: T_ | null, classOfT: TClass): ProcessExit {
    return new ProcessExit(classOfT.KIND, owner);
  }

  onProcessExit(status: Status, rusage: Rusage): void {
    switch (this.kind) {
      case ProcessExitKind.Subprocess:
        absent("bun_runtime::api::bun_subprocess::_#2::__bun_dispatch__ProcessExit__Subprocess__on_process_exit");
      case ProcessExitKind.LifecycleScript:
        bunDispatchProcessExitLifecycleScriptOnProcessExit(this.owner as LifecycleScriptSubprocess | null, status, rusage);
        return;
      case ProcessExitKind.InstallGit:
        bunDispatchProcessExitInstallGitOnProcessExit(this.owner as GitSubprocess | null, status, rusage);
        return;
      case ProcessExitKind.SecurityScan:
        bunDispatchProcessExitSecurityScanOnProcessExit(this.owner as SecurityScanSubprocess | null, status, rusage);
        return;
      case ProcessExitKind.Shell:
        absent("bun_runtime::shell::subproc::_::__bun_dispatch__ProcessExit__Shell__on_process_exit");
      case ProcessExitKind.FilterRunHandle:
        bunDispatchProcessExitFilterRunHandleOnProcessExit(this.owner as CliFilterRunProcessHandle | null, status, rusage);
        return;
      case ProcessExitKind.MultiRunHandle:
        bunDispatchProcessExitMultiRunHandleOnProcessExit(this.owner as CliMultiRunProcessHandle | null, status, rusage);
        return;
      case ProcessExitKind.TestParallelWorker:
        bunDispatchProcessExitTestParallelWorkerOnProcessExit(this.owner as Worker | null, status, rusage);
        return;
      case ProcessExitKind.Cron:
        absent("bun_runtime::api::cron_os::_::__bun_dispatch__ProcessExit__Cron__on_process_exit");
      case ProcessExitKind.ChromeProcess:
        absent("bun_runtime::webview::chrome_process::_::__bun_dispatch__ProcessExit__ChromeProcess__on_process_exit");
      default:
        absent("bun_runtime::webview::host_process::_::__bun_dispatch__ProcessExit__HostProcess__on_process_exit");
    }
  }
}

export const enum ProcessExitKind {
  Subprocess,
  LifecycleScript,
  InstallGit,
  SecurityScan,
  Shell,
  FilterRunHandle,
  MultiRunHandle,
  TestParallelWorker,
  Cron,
  ChromeProcess,
  HostProcess,
}
