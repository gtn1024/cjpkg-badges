import { Hono } from 'hono'
import { cors } from 'hono/cors'
import type { Context, Next } from 'hono'

const CJPkgApi = 'https://pkg.cangjie-lang.cn/v1/artifact'
const SuccessCache = 'public, max-age=7200, stale-while-revalidate=86400'
const ShortCache = 'public, max-age=300, stale-while-revalidate=3600'
const PopularCache = 'public, max-age=30, stale-while-revalidate=300'
const NoStore = 'no-store'
const AnalyticsSqlApi = 'https://api.cloudflare.com/client/v4/accounts'
const PopularWindow = "INTERVAL '7' DAY"
const PopularLimit = 10

type CJPkgSearchResponse = {
  code: number
  msg: string
  data: {
    results: CJPkgSearchResult[]
    totalRecords: number
    totalPages: number
  } | null
}

type CJPkgSearchResult = {
  group: string | null
  name: string
  description: string | null
  homepage: string | null
  documentation: string | null
  repository: string | null
  license: string | null
  created: number | null
  modified: number | null
  versionCount: number | null
  latestVersion: string | null
  downloadCount: number | null
  latestDownloadedCount: number | null
  publisher: Publisher | null
}

type CJPkgMetadataResponse = {
  code: number
  msg: string
  data: CJPkgMetadata | null
}

type CJPkgMetadata = {
  group: string | null
  name: string
  version: string | null
  description: string | null
  homepage: string | null
  documentation: string | null
  repository: string | null
  license: string[] | null
  versionCount: number | null
  created: number | null
  modified: number | null
  size: number | null
  publisher: Publisher | null
  index: {
    cjcVersion?: string | null
    dependencies?: unknown[] | null
    yanked?: boolean | null
  } | null
}

type Publisher = {
  username: string | null
  nickname: string | null
  avatar: string | null
}

type PackageInfo = {
  group: string
  name: string
  description: string | null
  latestVersion: string | null
  downloads: number | null
  latestDownloads: number | null
  license: string | null
  cangjieVersion: string | null
  size: number | null
  sizeLabel: string | null
  versionCount: number | null
  publisher: string | null
  repository: string | null
  homepage: string | null
  documentation: string | null
  modified: number | null
  yanked: boolean | null
}

type BadgeMetric = 'version' | 'downloads' | 'license' | 'cangjie' | 'size'

type Env = {
  ASSETS: Fetcher
  BADGE_ANALYTICS: AnalyticsEngineDataset
  ACCOUNT_ID?: string
  ANALYTICS_TOKEN?: string
}

type PopularBadge = { name: string; views: number }

const app = new Hono<{ Bindings: Env }>()

function serveHome(c: Context<{ Bindings: Env }>) {
  return c.env.ASSETS.fetch(new Request(new URL('/home.html', c.req.url)))
}

app.use('/badge/*', trackBadgeView)
app.use('/version/*', trackBadgeView)
app.use('/downloads/*', trackBadgeView)
app.use('/license/*', trackBadgeView)
app.use('/cangjie/*', trackBadgeView)
app.use('/size/*', trackBadgeView)

app.use('/api/*', edgeCache)
app.use('/badge/*', edgeCache)
app.use('/version/*', edgeCache)
app.use('/downloads/*', edgeCache)
app.use('/license/*', edgeCache)
app.use('/cangjie/*', edgeCache)
app.use('/size/*', edgeCache)
app.use('/api/*', cors())
app.use('/badge/*', cors())
app.use('/version/*', cors())
app.use('/downloads/*', cors())
app.use('/license/*', cors())
app.use('/cangjie/*', cors())
app.use('/size/*', cors())

app.get('/', (c) => serveHome(c))
app.get('/package/:name', (c) => serveHome(c))

app.get('/api/package/:name', async (c) => {
  const name = normalizePackageName(c.req.param('name'))
  if (!name) {
    return c.json({ error: 'invalid package name' }, 400, cacheHeaders(NoStore))
  }

  const result = await getPackageInfo(name)
  if (!result.ok) {
    return c.json({ error: result.error }, result.status, cacheHeaders(cacheForStatus(result.status)))
  }

  return c.json(result.data, 200, cacheHeaders(SuccessCache))
})

