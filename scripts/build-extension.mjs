import { build, transformWithEsbuild } from 'vite';
import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import JSZip from 'jszip';

const output = 'artifacts/progress-background';
await mkdir(output, { recursive: true });
await build({ configFile: false, publicDir: false, build: {
  outDir: output, emptyOutDir: true, target: 'chrome120', minify: true,
  lib: { entry: 'extension/worker.ts', formats: ['es'], fileName: () => 'worker.js' },
} });
for (const name of ['manifest.json', 'options.html']) await copyFile(`extension/${name}`, `${output}/${name}`);
for (const name of ['content.js', 'options.js', 'options.css']) {
  const path = `extension/${name}`;
  const { code } = await transformWithEsbuild(await readFile(path, 'utf8'), path, {
    target: 'chrome120', minify: true, legalComments: 'inline', sourcemap: false,
  });
  await writeFile(`${output}/${name}`, code);
}
await copyFile('LICENSE', `${output}/LICENSE`);
const zip = new JSZip();
const date = new Date(Date.UTC(1980, 0, 1));
for (const name of ['manifest.json', 'worker.js', 'content.js', 'options.html', 'options.css', 'options.js', 'LICENSE']) {
  zip.file(name, await readFile(`${output}/${name}`), { date });
}
await writeFile('artifacts/progress-background-v0.6.5.zip', await zip.generateAsync({
  type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 9 },
}));
console.log('Built artifacts/progress-background and v0.6.5 ZIP');
