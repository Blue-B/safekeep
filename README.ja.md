# Safekeep: 暗号化タブ・セッション管理

[English](README.md) | [한국어](README.ko.md) | [日本語](README.ja.md)

[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Install-blue?logo=google-chrome)](https://chromewebstore.google.com/detail/idilkfhikhppjciebljbfeejidkfalmd)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Safekeep は、開いているウィンドウとタブを保存し、後で復元する Chrome 拡張機能です。アカウント不要のローカルモードと、自分の非公開 GitHub Gist を使う暗号化同期に対応します。Safekeep 専用サーバーはありません。

![Safekeep の画面](docs/assets/safekeep-overview.png)

## 主な機能

- ウィンドウとタブの保存、検索、選択復元
- すべてのURL、選択したURLを1行ずつコピー
- シークレットウィンドウを分けて保存し、シークレットウィンドウとして復元
- タブグループの復元（許可すると名前と色も）
- ウィンドウ構成、タブ順序、固定状態の保持
- 1分から60分の自動保存
- ローカルモード
- 非公開 GitHub Gist を使うデバイス間同期

サムネイル、グローバルなカスタムショートカットには現在対応していません。訪問ページへ Content Script を挿入しません。

## GitHub 同期

各デバイスに次の2つを設定します。

1. `gist` 権限だけを付与した GitHub Personal Access Token
2. 全デバイスで同じ12文字以上の同期パスフレーズ

新しいクラウドデータは AES-256-GCM で暗号化されます。鍵は、ランダム salt と310,000回の PBKDF2-SHA-256 により同期パスフレーズから生成されます。暗号化と復号は拡張機能内で行われ、パスフレーズは GitHub へ送信されません。

トークンと同期パスフレーズは、バックグラウンド同期のため Chrome 拡張機能のローカルストレージに保存されます。同期パスフレーズを失うと、同期済みセッションを復号できません。

詳しい設定、制限、開発手順は [English README](README.md) を参照してください。

## ライセンス

[MIT](LICENSE)
