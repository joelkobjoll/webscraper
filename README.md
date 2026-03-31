# Search Fetcher API

Fetches first-page DuckDuckGo results for a query and then visits each result page to extract basic source-page data.

## Endpoints

- `GET /health`
- `GET /search?q=...`

## Response

```json
{
  "query": "...",
  "searchUrl": "...",
  "results": [
    { "title": "...", "url": "...", "snippet": "..." }
  ],
  "sources": [
    {
      "title": "...",
      "canonicalUrl": "...",
      "h1": "...",
      "description": "...",
      "textPreview": "..."
    }
  ]
}
```

## Run locally

```bash
bun server.mjs
```

Or via Docker Compose:

```bash
docker compose up -d --build
```

## Notes

This avoids scraping Google directly. If you need Google results, use an approved search API instead.
