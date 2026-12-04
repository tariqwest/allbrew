import { describe, it, expect, mock, beforeEach } from "bun:test";
import {
  collectInstallScriptPayload,
  detectBinNameFromInstallScript,
  detectInstallScriptDependencies,
  detectInstallScriptFlags,
} from "../../../lib/generators/install-script.ts";
import { downloadAndHash } from "../../../lib/sha256.ts";
import { renderFormula } from "../../../lib/template-renderer.ts";

const MOCK_SCRIPT = '#!/bin/bash\n# FORCE=1 skips prompts\nif [ "$FORCE" = "1" ]; then true; fi\n';

function makeDownloadAndHashMock(buffer: string | Buffer = MOCK_SCRIPT) {
  return { sha256: "script_sha256_mock_value_64chars_pad_abcdef0123456789abcdef", buffer: typeof buffer === "string" ? Buffer.from(buffer) : buffer };
}

mock.module("../../../lib/sha256.ts", () => ({
  hashUrl: mock().mockResolvedValue("mocked_sha256"),
  downloadAndHash: mock().mockResolvedValue(makeDownloadAndHashMock()),
}));

function mockDownloadText(script: string) {
  (downloadAndHash as any).mockResolvedValue(makeDownloadAndHashMock(script));
}

describe("detectInstallScriptFlags", () => {
  it("does not enable force based only on script text", () => {
    const flags = detectInstallScriptFlags(
      'if [ -n "${FORCE}" ]; then echo force; fi\nBIN_DIR=${BIN_DIR:-$HOME/.local/bin}\n',
    );
    expect(flags.env.FORCE).toBeUndefined();
    expect(flags.ensureBinDir).toBe(true);
  });

  it("detects --yes and --non-interactive", () => {
    const flags = detectInstallScriptFlags(
      "Usage: install.sh [--yes] [--non-interactive]\n",
    );
    expect(flags.args).toContain("--yes");
    expect(flags.args).toContain("--non-interactive");
  });

  it("prefers --yes over -y when both are documented CLI options", () => {
    const flags = detectInstallScriptFlags(
      "Usage: install.sh [--yes|-y]\n  -y, --yes\n",
    );
    expect(flags.args).toContain("--yes");
    expect(flags.args).not.toContain("-y");
  });

  it("does not treat apt-get install -y as a CLI -y flag", () => {
    const flags = detectInstallScriptFlags(
      "apt-get install -y curl\ndnf install -y git\n",
    );
    expect(flags.args).not.toContain("-y");
  });

  it("detects --no-modify-path and --quiet", () => {
    const flags = detectInstallScriptFlags(
      `Usage: install.sh [options]
        -y, --yes
        --no-modify-path
        -q, --quiet
      `,
    );
    expect(flags.args).toContain("--no-modify-path");
    expect(flags.args).toContain("--quiet");
    expect(flags.env.NO_MODIFY_PATH).toBe("1");
    expect(flags.env.QUIET).toBe("1");
  });

  it("does not pass documented force options automatically", () => {
    const flags = detectInstallScriptFlags(
      'Usage: install.sh [-f|--force]\nwhile [ $# -gt 0 ]; do\n  case "$1" in\n    -f | --force)\n      FORCE=1\n      shift\n      ;;\n  esac\ndone\n',
    );
    expect(flags.args).not.toContain("--force");
    expect(flags.args).not.toContain("-f");
    expect(flags.env.FORCE).toBeUndefined();
  });

  it("passes --version value when the script documents it", () => {
    const flags = detectInstallScriptFlags(
      `Usage: install.sh [options]
        --version <version>  Install a specific version
      `,
      "myapp",
    );
    expect(flags.valueArgs).toEqual([
      { arg: "--version", value: "version.to_s" },
    ]);
  });

  it("passes --to / --prefix / --bin-dir when documented as install paths", () => {
    const flags = detectInstallScriptFlags(
      `Usage: install.sh [options]
        --to <dir>         Install to directory
        --bin-dir <dir>    Bin directory
      `,
      "myapp",
    );
    expect(flags.valueArgs).toContainEqual({
      arg: "--to",
      value: '(buildpath/"bin").to_s',
    });
    expect(flags.valueArgs).toContainEqual({
      arg: "--bin-dir",
      value: '(buildpath/"bin").to_s',
    });
  });

  it("detects rustup-style --default-toolchain and --profile literals", () => {
    const flags = detectInstallScriptFlags(
      `Options:
        --default-toolchain <DEFAULT_TOOLCHAIN>
        --profile <PROFILE>
      `,
      "rustup",
    );
    expect(flags.valueArgs).toContainEqual({
      arg: "--default-toolchain",
      value: '"none"',
    });
    expect(flags.valueArgs).toContainEqual({ arg: "--profile", value: '"minimal"' });
  });

  it("does not treat rustup --version as a value flag", () => {
    const flags = detectInstallScriptFlags(
      `Options:
        -V, --version
                Print version
      `,
    );
    expect(flags.valueArgs).not.toContainEqual(
      expect.objectContaining({ arg: "--version" }),
    );
  });

  it("sets app-specific NO_MODIFY_PATH env variables", () => {
    const flags = detectInstallScriptFlags(
      'UV_NO_MODIFY_PATH="${UV_NO_MODIFY_PATH:-0}"\n',
      "uv",
    );
    expect(flags.env.UV_NO_MODIFY_PATH).toBe("1");
  });

  it("sets VOLTA_HOME to a buildpath app home", () => {
    const flags = detectInstallScriptFlags(
      'VOLTA_HOME="${VOLTA_HOME:-$HOME/.volta}"\n',
      "volta",
    );
    expect(flags.env.VOLTA_HOME).toBe('(buildpath/".volta").to_s');
  });

  it("sets bare NO_MODIFY_PATH to 'true' when the script default is false", () => {
    const flags = detectInstallScriptFlags(
      'NO_MODIFY_PATH="${NO_MODIFY_PATH:-false}"\n',
      "ante",
    );
    expect(flags.env.NO_MODIFY_PATH).toBe("true");
  });

  it("sets bare NO_MODIFY_PATH to '1' when the script default is 0", () => {
    const flags = detectInstallScriptFlags(
      'NO_MODIFY_PATH="${NO_MODIFY_PATH:-0}"\n',
      "foo",
    );
    expect(flags.env.NO_MODIFY_PATH).toBe("1");
  });

  it("flags install scripts that need path/sudo rewriting", () => {
    const flags = detectInstallScriptFlags(
      'readonly INSTALL_DIR="/usr/local/bin"\nFORCE="${FORCE:-0}"\n',
      "devbox",
    );
    expect(flags.installScriptRewrite).toBe(true);
  });

  it("does not rewrite starship-style scripts that honor BIN_DIR", () => {
    const flags = detectInstallScriptFlags(
      'BIN_DIR="/usr/local/bin"\n-y, --yes\n',
      "starship",
    );
    expect(flags.installScriptRewrite).toBe(false);
  });

  it("maps XDG roots to distinct directories instead of one dot-app home", () => {
    const flags = detectInstallScriptFlags(
      'XDG_CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"\nXDG_CACHE_HOME="${XDG_CACHE_HOME:-$HOME/.cache}"\nXDG_DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"\nXDG_STATE_HOME="${XDG_STATE_HOME:-$HOME/.local/state}"\nXDG_BIN_HOME="${XDG_BIN_HOME:-$HOME/.local/bin}"\n',
      "deepagents",
    );
    expect(flags.env.XDG_BIN_HOME).toBe('(buildpath/"bin").to_s');
    expect(flags.env.XDG_CONFIG_HOME).toBe('(buildpath/".config").to_s');
    expect(flags.env.XDG_CACHE_HOME).toBe('(buildpath/".cache").to_s');
    expect(flags.env.XDG_DATA_HOME).toBe('(buildpath/".local/share").to_s');
    expect(flags.env.XDG_STATE_HOME).toBe('(buildpath/".local/state").to_s');

    const roots = Object.values(flags.env);
    expect(new Set(roots).size).toBe(roots.length);
  });

  it("still collapses non-XDG app homes to the dot-app directory", () => {
    const flags = detectInstallScriptFlags(
      'VOLTA_HOME="${VOLTA_HOME:-$HOME/.volta}"\n',
      "volta",
    );
    expect(flags.env.VOLTA_HOME).toBe('(buildpath/".volta").to_s');
  });

  it("detects uv bootstrap so a formula can declare the dependency", () => {
    expect(
      detectInstallScriptDependencies(
        'curl -fsSL https://astral.sh/uv/install.sh -o "$uv_script"\n',
      ),
    ).toEqual(["uv"]);
    expect(detectInstallScriptDependencies("uv tool install foo\n")).toEqual([
      "uv",
    ]);
    expect(detectInstallScriptDependencies("echo nothing here\n")).toEqual([]);
  });
});

