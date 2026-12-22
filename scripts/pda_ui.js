/* ============================================================
 * pda_ui.js —— PDA 智能移动终端选型（三模式 / 筛选 / 对比 / 导出）
 *
 * 依赖：scripts/pda_data.js（window.PDA_DATA，39 项参数 × 20 型号）
 * 风格：纯 ES5（var + function），与 index.html 既有代码保持一致。
 * 约定：不使用 const/let/箭头函数/模板字符串/可选链/??/replaceAll/flatMap。
 *
 * 模式：
 *   0 = 全部参数（39 项，7 组可折叠）—— 默认
 *   1 = 自由对比（2~3 型号，可仅显示差异）
 * ============================================================ */
(function () {
    'use strict';

    var DEFAULT_MODE = 0;      /* 用户决策：只保留「全部参数」与「自由对比」两视图 */
    var MAX_COMPARE = 3;

    /* 分组切分点。paramOrder 共 39 项，切成 6+11+3+2+4+7+6 = 39，零遗漏。 */
    var GROUP_STARTS = [0, 6, 17, 20, 22, 26, 33];
    var GROUP_NAMES = [
        '读码性能', '硬件配置', 'NFC 读写', '接口与电池',
        '通信与定位', '结构与环境', '安全与认证'
    ];

    /* 摘要列表的 7 个列名 */
    var SUMMARY_COLS = ['系统', '屏幕', '运行 / 存储', '蓝牙', 'NFC', '防护', '电池'];

    /* ---------------- 参数取值器 ---------------- */

    function pdaIpValue(m) {
        var v = (m.params['IP防护等级'] || '').toUpperCase();
        var mch = v.match(/IP\d+/);
        return mch ? mch[0] : v;
    }

    /* NFC 三态：yes / optional / no —— 与原版一致 */
    function pdaNfcText(m) {
        var v = m.params['NFC/工作频率'] || m.params['工作频率'] || '';
        v = String(v).trim();
        if (!v || v.indexOf('不支持') !== -1) return 'no';
        return v.indexOf('选配') !== -1 ? 'optional' : 'yes';
    }

    function pdaBluetoothValue(m) {
        var v = (m.params['蓝牙'] || '').trim();
        var match = v.match(/BT\s*(\d+(?:\.\d+)?)/i);
        return match ? 'BT' + match[1] : v;
    }

    function pdaOsValue(m) {
        var v = (m.params['操作系统'] || '').match(/Android\s*V?(\d+(?:\.\d+)?)/i);
        return v ? 'Android ' + v[1] : (m.params['操作系统'] || '').trim();
    }

    function pdaScreenValue(m) {
        var v = (m.params['显示屏'] || '').match(/(\d+(?:\.\d+)?)英寸/);
        return v ? v[1] + '英寸' : '';
    }

    /* 大写的 GHZ（如 "@2.0GHZ"）也必须匹配，故加 i 标志 */
    function pdaCpuValue(m) {
        var v = (m.params['处理器'] || '').match(/(\d+(?:\.\d+)?)\s*GHz/i);
        return v ? v[1] + 'GHz' : '';
    }

    function pdaOcrText(m) {
        var v = (m.params['OCR'] || '').trim();
        if (!v || v.indexOf('不支持') !== -1) return 'no';
        return 'yes';
    }

    function pdaBatteryValue(m) {
        var v = (m.params['电池'] || '').match(/(\d+)\s*mAh/);
        return v ? v[1] + 'mAh' : '';
    }

    /* "RAM 4GB，ROM 64GB" → "4GB / 64GB" */
    function pdaMemValue(m) {
        var v = (m.params['内存'] || '').trim();
        if (!v) return '';
        return String(v).replace(/RAM\s*|ROM\s*/g, '').replace('，', ' / ');
    }

    /* ---------------- 筛选维度定义 ---------------- */

    var FILTER_DEFS = [
        { key: 'series', label: '系列', get: function (m) { return m.main; } },
        { key: 'ip', label: 'IP防护等级', get: pdaIpValue },
        { key: 'nfc', label: 'NFC', get: pdaNfcText, tri: true },
        { key: 'bluetooth', label: '蓝牙', get: pdaBluetoothValue },
        { key: 'os', label: '操作系统', get: pdaOsValue },
        { key: 'screen', label: '屏幕尺寸', get: pdaScreenValue },
        { key: 'cpu', label: '处理器', get: pdaCpuValue },
        { key: 'ocr', label: 'OCR', get: pdaOcrText, tri: false },
        { key: 'battery', label: '电池', get: pdaBatteryValue }
    ];

    var NFC_LABELS = { yes: '支持', optional: '选配', no: '不支持' };
    var OCR_LABELS = { yes: '支持', no: '不支持' };

    /* ---------------- 状态 ---------------- */

    var state = {
        mode: DEFAULT_MODE,
        query: '',
        filters: {},
        sheet: false,
        selected: [],
        diffOnly: false,
        closed: [],
        detail: null
    };
    var booted = false;
    var filtered = [];

    function $(id) { return document.getElementById(id); }

    function esc(s) {
        if (typeof window.escapeHtml === 'function') return window.escapeHtml(s);
        if (s === null || s === undefined) return '';
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function jsAttr(s) {
        if (typeof window.jsAttr === 'function') return window.jsAttr(s);
        return String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;');
    }

    function data() { return window.PDA_DATA; }
    function models() { var d = data(); return (d && d.models) || []; }

    /* 取某个筛选维度的显示文本 */
    function labelOf(key, raw) {
        if (key === 'nfc') return NFC_LABELS[raw] || raw;
        if (key === 'ocr') return OCR_LABELS[raw] || raw;
        return raw;
    }

    /* ---------------- 筛选选项 ---------------- */

    function optionsOf(def) {
        if (def.key === 'nfc') {
            return [['yes', '支持'], ['optional', '选配'], ['no', '不支持']];
        }
        if (def.key === 'ocr') {
            return [['yes', '支持'], ['no', '不支持']];
        }
        var vals = [];
        models().forEach(function (m) {
            var v = def.get(m);
            if (!v) return;
            if (vals.indexOf(v) === -1) vals.push(v);
        });
        vals.sort();
        var out = [];
        vals.forEach(function (v) { out.push([v, v]); });
        return out;
    }

    /* ---------------- 过滤 ---------------- */

    /* 搜索命中：型号 / 系列 / 全部参数值。
       参数值也参与匹配，方便按"5.5英寸""13.56 MHz""IP67"等直接找型号。 */
    function matchesQuery(m, q) {
        if (!q) return true;
        if (String(m.sub).toLowerCase().indexOf(q) !== -1) return true;
        if (String(m.main || '').toLowerCase().indexOf(q) !== -1) return true;
        if (String(m.name || '').toLowerCase().indexOf(q) !== -1) return true;
        var ps = m.params || {};
        for (var k in ps) {
            if (!ps.hasOwnProperty(k)) continue;
            if (String(ps[k] == null ? '' : ps[k]).toLowerCase().indexOf(q) !== -1) return true;
        }
        return false;
    }

    function computeFiltered() {
        var q = state.query.toLowerCase();
        filtered = models().filter(function (m) {
            if (!matchesQuery(m, q)) return false;
            for (var i = 0; i < FILTER_DEFS.length; i++) {
                var def = FILTER_DEFS[i];
                var want = state.filters[def.key];
                if (!want) continue;
                if (def.get(m) !== want) return false;
            }
            return true;
        });
        return filtered;
    }

    /* 当前应当展示的型号集合（对比模式按已选顺序） */
    function shownModels() {
        if (state.mode === 1) {
            var out = [];
            state.selected.forEach(function (sub) {
                var found = null;
                models().forEach(function (m) { if (m.sub === sub) found = m; });
                if (found) out.push(found);
            });
            return out;
        }
        return filtered;
    }

    /* ---------------- 分组 ---------------- */

    function buildGroups(shown) {
        var d = data();
        if (!d || !d.paramOrder) return [];
        var keys = d.paramOrder;
        var groups = [];
        for (var i = 0; i < GROUP_STARTS.length; i++) {
            var start = GROUP_STARTS[i];
            var end = (i + 1 < GROUP_STARTS.length) ? GROUP_STARTS[i + 1] : keys.length;
            var gKeys = keys.slice(start, end);
            if (state.mode === 1 && state.diffOnly) {
                gKeys = gKeys.filter(function (p) { return differs(p, shown); });
            }
            if (gKeys.length) {
                groups.push({ title: GROUP_NAMES[i], keys: gKeys });
            }
        }
        return groups;
    }

    function differs(p, shown) {
        if (!shown || shown.length < 2) return false;
        var first = shown[0].params[p] || '';
        for (var i = 1; i < shown.length; i++) {
            if ((shown[i].params[p] || '') !== first) return true;
        }
        return false;
    }

    /* ---------------- 渲染：模式切换条 ---------------- */

    function renderModes() {
        var box = $('pdaModeBar');
        if (!box) return;
        var labels = ['全部参数', '自由对比'];
        var h = '';
        for (var i = 0; i < labels.length; i++) {
            var dis = (i === 1 && state.selected.length < 2) ? ' disabled' : '';
            var on = (state.mode === i) ? ' active' : '';
            h += '<button type="button" class="pda-mode-btn' + on + '"' + dis +
                 ' onclick="pdaSetMode(' + i + ')" aria-pressed="' + (state.mode === i) + '">' +
                 labels[i] + '</button>';
        }
        box.innerHTML = h;
    }

    /* ---------------- 渲染：筛选区 ---------------- */

    function renderFilters() {
        var box = $('pdaFilterBar');
        if (!box) return;
        var h = '';
        for (var i = 0; i < FILTER_DEFS.length; i++) {
            var def = FILTER_DEFS[i];
            var applied = state.filters[def.key] ? ' applied' : '';
            h += '<div class="pda-filter-item">';
            h += '<label class="pda-filter-label">' + esc(def.label) + '</label>';
            h += '<select class="pda-filter-select' + applied + '" onchange="pdaFilterChange(\'' +
                 def.key + '\', this.value)">';
            h += '<option value="">全部</option>';
            var opts = optionsOf(def);
            for (var j = 0; j < opts.length; j++) {
                var sel = (state.filters[def.key] === opts[j][0]) ? ' selected' : '';
                h += '<option value="' + esc(opts[j][0]) + '"' + sel + '>' + esc(opts[j][1]) + '</option>';
            }
            h += '</select></div>';
        }
        box.innerHTML = h;
        renderChips();
    }

    function renderChips() {
        var box = $('pdaChips');
        if (!box) return;
        var h = '';
        var any = false;
        for (var i = 0; i < FILTER_DEFS.length; i++) {
            var def = FILTER_DEFS[i];
            var v = state.filters[def.key];
            if (!v) continue;
            any = true;
            h += '<button type="button" class="pda-chip" onclick="pdaFilterChange(\'' + def.key +
                 '\', \'\')">' + esc(def.label) + ' · ' + esc(labelOf(def.key, v)) +
                 '<span class="pda-chip-x">×</span></button>';
        }
        if (state.query) any = true;
        if (any) {
            h += '<button type="button" class="pda-reset-btn" onclick="pdaResetFilters()">重置筛选</button>';
        }
        box.innerHTML = h;
    }

    /* ---------------- 渲染：主体 ---------------- */

    function renderBody() {
        var shown = shownModels();
        renderModes();
        renderFilters();

        var countBox = $('pdaCount');
        if (countBox) countBox.textContent = '共 ' + shown.length + ' 款型号';

        var tools = $('pdaDiffTools');
        if (tools) tools.style.display = (state.mode === 1) ? 'flex' : 'none';

        var tableBox = $('pdaTableArea');
        if (!shown.length) {
            if (tableBox) {
                tableBox.style.display = 'block';
                tableBox.innerHTML = '<div class="pda-empty">无匹配型号</div>';
            }
            renderSelectedArea();
            return;
        }
        if (tableBox) {
            tableBox.style.display = 'block';
            renderTable(shown);
        }
        renderSelectedArea();
    }

    function summaryOf(m) {
        var nfc = pdaNfcText(m);
        return [
            pdaOsValue(m),
            pdaScreenValue(m).replace('英寸', '″'),
            pdaMemValue(m),
            pdaBluetoothValue(m),
            NFC_LABELS[nfc] || '',
            pdaIpValue(m),
            pdaBatteryValue(m)
        ];
    }

    function isPicked(sub) {
        return state.selected.indexOf(sub) !== -1;
    }

    function isLocked(sub) {
        return state.selected.length >= MAX_COMPARE && !isPicked(sub);
    }

    function renderTable(shown) {
        var box = $('pdaTableArea');
        if (!box) return;
        var d = data();
        var groups = buildGroups(shown);
        var minW = 128 + shown.length * 175;

        /* 对比模式用固定布局：列宽只与容器宽度相关，不随「仅差异」筛掉长文本而收缩 */
        var tblCls = (state.mode === 1) ? ' pda-table-fixed' : '';
        var h = '<div class="pda-table-scroll"><table class="pda-table' + tblCls + '" style="min-width:' + minW + 'px">';
        h += '<thead><tr><th>参数项</th>';
        shown.forEach(function (m) {
            var picked = isPicked(m.sub) ? ' checked' : '';
            var dis = isLocked(m.sub) ? ' disabled' : '';
            h += '<th title="' + esc(m.sub) + '"><label><input type="checkbox"' + picked + dis +
                 ' onchange="pdaToggleSelect(\'' + jsAttr(m.sub) + '\')"> ' + esc(m.sub) + '</label></th>';
        });
        h += '</tr></thead><tbody>';

        if (!groups.length) {
            h += '<tr><td colspan="' + (shown.length + 1) + '" class="pda-empty-cell">所选型号参数相同</td></tr>';
        }

        groups.forEach(function (g) {
            var isClosed = state.closed.indexOf(g.title) !== -1;
            var sign = isClosed ? '+' : '−';
            h += '<tr class="pda-group-row"><th colspan="' + (shown.length + 1) + '">';
            h += '<span class="pda-group-inner"><button type="button" class="pda-group-btn" onclick="pdaToggleGroup(\'' +
                 jsAttr(g.title) + '\')" aria-expanded="' + (isClosed ? 'false' : 'true') + '">' +
                 sign + ' ' + esc(g.title) + ' · ' + g.keys.length + '</button></span>';
            h += '</th></tr>';
            if (isClosed) return;
            g.keys.forEach(function (p) {
                var diff = (state.mode === 1) && differs(p, shown);
                h += '<tr' + (diff ? ' class="pda-diff-row"' : '') + '>';
                h += '<td class="pda-param-name" title="' + esc(p) + '">' + esc(p) + '</td>';
                shown.forEach(function (m) {
                    var val = m.params[p] || '—';
                    h += '<td title="' + esc(val) + '">' + esc(val) + '</td>';
                });
                h += '</tr>';
            });
        });
        h += '</tbody></table></div>';
        box.innerHTML = h;
    }

    /* ---------------- 渲染：已选区（与型号计数同行，替代底部栏） ---------------- */

    /* 已选区始终占位（即使未选型号也保留同一行高度），
       避免勾选后工具条变高导致下方表格整体下移。 */
    function renderSelectedArea() {
        var box = $('pdaSelectedArea');
        if (!box) return;
        box.style.display = 'flex';
        var n = state.selected.length;
        var h = '<b class="pda-sel-count">\u5df2\u9009 ' +
                n + '/' + MAX_COMPARE + '</b>';
        h += '<div class="pda-sel-chips">';
        state.selected.forEach(function (s) {
            h += '<button type="button" onclick="pdaToggleSelect(\'' + jsAttr(s) + '\')">' +
                 esc(s) + ' \u00d7</button>';
        });
        h += '</div>';
        h += '<button type="button" class="pda-btn pda-btn-mini" onclick="pdaClearSelected()"' +
             (n ? '' : ' disabled') + '>\u6e05\u7a7a</button>';
        if (state.mode === 1) {
            h += '<button type="button" class="pda-btn pda-btn-mini pda-btn-primary" onclick="pdaSetMode(0)">\u8fd4\u56de\u66f4\u6362</button>';
        } else {
            var dis = n < 2 ? ' disabled' : '';
            h += '<button type="button" class="pda-btn pda-btn-mini pda-btn-primary"' + dis +
                 ' onclick="pdaSetMode(1)">\u5f00\u59cb\u5bf9\u6bd4</button>';
        }
        box.innerHTML = h;
    }

    /* ---------------- 详情抽屉 ---------------- */

    function findModel(sub) {
        var found = null;
        models().forEach(function (m) { if (m.sub === sub) found = m; });
        return found;
    }

    /* 11 个变体的 intro/features/apps 为空，回落到同系列首个非空条目 */
    function introSourceFor(m) {
        if (m.intro || m.features || m.apps) return m;
        var base = null;
        models().forEach(function (x) {
            if (!base && x.main === m.main && (x.intro || x.features || x.apps)) base = x;
        });
        return base || m;
    }

    function pdaOpenDetail(sub) {
        var m = findModel(sub);
        if (!m) return;
        state.detail = m;
        renderDetail();
        var ov = $('pdaDetailOverlay');
        if (ov) {
            ov.classList.add('active');
            var body = $('pdaDetailBody');
            if (body) body.scrollTop = 0;
        }
    }

    function renderDetail() {
        var m = state.detail;
        var box = $('pdaDetailBody');
        if (!m || !box) return;
        var title = $('pdaDetailTitle');
        if (title) title.textContent = m.sub;

        var src = introSourceFor(m);
        var h = '<div class="pda-detail-meta">';
        h += '<div><b>系列</b><span>' + esc(m.main || '—') + '</span></div>';
        if (m.name) h += '<div><b>品名</b><span>' + esc(m.name) + '</span></div>';
        h += '</div>';

        if (src.intro) {
            h += '<div class="pda-detail-block"><h4>产品简介</h4><p>' +
                 esc(src.intro).replace(/\n/g, '<br>') + '</p></div>';
        }
        if (src.features) {
            h += '<div class="pda-detail-block"><h4>产品特点</h4><p>' +
                 esc(src.features).replace(/\n/g, '<br>') + '</p></div>';
        }
        if (src.apps) {
            h += '<div class="pda-detail-block"><h4>应用场景</h4><p>' +
                 esc(src.apps).replace(/\n/g, '<br>') + '</p></div>';
        }
        if (src !== m) {
            h += '<div class="pda-detail-note">简介/特点/场景取自同系列基准型号 ' +
                 esc(src.sub) + '</div>';
        }

        var d = data();
        var keys = (d && d.paramOrder) || [];
        for (var i = 0; i < GROUP_STARTS.length; i++) {
            var start = GROUP_STARTS[i];
            var end = (i + 1 < GROUP_STARTS.length) ? GROUP_STARTS[i + 1] : keys.length;
            var gKeys = keys.slice(start, end);
            h += '<details class="pda-detail-group" open><summary>' + esc(GROUP_NAMES[i]) +
                 ' · ' + gKeys.length + '</summary>';
            gKeys.forEach(function (p) {
                h += '<div class="pda-detail-spec"><b>' + esc(p) + '</b><span>' +
                     esc(m.params[p] || '—').replace(/\n/g, '<br>') + '</span></div>';
            });
            h += '</details>';
        }

        box.innerHTML = h;
    }

    function pdaCloseDetail() {
        var ov = $('pdaDetailOverlay');
        if (ov) ov.classList.remove('active');
        state.detail = null;
    }

    /* ---------------- 导出 CSV ---------------- */

    function pdaExportCsv() {
        var shown = shownModels();
        if (!shown.length) return;
        var groups = buildGroups(shown);
        var rows = [];
        var head = ['参数项'];
        shown.forEach(function (m) { head.push(m.sub); });
        rows.push(head);
        groups.forEach(function (g) {
            rows.push(['【' + g.title + '】', '']);
            g.keys.forEach(function (p) {
                var row = [p];
                shown.forEach(function (m) { row.push(m.params[p] || '—'); });
                rows.push(row);
            });
        });

        var csv = rows.map(function (row) {
            return row.map(function (v) {
                return '"' + String(v).replace(/"/g, '""') + '"';
            }).join(',');
        }).join('\r\n');

        var blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = 'PDA-comparison.csv';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    }

    /* ---------------- 交互入口 ---------------- */

    function pdaSetMode(i) {
        i = parseInt(i, 10);
        if (isNaN(i) || i < 0 || i > 1) return;
        if (i === 1 && state.selected.length < 2) return;
        state.mode = i;
        if (i !== 1) state.diffOnly = false;
        renderBody();
        var sc = document.querySelector('.pda-table-scroll');
        if (sc && sc.scrollTop) sc.scrollTop = 0;
    }

    function pdaFilterChange(key, value) {
        if (key && state.filters.hasOwnProperty(key)) state.filters[key] = value || '';
        computeFiltered();
        renderBody();
    }

    function pdaResetFilters() {
        state.query = '';
        var q = $('pdaSearch');
        if (q) q.value = '';
        FILTER_DEFS.forEach(function (f) { state.filters[f.key] = ''; });
        computeFiltered();
        renderBody();
    }

    function pdaOnSearch(v) {
        state.query = (v || '').trim();
        computeFiltered();
        renderBody();
    }

    function pdaToggleSelect(sub) {
        var i = state.selected.indexOf(sub);
        if (i !== -1) {
            state.selected.splice(i, 1);
        } else {
            /* 不存在的型号不能占用对比名额，否则会出现"已选 4/4 却只能对比 3 个" */
            if (!findModel(sub)) return;
            if (state.selected.length >= MAX_COMPARE) return;
            state.selected.push(sub);
        }
        if (state.mode === 1 && state.selected.length < 2) state.mode = 0;
        renderBody();
    }

    function pdaClearSelected() {
        state.selected = [];
        if (state.mode === 1) state.mode = 0;
        renderBody();
    }

    function pdaToggleDiff() {
        state.diffOnly = !state.diffOnly;
        var cb = $('pdaDiffOnly');
        if (cb) cb.checked = state.diffOnly;
        renderBody();
    }

    function pdaToggleGroup(title) {
        var i = state.closed.indexOf(title);
        if (i !== -1) state.closed.splice(i, 1);
        else state.closed.push(title);
        renderBody();
    }

    function pdaToggleSheet() {
        state.sheet = !state.sheet;
        var bar = $('pdaFilterBar');
        if (bar) {
            if (state.sheet) bar.classList.add('pda-sheet-open');
            else bar.classList.remove('pda-sheet-open');
        }
    }

    /* ---------------- 启动 ---------------- */

    function pdaInit() {
        if (booted) return;
        if (!data()) return;
        booted = true;
        state.mode = DEFAULT_MODE;
        FILTER_DEFS.forEach(function (f) { state.filters[f.key] = ''; });
        computeFiltered();
        renderBody();
    }

    /* 兼容旧调用（index.html 原 onchange 使用 pdaApplyFilters） */
    function pdaApplyFilters() {
        computeFiltered();
        renderBody();
    }

    /* ---------------- 暴露 ---------------- */

    window.pdaInit = pdaInit;
    window.pdaApplyFilters = pdaApplyFilters;
    window.pdaSetMode = pdaSetMode;
    window.pdaFilterChange = pdaFilterChange;
    window.pdaResetFilters = pdaResetFilters;
    window.pdaOnSearch = pdaOnSearch;
    window.pdaToggleSelect = pdaToggleSelect;
    window.pdaClearSelected = pdaClearSelected;
    window.pdaToggleDiff = pdaToggleDiff;
    window.pdaToggleGroup = pdaToggleGroup;
    window.pdaToggleSheet = pdaToggleSheet;
    window.pdaOpenDetail = pdaOpenDetail;
    window.pdaCloseDetail = pdaCloseDetail;
    window.pdaExportCsv = pdaExportCsv;

    /* 供探针脚本断言 */
    window.PDA_UI = {
        state: state,
        pdaIpValue: pdaIpValue,
        pdaNfcText: pdaNfcText,
        pdaOcrText: pdaOcrText,
        pdaCpuValue: pdaCpuValue,
        pdaMemValue: pdaMemValue,
        summaryOf: summaryOf,
        MAX_COMPARE: MAX_COMPARE,
        DEFAULT_MODE: DEFAULT_MODE,
        GROUP_STARTS: GROUP_STARTS,
        GROUP_NAMES: GROUP_NAMES,
        FILTER_DEFS: FILTER_DEFS,
        SUMMARY_COLS: SUMMARY_COLS,
        computeFiltered: computeFiltered,
        buildGroups: buildGroups,
        introSourceFor: introSourceFor,
        differs: differs,
        findModel: findModel
    };
})();
