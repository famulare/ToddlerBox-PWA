import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
const state = mkdtempSync(join(tmpdir(), "toddlerbox-test-"));
const child = spawn(
  "node_modules/.bin/wrangler",
  [
    "dev",
    "--local",
    "--local-protocol",
    "https",
    "--var",
    "PARENT_KEY:local-test-only",
    "--ip",
    "127.0.0.1",
    "--port",
    "18887",
    "--persist-to",
    state,
  ],
  { stdio: "inherit" },
);
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => child.kill(signal));
child.on("exit", (code) => {
  rmSync(state, { recursive: true, force: true });
  process.exit(code ?? 0);
});