describe("detectInstallScriptShell", () => {
  it("prefers sh for env sh shebang and POSIXLY_CORRECT guards", async () => {
    const { detectInstallScriptShell } = await import(
      "../../../lib/generators/install-script.ts"
    );
    expect(
      detectInstallScriptShell("#!/usr/bin/env sh\necho hi\n"),
    ).toBe("sh");
    expect(
      detectInstallScriptShell(
        "if [ -n \"$BASH_VERSION\" ] && [ -z \"$POSIXLY_CORRECT\" ]; then\n  echo 'Please use `sh` instead'\n  exit 1\nfi\n",
      ),
    ).toBe("sh");
    expect(detectInstallScriptShell("#!/usr/bin/env bash\n")).toBe("bash");
  });
});

describe("collectInstallScriptPayload", () => {
  beforeEach(() => {
    mock.restore();
    (downloadAndHash as any).mockResolvedValue(makeDownloadAndHashMock());
  });

  it("returns payload with correct template identifier", async () => {
    const payload = await collectInstallScriptPayload(
      "https://starship.rs/install.sh",
    );
    expect(payload.template).toBe("install_script");
  });

  it("extracts filename from URL", async () => {
    const payload = await collectInstallScriptPayload(
      "https://starship.rs/install.sh",
    );
    expect(payload.scriptFilename).toBe("install.sh");
  });

  it("derives name from filename (strips .sh)", async () => {
    const payload = await collectInstallScriptPayload(
      "https://starship.rs/install.sh",
    );
    expect(payload.name).toBe("install");
  });

  it("handles URL without .sh extension", async () => {
    const payload = await collectInstallScriptPayload(
      "https://get.volta.sh",
    );
    expect(payload.scriptFilename).toBe("get.volta.sh");
    expect(payload.name).toBe("get-volta");
  });

  it("handles bare domain URL", async () => {
    const payload = await collectInstallScriptPayload("https://mise.run");
    expect(payload.scriptFilename).toBe("mise.run");
    expect(payload.name).toBe("mise-run");
  });

  it("includes SHA256 from download", async () => {
    const payload = await collectInstallScriptPayload(
      "https://starship.rs/install.sh",
    );
    expect(payload.sha256).toBeTruthy();
    expect(payload.sha256.length).toBeGreaterThan(0);
  });

  it("uses URL as homepage", async () => {
    const payload = await collectInstallScriptPayload(
      "https://starship.rs/install.sh",
    );
    expect(payload.homepage).toBe("https://starship.rs/install.sh");
  });

  it("generates default description", async () => {
    const payload = await collectInstallScriptPayload(
      "https://starship.rs/install.sh",
    );
    expect(payload.desc).toContain("Install");
    expect(payload.desc).toContain("install");
  });

  it("respects name override", async () => {
    const payload = await collectInstallScriptPayload(
      "https://starship.rs/install.sh",
      { name: "starship" },
    );
    expect(payload.name).toBe("starship");
    expect(payload.className).toBe("Starship");
  });

  it("respects desc override", async () => {
    const payload = await collectInstallScriptPayload(
      "https://starship.rs/install.sh",
      { desc: "Cross-shell prompt" },
    );
    expect(payload.desc).toBe("Cross-shell prompt");
  });

  it("does not emit FORCE env from script text", async () => {
    const payload = await collectInstallScriptPayload(
      "https://starship.rs/install.sh",
      { name: "starship" },
    );
    expect(payload.installEnvLines).not.toContain('ENV["FORCE"]');
    expect(payload.ensureBinDir).toBe(true);
  });

  it("honors explicit scriptArgs and force options", async () => {
    mockDownloadText(
      'Usage: install.sh [--force]\nif [ "$FORCE" = "1" ]; then true; fi\n',
    );
    const payload = await collectInstallScriptPayload(
      "https://example.com/v1.2.3/install.sh",
      {
        name: "agent-deck",
        force: true,
        scriptArgs: ["--non-interactive"],
        installFlags: {
          args: [],
          env: {},
          ensureBinDir: true,
          valueArgs: [],
        },
      },
    );
    expect(payload.installEnvLines).toContain("FORCE");
    expect(payload.installArgsRuby).toContain("--non-interactive");
    expect(payload.installArgsRuby).toContain("--force");
  });

  it("uses custom install prefixes as the formula root", async () => {
    mockDownloadText(
      'PRIME_AGENT_RUST_PREFIX="${PRIME_AGENT_RUST_PREFIX:-$HOME/.local}"\nRELEASE_PREFIX="${RELEASE_PREFIX:-v}"\n',
    );
    const payload = await collectInstallScriptPayload(
      "https://example.com/v1.2.3/install.sh",
      { name: "prime-agent" },
    );
    const formula = renderFormula(payload);
    expect(payload.installScriptUsesPrefix).toBe(true);
    expect(payload.installEnvLines).toContain(
      'ENV["PRIME_AGENT_RUST_PREFIX"] = prefix.to_s',
    );
    expect(payload.installEnvLines).not.toContain('ENV["RELEASE_PREFIX"]');
    expect(formula.indexOf("    return")).toBeLessThan(
      formula.indexOf("    candidates = ["),
    );
    expect(formula).toContain('shell_output("#{bin}/prime-agent --version")');
  });

  it("prefers the Unix binary when an installer defines a Windows executable", () => {
    const script = [
      'if [ "$WINDOWS" = "1" ]; then',
      '  BINARY_NAME="prime-agent.exe"',
      "else",
      '  BINARY_NAME="prime-agent"',
      "fi",
    ].join("\n");
    expect(detectBinNameFromInstallScript(script)).toBe("prime-agent");
  });

  it("extracts binary name from install script body", async () => {
    mockDownloadText(
      '#!/bin/bash\nBINARY_NAME="${BINARY_NAME:-ante}"\necho "$BINARY_NAME"\n',
    );
    const payload = await collectInstallScriptPayload(
      "https://ante.run/install.sh",
      { name: "ante-install-sh" },
    );
    expect(payload.testBinName).toBe("ante");
  });

  it("generates livecheck block with URL", async () => {
    const payload = await collectInstallScriptPayload(
      "https://starship.rs/install.sh",
    );
    expect(payload.livecheckBlock).toContain("livecheck do");
    expect(payload.livecheckBlock).toContain("starship.rs/install.sh");
  });

  it("omits allbrew dependency", async () => {
    const payload = await collectInstallScriptPayload(
      "https://starship.rs/install.sh",
    );
    expect(payload.allbrewDependency).toBe("");
  });

  it("emits no dependencies for a script that bootstraps nothing", async () => {
    const payload = await collectInstallScriptPayload(
      "https://starship.rs/install.sh",
    );
    expect(payload.dependenciesLines).toBe("");
  });

  it("emits a build dependency on uv when the script bootstraps uv", async () => {
    mockDownloadText(
      '#!/bin/bash\nif ! command -v uv; then\n  curl -fsSL https://astral.sh/uv/install.sh | sh\nfi\nuv tool install deepagents-code\n',
    );
    const payload = await collectInstallScriptPayload(
      "https://langch.in/dcode",
    );
    expect(payload.dependenciesLines).toBe('  depends_on "uv" => :build\n\n');
    expect(renderFormula(payload)).toContain('  depends_on "uv" => :build\n');
  });

  it("strips query params from filename", async () => {
    const payload = await collectInstallScriptPayload(
      "https://example.com/install.sh?version=latest",
    );
    expect(payload.scriptFilename).toBe("install.sh");
  });
});

