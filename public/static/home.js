const form = document.getElementById('badge-form');
const input = document.getElementById('package-name');
const result = document.getElementById('result');
const preview = document.getElementById('preview');
const statusEl = document.getElementById('status');
const metricName = document.getElementById('metric-name');
const facts = document.getElementById('facts');
const metrics = Array.from(document.querySelectorAll('.metric'));
let activeMetric = 'version';

function packageFromPath() {
  const m = window.location.pathname.match(/^\/package\/([^/]+)$/);
  return m ? decodeURIComponent(m[1]) : '';
}

const PKG_SITE = 'https://pkg.cangjie-lang.cn/package/';

function badgeUrl(name, metric) {
  return new URL('/badge/' + encodeURIComponent(name) + '/' + metric, location.origin).toString();
}

function packageSiteUrl(name) {
  return PKG_SITE + encodeURIComponent(name);
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderSnippets(url, name) {
  const alt = name + ' ' + activeMetric;
  const siteUrl = packageSiteUrl(name);
  document.getElementById('markdown-code').textContent = '[![' + alt + '](' + url + ')](' + siteUrl + ')';
  document.getElementById('html-code').textContent = '<a href="' + siteUrl + '"><img src="' + url + '" alt="' + alt + ' badge"></a>';
  document.getElementById('url-code').textContent = url;
}

const FACTS = [
  ['version', 'latestVersion'],
  ['downloads', 'downloads'],
  ['license', 'license'],
  ['cangjie', 'cangjieVersion'],
  ['size', 'sizeLabel'],
  ['publisher', 'publisher'],
];

function renderFacts(data) {
  facts.innerHTML = FACTS.map(([k, key]) => {
    const v = data[key];
    const miss = v == null || v === '';
    return '<div class="row"><span class="k">' + k + '</span><span class="v' + (miss ? ' miss' : '') + '">' + esc(miss ? '—' : v) + '</span></div>';
  }).join('');
}

async function loadPackage(name) {
  const normalized = name.trim();
  if (!normalized) return;
  result.hidden = false;
  statusEl.textContent = 'fetching...';
  const url = badgeUrl(normalized, activeMetric);
  preview.innerHTML = '<img src="' + url + '" alt="' + esc(normalized) + ' ' + activeMetric + ' badge">';
  renderSnippets(url, normalized);

  try {
    const res = await fetch('/api/package/' + encodeURIComponent(normalized));
    if (!res.ok) throw new Error('not found');
    const data = await res.json();
    statusEl.textContent = 'ok';
    renderFacts(data);
    history.replaceState(null, '', '/package/' + encodeURIComponent(normalized));
  } catch {
    statusEl.textContent = 'package not found or upstream unavailable';
    facts.innerHTML = '';
  }
}

metrics.forEach((btn) => {
  btn.addEventListener('click', () => {
    metrics.forEach((b) => b.classList.remove('is-active'));
    btn.classList.add('is-active');
    activeMetric = btn.dataset.metric;
    metricName.textContent = activeMetric;
    if (input.value.trim()) loadPackage(input.value);
  });
});

form.addEventListener('submit', (e) => {
  e.preventDefault();
  loadPackage(input.value);
});

document.querySelectorAll('.copy').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const target = document.getElementById(btn.dataset.target);
    if (!target) return;
    try {
      await navigator.clipboard.writeText(target.textContent);
      btn.textContent = 'copied';
      btn.classList.add('done');
      setTimeout(() => {
        btn.textContent = 'copy';
        btn.classList.remove('done');
      }, 1200);
    } catch {
      btn.textContent = 'failed';
      setTimeout(() => { btn.textContent = 'copy'; }, 1200);
    }
  });
});

const initial = packageFromPath();
if (initial) {
  input.value = initial;
  loadPackage(initial);
}

function formatViews(n) {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'k';
  return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'm';
}

async function loadPopular() {
  const section = document.getElementById('popular');
  const list = document.getElementById('popular-list');
  if (!section || !list) return;

  try {
    const res = await fetch('/api/popular');
    if (!res.ok) return;
    const data = await res.json();
    const items = Array.isArray(data.results) ? data.results : [];
    if (items.length === 0) return;

    list.innerHTML = items.map((item) => {
      const href = '/package/' + encodeURIComponent(item.name);
      return '<li><a class="popular-name" href="' + href + '">' + esc(item.name) + '</a><span class="popular-views">' + formatViews(item.views) + '</span></li>';
    }).join('');

    list.querySelectorAll('.popular-name').forEach((a) => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        const name = decodeURIComponent(a.getAttribute('href').split('/package/')[1]);
        input.value = name;
        loadPackage(name);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    section.hidden = false;
  } catch {
    // 静默失败，保持隐藏
  }
}

loadPopular();
