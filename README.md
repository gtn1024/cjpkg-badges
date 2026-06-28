# cjpkg-badges

仓颉中心仓包的 SVG badge 服务，基于 Hono 和 Cloudflare Workers。

## 开发

```bash
pnpm install
pnpm dev
```

## Badge

```txt
/badge/:name/version
/badge/:name/downloads
/badge/:name/license
/badge/:name/cangjie
/badge/:name/size
```

兼容短路径：

```txt
/version/:name
/downloads/:name
/license/:name
/cangjie/:name
/size/:name
```

示例：

```markdown
[![redis version](https://badge.awesomecangjie.com/badge/redis/version)](https://pkg.cangjie-lang.cn/package/redis)
```

## 缓存

正常响应使用 2 小时边缘缓存：

```http
Cache-Control: public, max-age=7200, stale-while-revalidate=86400
CDN-Cache-Control: public, max-age=7200, stale-while-revalidate=86400
```

包不存在或上游错误使用短缓存，避免穿透上游。