app.get('/api/search', async (c) => {
  const query = normalizePackageName(c.req.query('q') ?? '')
  if (!query) {
    return c.json({ results: [] }, 200, cacheHeaders(NoStore))
  }

  const { name: moduleName } = parsePackageName(query)
  const response = await fetchSearch(moduleName, 10)
  if (response.code !== 200 || !response.data) {
    return c.json({ error: response.msg || 'upstream error' }, 502, cacheHeaders(ShortCache))
  }

  return c.json({ results: response.data.results.map(toSearchSuggestion) }, 200, cacheHeaders(SuccessCache))
})

app.get('/api/popular', async (c) => {
  const result = await fetchPopularBadges(c.env)
  if (!result.ok) {
    return c.json({ error: result.error, results: [] }, result.status, cacheHeaders(ShortCache))
  }

  return c.json({ results: result.data, window: '7d' }, 200, cacheHeaders(PopularCache))
})

app.get('/badge/:name/:metric', async (c) => {
  return renderPackageBadge(c, c.req.param('name'), c.req.param('metric'))
})

app.get('/version/:name', async (c) => renderPackageBadge(c, c.req.param('name'), 'version'))
app.get('/downloads/:name', async (c) => renderPackageBadge(c, c.req.param('name'), 'downloads'))
app.get('/license/:name', async (c) => renderPackageBadge(c, c.req.param('name'), 'license'))
app.get('/cangjie/:name', async (c) => renderPackageBadge(c, c.req.param('name'), 'cangjie'))
app.get('/size/:name', async (c) => renderPackageBadge(c, c.req.param('name'), 'size'))

app.notFound((c) => {
  if (c.req.path.endsWith('.svg') || c.req.path.startsWith('/badge/')) {
    return svgResponse(c, makeBadge('cjpkg', 'not found', '#9ca3af'), 404, ShortCache)
  }

  return c.text('not found', 404)
})

async function edgeCache(c: Context, next: Next) {
  if (c.req.method !== 'GET') {
    return next()
  }

  const cache = getDefaultCache()
  const cacheKey = new Request(c.req.url, { method: 'GET' })
  const cached = await cache.match(cacheKey)
  if (cached) {
    return cached
  }

  await next()

  const cacheControl = c.res.headers.get('Cache-Control')
  if (cacheControl && !cacheControl.includes('no-store')) {
    c.executionCtx.waitUntil(cache.put(cacheKey, c.res.clone()))
  }
}

function getDefaultCache() {
  return (caches as CacheStorage & { default: Cache }).default
}

async function trackBadgeView(c: Context<{ Bindings: Env }>, next: Next) {
  const { name, metric } = parseBadgePath(c.req.path)
  const normalized = name ? normalizePackageName(name) : ''
  if (normalized && metric && c.env.BADGE_ANALYTICS) {
    try {
      c.env.BADGE_ANALYTICS.writeDataPoint({
        blobs: [normalized, metric],
        indexes: [normalized],
      })
    } catch {
      // 埋点失败不影响主请求
    }
  }
  await next()
}

function parseBadgePath(path: string): { name: string | null; metric: BadgeMetric | null } {
  const segments = path.split('/').filter(Boolean)
  if (segments.length < 2) return { name: null, metric: null }

  const [prefix, ...rest] = segments
  if (prefix === 'badge') {
    return { name: rest[0] ?? null, metric: normalizeMetric(rest[1] ?? '') }
  }

  if (prefix === 'version' || prefix === 'downloads' || prefix === 'license' || prefix === 'cangjie' || prefix === 'size') {
    return { name: rest[0] ?? null, metric: prefix }
  }

  return { name: null, metric: null }
}

async function renderPackageBadge(c: Context, rawName: string, rawMetric: string) {
  const name = normalizePackageName(rawName)
  const metric = normalizeMetric(rawMetric)

  if (!name || !metric) {
    return svgResponse(c, makeBadge('cjpkg', 'bad request', '#ef4444'), 400, NoStore)
  }

  const result = await getPackageInfo(name)
  if (!result.ok) {
    return svgResponse(
      c,
      makeBadge('cjpkg', result.status === 404 ? 'not found' : 'unavailable', '#9ca3af'),
      result.status,
      cacheForStatus(result.status),
    )
  }

  const badge = badgeForMetric(result.data, metric)
  return svgResponse(c, badge, 200, SuccessCache)
}

async function getPackageInfo(name: string): Promise<
  | { ok: true; data: PackageInfo }
  | { ok: false; status: 404 | 502; error: string }
