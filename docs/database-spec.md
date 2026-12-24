# データベース仕様書

新規導入用の [lims-init.sql](../deploy/DB/init/lims-init.sql) が作成するMySQL 8.0のテーブル、制約、初期データを示す。パッケージが使用するDB名は `lims_v2`。

初期化SQLは対象テーブルを削除して作り直すため、空のデータディレクトリでの初期化に使用する。導入済みのDBを更新する場合は、[運用手順](operations.md)と[更新SQL](../deploy/DB/migrations/)を参照する。

## 目次

- [共通の定義](#共通の定義)
- [ER図](#er図)
- [備品と在庫](#備品と在庫)
- [貸出・返却・廃棄](#備品の異動履歴)
- [計算機と部品](#計算機と部品)
- [アカウント・グループ・ロール](#アカウントと権限)
- [初期データ](#初期データ)

## 共通の定義

- 全テーブルのストレージエンジンは `InnoDB`、文字セットは `utf8mb4`、既定の照合順序は `utf8mb4_0900_ai_ci`。`assets_master.university_asset_number` には `utf8mb4_0900_bin` を指定する。
- 各表の「型・属性」は初期化SQLの列定義に対応する。`NOT NULL` のない列は `NULL` を許容する。`AUTO_INCREMENT` は自動採番、`ON UPDATE CURRENT_TIMESTAMP` は行を更新したときの日時の自動設定を表す。
- 外部キーはすべて、参照元の行がある間は参照先行の削除・キー値の変更を制限する。`assets_master.genre_id` は参照動作を省略しており、ほかの外部キーは `ON DELETE RESTRICT ON UPDATE RESTRICT` を明示する。

## ER図

全18テーブルの関係を用途別に示す。線のラベルは子テーブルの外部キー列名。親側の `||` は必ず1件、子側の `o|` は0件または1件、`o{` は0件以上を表す。実線は外部キーが子の主キーに含まれる関係、破線はそれ以外の外部キーを表す。

### 備品・在庫と異動履歴

貸出は備品マスタを参照し、返却は元の貸出を参照する。廃棄履歴（`disposals`）は管理番号を文字列として保存するため、図では独立している。

```mermaid
erDiagram
    management_categories ||..o{ assets_master : management_category_id
    asset_genres ||..o{ assets_master : genre_id
    assets_master ||..o{ assets : asset_master_id
    asset_statuses ||..o{ assets : status_id
    assets_master ||..o{ lends : asset_master_id
    lends ||..o{ returns : lend_id
    disposals
```

### 計算機・部品と構成履歴

本体詳細と部品詳細は、備品マスタ1件につきそれぞれ最大1件。構成履歴には、本体と部品を識別する2本の外部キーがあり、どちらも `assets_master` を参照する。

```mermaid
erDiagram
    assets_master ||..o| computer_details : asset_master_id
    assets_master ||..o| computer_parts : asset_master_id
    usage_status ||..o{ computer_parts : usage_status_id
    assets_master ||..o{ computer_configurations : computer_asset_master_id
    assets_master ||..o{ computer_configurations : part_asset_master_id
    part_types ||..o{ computer_configurations : part_type_id
```

### アカウントの所属とロール割当

グループ所属とロール割当は、それぞれ中間テーブルを通じた多対多の関係。各中間テーブルでは、2つの外部キーの組み合わせが主キーになる。

```mermaid
erDiagram
    auth_accounts ||--o{ auth_account_groups : account_id
    auth_groups ||--o{ auth_account_groups : group_id
    auth_accounts ||--o{ auth_account_roles : account_id
    auth_roles ||--o{ auth_account_roles : role_id
```

## 備品と在庫

備品名や管理区分は `assets_master` に登録し、現物の数量・保管場所・棚卸結果は `assets` に記録する。備品マスタ1件に複数の在庫行を持てる。

### `assets_master`（備品マスタ）

管理番号はシステム内の備品に付ける番号。大学資産管理番号には大文字・小文字を区別する照合順序と一意制約があり、未登録の行には `NULL` を使用できる。`management_number` に一意制約はない。

| 列 | 型・属性 | 用途 |
| --- | --- | --- |
| `asset_master_id` | `bigint unsigned NOT NULL AUTO_INCREMENT` | 備品マスタID |
| `management_number` | `varchar(32) NOT NULL` | 管理番号 |
| `university_asset_number` | `varchar(64) COLLATE utf8mb4_0900_bin DEFAULT NULL` | 大学資産管理番号 |
| `name` | `varchar(256) NOT NULL` | 備品名 |
| `management_category_id` | `int unsigned NOT NULL` | 管理区分ID |
| `genre_id` | `int unsigned NOT NULL` | ジャンルID |
| `manufacturer` | `varchar(128) NOT NULL` | メーカー名 |
| `model` | `varchar(128) DEFAULT NULL` | 型番 |
| `created_at` | `timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP` | 登録日時 |

- 主キー　`asset_master_id`
- 一意キー　`university_asset_number`
- 索引　`management_category_id`、`genre_id`、`created_at`
- 外部キー　`genre_id` → `asset_genres.genre_id`、`management_category_id` → `management_categories.management_category_id`

### `assets`（在庫）

1行に個体または数量単位の在庫を記録する。数量には0を許容する。

| 列 | 型・属性 | 用途 |
| --- | --- | --- |
| `asset_id` | `bigint unsigned NOT NULL AUTO_INCREMENT` | 在庫行のID |
| `asset_master_id` | `bigint unsigned NOT NULL` | 対象の備品マスタID |
| `serial` | `varchar(64) DEFAULT NULL` | シリアル番号 |
| `quantity` | `int unsigned NOT NULL DEFAULT 1` | 在庫数量 |
| `purchased_at` | `date NOT NULL` | 購入日 |
| `status_id` | `int unsigned NOT NULL` | 備品状態ID |
| `owner` | `varchar(128) NOT NULL` | 所有者 |
| `default_location` | `varchar(128) NOT NULL` | 通常の保管場所 |
| `location` | `varchar(128) DEFAULT NULL` | 現在の所在 |
| `last_checked_at` | `timestamp NULL DEFAULT CURRENT_TIMESTAMP` | 最終棚卸日時 |
| `last_checked_by` | `varchar(64) DEFAULT NULL` | 最終棚卸の確認者 |
| `notes` | `text` | 備考 |

- 主キー　`asset_id`
- 索引　`asset_master_id`、`status_id`、`location`、`owner`、`purchased_at`、`last_checked_at`
- 外部キー　`asset_master_id` → `assets_master.asset_master_id`、`status_id` → `asset_statuses.status_id`
- CHECK制約　`quantity >= 0`

### `management_categories`（管理区分）

| 列 | 型・属性 | 用途 |
| --- | --- | --- |
| `management_category_id` | `int unsigned NOT NULL AUTO_INCREMENT` | 管理区分ID |
| `category_name` | `varchar(20) NOT NULL` | 管理区分名 |

- 主キー　`management_category_id`
- 一意キー　`category_name`

### `asset_genres`（備品ジャンル）

| 列 | 型・属性 | 用途 |
| --- | --- | --- |
| `genre_id` | `int unsigned NOT NULL AUTO_INCREMENT` | ジャンルID |
| `genre_name` | `varchar(32) NOT NULL` | ジャンル名 |
| `genre_code` | `varchar(8) NOT NULL` | ジャンルコード |
| `is_disabled` | `tinyint(1) NOT NULL DEFAULT 0` | 無効フラグ |

- 主キー　`genre_id`
- 一意キー　`genre_name`

### `asset_statuses`（備品状態）

| 列 | 型・属性 | 用途 |
| --- | --- | --- |
| `status_id` | `int unsigned NOT NULL AUTO_INCREMENT` | 状態ID |
| `status_name` | `varchar(20) NOT NULL` | 状態名 |
| `is_disabled` | `tinyint NOT NULL DEFAULT 0` | 無効フラグ |

- 主キー　`status_id`
- 一意キー　`status_name`

## 備品の異動履歴

貸出は備品マスタに、返却は元の貸出に紐づく。1件の貸出に対して複数の返却を記録できる。廃棄は管理番号を履歴に保存する。

### `lends`（貸出）

借用者IDと貸出担当者IDは文字列で記録し、アカウントへの外部キーは定義されていない。

| 列 | 型・属性 | 用途 |
| --- | --- | --- |
| `lend_id` | `bigint unsigned NOT NULL AUTO_INCREMENT` | 貸出ID |
| `lend_ulid` | `char(26) NOT NULL` | 貸出を識別するULID |
| `asset_master_id` | `bigint unsigned NOT NULL` | 貸し出した備品のマスタID |
| `management_number` | `varchar(32) DEFAULT NULL` | 貸出時に記録した管理番号 |
| `quantity` | `int unsigned NOT NULL` | 貸出数量 |
| `borrower_id` | `varchar(64) NOT NULL` | 借用者ID |
| `due_on` | `date DEFAULT NULL` | 返却期限 |
| `lent_by_id` | `varchar(64) DEFAULT NULL` | 貸出担当者ID |
| `lent_at` | `timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP` | 貸出日時 |
| `note` | `text` | 備考 |
| `returned` | `tinyint(1) NOT NULL DEFAULT 0` | 返却済みフラグ |

- 主キー　`lend_id`
- 一意キー　`lend_ulid`
- 索引　`management_number`、`asset_master_id`、`borrower_id`、`due_on`、`lent_at`
- 外部キー　`asset_master_id` → `assets_master.asset_master_id`
- CHECK制約　`quantity > 0`

### `returns`（返却）

| 列 | 型・属性 | 用途 |
| --- | --- | --- |
| `return_id` | `bigint unsigned NOT NULL AUTO_INCREMENT` | 返却ID |
| `return_ulid` | `char(26) NOT NULL` | 返却を識別するULID |
| `lend_id` | `bigint unsigned NOT NULL` | 元の貸出ID |
| `quantity` | `int unsigned NOT NULL` | 今回の返却数量 |
| `processed_by_id` | `varchar(64) DEFAULT NULL` | 返却処理者ID |
| `returned_at` | `timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP` | 返却日時 |
| `note` | `text` | 備考 |

- 主キー　`return_id`
- 一意キー　`return_ulid`
- 索引　`lend_id`
- 外部キー　`lend_id` → `lends.lend_id`
- CHECK制約　`quantity > 0`

### `disposals`（廃棄）

この表から備品マスタや処理者への外部キーは定義されていない。

| 列 | 型・属性 | 用途 |
| --- | --- | --- |
| `disposal_id` | `bigint unsigned NOT NULL AUTO_INCREMENT` | 廃棄ID |
| `disposal_ulid` | `char(26) NOT NULL` | 廃棄を識別するULID |
| `management_number` | `varchar(32) NOT NULL` | 廃棄対象の管理番号 |
| `quantity` | `int unsigned NOT NULL DEFAULT 1` | 廃棄数量 |
| `disposed_at` | `timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP` | 廃棄日時 |
| `reason` | `text` | 廃棄理由 |
| `processed_by_id` | `varchar(20) NOT NULL` | 廃棄処理者ID |

- 主キー　`disposal_id`
- 一意キー　`disposal_ulid`
- 索引　`management_number`、`disposed_at`、`processed_by_id`、`(management_number, disposed_at)`
- CHECK制約　`quantity > 0`

## 計算機と部品

本体と部品はどちらも備品マスタに登録する。マスタ1件につき、本体詳細と部品詳細はそれぞれ最大1件。構成履歴は本体と部品の両方を備品マスタIDで参照する。

### `computer_details`（計算機本体の詳細）

| 列 | 型・属性 | 用途 |
| --- | --- | --- |
| `computer_detail_id` | `bigint unsigned NOT NULL AUTO_INCREMENT` | 本体詳細ID |
| `asset_master_id` | `bigint unsigned NOT NULL` | 本体の備品マスタID |
| `hostname` | `varchar(255) DEFAULT NULL` | ホスト名 |
| `ip_address` | `varchar(45) DEFAULT NULL` | IPアドレス |
| `mac_address` | `varchar(17) DEFAULT NULL` | MACアドレス |
| `os` | `varchar(128) DEFAULT NULL` | OS |
| `purpose` | `varchar(255) DEFAULT NULL` | 用途 |
| `login_user` | `varchar(128) DEFAULT NULL` | ログインユーザー名 |
| `note` | `text` | 備考 |
| `created_at` | `datetime NOT NULL DEFAULT CURRENT_TIMESTAMP` | 作成日時 |
| `updated_at` | `datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP` | 更新日時 |

- 主キー　`computer_detail_id`
- 一意キー　`asset_master_id`
- 外部キー　`asset_master_id` → `assets_master.asset_master_id`

### `computer_parts`（部品の詳細）

| 列 | 型・属性 | 用途 |
| --- | --- | --- |
| `computer_part_id` | `bigint unsigned NOT NULL AUTO_INCREMENT` | 部品詳細ID |
| `asset_master_id` | `bigint unsigned NOT NULL` | 部品の備品マスタID |
| `usage_status_id` | `int unsigned NOT NULL` | 部品使用状態ID |
| `spec` | `text` | 部品の仕様 |
| `note` | `text` | 備考 |
| `created_at` | `datetime NOT NULL DEFAULT CURRENT_TIMESTAMP` | 作成日時 |
| `updated_at` | `datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP` | 更新日時 |

- 主キー　`computer_part_id`
- 一意キー　`asset_master_id`
- 索引　`usage_status_id`
- 外部キー　`asset_master_id` → `assets_master.asset_master_id`、`usage_status_id` → `usage_status.usage_status_id`

### `computer_configurations`（部品の構成履歴）

`removed_at` が `NULL` の行は取り付け中の構成を表す。`(part_asset_master_id, removed_at)` は通常の索引で、同時装着の制限などはAPIの業務ルールに従う。[計算機管理モジュール仕様書](frontend/computers-spec.md)

| 列 | 型・属性 | 用途 |
| --- | --- | --- |
| `computer_configuration_id` | `bigint unsigned NOT NULL AUTO_INCREMENT` | 構成履歴ID |
| `computer_asset_master_id` | `bigint unsigned NOT NULL` | 本体の備品マスタID |
| `part_asset_master_id` | `bigint unsigned NOT NULL` | 部品の備品マスタID |
| `part_type_id` | `int unsigned NOT NULL` | この構成での部品種別ID |
| `installed_at` | `date DEFAULT NULL` | 取り付け日 |
| `removed_at` | `date DEFAULT NULL` | 取り外し日 |
| `note` | `text` | 備考 |
| `created_at` | `datetime NOT NULL DEFAULT CURRENT_TIMESTAMP` | 作成日時 |
| `updated_at` | `datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP` | 更新日時 |

- 主キー　`computer_configuration_id`
- 索引　`computer_asset_master_id`、`part_asset_master_id`、`part_type_id`、`(part_asset_master_id, removed_at)`、`(computer_asset_master_id, part_type_id, removed_at)`
- 外部キー　`computer_asset_master_id` → `assets_master.asset_master_id`、`part_asset_master_id` → `assets_master.asset_master_id`、`part_type_id` → `part_types.part_type_id`

### `part_types`（部品種別）

| 列 | 型・属性 | 用途 |
| --- | --- | --- |
| `part_type_id` | `int unsigned NOT NULL AUTO_INCREMENT` | 部品種別ID |
| `name` | `varchar(64) NOT NULL` | 種別コード |
| `display_name` | `varchar(64) NOT NULL` | 表示名 |
| `note` | `text` | 説明 |

- 主キー　`part_type_id`
- 一意キー　`name`

### `usage_status`（部品の使用状態）

| 列 | 型・属性 | 用途 |
| --- | --- | --- |
| `usage_status_id` | `int unsigned NOT NULL AUTO_INCREMENT` | 部品使用状態ID |
| `name` | `varchar(64) NOT NULL` | 使用状態コード |
| `display_name` | `varchar(64) NOT NULL` | 表示名 |
| `note` | `text` | 説明 |

- 主キー　`usage_status_id`
- 一意キー　`name`

## アカウントと権限

アカウントとグループ、およびアカウントとロールの多対多の関係を、それぞれの割当表に記録する。割当表の複合主キーにより、同じ組み合わせの重複登録を防ぐ。

### `auth_accounts`（アカウント）

`role` はアカウントに保存する文字列で、`auth_roles` への外部キーは定義されていない。ロールIDによる割当は `auth_account_roles` に記録する。

| 列 | 型・属性 | 用途 |
| --- | --- | --- |
| `id` | `varchar(255) NOT NULL` | アカウントID |
| `password_hash` | `varchar(255) NOT NULL` | パスワードのハッシュ値 |
| `role` | `varchar(64) NOT NULL DEFAULT 'user'` | アカウントのロール文字列 |
| `is_disabled` | `tinyint(1) NOT NULL DEFAULT 0` | 無効フラグ |
| `created_at` | `datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)` | 作成日時 |

- 主キー　`id`

### `auth_groups`（グループ）

| 列 | 型・属性 | 用途 |
| --- | --- | --- |
| `group_id` | `int unsigned NOT NULL AUTO_INCREMENT` | グループID |
| `group_code` | `varchar(64) NOT NULL` | グループコード |
| `group_name` | `varchar(128) NOT NULL` | グループ名 |
| `description` | `varchar(255) DEFAULT NULL` | 説明 |
| `is_disabled` | `tinyint(1) NOT NULL DEFAULT 0` | 無効フラグ |
| `created_at` | `datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)` | 作成日時 |

- 主キー　`group_id`
- 一意キー　`group_code`

### `auth_roles`（ロール）

| 列 | 型・属性 | 用途 |
| --- | --- | --- |
| `role_id` | `int unsigned NOT NULL AUTO_INCREMENT` | ロールID |
| `role_code` | `varchar(64) NOT NULL` | ロールコード |
| `role_name` | `varchar(128) NOT NULL` | ロール名 |
| `description` | `varchar(255) DEFAULT NULL` | 説明 |
| `is_disabled` | `tinyint(1) NOT NULL DEFAULT 0` | 無効フラグ |
| `created_at` | `datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)` | 作成日時 |

- 主キー　`role_id`
- 一意キー　`role_code`

### `auth_account_groups`（グループ所属）

| 列 | 型・属性 | 用途 |
| --- | --- | --- |
| `account_id` | `varchar(255) NOT NULL` | 所属するアカウントID |
| `group_id` | `int unsigned NOT NULL` | 所属先グループID |
| `assigned_at` | `datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)` | 割当日時 |

- 主キー　`(account_id, group_id)`
- 索引　`group_id`、`assigned_at`
- 外部キー　`account_id` → `auth_accounts.id`、`group_id` → `auth_groups.group_id`

### `auth_account_roles`（ロール割当）

| 列 | 型・属性 | 用途 |
| --- | --- | --- |
| `account_id` | `varchar(255) NOT NULL` | 付与先アカウントID |
| `role_id` | `int unsigned NOT NULL` | 付与するロールID |
| `assigned_at` | `datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)` | 割当日時 |

- 主キー　`(account_id, role_id)`
- 索引　`role_id`、`assigned_at`
- 外部キー　`account_id` → `auth_accounts.id`、`role_id` → `auth_roles.role_id`

## 初期データ

初期化SQLが行を投入するのは次の6表。`is_disabled` は `0` が有効、`1` が無効を表す。初期の管理者アカウントはスキーマ作成後に `limsctl init` が生成する。

### 備品ジャンルの初期値（`asset_genres`）

| ID | 名称 | コード | 無効フラグ |
| --- | --- | --- | --- |
| 1 | 個人 | `IND` | 0 |
| 2 | 事務 | `OFS` | 0 |
| 3 | ファシリティ | `FAC` | 0 |
| 4 | 組込みシステム | `EMB` | 0 |
| 5 | 高度情報演習 | `ADV` | 0 |
| 6 | テスト | `TST` | 1 |
| 7 | テスト2 | `TST2` | 1 |

### 備品状態の初期値（`asset_statuses`）

| ID | 名称 | 無効フラグ |
| --- | --- | --- |
| 1 | 利用可 | 0 |
| 2 | 故障 | 0 |
| 3 | 修理中 | 0 |
| 4 | 貸出中 | 0 |
| 5 | 廃棄済み | 0 |
| 6 | 紛失 | 0 |

### 管理区分の初期値（`management_categories`）

| ID | 名称 |
| --- | --- |
| 1 | 個別管理 |
| 2 | 全体管理 |

### 部品種別の初期値（`part_types`）

| ID | コード | 表示名 | 説明 |
| --- | --- | --- | --- |
| 1 | `motherboard` | マザーボード | PC/サーバ本体の主基板 |
| 2 | `cpu` | CPU | プロセッサ |
| 3 | `memory` | メモリ | DIMMやSO-DIMMなどのメモリモジュール |
| 4 | `gpu` | GPU | グラフィックカードやGPUモジュール |
| 5 | `storage` | ストレージ | HDD/SSD/NVMeなどの記憶装置 |
| 6 | `network_adapter` | NIC | 有線/無線のネットワークアダプタ |
| 7 | `other` | その他 | 上記に当てはまらない部品 |

### 部品使用状態の初期値（`usage_status`）

| ID | コード | 表示名 | 説明 |
| --- | --- | --- | --- |
| 1 | `in_use` | 使用中 | `NULL` |
| 2 | `unused` | 未使用 | `NULL` |
| 3 | `spare` | 予備 | `NULL` |

### ロールの初期値（`auth_roles`）

4件とも `created_at` は `2026-06-29 00:00:00.000000`。

| ID | コード | ロール名 | 説明 | 無効フラグ |
| --- | --- | --- | --- | --- |
| 1 | `user` | User | Standard authenticated user | 0 |
| 2 | `asset_admin` | Asset Administrator | Asset management administrative privilege | 0 |
| 3 | `computer_admin` | Computer Administrator | Computer management administrative privilege | 0 |
| 4 | `super_admin` | Super Administrator | Administrative privilege for both asset and computer domains | 0 |