describe("collectInstallScriptPayload — Qoder", () => {
  beforeEach(() => {
    mock.restore();
    (downloadAndHash as any).mockResolvedValue(makeDownloadAndHashMock());
  });

  it("returns correct template identifier", async () => {
    const payload = await collectInstallScriptPayload(
      "https://qoder.com/install",
    );
    expect(payload.template).toBe("install_script");
  });

  it("extracts filename from URL without .sh extension", async () => {
    const payload = await collectInstallScriptPayload(
      "https://qoder.com/install",
    );
    expect(payload.scriptFilename).toBe("install");
    expect(payload.name).toBe("install");
    expect(payload.className).toBe("Install");
  });

  it("includes SHA256 from download", async () => {
    const payload = await collectInstallScriptPayload(
      "https://qoder.com/install",
    );
    expect(payload.sha256).toBeTruthy();
  });

  it("uses URL as homepage", async () => {
    const payload = await collectInstallScriptPayload(
      "https://qoder.com/install",
    );
    expect(payload.homepage).toBe("https://qoder.com/install");
  });

  it("respects name override", async () => {
    const payload = await collectInstallScriptPayload(
      "https://qoder.com/install",
      { name: "qoder-cli" },
    );
    expect(payload.name).toBe("qoder-cli");
    expect(payload.className).toBe("QoderCli");
  });

  it("generates livecheck block with install URL", async () => {
    const payload = await collectInstallScriptPayload(
      "https://qoder.com/install",
    );
    expect(payload.livecheckBlock).toContain("livecheck do");
    expect(payload.livecheckBlock).toContain("qoder.com/install");
  });
});

