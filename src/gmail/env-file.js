import fs from "node:fs/promises";
import path from "node:path";

/**
 * Merges keys into the ignored .env file, preserving unrelated lines and
 * keeping owner-only permissions. Secrets never belong in Git.
 */
export async function updateEnvFile(values, { envPath = path.resolve(".env") } = {}) {
  let current = "";
  try {
    current = await fs.readFile(envPath, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const lines = current.split(/\r?\n/);
  const remaining = new Map(Object.entries(values));
  const output = [];

  for (const line of lines) {
    const separator = line.indexOf("=");
    const key = separator > 0 ? line.slice(0, separator).trim() : "";
    if (key && !line.trimStart().startsWith("#") && remaining.has(key)) {
      output.push(`${key}=${remaining.get(key)}`);
      remaining.delete(key);
    } else {
      output.push(line);
    }
  }

  while (output.length > 0 && output.at(-1).trim() === "") output.pop();
  for (const [key, value] of remaining) output.push(`${key}=${value}`);

  const temporaryPath = `${envPath}.tmp`;
  await fs.writeFile(temporaryPath, `${output.join("\n")}\n`, { mode: 0o600 });
  await fs.rename(temporaryPath, envPath);
  await fs.chmod(envPath, 0o600);
  return envPath;
}
