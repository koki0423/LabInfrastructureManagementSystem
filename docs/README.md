# LIMS ドキュメント一覧

初めて導入する方は、[ルートREADME](../README.md)の「インストール方法」から始めてください。

## システムの概要

- [フロントエンド概要](frontend.md) — ブラウザで使える備品登録・検索、貸出・返却、計算機管理などの画面
- [バックエンド概要](backend.md) — 管理画面や棚卸端末が利用するAPIの役割と、MySQLに保存する記録

## コンポーネント仕様

- [フロントエンド設計仕様書](frontend/frontend-design-spec.md) — 画面遷移、備品マスタ編集、NFC読取、ラベル印刷
- [計算機管理モジュール仕様書](frontend/computers-spec.md) — 計算機・部品の構成履歴、業務ルール、APIのリクエストとレスポンス

## 導入後の運用とパッケージ配布

- [運用手順](operations.md) — 初期設定、バックアップ、パッケージ更新後の再起動とデータの引き継ぎ
- [デプロイ構成](deploy.md) — Docker Compose、nginx、MySQLの構成と初期化・更新SQL
- [管理・ビルドスクリプト](scripts.md) — `limsctl` と `build-deb.sh` の用途
- [Debianパッケージ](packaging.md) — ローカルビルド、版番号の決め方、導入・更新の検証
- [GitHubでのビルド・配布](github.md) — タグを受けて動くワークフローと成果物
- [alpha版リリース手順](release.md) — タグの付け方と配布パッケージの確認方法

## データベース

- [データベース仕様書](database-spec.md) — テーブルと列の定義、キーと参照関係、初期データ
- [現行DBスキーマ](../deploy/DB/init/lims-init.sql) — 新規導入に使うテーブル定義、制約、初期データ
- [既存DBの更新SQL](../deploy/DB/migrations/) — 導入済み環境向けの変更