> {
  const { group, name: moduleName } = parsePackageName(name)
  try {
    const [search, metadata] = await Promise.all([fetchSearch(moduleName, 1), fetchMetadata(group, moduleName)])

    const searchResult = search.data?.results.find((item) => matchesPackage(item, group, moduleName)) ?? null
    if (metadata.code === 600009 || (!metadata.data && !searchResult)) {
      return { ok: false, status: 404, error: 'package not found' }
    }

    if (metadata.code !== 200 || !metadata.data) {
      return { ok: false, status: 502, error: metadata.msg || 'upstream error' }
    }

    return { ok: true, data: mergePackageInfo(metadata.data, searchResult) }
  } catch {
    return { ok: false, status: 502, error: 'upstream unavailable' }
  }
}

async function fetchSearch(name: string, pageSize: number) {
  const url = new URL(`${CJPkgApi}/searchPackages`)
  url.searchParams.set('pageNum', '1')
  url.searchParams.set('pageSize', String(pageSize))
  url.searchParams.set('orderField', '5')
  url.searchParams.set('name', name)

  return fetchJson<CJPkgSearchResponse>(url)
}

async function fetchMetadata(group: string, moduleName: string) {
  const url = new URL(`${CJPkgApi}/getPackageMetadata`)
  url.searchParams.set('group', group)
  url.searchParams.set('moduleName', moduleName)

  return fetchJson<CJPkgMetadataResponse>(url)
}

async function fetchJson<T>(url: URL): Promise<T> {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    cf: { cacheTtl: 7200, cacheEverything: true },
  })

  if (!response.ok) {
    throw new Error(`Upstream returned ${response.status}`)
  }

  return response.json<T>()
}

async function fetchPopularBadges(env: Env): Promise<
  | { ok: true; data: PopularBadge[] }
  | { ok: false; status: 502; error: string }
