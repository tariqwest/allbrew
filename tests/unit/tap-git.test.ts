import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  hostFromRemoteUrl,
  isAuthFailureMessage,
  pushTapRef,
} from "../../lib/tap-git.ts";

const exec = promisify(execFile);

let tapDir: string;

beforeEach(async () => {
  tapDir = await mkdtemp(join(tmpdir(), "allbrew-tapgit-"));
});

afterEach(async () => {
  await rm(tapDir, { recursive: true, force: true }).catch(() => {});
});

async function initRepo(remote = "https://github.com/nonexistent-owner/tap.git") {
  await exec("git", ["init", tapDir]);
  await exec("git", ["-C", tapDir, "config", "user.email", "test@test.com"]);
  await exec("git", ["-C", tapDir, "config", "user.name", "Test"]);
  await mkdir(join(tapDir, "Formula"), { recursive: true });
  await writeFile(join(tapDir, "Formula", "foo.rb"), "# foo\n");
  await exec("git", ["-C", tapDir, "add", "."]);
  await exec("git", ["-C", tapDir, "commit", "-m", "init"]);
  await exec("git", ["-C", tapDir, "remote", "add", "origin", remote]);
}

describe("hostFromRemoteUrl", () => {
  it("parses HTTPS remotes", () => {
    expect(hostFromRemoteUrl("https://github.com/user/homebrew-tap.git")).toBe(
      "github.com",
    );
  });

  it("parses SSH remotes", () => {
    expect(hostFromRemoteUrl("git@github.com:user/homebrew-tap.git")).toBe(
      "github.com",
    );
  });

  it("returns null for local paths and empty input", () => {
    expect(hostFromRemoteUrl("/Users/someone/homebrew-tap")).toBeNull();
    expect(hostFromRemoteUrl("")).toBeNull();
    expect(hostFromRemoteUrl(null)).toBeNull();
  });
});

describe("isAuthFailureMessage", () => {
  it("recognizes credential-prompt and auth failures", () => {
    expect(
      isAuthFailureMessage(
        "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
      ),
    ).toBe(true);
    expect(isAuthFailureMessage("remote: Invalid username or password.")).toBe(
      true,
    );
    expect(isAuthFailureMessage("fatal: Authentication failed for repo")).toBe(
      true,
    );
  });

  it("does not treat unrelated errors as auth failures", () => {
    expect(isAuthFailureMessage("fatal: repository not found")).toBe(false);
    expect(isAuthFailureMessage("error: failed to push some refs")).toBe(false);
    expect(isAuthFailureMessage("")).toBe(false);
    expect(isAuthFailureMessage(null)).toBe(false);
  });
});

describe("pushTapRef", () => {
  it("never hangs on a credential prompt for an unreachable remote", async () => {
    await initRepo();
    const startedAt = Date.now();
    await expect(pushTapRef(tapDir, "main")).rejects.toThrow();
    expect(Date.now() - startedAt).toBeLessThan(20_000);
  });

  it("surfaces the original error when gh cannot supply a token", async () => {
    await initRepo("https://example.invalid/owner/tap.git");
    await expect(pushTapRef(tapDir, "main")).rejects.toThrow();
  });
});
