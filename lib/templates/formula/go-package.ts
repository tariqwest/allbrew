import type { GoPackagePayload } from "../../template-payload.ts";

export default function renderGoPackage(p: GoPackagePayload): string {
  return `class ${p.className} < Formula
  desc "${p.desc}"
  homepage "${p.homepage}"
${p.licenseLine}${p.urlLines}  head "https://github.com/${p.fullName}.git", branch: "${p.defaultBranch}"

${p.livecheckBlock}${p.allbrewDependency ? `  depends_on "${p.allbrewDependency}"\n` : ""}  depends_on "go" => :build

  def install
${p.buildDirectory ? `    cd "${p.buildDirectory}" do\n  ` : ""}    system "go", "build", *std_go_args(ldflags: "-s -w")${p.buildTarget ? `, "${p.buildTarget}"` : ""}${p.buildDirectory ? "\n    end" : ""}
  end

${p.serviceBlock}  test do
${p.buildDirectory ? `    system "#{bin}/${p.testBinName}", "--help"` : `    assert_match version.to_s, shell_output("#{bin}/${p.testBinName} --version")`}
  end
end
`;
}
