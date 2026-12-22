import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const typesDir = path.join(distDir, 'types');
const entry = path.join(rootDir, 'src', 'index.ts');

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

// 1. Build ESM + CJS bundles with Bun (zero external dependencies)
execFileSync(
  'bun',
  [
    'build',
    entry,
    '--target=browser',
    '--format=esm',
    '--sourcemap=linked',
    `--outdir=${distDir}`,
    '--entry-naming=index.js',
  ],
  { stdio: 'inherit', cwd: rootDir },
);

execFileSync(
  'bun',
  [
    'build',
    entry,
    '--target=node',
    '--format=cjs',
    '--sourcemap=linked',
    `--outdir=${distDir}`,
    '--entry-naming=index.cjs',
  ],
  { stdio: 'inherit', cwd: rootDir },
);

// 2. Emit official TypeScript declarations (.d.ts) directly via tsc
const tscCandidates = [
  path.join(rootDir, 'node_modules', '.bin', 'tsc'),
  path.resolve(rootDir, '..', 'app', 'node_modules', '.bin', 'tsc'),
  path.resolve(rootDir, '..', '..', 'node_modules', '.bin', 'tsc'),
];
const tscBin = tscCandidates.find((p) => fs.existsSync(p)) ?? 'tsc';

execFileSync(
  tscBin,
  [
    '-p',
    path.join(rootDir, 'tsconfig.json'),
    '--declaration',
    '--emitDeclarationOnly',
    '--noEmit',
    'false',
    '--outDir',
    typesDir,
  ],
  { stdio: 'inherit', cwd: rootDir },
);

// 3. Rewrite relative specifiers in emitted .d.ts files so NodeNext consumers work cleanly
function rewriteSpecifiers(filePath) {
  const dir = path.dirname(filePath);
  const src = fs.readFileSync(filePath, 'utf8');
  const next = src.replace(/(from\s+['"])(\.[^'"]+)(['"])/g, (_m, pre, spec, post) => {
    if (/\.(d\.ts|js|mjs|cjs|json)$/.test(spec)) return `${pre}${spec}${post}`;
    const candidateDir = path.resolve(dir, spec);
    if (fs.existsSync(candidateDir) && fs.statSync(candidateDir).isDirectory()) {
      return `${pre}${spec}/index.js${post}`;
    }
    return `${pre}${spec}.js${post}`;
  });
  if (next !== src) fs.writeFileSync(filePath, next, 'utf8');
}

function walkDts(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkDts(full);
    else if (ent.name.endsWith('.d.ts')) rewriteSpecifiers(full);
  }
}

walkDts(typesDir);

// CJS declaration entry re-exporting ESM types
fs.writeFileSync(
  path.join(typesDir, 'index.d.cts'),
  "export * from './index.js';\n",
  'utf8',
);

console.log('Built dist/index.js, dist/index.cjs, and dist/types/**/*.d.ts');
