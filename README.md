# @multi-indiegame/akashic-instance-storage-plugin

[`@akashic-extension/instance-storage`](https://github.com/akashic-games/instance-storage) を使うコンテンツを、自分の実行基盤で動かすためのプラグイン。`g.game.external.instanceStorageLimited` を生やし、値の保存先を実行基盤が用意した `InstanceStorageBackend` へ委ねる。

**コンテンツ実行基盤を作る人**向け。ゲーム開発者は `@akashic-extension/instance-storage` をそのまま使い、このパッケージを入れる必要はない（`akashic serve` はインスタンスストレージに対応している）。

## インストール

```sh
npm install @multi-indiegame/akashic-instance-storage-plugin
```

## 使い方

コンテンツを表示する側（プレイヤーごとの画面）に生やす。プレイの表示を作るたびに 1 つ作ること。呼び出し回数の上限はこのインスタンスで数える。

```ts
import {
  InstanceStoragePlugin,
  InstanceStorageBackend,
} from "@multi-indiegame/akashic-instance-storage-plugin";

const backend: InstanceStorageBackend = {
  load: () => loadFromServer(gameId), // 文書の文字列。まだ無ければ null
  save: (document) => saveToServer(gameId, document),
};

view.registerExternalPlugin(new InstanceStoragePlugin({ backend }));
```

`registerExternalPlugin()` は duck typing なので、`@akashic/agvw` でも互換実装でも構造的に通る。

game.json の `environment.external` に `instanceStorageLimited` があるコンテンツにだけ生やすとよい。無いコンテンツはこの拡張を使わない。

## 保存する文書

プラグインは、そのプレイヤーのそのゲームの値をすべてまとめた 1 つの JSON オブジェクトを、文字列（文書）としてやり取りする。

```json
{ "mute": true, "time": 3 }
```

- `load()` は最初の呼び出しのときに 1 度だけ呼ぶ。以降は手元の値を使う
- `save()` には値を変えるたびに文書全体を渡す。すべてのキーが消えたときは `"{}"`（`EMPTY_DOCUMENT`）を渡す
- `load()` が失敗したときは、その呼び出しを失敗として返し、次の呼び出しでもう一度 `load()` する
- `save()` が失敗したときは、その書き込みを失敗として返し、手元の値は書き込み前のまま残す

**文書をどこに、誰のものとして保存するかは実行基盤が決める。** ゲームごとに保存先を分けること。`@akashic-extension/instance-storage` はゲームごとに保存領域が分かれていることを前提にしている。

## 上限

既定値はニコ生ゲームのインスタンスストレージに合わせてある。

| 項目       | 既定値      | 上限を超えたとき                                                                     |
| ---------- | ----------- | ------------------------------------------------------------------------------------ |
| `maxBytes` | 1024 バイト | その書き込みを失敗として返す。文書の大きさは UTF-8 のバイト数で数える                |
| `maxCalls` | 512 回      | 以降、`read()` は `null`、`write()` と `delete()` は何もしない。`getLength()` は `0` |

変えるときは `limits` で渡す。

```ts
new InstanceStoragePlugin({ backend, limits: { maxBytes: 2048 } });
```

## 実行基盤の責務

このプラグインは呼び出しを橋渡しするだけで、**セキュリティ境界ではない**。コンテンツは同一オリジンなら保存の API を直接呼べるので、次は保存を受けるサーバー側で行うこと。

- **文書の検証。** `isValidInstanceStorageDocument(document, limits)` で、上限内の JSON オブジェクトかを確かめる
- **誰の文書かの判定。** クライアントから受け取らず、認証情報から決める
- **保存の頻度の制限**
- **保持期間。** インスタンスストレージは値が消えうる前提の機能なので、使われていない文書を消してよい

## 制限

- 値の比較・変換はしない。`write()` に渡した値を JSON にしたものを保存する。`NaN` や `Infinity` は `null` になる
- 同じプレイヤーが同じゲームを 2 つの画面で同時に開いて書き込むと、後から保存した画面の文書が残る。もう一方の画面は、読み込み直すまで自分の手元の値を返す
- untrusted モード（コンテンツを別オリジンの iframe で動かす構成）には対応していない

## API

### `new InstanceStoragePlugin({ backend, limits? })`

### `plugin.createExternal()`

`g.game.external.instanceStorageLimited` に入れるオブジェクトを返す。`registerExternalPlugin()` を使わずに組み込むときに使う。

### 文書を扱う関数

保存を受けるサーバー側でも使えるよう、DOM に依存しない関数を公開している。

| 関数                                                | 内容                                               |
| --------------------------------------------------- | -------------------------------------------------- |
| `isValidInstanceStorageDocument(document, limits?)` | 上限内の JSON オブジェクトか                       |
| `parseInstanceStorageDocument(document)`            | 文書を `Map` にする。オブジェクトでなければ `null` |
| `serializeInstanceStorageDocument(entries)`         | `Map` を文書にする                                 |
| `measureDocumentBytes(document)`                    | 文書の UTF-8 のバイト数                            |

## ライセンス

MIT
