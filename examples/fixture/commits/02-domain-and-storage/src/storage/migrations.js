import fs from 'node:fs';
import path from 'node:path';

export function loadMigrations(migrationsDir) {
  const entries = fs
    .readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort();

  return entries.map((filename, index) => {
    const match = /^(\d{3})_([a-z0-9_]+)\.sql$/.exec(filename);
    if (!match) {
      throw new Error(`Invalid migration filename: ${filename}`);
    }
    const version = Number(match[1]);
    if (version !== index + 1) {
      throw new Error(`Non-sequential migration version ${version} in ${filename}`);
    }
    const fullPath = path.join(migrationsDir, filename);
    return {
      version,
      name: match[2],
      filename,
      sql: fs.readFileSync(fullPath, 'utf8'),
    };
  });
}
