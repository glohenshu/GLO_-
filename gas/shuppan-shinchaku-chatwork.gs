// 出版実績の新着を Chatwork に知らせ、夜明けの空いているセルを自動で埋めるGAS
//
// 幻冬舎ルネッサンスの出版実績一覧（https://www.gentosha-book.com/products-list/）に
// 新しい書籍が載ったら、Chatwork のルームに投稿する。
//
// 新着の見分け方：一覧ページと同じ並びを WordPress のAPI（/wp-json/wp/v2/products）が返す。
// 1件ごとに番号（id）が付いているので、前回までに見た番号に無いものを新着とする。
// ページのHTMLは読まない（作りが変わると壊れるため）。
// なお /products-list/feed/ はコメント用のフィードで、書籍は載らない。
//
// 自動転記：新着の書名が「情報入力用」で N列（出版実績URL）が空の行と一致したら、
// 夜明け入力サポートツールの取得処理（/api/lookup）を呼び、空いているセルだけを埋める。
//   - 取得処理はツール（東京のサーバー）のものを使う。GASのサーバーはアメリカにあり、
//     そこから楽天を読むと楽天ブックスの商品が見つからないことがあるため（2026/10/19）
//   - 書くのは N・J・L・M・O・X・Y の7列だけ。入っている値は上書きしない
//   - 行は制作No（C列）で探し、書く直前に見出しとセルの中身を確かめる
//   - 何を埋めたか・何が取れなかったかを、通知と一緒に投稿する
//
// 置き方：夜明けのシートに付ける（「拡張機能」→「Apps Script」に新しいファイルとして貼る）。
//   シートに付けた場合は、付けたシートを読み書きする。【テスト】のコピーに付ければコピーに書く。
//   どのシートにも付けない場合は、本物の夜明け（SHINCHAKU_YOAKE_SHEET_ID）を読み書きする。
//
//   1. スクリプト プロパティに CHATWORK_TOKEN・CHATWORK_ROOM_ID・LOOKUP_KEY を入れる
//   2. testChatworkPost を実行する（ルームに試しの投稿が1件出る。シートには書かない）
//   3. setupShinchaku を1回実行する（今ある書籍を「見た」ことにして、1時間ごとのトリガーを作る）
//
// スクリプト プロパティ（「プロジェクトの設定」→「スクリプト プロパティ」）
//   CHATWORK_TOKEN   … Chatwork の APIトークン。コードには書かない
//   CHATWORK_ROOM_ID … 投稿先のルームID（ルームのURLの #!rid の後ろの数字）
//   LOOKUP_KEY       … 自動転記用の合言葉。Vercel の環境変数 LOOKUP_KEY と同じ値。
//                      無ければ自動転記はせず、通知だけする
//   SEEN_IDS         … 見た書籍の番号。このスクリプトが書く。消すと次回は全件を「見た」ことにし直す
//   FAIL_COUNT       … 続けて読めなかった回数。このスクリプトが書く

const SHINCHAKU_API =
  'https://www.gentosha-book.com/wp-json/wp/v2/products?per_page=50&orderby=date&order=desc&_fields=id,date,link,title';

const SHINCHAKU_YOAKE_SHEET_ID = '1N4WMRx0AzK2e0GYl1M6hKeTUjiMs0qM62IzXC22yj9s';
const SHINCHAKU_YOAKE_SHEET_NAME = '情報入力用';
const SHINCHAKU_TOOL_URL = 'https://glo-shinrensai-kanri.vercel.app/';

// 覚えておく番号の数。1回に見るのは50件なので、それより十分多くする
const SHINCHAKU_SEEN_LIMIT = 300;

// 続けてこの回数読めなかったら、Chatwork に一度だけ知らせる（1時間ごとなので6時間）
const SHINCHAKU_FAIL_ALERT = 6;

// 「情報入力用」の列。0始まり（A=0）。夜明け入力サポートツール（apps/shinrensai-kanri/sheet-logic.js）と同じ並び
const SHINCHAKU_COL = { code: 1, productionNo: 2, releaseDate: 6, title: 7, subtitle: 8, url: 13 };

