package assets

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"IRIS-backend/internal/asset_mgmt/inventory"
	"IRIS-backend/internal/asset_mgmt/lend"
	"github.com/gin-gonic/gin"
)

func TestStocktakeValidation(t *testing.T) {
	for _, from := range []uint{1, 2, 3, 4, 5, 6, 7} {
		for _, to := range []uint{0, 1, 2, 3, 4, 5, 6, 7} {
			qty := uint(2)
			err := validateStocktake(UpdateAssetRequest{StatusID: &to, ExpectedStatusID: &from, ExpectedQuantity: &qty})
			manual := map[uint]bool{1: true, 2: true, 3: true, 6: true}
			if (err == nil) != (manual[from] && manual[to] && from != to) {
				t.Errorf("transition %d -> %d: %v", from, to, err)
			}
		}
	}

	r := gin.New()
	RegisterRoutes(r, NewService(nil, nil))
	for _, body := range []string{
		`{"status_id":2,"expected_status_id":1}`,
		`{"status_id":2,"expected_quantity":1}`,
		`{"status_id":2,"expected_quantity":0,"expected_status_id":1}`,
		`{"expected_status_id":1,"expected_quantity":1}`,
		`{"status_id":2,"expected_status_id":1,"expected_quantity":1,"quantity":7}`,
		`{"status_id":2,"expected_status_id":1,"expected_quantity":1,"notes":"changed"}`,
	} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodPut, "/assets/42", strings.NewReader(body)))
		if w.Code != http.StatusBadRequest {
			t.Errorf("%s: got %d", body, w.Code)
		}
	}
}

