import { execFileSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const config = JSON.parse(readFileSync(join(root, 'wrangler.jsonc'), 'utf8'));
const primary = config.routes.find(route => route.custom_domain)?.pattern;
if (!primary || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(primary)) {
  throw new Error('Set the purchased hostname as the custom-domain route in wrangler.jsonc.');
}

const publicDirectories = new Set([
  '404', 'assets', 'categories', 'css', 'images', 'js', 'post', 'projects', 'publication',
  's', 'services', 'teaching',
]);
const publicRootFiles = new Set(['index.html', '404.html', 'feed.xml', 'robots.txt', 'sitemap.xml']);
const publicExtensions = /\.(html|css|js|mjs|map|png|jpg|jpeg|webp|gif|svg|ico|woff|woff2|pdf|dat|zip|7z|json|txt|xml)$/i;
const trackedFiles = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
const assets = trackedFiles.filter(file => {
  const parts = file.split('/');
  if (parts.some(part => part.startsWith('.')) || !publicExtensions.test(file)) return false;
  if (!lstatSync(join(root, file)).isFile()) return false;
  return parts.length > 1 ? publicDirectories.has(parts[0]) :
    publicRootFiles.has(file) || /^(baidu_verify_|google)[a-z\d_]+\.html$/i.test(file);
});

if (!assets.includes('publication/index.html') || !assets.includes('index.html')) {
  throw new Error('Run this build from the compiled homepage repository, on its published branch.');
}

const assetPaths = new Set(assets.flatMap(file => {
  if (file === 'index.html') return ['/', '/index.html'];
  if (file.endsWith('/index.html')) return [`/${file}`, `/${file.slice(0, -10)}`];
  if (file.endsWith('.html')) return [`/${file}`, `/${file.slice(0, -5)}`];
  return [`/${file}`];
}));

const output = join(root, process.argv[2] ?? config.assets.directory);
mkdirSync(output);
const legacyOrigin = /https?:\/\/longaspire\.github\.io(?=\/|[\s<>"'\\]|$)([^\s<>"'\\]*)/gi;
for (const file of assets) {
  const source = join(root, file);
  const destination = join(output, file);
  mkdirSync(dirname(destination), { recursive: true });

  if (/\.(html|xml)$/i.test(file)) {
    const content = readFileSync(source, 'utf8').replace(legacyOrigin, (url, suffix) => {
      const path = suffix.split(/[?#]/, 1)[0] || '/';
      return assetPaths.has(path) ? `https://${primary}${suffix}` : url;
    });
    writeFileSync(destination, content, { flag: 'wx' });
  } else if (file === 'js/publication.js') {
    const sourceJs = readFileSync(source, 'utf8');
    const anchorAssignment = 'anchor.href = link.url;';
    if (sourceJs.split(anchorAssignment).length !== 2) {
      throw new Error('The publication renderer has changed. Review its legacy attachment links before deployment.');
    }
    const rewritten = sourceJs.replace(anchorAssignment, [
      'const candidate = new URL(link.url, window.location.origin);',
      '          const isLegacyAsset = candidate.hostname === "longaspire.github.io" &&',
      `            new Set(${JSON.stringify([...assetPaths].filter(path => path.startsWith('/publication/') || path.startsWith('/s/')))}).has(candidate.pathname);`,
      '          anchor.href = isLegacyAsset ? candidate.pathname + candidate.search + candidate.hash : link.url;',
    ].join('\n'));
    writeFileSync(destination, rewritten, { flag: 'wx' });
  } else {
    copyFileSync(source, destination);
  }
}

console.log(`Staged ${assets.length} public files for ${primary} in ${output}`);
