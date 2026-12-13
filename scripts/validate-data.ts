// Validates data/tags.json and data/history.json against the schema.
import { readFileSync } from 'node:fs';
import { validateHistoryFile, validateTagsFile } from '../src/shared/schema.ts';

try {
  const tags = validateTagsFile(JSON.parse(readFileSync('data/tags.json', 'utf8')));
  const history = validateHistoryFile(JSON.parse(readFileSync('data/history.json', 'utf8')));
  const count = tags.repositories.reduce((n, r) => n + r.tags.length, 0);
  console.log(`OK: ${tags.repositories.length} repositories, ${count} tags, ${history.events.length} history events.`);
} catch (error) {
  console.error(`Invalid data: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