// Run against a disposable MySQL database with parseTime=true. All fixtures
// are temporary tables scoped to the single connection used by this test.
func TestStocktakeMySQL(t *testing.T) {
	dsn := os.Getenv("LIMS_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("set LIMS_TEST_MYSQL_DSN to run the MySQL integration test")
	}
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	ctx := context.Background()
	exec := func(q string) {
		t.Helper()
		if _, err := db.ExecContext(ctx, q); err != nil {
			t.Fatal(err)
		}
	}
	for _, q := range []string{
		`CREATE TEMPORARY TABLE asset_statuses (status_id INT PRIMARY KEY, status_name VARCHAR(20), is_disabled TINYINT)`,
		`CREATE TEMPORARY TABLE asset_genres (genre_id INT PRIMARY KEY)`,
		`CREATE TEMPORARY TABLE assets_master (asset_master_id INT PRIMARY KEY, management_number VARCHAR(32), university_asset_number VARCHAR(64), name VARCHAR(32), management_category_id INT, genre_id INT, manufacturer VARCHAR(32), model VARCHAR(32), created_at DATETIME)`,
		`CREATE TEMPORARY TABLE assets (asset_id INT PRIMARY KEY, asset_master_id INT, serial VARCHAR(32), quantity INT, purchased_at DATE, status_id INT, owner VARCHAR(32), default_location VARCHAR(32), location VARCHAR(32), last_checked_at TIMESTAMP NULL, last_checked_by VARCHAR(32), notes VARCHAR(32))`,
		`CREATE TEMPORARY TABLE lends (lend_id INT, asset_master_id INT, quantity INT)`,
		`CREATE TEMPORARY TABLE returns (lend_id INT, quantity INT)`,
		`INSERT INTO asset_statuses VALUES (1,'利用可',0),(2,'故障',0),(3,'修理中',1),(4,'貸出中',0),(5,'廃棄済み',0),(6,'紛失',0)`,
		`INSERT INTO assets_master VALUES (1,'EMB-001','RED-123','test',1,1,'test',NULL,'2026-01-01')`,
		`INSERT INTO assets (asset_id,asset_master_id,quantity,purchased_at,status_id,owner,default_location,notes) VALUES (10,1,2,'2026-01-01',1,'U','A','original'), (11,1,1,'2026-01-01',1,'U','B',NULL)`,
	} {
		exec(q)
	}
	r := gin.New()
	svc := NewService(db, nil)
	RegisterRoutes(r.Group("/api/v2"), svc)
	request := func(method, path, body string, want int) []byte {
		t.Helper()
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(method, "/api/v2/"+path, strings.NewReader(body)))
		if w.Code != want {
			t.Fatalf("%s %s: got %d, want %d (%s)", method, path, w.Code, want, w.Body)
		}
		return w.Body.Bytes()
	}
	var statuses []AssetStatusResponse
	if err := json.Unmarshal(request("GET", "asset-statuses", "", 200), &statuses); err != nil || len(statuses) != 6 || statuses[1].StatusName != "故障" || !statuses[2].IsDisabled {
		t.Fatalf("statuses: %v %v", statuses, err)
	}
	var rows []AssetSetResponse
	if err := json.Unmarshal(request("GET", "assets/search?management_number=EMB-001", "", 200), &rows); err != nil ||
		len(rows) != 2 || rows[0].Asset.AssetID != 10 || rows[1].Asset.AssetID != 11 ||
		rows[0].Asset.ManagementNumber != "EMB-001" || rows[0].Master.ManagementNumber != "EMB-001" ||
		rows[0].Master.UniversityAssetNumber == nil || *rows[0].Master.UniversityAssetNumber != "RED-123" {
		t.Fatalf("scan: %+v %v", rows, err)
	}
	if err := json.Unmarshal(request("GET", "assets/search?management_number=EMB-00", "", 200), &rows); err != nil || len(rows) != 0 {
		t.Fatalf("partial scan matched: %+v %v", rows, err)
	}
	change := `{"status_id":2,"expected_status_id":1,"expected_quantity":2}`
	request("PUT", "assets/12", change, 404)
	request("PUT", "assets/11", change, 409)
	request("PUT", "assets/10", `{"status_id":3,"expected_status_id":1,"expected_quantity":2}`, 409)
	var saved AssetResponse
	if err := json.Unmarshal(request("PUT", "assets/10", change, 200), &saved); err != nil ||
		saved.AssetID != 10 || saved.StatusID != 2 || saved.Quantity != 2 {
		t.Fatalf("save: %+v %v", saved, err)
	}
	request("PUT", "assets/10", change, 409)
	if n, err := inventory.GetAvailableQuantityByMasterID(ctx, db, 1); err != nil || n != 1 {
		t.Fatalf("available: %d %v", n, err)
	}
	exec("UPDATE assets SET location='repair desk' WHERE asset_id=10")
	locations := lend.NewStore(db)
	setBorrower := func(borrowed bool) {
		t.Helper()
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		if borrowed {
			err = locations.UpdateAssetLocationTx(ctx, tx, 1, "borrower")
		} else {
			err = locations.ResetAssetLocationToDefaultTx(ctx, tx, 1)
		}
		if err != nil {
			t.Fatal(err)
		}
		if err = tx.Commit(); err != nil {
			t.Fatal(err)
		}
	}
	exec("INSERT INTO lends VALUES (1,1,1)")
	setBorrower(true)
	checkStatus := func(want uint) {
		t.Helper()
		if err := inventory.ReconcileAssetStatus(ctx, db, 1); err != nil {
			t.Fatal(err)
		}
		a, err := svc.store.GetAssetByID(ctx, 10)
		if err != nil || a.StatusID != 2 || a.Quantity != 2 || a.Notes == nil || *a.Notes != "original" ||
			a.Location == nil || *a.Location != "repair desk" {
			t.Fatalf("damaged row: %+v %v", a, err)
		}
		other, err := svc.store.GetAssetByID(ctx, 11)
		if err != nil || other.StatusID != want {
			t.Fatalf("other row: %+v %v", other, err)
		}
	}
	checkStatus(4)
	request("PUT", "assets/11", `{"status_id":2,"expected_status_id":1,"expected_quantity":1}`, 409)
	exec("UPDATE assets_master SET management_category_id=2 WHERE asset_master_id=1")
	checkStatus(1)
	request("PUT", "assets/11", `{"status_id":2,"expected_status_id":1,"expected_quantity":1}`, 409)
	exec("INSERT INTO returns VALUES (1,1)")
	setBorrower(false)
	checkStatus(1)
	request("PUT", "assets/11", `{"status_id":6,"expected_status_id":1,"expected_quantity":1}`, 200)
	if n, err := inventory.GetAvailableQuantityByMasterID(ctx, db, 1); err != nil || n != 0 {
		t.Fatalf("lost item was lendable: %d %v", n, err)
	}
	exec("UPDATE assets SET quantity=0 WHERE asset_id=11")
	checkStatus(5)
	request("PUT", "assets/10", `{"notes":"web"}`, 200)
}
