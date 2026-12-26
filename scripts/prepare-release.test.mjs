// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

it('两种 Mac 各取匹配的更新包与签名，Windows 只取 NSIS', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'sandglass-release-'));
  const repo = 'Zhong0118/sandglass';
  const base = 'https://github.com/' + repo + '/releases/download/v4.1.2/';
  const mac = arch => `Sandglass_${arch}.app.tar.gz`;
  const win = 'Sandglass_4.1.2_x64-setup.exe';
  const write = (file, value) => writeFileSync(join(cwd, file), value);
  const signature = name => Buffer.from(`fixture\n${name}\ntrusted comment: version:4.1.2\n`).toString('base64');
  try {
    mkdirSync(join(cwd, 'src-tauri'));
    mkdirSync(join(cwd, 'packages'));
    for (const file of ['package.json', 'src-tauri/tauri.conf.json']) write(file, '{"version":"4.1.2"}');
    write('CHANGELOG.md', '## [4.1.2] - 2026-12-26\n\n测试更新');
    for (const name of [mac('aarch64'), mac('x86_64'), win]) {
      write('packages/' + name, name);
      write('packages/' + name + '.sig', signature(name));
    }
    write('packages/Sandglass_4.1.2_aarch64.dmg', 'dmg');
    write('packages/Sandglass_4.1.2_x86_64.dmg', 'dmg');
    execFileSync(process.execPath, [resolve('scripts/prepare-release.mjs')], {
      cwd, env: { ...process.env, GITHUB_REF_NAME: 'v4.1.2', GITHUB_REPOSITORY: repo },
    });
    const { platforms } = JSON.parse(readFileSync(join(cwd, 'packages/latest.json'), 'utf8'));
    for (const arch of ['aarch64', 'x86_64']) {
      for (const suffix of ['', '-app']) {
        expect(platforms['darwin-' + arch + suffix]).toEqual({ url: base + mac(arch), signature: signature(mac(arch)) });
      }
    }
    for (const suffix of ['', '-nsis']) {
      expect(platforms['windows-x86_64' + suffix]).toEqual({ url: base + win, signature: signature(win) });
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
