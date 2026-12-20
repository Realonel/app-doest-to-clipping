import { spawnSync } from "node:child_process";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VENV_DIR = path.join(ROOT, ".venv");
const IS_WIN = process.platform === "win32";
const VENV_PYTHON = IS_WIN
  ? path.join(VENV_DIR, "Scripts", "python.exe")
  : path.join(VENV_DIR, "bin", "python");
const skipPip = process.argv.includes("--skip-pip");

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit", ...opts });
  if (res.error) throw res.error;
  return res.status ?? 1;
}

function capture(cmd, args) {
  const res = spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8" });
  if (res.error || res.status !== 0) return null;
  return `${res.stdout || ""}${res.stderr || ""}`.trim();
}

function findSystemPython() {
  const candidates = [];
  if (process.env.SNIPWAVE_PYTHON) candidates.push([process.env.SNIPWAVE_PYTHON, []]);
  candidates.push(["python3", []]);
  candidates.push(["python", []]);
  if (IS_WIN) candidates.push(["py", ["-3"]]);
  for (const [cmd, prefix] of candidates) {
    const out = capture(cmd, [...prefix, "-c", "import sys; print('%d.%d.%d' % sys.version_info[:3])"]);
    if (!out) continue;
    const [major, minor] = out.split(".").map(Number);
    if (major === 3 && minor >= 10) return { cmd, prefix, version: out };
    console.warn(`Skipping ${cmd}: Python ${out} found, but 3.10 or newer is required.`);
  }
  return null;
}

function toEnvPath(p) {
  return p.split(path.sep).join("/");
}

function upsertEnvFile(text, entries) {
  const lines = text ? text.split(/\r?\n/) : [];
  for (const [key, value] of Object.entries(entries)) {
    const idx = lines.findIndex((l) => l.trim().startsWith(`${key}=`));
    const line = `${key}=${value}`;
    if (idx >= 0) lines[idx] = line;
    else lines.push(line);
  }
  return `${lines.filter((l, i, a) => !(l === "" && i === a.length - 1)).join("\n")}\n`;
}

async function main() {
  console.log("Snipwave setup\n");

  const nodeMajor = Number(process.versions.node.split(".")[0]);
  if (nodeMajor < 20) {
    console.error(`Node.js 20 or newer is required (found ${process.versions.node}).`);
    process.exit(1);
  }

  if (!existsSync(path.join(ROOT, "node_modules"))) {
    console.log("Installing Node packages…");
    const npm = IS_WIN ? "npm.cmd" : "npm";
    if (run(npm, ["install"]) !== 0) process.exit(1);
  }

  if (!existsSync(VENV_PYTHON)) {
    const py = findSystemPython();
    if (!py) {
      console.error(
        "\nPython 3.10+ was not found. Install Python from https://www.python.org/downloads/ " +
          "(on Windows tick \"Add python.exe to PATH\") and run this again.",
      );
      process.exit(1);
    }
    console.log(`Creating .venv with Python ${py.version}…`);
    if (run(py.cmd, [...py.prefix, "-m", "venv", VENV_DIR]) !== 0) {
      console.error("\nCould not create the virtual environment. On Debian/Ubuntu install python3-venv and retry.");
      process.exit(1);
    }
  }

  if (!skipPip) {
    console.log("\nInstalling Python packages (yt-dlp, faster-whisper, numpy). This can take a few minutes…");
    if (run(VENV_PYTHON, ["-m", "pip", "install", "--upgrade", "pip", "--quiet"]) !== 0) process.exit(1);
    if (run(VENV_PYTHON, ["-m", "pip", "install", "-r", "worker/requirements.txt"]) !== 0) {
      console.error("\nPython package install failed. Check your internet connection and retry.");
      process.exit(1);
    }
  }

  const envPath = path.join(ROOT, ".env.local");
  const existing = existsSync(envPath) ? await fs.readFile(envPath, "utf8") : "";
  const hasEnv = existing.trim().length > 0;
  await fs.writeFile(envPath, upsertEnvFile(existing, { SNIPWAVE_PYTHON: toEnvPath(VENV_PYTHON) }), "utf8");
  console.log(`\n${hasEnv ? "Updated" : "Wrote"} .env.local (SNIPWAVE_PYTHON=${toEnvPath(VENV_PYTHON)})`);

  console.log("\nSetup finished. Start the app with:  npm run start:local");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
