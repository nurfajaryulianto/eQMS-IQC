// ============================================================
// js/material/inspection-log.js — IQC Material: Inspection Log Tab
// Menggantikan tab Spreadsheet (yang mengacu ke Google Sheets).
// Data diambil langsung dari Supabase melalui api.js.
// ============================================================

import { apiGetInspectionData, apiGetUsers, apiGetAssignments, apiUpdateInspection, apiDeleteInspection, apiConsolidateDuplicateInspections } from './api.js';
import { exportInspectionLogToExcel } from './export.js';

// ─── STATE ───────────────────────────────────────────────────
let allInspectionLog = [];
let currentPage      = 1;
let pageLimit        = 25;
let currentFilters   = {};
let appUsersList     = [];
let nikToNameMap     = {};

// ─── INIT ─────────────────────────────────────────────────────
export async function initInspectionLog() {
    setupFilters();
    await apiConsolidateDuplicateInspections();
    await loadInspectionLog();
}

function setupFilters() {
    const today = toLocalDateStr(new Date());
    const thirtyDaysDate = new Date();
    thirtyDaysDate.setDate(thirtyDaysDate.getDate() - 30);
    const thirtyDays = toLocalDateStr(thirtyDaysDate);

    const startEl = document.getElementById('ilog-start');
    const endEl   = document.getElementById('ilog-end');
    if (startEl && !startEl.value) {
        startEl.value = thirtyDays;
        startEl.dataset.isDefault = 'true';
    }
    if (endEl && !endEl.value) {
        endEl.value = today;
        endEl.dataset.isDefault = 'true';
    }

    if (startEl && !startEl.dataset.bound) {
        startEl.dataset.bound = 'true';
        startEl.addEventListener('change', () => { startEl.dataset.isDefault = 'false'; });
    }
    if (endEl && !endEl.dataset.bound) {
        endEl.dataset.bound = 'true';
        endEl.addEventListener('change', () => { endEl.dataset.isDefault = 'false'; });
    }
}

// ─── LOAD ─────────────────────────────────────────────────────
export async function loadInspectionLog(resetPage = true) {
    if (resetPage) currentPage = 1;

    const tbody      = document.getElementById('ilog-tbody');
    const countEl    = document.getElementById('ilog-count');
    const paginEl    = document.getElementById('ilog-pagination');

    if (tbody) tbody.innerHTML = `
        <tr><td colspan="11" style="padding:40px;text-align:center;color:#94a3b8;font-size:13px;">
            <span class="material-symbols-outlined" style="font-size:28px;display:block;margin-bottom:8px;color:#34d399;">hourglass_top</span>
            Memuat data inspeksi...
        </td></tr>`;

    const startEl = document.getElementById('ilog-start');
    const endEl   = document.getElementById('ilog-end');
    const descVal = document.getElementById('ilog-desc')?.value?.trim() || '';

    // Jika user mencari spesifik deskripsi material dan tanggal awal belum pernah diubah secara manual dari default 30 hari,
    // jangan batasi startDate ke 30 hari terakhir agar record historis material tersebut tetap ditemukan.
    let effStartDate = startEl?.value || '';
    if (descVal && startEl?.dataset?.isDefault === 'true') {
        effStartDate = '';
    }

    currentFilters = {
        startDate:      effStartDate,
        endDate:        endEl?.value || '',
        inspectionType: document.getElementById('ilog-type')?.value  || '',
        inspectorNik:   document.getElementById('ilog-inspector')?.value || '',
        fileFilter:     document.getElementById('ilog-file-filter')?.value || 'all',
        materialDesc:   descVal,
        page:           currentPage,
        limit:          pageLimit,
    };

    try {
        // Load users from app_users to map NIK -> Name and Material Type -> Inspectors
        try {
            const uRes = await apiGetUsers();
            appUsersList = uRes.data || [];
            nikToNameMap = {};
            appUsersList.forEach(u => {
                const name = (u.display_name || u.name || u.nik || '').trim();
                if (u.nik) nikToNameMap[String(u.nik).trim()] = name;
            });
        } catch (_) { /* non-fatal fallback */ }

        const result = await apiGetInspectionData(currentFilters);
        allInspectionLog = result.data || [];
        const total = result.total || 0;

        if (countEl) countEl.textContent = `${total} record`;
        renderInspectionLog(allInspectionLog);
        renderPagination(total, paginEl);

    } catch (err) {
        console.error('loadInspectionLog error:', err);
        if (tbody) tbody.innerHTML = `
            <tr><td colspan="11" style="padding:40px;text-align:center;color:#f87171;">
                Gagal memuat data: ${esc(err.message)}
            </td></tr>`;
    }
}