// 自動で埋める7列。key は /api/lookup の values の名前
const SHINCHAKU_FIELDS = [
  { key: 'url', col: 13, label: '出版実績URL', type: 'string' },
  { key: 'author', col: 9, label: '著者名', type: 'string' },
  { key: 'catchCopy', col: 11, label: 'キャッチ', type: 'string' },
  { key: 'intro', col: 12, label: '内容紹介', type: 'string' },
  { key: 'pages', col: 14, label: '分量', type: 'number' },
  { key: 'amazon', col: 23, label: 'Amazon', type: 'string' },
  { key: 'rakuten', col: 24, label: '楽天', type: 'string' },
];

// 見出しの確認。列が挿入・並べ替えされたら別の列に書いてしまうので、合わなければ何も書かない
const SHINCHAKU_HEADERS = [
  { col: 2, text: '制作No' },
  { col: 6, text: '刊行日' },
  { col: 7, text: '書籍タイトル' },
  { col: 8, text: 'サブタイトル' },
  { col: 9, text: '著者名' },
  { col: 11, text: 'キャッチ' },
  { col: 12, text: '内容紹介' },
  { col: 13, text: '出版実績URL' },
  { col: 14, text: '分量' },
  { col: 23, text: 'Amazon' },
  { col: 24, text: '楽天' },
];


// ============================================================
// はじめに1回だけ実行する
// ============================================================

function setupShinchaku() {
  const props = PropertiesService.getScriptProperties();
  shinchakuSettings_(); // トークンとルームIDが無ければ、ここで止まる

  // 今ある書籍は通知しない。「見た」ことにしておく
  const items = fetchShinchakuItems_();
  props.setProperty('SEEN_IDS', JSON.stringify(items.map((it) => it.id)));
  props.setProperty('FAIL_COUNT', '0');

  // トリガーは1つだけにする（2回実行しても増えないように、古いものを消してから作る）
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'checkShinchaku')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('checkShinchaku').timeBased().everyHours(1).create();

  console.log(
    `準備できました。書き込み先：${yoakeSpreadsheet_().getName()}。` +
    `今ある ${items.length} 件を「見た」ことにし、1時間ごとのトリガーを作りました。最新：${items[0] ? items[0].title : 'なし'}`
  );
}


// ============================================================
// 1時間ごとにトリガーから呼ばれる
// ============================================================

function checkShinchaku() {
  const props = PropertiesService.getScriptProperties();
  const settings = shinchakuSettings_();

  let items;
  try {
    items = fetchShinchakuItems_();
  } catch (e) {
    // 一時的に読めないことはある。何度も続いたときだけ知らせる
    const fails = Number(props.getProperty('FAIL_COUNT') || 0) + 1;
    props.setProperty('FAIL_COUNT', String(fails));
    console.warn(`出版実績を読めませんでした（${fails}回目）：${e.message}`);
    if (fails === SHINCHAKU_FAIL_ALERT) {
      postChatwork_(settings, `[info][title]出版実績の新着を確かめられません[/title]` +
        `${SHINCHAKU_FAIL_ALERT}時間続けて出版実績サイトを読めませんでした。\n最後の理由：${e.message}\n読めるようになれば、届いていない新着もまとめて知らせます。[/info]`);
    }
    return;
  }
  props.setProperty('FAIL_COUNT', '0');

  const seenRaw = props.getProperty('SEEN_IDS');

  // 見た番号が無い（初回・消した）ときは、通知せずに今ある分を「見た」ことにする
  if (!seenRaw) {
    props.setProperty('SEEN_IDS', JSON.stringify(items.map((it) => it.id)));
    console.log('見た番号が無かったので、今ある分を「見た」ことにしました（通知はしません）');
    return;
  }

  const seen = JSON.parse(seenRaw);
  const seenSet = new Set(seen);

  // 古いものから順に知らせる（一覧は新しい順なので逆にする）
  const fresh = items.filter((it) => !seenSet.has(it.id)).reverse();
  if (!fresh.length) {
    console.log('新着なし');
    return;
  }

  postChatwork_(settings, buildShinchakuMessage_(fresh, matchAndFill_(fresh, settings, true)));

  // 投稿できてから「見た」ことにする（投稿に失敗したら次回また知らせる）
  const merged = fresh.map((it) => it.id).concat(seen).slice(0, SHINCHAKU_SEEN_LIMIT);
  props.setProperty('SEEN_IDS', JSON.stringify(merged));
  console.log(`新着 ${fresh.length} 件を知らせました`);
}


