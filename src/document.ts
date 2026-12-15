/**
 * 保存する文書の形と上限。プラグイン（ブラウザ側）と、保存を受ける実行基盤の
 * サーバー側の双方がこのファイルだけを使えるよう、g にも DOM にも触れない。
 *
 * 文書は、キーと値の組をまとめた 1 つの JSON オブジェクトを文字列にしたもの。
 */

/** `g.game.external` 上のキー。game.json の `environment.external` にもこの名前で書かれる */
export const EXTERNAL_KEY = "instanceStorageLimited";

/** 実行基盤が課す上限 */
export interface InstanceStorageLimits {
    /** 文書の大きさ（UTF-8 のバイト数） */
    maxBytes?: number;
    /** 1 つのプラグインが受け付ける API 呼び出しの回数 */
    maxCalls?: number;
}

/**
 * 上限が指定されなかったときの既定値。
 *
 * WHY: ニコ生ゲームのインスタンスストレージの制約（1 ゲームあたり文字列化した
 * 状態で 1KB、1 回のゲームプレイあたり 512 回）に合わせる。コンテンツはこの
 * 制約を前提に作られている。
 */
export const DEFAULT_LIMITS: Required<InstanceStorageLimits> = Object.freeze({
    maxBytes: 1024,
    maxCalls: 512,
});

/**
 * 実行基盤が渡してきた上限を読む。
 *
 * WHY: `NaN` や負の値をそのまま採ると、比較が常に偽になって上限が消える。
 * 壊れた指定は既定値へ落とす。
 */
export function readLimit(
    limits: InstanceStorageLimits | undefined,
    name: keyof InstanceStorageLimits,
): number {
    const value = limits ? limits[name] : undefined;
    if (typeof value === "number" && isFinite(value) && value >= 0) {
        return value;
    }
    return DEFAULT_LIMITS[name];
}

/** 空の文書 */
export const EMPTY_DOCUMENT = "{}";

/** 文書の UTF-8 でのバイト数 */
export function measureDocumentBytes(document: string): number {
    let bytes = 0;
    for (let i = 0; i < document.length; i++) {
        const code = document.charCodeAt(i);
        if (code < 0x80) {
            bytes += 1;
        } else if (code < 0x800) {
            bytes += 2;
        } else if (
            code >= 0xd800 &&
            code <= 0xdbff &&
            i + 1 < document.length &&
            (document.charCodeAt(i + 1) & 0xfc00) === 0xdc00
        ) {
            bytes += 4;
            i++;
        } else {
            bytes += 3;
        }
    }
    return bytes;
}

/**
 * 文書を読む。JSON のオブジェクトでなければ null。
 *
 * WHY: キーには `__proto__` のような素のオブジェクトが持つプロパティ名も来るので、
 * オブジェクトではなく Map に移す。
 */
export function parseInstanceStorageDocument(
    document: string,
): Map<string, unknown> | null {
    let parsed: unknown;
    try {
        parsed = JSON.parse(document);
    } catch (_err) {
        return null;
    }
    if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed)) {
        return null;
    }
    const source = parsed as { [key: string]: unknown };
    const entries = new Map<string, unknown>();
    for (const key of Object.keys(source)) {
        entries.set(key, source[key]);
    }
    return entries;
}

/** 文書が上限内の JSON オブジェクトか。保存を受ける側で検証し直すときに使う */
export function isValidInstanceStorageDocument(
    document: unknown,
    limits?: InstanceStorageLimits,
): document is string {
    return (
        typeof document === "string" &&
        measureDocumentBytes(document) <= readLimit(limits, "maxBytes") &&
        parseInstanceStorageDocument(document) !== null
    );
}

export function serializeInstanceStorageDocument(
    entries: Map<string, unknown>,
): string {
    // WHY: `__proto__` を自身のプロパティとして持たせるため、プロトタイプを持たない
    // オブジェクトに詰める
    const target = Object.create(null) as { [key: string]: unknown };
    entries.forEach((value, key) => {
        target[key] = value;
    });
    return JSON.stringify(target);
}
