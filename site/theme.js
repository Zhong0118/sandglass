// 展示站的主题切换：整页配色、所有截图（data-shot）与主视觉一起换，并记住选择
(() => {
  const THEMES = {
    sandglass: { name: '流沙', calm: 'img/calm-sandglass.webp', alt: '流沙主题的首页：点阵沙漏与专注计时', caption: '流沙 · 暖砂纸感、落沙沉降、宋体标题' },
    tide: { name: '潮汐', calm: 'img/calm-tide.webp', alt: '潮汐主题的首页：呼吸水波与专注计时', caption: '潮汐 · 海玻璃青、呼吸水波、圆体' },
    meridian: { name: '星轨', calm: 'img/calm-meridian.webp', alt: '星轨主题的首页：卫星即项目的星图与专注计时', caption: '星轨 · 夜空靛、卫星即项目、等宽刻度' },
  };
  const KEY = 'sandglass.site.motif';

  function swap(img, src) {
    if (img.getAttribute('src') === src) return;
    img.style.opacity = '0';
    const next = new Image();
    next.onload = () => {
      img.src = src;
      img.style.opacity = '1';
    };
    next.src = src;
  }

  function apply(key, persist) {
    const t = THEMES[key] ? key : 'sandglass';
    document.documentElement.dataset.motif = t;
    document.querySelectorAll('.switch button[data-set]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.set === t)));
    document.querySelectorAll('img[data-shot]').forEach((img) => swap(img, `img/shots/${img.dataset.shot}-${t}.webp`));
    const hero = document.getElementById('shot');
    if (hero) {
      swap(hero, THEMES[t].calm);
      hero.alt = THEMES[t].alt;
    }
    const cap = document.getElementById('caption');
    if (cap) cap.textContent = THEMES[t].caption;
    if (persist) {
      try { localStorage.setItem(KEY, t); } catch { /* 隐私模式 */ }
    }
    window.dispatchEvent(new CustomEvent('sandglass:motif', { detail: t }));
  }

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.switch button[data-set]');
    if (btn) apply(btn.dataset.set, true);
  });

  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch { /* 隐私模式 */ }
  apply(saved || 'sandglass', false);

  // 交互短片：进入视口才播放，离开就暂停；减弱动效时只显示首帧
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const videos = document.querySelectorAll('video[data-autoplay]');
  if (!reduce && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      for (const en of entries) {
        const v = en.target;
        if (en.isIntersecting) {
          if (!v.src) v.src = v.dataset.src;
          v.play().catch(() => {});
        } else v.pause();
      }
    }, { threshold: 0.25 });
    videos.forEach((v) => io.observe(v));
  }
})();
