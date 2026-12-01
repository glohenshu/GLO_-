// ============================================================
// 入口の鍵（Vercel Routing Middleware）
//
// 画面・API・JavaScript・CSS のどれも、ログインしていないと返さない。
// 通すのはログイン画面と、ログインに要るものだけ。
//
//   ページ … ログイン画面へ移す
//   API    … 401 を返す
//
// 続けて通すときは @vercel/functions の next() と同じく、
// `x-middleware-next: 1` を付けた空のレスポンスを返す
// （next() の中身がこれだけなので、パッケージは入れていない）。
// ============================================================

import { readSession, hasLookupKey, LOOKUP_KEY_HEADER } from './api/_lib/session.js';

export const config = {
  runtime: 'nodejs',
};

// ログインしていなくても開けるもの
const PUBLIC_PATHS = new Set([
  '/login.html',
  '/login.js',
  '/style.css',
  '/api/login',
  '/api/config',
]);

// 合言葉（X-Lookup-Key）でも開けるもの。画面やほかのAPIは開けない
const KEY_PATHS = new Set([
  '/api/lookup',
  '/api/latest-products',
]);

export default function middleware(request) {
  const url = new URL(request.url);

  // 出版実績の新着通知GASからの呼び出しは、この2つに限って合言葉で通す（session.js の hasLookupKey）
  const byKey = KEY_PATHS.has(url.pathname) && hasLookupKey(request.headers.get(LOOKUP_KEY_HEADER));

  if (PUBLIC_PATHS.has(url.pathname) || byKey || readSession(request.headers.get('cookie'))) {
    return new Response(null, { headers: { 'x-middleware-next': '1' } });
  }

  if (url.pathname.startsWith('/api/')) {
    return new Response(JSON.stringify({ error: 'ログインしてください' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  return new Response(null, {
    status: 302,
    headers: { Location: '/login.html', 'Cache-Control': 'no-store' },
  });
}
