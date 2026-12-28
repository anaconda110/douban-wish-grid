const assert = require('assert/strict');
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const buildScript = path.join(root, 'scripts', 'build.mjs');
const releaseScript = path.join(root, 'scripts', 'check-release-version.mjs');
const sourcePath = path.join(root, 'src', 'douban-wish-grid.user.js');
const distUserscript = path.join(root, 'dist', 'douban-wish-grid.user.js');
const distManifest = path.join(root, 'dist', 'douban-wish-grid-extension', 'manifest.json');

function runBuild(env = {}) {
  const merged = { ...process.env, ...env };
  for (const key of ['LOCAL_SEARCH_URL', 'LOCAL_SEARCH_LABEL']) {
    if (!(key in env)) delete merged[key];
  }
  execFileSync(process.execPath, [buildScript], {
    cwd: root,
    env: merged,
    encoding: 'utf8'
  });
}

function cleanReleaseEnv() {
  const env = { ...process.env };
  delete env.GITHUB_REF_NAME;
  return env;
}

function runReleaseCheck(tag) {
  return spawnSync(process.execPath, [releaseScript, tag], {
    cwd: root,
    encoding: 'utf8',
    env: cleanReleaseEnv()
  });
}

// 源码保持干净：样式只在构建时从 src/styles.css 注入。
const rawSource = fs.readFileSync(sourcePath, 'utf8');
assert.ok(rawSource.includes("'__DW_WISH_GRID_STYLES__'"), '源码应保留样式占位符');
assert.ok(!rawSource.includes('body.dw-wish-grid-mode #wrapper'), '源码不应再内联 CSS');

// 构建注入：LOCAL_SEARCH_URL / LOCAL_SEARCH_LABEL、样式与版本号同步。
try {
  runBuild({
    LOCAL_SEARCH_URL: 'http://192.168.1.10:5678/search?box=',
    LOCAL_SEARCH_LABEL: '测试小雅'
  });
  const injected = fs.readFileSync(distUserscript, 'utf8');
  const versionPattern = new RegExp(`^// @version\\s+${packageJson.version.replace(/\./g, '\\.')}$`, 'm');
  assert.match(injected, versionPattern, '构建应把 package.json 版本写入 @version');
  assert.ok(!injected.includes('__DW_WISH_GRID_STYLES__'), '构建应替换样式占位符');
  assert.ok(injected.includes('#dw-wish-grid-toolbar .dw-toolbar-status'), '构建应注入 src/styles.css');
  assert.ok(injected.includes('@media (max-width: 340px)'), '构建应注入完整样式');
  assert.ok(injected.includes("id: 'local'"), '构建应注入本地搜索渠道');
  assert.ok(injected.includes('"测试小雅"'), '构建应注入本地渠道名称');
  assert.ok(
    injected.includes('"http://192.168.1.10:5678/search?box={q}"'),
    '构建应把 {q} 占位符补到 URL 末尾'
  );

  const manifest = JSON.parse(fs.readFileSync(distManifest, 'utf8'));
  assert.equal(manifest.version, packageJson.version, '扩展清单版本应与 package.json 一致');
  assert.deepEqual(manifest.content_scripts[0].matches, [
    'https://movie.douban.com/subject/*',
    'https://movie.douban.com/people/*/wish*',
    'https://movie.douban.com/people/*/do*',
    'https://movie.douban.com/people/*/collect*',
    'https://movie.douban.com/mine*'
  ]);
} finally {
  runBuild();
}

const cleanBuild = fs.readFileSync(distUserscript, 'utf8');
assert.ok(!cleanBuild.includes("id: 'local'"), '未设置 LOCAL_SEARCH_URL 时不应注入本地渠道');
assert.ok(!cleanBuild.includes('__DW_WISH_GRID_STYLES__'), '清理构建也应注入样式');

// 发布版本校验：tag 与 package.json 一致且 CHANGELOG 含对应小节。
const okResult = runReleaseCheck(`v${packageJson.version}`);
assert.equal(okResult.status, 0, okResult.stderr);
assert.match(okResult.stdout, new RegExp(`Release version OK: v${packageJson.version.replace(/\./g, '\\.')}`));

const mismatchResult = runReleaseCheck('v0.0.1');
assert.notEqual(mismatchResult.status, 0, 'tag 不一致时应失败');
assert.match(mismatchResult.stderr, /不一致/);

// 用临时项目验证 CHANGELOG 缺少小节时会失败。
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-release-check-'));
try {
  fs.mkdirSync(path.join(tempRoot, 'scripts'));
  fs.copyFileSync(releaseScript, path.join(tempRoot, 'scripts', 'check-release-version.mjs'));
  fs.writeFileSync(
    path.join(tempRoot, 'package.json'),
    JSON.stringify({ name: 'temp', version: '9.9.9' }),
    'utf8'
  );
  const tempScript = path.join(tempRoot, 'scripts', 'check-release-version.mjs');
  fs.writeFileSync(
    path.join(tempRoot, 'CHANGELOG.md'),
    '# Changelog\n\n## [1.0.0]\n',
    'utf8'
  );
  const missing = spawnSync(process.execPath, [tempScript, 'v9.9.9'], {
    cwd: tempRoot,
    encoding: 'utf8',
    env: cleanReleaseEnv()
  });
  assert.notEqual(missing.status, 0, 'CHANGELOG 缺少版本小节时应失败');
  assert.match(missing.stderr, /缺少 ## \[9\.9\.9\] 小节/);

  fs.appendFileSync(path.join(tempRoot, 'CHANGELOG.md'), '\n## [9.9.9] - 2026-12-28\n', 'utf8');
  const present = spawnSync(process.execPath, [tempScript, 'v9.9.9'], {
    cwd: tempRoot,
    encoding: 'utf8',
    env: cleanReleaseEnv()
  });
  assert.equal(present.status, 0, present.stderr);
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}

console.log(JSON.stringify({
  ok: true,
  version: packageJson.version,
  styleInjection: true,
  localSearchInjection: true,
  releaseCheck: true
}, null, 2));
