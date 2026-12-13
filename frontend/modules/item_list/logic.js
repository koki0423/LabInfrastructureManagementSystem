import { API } from '../../js/api.js';
import { AppState } from '../../js/app_state.js';
import { escapeHtml } from '../../js/dom_utils.js';
import { normalizePageResponse } from '../../js/pagination_utils.js';
import { mountDeviceStatusPanel } from '../../js/device_status.js';
import { runWithButtonLoading, setControlsDisabled } from '../../js/ui_loading.js';
import { hidePageFeedback, showApiPageFeedback, showPageFeedback } from '../../js/ui_feedback.js';
import { loadViewState, saveViewState } from '../../js/view_state.js';

// === 状態管理 ===
const ITEM_SEARCH_INPUT_SELECTORS = {
    q: '#item-search-keyword',
    managementNumber: '#item-search-management-number',
    universityAssetNumber: '#item-search-university-number',
    genreId: '#item-search-genre',
    manufacturer: '#item-search-manufacturer',
    model: '#item-search-model',
    serial: '#item-search-serial',
    owner: '#item-search-owner',
    location: '#item-search-location',
    defaultLocation: '#item-search-default-location',
    purchasedFrom: '#item-search-purchased-from',
    purchasedTo: '#item-search-purchased-to'
};

const ITEM_SEARCH_PARAM_MAP = {
    q: 'q',
    managementNumber: 'management_number',
    universityAssetNumber: 'university_asset_number',
    genreId: 'genre_id',
    manufacturer: 'manufacturer',
    model: 'model',
    serial: 'serial',
    owner: 'owner',
    location: 'location',
    defaultLocation: 'default_location',
    purchasedFrom: 'purchased_from',
    purchasedTo: 'purchased_to'
};

function createEmptyItemSearchQuery() {
    return Object.keys(ITEM_SEARCH_INPUT_SELECTORS).reduce((query, key) => {
        query[key] = '';
        return query;
    }, {});
}

function normalizeItemSearchQuery(query = {}) {
    return Object.keys(ITEM_SEARCH_INPUT_SELECTORS).reduce((normalized, key) => {
        normalized[key] = typeof query[key] === 'string' ? query[key] : '';
        return normalized;
    }, createEmptyItemSearchQuery());
}

function hasItemSearchQuery() {
    return Object.values(itemListState.search.query).some(Boolean);
}

const itemListState = {
    items: [],
    currentFilter: '',
    currentPage: 1,
    itemsPerPage: 20,
    totalPages: 1,
    totalItems: 0,
    filterCache: {
        status: '',
        items: null
    },
    search: {
        active: false,
        query: createEmptyItemSearchQuery(),
        items: null
    },
    label: {
        codeType: 'QR',
        tapeWidth: 9,
        halfcut: true
    },
    loading: false,
    updating: false,
    labelPrinting: false,
};

const FILTER_FETCH_BATCH_SIZE = 200;
const ITEM_LIST_VIEW_STATE_KEY = 'item-list-view';

// ステータス定義（JSONのstatus_idに対応）
const STATUS_MAP = {
    1: { name: '利用可', class: 'badge-normal' },
    2: { name: '故障', class: 'badge-error' },
    3: { name: '修理中', class: 'badge-warn' },
    4: { name: '貸出中', class: 'badge-warn' },
    5: { name: '廃棄済み', class: 'badge-gray' },
    6: { name: '紛失', class: 'badge-error' }
};

async function ensureGenresLoaded() {
    await AppState.loadGenres({ all: true });
}

function restoreItemListState() {
    const persisted = loadViewState(ITEM_LIST_VIEW_STATE_KEY, {});
    itemListState.currentFilter = persisted.currentFilter ?? '';
    itemListState.currentPage = Math.max(1, Number(persisted.currentPage) || 1);
    itemListState.search.query = normalizeItemSearchQuery(persisted.searchQuery);
    itemListState.search.active = Boolean(persisted.searchActive && hasItemSearchQuery());
    itemListState.search.items = null;

    const itemsPerPage = Number(persisted.itemsPerPage);
    if ([10, 20, 50, 100].includes(itemsPerPage)) {
        itemListState.itemsPerPage = itemsPerPage;
    }
}

