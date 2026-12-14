package assets

import (
	"context"
	"database/sql"
	"encoding/csv"
	"errors"
	"io"
	"log"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"IRIS-backend/internal/asset_mgmt/inventory"

	mysql "github.com/go-sql-driver/mysql"
	ulid "github.com/oklog/ulid/v2"
)

type Service struct {
	db        *sql.DB
	store     *Store
	JANClient *JANClient
}

func NewService(db *sql.DB, janClient *JANClient) *Service {
	return &Service{
		db:        db,
		store:     NewStore(db),
		JANClient: janClient,
	}
}

// LookupJAN は Service としての窓口
func (s *Service) LookupJAN(ctx context.Context, janCode string) (JANLookupResponse, error) {
	// 実際の通信は Client に任せる
	return s.JANClient.FetchJANInfo(ctx, janCode)
}

// ===== Master =====

func (s *Service) CreateAssetMaster(ctx context.Context, in CreateAssetMasterRequest) (AssetMasterResponse, error) {
	if strings.TrimSpace(in.Name) == "" || strings.TrimSpace(in.Manufacturer) == "" ||
		in.ManagementCategoryID == 0 || in.GenreID == 0 {
		return AssetMasterResponse{}, ErrInvalid("name, manufacturer, management_category_id, genre_id are required")
	}

	number, err := normalizeUniversityAssetNumber(in.UniversityAssetNumber)
	if err != nil {
		return AssetMasterResponse{}, err
	}
	in.UniversityAssetNumber = number

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return AssetMasterResponse{}, err
	}
	defer tx.Rollback()

	id, err := s.createAssetMasterTx(ctx, tx, in)
	if err != nil {
		return AssetMasterResponse{}, err
	}
	if err := tx.Commit(); err != nil {
		return AssetMasterResponse{}, err
	}

	// 3) IDで取得して返却
	out, err := s.store.GetMasterByID(ctx, id)
	if err != nil {
		return AssetMasterResponse{}, err
	}
	return *out, nil
}

func (s *Service) createAssetMasterTx(ctx context.Context, tx *sql.Tx, in CreateAssetMasterRequest) (uint64, error) {
	tmpMng := "TMP-" + ulid.Make().String()
	id, err := s.store.InsertMasterTmpTx(ctx, tx, in, tmpMng)
	if err != nil {
		var me *mysql.MySQLError
		if errors.As(err, &me) {
			switch me.Number {
			case 1062:
				if strings.Contains(me.Message, "ux_am_university_asset_number") {
					return 0, ErrConflict("この大学資産管理番号は別の備品に登録されています。")
				}
				return 0, ErrConflict("management_number already exists")
			case 1452:
				return 0, ErrInvalid("invalid management_category_id or genre_id")
			}
		}
		return 0, err
	}
	if err := s.store.UpdateMngToFinalTx(ctx, tx, id, tmpMng, 5); err != nil {
		var ae *APIError
		if errors.As(err, &ae) && ae.Code == CodeConflict {
			return 0, ErrConflict("conflict while finalizing management_number")
		}
		return 0, err
	}
	return id, nil
}

func (s *Service) GetAssetMaster(ctx context.Context, managementNumber string) (AssetMasterResponse, error) {
	out, err := s.store.GetMasterByMng(ctx, managementNumber)
	if err != nil {
		if err == sql.ErrNoRows {
			return AssetMasterResponse{}, ErrNotFound("master not found")
		}
		return AssetMasterResponse{}, err
	}
	return *out, nil
}

func (s *Service) ListAssetMasters(ctx context.Context, p Page, q AssetSearchQuery) ([]AssetMasterResponse, int64, error) {
	items, total, err := s.store.ListMasters(ctx, p, q)
	if err != nil {
		return nil, 0, err
	}
	return items, total, nil
}

