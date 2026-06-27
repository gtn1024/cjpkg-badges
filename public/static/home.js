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

function badgeUrl(name, metric) {
  return new URL('/badge/' + encodeURIComponent(name) + '/' + metric, location.origin).toString();
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function renderSnippets(url, name) {
  document.getElementById('markdown-code').textContent = '![' + name + ' ' + activeMetric + '](' + url + ')';
  document.getElementById('html-code').textContent = '<img src="' + url + '" alt="' + name + ' ' + activeMetric + ' badge">';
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