function persistItemListState() {
    saveViewState(ITEM_LIST_VIEW_STATE_KEY, {
        currentFilter: itemListState.currentFilter,
        currentPage: itemListState.currentPage,
        itemsPerPage: itemListState.itemsPerPage,
        searchActive: itemListState.search.active,
        searchQuery: itemListState.search.query
    });
}

function syncItemListPerPageSelect() {
    const perPage = document.getElementById('item-list-per-page');
    if (perPage) {
        perPage.value = String(itemListState.itemsPerPage);
    }
}

function updateItemListSummary(state = itemListState) {
    const total = document.getElementById('item-list-total');
    const page = document.getElementById('item-list-page');
    const range = document.getElementById('item-list-range');
    const safeTotalItems = Number(state.totalItems) || 0;
    const safeTotalPages = Math.max(1, Number(state.totalPages) || 1);
    const safeCurrentPage = Math.min(Math.max(1, Number(state.currentPage) || 1), safeTotalPages);

    if (total) {
        total.textContent = `${safeTotalItems}件`;
    }
    if (page) {
        page.textContent = `${safeCurrentPage} / ${safeTotalPages}`;
    }
    if (range) {
        if (safeTotalItems === 0) {
            range.textContent = '0件';
        } else {
            const start = (safeCurrentPage - 1) * state.itemsPerPage + 1;
            const end = Math.min(safeCurrentPage * state.itemsPerPage, safeTotalItems);
            range.textContent = `${start}-${end}件`;
        }
    }
}

function setItemListLoading(isLoading) {
    itemListState.loading = isLoading;
    setControlsDisabled([
        '#item-list-search-form input, #item-list-search-form select',
        '#item-list-search-clear-btn',
        '#item-list-filter-controls .filter-btn',
        '#item-list-per-page',
        '#pagination-controls .page-btn',
        '#item-list-body .sm-btn'
    ], isLoading);
}

function getItemFilterFn() {
    if (itemListState.currentFilter === null || itemListState.currentFilter === '') {
        return null;
    }

    return (item) => String(item.status_id || 1) === String(itemListState.currentFilter);
}

function hasActiveItemFilter() {
    return itemListState.currentFilter !== null && itemListState.currentFilter !== '';
}

function resetItemFilterCache() {
    itemListState.filterCache.status = '';
    itemListState.filterCache.items = null;
}

function syncItemSearchQueryFromInputs() {
    Object.entries(ITEM_SEARCH_INPUT_SELECTORS).forEach(([key, selector]) => {
        const input = document.querySelector(selector);
        itemListState.search.query[key] = input ? input.value.trim() : '';
    });
}

function applyItemSearchQueryToInputs() {
    Object.entries(ITEM_SEARCH_INPUT_SELECTORS).forEach(([key, selector]) => {
        const input = document.querySelector(selector);
        if (input) {
            input.value = itemListState.search.query[key] || '';
        }
    });

    const hasDetailedCondition = [
        'managementNumber', 'universityAssetNumber', 'manufacturer', 'model', 'serial', 'owner',
        'location', 'defaultLocation', 'purchasedFrom', 'purchasedTo'
    ].some((key) => itemListState.search.query[key]);
    const details = document.querySelector('#item-list-search-form details');
    if (details) {
        details.open = hasDetailedCondition;
    }
}

function bindItemSearchInputPersistence() {
    Object.values(ITEM_SEARCH_INPUT_SELECTORS).forEach((selector) => {
        const input = document.querySelector(selector);
        if (!input || input.dataset.itemSearchStateBound === '1') {
            return;
        }

        input.dataset.itemSearchStateBound = '1';
        const eventName = input.tagName === 'SELECT' || input.type === 'date' ? 'change' : 'input';
        input.addEventListener(eventName, () => {
            syncItemSearchQueryFromInputs();
            if (itemListState.search.active) {
                itemListState.search.items = null;
            }
            persistItemListState();
        });
    });
}

function buildItemSearchParams() {
    const params = {};
    Object.entries(ITEM_SEARCH_PARAM_MAP).forEach(([stateKey, parameterKey]) => {
        if (itemListState.search.query[stateKey]) {
            params[parameterKey] = itemListState.search.query[stateKey];
        }
    });
    return params;
}

