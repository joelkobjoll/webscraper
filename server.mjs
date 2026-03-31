#!/usr/bin/env node

import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

function absUrl(url) {
  try {
    return new URL(url, 'https://duckduckgo.com').href;
  } catch {
    return url;
  }
}

function stripHtml(input) {
  return input
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function extractResults(html) {
  const results = [];
  const blocks = html.split(/<div class="result results_links results_links_deep web-result\s*"/i).slice(1);

  for (const block of blocks) {
    const titleMatch = block.match(/<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!titleMatch) continue;

    const url = absUrl(titleMatch[1]);
    const title = stripHtml(titleMatch[2]);
    const snippetMatch = block.match(/<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/i) || block.match(/<div[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/div>/i);
    const snippet = snippetMatch ? stripHtml(snippetMatch[1]) : '';

    results.push({ title, url, snippet });
    if (results.length >= 10) break;
  }

  return results;
}

function extractPageData(html, url) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const metaDescMatch = html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["'][^>]*>/i)
    || html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["'][^>]*>/i);
  const canonicalMatch = html.match(/<link[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)["'][^>]*>/i);
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);

  const text = stripHtml(html).slice(0, 2000);

  return {
    sourceUrl: url,
    canonicalUrl: canonicalMatch ? canonicalMatch[1] : url,
    title: titleMatch ? stripHtml(titleMatch[1]) : '',
    h1: h1Match ? stripHtml(h1Match[1]) : '',
    description: metaDescMatch ? stripHtml(metaDescMatch[1]) : '',
    textPreview: text,
  };
}

async function fetchText(url, opts = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error('timeout')), opts.timeoutMs ?? 15000);
  try {
    const res = await fetch(url, {
      headers: {
        'user-agent': 'Mozilla/5.0 (compatible; OpenClawBot/1.0; +https://openclaw.ai)',
        'accept-language': 'en-US,en;q=0.9',
      },
      signal: controller.signal,
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text, finalUrl: res.url };
  } finally {
    clearTimeout(timeout);
  }
}

async function search(query) {
  const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const searchRes = await fetchText(searchUrl, { timeoutMs: 20000 });
  if (!searchRes.ok) {
    throw new Error(`Search fetch failed: HTTP ${searchRes.status}`);
  }

  const results = extractResults(searchRes.text);
  const sources = [];

  for (const r of results) {
    try {
      const page = await fetchText(r.url, { timeoutMs: 15000 });
      if (!page.ok) {
        sources.push({ ...r, fetchStatus: page.status, error: `HTTP ${page.status}` });
        continue;
      }
      sources.push({ ...r, fetchStatus: page.status, ...extractPageData(page.text, page.finalUrl || r.url) });
      await delay(300);
    } catch (err) {
      sources.push({ ...r, error: String(err?.message || err) });
    }
  }

  return { query, searchUrl, results, sources };
}

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendText(res, statusCode, text) {
  res.writeHead(statusCode, { 'content-type': 'text/plain; charset=utf-8' });
  res.end(text);
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && reqUrl.pathname === '/health') {
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' && reqUrl.pathname === '/') {
      return sendJson(res, 200, {
        name: 'search-fetcher-api',
        endpoints: {
          health: '/health',
          search: '/search?q=...',
        },
      });
    }

    if (req.method === 'GET' && reqUrl.pathname === '/search') {
      const query = reqUrl.searchParams.get('q')?.trim();
      if (!query) return sendJson(res, 400, { error: 'Missing q parameter' });
      const data = await search(query);
      return sendJson(res, 200, data);
    }

    return sendText(res, 404, 'Not found');
  } catch (err) {
    return sendJson(res, 500, { error: String(err?.message || err) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`search-fetcher-api listening on http://${HOST}:${PORT}`);
});