// EditAssetMasterIdentification updates the administrator-managed identification fields.
// The master and selected asset are changed atomically so that a serial number and a
// management-number prefix cannot become out of sync with the selected genre.
func (s *Service) EditAssetMasterIdentification(ctx context.Context, assetID uint64, in AdminAssetMasterEditRequest) (AssetSetResponse, error) {
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return AssetSetResponse{}, ErrInvalid("name is required")
	}
	if utf8.RuneCountInString(name) > 256 {
		return AssetSetResponse{}, ErrInvalid("name must be 256 characters or fewer")
	}
	if in.Serial == nil {
		return AssetSetResponse{}, ErrInvalid("serial is required")
	}
	serial := strings.TrimSpace(*in.Serial)
	if utf8.RuneCountInString(serial) > 64 {
		return AssetSetResponse{}, ErrInvalid("serial must be 64 characters or fewer")
	}
	if in.GenreID == 0 {
		return AssetSetResponse{}, ErrInvalid("genre_id is required")
	}

	number, err := normalizeUniversityAssetNumber(in.UniversityAssetNumber)
	if err != nil {
		return AssetSetResponse{}, err
	}
	out, err := s.store.UpdateAssetMasterIdentificationTx(ctx, assetID, name, serial, in.GenreID, number)
	if err != nil {
		if err == sql.ErrNoRows {
			return AssetSetResponse{}, ErrNotFound("asset or genre not found")
		}
		return AssetSetResponse{}, err
	}
	return *out, nil
}

func normalizeUniversityAssetNumber(value *string) (*string, error) {
	if value == nil {
		return nil, nil
	}
	number := strings.TrimSpace(*value)
	if utf8.RuneCountInString(number) > 64 {
		return nil, ErrInvalid("大学資産管理番号は64文字以内で入力してください。")
	}
	return &number, nil
}

func replaceManagementNumberPrefix(managementNumber, genreCode string) (string, error) {
	managementNumber = strings.TrimSpace(managementNumber)
	genreCode = strings.TrimSpace(genreCode)
	separator := strings.Index(managementNumber, "-")
	if genreCode == "" || separator <= 0 || separator == len(managementNumber)-1 {
		return "", ErrInvalid("management_number has an invalid format")
	}
	return genreCode + managementNumber[separator:], nil
}

// ===== Assets =====

func (s *Service) CreateAsset(ctx context.Context, in CreateAssetRequest) (AssetResponse, error) {
	in = normalizeCreateAssetRequest(in)

	var masterID uint64
	if in.AssetMasterID == nil {
		log.Printf("asset_master_id is required")
		return AssetResponse{}, ErrInvalid("either asset_master_id or management_number is required")
	} else if in.AssetMasterID != nil {
		log.Printf("asset_master_id: %d", *in.AssetMasterID)
		masterID = *in.AssetMasterID
	}

	// quantity >= 0
	if int(in.Quantity) < 0 {
		log.Printf("quantity must be >= 0")
		return AssetResponse{}, ErrInvalid("quantity must be >= 0")
	}
	if strings.TrimSpace(in.Owner) == "" || strings.TrimSpace(in.DefaultLocation) == "" {
		log.Printf("owner/default_location required")
		return AssetResponse{}, ErrInvalid("owner/default_location required")
	}
	if in.PurchasedAt.IsZero() {
		log.Printf("purchased_at required")
		return AssetResponse{}, ErrInvalid("purchased_at required")
	}

	id, mgmt, err := s.store.CreateAssetTx(ctx, in, masterID)
	if err != nil {
		return AssetResponse{}, err
	}

	return AssetResponse{
		AssetID:          id,
		ManagementNumber: mgmt,
		// 必要ならその他の最小項目をここで埋める
	}, nil
}

func (s *Service) GetAsset(ctx context.Context, id uint64) (AssetResponse, error) {
	out, err := s.store.GetAssetByID(ctx, id)
	if err != nil {
		if err == sql.ErrNoRows {
			return AssetResponse{}, ErrNotFound("asset not found")
		}
		return AssetResponse{}, err
	}
	return *out, nil
}

func (s *Service) ListAssets(ctx context.Context, q AssetSearchQuery, p Page) ([]AssetResponse, int64, error) {
	items, total, err := s.store.ListAssets(ctx, q, p)
	if err != nil {
		return nil, 0, err
	}
	return items, total, nil
}

func (s *Service) ListAssetStatuses(ctx context.Context) ([]AssetStatusResponse, error) {
	return s.store.ListAssetStatuses(ctx)
}