> {
  if (!env.ACCOUNT_ID || !env.ANALYTICS_TOKEN) {
    return { ok: false, status: 502, error: 'analytics not configured' }
  }

  const query = `SELECT blob1 AS name, SUM(_sample_interval) AS views FROM cjpkg_badge_views WHERE timestamp > NOW() - ${PopularWindow} GROUP BY blob1 ORDER BY views DESC LIMIT ${PopularLimit}`

  try {
    const response = await fetch(`${AnalyticsSqlApi}/${env.ACCOUNT_ID}/analytics_engine/sql`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.ANALYTICS_TOKEN}` },
      body: query,
    })

    if (!response.ok) {
      return { ok: false, status: 502, error: `analytics query failed: ${response.status}` }
    }

    const json = await response.json<{ data?: Array<{ name: unknown; views: unknown }> }>()
    const data = (json.data ?? [])
      .map((row) => ({ name: String(row.name ?? ''), views: Number(row.views ?? 0) }))
      .filter((row) => row.name.length > 0 && row.views > 0)

    return { ok: true, data }
  } catch {
    return { ok: false, status: 502, error: 'analytics query unavailable' }
  }
}

function mergePackageInfo(metadata: CJPkgMetadata, search: CJPkgSearchResult | null): PackageInfo {
  const size = metadata.size ?? null

  return {
    group: search?.group ?? metadata.group ?? 'default',
    name: metadata.name,
    description: metadata.description ?? search?.description ?? null,
    latestVersion: metadata.version ?? search?.latestVersion ?? null,
    downloads: search?.downloadCount ?? null,
    latestDownloads: search?.latestDownloadedCount ?? null,
    license: metadata.license?.join(', ') ?? search?.license ?? null,
    cangjieVersion: metadata.index?.cjcVersion ?? null,
    size,
    sizeLabel: size === null ? null : formatBytes(size),
    versionCount: metadata.versionCount ?? search?.versionCount ?? null,
    publisher: metadata.publisher?.nickname ?? search?.publisher?.nickname ?? null,
    repository: metadata.repository ?? search?.repository ?? null,
    homepage: metadata.homepage ?? search?.homepage ?? null,
    documentation: metadata.documentation ?? search?.documentation ?? null,
    modified: metadata.modified ?? search?.modified ?? null,
    yanked: metadata.index?.yanked ?? null,
  }
}

function toSearchSuggestion(item: CJPkgSearchResult) {
  const group = item.group && item.group !== 'default' ? item.group : null
  return {
    name: group ? `${group}::${item.name}` : item.name,
    description: item.description,
    latestVersion: item.latestVersion,
    downloads: item.downloadCount,
    license: item.license,
  }
}

function badgeForMetric(info: PackageInfo, metric: BadgeMetric) {
  switch (metric) {
    case 'version':
      return makeBadge('cjpkg', info.latestVersion ?? 'unknown', '#2563eb')
    case 'downloads':
      return makeBadge('downloads', formatCount(info.downloads), '#16a34a')
    case 'license':
      return makeBadge('license', info.license ?? 'unknown', '#7c3aed')
    case 'cangjie':
      return makeBadge('cangjie', info.cangjieVersion ?? 'unknown', '#ea580c')
    case 'size':
      return makeBadge('size', info.sizeLabel ?? 'unknown', '#0891b2')
  }
}

function makeBadge(label: string, message: string, color: string) {
  const labelWidth = textWidth(label)
  const messageWidth = textWidth(message)
  const width = labelWidth + messageWidth

  return `
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" role="img" aria-label="${escapeXml(label)}: ${escapeXml(message)}">
  <title>${escapeXml(label)}: ${escapeXml(message)}</title>
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#fff" stop-opacity=".7"/>
    <stop offset=".1" stop-color="#aaa" stop-opacity=".1"/>
    <stop offset=".9" stop-opacity=".3"/>
    <stop offset="1" stop-opacity=".5"/>
  </linearGradient>
  <clipPath id="r"><rect width="${width}" height="20" rx="3" fill="#fff"/></clipPath>
  <g clip-path="url(#r)">
    <rect width="${labelWidth}" height="20" fill="#555"/>
    <rect x="${labelWidth}" width="${messageWidth}" height="20" fill="${color}"/>
    <rect width="${width}" height="20" fill="url(#s)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
    <text x="${labelWidth / 2}" y="15" fill="#010101" fill-opacity=".3">${escapeXml(label)}</text>
    <text x="${labelWidth / 2}" y="14">${escapeXml(label)}</text>
    <text x="${labelWidth + messageWidth / 2}" y="15" fill="#010101" fill-opacity=".3">${escapeXml(message)}</text>
    <text x="${labelWidth + messageWidth / 2}" y="14">${escapeXml(message)}</text>
  </g>
</svg>`.trim()
}

function svgResponse(
  c: { body: (body: string, status: number, headers: Record<string, string>) => Response },
  svg: string,
  status: number,
  cacheControl: string,
) {
  return c.body(svg, status, {
    'Content-Type': 'image/svg+xml; charset=utf-8',
    ...cacheHeaders(cacheControl),
    Vary: 'Accept-Encoding',
  })
}

function cacheHeaders(cacheControl: string) {
  return {
    'Cache-Control': cacheControl,
    'CDN-Cache-Control': cacheControl,
  }
}

function normalizeMetric(metric: string): BadgeMetric | null {
  if (metric === 'version' || metric === 'downloads' || metric === 'license' || metric === 'cangjie' || metric === 'size') {
    return metric
  }

  return null
}

function normalizePackageName(name: string) {
  const value = name.trim()
  if (!value || value.length > 128) return ''
  return /^[a-zA-Z0-9_.-]+(?:::[a-zA-Z0-9_.-]+)?$/.test(value) ? value : ''
}

function parsePackageName(name: string): { group: string; name: string } {
  const idx = name.indexOf('::')
  if (idx === -1) return { group: 'default', name }
  return { group: name.slice(0, idx), name: name.slice(idx + 2) }
}

function matchesPackage(item: CJPkgSearchResult, group: string, moduleName: string): boolean {
  if (item.name !== moduleName) return false
  if (group === 'default') return item.group === null || item.group === 'default'
  return item.group === group
}

function cacheForStatus(status: number) {
  if (status === 404) return ShortCache
  if (status >= 500) return ShortCache
  return NoStore
}

function textWidth(value: string) {
  return value.length * 7 + 10
}

function formatCount(value: number | null) {
  if (value === null) return 'unknown'
  if (value < 1000) return String(value)
  if (value < 1_000_000) return `${trimNumber(value / 1000)}k`
  return `${trimNumber(value / 1_000_000)}m`
}

function formatBytes(value: number) {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${trimNumber(value / 1024)} KB`
  return `${trimNumber(value / 1024 / 1024)} MB`
}

function trimNumber(value: number) {
  return value.toFixed(value >= 10 ? 0 : 1).replace(/\.0$/, '')
}

function escapeXml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

export default app