// ─── RENDER TABLE ─────────────────────────────────────────────
function renderInspectionLog(data) {
    const tbody = document.getElementById('ilog-tbody');
    if (!tbody) return;

    if (!data.length) {
        tbody.innerHTML = `
            <tr><td colspan="11" style="padding:48px;text-align:center;color:rgba(255,255,255,0.35);">
                <span class="material-symbols-outlined" style="font-size:36px;display:block;margin-bottom:8px;">search_off</span>
                Tidak ada data inspeksi untuk filter ini.
            </td></tr>`;
        return;
    }

    tbody.innerHTML = data.map((d, i) => {
        // --- Date: d.inspection_date is a JS Date object (converted in api.js)
        let dateFmt = '—';
        const rawDate = d.inspection_date || d.created_at;
        if (rawDate instanceof Date && !isNaN(rawDate.getTime())) {
            dateFmt = rawDate.toLocaleDateString('id-ID', { day:'2-digit', month:'short', year:'numeric' });
        } else if (rawDate) {
            const s = String(rawDate);
            const iso = s.length >= 10 ? s.substring(0,10) : s;
            const pts = iso.split(/[-/]/);
            if (pts.length === 3) {
                let y = Number(pts[0]), m = Number(pts[1]), dy = Number(pts[2]);
                if (pts[0].length <= 2 && pts[2].length === 4) { y = Number(pts[2]); m = Number(pts[1]); dy = Number(pts[0]); }
                if (y < 100) y += 2000;
                if (y > 1900 && m >= 1 && m <= 12 && dy >= 1 && dy <= 31) {
                    dateFmt = new Date(y, m-1, dy).toLocaleDateString('id-ID', { day:'2-digit', month:'short', year:'numeric' });
                }
            }
        }

        // --- Inspector resolution: prioritaskan inspector aktual dari row inspeksi
        const rawNik = (d.inspector_nik || '').trim();
        const actualName = nikToNameMap[rawNik] || d.inspector_name || rawNik;
        let inspDisplay = actualName || '—';
        let inspTitle = actualName || '—';

        if (!actualName) {
            const matType = (d.inspection_type || '').toUpperCase().trim();
            const matName = (d.material_name || '').toUpperCase().trim();
            let assignedInspectors = [];
            if (matType && matType !== 'RAW MATERIAL') {
                assignedInspectors = appUsersList.filter(u => {
                    const uAssign = (u.material_assignment || '').toUpperCase();
                    return u.role === 'inspector' && (uAssign.includes(matType) || uAssign === 'ALL');
                });
            } else if (matName) {
                let inferredType = '';
                if (matName.includes('LTH') || matName.includes('LEATHER')) inferredType = 'LEATHER';
                else if (matName.includes('TXT') || matName.includes('TEXTILE')) inferredType = 'TEXTILE';
                else if (matName.includes('SYN') || matName.includes('PU') || matName.includes('SUEDE')) inferredType = 'SYNTHETIC';
                if (inferredType) {
                    assignedInspectors = appUsersList.filter(u => {
                        const uAssign = (u.material_assignment || '').toUpperCase();
                        return u.role === 'inspector' && (uAssign.includes(inferredType) || uAssign === 'ALL');
                    });
                }
            }
            if (assignedInspectors.length > 0) {
                const names = assignedInspectors.map(u => (u.display_name || u.name || u.nik || '').trim()).filter(Boolean);
                inspDisplay = names.join(', ');
                inspTitle = names.join(' / ');
            }
        }

        const ok    = Number(d.ok)     || 0;
        const noQty = Number(d.no_qty) || 0;
        const total = ok + noQty;
        const passRate = total > 0 ? ((ok / total) * 100).toFixed(0) + '%' : '—';

        const statusLower = String(d.status || '').toLowerCase().trim();
        let statusColor = '#34d399';
        let statusBg = 'rgba(16,185,129,0.15)';
        let statusBorder = 'rgba(16,185,129,0.3)';
        let statusText = 'PASSED';
        if (statusLower === 'fail' || statusLower === 'failed' || noQty > 0) {
            statusColor = '#f87171';
            statusBg = 'rgba(239,68,68,0.15)';
            statusBorder = 'rgba(239,68,68,0.3)';
            statusText = 'REJECT/DEFECT';
        } else if (statusLower === 'in-progress' || statusLower === 'in progress' || statusLower === 'pending') {
            statusColor = '#fbbf24';
            statusBg = 'rgba(245,158,11,0.15)';
            statusBorder = 'rgba(245,158,11,0.3)';
            statusText = 'ON HOLD';
        }

        const typeBadge = (type) => {
            const rawType = (type || '').trim();
            const upper = rawType.toUpperCase();
            let c = '#94a3b8';
            let label = rawType || '—';

            if (upper.includes('RAW')) {
                c = '#10b981';
                label = 'Raw Material';
            } else if (upper.includes('ROLLING')) {
                c = '#06b6d4';
                label = 'Rolling Inspection';
            } else if (upper.includes('LAMINATING') || upper.includes('LAM')) {
                c = '#f59e0b';
                label = 'Laminating';
            } else if (upper.includes('BONDING')) {
                c = '#f43f5e';
                label = 'Bonding Test';
            } else {
                const typeColors = {
                    'LEATHER': '#10b981', 'TEXTILE': '#a78bfa',
                    'SYNTHETIC': '#f59e0b', 'RUBBER': '#f87171', 'PACKAGING': '#34d399',
                };
                c = typeColors[upper] || '#94a3b8';
            }

            return `<span style="font-size:10px;font-weight:700;padding:2px 7px;border-radius:99px;background:${c}22;color:${c};border:1px solid ${c}44;display:inline-block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%;">` + esc(label) + `</span>`;
        };

        const badges = [];
        const safeBondUrl = safeHref(d.bonding_test_url);
        if (safeBondUrl) {
            badges.push(`<a href="${safeBondUrl}" target="_blank" rel="noopener noreferrer"
                style="display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:6px;background:rgba(59,130,246,0.15);border:1px solid rgba(59,130,246,0.35);color:#60a5fa;text-decoration:none;transition:all 0.15s;"
                title="Buka Dokumen Bonding Test"
                onmouseover="this.style.background='rgba(59,130,246,0.3)'" onmouseout="this.style.background='rgba(59,130,246,0.15)'">
                <span class="material-symbols-outlined" style="font-size:15px;">science</span>
            </a>`);
        }
        const safeEvUrl = safeHref(d.evidence_url);
        if (safeEvUrl && d.evidence_url !== d.bonding_test_url) {
            badges.push(`<a href="${safeEvUrl}" target="_blank" rel="noopener noreferrer"
                style="display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:6px;background:rgba(16,185,129,0.15);border:1px solid rgba(16,185,129,0.35);color:#34d399;text-decoration:none;transition:all 0.15s;"
                title="Buka Foto Bukti"
                onmouseover="this.style.background='rgba(16,185,129,0.3)'" onmouseout="this.style.background='rgba(16,185,129,0.15)'">
                <span class="material-symbols-outlined" style="font-size:15px;">image</span>
            </a>`);
        }
        const filesHtml = badges.length > 0
            ? `<div style="display:inline-flex;gap:5px;justify-content:center;align-items:center;flex-direction:row;">${badges.join('')}</div>`
            : `<span style="color:rgba(255,255,255,0.25);font-size:11px;">—</span>`;

        const isInProgress = String(d.status || '').toLowerCase().includes('progress');
        const continueBtn = isInProgress
            ? `<a href="index.html?po=${encodeURIComponent(d.po_no || d.po_number || '')}&id=${d.master_data_id || ''}&type=${encodeURIComponent(String(d.inspection_type || '').toLowerCase().includes('roll') ? 'rolling' : (String(d.inspection_type || '').toLowerCase().includes('lam') ? 'laminating' : (String(d.inspection_type || '').toLowerCase().includes('bond') ? 'bonding' : 'raw')))}"
                title="Lanjutkan di Form Inspeksi"
                style="background:rgba(16,185,129,0.15);border:1px solid rgba(16,185,129,0.3);color:#34d399;border-radius:6px;padding:3px 6px;cursor:pointer;display:inline-flex;align-items:center;text-decoration:none;transition:all 0.15s;"
                onmouseover="this.style.background='rgba(16,185,129,0.3)'" onmouseout="this.style.background='rgba(16,185,129,0.15)'">
                <span class="material-symbols-outlined" style="font-size:14px;">open_in_new</span>
            </a>`
            : '';

        const actionHtml = `
            <div style="display:flex;gap:4px;justify-content:center;align-items:center;">
                ${continueBtn}
                <button type="button" onclick="window.editInspectionRow(${d.id})" title="Edit Data Inspeksi"
                    style="background:rgba(59,130,246,0.15);border:1px solid rgba(59,130,246,0.3);color:#60a5fa;border-radius:6px;padding:3px 6px;cursor:pointer;display:inline-flex;align-items:center;transition:all 0.15s;"
                    onmouseover="this.style.background='rgba(59,130,246,0.3)'" onmouseout="this.style.background='rgba(59,130,246,0.15)'">
                    <span class="material-symbols-outlined" style="font-size:14px;">edit</span>
                </button>
                <button type="button" onclick="window.deleteInspectionRow(${d.id}, '${esc(d.po_no || d.po_number || '')}')" title="Hapus Data Inspeksi"
                    style="background:rgba(239,68,68,0.15);border:1px solid rgba(239,68,68,0.3);color:#f87171;border-radius:6px;padding:3px 6px;cursor:pointer;display:inline-flex;align-items:center;transition:all 0.15s;"
                    onmouseover="this.style.background='rgba(239,68,68,0.3)'" onmouseout="this.style.background='rgba(239,68,68,0.15)'">
                    <span class="material-symbols-outlined" style="font-size:14px;">delete</span>
                </button>
            </div>
        `;

        const T  = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
        const TD = `padding:8px 6px;${T}`;

        const matCode = d.material_name || '—';
        const matDesc = d.material_description || d.item_description || '';
        const matFullTitle = matDesc || matCode;

        let adminPassAllBadge = '';
        if (d.executed_by || d.input_type === 'batch_pass_all') {
            const execName = d.executed_by || 'Admin';
            const reasonText = d.pass_reason ? `Alasan Pass All: ${d.pass_reason}` : 'Pass All Admin Bypass (CoA/Lab Test)';
            adminPassAllBadge = `<div style="font-size:9px;color:#c084fc;font-weight:600;margin-top:2px;display:flex;align-items:center;gap:3px;" title="${esc(reasonText)}">
                <span class="material-symbols-outlined" style="font-size:11px;">verified_user</span>Pass All by ${esc(execName)}
            </div>`;
        }

        return `<tr style="border-bottom:1px solid rgba(255,255,255,0.05);">
            <td style="${TD}color:rgba(255,255,255,0.5);font-size:11px;" title="${dateFmt}">${dateFmt}</td>
            <td style="${TD}font-weight:700;color:#fff;font-size:11px;" title="${esc(d.po_no || d.po_number || '')}">${esc(d.po_no || d.po_number || '—')}</td>
            <td style="${TD}" title="${esc(matFullTitle)}">
                <div style="color:#34d399;font-weight:700;font-size:11px;overflow:hidden;text-overflow:ellipsis;">${esc(matCode)}</div>
                ${matDesc && matDesc !== matCode ? `<div style="color:rgba(255,255,255,0.5);font-size:10px;overflow:hidden;text-overflow:ellipsis;">${esc(matDesc)}</div>` : ''}
            </td>
            <td style="${TD}">${typeBadge(d.inspection_type)}</td>
            <td style="${TD}color:rgba(255,255,255,0.9);font-size:11px;cursor:default;" title="${esc(inspTitle)}">
                <div style="overflow:hidden;text-overflow:ellipsis;">${esc(inspDisplay)}</div>
                ${adminPassAllBadge}
            </td>
            <td style="${TD}text-align:right;font-weight:700;color:#fff;font-size:11px;">${ok.toLocaleString('id-ID')}</td>
            <td style="${TD}text-align:right;font-weight:700;color:#f87171;font-size:11px;">${noQty.toLocaleString('id-ID')}</td>
            <td style="${TD}text-align:right;color:#94a3b8;font-size:11px;">${passRate}</td>
            <td style="${TD}text-align:center;"><span style="font-size:10px;font-weight:700;padding:3px 8px;border-radius:99px;background:${statusBg};color:${statusColor};border:1px solid ${statusBorder};white-space:nowrap;">${statusText}</span></td>
            <td style="padding:8px 4px;text-align:center;${T}">${filesHtml}</td>
            <td style="padding:8px 4px;text-align:center;">${actionHtml}</td>
        </tr>`;
    }).join('');
}