func validateStocktake(in UpdateAssetRequest) error {
	if in.StatusID == nil || in.ExpectedStatusID == nil || in.ExpectedQuantity == nil || *in.ExpectedQuantity == 0 {
		return ErrInvalid("status_id, expected_status_id and positive expected_quantity are required")
	}
	if in.Serial != nil || in.Quantity != nil || in.PurchasedAt != nil || in.Owner != nil ||
		in.DefaultLocation != nil || in.Location != nil || in.Notes != nil || in.LastCheckedAt != nil || in.LastCheckedBy != nil {
		return ErrInvalid("stocktaking can only update status_id")
	}
	if !inventory.CanSetStatusManually(*in.ExpectedStatusID) || !inventory.CanSetStatusManually(*in.StatusID) {
		return ErrInvalid("status cannot be changed manually")
	}
	if *in.ExpectedStatusID == *in.StatusID {
		return ErrInvalid("status is unchanged")
	}
	return nil
}

func (s *Service) UpdateAsset(ctx context.Context, id uint64, in UpdateAssetRequest) (AssetResponse, error) {
	if in.ExpectedStatusID != nil || in.ExpectedQuantity != nil {
		if err := validateStocktake(in); err != nil {
			return AssetResponse{}, err
		}
	}
	in = normalizeUpdateAssetRequest(in)

	if in.Quantity != nil && int(*in.Quantity) < 0 {
		return AssetResponse{}, ErrInvalid("quantity must be >= 0")
	}
	out, err := s.store.UpdateAssetByID(ctx, id, in)
	if err != nil {
		if err == sql.ErrNoRows {
			return AssetResponse{}, ErrNotFound("asset not found")
		}
		return AssetResponse{}, err
	}
	return *out, nil
}

// ===== Asset Set =====
// 将来的にcreateAssetMasterとCreateAssetを廃止してこっちへ移行．ただしAndroidとフロントエンドの対応が終わり次第移行すること．
func (s *Service) CreateAssetSet(ctx context.Context, req CreateAssetSetRequest) (AssetSetResponse, error) {
	req.Asset = normalizeCreateAssetRequest(req.Asset)

	// ---- validate master ----
	if strings.TrimSpace(req.Master.Name) == "" ||
		strings.TrimSpace(req.Master.Manufacturer) == "" ||
		req.Master.ManagementCategoryID == 0 ||
		req.Master.GenreID == 0 {
		return AssetSetResponse{}, ErrInvalid("master.name, master.manufacturer, master.management_category_id, master.genre_id are required")
	}

	// ---- validate asset ----
	if strings.TrimSpace(req.Asset.Owner) == "" || strings.TrimSpace(req.Asset.DefaultLocation) == "" {
		return AssetSetResponse{}, ErrInvalid("asset.owner/default_location required")
	}
	if req.Asset.PurchasedAt.IsZero() {
		return AssetSetResponse{}, ErrInvalid("asset.purchased_at required")
	}

	number, err := normalizeUniversityAssetNumber(req.Master.UniversityAssetNumber)
	if err != nil {
		return AssetSetResponse{}, err
	}
	req.Master.UniversityAssetNumber = number

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return AssetSetResponse{}, err
	}
	committed := false
	defer func() {
		if !committed {
			_ = tx.Rollback()
		}
	}()

	masterID, err := s.createAssetMasterTx(ctx, tx, req.Master)
	if err != nil {
		return AssetSetResponse{}, err
	}

	assetID, err := s.store.InsertAssetTx(ctx, tx, req.Asset, masterID)
	if err != nil {
		var me *mysql.MySQLError
		if errors.As(err, &me) {
			if me.Number == 1452 {
				return AssetSetResponse{}, ErrInvalid("invalid foreign key (status_id etc)")
			}
			if me.Number == 1062 {
				return AssetSetResponse{}, ErrConflict("duplicate key")
			}
		}
		return AssetSetResponse{}, err
	}

	if err := tx.Commit(); err != nil {
		return AssetSetResponse{}, err
	}
	committed = true

	// 返却用に取り直し（コミット後、DBからフルDTO）
	m, err := s.store.GetMasterByID(ctx, masterID)
	if err != nil {
		return AssetSetResponse{}, err
	}
	a, err := s.store.GetAssetByID(ctx, assetID)
	if err != nil {
		return AssetSetResponse{}, err
	}

	return AssetSetResponse{Master: *m, Asset: *a}, nil
}

