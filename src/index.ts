// WHY: 型だけを取り込む。@akashic-extension/instance-storage は読み込んだ時点で
// `g.game.external` を参照するので、Akashic のコンテンツの外で値として
// 読み込むと ReferenceError になる
import type { InstanceStorageLimitedPluginLike } from "@akashic-extension/instance-storage";
import {
    EXTERNAL_KEY,
    InstanceStorageLimits,
    measureDocumentBytes,
    parseInstanceStorageDocument,
    readLimit,
    serializeInstanceStorageDocument,
} from "./document";

export {
    DEFAULT_LIMITS,
    EMPTY_DOCUMENT,
    EXTERNAL_KEY,
    InstanceStorageLimits,
    isValidInstanceStorageDocument,
    measureDocumentBytes,
    parseInstanceStorageDocument,
    readLimit,
    serializeInstanceStorageDocument,
} from "./document";

/**
 * 実行基盤の ExternalPlugin 型の最小形。
 *
 * WHY: `registerExternalPlugin()` は duck typing で、公式の @akashic/agvw に型定義なし。
 * 必要な構造のみここで定義する。
 */
export interface ExternalPluginLike {
    name: string;
    onload(
        game: { external: { [key: string]: unknown } },
        databus?: unknown,
        content?: unknown,
    ): void;
}

/**
 * 実行基盤が実装する側。文書の保存先。
 *
 * 誰の文書として保存するか、どのゲームの文書として分けるか、どれだけ保持するかは
 * すべて実装側の責務。このプラグインは呼び出しを橋渡しするだけで、セキュリティ
 * 境界ではない。保存を受ける側で `isValidInstanceStorageDocument()` により
 * 検証し直すこと。
 */
export interface InstanceStorageBackend {
    /** 保存されている文書を返す。まだ無ければ null */
    load(): Promise<string | null>;
    /**
     * 文書全体を保存する。すべてのキーが消えたときは `EMPTY_DOCUMENT` を渡す。
     * 保存できなかったときは reject すること。手元の値は保存前のまま残る。
     */
    save(document: string): Promise<void>;
}

export interface InstanceStoragePluginParameterObject {
    backend: InstanceStorageBackend;
    /** この実行基盤が課す上限。省略すると `DEFAULT_LIMITS` */
    limits?: InstanceStorageLimits;
}

/**
 * `g.game.external.instanceStorageLimited` を組み立てる。
 *
 * 1 回のプレイの表示につき 1 つ作る。呼び出し回数の上限はこのインスタンスで数える。
 */
export class InstanceStoragePlugin implements ExternalPluginLike {
    name: string = EXTERNAL_KEY;
    _backend: InstanceStorageBackend;
    _maxBytes: number;
    _maxCalls: number;
    _calls: number;
    /** 読み込んだ文書。まだ読み込んでいないか、読み込みに失敗したときは null */
    _entries: Map<string, unknown> | null;
    /**
     * WHY: 呼び出しを 1 本の列に並べて順に処理する。`read()` が先に呼ばれた
     * `write()` / `delete()` の完了を待つという `@akashic-extension/instance-storage`
     * の仕様を満たすため。
     */
    _queue: Promise<void>;

    constructor(param: InstanceStoragePluginParameterObject) {
        this._backend = param.backend;
        this._maxBytes = readLimit(param.limits, "maxBytes");
        this._maxCalls = readLimit(param.limits, "maxCalls");
        this._calls = 0;
        this._entries = null;
        this._queue = Promise.resolve();
    }

    onload(game: { external: { [key: string]: unknown } }): void {
        game.external[EXTERNAL_KEY] = this.createExternal();
    }