// 投稿先が合っているかを確かめる。ルームに試しの投稿が1件出る。シートには書かない
function testChatworkPost() {
  const settings = shinchakuSettings_();
  const sample = fetchShinchakuItems_().slice(0, 1);
  const report = matchAndFill_(sample, settings, false);
  postChatwork_(settings, '（試しの投稿です。最新の1件を新着として表示しています。シートには書いていません）\n' +
    buildShinchakuMessage_(sample, report));
  console.log(`試しの投稿をしました。読み書きするシート：${yoakeSpreadsheet_().getName()}`);
}


// ============================================================
// 出版実績のAPI
// ============================================================

function fetchShinchakuItems_() {
  const res = UrlFetchApp.fetch(SHINCHAKU_API, {
    muteHttpExceptions: true,
    headers: { Accept: 'application/json' },
  });
  const status = res.getResponseCode();
  if (status !== 200) throw new Error(`HTTP ${status}`);

  let json;
  try {
    json = JSON.parse(res.getContentText());
  } catch (e) {
    throw new Error('JSONではない応答が返りました');
  }
  if (!Array.isArray(json) || !json.length) throw new Error('書籍が1件も返りませんでした');

  return json.map((p) => ({
    id: p.id,
    date: String(p.date || ''),
    link: String(p.link || ''),
    title: decodeEntities_(String((p.title && p.title.rendered) || '')),
  }));
}

// 書名には &#8211; などの文字参照が入ることがある
function decodeEntities_(s) {
  return s
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .trim();
}


// ============================================================
// 夜明けのシート
// ============================================================

// シートに付けたスクリプトなら、付けたシート（トリガーから動いたときも同じ）。
// どこにも付けていなければ本物の夜明け
function yoakeSpreadsheet_() {
  return SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(SHINCHAKU_YOAKE_SHEET_ID);
}

function yoakeSheet_() {
  const sheet = yoakeSpreadsheet_().getSheetByName(SHINCHAKU_YOAKE_SHEET_NAME);
  if (!sheet) throw new Error(`「${SHINCHAKU_YOAKE_SHEET_NAME}」タブがありません`);
  return sheet;
}

function checkYoakeHeader_(header) {
  const wrong = SHINCHAKU_HEADERS.filter(
    (h) => !String((header || [])[h.col] || '').replace(/\s+/g, '').includes(h.text)
  );
  if (wrong.length) {
    throw new Error(`「${SHINCHAKU_YOAKE_SHEET_NAME}」の見出しが想定と違います（${wrong.map((h) => h.text).join('・')}）。列が動いていないか確かめてください`);
  }
}

// N列（出版実績URL）が空の行
function readYoakeBlankRows_() {
  const values = yoakeSheet_().getDataRange().getDisplayValues();
  checkYoakeHeader_(values[0]);

  const C = SHINCHAKU_COL;
  const rows = [];
  values.forEach((row, i) => {
    if (i === 0) return;
    const title = String(row[C.title] || '').trim();
    if (!title || String(row[C.url] || '').trim()) return;
    rows.push({
      rowNumber: i + 1,
      code: String(row[C.code] || '').trim(),
      productionNo: String(row[C.productionNo] || '').trim(),
      releaseDate: String(row[C.releaseDate] || '').trim(),
      subtitle: String(row[C.subtitle] || '').trim(),
      title,
      key: titleKey_(title),
    });
  });
  return rows;
}

