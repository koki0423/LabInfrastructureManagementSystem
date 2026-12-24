# LIMS 備品管理システム

## システム概要

LIMSは、研究室の備品を管理番号で登録・検索し、貸出・返却・廃棄の履歴を記録するシステムです。ブラウザで備品の所在地や在庫数を確認でき、棚卸時の確認者と確認日時も記録できます。サーバーにはDebianパッケージを導入し、日常の保守には管理コマンド `limsctl` を使います。

## インストール方法

対象はUbuntu 24.04以降のamd64サーバーです。管理者権限（`sudo`）で作業します。

1. [GitHub Releases](https://github.com/koki0423/LabInfrastructureManagementSystem/releases) で導入するalpha版を選び、その版の `lims-system_…_amd64.deb` と `SHA256SUMS` をサーバー上の同じ空のディレクトリに保存します。
2. 保存先に移動し、ダウンロードした `.deb` のファイル名が `SHA256SUMS` に記載された名前と一致することを確認します。名前が異なる場合は `.deb` を記載どおりに改名してください。次のコマンドはチェックサムが一致したときにインストールを続行します。

   ```bash
   sha256sum -c SHA256SUMS && sudo apt update && sudo apt install ./lims-system_*_amd64.deb
   ```

3. 初回セットアップを実行します。

   ```bash
   sudo limsctl init
   ```

   DB認証情報の設定を求められたら「自動生成」または「手入力」を選びます。初期管理者 `sys-super-admin` の一時パスワードが表示されたら、その場で安全な場所に記録してください。セットアップが完了するとサービスが起動し、OS起動時の自動起動も有効になります。

4. `sudo limsctl status` で稼働状態を確認します。ブラウザで `http://サーバーのアドレス/` を開き、メインメニューが表示されることを確認してください。

## システムの保守方法

| 目的 | 操作 |
| --- | --- |
| 状態・ログを確認する | `sudo limsctl status`、`sudo limsctl logs` |
| 起動・停止・再起動する | `sudo limsctl start`、`sudo limsctl stop`、`sudo limsctl restart` |
| DBをバックアップする | `sudo limsctl backup /mnt/backup/lims`（保存先は既存の書き込み可能なディレクトリの絶対パスに置き換える） |
| 初期管理者のパスワードを再発行する | `sudo limsctl inituser sys-super-admin` を実行し、表示された新しい一時パスワードを保管する |

**パッケージの更新**では、DBをバックアップしてから、新版の `.deb` と `SHA256SUMS` を同じディレクトリに保存し、インストール方法の手順2を実行します。更新後は `sudo limsctl restart` で再起動し、`sudo limsctl status` で稼働状態を確認してください。既存データの引き継ぎや旧版の管理者アカウントの扱いは[運用手順](docs/operations.md)を参照してください。

## リポジトリ構成

| ディレクトリ | 役割 | 詳細資料 |
| --- | --- | --- |
| `backend/` | GoとMySQLによる備品管理API | [バックエンド概要](docs/backend.md) |
| `frontend/` | ブラウザで使う備品管理画面 | [フロントエンド概要](docs/frontend.md) |
| `deploy/` | Docker Compose、nginx、DB初期化・更新SQL | [デプロイ構成](docs/deploy.md)・[現行DBスキーマ](deploy/DB/init/lims-init.sql) |
| `packaging/` | Debianパッケージとsystemdサービスの定義 | [パッケージのビルドと検証](docs/packaging.md) |
| `scripts/` | 管理コマンドとビルドスクリプト | [スクリプト一覧](docs/scripts.md) |
| `.github/` | GitHub ActionsとDependabotの設定 | [GitHubでのビルド・配布](docs/github.md) |
| `docs/` | 運用・リリース手順、構成・設計資料 | [ドキュメント一覧](docs/README.md) |

各版の機能追加や修正内容は[変更履歴](revision_history.md)を参照してください。
