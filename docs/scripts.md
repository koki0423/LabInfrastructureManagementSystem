# 管理・ビルドスクリプト

| スクリプト | 実行する場所 | 用途 |
| --- | --- | --- |
| [limsctl](../scripts/limsctl) | 導入先のUbuntuサーバー。パッケージが `/usr/bin/limsctl` に配置 | 初期設定、サービスの起動・停止、状態・ログの確認、管理者の復旧、DBの保守 |
| [build-deb.sh](../scripts/build-deb.sh) | ソースをチェックアウトした開発環境またはGitHub Actions | Linuxコンテナで `lims-system` のDebianパッケージを生成し、`dist/` に出力 |

導入済みの版で使える管理コマンドは `limsctl --help` で確認できます。初回の導入は[ルートREADME](../README.md)、導入後の設定・バックアップ・更新は[運用手順](operations.md)を参照してください。

ビルドの前提条件、版番号の指定方法、生成したパッケージの検証は[Debianパッケージ](packaging.md)にまとめています。