// 書名どうしを比べるための形。空白・ダッシュの種類・全角半角の違いを無視する
// （夜明け入力サポートツールの titleKey() と同じ）
function titleKey_(title) {
  return String(title || '')
    .normalize('NFKC')
    .replace(/[\s　]+/g, '')
    .replace(/[‐-‒–—―－ー-]/g, '-')
    .toLowerCase();
}


// ============================================================
// 突き合わせと自動転記
//
// 返す形：{ error: 夜明けを読めなかった理由, byItem: { 書籍の番号: [行ごとの結果] } }
//   行ごとの結果：{ rowNumber, code, filled: [項目名], missing: [項目名：理由], error }
// write=false のときは突き合わせだけで、取得も書き込みもしない（試しの投稿用）
// ============================================================

function matchAndFill_(items, settings, write) {
  const report = { error: '', byItem: {} };

  let blanks;
  try {
    blanks = readYoakeBlankRows_();
  } catch (e) {
    report.error = e.message;
    return report;
  }

  items.forEach((it) => {
    const hits = blanks.filter((r) => r.key === titleKey_(it.title));
    if (!hits.length) return;

    report.byItem[it.id] = hits.map((r) => {
      const out = { rowNumber: r.rowNumber, code: r.code, filled: [], missing: [], error: '' };
      if (!write) return out;

      if (!settings.lookupKey) {
        out.error = 'LOOKUP_KEY が設定されていないため、自動では入れていません';
        return out;
      }
      if (hits.length > 1) {
        out.error = `同じ書名の行が${hits.length}行あるため、自動では入れていません`;
        return out;
      }

      try {
        const result = callLookup_(settings, r, it.link);
        if (result.status !== 'ok') {
          out.error = `取得できませんでした（${result.message || result.status}）`;
          return out;
        }
        writeYoakeRow_(r, result, out);
      } catch (e) {
        out.error = e.message;
      }
      return out;
    });
  });

  return report;
}

// 夜明け入力サポートツールの取得処理を呼ぶ。出版実績URLは新着のURLを渡す（検索しない）
function callLookup_(settings, row, url) {
  const res = UrlFetchApp.fetch(SHINCHAKU_TOOL_URL + 'api/lookup', {
    method: 'post',
    contentType: 'application/json',
    headers: { 'X-Lookup-Key': settings.lookupKey },
    payload: JSON.stringify({ title: row.title, url, subtitle: row.subtitle, releaseDate: row.releaseDate }),
    muteHttpExceptions: true,
  });
  const status = res.getResponseCode();
  if (status === 401) throw new Error('ツールに断られました（401）。LOOKUP_KEY が Vercel の環境変数と同じか確かめてください');
  if (status !== 200) throw new Error(`ツールを呼べませんでした（HTTP ${status}）`);
  return JSON.parse(res.getContentText());
}

// 空いているセルだけを書く。書く直前にシートを読み直して、行と中身を確かめる
function writeYoakeRow_(row, result, out) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30 * 1000);
  try {
    const sheet = yoakeSheet_();
    const values = sheet.getDataRange().getDisplayValues();
    checkYoakeHeader_(values[0]);

    // 制作Noで探す（並べ替えで行が動いていても見つかる）。制作Noが無い行は書名で探す
    const C = SHINCHAKU_COL;
    const same = values
      .map((v, i) => ({ v, i }))
      .filter(({ v, i }) => i > 0 && (row.productionNo
        ? String(v[C.productionNo] || '').trim() === row.productionNo
        : titleKey_(v[C.title]) === row.key));
    if (same.length !== 1) {
      out.error = same.length ? '同じ制作Noの行が複数あるため、自動では入れていません' : '書く直前に行が見つからなくなりました';
      return;
    }
    const { v: now, i } = same[0];
    if (titleKey_(now[C.title]) !== row.key) {
      out.error = '書く直前に書籍タイトルが変わっていたため、自動では入れていません';
      return;
    }

    out.rowNumber = i + 1;
    SHINCHAKU_FIELDS.forEach((f) => {
      const value = String((result.values && result.values[f.key]) || '');
      if (!value) {
        const note = result.notes && result.notes[f.key];
        if (String(now[f.col] || '').trim() === '') out.missing.push(note ? `${f.label}（${note}）` : f.label);
        return;
      }
      if (String(now[f.col] || '').trim() !== '') return; // 入っている値は上書きしない

      const cell = sheet.getRange(i + 1, f.col + 1);
      if (f.type === 'number' && /^\d+$/.test(value)) {
        cell.setValue(Number(value));
      } else {
        // = + - @ で始まる文は数式として扱われるので、先頭に ' を付けて文字のまま入れる
        cell.setValue(/^[=+\-@]/.test(value) ? `'${value}` : value);
      }
      out.filled.push(f.label);
    });
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}


