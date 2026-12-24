# GitHubでのビルド・配布

[release-alpha.yml](../.github/workflows/release-alpha.yml) は `vX.Y.Z-alpha.N` 形式のタグをpushしたときに動作します。タグのコミットをチェックアウトし、[ローカルビルドと同じスクリプト](../scripts/build-deb.sh)でLinux/amd64用のDebianパッケージを生成します。

ワークフローはパッケージの情報と収録ファイルを確認し、`.deb` と `SHA256SUMS` をGitHubのプレリリースに添付します。同じ成果物はActionsのアーティファクトにも30日間保存されます。タグの付け方と成果物の確認方法は[alpha版リリース手順](release.md)を参照してください。

[Dependabotの設定](../.github/dependabot.yml)では、ワークフローが使用するGitHub Actionsの更新を毎月確認します。
