export async function resolveGithubScope(
  ref: string | undefined,
  path: string | undefined,
  resolveRef: (ref: string) => Promise<string>,
): Promise<{ ref?: string; path: string }> {
  if (!ref) return { path: path || "" };
  const segments = [ref, ...(path ? path.split("/") : [])];
  for (let length = segments.length; length > 0; length--) {
    const candidate = segments.slice(0, length).join("/");
    try {
      await resolveRef(candidate);
      return { ref: candidate, path: segments.slice(length).join("/") };
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status !== 404 && status !== 422) throw error;
    }
  }
  return { ref, path: path || "" };
}
