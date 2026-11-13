import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** Never let a tap push block on an interactive credential or SSH prompt. */
const NON_INTERACTIVE_GIT_ENV = {
  GIT_TERMINAL_PROMPT: "0",
  GIT_ASKPASS: "/usr/bin/false",
  SSH_ASKPASS: "/usr/bin/false",
};

/** Env var holding the token for the ephemeral credential helper. Never argv. */
const GH_TOKEN_ENV = "ALLBREW_GH_TOKEN";

export type TapGitResult = {
  committed: boolean;
  pushed: boolean;
  commitMessage?: string;
};

export async function isGitRepo(tapPath: string) {
  try {
    await execFileAsync("git", ["-C", tapPath, "rev-parse", "--git-dir"]);
    return true;
  } catch {
    return false;
  }
}

export async function hasGitRemote(tapPath: string, remote = "origin") {
  try {
    await execFileAsync("git", ["-C", tapPath, "remote", "get-url", remote]);
    return true;
  } catch {
    return false;
  }
}

/** Extract the host from an HTTPS/SSH remote URL, e.g. `github.com`. */
export function hostFromRemoteUrl(
  remoteUrl: string | null | undefined,
): string | null {
  const raw = String(remoteUrl ?? "").trim();
  if (!raw) return null;
  const scpLike = raw.match(/^[^@/]+@([^:/]+):/);
  if (scpLike) return scpLike[1].toLowerCase();
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Read the GitHub token that `gh` already holds for `host`.
 * Returns null when gh is missing, logged out, or holds no token.
 */
export async function ghAuthToken(host: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      "gh",
      ["auth", "token", "--hostname", host],
      { env: { ...process.env, ...NON_INTERACTIVE_GIT_ENV } },
    );
    const token = stdout.trim();
    return token || null;
  } catch {
    return null;
  }
}

/** Auth-shaped push failures that justify retrying with `gh`'s token. */
const AUTH_FAILURE_PATTERNS = [
  /could not read username/i,
  /could not read password/i,
  /authentication failed/i,
  /terminal prompts disabled/i,
  /permission denied/i,
  /invalid username or password/i,
  /remote: (repository|invalid)/i,
  /\b403\b/,
  /\b401\b/,
];

export function isAuthFailureMessage(message: string | null | undefined) {
  const text = String(message ?? "");
  if (!text) return false;
  return AUTH_FAILURE_PATTERNS.some((pattern) => pattern.test(text));
}

async function remoteUrl(tapPath: string): Promise<string | null> {
  try {
    return (
      await execFileAsync("git", ["-C", tapPath, "remote", "get-url", "origin"])
    ).stdout.trim();
  } catch {
    return null;
  }
}

/**
 * Push a tap ref with `gh`'s token, bypassing whatever helper git has (or does
 * not have). The token travels in the child's environment, never in argv.
 */
async function pushWithGhToken(
  tapPath: string,
  ref: string,
  token: string,
): Promise<void> {
  await execFileAsync(
    "git",
    [
      "-C",
      tapPath,
      "-c",
      `credential.helper=!f() { echo username=x-access-token; echo "password=$${GH_TOKEN_ENV}"; }; f`,
      "push",
      "origin",
      ref,
    ],
    {
      env: {
        ...process.env,
        ...NON_INTERACTIVE_GIT_ENV,
        [GH_TOKEN_ENV]: token,
      },
      timeout: 120_000,
    },
  );
}

/**
 * Push a tap ref without ever blocking on an interactive prompt.
 *
 * A plain non-interactive push runs first so an existing credential helper
 * (osxkeychain, a PAT in the remote, SSH keys) keeps working. Only when that
 * push fails for an auth-shaped reason do we retry with the token `gh` already
 * holds, which covers the common "gh logged in, git not configured" case.
 */
export async function pushTapRef(tapPath: string, ref: string): Promise<void> {
  try {
    await execFileAsync("git", ["-C", tapPath, "push", "origin", ref], {
      env: { ...process.env, ...NON_INTERACTIVE_GIT_ENV },
      timeout: 120_000,
    });
    return;
  } catch (err: any) {
    const combined = [err?.stdout, err?.stderr, err?.message]
      .filter(Boolean)
      .map(String)
      .join("\n");
    if (!isAuthFailureMessage(combined)) throw err;

    const host = hostFromRemoteUrl(await remoteUrl(tapPath));
    const token = host ? await ghAuthToken(host) : null;
    if (!token) throw err;

    await pushWithGhToken(tapPath, ref, token);
  }
}

export async function commitAndPushTap(
  tapPath: string,
  files: string[],
  message: string,
  options: { push?: boolean } = {},
): Promise<TapGitResult> {
  if (files.length === 0) {
    return { committed: false, pushed: false };
  }

  if (!(await isGitRepo(tapPath))) {
    return { committed: false, pushed: false };
  }

  await execFileAsync("git", ["-C", tapPath, "add", ...files]);

  const status = await execFileAsync("git", [
    "-C",
    tapPath,
    "status",
    "--porcelain",
  ]);
  if (!status.stdout.trim()) {
    return { committed: false, pushed: false };
  }

  await execFileAsync("git", ["-C", tapPath, "commit", "-m", message]);

  let pushed = false;
  if (options.push !== false && (await hasGitRemote(tapPath))) {
    const branch = (
      await execFileAsync("git", [
        "-C",
        tapPath,
        "rev-parse",
        "--abbrev-ref",
        "HEAD",
      ])
    ).stdout.trim();
    await pushTapRef(tapPath, branch);
    pushed = true;
  }

  return { committed: true, pushed, commitMessage: message };
}
