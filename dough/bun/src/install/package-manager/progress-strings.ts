"use on demand";
"use among threads";
import { type Bytes, NOTHING, bytesNear } from "../../../rust/bytes.ts";
import { letters } from "dough";
import { pendingTaskCount } from "../../ahead.ts";
import { NodeId } from "../../bun-core/global.ts";
import { enableAnsiColorsStderr } from "../../bun-core/output.ts";
import { Progress } from "../../bun-core/progress.ts";
import type { PackageManager } from "./process-dependency-list.ts";

const PROGRESS_STRINGS_DOWNLOAD_NO_EMOJI_: string = "Resolving";
const PROGRESS_STRINGS_DOWNLOAD_NO_EMOJI: Bytes = letters("Resolving\n");
const PROGRESS_STRINGS_DOWNLOAD_WITH_EMOJI: Bytes = letters("  \xf0\x9f\x94\x8d Resolving");
export const PROGRESS_STRINGS_DOWNLOAD_EMOJI: string = "  \xf0\x9f\x94\x8d ";
export const PROGRESS_STRINGS_EXTRACT_EMOJI: string = "  \xf0\x9f\x9a\x9a ";
const PROGRESS_STRINGS_INSTALL_NO_EMOJI: Bytes = letters("Installing\n");
const PROGRESS_STRINGS_INSTALL_WITH_EMOJI: Bytes = letters("  \xf0\x9f\x93\xa6 Installing");
const PROGRESS_STRINGS_SAVE_NO_EMOJI_: string = "Saving lockfile";
const PROGRESS_STRINGS_SAVE_NO_EMOJI: Bytes = bytesNear(PROGRESS_STRINGS_SAVE_NO_EMOJI_);
const PROGRESS_STRINGS_SAVE_WITH_EMOJI: Bytes = letters("  \xf0\x9f\x94\x92 Saving lockfile");
const PROGRESS_STRINGS_SCRIPT_NO_EMOJI: Bytes = letters("Running script\n");
const PROGRESS_STRINGS_SCRIPT_WITH_EMOJI: Bytes = letters("  \xe2\x9a\x99\xef\xb8\x8f  Running script");
export const PROGRESS_STRINGS_SCRIPT_EMOJI: string = "  \xe2\x9a\x99\xef\xb8\x8f  ";

function progressStringsDownload(): Bytes {
  "use inline";
  if (enableAnsiColorsStderr()) return PROGRESS_STRINGS_DOWNLOAD_WITH_EMOJI;
  return PROGRESS_STRINGS_DOWNLOAD_NO_EMOJI;
}

export function progressStringsSave(): Bytes {
  "use inline";
  if (enableAnsiColorsStderr()) return PROGRESS_STRINGS_SAVE_WITH_EMOJI;
  return PROGRESS_STRINGS_SAVE_NO_EMOJI;
}

function progressStringsInstall(): Bytes {
  "use inline";
  if (enableAnsiColorsStderr()) return PROGRESS_STRINGS_INSTALL_WITH_EMOJI;
  return PROGRESS_STRINGS_INSTALL_NO_EMOJI;
}

export function progressStringsScript(): Bytes {
  "use inline";
  if (enableAnsiColorsStderr()) return PROGRESS_STRINGS_SCRIPT_WITH_EMOJI;
  return PROGRESS_STRINGS_SCRIPT_NO_EMOJI;
}

export function setNodeName(self: PackageManager, node: NodeId, name: Bytes, emoji: Bytes): void {
  const node2 = self.progress.node(node);
  if (enableAnsiColorsStderr()) {
    node2.setName(emoji);
    node2.appendToName(name);
    return;
  }
  node2.setName(name);
}

/** Panics unless a progress bar is running. */
export function downloadsNode(self: PackageManager): NodeId {
  return self.downloadsNode!;
}

export function startProgressBarIfNone(self: PackageManager): void {
  "use inline";
  if (self.downloadsNode === null) startProgressBar(self);
}

export function startProgressBar(self: PackageManager): void {
  self.progress.supportsAnsiEscapeCodes = enableAnsiColorsStderr();
  self.progress.start(NOTHING, 0);
  self.downloadsNode = NodeId.Root;
  setNodeName(self, NodeId.Root, bytesNear(PROGRESS_STRINGS_DOWNLOAD_NO_EMOJI_), bytesNear(PROGRESS_STRINGS_DOWNLOAD_EMOJI));
  const node = self.progress.root();
  node.estimatedTotalItems = (self.totalTasks + self.extractedCount) >>> 0;
  node.completedItems = (self.totalTasks - pendingTaskCount(self)) >>> 0;
  self.progress.refresh();
}

/** For a linker that has `toInstall` packages to install. */
export function startInstallProgressBar(self: PackageManager, toInstall: usize): void {
  const progress = self.progress;
  progress.supportsAnsiEscapeCodes = enableAnsiColorsStderr();
  progress.start(NOTHING, 0);
  progress.startChild(NodeId.Downloads, progressStringsDownload(), 0);
  progress.startChild(NodeId.Install, progressStringsInstall(), toInstall);
  progress.startChild(NodeId.Scripts, progressStringsScript(), 0);
  self.downloadsNode = NodeId.Downloads;
  self.scriptsNode = NodeId.Scripts;
}

export function endProgressBar(self: PackageManager): void {
  const node = self.downloadsNode;
  if (node === null) return;
  const node2 = self.progress.node(node);
  node2.completedItems = node2.estimatedTotalItems;
  self.progress.refresh();
  self.progress.end();
  self.progress.become(Progress.default());
  self.downloadsNode = null;
}
