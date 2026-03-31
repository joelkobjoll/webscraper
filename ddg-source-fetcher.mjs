#!/usr/bin/env node

import { setTimeout as delay } from 'node:timers/promises';

const query = process.argv.slice(2).join(' ').trim();

if (!query) {
  console.error('Usage: node ddg-source-fetcher.mjs "search query"');
  process.exit(1);
}

const DDG_HTML_URL = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;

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
  const blocks = html.split(/<div class="result results_links result_links_deep web-result"/i).slice(1);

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

async function main() {
  console.log(`Query: ${query}`);
  console.log(`Search URL: ${DDG_HTML_URL}\n`);

  const searchRes = await fetchText(DDG_HTML_URL, { timeoutMs: 20000 });
  if (!searchRes.ok) {
    console.error(`Search fetch failed: ${searchRes.status}`);
    process.exit(1);
  }

  const results = extractResults(searchRes.text);
  if (!results.length) {
    console.error('No results parsed from DuckDuckGo HTML page.');
    process.exit(2);
  }

  console.log('First-page results:\n');
  results.forEach((r, i) => {
    console.log(`${i + 1}. ${r.title}`);
    console.log(`   ${r.url}`);
    if (r.snippet) console.log(`   ${r.snippet}`);
    console.log('');
  });

  console.log('Fetching source pages...\n');
  const sources = [];
  for (const [i, r] of results.entries()) {
    try {
      const page = await fetchText(r.url, { timeoutMs: 15000 });
      if (!page.ok) {
        sources.push({ ...r, fetchStatus: page.status, error: `HTTP ${page.status}` });
        console.log(`${i + 1}. ${r.url} -> HTTP ${page.status}`);
        continue;
      }
      sources.push({ ...r, fetchStatus: page.status, ...extractPageData(page.text, page.finalUrl || r.url) });
      console.log(`${i + 1}. ${r.url} -> OK`);
      await delay(500);
    } catch (err) {
      sources.push({ ...r, error: String(err?.message || err) });
      console.log(`${i + 1}. ${r.url} -> ERROR ${err?.message || err}`);
    }
  }

  console.log('\nSource data (JSON):\n');
  console.log(JSON.stringify(sources, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
