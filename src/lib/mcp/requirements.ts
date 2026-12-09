// An MCP Builder server's Extra packages, read the way the sandbox reads them
// (docker/notebook-runtime/mcp_runner.py, install_requirements): one per line,
// blank lines and `#` comments skipped. They are pip-installed on every start.

/** The packages a start will install. */
export function extraPackages(requirements: string | null | undefined): string[] {
  return (requirements ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

/** Whether a start installs anything, and so takes longer than a bare one (R667). */
export function hasExtraPackages(requirements: string | null | undefined): boolean {
  return extraPackages(requirements).length > 0;
}
