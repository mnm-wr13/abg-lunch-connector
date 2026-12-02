# ABGレストラン コネクタ

claude.ai の Project「ABG restaurant list」から Notion「ABGレストランリスト」を読み書きする自作コネクタ（MCP サーバー）と、写真アップロード画面。Cloudflare Workers 上で動く。

設計：`../docs/specs/2026-12-02-abg-lunch-connector-design.md`

## 入口

| URL | 用途 |
|---|---|
| `/mcp/<MCP_PATH_SECRET>` | claude.ai に登録するコネクタ URL |
| `/upload?t=<トークン>` | 写真アップロード画面（Claude が発行、24時間有効） |

ツール：`search_restaurants` / `add_restaurant` / `record_visit` / `get_photo_upload_link`。削除・列の変更はできない。

## 秘密情報（Worker の secret）

| 名前 | 中身 | 入れ方 |
|---|---|---|
| `NOTION_TOKEN` | Notion「ABG restaurant コネクタ」の API トークン | `npx wrangler secret put NOTION_TOKEN` に**本人が**貼り付け |
| `UPLOAD_SECRET` | アップロードリンクの署名鍵 | `openssl rand -hex 32 \| npx wrangler secret put UPLOAD_SECRET` |
| `MCP_PATH_SECRET` | コネクタ URL の秘密部分 | `openssl rand -hex 24` で作って `wrangler secret put` |

## よくある作業

- テスト：`npm test` ／ 型チェック：`npm run typecheck`
- 公開（更新）：`npm run deploy`（初回は `npx wrangler login`）
- **Notion のトークンが漏れた／交換したい**：Notion の開発者ツールでトークンを再発行 → `npx wrangler secret put NOTION_TOKEN` で入れ直す
- **コネクタ URL を変えたい（URL が広まりすぎた）**：`MCP_PATH_SECRET` を入れ直す → claude.ai のコネクタ URL も新しいものに更新してもらう
- **アップロードリンクを全部無効にしたい**：`UPLOAD_SECRET` を入れ直す

## 100人展開の前に

今はコネクタ URL を知っていれば誰でも使える。広げる前に Google アカウントでのログイン（ドメイン限定）を付ける（設計書 §8）。