func (s *Service) GetAssetSet(ctx context.Context, managementNumber string) (AssetSetResponse, error) {
	out, err := s.store.GetAssetSetByMng(ctx, managementNumber)
	if err != nil {
		if err == sql.ErrNoRows {
			return AssetSetResponse{}, ErrNotFound("asset set not found")
		}
		return AssetSetResponse{}, err
	}
	return *out, nil
}

// ===== Batch Import =====
func (s *Service) ImportAssetsCSV(ctx context.Context, r *csv.Reader, mode string) (ImportAssetsResponse, error) {
	var out ImportAssetsResponse

	// 1) ヘッダ
	header, err := r.Read()
	if err != nil {
		if err == io.EOF {
			return out, ErrInvalid("empty csv")
		}
		return out, err
	}
	col := make(map[string]int)
	for i := 0; i < len(header); i++ {
		k := strings.ToLower(strings.TrimSpace(header[i]))
		col[k] = i
	}

	// 必須カラム
	required := []string{
		"name", "management_category_id", "genre_id", "manufacturer",
		"purchased_at", "status_id", "owner", "default_location",
	}
	for i := 0; i < len(required); i++ {
		if _, ok := col[required[i]]; !ok {
			return out, ErrInvalid("missing required column: " + required[i])
		}
	}

	// 2) 参照IDを事前取得（パフォーマンス＆早期バリデーション）
	validCats, _ := s.store.LoadManagementCategoryIDSet(ctx)
	validGenres, _ := s.store.LoadGenreIDSet(ctx)
	validStatus, _ := s.store.LoadStatusIDSet(ctx)

	rowNum := 1 // ヘッダを1行目として数えるならここから。データ行だけにしたいなら 0からでOK
	for {
		rec, err := r.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			rowNum++
			msg := err.Error()
			out.Results = append(out.Results, ImportRowResult{Row: rowNum, Ok: false, Error: &msg})
			continue
		}
		rowNum++

		req, perr := parseAssetSetFromCSVRow(rec, col)
		if perr != nil {
			msg := perr.Error()
			out.Results = append(out.Results, ImportRowResult{Row: rowNum, Ok: false, Error: &msg})
			continue
		}

		// ID存在チェック（セットが空ならスキップ＝store実装未調整でも動く）
		if len(validCats) > 0 {
			if !validCats[req.Master.ManagementCategoryID] {
				msg := "management_category_id not found"
				out.Results = append(out.Results, ImportRowResult{Row: rowNum, Ok: false, Error: &msg})
				continue
			}
		}
		if len(validGenres) > 0 {
			if !validGenres[req.Master.GenreID] {
				msg := "genre_id not found"
				out.Results = append(out.Results, ImportRowResult{Row: rowNum, Ok: false, Error: &msg})
				continue
			}
		}
		if len(validStatus) > 0 {
			if !validStatus[req.Asset.StatusID] {
				msg := "status_id not found"
				out.Results = append(out.Results, ImportRowResult{Row: rowNum, Ok: false, Error: &msg})
				continue
			}
		}

		// dry_run: ここまででOKにする
		if mode == "dry_run" {
			out.Results = append(out.Results, ImportRowResult{Row: rowNum, Ok: true})
			continue
		}

		// commit: 1行ずつTx（CreateAssetSetがTx内で完結している前提）
		resp, err := s.CreateAssetSet(ctx, req)
		if err != nil {
			msg := err.Error()
			out.Results = append(out.Results, ImportRowResult{Row: rowNum, Ok: false, Error: &msg})
			continue
		}

		mid := resp.Master.AssetMasterID
		aid := resp.Asset.AssetID
		name := resp.Master.Name
		genreId := resp.Master.GenreID
		mng := resp.Master.ManagementNumber
		out.Results = append(out.Results, ImportRowResult{
			Row:              rowNum,
			Ok:               true,
			MasterID:         &mid,
			AssetID:          &aid,
			Name:             &name,
			GenreID:          &genreId,
			ManagementNumber: &mng,
		})
	}

	out.Total = len(out.Results)
	for i := 0; i < len(out.Results); i++ {
		if out.Results[i].Ok {
			out.OkCount++
		} else {
			out.NgCount++
		}
	}
	return out, nil
}

