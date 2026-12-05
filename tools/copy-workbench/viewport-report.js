(() => {
  // Opt-in tool for the isolated sample only. No storage, account reads or network.
  if (!new URLSearchParams(location.search).has('measure') || !window.__COPY_PREVIEW__?.portable) return;
  const style = document.createElement('style');
  style.textContent = `
    #preview-viewport-toggle{position:fixed;inset-block-start:max(8px,env(safe-area-inset-top));inset-inline-start:8px;z-index:10000;min-block-size:44px;padding:8px 12px;border:1px solid var(--border);border-radius:12px;background:var(--card);color:var(--text);font:inherit;font-size:16px}
    #preview-viewport-report{position:fixed;inset-block-start:max(56px,calc(env(safe-area-inset-top) + 52px));inset-inline:8px;z-index:10001;max-block-size:70dvh;overflow:auto;padding:16px;border:1px solid var(--border);border-radius:16px;background:var(--card);color:var(--text);box-shadow:var(--shadow-md);font:16px/1.8 var(--font-sans)}
    #preview-viewport-report[hidden]{display:none}
    #preview-viewport-report h2{font-size:18px;margin:0 0 8px}
    #preview-viewport-report p{margin:8px 0}
    #preview-viewport-report pre{display:block;inline-size:100%;max-block-size:18em;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:16px/1.5 monospace;direction:ltr;text-align:left;color:var(--text);background:var(--card-2);border:1px solid var(--border);padding:8px;user-select:text;-webkit-user-select:text}
    #preview-viewport-report button{min-block-size:44px;padding:8px 12px;font:inherit;color:var(--accent-strong);background:transparent}
  `;
  document.head.append(style);
  const toggle = document.createElement('button');
  toggle.id = 'preview-viewport-toggle'; toggle.type = 'button'; toggle.textContent = 'بررسی فاصلهٔ پایین';
  toggle.setAttribute('aria-expanded', 'false'); toggle.setAttribute('aria-controls', 'preview-viewport-report');
  const panel = document.createElement('section');
  panel.id = 'preview-viewport-report'; panel.hidden = true; panel.setAttribute('aria-label', 'گزارش اندازهٔ صفحه');
  panel.innerHTML = '<h2>گزارش اندازهٔ صفحه</h2><p data-summary></p><p>متن گزارش را کپی کن یا از این بخش عکس بگیر. اطلاعات حساب در این گزارش نیست و چیزی ارسال نمی‌شود.</p><pre tabindex="0" aria-label="متن گزارش اندازهٔ صفحه"></pre><button type="button" data-update>اندازه‌گیری دوباره</button><button type="button" data-close>بستن</button>';
  document.body.append(toggle, panel);
  const rect = node => {
    if (!node) return null;
    const box = node.getBoundingClientRect();
    return Object.fromEntries(['top', 'bottom', 'left', 'right', 'width', 'height'].map(key => [key, Math.round(box[key] * 100) / 100]));
  };
  function measure() {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;inset:0;pointer-events:none;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.append(probe);
    const css = getComputedStyle(probe), fixedCanvas = rect(probe);
    const safeArea = { top: css.paddingTop, right: css.paddingRight, bottom: css.paddingBottom, left: css.paddingLeft };
    const cssHeight = {};
    for (const unit of ['dvh', 'svh', 'lvh']) { probe.style.height = '100' + unit; probe.style.bottom = 'auto'; cssHeight[unit] = probe.getBoundingClientRect().height; }
    probe.remove();
    const root = document.documentElement, shell = document.querySelector('.application-shell');
    const dock = document.querySelector('.floating-access'), controls = document.querySelector('.floating-access-controls');
    const viewport = window.visualViewport, dockStyle = dock ? getComputedStyle(dock) : null;
    const data = {
      build: document.querySelector('meta[name="khaneyar-test-build"]')?.content,
      installed: { iosStandalone: navigator.standalone === true, standalone: matchMedia('(display-mode: standalone)').matches,
        fullscreen: matchMedia('(display-mode: fullscreen)').matches, browser: matchMedia('(display-mode: browser)').matches },
      screen: { width: screen.width, height: screen.height, availableWidth: screen.availWidth, availableHeight: screen.availHeight, pixelRatio: devicePixelRatio },
      window: { innerWidth, innerHeight, outerWidth, outerHeight, scrollX, scrollY },
      document: { width: root.clientWidth, height: root.clientHeight, scrollHeight: root.scrollHeight },
      visualViewport: viewport ? { width: viewport.width, height: viewport.height, top: viewport.offsetTop, left: viewport.offsetLeft, scale: viewport.scale } : null,
      cssViewportHeight: cssHeight, fixedCanvas, safeArea,
      bounds: { html: rect(root), body: rect(document.body), root: rect(document.getElementById('root')), shell: rect(shell), dock: rect(dock), controls: rect(controls) },
      dockStyle: dockStyle ? { position: dockStyle.position, bottom: dockStyle.bottom, paddingBottom: dockStyle.paddingBottom, transform: dockStyle.transform } : null,
      appliedViewport: { height: root.style.getPropertyValue('--app-viewport-height'), top: root.style.getPropertyValue('--app-viewport-top'), bottomGap: root.style.getPropertyValue('--app-viewport-bottom-gap') },
      keyboard: shell?.classList.contains('keyboard-open') === true,
    };
    const end = data.bounds.controls?.bottom;
    data.gaps = end == null ? null : { toWindow: innerHeight - end, toDocument: root.clientHeight - end, toDvh: cssHeight.dvh - end, toLvh: cssHeight.lvh - end, toFixedCanvas: fixedCanvas.bottom - end, toScreen: screen.height - end };
    const installed = Object.values(data.installed).slice(0, 3).some(Boolean);
    panel.querySelector('[data-summary]').textContent = `ساخت: ${data.build} · ${installed ? 'اجرا از آیکون' : 'اجرا در مرورگر'} · ارتفاع صفحه: ${innerHeight} · ارتفاع قاب: ${data.bounds.shell?.height ?? '—'} · فاصله تا انتهای نمای بزرگ: ${data.gaps?.toLvh ?? '—'}`;
    panel.querySelector('pre').textContent = JSON.stringify(data, null, 2);
  }
  toggle.addEventListener('click', () => {
    if (panel.hidden) { measure(); panel.hidden = false; toggle.setAttribute('aria-expanded', 'true'); }
    else { panel.hidden = true; toggle.setAttribute('aria-expanded', 'false'); }
  });
  panel.querySelector('[data-update]').addEventListener('click', measure);
  panel.querySelector('[data-close]').addEventListener('click', () => { panel.hidden = true; toggle.setAttribute('aria-expanded', 'false'); toggle.focus({ preventScroll: true }); });
})();
