# Debianパッケージ

Ubuntu向けの `lims-system`（amd64）を生成する定義は [packaging/debian/](../packaging/debian) にあります。[control](../packaging/debian/control) は依存パッケージ、[rules](../packaging/debian/rules) はビルド・テスト、[lims-system.install](../packaging/debian/lims-system.install) はAPIサーバー、画面、設定例、SQL、管理コマンドの配置先を定義します。

## ローカルビルド

LinuxまたはWSLなど、BashからDocker Engineに接続できる環境で実行します。Docker Desktopを使う場合もLinuxコンテナを起動できる状態にし、リポジトリ直下で次を実行してください。

```bash
bash scripts/build-deb.sh
```

[ビルド用コンテナ](../packaging/debian/Dockerfile.build)にはGo 1.25とDebianのパッケージツールが入っています。コンテナ内でSwagger仕様を生成し、Linux/amd64用のバックエンドをビルドして `go test ./...` を実行します。成果物は `dist/lims-system_<版番号>_amd64.deb` です。

| ビルド条件 | Debian版番号 |
| --- | --- |
| `DEB_VERSION` を指定 | 指定した `X.Y.Z~alpha.N` を使用 |
| `DEB_VERSION` が空で、現在のコミットに `vX.Y.Z-alpha.N` タグがある | タグから `X.Y.Z~alpha.N` を取得 |
| どちらも該当しない | [changelog](../packaging/debian/changelog) の版番号を使用 |

版番号を指定する例は `DEB_VERSION=1.2.3~alpha.4 bash scripts/build-deb.sh` です。タグからGitHub Releasesへ配布する手順は[alpha版リリース手順](release.md)を参照してください。

## Ubuntu 24.04での導入・更新検証

1. 使い捨てのUbuntu 24.04（amd64）仮想マシンに、検証対象の `.deb` を1個だけ置いたディレクトリを用意します。そのディレクトリで `sudo apt install ./lims-system_*_amd64.deb` を実行します。
2. `sudo limsctl init --db-credentials auto` で初期化し、`sudo limsctl status` で稼働状態を確認します。ブラウザで `http://サーバーのアドレス/` を開き、検証用の備品を登録して検索できることを確認します。
3. 更新検証では先に旧版で検証用備品を登録し、新版の `.deb` を別ディレクトリからaptで導入します。導入後に `sudo limsctl restart` を実行します。旧版の `lims_v2` の備品を同じ管理番号で検索でき、設定とDB名が保持されることを確認します。各環境でバックアップを取り、別の検証DBサーバーに復元して登録内容を照合します。
4. 削除検証の最後に、検証用VMで `sudo apt remove lims-system` を実行し、`sudo test -d /var/lib/lims/mysql` でデータディレクトリが残っていることを確認します。

初回のパッケージ設定は[postinst](../packaging/debian/lims-system.postinst)が担当し、DBの初期化と自動起動の有効化は `limsctl init` が行います。手動バックアップ、更新後の起動、ログの確認は[運用手順](operations.md)を参照してください。