// 1行のCSVを CreateAssetSetRequest に変換（RFC3339前提）
func parseAssetSetFromCSVRow(rec []string, col map[string]int) (CreateAssetSetRequest, error) {
	var req CreateAssetSetRequest

	get := func(key string) string {
		idx, ok := col[key]
		if !ok {
			return ""
		}
		if idx < 0 || idx >= len(rec) {
			return ""
		}
		return strings.TrimSpace(rec[idx])
	}

	// ---- master ----
	req.Master.Name = get("name")
	req.Master.Manufacturer = get("manufacturer")

	mcid, err := parseUint(get("management_category_id"))
	if err != nil {
		return req, ErrInvalid("management_category_id must be uint")
	}
	gid, err := parseUint(get("genre_id"))
	if err != nil {
		return req, ErrInvalid("genre_id must be uint")
	}
	req.Master.ManagementCategoryID = mcid
	req.Master.GenreID = gid

	model := get("model")
	if model != "" {
		req.Master.Model = &model
	}

	// ---- asset ----
	serial := get("serial")
	if serial != "" {
		req.Asset.Serial = &serial
	}

	qtyStr := get("quantity")
	if qtyStr == "" {
		req.Asset.Quantity = 1 // 空欄は 1（運用上ラク）
	} else {
		q, e := parseUint(qtyStr)
		if e != nil {
			return req, ErrInvalid("quantity must be uint")
		}
		req.Asset.Quantity = q
	}

	pat := get("purchased_at")
	if pat == "" {
		return req, ErrInvalid("purchased_at required")
	}
	t, err := time.Parse(time.RFC3339, pat)
	if err != nil {
		return req, ErrInvalid("purchased_at must be RFC3339")
	}
	req.Asset.PurchasedAt = t.UTC()

	sid, err := parseUint(get("status_id"))
	if err != nil {
		return req, ErrInvalid("status_id must be uint")
	}
	req.Asset.StatusID = sid

	req.Asset.Owner = get("owner")
	req.Asset.DefaultLocation = get("default_location")

	loc := get("location")
	if loc != "" {
		req.Asset.Location = &loc
	}

	lca := get("last_checked_at")
	if lca != "" {
		tt, e := time.Parse(time.RFC3339, lca)
		if e != nil {
			return req, ErrInvalid("last_checked_at must be RFC3339 when present")
		}
		tt = tt.UTC()
		req.Asset.LastCheckedAt = &tt
	}

	lcb := get("last_checked_by")
	if lcb != "" {
		req.Asset.LastCheckedBy = &lcb
	}

	notes := get("notes")
	if notes != "" {
		req.Asset.Notes = &notes
	}

	// 最低限の必須チェック（Ginのbinding相当）
	if req.Master.Name == "" || req.Master.Manufacturer == "" || req.Master.ManagementCategoryID == 0 || req.Master.GenreID == 0 {
		return req, ErrInvalid("master fields required")
	}
	if req.Asset.Owner == "" || req.Asset.DefaultLocation == "" || req.Asset.StatusID == 0 {
		return req, ErrInvalid("asset fields required")
	}

	return req, nil
}

// Search asset master + asset rows with combined filters.
func (s *Service) SearchAssets(ctx context.Context, q AssetSearchQuery) ([]AssetSetResponse, error) {
	out, err := s.store.SearchAssets(ctx, q)
	if err != nil {
		return nil, err
	}
	return out, nil
}

func parseUint(s string) (uint, error) {
	// 先頭/末尾空白は呼び元でTrim済み
	if s == "" {
		return 0, strconv.ErrSyntax
	}
	u64, err := strconv.ParseUint(s, 10, 32)
	if err != nil {
		return 0, err
	}
	return uint(u64), nil
}

func normalizeCreateAssetRequest(in CreateAssetRequest) CreateAssetRequest {
	if !in.PurchasedAt.IsZero() {
		in.PurchasedAt = in.PurchasedAt.UTC()
	}
	if in.LastCheckedAt != nil {
		t := in.LastCheckedAt.UTC()
		in.LastCheckedAt = &t
	}
	return in
}

func normalizeUpdateAssetRequest(in UpdateAssetRequest) UpdateAssetRequest {
	if in.PurchasedAt != nil {
		t := in.PurchasedAt.UTC()
		in.PurchasedAt = &t
	}
	if in.LastCheckedAt != nil {
		t := in.LastCheckedAt.UTC()
		in.LastCheckedAt = &t
	}
	return in
}