function flattenSearchResult(result) {
    const master = result?.master || {};
    const asset = result?.asset || {};
    return {
        ...asset,
        asset_id: asset.asset_id,
        asset_master_id: asset.asset_master_id || master.asset_master_id,
        management_number: asset.management_number || master.management_number || '',
        university_asset_number: master.university_asset_number,
        name: asset.name || master.name || '',
        serial: asset.serial || '',
        status_id: asset.status_id,
        quantity: asset.quantity,
        owner: asset.owner || '',
        default_location: asset.default_location || '',
        location: asset.location || ''
    };
}

async function fetchSearchItems() {
    if (Array.isArray(itemListState.search.items)) {
        return itemListState.search.items;
    }

    const results = await API.assets.search(buildItemSearchParams());
    itemListState.search.items = Array.isArray(results)
        ? results.map(flattenSearchResult)
        : [];
    return itemListState.search.items;
}

function updateItemSearchSummary() {
    const summary = document.getElementById('item-list-search-summary');
    if (!summary) {
        return;
    }

    summary.hidden = !itemListState.search.active;
    if (!itemListState.search.active) {
        summary.textContent = '';
        return;
    }

    const matched = Array.isArray(itemListState.search.items)
        ? itemListState.search.items.length
        : itemListState.totalItems;
    const displayed = itemListState.totalItems;
    const suffix = hasActiveItemFilter() ? `（状態絞り込み後 ${displayed}件）` : '';
    summary.textContent = `検索結果 ${matched}件${suffix}を表示しています。`;
}

function renderItemSearchGenreOptions() {
    const select = document.getElementById('item-search-genre');
    if (!select) {
        return;
    }

    const selectedValue = itemListState.search.query.genreId || '';
    select.innerHTML = '<option value="">すべてのジャンル</option>';
    AppState.allGenres.forEach((genre) => {
        const id = genre.id ?? genre.genre_id;
        if (id === undefined || id === null) {
            return;
        }

        const option = document.createElement('option');
        option.value = String(id);
        option.textContent = `${genre.name || genre.genre_name || '名称未設定'}${genre.is_disabled ? '（無効）' : ''}`;
        option.selected = String(id) === selectedValue;
        select.appendChild(option);
    });
}

function setReadonlyState(control, isReadonly) {
    if (!control) {
        return;
    }

    control.classList.toggle('readonly-input', isReadonly);
}

async function fetchAllFilteredItems() {
    if (
        Array.isArray(itemListState.filterCache.items)
        && String(itemListState.filterCache.status) === String(itemListState.currentFilter)
    ) {
        return itemListState.filterCache.items;
    }

    const allItems = [];
    let offset = 0;
    let pageGuard = 0;

    while (pageGuard < 100) {
        const params = {
            limit: FILTER_FETCH_BATCH_SIZE,
            offset
        };

        if (hasActiveItemFilter()) {
            params.status = itemListState.currentFilter;
            params.status_id = itemListState.currentFilter;
        }

        const response = await API.assets.fetchList(params);
        const pageItems = Array.isArray(response)
            ? response
            : (Array.isArray(response?.items) ? response.items : []);

        if (pageItems.length === 0) {
            break;
        }

        allItems.push(...pageItems);

        if (Array.isArray(response)) {
            break;
        }

        const total = Number(response?.total);
        if (Number.isFinite(total) && allItems.length >= total) {
            break;
        }

        const nextOffset = Number(response?.next_offset);
        if (Number.isFinite(nextOffset) && nextOffset > offset) {
            offset = nextOffset;
        } else if (pageItems.length < FILTER_FETCH_BATCH_SIZE) {
            break;
        } else {
            offset += FILTER_FETCH_BATCH_SIZE;
        }

        pageGuard += 1;
    }

    itemListState.filterCache.status = itemListState.currentFilter;
    itemListState.filterCache.items = allItems;
    return allItems;
}

