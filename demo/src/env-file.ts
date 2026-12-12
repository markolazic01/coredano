// Sets keys in the root .env in place, keeping every other line (the same
// approach as devnet/scripts/set-env.mjs).
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export function setEnvKeys(path: string, updates: Record<string, string>): void {
  const lines = existsSync(path) ? readFileSync(path, "utf8").split("\n") : [];
  const pending = new Map(Object.entries(updates));
  const out = lines.map((line) => {
    const key = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(line)?.[1];
    if (key === undefined || !pending.has(key)) return line;
    const value = pending.get(key) ?? "";
    pending.delete(key);
    return `${key}=${value}`;
  });
  for (const [key, value] of pending) out.push(`${key}=${value}`);
  writeFileSync(path, `${out.join("\n").replace(/\n+$/, "")}\n`);
}

/** Single quotes keep a JSON value one dotenv token. */
export const quoted = (value: string): string => `'${value}'`;
