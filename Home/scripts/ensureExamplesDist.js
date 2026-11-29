import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import examples from "../src/examples.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const homeDir = path.resolve(__dirname, "..");
export const repoRoot = path.resolve(homeDir, "..");

const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
const WATCHED_FILES = [
  "index.html",
  "package.json",
  "package-lock.json",
  "vite.config.js",
  "vite.config.mjs",
  "vite.config.ts",
];
const WATCHED_DIRS = ["src", "public", "config"];

function getLatestMtimeMs(targetPath) {
  if (!fs.existsSync(targetPath)) return 0;
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) return stat.mtimeMs;
  if (!stat.isDirectory()) return 0;

  let latest = stat.mtimeMs;
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    if (entry.name === ".DS_Store" || entry.name === "node_modules" || entry.name === "dist") {
      continue;
    }
    const childMtime = getLatestMtimeMs(path.join(targetPath, entry.name));
    if (childMtime > latest) latest = childMtime;
  }
  return latest;
}

function getLatestSourceMtimeMs(exampleDir) {
  let latest = 0;
  for (const file of WATCHED_FILES) {
    const mtime = getLatestMtimeMs(path.join(exampleDir, file));
    if (mtime > latest) latest = mtime;
  }
  for (const dir of WATCHED_DIRS) {
    const mtime = getLatestMtimeMs(path.join(exampleDir, dir));
    if (mtime > latest) latest = mtime;
  }
  return latest;
}

function needsRebuild(exampleDir) {
  const distIndex = path.join(exampleDir, "dist", "index.html");
  if (!fs.existsSync(distIndex)) return true;

  const html = fs.readFileSync(distIndex, "utf8");
  // Rebuild if dist was built without --base=./ (root-absolute /assets/ breaks subpaths).
  if (html.includes('"/assets/') || html.includes("'/assets/")) return true;

  const distMtime = fs.statSync(distIndex).mtimeMs;
  const latestSourceMtime = getLatestSourceMtimeMs(exampleDir);
  return latestSourceMtime > distMtime;
}

export function ensureExampleDist(folder) {
  const exampleDir = path.join(repoRoot, folder);
  if (!fs.existsSync(path.join(exampleDir, "package.json"))) {
    throw new Error(`Missing package.json in ${exampleDir}`);
  }

  if (!fs.existsSync(path.join(exampleDir, "node_modules"))) {
    console.log(`[home] Installing dependencies in ${folder}...`);
    const installArgs = fs.existsSync(path.join(exampleDir, "package-lock.json"))
      ? ["ci"]
      : ["install"];
    execFileSync(npmCmd, installArgs, {
      cwd: exampleDir,
      stdio: "inherit",
      shell: process.platform === "win32",
    });
  }

  if (!needsRebuild(exampleDir)) {
    return false;
  }

  console.log(`[home] Building ${folder}/dist...`);
  execFileSync(npmCmd, ["run", "build", "--", "--base=./"], {
    cwd: exampleDir,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  return true;
}

export function ensureAllExamplesDist() {
  let rebuiltCount = 0;
  for (const { folder } of examples) {
    if (ensureExampleDist(folder)) {
      rebuiltCount += 1;
    }
  }
  if (rebuiltCount === 0) {
    console.log(`[home] All ${examples.length} example dist folders are ready and up-to-date.`);
  } else {
    console.log(`[home] Updated ${rebuiltCount}/${examples.length} example dist folder(s).`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ensureAllExamplesDist();
}
