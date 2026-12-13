import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { validateHistoryFile, validateTagsFile } from './src/shared/schema.ts';

/** Validates the data files and copies them into the build as data/*.json. */
function dataFiles(): Plugin {
  return {
    name: 'scr-tags-data',
    apply: 'build',
    generateBundle() {
      const files = [
        ['data/tags.json', validateTagsFile],
        ['data/history.json', validateHistoryFile],
      ] as const;
      for (const [path, validate] of files) {
        const source = readFileSync(path, 'utf8');
        validate(JSON.parse(source)); // throws, failing the build, on invalid data
        this.emitFile({ type: 'asset', fileName: path, source });
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [dataFiles()],
  build: {
    target: 'es2022',
    assetsInlineLimit: 0, // keep everything as files so the CSP needs no data: URIs
    modulePreload: { polyfill: false }, // avoids injected code; all target browsers support modulepreload
  },
});
