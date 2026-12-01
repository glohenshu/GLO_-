// 1作品ぶんの自動取得（中身は _lib/lookup.js）
//   POST { title: 書籍タイトル（H列）, url: 出版実績URL（N列。空でもよい）,
//          subtitle: サブタイトル（I列）, releaseDate: 刊行日（G列） }

//   人は Google ログインのCookieで、GAS（出版実績の新着通知）は X-Lookup-Key の合言葉で呼ぶ

import { readSession, hasLookupKey, LOOKUP_KEY_HEADER } from './_lib/session.js';
import { lookupBook } from './_lib/lookup.js';

export default async function handler(req, res) {
  // middleware.js でも止めているが、設定ミスで素通りしたときのためにここでも確かめる
  if (!readSession(req.headers.cookie) && !hasLookupKey(req.headers[LOOKUP_KEY_HEADER])) {
    res.status(401).json({ error: 'ログインしてください' });
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST で呼んでください' });
    return;
  }

  const body = req.body || {};
  res.status(200).json(
    await lookupBook({
      title: body.title,
      url: body.url,
      subtitle: body.subtitle,
      releaseDate: body.releaseDate,
    })
  );
}
