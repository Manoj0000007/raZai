#!/usr/bin/env tsx
/**
 * Refuse to let a real credential into git.
 *
 * Written after GitHub's push protection caught a live Groq key in
 * .env.example — a file that is committed by design, sitting one character away
 * in an editor's file list from .env.local, which is not. Rewriting history to
 * remove it took longer than writing this check.
 *
 *   npm run check:secrets
 *
 * Scans every file git is tracking (not the working tree — the thing that would
 * actually be published) for credential shapes. Exits 1 on a hit, naming the
 * file and line but never printing the value.
 */

import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const PATTERNS: { name: string; re: RegExp }[] = [
  { name: "Groq API key", re: /\bgsk_[A-Za-z0-9]{20,}/ },
  { name: "Razorpay key secret", re: /\brzp_(test|live)_[A-Za-z0-9]{10,}/ },
  { name: "JWT / Supabase key", re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./ },
  { name: "OpenAI-style key", re: /\bsk-[A-Za-z0-9]{20,}/ },
  { name: "private key block", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "AWS access key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  // Supabase moved to sb_publishable_ / sb_secret_ prefixes, which look nothing
  // like the old eyJ... JWTs. Added because a real one slipped past the first
  // version of this list and into .env.example.
  { name: "Supabase key", re: /\bsb_(publishable|secret)_[A-Za-z0-9_-]{15,}/ },
];

let listing: string;
try {
  listing = execSync("git ls-files", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
} catch {
  // Not a git repository. Say so in one line rather than dumping a Node stack
  // trace at someone who just wanted to know if their keys were safe.
  console.error("Not a git repository — nothing is tracked, so nothing can leak. Skipping.");
  process.exit(0);
}

const tracked = listing
  .split("\n")
  .map((f) => f.trim())
  .filter(Boolean)
  // Its own patterns would match itself.
  .filter((f) => f !== "scripts/check-secrets.ts")
  // Dependencies and build output ship example keys and test fixtures of their
  // own. They are not our credentials, and if they are tracked at all that is a
  // .gitignore bug, not a leak. Skipping them keeps the signal readable — a
  // checker that prints fifteen false positives is a checker nobody reads.
  .filter((f) => !/^(node_modules|\.next|dist|build|coverage)\//.test(f));

/**
 * Obvious placeholders are not credentials.
 *
 * .env.example is supposed to contain rzp_test_xxxxxxxxxxxxxx. A checker that
 * cries wolf at its own template gets switched off within a week, and then it
 * protects nothing.
 */
function isPlaceholder(value: string): boolean {
  return /x{6,}|y{6,}|your[-_]?|example|placeholder|changeme|<[^>]+>|\.{3}/i.test(value);
}

let hits = 0;

for (const file of tracked) {
  let content: string;
  try {
    content = readFileSync(file, "utf8");
  } catch {
    continue; // binary or unreadable
  }

  content.split("\n").forEach((line, i) => {
    for (const { name, re } of PATTERNS) {
      const match = line.match(re);
      if (match && !isPlaceholder(match[0])) {
        hits++;
        // Deliberately does not print the line. A CI log is not a safe place
        // to reproduce the thing you are complaining about.
        console.error(`\x1b[31m✗\x1b[0m ${name} in ${file}:${i + 1}`);
      }
    }
  });
}

if (hits > 0) {
  console.error(
    `\n${hits} credential${hits === 1 ? "" : "s"} found in tracked files.\n` +
      "Move the value to .env.local (gitignored) and leave a placeholder here.\n" +
      "If it is already committed, the value must be rotated — removing the line\n" +
      "does not remove it from git history.\n",
  );
  process.exit(1);
}

console.log(`\x1b[32m✓\x1b[0m no credentials in ${tracked.length} tracked files`);