    createExternal(): InstanceStorageLimitedPluginLike {
        return {
            read: (key, callback) => {
                this._enqueue(
                    async () => {
                        if (!this._consume()) {
                            return null;
                        }
                        assertKey(key);
                        const entries = await this._load();
                        return entries.has(key)
                            ? cloneJsonValue(entries.get(key))
                            : null;
                    },
                    (error, val) => callback(error, error ? null : val),
                );
            },
            write: (key, val, callback) => {
                this._enqueue(
                    async () => {
                        if (!this._consume()) {
                            return;
                        }
                        assertKey(key);
                        const value = cloneJsonValue(val);
                        const entries = await this._load();
                        const next = new Map(entries);
                        next.set(key, value);
                        await this._save(next);
                    },
                    (error) => callback?.(error),
                );
            },
            delete: (key, callback) => {
                this._enqueue(
                    async () => {
                        if (!this._consume()) {
                            return;
                        }
                        assertKey(key);
                        const entries = await this._load();
                        if (!entries.has(key)) {
                            return;
                        }
                        const next = new Map(entries);
                        next.delete(key);
                        await this._save(next);
                    },
                    (error) => callback?.(error),
                );
            },
            getLength: (callback) => {
                this._enqueue(
                    async () => {
                        if (!this._consume()) {
                            return 0;
                        }
                        return (await this._load()).size;
                    },
                    (error, length) => callback(error, error ? 0 : length!),
                );
            },
            getKey: (index, callback) => {
                this._enqueue(
                    async () => {
                        if (!this._consume()) {
                            return null;
                        }
                        const entries = await this._load();
                        if (
                            typeof index !== "number" ||
                            index % 1 !== 0 ||
                            index < 0 ||
                            index >= entries.size
                        ) {
                            return null;
                        }
                        return Array.from(entries.keys())[index];
                    },
                    (error, key) => callback(error, error ? null : key!),
                );
            },
        };
    }

    /**
     * 呼び出しを 1 回数える。上限を超えたら false。
     *
     * WHY: 上限を超えた後は、読み込みは値が無いものとして、保存と削除は何もせずに
     * 成功として返す。ニコ生ゲームのインスタンスストレージと同じ振る舞いにする。
     */
    _consume(): boolean {
        if (this._calls >= this._maxCalls) {
            return false;
        }
        this._calls++;
        return true;
    }

    /**
     * WHY: 読み込みに失敗したときは手元を空とみなさず、次の呼び出しで読み込み直す。
     * 空とみなしたまま保存すると、保存済みのほかのキーを消してしまう。
     */
    async _load(): Promise<Map<string, unknown>> {
        if (!this._entries) {
            const document = await this._backend.load();
            this._entries =
                (document != null
                    ? parseInstanceStorageDocument(document)
                    : null) ?? new Map<string, unknown>();
        }
        return this._entries;
    }

    async _save(next: Map<string, unknown>): Promise<void> {
        const document = serializeInstanceStorageDocument(next);
        if (measureDocumentBytes(document) > this._maxBytes) {
            throw new Error(
                `${EXTERNAL_KEY}: the stored data exceeds ${this._maxBytes} bytes.`,
            );
        }
        await this._backend.save(document);
        this._entries = next;
    }

    /**
     * WHY: コンテンツのコールバックは列の外で呼ぶ。コールバックが例外を出しても、
     * 後に続く呼び出しは処理する。
     */
    _enqueue<T>(
        task: () => Promise<T>,
        done: (error: Error | null, value?: T) => void,
    ): void {
        const run = this._queue.then(task);
        this._queue = run.then(
            () => undefined,
            () => undefined,
        );
        run.then(
            (value) => done(null, value),
            (err) => done(err instanceof Error ? err : new Error(String(err))),
        );
    }
}

function assertKey(key: unknown): asserts key is string {
    if (typeof key !== "string") {
        throw new Error(`${EXTERNAL_KEY}: key must be a string.`);
    }
}

/**
 * JSON として妥当な値の複製を返す。妥当でなければ例外を出す。
 *
 * WHY: 保存するのは JSON にした値なので、手元に持つ値も JSON を通したものに
 * 揃える。コンテンツが渡したオブジェクトや受け取ったオブジェクトを後から
 * 書き換えても、手元の値は変わらない。
 */
function cloneJsonValue(val: unknown): unknown {
    const text = JSON.stringify(val);
    if (text === undefined) {
        throw new Error(`${EXTERNAL_KEY}: the value must be valid JSON.`);
    }
    return JSON.parse(text);
}