function renderPagination(total, container) {
    if (!container) return;
    if (total === 0) {
        container.innerHTML = '';
        return;
    }

    const totalPages = Math.ceil(total / pageLimit) || 1;
    const startRow = (currentPage - 1) * pageLimit + 1;
    const endRow = Math.min(currentPage * pageLimit, total);

    const pages = [];
    const prevDisabled = currentPage <= 1;
    pages.push(`<button onclick="ilogGoPage(${currentPage - 1})" ${prevDisabled ? 'disabled' : ''} style="padding:6px 12px;border-radius:8px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);color:${prevDisabled ? 'rgba(255,255,255,0.25)' : '#fff'};cursor:${prevDisabled ? 'not-allowed' : 'pointer'};font-size:12px;font-weight:600;display:flex;align-items:center;gap:4px;">‹ Prev</button>`);

    let startPage = Math.max(1, currentPage - 2);
    let endPage = Math.min(totalPages, currentPage + 2);
    if (currentPage <= 3) endPage = Math.min(5, totalPages);
    if (currentPage >= totalPages - 2) startPage = Math.max(1, totalPages - 4);

    if (startPage > 1) {
        pages.push(`<button onclick="ilogGoPage(1)" style="padding:6px 10px;border-radius:8px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);color:#fff;cursor:pointer;font-size:12px;">1</button>`);
        if (startPage > 2) pages.push(`<span style="color:rgba(255,255,255,0.3);padding:0 2px;">...</span>`);
    }

    for (let p = startPage; p <= endPage; p++) {
        const active = p === currentPage;
        pages.push(`<button onclick="ilogGoPage(${p})" style="padding:6px 12px;border-radius:8px;background:${active ? '#10b981' : 'rgba(255,255,255,0.06)'};border:1px solid ${active ? '#10b981' : 'rgba(255,255,255,0.1)'};color:#fff;cursor:pointer;font-size:12px;font-weight:${active ? '700' : '500'};box-shadow:${active ? '0 2px 8px rgba(16,185,129,0.35)' : 'none'};">${p}</button>`);
    }

    if (endPage < totalPages) {
        if (endPage < totalPages - 1) pages.push(`<span style="color:rgba(255,255,255,0.3);padding:0 2px;">...</span>`);
        pages.push(`<button onclick="ilogGoPage(${totalPages})" style="padding:6px 10px;border-radius:8px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);color:#fff;cursor:pointer;font-size:12px;">${totalPages}</button>`);
    }

    const nextDisabled = currentPage >= totalPages;
    pages.push(`<button onclick="ilogGoPage(${currentPage + 1})" ${nextDisabled ? 'disabled' : ''} style="padding:6px 12px;border-radius:8px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);color:${nextDisabled ? 'rgba(255,255,255,0.25)' : '#fff'};cursor:${nextDisabled ? 'not-allowed' : 'pointer'};font-size:12px;font-weight:600;display:flex;align-items:center;gap:4px;">Next ›</button>`);

    container.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;">
            <div style="font-size:12px;color:rgba(255,255,255,0.5);">
                Menampilkan <strong style="color:#fff;">${startRow} - ${endRow}</strong> dari <strong style="color:#34d399;">${total}</strong> data
            </div>
            <div style="display:flex;align-items:center;gap:12px;">
                <div style="display:flex;align-items:center;gap:6px;font-size:12px;color:rgba(255,255,255,0.5);">
                    <span>Baris per halaman:</span>
                    <select onchange="window.ilogSetPageLimit(this.value)" class="styled-input" style="padding:4px 8px;font-size:12px;width:auto;cursor:pointer;">
                        <option value="15" ${pageLimit === 15 ? 'selected' : ''}>15</option>
                        <option value="25" ${pageLimit === 25 ? 'selected' : ''}>25</option>
                        <option value="50" ${pageLimit === 50 ? 'selected' : ''}>50</option>
                        <option value="100" ${pageLimit === 100 ? 'selected' : ''}>100</option>
                    </select>
                </div>
                <div style="display:flex;gap:4px;align-items:center;">${pages.join('')}</div>
            </div>
        </div>
    `;
}

window.ilogGoPage = function(page) {
    currentPage = page;
    loadInspectionLog(false);
};

window.ilogSetPageLimit = function(limit) {
    pageLimit = parseInt(limit, 10) || 25;
    currentPage = 1;
    loadInspectionLog(false);
};

// ─── EXPORT ───────────────────────────────────────────────────
window.exportInspectionLog = async function() {
    const btn = document.getElementById('ilog-export-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Memuat...'; }

    try {
        // Load semua data (tanpa pagination) untuk export
        const result = await apiGetInspectionData({ ...currentFilters, page: 1, limit: 9999 });
        const enriched = (result.data || []).map(d => {
            const rawNik = (d.inspector_nik || '').trim();
            let inspName = nikToNameMap[rawNik] || d.inspector_name || rawNik;

            if (!inspName) {
                const matType = (d.inspection_type || '').toUpperCase().trim();
                const matName = (d.material_name || '').toUpperCase().trim();
                let assignedInspectors = [];
                if (matType && matType !== 'RAW MATERIAL') {
                    assignedInspectors = appUsersList.filter(u => {
                        const uAssign = (u.material_assignment || '').toUpperCase();
                        return u.role === 'inspector' && (uAssign.includes(matType) || uAssign === 'ALL');
                    });
                } else if (matName) {
                    let inferredType = '';
                    if (matName.includes('LTH') || matName.includes('LEATHER')) inferredType = 'LEATHER';
                    else if (matName.includes('TXT') || matName.includes('TEXTILE')) inferredType = 'TEXTILE';
                    else if (matName.includes('SYN') || matName.includes('PU') || matName.includes('SUEDE')) inferredType = 'SYNTHETIC';
                    if (inferredType) {
                        assignedInspectors = appUsersList.filter(u => {
                            const uAssign = (u.material_assignment || '').toUpperCase();
                            return u.role === 'inspector' && (uAssign.includes(inferredType) || uAssign === 'ALL');
                        });
                    }
                }
                if (assignedInspectors.length > 0) {
                    inspName = assignedInspectors.map(u => (u.display_name || u.name || u.nik || '').trim()).filter(Boolean).join(', ');
                }
            }

            return {
                ...d,
                inspector_nik: inspName || d.inspector_nik,
            };
        });

        exportInspectionLogToExcel(enriched);
    } catch (err) {
        alert('Gagal export: ' + err.message);
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = '⬇ Export Excel'; }
    }
};

// ─── HELPER ───────────────────────────────────────────────────
function esc(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function safeHref(url) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    try {
        const parsed = new URL(raw, window.location.origin);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            return esc(parsed.href);
        }
    } catch (_) { }
    return '';
}

function toLocalDateStr(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ─── EDIT & DELETE INSPECTION ACTIONS ─────────────────────────
window.editInspectionRow = function(id) {
    let item = (allInspectionLog || []).find(x => x.id === id);
    if (!item && Array.isArray(window.__allMasterData)) {
        for (const m of window.__allMasterData) {
            if (Array.isArray(m.material_inspections)) {
                const found = m.material_inspections.find(x => x.id === id);
                if (found) {
                    item = found;
                    break;
                }
            }
        }
    }
    if (!item) {
        alert('Data inspeksi tidak ditemukan.');
        return;
    }

    const modal = document.getElementById('modal-edit-inspection');
    if (!modal) return;

    document.getElementById('edit-insp-id').value = item.id;
    document.getElementById('edit-insp-ok').value = Number(item.ok) || 0;
    document.getElementById('edit-insp-fail').value = Number(item.no_qty) || 0;
    document.getElementById('edit-insp-status').value = item.status || 'done';
    document.getElementById('edit-insp-type').value = item.inspection_type || 'Raw Material';
    document.getElementById('edit-insp-inspector').value = item.inspector_nik || item.inspector_name || '';
    document.getElementById('edit-insp-leader').value = item.approved_by_leader || '';
    document.getElementById('edit-insp-notes').value = item.defect_notes || '';
    document.getElementById('edit-insp-evidence-url').value = item.evidence_url || '';
    document.getElementById('edit-insp-bonding-url').value = item.bonding_test_url || '';

    const subtitle = document.getElementById('edit-insp-subtitle');
    if (subtitle) {
        subtitle.textContent = `PO: ${item.po_no || item.po_number || '-'} | Material: ${item.material_description || item.item_description || item.material_name || '-'}`;
    }

    modal.style.display = 'flex';
};

window.closeEditInspectionModal = function() {
    const modal = document.getElementById('modal-edit-inspection');
    if (modal) modal.style.display = 'none';
};

window.saveEditInspection = async function(e) {
    if (e) e.preventDefault();
    const id = document.getElementById('edit-insp-id').value;
    if (!id) return;

    const ok = Number(document.getElementById('edit-insp-ok').value) || 0;
    const fail = Number(document.getElementById('edit-insp-fail').value) || 0;
    const status = document.getElementById('edit-insp-status').value || 'done';
    const inspection_type = document.getElementById('edit-insp-type').value.trim();
    const inspector_nik = document.getElementById('edit-insp-inspector').value.trim();
    const approved_by_leader = document.getElementById('edit-insp-leader').value.trim();
    const defect_notes = document.getElementById('edit-insp-notes').value.trim();
    const evidence_url = document.getElementById('edit-insp-evidence-url').value.trim();
    const bonding_test_url = document.getElementById('edit-insp-bonding-url').value.trim();

    try {
        await apiUpdateInspection(id, {
            ok,
            no_qty: fail,
            status,
            inspection_type,
            inspector_nik,
            approved_by_leader,
            defect_notes,
            evidence_url,
            bonding_test_url,
        });

        alert('Data inspeksi berhasil diperbarui!');
        window.closeEditInspectionModal();
        await loadInspectionLog(false);
        if (typeof window.loadMasterData === 'function') {
            await window.loadMasterData();
        }
    } catch (err) {
        console.error(err);
        alert('Gagal memperbarui data inspeksi: ' + err.message);
    }
};

window.deleteInspectionRow = async function(id, poNo) {
    if (!confirm(`Yakin ingin menghapus data inspeksi untuk PO "${poNo || id}"? Tindakan ini tidak dapat dibatalkan.`)) {
        return;
    }

    try {
        await apiDeleteInspection(id);
        alert('Data inspeksi berhasil dihapus!');
        await loadInspectionLog(false);
        if (typeof window.loadMasterData === 'function') {
            await window.loadMasterData();
        }
    } catch (err) {
        console.error(err);
        alert('Gagal menghapus data inspeksi: ' + err.message);
    }
};

window.resetInspectionLogFilters = function() {
    const today = toLocalDateStr(new Date());
    const thirtyDaysDate = new Date();
    thirtyDaysDate.setDate(thirtyDaysDate.getDate() - 30);
    const thirtyDays = toLocalDateStr(thirtyDaysDate);
    const startEl = document.getElementById('ilog-start');
    const endEl   = document.getElementById('ilog-end');
    const typeEl  = document.getElementById('ilog-type');
    const inspEl  = document.getElementById('ilog-inspector');
    const fileEl  = document.getElementById('ilog-file-filter');
    const descEl  = document.getElementById('ilog-desc');

    if (startEl) {
        startEl.value = thirtyDays;
        startEl.dataset.isDefault = 'true';
    }
    if (endEl) {
        endEl.value = today;
        endEl.dataset.isDefault = 'true';
    }
    if (typeEl) typeEl.value = '';
    if (inspEl) inspEl.value = '';
    if (fileEl) fileEl.value = 'all';
    if (descEl) descEl.value = '';

    window.loadInspectionLogTab();
};
