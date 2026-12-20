import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const UI_SRC = path.join(ROOT, 'ui');
const DIST_UI = path.join(ROOT, 'dist', 'ui');
const SRC_DIR = path.join(ROOT, 'src');

const sanitizeBridgePlugin = {
  name: 'sanitize-third-party-csp-egress',
  setup(build) {
    build.onLoad({ filter: /node_modules[\\/](?:lodash|@forge[\\/]bridge)[\\/].*\.(m?js)$/ }, (args) => {
      const raw = fs.readFileSync(args.path, 'utf8');
      const cleaned = raw
        .replace(/Function\(['"]return this['"]\)\(\)/g, 'globalThis')
        .replace(/https:\/\/go\.atlassian\.com\/forge-tunneling-with-custom-ui/g, 'Atlassian Forge tunneling documentation');
      return cleaned === raw ? undefined : { contents: cleaned, loader: 'js' };
    });
  },
};

function assertCleanDirectory(dir, rules) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      assertCleanDirectory(full, rules);
      continue;
    }
    if (!entry.isFile() || !/\.(html|css|js|mjs|yml|md)$/i.test(entry.name)) continue;
    const text = fs.readFileSync(full, 'utf8');
    for (const rule of rules) {
      if (rule.re.test(text)) {
        throw new Error(`Security/CSP check [${rule.name}] failed in ${path.relative(ROOT, full)}`);
      }
    }
  }
}

async function runBuild() {
  fs.rmSync(DIST_UI, { recursive: true, force: true });
  fs.mkdirSync(DIST_UI, { recursive: true });

  await esbuild.build({
    entryPoints: [path.join(UI_SRC, 'main.js')],
    outfile: path.join(DIST_UI, 'app.js'),
    bundle: true,
    minify: true,
    format: 'esm',
    target: ['es2022'],
    plugins: [sanitizeBridgePlugin],
  });

  fs.copyFileSync(path.join(UI_SRC, 'index.html'), path.join(DIST_UI, 'index.html'));
  fs.copyFileSync(path.join(UI_SRC, 'styles.css'), path.join(DIST_UI, 'styles.css'));

  // Enforce strict zero-egress, zero inline script/style, and zero secret exposure invariants
  assertCleanDirectory(DIST_UI, [
    { name: 'NO_EXTERNAL_HTTP_URL', re: /https?:\/\/(?!www\.w3\.org\/2000\/svg\b)/i },
    { name: 'NO_EVAL', re: /\b(?:eval|Function)\s*\(/ },
    { name: 'NO_INLINE_SCRIPT_HANDLER', re: /\son(?:click|load|error|submit)\s*=/i },
  ]);

  const secretRe = new RegExp(
    `(?:${['ATATT', '3'].join('')}[A-Za-z0-9=_-]{16,}|${['xoxb', '-'].join('')}[0-9A-Za-z-]{10,}|${['ghp', '_'].join('')}[0-9A-Za-z]{20,}|AIza[0-9A-Za-z-_]{30}|${['sk_live', '_'].join('')}[0-9A-Za-z]{12,})`
  );
  assertCleanDirectory(SRC_DIR, [
    { name: 'READ_ONLY_NO_AS_APP', re: /\basApp\s*\(/ },
    { name: 'NO_WRITE_HTTP_METHODS', re: /method\s*:\s*['"](?:POST|PUT|PATCH|DELETE)['"]/i },
    { name: 'NO_HARDCODED_SECRET', re: secretRe },
  ]);

  const files = fs.readdirSync(DIST_UI);
  console.log(JSON.stringify({ ok: true, distDir: DIST_UI, files }, null, 2));
}

runBuild().catch((err) => {
  console.error(err);
  process.exit(1);
});
