# Changesets

パッケージの version と CHANGELOG は [Changesets](https://changesets.dev) で管理します。

## 変更を入れる PR で

```sh
npx changeset
```

bump の種類（patch / minor / major）を選び、変更内容を書きます。
できた `.changeset/*.md` を PR に含めてください。

changeset が要るのは、npm に publish されるファイルが変わるときだけです。

- 要る: `src` の変更、`package.json` の依存や exports の変更、README（tarball に含まれ npm のページに出る）の変更
- 要らない: CI や `.changeset` の設定など、publish されるファイルが変わらない変更

## リリース

main にマージされると GitHub Actions が「Version Packages」PR を作ります（以降のマージで更新され続けます）。
その PR をマージすると、npm に無い version が publish され、
`<パッケージ名>@<version>` のタグと GitHub Release が作られます。