async function loadItemPage(page = 1) {
    const tbody = document.getElementById('item-list-body');
    const loader = document.getElementById('loading-spinner');
    const safePage = Math.max(1, Number(page) || 1);
    hidePageFeedback('item-list-feedback');
    syncItemListPerPageSelect();
    const params = {
        limit: itemListState.itemsPerPage,
        offset: (safePage - 1) * itemListState.itemsPerPage
    };

    if (hasActiveItemFilter()) {
        params.status = itemListState.currentFilter;
        params.status_id = itemListState.currentFilter;
    }

    if (loader) {
        loader.style.display = 'block';
    }
    setItemListLoading(true);

    try {
        await ensureGenresLoaded();

        let normalized;

        if (itemListState.search.active) {
            const searchItems = await fetchSearchItems();
            normalized = normalizePageResponse(searchItems, {
                page: safePage,
                itemsPerPage: itemListState.itemsPerPage,
                localFilter: getItemFilterFn()
            });
        } else if (hasActiveItemFilter()) {
            const filteredSource = await fetchAllFilteredItems();
            normalized = normalizePageResponse(filteredSource, {
                page: safePage,
                itemsPerPage: itemListState.itemsPerPage,
                localFilter: getItemFilterFn()
            });
        } else {
            const response = await API.assets.fetchList(params);
            normalized = normalizePageResponse(response, {
                page: safePage,
                itemsPerPage: itemListState.itemsPerPage
            });
        }

        itemListState.items = normalized.items;
        itemListState.totalItems = normalized.totalItems;
        itemListState.totalPages = normalized.totalPages;
        itemListState.currentPage = Math.min(safePage, normalized.totalPages);
        persistItemListState();

        renderList();
    } catch (error) {
        console.error('Fetch error:', error);
        itemListState.items = [];
        itemListState.totalItems = 0;
        itemListState.totalPages = 1;
        itemListState.currentPage = 1;
        updateItemSearchSummary();
        showPageFeedback('item-list-feedback', '備品一覧の取得に失敗しました。', 'error');
        updateItemListSummary();

        if (tbody) {
            tbody.innerHTML = '<tr><td colspan="8" class="table-empty-state table-empty-state-error">データの取得に失敗しました</td></tr>';
        }
    } finally {
        if (loader) {
            loader.style.display = 'none';
        }
        setItemListLoading(false);
    }
}

async function downloadTemplateFile(width, type) {
    try {
        const blob = await API.assets.downloadTemplate(width, type);
        const filename = width + '_' + type + '.lw1';
        return new File([blob], filename, { type: 'application/octet-stream' });
    } catch (error) {
        const message =
            error.response?.data?.error?.message ||
            error.message ||
            'テンプレートの取得に失敗しました';

        throw new Error(message);
    }
}

