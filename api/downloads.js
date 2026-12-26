const releases = 'https://github.com/Zhong0118/sandglass/releases';
const latest = releases + '/latest';
const installers = { dmg: 'aarch64.dmg', intel: 'x86_64.dmg', exe: 'x64-setup.exe' };

// 只查响应头。固定地址每次重新解析正式版，不保存 GitHub 临时签名地址。
async function asset(version, suffix, signal) {
  const url = `${releases}/download/v${version}/Sandglass_${version}_${suffix}`;
  const response = await fetch(url, { method: 'HEAD', signal });
  if (response.status === 404) return null;
  if (!response.ok || !(Number(response.headers.get('content-length')) > 0) ||
      !response.headers.get('content-disposition')?.startsWith('attachment;')) {
    throw Error('Installer unavailable');
  }
  return url;
}

export default async function downloads(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).end();
  }
  const { file } = req.query;
  if (file !== undefined && (typeof file !== 'string' || !Object.hasOwn(installers, file))) return res.status(400).end();

  try {
    const signal = AbortSignal.timeout(5000);
    const response = await fetch(latest, { method: 'HEAD', redirect: 'manual', signal });
    const location = response.headers.get('location');
    const version = location?.match(/\/tag\/v(\d+\.\d+\.\d+)$/)?.[1];
    if (response.status !== 302 || !version || location !== releases + '/tag/v' + version) {
      throw Error('No stable release');
    }
    if (file) return res.redirect(302, await asset(version, installers[file], signal) ?? latest);

    // 仅首页按钮状态短暂缓存，某个平台缺包或超时不影响另一个平台。
    const available = Object.fromEntries(await Promise.all(Object.entries(installers).map(async ([key, suffix]) =>
      [key, await asset(version, suffix, signal).then(Boolean, () => null)])));
    if (!Object.values(available).includes(null)) {
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60');
    }
    return res.json(available);
  } catch {
    if (file) return res.redirect(302, latest);
    return res.status(503).end();
  }
}
