// Copies of the ledger somewhere else: a folder on another machine (scp) or a git checkout that pushes.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync } from "node:fs";
import { basename, join } from "node:path";

const SSH = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10"];

function run(command, args) {
  return execFileSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 120_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
}

function scpMirror({ target }, files) {
  const split = target.indexOf(":");
  const [host, dir] = [target.slice(0, split), target.slice(split + 1)];
  run("ssh", [...SSH, host, `mkdir -p -- '${dir.replaceAll("'", "'\\''")}'`]);
  run("scp", ["-q", ...SSH, ...files, `${host}:${dir}/`]);
  return {};
}

/** Commits only the ledger's own files, and pushes when the checkout has a remote. */
function gitMirror({ dir, push }, files, message) {
  if (!existsSync(join(dir, ".git"))) throw new Error(`${dir} is not a git checkout`);
  const names = files.map((file) => basename(file));
  for (const file of files) copyFileSync(file, join(dir, basename(file)));
  const git = (...args) => run("git", ["-C", dir, ...args]);
  git("add", "--", ...names);
  const changed = git("status", "--porcelain", "--", ...names).trim() !== "";
  if (changed) git("commit", "-q", "-m", message, "--", ...names);
  // Every run pushes, so a commit whose push failed goes out with the next one.
  if (push && git("remote").trim() !== "") git("push", "-q");
  return { changed };
}

/** One result per mirror; a mirror that fails never stops the others or the sync that wrote the ledger. */
export function runMirrors(mirrors, files, message) {
  return mirrors.map((mirror) => {
    const target = mirror.type === "scp" ? mirror.target : mirror.dir;
    try {
      const result = mirror.type === "scp" ? scpMirror(mirror, files) : gitMirror(mirror, files, message);
      return { type: mirror.type, target, ok: true, ...result };
    } catch (error) {
      const detail = String(error.stderr || error.message || error).trim().split("\n").slice(-3).join(" ");
      return { type: mirror.type, target, ok: false, error: detail.slice(0, 300) };
    }
  });
}