function escapeCsvValue(value) {
    const s = value == null ? '' : String(value);
    if (s.includes('"') || s.includes(',') || s.includes('\n') || s.includes('\r')) {
        return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
}

function buildCsvFileFromLabels(labels) {
    const lines = [];

    for (const row of labels) {
        if (!row || row.checked !== true) {
            continue;
        }

        const cols = [
            escapeCsvValue(row.col_b),
            escapeCsvValue(row.col_c),
            escapeCsvValue(row.col_d),
            escapeCsvValue(row.col_e)
        ];

        lines.push(cols.join(','));
    }

    const csvText = lines.join('\r\n');
    const bom = '\uFEFF';
    return new File([bom, csvText], 'labels.csv', { type: 'text/csv;charset=utf-8' });
}

function getTapeIdFromWidth(width) {
    const w = Number(width);

    switch (w) {
        case 4:
            return window.TepraPrintTapeID._04MMTAPE;
        case 6:
            return window.TepraPrintTapeID._06MMTAPE;
        case 9:
            return window.TepraPrintTapeID._09MMTAPE;
        case 12:
            return window.TepraPrintTapeID._12MMTAPE;
        case 18:
            return window.TepraPrintTapeID._18MMTAPE;
        case 24:
            return window.TepraPrintTapeID._24MMTAPE;
        case 36:
            return window.TepraPrintTapeID._36MMTAPE;
        default:
            throw new Error('未対応のテープ幅です: ' + width);
    }
}

async function printLabelsWithTepra(labels, width, type, halfcut) {
    if (!window.TepraPrint || !window.TepraPrintError) {
        throw new Error('TepraPrintライブラリが読み込まれていません');
    }

    const templateFile = await downloadTemplateFile(width, type);
    const csvFile = buildCsvFileFromLabels(labels);

    const printerResult = await window.TepraPrint.createPrinter();
    if (printerResult.errorCode !== window.TepraPrintError.SUCCESS) {
        throw new Error('プリンタの取得に失敗しました: errorCode=' + printerResult.errorCode);
    }

    const printer = printerResult.printer;

    const onlineResult = await window.TepraPrint.checkPrinterOnline(printer.printerName);
    if (onlineResult.errorCode !== window.TepraPrintError.SUCCESS) {
        throw new Error('プリンタ状態の確認に失敗しました: errorCode=' + onlineResult.errorCode);
    }
    if (!onlineResult.isOnline) {
        throw new Error('テプラプリンタがオフラインです');
    }

    const paramResult = await printer.createPrintParameter();
    if (paramResult.errorCode !== window.TepraPrintError.SUCCESS) {
        throw new Error('印刷パラメータ生成に失敗しました');
    }

    const printParameter = paramResult.printParameter;
    printParameter.tape = getTapeIdFromWidth(width);
    printParameter.halfCut = Boolean(halfcut);
    printParameter.tapeCut = window.TepraPrintTapeCut.EACH_LABEL;
    printParameter.displayTapeWidth = false;
    printParameter.displayPrintSetting = false;
    printParameter.displayError = true;
    printParameter.previewImage = false;
    printParameter.skipRecord = false;

    const printFile = {
        templateFile: templateFile,
        csvFile: csvFile
    };

    const printResult = await printer.doPrint(printParameter, printFile);
    if (printResult.errorCode !== window.TepraPrintError.SUCCESS) {
        throw new Error('印刷開始に失敗しました: errorCode=' + printResult.errorCode);
    }

    return printResult.printJob;
}

function buildListLabelRow(masterPayload, managementNumber) {
    const genre = AppState.getGenreById(masterPayload.genre_id, { all: true });
    const genreName = genre ? (genre.name ?? genre.genre_name ?? '-') : '-';

    return {
        checked: true,
        col_b: masterPayload.name || '',
        col_c: genreName,
        col_d: managementNumber || '',
        col_e: managementNumber || ''
    };
}

window.ItemListController = {
    async performSearch() {
        if (itemListState.loading) {
            return;
        }

        hidePageFeedback('item-list-feedback');
        syncItemSearchQueryFromInputs();
        if (!hasItemSearchQuery()) {
            showPageFeedback('item-list-feedback', '検索条件を1つ以上入力してください。', 'error');
            return;
        }
        if (
            itemListState.search.query.purchasedFrom
            && itemListState.search.query.purchasedTo
            && itemListState.search.query.purchasedFrom > itemListState.search.query.purchasedTo
        ) {
            showPageFeedback('item-list-feedback', '購入日の開始日は終了日以前にしてください。', 'error');
            return;
        }

        itemListState.search.active = true;
        itemListState.search.items = null;
        itemListState.currentPage = 1;
        persistItemListState();

        try {
            await runWithButtonLoading('#item-list-search-submit-btn', { busyText: '検索中...' }, async () => {
                await loadItemPage(1);
            });
        } catch (error) {
            console.error('Search error:', error);
            showApiPageFeedback('item-list-feedback', error, '検索中にエラーが発生しました。');
        }
    },

    async clearSearchConditions() {
        if (itemListState.loading) {
            return;
        }

        itemListState.search.active = false;
        itemListState.search.query = createEmptyItemSearchQuery();
        itemListState.search.items = null;
        itemListState.currentFilter = '';
        itemListState.currentPage = 1;
        resetItemFilterCache();
        applyItemSearchQueryToInputs();
        updateFilterButtonStyles();
        updateItemSearchSummary();
        persistItemListState();
        hidePageFeedback('item-list-feedback');
        await loadItemPage(1);
        document.getElementById('item-search-keyword')?.focus();
    },

    async toggleFilter(status) {
        if (itemListState.loading) {
            return;
        }

        if (itemListState.currentFilter == status) {
            itemListState.currentFilter = '';
        } else {
            itemListState.currentFilter = status;
        }

        resetItemFilterCache();
        updateFilterButtonStyles();
        itemListState.currentPage = 1;
        persistItemListState();
        await loadItemPage(1);
    },

    async editByIndex(index) {
        const item = itemListState.items[index];
        if (!item) {
            showPageFeedback('item-list-feedback', '対象データが見つかりません。', 'error');
            return;
        }

        try {
            hidePageFeedback('item-list-feedback');
            const asset = await API.assets.getById(item.asset_id);

            document.getElementById('edit-asset-id').value = asset.asset_id;
            document.getElementById('edit-name').value = asset.name || '';
            document.getElementById('edit-university-number').value = asset.university_asset_number || '-';
            document.getElementById('edit-code').value = asset.management_number;
            document.getElementById('edit-serial').value = asset.serial || '-';
            document.getElementById('disp-current-location').value = asset.location || '-';

            const qtyInput = document.getElementById('edit-qty');
            const qtyMsg = document.getElementById('qty-lock-msg');
            const statusSelect = document.getElementById('edit-status');
            const locInput = document.getElementById('edit-location');
            const notesInput = document.getElementById('edit-notes');
            const statusOriginalInput = document.getElementById('edit-status-original');

            qtyInput.value = asset.quantity;
            statusOriginalInput.value = String(asset.status_id);
            statusSelect.value = asset.status_id;
            locInput.value = asset.default_location || '';
            notesInput.value = asset.notes || '';

            statusSelect.disabled = false;
            locInput.disabled = false;
            notesInput.disabled = false;
            qtyInput.disabled = false;
            setReadonlyState(qtyInput, false);
            setReadonlyState(locInput, false);

            const isSerial = Boolean(asset.serial && asset.serial.trim() !== "");
            if (isSerial) {
                qtyInput.disabled = true;
                setReadonlyState(qtyInput, true);
                if (qtyMsg) qtyMsg.hidden = false;
            } else {
                qtyInput.disabled = false;
                setReadonlyState(qtyInput, false);
                if (qtyMsg) qtyMsg.hidden = true;
            }

            if (asset.status_id === 4) {
                statusSelect.disabled = true;
            }

            if (asset.status_id === 5) {
                statusSelect.disabled = true;
                qtyInput.disabled = true;
                locInput.disabled = true;
                setReadonlyState(qtyInput, true);
                setReadonlyState(locInput, true);
            }

            const editModal = document.getElementById('edit-modal');
            if (editModal) {
                editModal.hidden = false;
            }
        } catch (error) {
            console.error(error);
            showApiPageFeedback('item-list-feedback', error, 'データの取得に失敗しました。');
        }
    },

    closeModal() {
        const editModal = document.getElementById('edit-modal');
        if (editModal) {
            editModal.hidden = true;
        }
    },

    async update() {
        if (itemListState.updating) {
            return;
        }

        hidePageFeedback('item-list-edit-feedback');
        const id = document.getElementById('edit-asset-id').value;
        const statusSelect = document.getElementById('edit-status');
        const statusOriginalVal = document.getElementById('edit-status-original').value;
        const locVal = document.getElementById('edit-location').value;
        const notesVal = document.getElementById('edit-notes').value;

        let statusId;
        if (!statusSelect.disabled && statusSelect.value !== '') {
            statusId = Number(statusSelect.value);
        } else {
            statusId = Number(statusOriginalVal);
        }

        const payload = {
            status_id: statusId,
            default_location: locVal,
            notes: notesVal,
        };

        const qtyInput = document.getElementById('edit-qty');
        if (!qtyInput.disabled) {
            payload.quantity = Number(qtyInput.value);
        }

        itemListState.updating = true;
        setControlsDisabled([
            '#form-item-edit input',
            '#form-item-edit select',
            '#form-item-edit .back-btn'
        ], true);
        try {
            await runWithButtonLoading('#item-update-btn', { busyText: '更新中...' }, async () => {
                await API.assets.update(id, payload);
                this.closeModal();
                showPageFeedback('item-list-feedback', '更新しました。', 'success');
                resetItemFilterCache();
                if (itemListState.search.active) {
                    itemListState.search.items = null;
                }
                await loadItemPage(itemListState.currentPage);
            });
        } catch (error) {
            console.error(error);
            showApiPageFeedback('item-list-edit-feedback', error, '更新に失敗しました。');
        } finally {
            itemListState.updating = false;
            setControlsDisabled([
                '#form-item-edit input',
                '#form-item-edit select',
                '#form-item-edit .back-btn'
            ], false);
        }
    },

    openLabelModal(managementNumber) {
        const modal = document.getElementById('label-modal');
        if (!modal) return;
        hidePageFeedback('item-list-label-feedback');
        mountDeviceStatusPanel('item-list-label-device-status', {
            title: '印刷機器',
            devices: ['tepra']
        });

        const mgmtHidden = document.getElementById('label-mgmt-number');
        const mgmtDisp = document.getElementById('label-target-display');
        const codeSel = document.getElementById('label-code-type');
        const widthSel = document.getElementById('label-tape-width');

        if (mgmtHidden) mgmtHidden.value = String(managementNumber);
        if (mgmtDisp) mgmtDisp.value = String(managementNumber);

        if (codeSel) codeSel.value = itemListState.label.codeType || 'QR';
        if (widthSel) widthSel.value = String(itemListState.label.tapeWidth || 9);

        modal.hidden = false;
    },

    openLabelModalByIndex(index) {
        const item = itemListState.items[index];
        if (!item) {
            showPageFeedback('item-list-feedback', '対象データが見つかりません。', 'error');
            return;
        }

        this.openLabelModal(item.management_number || item.asset_id);
    },

    closeLabelModal() {
        const modal = document.getElementById('label-modal');
        if (modal) modal.hidden = true;
    },

    async submitLabelPrint() {
        if (itemListState.labelPrinting) {
            return;
        }

        const mgmtHidden = document.getElementById('label-mgmt-number');
        const codeSel = document.getElementById('label-code-type');
        const widthSel = document.getElementById('label-tape-width');

        const managementNumber = mgmtHidden ? mgmtHidden.value : '';
        if (!managementNumber) {
            showPageFeedback('item-list-label-feedback', '管理番号が取得できません。', 'error');
            return;
        }

        const rawCode = codeSel ? codeSel.value : 'QR';
        const codeType = rawCode === 'CODE128' ? 'CODE128' : 'QR';

        let tapeWidth = 9;
        if (widthSel) {
            const parsedWidth = parseInt(widthSel.value, 10);
            tapeWidth = Number.isNaN(parsedWidth) ? 9 : parsedWidth;
        }

        itemListState.label.codeType = codeType;
        itemListState.label.tapeWidth = tapeWidth;
        itemListState.label.halfcut = true;

        await ensureGenresLoaded();

        itemListState.labelPrinting = true;
        setControlsDisabled([
            '#form-label-print select',
            '#form-label-print .back-btn'
        ], true);
        try {
            await runWithButtonLoading('#label-print-btn', { busyText: '印刷中...' }, async () => {
                const data = await API.assets.getPair(managementNumber);
                const master = data.master;

                const label = buildListLabelRow(master, managementNumber);
                const type = codeType === 'QR' ? 'qrcode' : 'code128';

                await printLabelsWithTepra(
                    [label],
                    tapeWidth,
                    type,
                    true
                );

                this.closeLabelModal();
                showPageFeedback('item-list-feedback', 'ラベル印刷を実行しました。', 'success');
            });
        } catch (error) {
            console.error('印刷エラー:', error);
            showApiPageFeedback('item-list-label-feedback', error, '印刷に失敗しました。');
        } finally {
            itemListState.labelPrinting = false;
            setControlsDisabled([
                '#form-label-print select',
                '#form-label-print .back-btn'
            ], false);
        }
    },

    async changePerPage(val) {
        if (itemListState.loading) {
            return;
        }

        itemListState.itemsPerPage = Number(val);
        itemListState.currentPage = 1;
        persistItemListState();
        await loadItemPage(1);
    },

    async changePage(page) {
        if (itemListState.loading) {
            return;
        }

        const targetPage = Number(page);
        if (targetPage < 1 || targetPage > itemListState.totalPages) {
            return;
        }

        itemListState.currentPage = targetPage;
        persistItemListState();
        await loadItemPage(targetPage);
    },
};

function buildListPrintPayload(masterPayload, managementNumber, labelSetting) {
    const type = labelSetting.codeType === 'QR' ? 'qrcode' : 'code128';
    const genre = AppState.getGenreById(masterPayload.genre_id, { all: true });
    const genreName = genre ? (genre.name ?? genre.genre_name ?? '-') : '-';

    return {
        config: {
            use_halfcut: true,
            confirm_tape_width: false,
            enable_print_log: true,
        },
        label: {
            checked: true,
            col_b: masterPayload.name,
            col_c: genreName,
            col_d: managementNumber,
            col_e: managementNumber,
        },
        width: labelSetting.tapeWidth,
        type,
    };
}

// === 初期化処理 ===
export async function initItemList(options = {}) {
    restoreItemListState();
    resetItemFilterCache();
    syncItemListPerPageSelect();
    updateFilterButtonStyles();
    hidePageFeedback('item-list-feedback');
    hidePageFeedback('item-list-edit-feedback');
    hidePageFeedback('item-list-label-feedback');
    mountDeviceStatusPanel('item-list-device-status', {
        title: '印刷機器',
        devices: ['tepra']
    });
    mountDeviceStatusPanel('item-list-label-device-status', {
        title: '印刷機器',
        devices: ['tepra']
    });

    try {
        await ensureGenresLoaded();
        renderItemSearchGenreOptions();
    } catch (error) {
        console.error(error);
        showApiPageFeedback('item-list-feedback', error, 'ジャンルの取得に失敗しました。');
    }
    applyItemSearchQueryToInputs();
    bindItemSearchInputPersistence();
    updateItemSearchSummary();

    const tbody = document.getElementById('item-list-body');
    if (tbody) {
        tbody.innerHTML = '';
    }

    await loadItemPage(itemListState.currentPage);

    if (options.focusSearch) {
        document.getElementById('item-search-keyword')?.focus();
    }
}

// === リスト描画 ===
function renderList() {
    const tbody = document.getElementById('item-list-body');
    const paginationDiv = document.getElementById('pagination-controls');
    if (!tbody) return;
    updateItemListSummary();
    updateItemSearchSummary();

    if (itemListState.items.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" class="table-empty-state">該当する備品はありません</td></tr>';
        if (paginationDiv) {
            paginationDiv.innerHTML = '';
        }
        return;
    }

    tbody.innerHTML = itemListState.items.map((item, index) => {
        const statusId = item.status_id || 1;
        const statusObj = STATUS_MAP[statusId] || { name: '不明', class: 'badge-gray' };
        const displayId = item.management_number || item.asset_id || '-';
        const displayName = item.name || `(マスタID: ${item.asset_master_id})`;
        const displaySerial = typeof item.serial === 'string' && item.serial.trim() !== ''
            ? item.serial
            : '-';
        const displayQty = item.quantity === undefined || item.quantity === null || item.quantity === ''
            ? '-'
            : String(item.quantity);

        return `
            <tr>
                <td>${escapeHtml(displayId)}</td>
                <td>${escapeHtml(item.university_asset_number || '-')}</td>
                <td>${escapeHtml(displayName)}</td>
                <td class="item-list-serial-cell">${escapeHtml(displaySerial)}</td>
                <td class="item-list-qty-cell">${escapeHtml(displayQty)}</td>
                <td class="item-list-status-cell">
                    <span class="status-badge ${statusObj.class}">${statusObj.name}</span>
                </td>
                <td>${escapeHtml(item.location || item.default_location || '-')}</td>
                <td class="history-action-cell">
                    <div class="item-list-action-group">
                        <button class="sm-btn" onclick="ItemListController.editByIndex(${index})">詳細</button>
                        <button class="sm-btn" onclick="ItemListController.openLabelModalByIndex(${index})">ラベル印刷</button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');

    renderPaginationControls(paginationDiv, itemListState.totalPages, itemListState.currentPage);
}

// ページボタン生成ロジック
function renderPaginationControls(container, totalPages, currentPage) {
    if (!container) return;

    if (totalPages <= 1) {
        container.innerHTML = '';
        return;
    }

    let html = '';
    const prevDisabled = currentPage === 1 ? 'disabled' : '';
    html += `<button class="page-btn" ${prevDisabled} onclick="ItemListController.changePage(${currentPage - 1})">＜</button>`;

    for (let i = 1; i <= totalPages; i++) {
        if (totalPages > 10 && Math.abs(currentPage - i) > 2 && i !== 1 && i !== totalPages) {
            if (html.slice(-3) !== '...') {
                html += '<span class="pagination-ellipsis">...</span>';
            }
            continue;
        }

        const activeClass = i === currentPage ? 'active' : '';
        html += `<button class="page-btn ${activeClass}" onclick="ItemListController.changePage(${i})">${i}</button>`;
    }

    const nextDisabled = currentPage === totalPages ? 'disabled' : '';
    html += `<button class="page-btn" ${nextDisabled} onclick="ItemListController.changePage(${currentPage + 1})">＞</button>`;

    container.innerHTML = html;
}

// === ボタンのアクティブ表示更新 ===
function updateFilterButtonStyles() {
    document.querySelectorAll('.filter-btn').forEach(btn => {
        btn.classList.remove('active');
        if (String(btn.dataset.status) === String(itemListState.currentFilter)) {
            btn.classList.add('active');
        }
    });
}
