# デプロイ構成

[Docker Composeの定義](../deploy/docker-compose.yml)には、`frontend`（nginx）、`backend`（Go API）、`db`（MySQL 8.0）の3サービスがあります。パッケージ導入後は `limsctl` がこの構成を使って起動・停止します。

| リポジトリ内のファイル | 導入先での役割 |
| --- | --- |
| [docker-compose.yml](../deploy/docker-compose.yml) | サービス間の依存関係、公開ポート、データの保存先を定義する |
| [nginx/default.conf](../deploy/nginx/default.conf) | 静的画面を配信し、`/api/` と `/swagger/` をバックエンドへ転送する |
| [backend.Dockerfile](../deploy/backend.Dockerfile) | パッケージに同梱したGoバイナリから実行用イメージを作る |
| [lims.env.example](../deploy/lims.env.example) | ポートやデータディレクトリなどの設定例。実際の設定は `limsctl init` が `/etc/lims/lims.env` に作成する |

## データベース

新規導入時は、MySQLが空のデータディレクトリに対して[現行DBスキーマと初期データ](../deploy/DB/init/lims-init.sql)を実行します。パッケージは `lims_v2` を使用します。ホスト上のデータ保存先は `/var/lib/lims/mysql` です。既存環境では、`limsctl start` または `restart` でAPIを起動する前に、必要に応じて[大学資産管理番号の更新SQL](../deploy/DB/migrations/20261213_university_asset_number.sql)を適用します。バックアップと更新の手順は[運用手順](operations.md)を参照してください。

スキーマを変更する際は、新規導入用の初期SQLと既存環境用の更新SQLの両方に変更を反映し、旧版からの更新を検証します。[パッケージの導入・更新検証](packaging.md)を参照してください。
