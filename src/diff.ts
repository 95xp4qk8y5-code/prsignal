import { execFileSync } from "node:child_process";
import type { DiffFile, DiffHunk } from "./types.js";

function cleanGitPath(raw: string): string {
  let s = raw.trim();
  if (s.startsWith('"') && s.endsWith('"')) {
    s = s
      .slice(1, -1)
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
  if (s.startsWith("a/") || s.startsWith("b/")) {
    return s.slice(2);
  }
  return s;
}

/**
 * Parse unified git diff text into structured files, hunks, and line numbers.
 */
export function parseUnifiedDiff(diffText: string): DiffFile[] {
  const files: DiffFile[] = [];
  const lines = diffText.split(/\r?\n/);

  let currentFile: DiffFile | null = null;
  let currentHunk: DiffHunk | null = null;
  let oldLine = 0;
  let newLine = 0;

  const finalizeFile = () => {
    if (!currentFile) return;
    if (!currentFile.path) {
      currentFile.path =
        currentFile.newPath && currentFile.newPath !== "/dev/null"
          ? currentFile.newPath
          : currentFile.oldPath;
    }
    files.push(currentFile);
    currentFile = null;
    currentHunk = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;

    if (line.startsWith("diff --git ")) {
      finalizeFile();
      const match = /^diff --git (?:"([^"]+)"|(\S+)) (?:"([^"]+)"|(\S+))$/.exec(
        line
      );
      const rawOld = match ? (match[1] ?? match[2] ?? "") : "";
      const rawNew = match ? (match[3] ?? match[4] ?? "") : "";
      const oldPath = cleanGitPath(rawOld);
      const newPath = cleanGitPath(rawNew);

      currentFile = {
        oldPath,
        newPath,
        path: newPath || oldPath,
        status: "modified",
        isBinary: false,
        additions: 0,
        deletions: 0,
        hunks: [],
      };
      continue;
    }

    // Handle plain unified diffs without `diff --git` headers
    if (!currentFile && line.startsWith("--- ")) {
      const oldPath = cleanGitPath(line.slice(4).split("\t")[0] ?? "");
      currentFile = {
        oldPath,
        newPath: oldPath,
        path: oldPath,
        status: oldPath === "/dev/null" ? "added" : "modified",
        isBinary: false,
        additions: 0,
        deletions: 0,
        hunks: [],
      };
      continue;
    }

    if (!currentFile) continue;

    if (line.startsWith("new file mode ")) {
      currentFile.status = "added";
      continue;
    }
    if (line.startsWith("deleted file mode ")) {
      currentFile.status = "deleted";
      continue;
    }
    if (line.startsWith("rename from ")) {
      currentFile.oldPath = cleanGitPath(line.slice("rename from ".length));
      currentFile.status = "renamed";
      continue;
    }
    if (line.startsWith("rename to ")) {
      currentFile.newPath = cleanGitPath(line.slice("rename to ".length));
      currentFile.path = currentFile.newPath;
      currentFile.status = "renamed";
      continue;
    }
    if (
      line.startsWith("Binary files ") ||
      line === "GIT binary patch"
    ) {
      currentFile.isBinary = true;
      continue;
    }
    if (line.startsWith("--- ")) {
      const p = cleanGitPath(line.slice(4).split("\t")[0] ?? "");
      currentFile.oldPath = p;
      if (p === "/dev/null") currentFile.status = "added";
      continue;
    }
    if (line.startsWith("+++ ")) {
      const p = cleanGitPath(line.slice(4).split("\t")[0] ?? "");
      currentFile.newPath = p;
      if (p === "/dev/null") {
        currentFile.status = "deleted";
        currentFile.path = currentFile.oldPath;
      } else {
        currentFile.path = p;
      }
      continue;
    }

    const hunkMatch =
      /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/.exec(line);
    if (hunkMatch) {
      const oldStart = Number(hunkMatch[1]);
      const oldCount = hunkMatch[2] !== undefined ? Number(hunkMatch[2]) : 1;
      const newStart = Number(hunkMatch[3]);
      const newCount = hunkMatch[4] !== undefined ? Number(hunkMatch[4]) : 1;
      currentHunk = {
        oldStart,
        oldCount,
        newStart,
        newCount,
        header: (hunkMatch[5] ?? "").trim(),
        lines: [],
      };
      currentFile.hunks.push(currentHunk);
      oldLine = oldStart;
      newLine = newStart;
      continue;
    }

    if (!currentHunk) continue;

    if (line.startsWith("\\ No newline at end of file")) {
      continue;
    }

    if (line.startsWith("+")) {
      currentHunk.lines.push({
        kind: "add",
        content: line.slice(1),
        oldLine: null,
        newLine,
      });
      currentFile.additions++;
      newLine++;
    } else if (line.startsWith("-")) {
      currentHunk.lines.push({
        kind: "del",
        content: line.slice(1),
        oldLine,
        newLine: null,
      });
      currentFile.deletions++;
      oldLine++;
    } else if (line.startsWith(" ") || line === "") {
      // Avoid trailing empty line from final split after hunk ends
      if (line === "" && i === lines.length - 1) continue;
      currentHunk.lines.push({
        kind: "context",
        content: line.startsWith(" ") ? line.slice(1) : "",
        oldLine,
        newLine,
      });
      oldLine++;
      newLine++;
    }
  }

  finalizeFile();
  return files;
}

export function getGitDiff(options: {
  repoRoot: string;
  base?: string;
  head?: string;
  staged?: boolean;
}): string {
  const args = ["diff", "--no-color", "--unified=3"];
  if (options.staged) {
    args.push("--cached");
  } else if (options.base) {
    args.push(options.head ? `${options.base}...${options.head}` : options.base);
  }
  return execFileSync("git", args, {
    cwd: options.repoRoot,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

export function getGitAuthor(repoRoot: string, ref = "HEAD"): string | undefined {
  try {
    const out = execFileSync("git", ["log", "-1", "--format=%an", ref], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return out || undefined;
  } catch {
    return undefined;
  }
}
