import { describe, expect, test } from "bun:test";
import { resolveGithubScope } from "../../lib/github-scope.ts";
import { classify } from "../../lib/classifier.ts";

describe("GitHub scope", () => {
  const lookup = (valid: string) => async (ref: string) => {
    if (ref !== valid) throw Object.assign(new Error("Not found"), { status: 404 });
    return "sha";
  };

  test("preserves root compatibility without API calls", async () => {
    expect(await resolveGithubScope(undefined, undefined, lookup("main"))).toEqual({ path: "" });
  });

  test("resolves the SQLite CLI subtree", async () => {
    const result = classify("https://github.com/sqliteai/sqlite-memory/tree/main/cli");
    expect(await resolveGithubScope(result.ref, result.path, lookup("main"))).toEqual({ ref: "main", path: "cli" });
  });

  test("continues after GitHub returns 422 for an invalid ref", async () => {
    expect(await resolveGithubScope("main", "cli", async (ref) => {
      if (ref !== "main") throw Object.assign(new Error("No commit found"), { status: 422 });
      return "sha";
    })).toEqual({ ref: "main", path: "cli" });
  });

  test("resolves slash-containing branches", async () => {
    const result = classify("https://github.com/owner/repo/tree/feature/new-cli/packages/cli");
    expect(await resolveGithubScope(result.ref, result.path, lookup("feature/new-cli"))).toEqual({ ref: "feature/new-cli", path: "packages/cli" });
  });

  test("uses blob containing directories", async () => {
    const result = classify("https://github.com/owner/repo/blob/feature/new-cli/cli/README.md");
    expect(await resolveGithubScope(result.ref, result.path, lookup("feature/new-cli"))).toEqual({ ref: "feature/new-cli", path: "cli" });
  });

  test("handles root-level blobs", () => {
    const result = classify("https://github.com/owner/repo/blob/main/README.md");
    expect(result.ref).toBe("main");
    expect(result.path).toBeUndefined();
  });

  test("does not swallow authentication or rate limit failures", async () => {
    await expect(resolveGithubScope("main", "cli", async () => {
      throw Object.assign(new Error("Forbidden"), { status: 403 });
    })).rejects.toThrow("Forbidden");
  });
});
