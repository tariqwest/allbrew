import { describe, expect, test } from "bun:test";
import renderGoPackage from "../../lib/templates/formula/go-package.ts";
import type { GoPackagePayload } from "../../lib/template-payload.ts";

const payload: GoPackagePayload = {
  template: "go_package",
  name: "sqlmem",
  className: "Sqlmem",
  desc: "SQLite CLI",
  homepage: "https://github.com/sqliteai/sqlite-memory",
  testBinName: "sqlmem",
  serviceBlock: "",
  fullName: "sqliteai/sqlite-memory",
  defaultBranch: "main",
  licenseLine: "",
  urlLines: "",
  livecheckBlock: "",
};

describe("Go subtree template", () => {
  test("builds the selected command inside the subtree", () => {
    const formula = renderGoPackage({ ...payload, buildDirectory: "cli", buildTarget: "./cmd/sqlmem" });
    expect(formula).toContain('    cd "cli" do\n      system "go", "build", *std_go_args(ldflags: "-s -w"), "./cmd/sqlmem"\n    end');
  });

  test("preserves root builds", () => {
    const formula = renderGoPackage(payload);
    expect(formula).toContain('    system "go", "build", *std_go_args(ldflags: "-s -w")\n');
    expect(formula).not.toContain('cd "');
  });
});