// ============================================================
// 投稿する文
// ============================================================

function buildShinchakuMessage_(fresh, report) {
  const lines = [];
  let filledAny = false;
  let leftAny = false;

  fresh.forEach((it) => {
    const when = it.date ? Utilities.formatDate(new Date(it.date + '+09:00'), 'Asia/Tokyo', 'M/d HH:mm') : '';
    lines.push(`・${it.title}${when ? `（${when} 公開）` : ''}\n${it.link}`);

    (report.byItem[it.id] || []).forEach((r) => {
      const where = `夜明けの${r.rowNumber}行目${r.code ? `（${r.code}）` : ''}`;
      if (r.error) {
        leftAny = true;
        lines.push(`　→ ${where}は出版実績URLが空です。${r.error}`);
        return;
      }
      if (r.filled.length) {
        filledAny = true;
        lines.push(`　→ ${where}に自動で入れました：${r.filled.join('・')}`);
      } else if (!r.missing.length) {
        lines.push(`　→ ${where}は出版実績URLが空です`);
      }
      if (r.missing.length) {
        leftAny = true;
        lines.push(`　　取れなかった項目：${r.missing.join('、')}`);
      }
    });
  });

  let tail = '';
  if (filledAny) tail += '\n\n自動で入れた値は、夜明けのシートで確かめてください（入っていた値は上書きしていません）';
  if (leftAny) tail += `\n\n残りは夜明け入力サポートツールで ①シートを読み込む → ②自動で取得 → ③シートに書き込む で埋められます\n${SHINCHAKU_TOOL_URL}`;
  if (report.error) tail += `\n\n（夜明けとの突き合わせはできませんでした：${report.error}）`;

  return `[info][title]出版実績に新しい書籍が追加されました（${fresh.length}件）[/title]${lines.join('\n')}${tail}[/info]`;
}


// ============================================================
// 設定と Chatwork
// ============================================================

function shinchakuSettings_() {
  const props = PropertiesService.getScriptProperties();
  const token = String(props.getProperty('CHATWORK_TOKEN') || '').trim();
  const roomId = String(props.getProperty('CHATWORK_ROOM_ID') || '').trim();
  if (!token || !/^\d+$/.test(roomId)) {
    throw new Error('スクリプト プロパティに CHATWORK_TOKEN と CHATWORK_ROOM_ID（数字）を入れてください');
  }
  return { token, roomId, lookupKey: String(props.getProperty('LOOKUP_KEY') || '').trim() };
}

function postChatwork_(settings, body) {
  const res = UrlFetchApp.fetch(`https://api.chatwork.com/v2/rooms/${settings.roomId}/messages`, {
    method: 'post',
    headers: { 'X-ChatWorkToken': settings.token },
    payload: { body },
    muteHttpExceptions: true,
  });
  const status = res.getResponseCode();
  if (status !== 200) {
    // トークンの中身は出さない
    throw new Error(`Chatwork に投稿できませんでした（HTTP ${status}）：${res.getContentText().slice(0, 200)}`);
  }
}
