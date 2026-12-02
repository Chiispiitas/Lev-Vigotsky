import { copyFile, mkdir, access } from 'node:fs/promises';
const canonical = new URL('../../Contabilidad/engine.js', import.meta.url);
const generated = new URL('../src/generated/engine.mjs', import.meta.url);
try {
  await access(canonical);
  await mkdir(new URL('.', generated), {recursive:true});
  await copyFile(canonical, generated);
} catch (error) {
  // The Wix Code Store archive carries the canonical engine alongside the backend.
  if (error.code !== 'ENOENT') throw error;
  await access(generated);
}
