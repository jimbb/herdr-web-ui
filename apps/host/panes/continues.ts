/** Where the `continues` CLI (github.com/yigitkonur/cli-continues) is found: Continue in… hands a session off through it. */
import { accessSync, constants, statSync } from "node:fs";
import { join } from "node:path";
import { catalogPlatform } from "../../../packages/protocol/agent-catalog.ts";
import { userHome } from "../../../packages/protocol/user-home.ts";
import type { AgentDetector } from "./agent-catalog-detect.ts";

const isExecutableFile = (path: string): boolean => {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch { return false; }
};

export async function findContinuesExecutable(
  agentDetector?: Pick<AgentDetector, "executable">,
  checkProfile = true,
): Promise<string | null> {
  const platform = catalogPlatform(process.platform);
  const dirs = platform === "macos" || platform === "linux" ? ["~/.local/bin"] : [];
  if (agentDetector) {
    return agentDetector.executable("continues", dirs, platform, checkProfile);
  }
  const onPath = Bun.which("continues", { PATH: process.env["PATH"] ?? "" });
  if (onPath && isExecutableFile(onPath)) return onPath;
  if (platform === "macos" || platform === "linux") {
    const fallback = join(userHome(), ".local", "bin", "continues");
    if (isExecutableFile(fallback)) return fallback;
  }
  return null;
}
