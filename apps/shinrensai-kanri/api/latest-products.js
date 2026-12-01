// 出版実績の新着一覧（出版実績の新着通知GAS用）
//   GET → { items: [{ id, date, link, title }] }  新しい順に100件（2026/12時点で約4か月分）
//
// 出版実績サイトのサーバー（XSERVER）は、Google Apps Script からの読み取りを
// 501 Not Implemented で止める（GASが付けるユーザーエージェントで弾かれる。2026/12/01 確認）。
// GASからは読めないので、このツール（東京のサーバー）が代わりに読んで返す。
//
// 人は Google ログインのCookieで、GAS は X-Lookup-Key の合言葉で呼ぶ（/api/lookup と同じ）

import { readSession, hasLookupKey, LOOKUP_KEY_HEADER } from './_lib/session.js';
import { UA } from './_lib/publication.js';

const PRODUCTS_API =
  'https://www.gentosha-book.com/wp-json/wp/v2/products?per_page=100&orderby=date&order=desc&_fields=id,date,link,title';

// 書名には &#8211; などの文字参照が入ることがある
export function decodeEntities(s) {
  return String(s || '')
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

export default async function handler(req, res) {
  if (!readSession(req.headers.cookie) && !hasLookupKey(req.headers[LOOKUP_KEY_HEADER])) {
    res.status(401).json({ error: 'ログインしてください' });
    return;
  }

  res.setHeader('Cache-Control', 'no-store');

  let r;
  try {
    r = await fetch(PRODUCTS_API, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  } catch (e) {
    res.status(502).json({ error: `出版実績サイトを読めませんでした（${e.message || e}）` });
    return;
  }

  if (!r.ok) {
    res.status(502).json({ error: `出版実績サイトを読めませんでした（HTTP ${r.status}）` });
    return;
  }

  let json;
  try {
    json = await r.json();
  } catch {
    res.status(502).json({ error: '出版実績サイトがJSONではない応答を返しました' });
    return;
  }

  if (!Array.isArray(json) || !json.length) {
    res.status(502).json({ error: '出版実績サイトから書籍が1件も返りませんでした' });
    return;
  }

  res.status(200).json({
    items: json.map((p) => ({
      id: p.id,
      date: String(p.date || ''),
      link: String(p.link || ''),
      title: decodeEntities((p.title && p.title.rendered) || ''),
    })),
  });
}