describe("collectInstallScriptPayload — Cua Driver", () => {
  beforeEach(() => {
    mock.restore();
    (downloadAndHash as any).mockResolvedValue(makeDownloadAndHashMock());
  });

  it("returns correct template identifier", async () => {
    const payload = await collectInstallScriptPayload(
      "https://cua.ai/driver/install.sh",
    );
    expect(payload.template).toBe("install_script");
  });

  it("extracts install.sh filename and default name", async () => {
    const payload = await collectInstallScriptPayload(
      "https://cua.ai/driver/install.sh",
    );
    expect(payload.scriptFilename).toBe("install.sh");
    expect(payload.name).toBe("install");
  });

  it("respects cua-driver name override", async () => {
    const payload = await collectInstallScriptPayload(
      "https://cua.ai/driver/install.sh",
      { name: "cua-driver" },
    );
    expect(payload.name).toBe("cua-driver");
    expect(payload.className).toBe("CuaDriver");
    expect(payload.testBinName).toBe("cua-driver");
  });

  it("uses install script URL as homepage", async () => {
    const payload = await collectInstallScriptPayload(
      "https://cua.ai/driver/install.sh",
      { name: "cua-driver" },
    );
    expect(payload.homepage).toBe("https://cua.ai/driver/install.sh");
    expect(payload.url).toBe("https://cua.ai/driver/install.sh");
  });

  it("includes SHA256 from download", async () => {
    const payload = await collectInstallScriptPayload(
      "https://cua.ai/driver/install.sh",
      { name: "cua-driver" },
    );
    expect(payload.sha256).toBeTruthy();
    expect(payload.sha256.length).toBeGreaterThan(0);
  });

  it("generates livecheck block with install script URL", async () => {
    const payload = await collectInstallScriptPayload(
      "https://cua.ai/driver/install.sh",
      { name: "cua-driver" },
    );
    expect(payload.livecheckBlock).toContain("livecheck do");
    expect(payload.livecheckBlock).toContain("cua.ai/driver/install.sh");
  });
});

describe("collectInstallScriptPayload — version attribute", () => {
  beforeEach(() => {
    mock.restore();
    (downloadAndHash as any).mockResolvedValue(makeDownloadAndHashMock());
  });

  it("includes a non-empty version for static install URLs", async () => {
    const payload = await collectInstallScriptPayload(
      "https://starship.rs/install.sh",
    );
    expect(payload.version).toBeTruthy();
    expect(String(payload.version).length).toBeGreaterThan(0);
    expect(renderFormula(payload)).toContain('refute_empty shell_output("#{bin}/install --version").strip');
  });

  it("respects version override", async () => {
    const payload = await collectInstallScriptPayload(
      "https://starship.rs/install.sh",
      { version: "v9.8.7" },
    );
    expect(payload.version).toBe("9.8.7");
  });

  it("extracts version from URL path when present", async () => {
    const payload = await collectInstallScriptPayload(
      "https://example.com/releases/v1.2.3/install.sh",
    );
    expect(payload.version).toBe("1.2.3");
  });
});
