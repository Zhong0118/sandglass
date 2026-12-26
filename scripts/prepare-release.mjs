// 两端只负责签名，由同一任务检查资产与版本并生成静态更新清单。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const read = path => readFileSync(path, 'utf8');
const { version } = JSON.parse(read('package.json'));
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.equal(process.env.GITHUB_REF_NAME, 'v' + version);
assert.equal(JSON.parse(read('src-tauri/tauri.conf.json')).version, version);
assert.equal(process.env.GITHUB_REPOSITORY, 'Zhong0118/sandglass');

const mac = arch => `Sandglass_${arch}.app.tar.gz`;
const dmg = arch => `Sandglass_${version}_${arch}.dmg`;
const win = `Sandglass_${version}_x64-setup.exe`;
const installers = ['aarch64', 'x86_64'].flatMap(arch => [dmg(arch), mac(arch), mac(arch) + '.sig']);
assert.deepEqual(readdirSync('packages').sort(), [...installers, win, win + '.sig'].sort());

function target(name) {
  const signature = read('packages/' + name + '.sig').trim();
  const comment = Buffer.from(signature, 'base64').toString('utf8').split(/\r?\n/)[2];
  assert.ok(comment?.startsWith('trusted comment: ') && comment.split(/\s/).includes('version:' + version),
    'Missing or mismatched signed version for ' + name);
  return { signature, url: `https://github.com/${process.env.GITHUB_REPOSITORY}/releases/download/v${version}/${name}` };
}

const silicon = target(mac('aarch64'));
const intel = target(mac('x86_64'));
assert.notEqual(silicon.signature, intel.signature, 'Mac packages must be signed separately');
const windows = target(win);
const notes = read('CHANGELOG.md').split(/^## /m).find(section => section.startsWith('[' + version + '] '))?.split('\n').slice(1).join('\n').trim();
assert.ok(notes, 'Missing release notes');
writeFileSync('packages/latest.json', JSON.stringify({
  version, notes, pub_date: new Date().toISOString(),
  platforms: {
    'darwin-aarch64': silicon, 'darwin-aarch64-app': silicon,
    'darwin-x86_64': intel, 'darwin-x86_64-app': intel,
    'windows-x86_64': windows, 'windows-x86_64-nsis': windows,
  },
}, null, 2) + '\n');
writeFileSync('notes.md', `${notes}

---

### 安装与更新

- **Windows x64** 下载 \`${win}\`，按当前用户安装。Windows 11 和 Windows 10 22H2（兼容测试）共用此包，需要 WebView2。安装器未做 Windows 发布者签名，系统可能提示未知发布者。
- **Mac · Apple Silicon（M 系列）** 下载 \`${dmg('aarch64')}\`。
- **Mac · Intel** 下载 \`${dmg('x86_64')}\`。
- 两种 Mac 均需 macOS 12 或更高版本。打开 DMG，把流沙拖进「应用程序」。安装包未经过 Apple 公证，详见[首次安装指南](https://github.com/Zhong0118/sandglass/blob/v${version}/docs/macos-installation.md)。
- 两端的应用内更新均会验证签名。早期 Windows 测试版建议先导出备份，再安装正式版。手动留存的交付副本需单独备份。
`);
