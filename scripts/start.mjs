import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NEXT_BIN = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
const PORT = process.env.PORT || "3000";

if (!existsSync(NEXT_BIN)) {
  console.error("Node packages are missing. Run: npm install && npm run setup");
  process.exit(1);
}
if (!existsSync(path.join(ROOT, ".venv"))) {
  console.error("Python environment is missing. Run: npm run setup");
  process.exit(1);
}

if (!existsSync(path.join(ROOT, ".next", "BUILD_ID"))) {
  console.log("Building the app for the first time…\n");
  const build = spawnSync(process.execPath, [NEXT_BIN, "build"], { cwd: ROOT, stdio: "inherit" });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

console.log(`\nSnipwave is starting at http://localhost:${PORT}`);
console.log("On your phone (same Wi-Fi), open http://<your-computer-ip>:" + PORT + "\n");

const child = spawn(process.execPath, [NEXT_BIN, "start", "-H", "0.0.0.0", "-p", PORT], {
  cwd: ROOT,
  stdio: "inherit",
  env: { ...process.env, SNIPWAVE_LOCAL_MODE: "1" },
});
child.on("exit", (code) => process.exit(code ?? 0));
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => child.kill(sig));
}
