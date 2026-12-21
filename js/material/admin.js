// ============================================================
// js/material/admin.js — IQC Material: Admin Panel Logic
// ============================================================

import { requireMaterialRole, materialLogout, MATERIAL_TEST_MODE, MATERIAL_ROLES, supabase, nikToEmail } from './auth.js';
import { showAlert } from '../dialog.js';
import './inspection-log.js';
import {
    apiGetMasterData, apiUpdateMasterData, apiDeleteMasterData, apiBulkUpsertMasterData,
    apiPassAll, apiCancelPassAll, apiGetInspectionData, apiDeleteInspection,
    apiGetAssignments, apiSaveAssignment, apiDeleteAssignment,
    apiGetUsers, apiSaveUser, apiDeleteUser,
    apiSubmitClaim, apiGetClaims,
    getCurrentUserMeta, apiReleaseMaterialToProduction
} from './api.js';

// ─── STATE ───────────────────────────────────────────────────
let allMasterData = [];
let parsedFileData = [];
let currentUser = null;

// ─── MOCK DATA ────────────────────────────────────────────────
const MOCK_MASTER_DATA = [
    { po_number: 'PO-2025-001', material_name: 'Upper Leather — Type A', vendor_name: 'PT Sumber Makmur', uom: 'pcs', planned_qty: 500, status: 'pending', row_idx: 2 },
    { po_number: 'PO-2025-002', material_name: 'Outsole Rubber B-Grade', vendor_name: 'CV Karet Nusantara', uom: 'pcs', planned_qty: 300, status: 'pending', row_idx: 3 },
    { po_number: 'PO-2025-003', material_name: 'EVA Midsole Foam', vendor_name: 'PT Foam Indo', uom: 'pcs', planned_qty: 200, status: 'done', row_idx: 4 },
    { po_number: 'PO-2025-004', material_name: 'Textile Lace Flat 120cm', vendor_name: 'PT Sumber Makmur', uom: 'set', planned_qty: 400, status: 'pending', row_idx: 5 },
    { po_number: 'PO-2025-005', material_name: 'Thread Nylon 40 Black', vendor_name: 'CV Benang Jaya', uom: 'spool', planned_qty: 150, status: 'pending', row_idx: 6 },
];

// ─── INIT ─────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
    currentUser = await requireMaterialRole([MATERIAL_ROLES.ADMIN, MATERIAL_ROLES.SUPERVISOR, MATERIAL_ROLES.MANAGER]);
    if (!currentUser) return;

    window.__currentUserRole = currentUser.role;

    if (currentUser.role === 'supervisor' || currentUser.role === 'manager') {
        ['tab-master', 'tab-upload', 'tab-passall', 'tab-users'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.style.display = 'none';
        });
        window.switchTab('leadermonitor');
    }

    setupNavbar(currentUser);
    setupLogout();
    await loadMasterData();


    // Show mock ADF loader in test mode
    if (MATERIAL_TEST_MODE) {
        const mockCont = document.getElementById('mock-adf-load-container');
        if (mockCont) mockCont.style.display = 'block';
    }
});

function setupNavbar(user) {
    const el = document.getElementById('nav-user-name');
    if (el) el.textContent = user.name || user.nik || 'Admin';
}

function setupLogout() {
    const btn = document.getElementById('nav-logout-btn');
    if (btn) btn.addEventListener('click', async () => {
        if (confirm('Yakin ingin logout?')) {
            await materialLogout();
        }
    });
}

// ─── MASTER DATA TAB & PAGINATION ───────────────────────────
let masterCurrentPage = 1;
let masterPageSize = 25;
let expandedMasterRowIds = new Set();
let adminUserMap = {};

window.setMasterPage = function (page) {
    masterCurrentPage = page;
    renderMasterTable();
};

window.setMasterPageSize = function (size) {
    masterPageSize = parseInt(size, 10) || 25;
    masterCurrentPage = 1;
    renderMasterTable();
};

window.toggleMasterRowExpand = function (rowId) {
    const key = String(rowId);
    if (expandedMasterRowIds.has(key)) {
        expandedMasterRowIds.delete(key);
    } else {
        expandedMasterRowIds.add(key);
    }
    renderMasterTable();
};

window.loadMasterData = async function () {
    const tbody = document.getElementById('master-tbody');
    if (tbody) tbody.innerHTML = `<tr><td colspan="9" style="padding:40px;text-align:center;color:#94a3b8;font-size:13px;">Memuat data...</td></tr>`;

    try {
        if (Object.keys(adminUserMap).length === 0) {
            try {
                const uRes = await apiGetUsers();
                const users = uRes.data || [];
                users.forEach(u => {
                    const nik = (u.nik || '').trim();
                    const name = (u.display_name || u.name || u.nik || '').trim();
                    if (nik) adminUserMap[nik] = name;
                });
            } catch (e) {
                console.warn('Could not load users for inspector lookup:', e);
            }
        }

        if (MATERIAL_TEST_MODE) {
            allMasterData = MOCK_MASTER_DATA;
        } else {
            const result = await apiGetMasterData({ status: 'all', limit: 10000 });
            allMasterData = result.data || [];
        }
        window.__allMasterData = allMasterData;  // expose untuk Export Excel
        renderMasterTable();
        populatePassAllMaterialTypeFilter();
    } catch (err) {
        console.error(err);
        showToast('Gagal memuat data: ' + err.message, 'error');
        if (tbody) tbody.innerHTML = `<tr><td colspan="9" style="padding:40px;text-align:center;color:#dc2626;font-size:13px;">Gagal memuat data.</td></tr>`;
    }
};

window.applyMasterDataFilter = function () {
    masterCurrentPage = 1;
    renderMasterTable();
};

window.resetMasterDataFilters = function () {
    const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.value = val;
    };
    setVal('master-filter-start', '');
    setVal('master-filter-end', '');
    setVal('master-filter-type', '');
    setVal('master-filter-status', 'all');
    setVal('master-filter-inspector', '');
    setVal('master-filter-file', 'all');
    setVal('master-filter-desc', '');
    masterCurrentPage = 1;
    renderMasterTable();
};

window.renderMasterTable = function () {
    const startDate = document.getElementById('master-filter-start')?.value || '';
    const endDate = document.getElementById('master-filter-end')?.value || '';
    const filterType = (document.getElementById('master-filter-type')?.value || '').toLowerCase().trim();
    const filterStatus = document.getElementById('master-filter-status')?.value || 'all';
    const filterInspector = (document.getElementById('master-filter-inspector')?.value || '').toLowerCase().trim();
    const fileFilter = document.getElementById('master-filter-file')?.value || 'all';
    const rawDesc = (document.getElementById('master-filter-desc')?.value || '').trim();

    const tokens = rawDesc ? rawDesc.toLowerCase().split(/[\s,]+/).filter(Boolean) : [];

    const filtered = allMasterData.filter(d => {
        // 1. Status Filter
        if (filterStatus !== 'all') {
            const isDone = d.status === 'done' || Boolean(d.released_by);
            const isWaiting = Boolean(d.is_waiting_decision);
            const stepsDone = d.steps_completed || 0;
            const isStepProgress = !isDone && !isWaiting && (stepsDone > 0 || d.status === 'in-progress');
            const isPending = !isDone && !isWaiting && stepsDone === 0 && d.status !== 'in-progress';

            if (filterStatus === 'pending' && !isPending) return false;
            if (filterStatus === 'waiting-decision' && !isWaiting) return false;
            if (filterStatus === 'in-progress-steps' && !isStepProgress) return false;
            if (filterStatus === 'in-progress' && !(isWaiting || isStepProgress)) return false;
            if (filterStatus === 'done' && !isDone) return false;
        }

        // 2. Date Range Filter
        if (startDate || endDate) {
            const rawDate = d.receive_date || d.created_at || '';
            if (!rawDate) return false;
            const dateStr = String(rawDate).slice(0, 10);
            if (startDate && dateStr < startDate) return false;
            if (endDate && dateStr > endDate) return false;
        }

        // 3. Jenis Material / Inspeksi Filter
        if (filterType) {
            const matType = (d.material_type || '').toLowerCase();
            const insps = Array.isArray(d.material_inspections) ? d.material_inspections : [];
            const hasInspType = insps.some(i => (i.inspection_type || '').toLowerCase().includes(filterType));
            const hasStepDone = (filterType.includes('raw') && d.raw_done) ||
                (filterType.includes('laminat') && d.laminating_done) ||
                (filterType.includes('bond') && d.bonding_done);
            if (!matType.includes(filterType) && !hasInspType && !hasStepDone) {
                return false;
            }
        }

        // 4. Inspector NIK Filter
        if (filterInspector) {
            const insps = Array.isArray(d.material_inspections) ? d.material_inspections : [];
            const hasInspector = insps.some(i => (i.inspector_nik || '').toLowerCase().includes(filterInspector));
            const matchesUploader = (d.uploaded_by || '').toLowerCase().includes(filterInspector);
            if (!hasInspector && !matchesUploader) {
                return false;
            }
        }

        // 5. Filter Berkas
        if (fileFilter !== 'all') {
            const insps = Array.isArray(d.material_inspections) ? d.material_inspections : [];
            const hasBonding = insps.some(i => i.bonding_test_url && i.bonding_test_url.trim() !== '');
            const hasEvidence = insps.some(i => i.evidence_url && i.evidence_url.trim() !== '');
            const hasAnyFile = hasBonding || hasEvidence;

            if (fileFilter === 'has_file' && !hasAnyFile) return false;
            if (fileFilter === 'bonding' && !hasBonding) return false;
            if (fileFilter === 'evidence' && !hasEvidence) return false;
            if (fileFilter === 'no_file' && hasAnyFile) return false;
        }

        // 6. Deskripsi Material / Token search
        if (tokens.length > 0) {
            const haystack = `${d.po_number || ''} ${d.material_name || ''} ${d.material_description || ''} ${d.supplier_name || ''} ${d.vendor_name || ''} ${d.supplier || ''} ${d.product_code || ''} ${d.model_name || ''}`.toLowerCase();
            const matchesAllTokens = tokens.every(token => haystack.includes(token));
            if (!matchesAllTokens) return false;
        }

        return true;
    });

    window.__filteredMasterData = filtered;

    const countEl = document.getElementById('master-count');
    if (countEl) countEl.textContent = `${filtered.length} item`;

    const tbody = document.getElementById('master-tbody');
    const paginationEl = document.getElementById('master-pagination');
    if (!tbody) return;

    if (!filtered.length) {
        tbody.innerHTML = `<tr><td colspan="9" style="padding:48px;text-align:center;">
            <div style="color:#94a3b8;font-size:13px;display:flex;flex-direction:column;align-items:center;gap:6px;">
                <span class="material-symbols-outlined" style="font-size:32px;">inbox</span>
                Tidak ada data yang sesuai filter pencarian.
            </div></td></tr>`;
        if (paginationEl) paginationEl.innerHTML = '';
        return;
    }

    const totalPages = Math.ceil(filtered.length / masterPageSize) || 1;
    if (masterCurrentPage > totalPages) masterCurrentPage = totalPages;
    if (masterCurrentPage < 1) masterCurrentPage = 1;

    const startIdx = (masterCurrentPage - 1) * masterPageSize;
    const endIdx = Math.min(startIdx + masterPageSize, filtered.length);
    const pageItems = filtered.slice(startIdx, endIdx);

    tbody.innerHTML = pageItems.map(d => {
        const rowKey = String(d.id || d.row_idx);
        const insps = Array.isArray(d.material_inspections) ? d.material_inspections : [];
        const isExpanded = expandedMasterRowIds.has(rowKey);

        let badge;
        const isDone = d.status === 'done' || Boolean(d.released_by);
        const isWaiting = Boolean(d.is_waiting_decision);
        const stepsDone = d.steps_completed || 0;

        if (isDone) {
            badge = `<span style="font-size:11px;font-weight:700;padding:4px 10px;border-radius:99px;white-space:nowrap;display:inline-block;" class="badge-done" title="Passed & Released">Passed & Released</span>`;
        } else if (isWaiting) {
            badge = `<span style="font-size:11px;font-weight:700;padding:4px 10px;border-radius:99px;white-space:nowrap;display:inline-block;" class="badge-hold" title="On Hold (Pending Disposition)">⏸ On Hold</span>`;
        } else if (stepsDone > 0 || d.status === 'in-progress') {
            const stepLabel = stepsDone > 0 ? `In-Inspection (${stepsDone}/4)` : 'In-Inspection';
            badge = `<span style="font-size:11px;font-weight:700;padding:4px 10px;border-radius:99px;white-space:nowrap;display:inline-block;" class="badge-stage" title="In-Inspection">${stepLabel}</span>`;
        } else {
            badge = `<span style="font-size:11px;font-weight:700;padding:4px 10px;border-radius:99px;white-space:nowrap;display:inline-block;" class="badge-pending" title="Open (Belum Diinspeksi)">Open</span>`;
        }
        const hasInspection = d.raw_done || d.laminating_done || d.bonding_done || d.checked_qty > 0 || insps.length > 0;
        const claimBtn = hasInspection
            ? `<button onclick="window.openClaimModal(${d.row_idx || d.id})" title="Ajukan Klaim" style="background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.3);color:#f87171;border-radius:6px;padding:4px 7px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:all 0.15s;" onmouseover="this.style.background='rgba(239,68,68,0.22)'" onmouseout="this.style.background='rgba(239,68,68,0.12)'"><span class='material-symbols-outlined' style='font-size:14px;'>flag</span></button>`
            : `<span style='color:rgba(255,255,255,0.2);font-size:11px;'>—</span>`;
        const isPending = !isDone && !isWaiting && stepsDone === 0 && d.status !== 'in-progress';
        const releaseAdminBtn = !isDone
            ? `<button onclick="window.adminReleaseMasterRow('${d.id}','${esc(d.po_number)}','${esc(d.material_name)}')" title="Rilis ke Produksi (Ready to Deliver by Admin)" style="background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.35);color:#34d399;border-radius:6px;padding:4px 7px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:all 0.15s;" onmouseover="this.style.background='rgba(16,185,129,0.25)'" onmouseout="this.style.background='rgba(16,185,129,0.12)'"><span class='material-symbols-outlined' style='font-size:14px;'>local_shipping</span></button>`
            : `<span title="Dirilis oleh: ${esc(d.released_by || 'Admin')}&#10;Catatan: ${esc(d.release_notes || '—')}" style="color:#34d399;display:inline-flex;align-items:center;justify-content:center;padding:4px 6px;cursor:help;"><span class='material-symbols-outlined' style='font-size:16px;'>verified</span></span>`;
        const isPassAllOrDone = isDone;
        const cancelPassBtn = isPassAllOrDone
            ? `<button onclick="window.cancelPassAllMasterRow('${d.id}','${esc(d.po_number)}')" title="Batalkan Pass All / Release (Kembalikan ke Pending)" style="background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.3);color:#fbbf24;border-radius:6px;padding:4px 7px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:all 0.15s;" onmouseover="this.style.background='rgba(245,158,11,0.22)'" onmouseout="this.style.background='rgba(245,158,11,0.12)'"><span class='material-symbols-outlined' style='font-size:14px;'>undo</span></button>`
            : '';
        const editBtn = `<button onclick="window.editMasterRow('${d.id}')" title="Edit Master PO" style="background:rgba(96,165,250,0.1);border:1px solid rgba(96,165,250,0.3);color:#60a5fa;border-radius:6px;padding:4px 7px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:all 0.15s;" onmouseover="this.style.background='rgba(96,165,250,0.25)'" onmouseout="this.style.background='rgba(96,165,250,0.1)'"><span class='material-symbols-outlined' style='font-size:14px;'>edit</span></button>`;
        const deleteBtn = isPending
            ? `<button onclick="window.deleteMasterRow('${d.id}','${esc(d.po_number)}')" title="Hapus Master PO" style="background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.25);color:#f87171;border-radius:6px;padding:4px 7px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:all 0.15s;" onmouseover="this.style.background='rgba(239,68,68,0.2)'" onmouseout="this.style.background='rgba(239,68,68,0.08)'"><span class='material-symbols-outlined' style='font-size:14px;'>delete</span></button>`
            : '';
        const vendorName = (d.supplier_name && String(d.supplier_name).trim() !== '') ? String(d.supplier_name).trim() : (d.supplier || d.vendor_name || '—');
        const matDesc = (d.material_description || d.item_description || '').trim() || d.material_name || '—';
        const matCode = (d.material_name || '').trim();
        const matTitle = matDesc + (matCode && matCode !== matDesc ? ` (Kode: ${matCode})` : '');

        const canExpand = insps.length > 0 || d.status === 'done' || hasInspection;
        const expandBtn = canExpand
            ? `<button type="button" onclick="window.toggleMasterRowExpand('${rowKey}')" title="${isExpanded ? 'Tutup riwayat inspeksi' : (insps.length > 0 ? `Buka ${insps.length} log inspeksi` : 'Buka detail inspeksi')}"
                style="padding:3px 7px;border-radius:6px;background:${isExpanded ? 'rgba(16,185,129,0.25)' : 'rgba(16,185,129,0.1)'};border:1px solid ${isExpanded ? 'rgba(16,185,129,0.5)' : 'rgba(16,185,129,0.25)'};color:#34d399;cursor:pointer;display:inline-flex;align-items:center;gap:3px;font-size:11px;font-weight:700;transition:all 0.15s;"
                onmouseover="this.style.background='rgba(16,185,129,0.3)';this.style.borderColor='#34d399'" onmouseout="if(!${isExpanded}){this.style.background='rgba(16,185,129,0.1)';this.style.borderColor='rgba(16,185,129,0.25)'}">
                <span class="material-symbols-outlined" style="font-size:14px;transition:transform 0.2s;transform:${isExpanded ? 'rotate(90deg)' : 'none'};">chevron_right</span>
                <span>${insps.length > 0 ? insps.length : 'Log'}</span>
               </button>`
            : `<span style="color:rgba(255,255,255,0.18);font-size:11px;" title="Belum ada riwayat inspeksi">—</span>`;

        let mainRow = `<tr style="border-bottom:1px solid rgba(255,255,255,0.06); transition: background-color 0.2s; ${isExpanded ? 'background:rgba(16,185,129,0.04);' : ''}">
            <td style="padding:10px 4px;text-align:center;white-space:nowrap;">${expandBtn}</td>
            <td class="truncate" title="${esc(d.po_number)}" style="padding:10px 12px;font-weight:700;color:#ffffff;font-size:13px;">${esc(d.po_number)}</td>
            <td class="truncate" title="${esc(matTitle)}" style="padding:10px 12px;color:#34d399;font-weight:600;font-size:13px;">${esc(matDesc)}</td>
            <td class="truncate" title="${esc(vendorName)}" style="padding:10px 12px;color:rgba(255,255,255,0.7);font-size:13px;">${esc(vendorName)}</td>
            <td class="truncate" style="padding:10px 8px;color:rgba(255,255,255,0.55);font-size:12px;text-align:center;">${esc(d.uom)}</td>
            <td style="padding:10px 12px;color:#ffffff;font-size:13px;text-align:right;font-weight:700;white-space:nowrap;">${Number(d.planned_qty || d.batch_size || 0).toLocaleString('id-ID')}</td>
            <td style="padding:10px 8px;text-align:center;white-space:nowrap;">${badge}</td>
            <td style="padding:10px 8px;text-align:center;white-space:nowrap;">${claimBtn}</td>
            <td style="padding:10px 8px;text-align:center;white-space:nowrap;">
                <div style="display:flex;gap:4px;justify-content:center;align-items:center;white-space:nowrap;">${releaseAdminBtn}${cancelPassBtn}${editBtn}${deleteBtn}</div>
            </td>
        </tr>`;

        if (!isExpanded) {
            return mainRow;
        }

        return mainRow + renderMasterInspectionDetailRow(d, insps);
    }).join('');

    renderMasterPagination(totalPages, filtered.length, startIdx + 1, endIdx);
};

function renderMasterPagination(totalPages, totalRows, startRow, endRow) {
    const el = document.getElementById('master-pagination');
    if (!el) return;

    if (totalRows === 0) {
        el.innerHTML = '';
        return;
    }

    const pages = [];
    const prevDisabled = masterCurrentPage <= 1;
    pages.push(`<button onclick="window.setMasterPage(${masterCurrentPage - 1})" ${prevDisabled ? 'disabled' : ''} style="padding:6px 12px;border-radius:8px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);color:${prevDisabled ? 'rgba(255,255,255,0.25)' : '#fff'};cursor:${prevDisabled ? 'not-allowed' : 'pointer'};font-size:12px;font-weight:600;display:flex;align-items:center;gap:4px;">‹ Prev</button>`);

    let startPage = Math.max(1, masterCurrentPage - 2);
    let endPage = Math.min(totalPages, masterCurrentPage + 2);
    if (masterCurrentPage <= 3) endPage = Math.min(5, totalPages);
    if (masterCurrentPage >= totalPages - 2) startPage = Math.max(1, totalPages - 4);

    if (startPage > 1) {
        pages.push(`<button onclick="window.setMasterPage(1)" style="padding:6px 10px;border-radius:8px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);color:#fff;cursor:pointer;font-size:12px;">1</button>`);
        if (startPage > 2) pages.push(`<span style="color:rgba(255,255,255,0.3);padding:0 2px;">...</span>`);
    }

    for (let p = startPage; p <= endPage; p++) {
        const active = p === masterCurrentPage;
        pages.push(`<button onclick="window.setMasterPage(${p})" style="padding:6px 12px;border-radius:8px;background:${active ? '#10b981' : 'rgba(255,255,255,0.06)'};border:1px solid ${active ? '#10b981' : 'rgba(255,255,255,0.1)'};color:#fff;cursor:pointer;font-size:12px;font-weight:${active ? '700' : '500'};box-shadow:${active ? '0 2px 8px rgba(16,185,129,0.35)' : 'none'};">${p}</button>`);
    }

    if (endPage < totalPages) {
        if (endPage < totalPages - 1) pages.push(`<span style="color:rgba(255,255,255,0.3);padding:0 2px;">...</span>`);
        pages.push(`<button onclick="window.setMasterPage(${totalPages})" style="padding:6px 10px;border-radius:8px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);color:#fff;cursor:pointer;font-size:12px;">${totalPages}</button>`);
    }

    const nextDisabled = masterCurrentPage >= totalPages;
    pages.push(`<button onclick="window.setMasterPage(${masterCurrentPage + 1})" ${nextDisabled ? 'disabled' : ''} style="padding:6px 12px;border-radius:8px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);color:${nextDisabled ? 'rgba(255,255,255,0.25)' : '#fff'};cursor:${nextDisabled ? 'not-allowed' : 'pointer'};font-size:12px;font-weight:600;display:flex;align-items:center;gap:4px;">Next ›</button>`);

    el.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;">
            <div style="font-size:12px;color:rgba(255,255,255,0.5);">
                Menampilkan <strong style="color:#fff;">${startRow} - ${endRow}</strong> dari <strong style="color:#34d399;">${totalRows}</strong> PO
            </div>
            <div style="display:flex;align-items:center;gap:12px;">
                <div style="display:flex;align-items:center;gap:6px;font-size:12px;color:rgba(255,255,255,0.5);">
                    <span>Baris per halaman:</span>
                    <select onchange="window.setMasterPageSize(this.value)" class="styled-input" style="padding:4px 8px;font-size:12px;width:auto;cursor:pointer;">
                        <option value="15" ${masterPageSize === 15 ? 'selected' : ''}>15</option>
                        <option value="25" ${masterPageSize === 25 ? 'selected' : ''}>25</option>
                        <option value="50" ${masterPageSize === 50 ? 'selected' : ''}>50</option>
                        <option value="100" ${masterPageSize === 100 ? 'selected' : ''}>100</option>
                    </select>
                </div>
                <div style="display:flex;gap:4px;align-items:center;">${pages.join('')}</div>
            </div>
        </div>
    `;
}

function renderMasterInspectionDetailRow(d, insps) {
    const matDesc = (d.material_description || d.item_description || '').trim() || d.material_name || '—';

    if (!insps || insps.length === 0) {
        return `
        <tr class="master-expand-row" style="background:rgba(10,25,18,0.55);border-bottom:1px solid rgba(255,255,255,0.08);">
            <td colspan="9" style="padding:12px 18px;">
                <div style="background:rgba(15,28,46,0.65);border:1px solid rgba(16,185,129,0.3);border-radius:12px;padding:14px 18px;display:flex;align-items:center;justify-content:space-between;box-shadow:0 4px 16px rgba(0,0,0,0.3);">
                    <div style="display:flex;align-items:center;gap:12px;">
                        <div style="width:32px;height:32px;border-radius:8px;background:rgba(16,185,129,0.2);display:flex;align-items:center;justify-content:center;color:#34d399;">
                            <span class="material-symbols-outlined" style="font-size:20px;">verified</span>
                        </div>
                        <div>
                            <div style="font-size:13px;font-weight:700;color:#fff;">PO: <span style="color:#34d399;">${esc(d.po_number)}</span> — ${esc(matDesc)}</div>
                            <div style="font-size:12px;color:rgba(255,255,255,0.6);margin-top:2px;">
                                Status Material: <strong style="color:${d.status === 'done' ? '#34d399' : (d.is_waiting_decision ? '#fbbf24' : '#60a5fa')};">${esc(d.status === 'done' ? 'PASSED & RELEASED' : (d.is_waiting_decision ? 'ON HOLD (PENDING DISPOSITION)' : (d.steps_completed > 0 ? 'IN-INSPECTION' : (d.status || 'OPEN').toUpperCase())))}</strong>
                                ${d.released_by ? ` | Siap Kirim oleh: <strong style="color:#fff;">${esc(d.released_by)}</strong>` : ''}
                                ${d.release_notes ? ` | Catatan: <em>${esc(d.release_notes)}</em>` : ''}
                            </div>
                        </div>
                    </div>
                    <div style="font-size:11px;color:rgba(255,255,255,0.45);text-align:right;">
                        Diproses secara sistem (Pass All / Rilis Langsung)<br>Belum ada form inspeksi defect manual.
                    </div>
                </div>
            </td>
        </tr>`;
    }

    const totalInspected = insps.reduce((acc, cur) => acc + (Number(cur.ok || 0) + Number(cur.no_qty || 0)), 0);
    const totalOK = insps.reduce((acc, cur) => acc + Number(cur.ok || 0), 0);
    const totalFail = insps.reduce((acc, cur) => acc + Number(cur.no_qty || 0), 0);
    const overallRate = totalInspected > 0 ? ((totalOK / totalInspected) * 100).toFixed(1) + '%' : '100%';

    const subRowsHtml = insps.map((insp) => {
        const rawDate = insp.inspection_date || insp.created_at || '';
        let dateFmt = '—';
        if (rawDate) {
            const dt = new Date(rawDate);
            if (!isNaN(dt.getTime())) {
                dateFmt = dt.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) + ' ' +
                    dt.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
            } else {
                dateFmt = String(rawDate).slice(0, 16).replace('T', ' ');
            }
        }

        const ok = Number(insp.ok) || 0;
        const noQty = Number(insp.no_qty) || 0;
        const total = ok + noQty;
        const rate = total > 0 ? ((ok / total) * 100).toFixed(0) + '%' : '—';

        // Type badge
        const rawType = (insp.inspection_type || '').trim();
        const upper = rawType.toUpperCase();
        let c = '#94a3b8';
        let label = rawType || 'General';
        if (upper.includes('RAW')) { c = '#10b981'; label = 'Raw Material'; }
        else if (upper.includes('ROLLING')) { c = '#06b6d4'; label = 'Rolling Inspection'; }
        else if (upper.includes('LAMINAT') || upper.includes('LAM')) { c = '#f59e0b'; label = 'Laminating'; }
        else if (upper.includes('BONDING')) { c = '#f43f5e'; label = 'Bonding Test'; }
        else if (upper.includes('LEATHER')) { c = '#10b981'; }
        else if (upper.includes('TEXTILE')) { c = '#a78bfa'; }
        else if (upper.includes('SYNTHETIC')) { c = '#f59e0b'; }
        else if (upper.includes('RUBBER')) { c = '#f87171'; }
        const typeBadge = `<span style="font-size:10px;font-weight:700;padding:2px 8px;border-radius:99px;background:${c}22;color:${c};border:1px solid ${c}44;white-space:nowrap;">${esc(label)}</span>`;

        // Inspector / Pass all
        const rawNik = (insp.inspector_nik || '').trim();
        const resolvedName = adminUserMap[rawNik] || insp.inspector_name || rawNik || '—';
        let passAllBadge = '';
        if (insp.executed_by || insp.input_type === 'batch_pass_all') {
            const execName = insp.executed_by || 'Admin';
            passAllBadge = `<span style="display:inline-flex;align-items:center;gap:2px;font-size:9px;color:#c084fc;font-weight:600;margin-left:4px;" title="Pass All Bypass by ${esc(execName)}"><span class="material-symbols-outlined" style="font-size:11px;">verified_user</span>Pass All</span>`;
        }

        // Status badge
        const st = (insp.status || 'done').toLowerCase();
        let stColor = '#34d399';
        let stLabel = 'PASSED';
        if (st === 'fail' || st === 'failed' || noQty > 0) {
            stColor = '#f87171';
            stLabel = 'REJECT/DEFECT';
        } else if (st === 'in-progress' || st === 'pending') {
            stColor = '#fbbf24';
            stLabel = 'ON HOLD';
        }

        // Berkas (Files)
        const fileIcons = [];
        const safeBondUrl = safeHref(insp.bonding_test_url);
        if (safeBondUrl) {
            fileIcons.push(`<a href="${safeBondUrl}" target="_blank" rel="noopener noreferrer"
                style="display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:6px;background:rgba(59,130,246,0.15);border:1px solid rgba(59,130,246,0.35);color:#60a5fa;text-decoration:none;transition:all 0.15s;"
                title="Buka File Bonding Test di Google Drive">
                <span class="material-symbols-outlined" style="font-size:14px;">science</span>
            </a>`);
        }
        const safeEvUrl = safeHref(insp.evidence_url);
        if (safeEvUrl && insp.evidence_url !== insp.bonding_test_url) {
            fileIcons.push(`<a href="${safeEvUrl}" target="_blank" rel="noopener noreferrer"
                style="display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:6px;background:rgba(16,185,129,0.15);border:1px solid rgba(16,185,129,0.35);color:#34d399;text-decoration:none;transition:all 0.15s;"
                title="Buka Foto Bukti Kerusakan di Google Drive">
                <span class="material-symbols-outlined" style="font-size:14px;">image</span>
            </a>`);
        }
        const filesHtml = fileIcons.length > 0
            ? `<div style="display:inline-flex;gap:4px;align-items:center;">${fileIcons.join('')}</div>`
            : `<span style="color:rgba(255,255,255,0.25);font-size:11px;">—</span>`;

        // Defect notes
        const defectNotes = (insp.defect_notes && insp.defect_notes.trim() !== '')
            ? esc(insp.defect_notes)
            : `<span style="color:rgba(255,255,255,0.25);font-style:italic;">—</span>`;

        return `<tr style="border-bottom:1px solid rgba(255,255,255,0.04);background:rgba(255,255,255,0.01);">
            <td style="padding:8px 10px;color:rgba(255,255,255,0.7);font-size:11px;white-space:nowrap;">${dateFmt}</td>
            <td style="padding:8px 10px;">${typeBadge}</td>
            <td style="padding:8px 10px;color:#fff;font-size:11px;">
                <span style="font-weight:600;">${esc(resolvedName)}</span>${passAllBadge}
            </td>
            <td style="padding:8px 10px;text-align:right;font-weight:700;color:#34d399;font-size:11px;">${ok.toLocaleString('id-ID')}</td>
            <td style="padding:8px 10px;text-align:right;font-weight:700;color:${noQty > 0 ? '#f87171' : 'rgba(255,255,255,0.3)'};font-size:11px;">${noQty.toLocaleString('id-ID')}</td>
            <td style="padding:8px 10px;text-align:right;font-weight:600;color:#94a3b8;font-size:11px;">${rate}</td>
            <td style="padding:8px 10px;text-align:center;">
                <span style="font-size:10px;font-weight:700;color:${stColor};padding:2px 6px;border-radius:4px;background:${stColor}15;border:1px solid ${stColor}33;">${stLabel}</span>
            </td>
            <td style="padding:8px 10px;color:rgba(255,255,255,0.8);font-size:11px;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(insp.defect_notes || '')}">
                ${defectNotes}
            </td>
            <td style="padding:8px 10px;text-align:center;">${filesHtml}</td>
            <td style="padding:8px 10px;text-align:center;white-space:nowrap;">
                <div style="display:inline-flex;gap:4px;align-items:center;">
                    <button type="button" onclick="window.editInspectionRow(${insp.id})" title="Edit Data Inspeksi"
                        style="background:rgba(59,130,246,0.15);border:1px solid rgba(59,130,246,0.35);color:#60a5fa;border-radius:6px;padding:3px 6px;cursor:pointer;display:inline-flex;align-items:center;transition:all 0.15s;"
                        onmouseover="this.style.background='rgba(59,130,246,0.3)'" onmouseout="this.style.background='rgba(59,130,246,0.15)'">
                        <span class="material-symbols-outlined" style="font-size:13px;">edit</span>
                    </button>
                    <button type="button" onclick="window.deleteInspectionRow(${insp.id}, '${esc(d.po_number || '')}')" title="Hapus Data Inspeksi"
                        style="background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.3);color:#f87171;border-radius:6px;padding:3px 6px;cursor:pointer;display:inline-flex;align-items:center;transition:all 0.15s;"
                        onmouseover="this.style.background='rgba(239,68,68,0.25)'" onmouseout="this.style.background='rgba(239,68,68,0.12)'">
                        <span class="material-symbols-outlined" style="font-size:13px;">delete</span>
                    </button>
                </div>
            </td>
        </tr>`;
    }).join('');

    return `
    <tr class="master-expand-row" style="background:rgba(10,25,18,0.55);border-bottom:1px solid rgba(255,255,255,0.08);">
        <td colspan="9" style="padding:10px 16px 14px;">
            <div style="background:rgba(15,28,46,0.65);border:1px solid rgba(16,185,129,0.3);border-radius:12px;padding:12px 16px;box-shadow:0 4px 20px rgba(0,0,0,0.3);">
                <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid rgba(255,255,255,0.06);">
                    <div style="display:flex;align-items:center;gap:8px;">
                        <div style="width:24px;height:24px;border-radius:6px;background:rgba(16,185,129,0.2);display:flex;align-items:center;justify-content:center;color:#34d399;">
                            <span class="material-symbols-outlined" style="font-size:15px;">fact_check</span>
                        </div>
                        <div>
                            <span style="font-size:12px;font-weight:700;color:#fff;">Riwayat Inspeksi PO: </span>
                            <strong style="color:#34d399;font-size:12px;">${esc(d.po_number)}</strong>
                            <span style="font-size:11px;color:rgba(255,255,255,0.5);margin-left:6px;">(${esc(d.material_name)})</span>
                        </div>
                    </div>
                    <div style="display:flex;align-items:center;gap:12px;font-size:11px;color:rgba(255,255,255,0.6);">
                        <span>Total Cek: <strong style="color:#fff;">${totalInspected.toLocaleString('id-ID')}</strong> ${esc(d.uom)}</span>
                        <span>Total OK: <strong style="color:#34d399;">${totalOK.toLocaleString('id-ID')}</strong></span>
                        <span>Total Fail: <strong style="${totalFail > 0 ? 'color:#f87171;' : 'color:rgba(255,255,255,0.4);'}">${totalFail.toLocaleString('id-ID')}</strong></span>
                        <span>Overall Pass Rate: <strong style="color:#60a5fa;">${overallRate}</strong></span>
                    </div>
                </div>

                <div class="thin-scroll" style="overflow-x:auto;">
                    <table style="width:100%;min-width:850px;border-collapse:collapse;font-size:11px;">
                        <thead>
                            <tr style="color:rgba(255,255,255,0.45);font-size:10px;text-transform:uppercase;letter-spacing:0.04em;border-bottom:1px solid rgba(255,255,255,0.06);">
                                <th style="padding:6px 10px;text-align:left;">Tgl Inspeksi</th>
                                <th style="padding:6px 10px;text-align:left;">Jenis Inspeksi</th>
                                <th style="padding:6px 10px;text-align:left;">Inspector</th>
                                <th style="padding:6px 10px;text-align:right;">Qty OK</th>
                                <th style="padding:6px 10px;text-align:right;">Qty Fail</th>
                                <th style="padding:6px 10px;text-align:right;">Pass Rate</th>
                                <th style="padding:6px 10px;text-align:center;">Status</th>
                                <th style="padding:6px 10px;text-align:left;">Catatan Defect</th>
                                <th style="padding:6px 10px;text-align:center;">Berkas</th>
                                <th style="padding:6px 10px;text-align:center;">Aksi</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${subRowsHtml}
                        </tbody>
                    </table>
                </div>
            </div>
        </td>
    </tr>`;
}

// ─── MASTER DATA EDIT & DELETE ACTIONS ────────────────────────

window.editMasterRow = function (id) {
    const row = allMasterData.find(d => String(d.id) === String(id));
    if (!row) {
        showToast('Data PO tidak ditemukan.', 'error');
        return;
    }

    const modal = document.getElementById('modal-edit-master');
    if (!modal) return;

    document.getElementById('edit-master-id').value = row.id;
    document.getElementById('edit-master-po').value = row.po_number || '';
    document.getElementById('edit-master-status').value = row.status || 'pending';
    document.getElementById('edit-master-matname').value = row.material_name || '';
    document.getElementById('edit-master-vendor').value = (row.supplier_name && String(row.supplier_name).trim() !== '') ? String(row.supplier_name).trim() : (row.supplier || row.vendor_name || '');
    document.getElementById('edit-master-mattype').value = row.material_type || '';
    document.getElementById('edit-master-planned').value = row.planned_qty || row.batch_size || 0;
    document.getElementById('edit-master-uom').value = row.uom || '';

    modal.style.display = 'flex';
    requestAnimationFrame(() => {
        modal.style.opacity = '1';
        const box = modal.querySelector('.edit-master-box');
        if (box) box.style.transform = 'scale(1)';
    });
};

window.closeEditMasterModal = function () {
    const modal = document.getElementById('modal-edit-master');
    if (modal) {
        modal.style.opacity = '0';
        const box = modal.querySelector('.edit-master-box');
        if (box) box.style.transform = 'scale(0.95)';
        setTimeout(() => { modal.style.display = 'none'; }, 200);
    }
};

window.saveEditMasterRow = async function (e) {
    e.preventDefault();
    const id = document.getElementById('edit-master-id').value;
    if (!id) return;

    const po_number = document.getElementById('edit-master-po').value.trim();
    const status = document.getElementById('edit-master-status').value;
    const material_name = document.getElementById('edit-master-matname').value.trim();
    const supplier_name = document.getElementById('edit-master-vendor').value.trim();
    const material_type = document.getElementById('edit-master-mattype').value.trim();
    const batch_size = Number(document.getElementById('edit-master-planned').value) || 0;
    const uom = document.getElementById('edit-master-uom').value.trim();

    const saveBtn = document.getElementById('btn-save-master-edit');
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Menyimpan...'; }

    try {
        if (MATERIAL_TEST_MODE) {
            const idx = allMasterData.findIndex(d => String(d.id) === String(id));
            if (idx >= 0) {
                allMasterData[idx] = {
                    ...allMasterData[idx],
                    po_number, status, material_name, vendor_name: supplier_name, supplier_name, material_type, planned_qty: batch_size, batch_size, uom
                };
            }
        } else {
            await apiUpdateMasterData(id, {
                po_number,
                status,
                material_name,
                supplier_name,
                supplier: supplier_name,
                material_type,
                batch_size,
                uom
            });
            const idx = allMasterData.findIndex(d => String(d.id) === String(id));
            if (idx >= 0) {
                allMasterData[idx] = {
                    ...allMasterData[idx],
                    po_number, status, material_name, vendor_name: supplier_name, supplier_name, material_type, planned_qty: batch_size, batch_size, uom
                };
            }
        }

        window.closeEditMasterModal();
        renderMasterTable();
        showToast('Data PO berhasil diperbarui!', 'success');
    } catch (err) {
        console.error('saveEditMasterRow error:', err);
        showToast('Gagal memperbarui data: ' + err.message, 'error');
    } finally {
        if (saveBtn) { saveBtn.disabled = false; saveBtn.innerHTML = `<span class="material-symbols-outlined" style="font-size:16px;">save</span>Simpan Perubahan`; }
    }
};

window.deleteMasterRow = async function (id, poNumber) {
    if (!confirm(`Yakin ingin menghapus data PO "${poNumber}" dari Master Data?`)) {
        return;
    }

    try {
        setLoading(true, 'Menghapus data PO...');
        if (MATERIAL_TEST_MODE) {
            allMasterData = allMasterData.filter(d => String(d.id) !== String(id));
        } else {
            await apiDeleteMasterData(id);
            allMasterData = allMasterData.filter(d => String(d.id) !== String(id));
        }

        renderMasterTable();
        showToast(`PO ${poNumber} berhasil dihapus.`, 'success');
    } catch (err) {
        console.error('deleteMasterRow error:', err);
        showToast('Gagal menghapus data: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
};

window.adminReleaseMasterRow = async function (id, poNumber, materialName) {
    const reason = prompt(
        `Otorisasi Rilis ke Produksi (Ready to Deliver by Admin):\n\nNomor PO: ${poNumber}\nMaterial: ${materialName}\n\nMasukkan catatan/alasan rilis khusus oleh Admin (misal: CoA Vendor Valid / Disetujui SPV):`,
        'Disetujui Admin - Siap Kirim (CoA Valid)'
    );
    if (reason === null) return;
    if (!reason.trim()) {
        showToast('Catatan/alasan rilis oleh Admin wajib diisi.', 'error');
        return;
    }
    setLoading(true, 'Merilis material ke produksi...');
    try {
        const adminName = (currentUser?.name || currentUser?.nik || 'Admin') + ' (Admin)';
        await apiReleaseMaterialToProduction({
            masterDataId: id,
            releasedBy: adminName,
            releaseNotes: reason.trim()
        });
        showToast(`PO ${poNumber} berhasil dirilis ke produksi oleh Admin!`, 'success');
        await loadMasterData();
    } catch (err) {
        console.error('adminReleaseMasterRow error:', err);
        showToast('Gagal merilis material: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
};

window.cancelPassAllMasterRow = async function (id, poNumber) {
    if (!confirm(`Batalkan status Pass All / Rilis untuk PO "${poNumber}"?\n\nStatus PO dan tahapan inspeksi akan di-reset kembali ke "Pending" agar dapat diinspeksi ulang secara manual.`)) {
        return;
    }
    setLoading(true, 'Membatalkan Pass All & mereset status PO...');
    try {
        await apiCancelPassAll(id);
        showToast(`Pass All untuk PO ${poNumber} berhasil dibatalkan. Status kembali ke Pending.`, 'success');
        await loadMasterData();
    } catch (err) {
        console.error('cancelPassAllMasterRow error:', err);
        showToast('Gagal membatalkan Pass All: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
};

window.deleteInspectionRow = async function (inspId, poNumber) {
    if (!confirm(`Yakin ingin menghapus baris data inspeksi untuk PO "${poNumber || inspId}"?\n\nStatus PO akan dihitung ulang secara otomatis.`)) {
        return;
    }
    setLoading(true, 'Menghapus data inspeksi...');
    try {
        await apiDeleteInspection(inspId);
        showToast(`Data inspeksi PO ${poNumber} berhasil dihapus. Status PO telah diperbarui.`, 'success');
        await loadMasterData();
    } catch (err) {
        console.error('deleteInspectionRow error:', err);
        showToast('Gagal menghapus data inspeksi: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
};

// ─── UPLOAD TAB: GENERATE TEMPLATE ───────────────────────────

window.downloadTemplate = function () {
    const headers = [
        'Material Name', 'Material Description', 'UOM', 'Supplier',
        'Supplier Name', 'PO Area', 'Batch Size', 'Product Code',
        'Model Name', 'Bucket', 'Receive Date', 'PO Number',
        'Shipment Number', 'No BC', 'BC Type', 'Receive Number', 'Material Type'
    ];
    const example = '"RM.LTH.1070000003.00A","FP JUNIOR BUCK - 1.4-1.6MM","Square Feet","YOUNGIL LEATHER INDONESIA PT.","","RM-LKL",9605.5,"CU6620-001","NIKE COURT VISION MID - BLACK/BLACK","260525,260810","01-07-2026","1263026745,1263035401","YLI/DO/26/11490","105743","BC 2.7","111260042835","LEATHER"';
    const csv = headers.join(',') + '\n' + example + '\n';
    downloadCSV(csv, 'template_master_data_iqc_material.csv');
    showToast('Template berhasil didownload!', 'success');
};

function downloadCSV(content, filename) {
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
}

// ─── UPLOAD TAB: FILE HANDLING ────────────────────────────────

window.handleFileSelect = function (e) {
    const file = e.target.files[0];
    if (file) processFile(file);
};

window.handleDrop = function (e) {
    e.preventDefault();
    document.getElementById('drop-zone').classList.remove('drag-over');
    const file = e.dataTransfer.files[0];
    if (file) processFile(file);
};

window.handleDragOver = function (e) {
    e.preventDefault();
    document.getElementById('drop-zone').classList.add('drag-over');
};

window.handleDragLeave = function () {
    document.getElementById('drop-zone').classList.remove('drag-over');
};

function detectHeaderRow(sheet) {
    // Read the first 10 rows as a 2D array to find the header row
    const rawRows = XLSX.utils.sheet_to_json(sheet, { header: 1, range: 0, defval: '' });
    const targetKeys = new Set([
        'ponumber', 'materialname', 'pono', 'supplier', 'po', 'nomorpo', 'nopo',
        'materialcode', 'kodematerial', 'material', 'item', 'itemcode', 'itemdescription',
        'vendor', 'vendorname', 'materialdescription', 'deskripsi', 'namamaterial', 'batchsize', 'qty'
    ]);
    for (let i = 0; i < Math.min(rawRows.length, 10); i++) {
        const row = rawRows[i];
        if (Array.isArray(row)) {
            const hasHeaderKey = row.some(cell => {
                const s = String(cell || '').toLowerCase().replace(/[^a-z0-9]/g, '');
                return targetKeys.has(s);
            });
            if (hasHeaderKey) {
                return i;
            }
        }
    }
    return 0;
}

function processFile(file) {
    const validTypes = [
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-excel',
        'text/csv',
    ];
    if (!validTypes.includes(file.type) && !file.name.match(/\.(xlsx|xls|csv)$/i)) {
        showToast('Format file tidak didukung. Gunakan .xlsx, .xls, atau .csv', 'error');
        return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
        try {
            const data = new Uint8Array(e.target.result);
            const workbook = XLSX.read(data, { type: 'array', cellDates: true });
            const sheet = workbook.Sheets[workbook.SheetNames[0]];

            // Auto-detect header row index (handles both generated template at row 0 and ADF layout at row 1)
            const headerRowIndex = detectHeaderRow(sheet);
            parsedFileData = XLSX.utils.sheet_to_json(sheet, { range: headerRowIndex, defval: '' });

            document.getElementById('file-name').textContent = file.name;
            document.getElementById('file-rows').textContent = `${parsedFileData.length} baris data`;
            renderPreviewTable(parsedFileData.slice(0, 10));
            document.getElementById('file-preview').style.display = 'block';

        } catch (err) {
            showToast('Gagal memproses file: ' + err.message, 'error');
        }
    };
    reader.readAsArrayBuffer(file);
}

function renderPreviewTable(rows) {
    if (!rows.length) return;
    const table = document.getElementById('preview-table');
    const keys = Object.keys(rows[0]);

    table.innerHTML = `
        <thead>
            <tr style="background:rgba(255,255,255,0.02);border-bottom:1.5px solid rgba(255,255,255,0.08);">
                ${keys.map(k => `<th style="padding:8px 12px;text-align:left;font-size:11px;font-weight:700;color:rgba(255,255,255,0.45);white-space:nowrap;text-transform:uppercase;letter-spacing:0.04em;">${esc(k)}</th>`).join('')}
            </tr>
        </thead>
        <tbody>
            ${rows.map(row => `<tr style="border-bottom:1px solid rgba(255,255,255,0.04);">
                ${keys.map(k => `<td style="padding:7px 12px;font-size:12px;color:rgba(255,255,255,0.85);white-space:nowrap;">${esc(String(row[k]))}</td>`).join('')}
            </tr>`).join('')}
        </tbody>
    `;
}

window.clearFile = function () {
    parsedFileData = [];
    document.getElementById('file-input').value = '';
    document.getElementById('file-preview').style.display = 'none';
};

window.confirmUpload = async function () {
    if (!parsedFileData.length) { showToast('Tidak ada data untuk diupload.', 'error'); return; }

    if (!confirm(`Upload ${parsedFileData.length} baris data ke Database? Data dengan nomor PO yang sudah terdaftar di database akan ditolak/diabaikan.`)) return;

    setLoading(true, `Mengupload ${parsedFileData.length} baris...`);

    try {
        let inserted = 0;
        let rejected = [];

        if (MATERIAL_TEST_MODE) {
            await delay(1500);

            // Map existing POs + Receive Date + Material Name + Receive Number + Quantity in cache to check duplicates
            const existingMap = {};
            allMasterData.forEach(d => {
                if (d.po_number) {
                    const key = (d.po_number + '___' + (d.receive_date || '') + '___' + (d.material_name || '') + '___' + (d.receive_number || '') + '___' + (Number(d.planned_qty) || 0)).toLowerCase();
                    existingMap[key] = true;
                }
            });

            parsedFileData.forEach(row => {
                const po = String(row['PO Number'] || row.po_number || '').trim();
                const recDate = String(row['Receive Date'] || row.receive_date || '').trim();
                const matName = String(row['Material Name'] || row.material_name || '').trim();
                const recNum = String(row['Receive Number'] || row.receive_number || '').trim();
                const batchSize = Number(row['Batch Size'] || row.planned_qty) || 0;
                if (!po) return;

                const key = (po + '___' + recDate + '___' + matName + '___' + recNum + '___' + batchSize).toLowerCase();
                if (existingMap[key]) {
                    rejected.push(`${po} (${matName} Qty: ${batchSize} - Tgl: ${recDate || 'N/A'})`);
                } else {
                    existingMap[key] = true;
                    inserted++;
                    const supName = (row['Supplier Name'] || row.supplier_name || '').trim();
                    const sup = (row['Supplier'] || row.supplier || '').trim();
                    allMasterData.push({
                        po_number: po,
                        receive_date: recDate,
                        material_name: row['Material Name'] || row.material_name || '',
                        material_description: row['Material Description'] || row.material_description || '',
                        vendor_name: supName || sup || '',
                        supplier_name: supName || sup || '',
                        supplier: sup,
                        uom: row['UOM'] || row.uom || '',
                        planned_qty: Number(row['Batch Size'] || row.planned_qty) || 0,
                        status: 'pending'
                    });
                }
            });
            setLoading(false);
        } else {
            const result = await apiBulkUpsertMasterData(parsedFileData, currentUser?.nik || 'admin');
            inserted = result.inserted || 0;
            rejected = result.rejectedList || [];
            setLoading(false);

            // Simpan riwayat batch upload ke memori session untuk quick filter di Pass All
            if (result.newPoList && result.newPoList.length > 0) {
                window.__lastUploadedBatch = {
                    time: Date.now(),
                    poList: result.newPoList,
                    masterIds: result.newMasterIds || [],
                    count: inserted,
                    totalExcel: result.totalExcelRows || parsedFileData.length,
                };
            }

            // Susun dialog rekonsiliasi audit data yang transparan
            let alertMessage = `📊 Rekonsiliasi Upload Master Data:\n\n` +
                `• Total baris dalam file Excel : ${result.totalExcelRows || parsedFileData.length} baris\n` +
                `• Berhasil dimasukkan ke database : ${inserted} baris\n`;

            if (rejected.length > 0) {
                alertMessage += `• Ditolak (Duplikat PO/Item di DB) : ${rejected.length} baris\n`;
            }
            if (result.invalidCount > 0) {
                alertMessage += `• Ditolak (Format Tanpa No. PO/Nama) : ${result.invalidCount} baris\n`;
            }

            if (rejected.length > 0) {
                const sampleDups = rejected.slice(0, 10).join(', ');
                alertMessage += `\n⚠️ Daftar Nomor PO Duplikat:\n${sampleDups}${rejected.length > 10 ? ` ...dan ${rejected.length - 10} lainnya` : ''}`;
            }

            let alertType = inserted > 0 ? (rejected.length > 0 ? 'warning' : 'success') : 'error';

            clearFile();
            await loadMasterData();
            await showAlert(alertMessage, alertType, 'Status Upload Master Data');
            return;
        }

        clearFile();
        if (MATERIAL_TEST_MODE) {
            renderMasterTable();
        } else {
            await loadMasterData();
        }

        let alertMessage = `${inserted} data PO baru berhasil dimasukkan ke database.`;
        await showAlert(alertMessage, 'success', 'Status Upload Master Data');

    } catch (err) {
        setLoading(false);
        showToast('Upload gagal: ' + err.message, 'error');
    }
};

// ─── PASS ALL TAB ─────────────────────────────────────────────

function parseReceiveDate(dateVal) {
    if (!dateVal) return null;
    if (dateVal instanceof Date) return dateVal;

    const str = String(dateVal).trim();
    if (!str) return null;

    // ISO string or YYYY-MM-DDTHH:mm:ss...
    if (str.includes('T')) {
        const d = new Date(str);
        if (!isNaN(d.getTime())) return d;
    }

    // Check DD-MM-YYYY or DD/MM/YYYY
    let m = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
    if (m) {
        const day = parseInt(m[1], 10);
        const month = parseInt(m[2], 10);
        const year = parseInt(m[3], 10);
        return new Date(year, month - 1, day);
    }

    // Check YYYY-MM-DD
    m = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (m) {
        const year = parseInt(m[1], 10);
        const month = parseInt(m[2], 10);
        const day = parseInt(m[3], 10);
        return new Date(year, month - 1, day);
    }

    // Check Excel serial number
    if (/^\d+(\.\d+)?$/.test(str)) {
        const serial = parseFloat(str);
        const date = new Date((serial - 25569) * 86400 * 1000);
        if (!isNaN(date.getTime())) return date;
    }

    const d = new Date(str);
    return isNaN(d.getTime()) ? null : d;
}

window.__passAllBatchFilterActive = false;

window.filterPassAllLastBatch = function () {
    if (!window.__lastUploadedBatch || !window.__lastUploadedBatch.poList?.length) {
        showToast('Belum ada riwayat batch upload pada sesi ini. Silakan upload file Master Data terlebih dahulu.', 'info');
        return;
    }
    window.__passAllBatchFilterActive = true;
    const btn = document.getElementById('btn-passall-last-batch');
    if (btn) {
        btn.classList.add('btn-gradient');
        btn.classList.remove('btn-secondary');
        btn.innerHTML = `<span class="material-symbols-outlined" style="font-size:16px;">check_circle</span>Batch Terakhir (${window.__lastUploadedBatch.count} baris)`;
    }
    // Reset tanggal agar tidak membatasi batch baru
    const startInput = document.getElementById('passall-filter-start');
    const endInput = document.getElementById('passall-filter-end');
    if (startInput) startInput.value = '';
    if (endInput) endInput.value = '';

    window.applyPassAllDateFilter();
};

window.loadPassAllPreview = async function () {
    await loadMasterData();
    if (!allUsers.length && !MATERIAL_TEST_MODE) {
        try {
            const uRes = await apiGetUsers();
            allUsers = (uRes.data || []).map(u => ({
                ...u,
                name: u.display_name || u.name || u.nik || '',
            }));
        } catch (e) {
            console.warn('Could not load users for Pass All PIC lookup:', e);
        }
    }
    window.applyPassAllDateFilter();
};

window.applyPassAllDateFilter = function () {
    const startVal = document.getElementById('passall-filter-start')?.value;
    const endVal = document.getElementById('passall-filter-end')?.value;
    const materialTypeVal = document.getElementById('passall-filter-material-type')?.value || 'all';
    const includeProgress = document.getElementById('passall-include-progress')?.checked || false;

    // Filter lingkup Material Type
    let scopeData = allMasterData;
    if (materialTypeVal && materialTypeVal !== 'all') {
        scopeData = scopeData.filter(d =>
            (d.material_type || '').toLowerCase().trim() === materialTypeVal.toLowerCase().trim()
        );
    }

    // Hitung status breakdown untuk visibilitas admin
    const totalCount = scopeData.length;
    const pendingCount = scopeData.filter(d => (d.status || '').toLowerCase() === 'pending').length;
    const inProgressCount = scopeData.filter(d => (d.status || '').toLowerCase() === 'in-progress').length;
    const doneCount = scopeData.filter(d => (d.status || '').toLowerCase() === 'done').length;

    // Render Status Breakdown Bar
    const breakdownEl = document.getElementById('passall-status-breakdown');
    if (breakdownEl) {
        breakdownEl.innerHTML = `
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:12px;">
                <div style="padding:6px 12px;border-radius:8px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);color:white;">
                    Total Master Data: <strong>${totalCount.toLocaleString('id-ID')}</strong>
                </div>
                <div style="padding:6px 12px;border-radius:8px;background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.3);color:#34d399;">
                    ✓ Siap Pass (Pending): <strong>${pendingCount.toLocaleString('id-ID')}</strong>
                </div>
                <div style="padding:6px 12px;border-radius:8px;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.3);color:#fbbf24;">
                    ⏳ Sedang Diperiksa (In-Progress): <strong>${inProgressCount.toLocaleString('id-ID')}</strong>
                </div>
                <div style="padding:6px 12px;border-radius:8px;background:rgba(56,189,248,0.12);border:1px solid rgba(56,189,248,0.3);color:#38bdf8;">
                    ✅ Sudah Selesai (Done): <strong>${doneCount.toLocaleString('id-ID')}</strong>
                </div>
            </div>
        `;
    }

    // Filter status yang akan ditampilkan untuk di-Pass
    let filteredPending = scopeData.filter(d => {
        const s = (d.status || '').toLowerCase();
        if (includeProgress) {
            return s === 'pending' || s === 'in-progress';
        }
        return s === 'pending';
    });

    // Jika filter batch upload terakhir aktif
    if (window.__passAllBatchFilterActive && window.__lastUploadedBatch?.poList?.length > 0) {
        const lastPoSet = new Set(window.__lastUploadedBatch.poList.map(p => String(p).trim().toLowerCase()));
        filteredPending = filteredPending.filter(d => lastPoSet.has(String(d.po_number || '').trim().toLowerCase()));
    } else {
        // Filter by date (hanya jika tanggal diisi manual oleh admin)
        const startDate = startVal ? new Date(startVal + 'T00:00:00') : null;
        const endDate = endVal ? new Date(endVal + 'T23:59:59') : null;

        if (startDate || endDate) {
            filteredPending = filteredPending.filter(d => {
                const rDate = parseReceiveDate(d.receive_date);
                if (!rDate) return false;
                const rDateClear = new Date(rDate.getFullYear(), rDate.getMonth(), rDate.getDate());
                if (startDate) {
                    const startClear = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
                    if (rDateClear < startClear) return false;
                }
                if (endDate) {
                    const endClear = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
                    if (rDateClear > endClear) return false;
                }
                return true;
            });
        }
    }

    const countEl = document.getElementById('passall-count');
    const listEl = document.getElementById('passall-list');
    if (countEl) countEl.textContent = `${filteredPending.length} item`;

    if (!listEl) return;
    if (!filteredPending.length) {
        listEl.innerHTML = `<div style="padding:24px;text-align:center;color:#94a3b8;font-size:13px;">Tidak ada item pending yang sesuai filter.</div>`;
        const btn = document.getElementById('passall-btn');
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = `<span class="material-symbols-outlined" style="font-size:18px;">done_all</span>Jalankan Pass (0 Item)`;
        }
        return;
    }

    // Helper to find PIC inspector for preview
    const findPicForPO = (po) => {
        const matType = (po.material_type || '').toUpperCase().trim();
        const matName = (po.material_name || '').toUpperCase().trim();
        if (!allUsers || !allUsers.length) return 'Auto-assigned by System';

        const inspectors = allUsers.filter(u => u.role === 'inspector');
        if (!inspectors.length) return 'Admin Fallback';

        // 1. Direct matType match in material_assignment
        if (matType) {
            const found = inspectors.find(u => (u.material_assignment || '').toUpperCase().includes(matType));
            if (found) return found.name || found.display_name || found.nik;
        }

        // 2. Keyword match in material_name
        if (matName.includes('TXT') || matName.includes('MESH')) {
            const found = inspectors.find(u => (u.material_assignment || '').toUpperCase().includes('TEXTILE'));
            if (found) return found.name || found.display_name || found.nik;
        }
        if (matName.includes('LTH') || matName.includes('LEATHER')) {
            const found = inspectors.find(u => (u.material_assignment || '').toUpperCase().includes('LEATHER'));
            if (found) return found.name || found.display_name || found.nik;
        }
        if (matName.includes('SYN') || matName.includes('PU')) {
            const found = inspectors.find(u => (u.material_assignment || '').toUpperCase().includes('SYNTHETIC'));
            if (found) return found.name || found.display_name || found.nik;
        }

        // 3. Fallback ALL
        const allInsp = inspectors.find(u => (u.material_assignment || '').toUpperCase().includes('ALL'));
        if (allInsp) return allInsp.name || allInsp.display_name || allInsp.nik;

        return inspectors[0].name || inspectors[0].display_name || inspectors[0].nik;
    };

    listEl.innerHTML = filteredPending.map((d, i) => {
        const picName = findPicForPO(d);
        return `
        <div style="padding:10px 14px;display:flex;align-items:center;gap:12px;${i < filteredPending.length - 1 ? 'border-bottom:1px solid rgba(255,255,255,0.06);' : ''}">
            <input type="checkbox" class="passall-item-checkbox" data-po="${esc(d.po_number)}" data-rowidx="${d.row_idx || ''}" data-id="${d.id || ''}" data-materialtype="${esc(d.material_type || '')}" checked onchange="window.updatePassAllSelectedCount()" style="width:16px;height:16px;cursor:pointer;">
            <div style="flex-grow:1;display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <div>
                    <div style="font-size:13px;font-weight:600;color:#ffffff;display:flex;align-items:center;gap:8px;">
                        ${esc(d.po_number)} 
                        <span style="font-size:11px;font-weight:normal;color:rgba(255,255,255,0.4);">(${esc(d.receive_date || 'No Date')})</span>
                        <span style="font-size:10px;font-weight:700;padding:2px 8px;border-radius:99px;background:rgba(56,189,248,0.12);color:#38bdf8;border:1px solid rgba(56,189,248,0.25);">
                            PIC: ${esc(picName)}
                        </span>
                    </div>
                    <div style="font-size:12px;color:rgba(255, 255, 255, 0.7);margin-top:2px;">
                        <span style="color:#34d399;font-weight:600;">${esc(d.material_name)}</span> — ${esc(d.vendor_name)}
                    </div>
                </div>
                <span style="font-size:12px;color:rgba(255, 255, 255, 0.7);white-space:nowrap;margin-left:12px;font-weight:600;">${Number(d.planned_qty).toLocaleString('id-ID')} ${esc(d.uom)}</span>
            </div>
        </div>
        `;
    }).join('');

    // Reset select all checkbox to checked
    const masterCheckbox = document.getElementById('passall-select-all');
    if (masterCheckbox) {
        masterCheckbox.checked = true;
        masterCheckbox.indeterminate = false;
    }

    window.updatePassAllSelectedCount();
};

window.resetPassAllDateFilter = function () {
    window.__passAllBatchFilterActive = false;
    const btn = document.getElementById('btn-passall-last-batch');
    if (btn) {
        btn.classList.remove('btn-gradient');
        btn.classList.add('btn-secondary');
        btn.innerHTML = `<span class="material-symbols-outlined" style="font-size:16px;">bolt</span>Batch Upload Terakhir`;
    }
    const startInput = document.getElementById('passall-filter-start');
    const endInput = document.getElementById('passall-filter-end');
    const typeSelect = document.getElementById('passall-filter-material-type');
    const inclProg = document.getElementById('passall-include-progress');
    if (startInput) startInput.value = '';
    if (endInput) endInput.value = '';
    if (typeSelect) typeSelect.value = 'all';
    if (inclProg) inclProg.checked = false;
    window.applyPassAllDateFilter();
};

window.togglePassAllSelectAll = function (master) {
    const checkboxes = document.querySelectorAll('.passall-item-checkbox');
    checkboxes.forEach(cb => cb.checked = master.checked);
    window.updatePassAllSelectedCount();
};

window.updatePassAllSelectedCount = function () {
    const checkboxes = document.querySelectorAll('.passall-item-checkbox');
    const checkedCount = Array.from(checkboxes).filter(cb => cb.checked).length;
    const btn = document.getElementById('passall-btn');
    if (btn) {
        btn.disabled = checkedCount === 0;
        btn.innerHTML = `
            <span class="material-symbols-outlined" style="font-size:18px;">done_all</span>
            Jalankan Pass (${checkedCount} Item)
        `;
    }

    const masterCheckbox = document.getElementById('passall-select-all');
    if (masterCheckbox) {
        masterCheckbox.checked = checkboxes.length > 0 && checkedCount === checkboxes.length;
        masterCheckbox.indeterminate = checkedCount > 0 && checkedCount < checkboxes.length;
    }
};

window.confirmPassAll = async function () {
    const checkboxes = document.querySelectorAll('.passall-item-checkbox');
    const targetIds = Array.from(checkboxes)
        .filter(cb => cb.checked)
        .map(cb => {
            const raw = cb.dataset.id || cb.dataset.rowidx;
            const n = Number(raw);
            return (Number.isInteger(n) && n > 0) ? n : null;
        })
        .filter(id => id != null);
    const reason = document.getElementById('passall-reason')?.value || 'Sertifikat CoA / Lab Test Vendor Valid';

    if (!targetIds.length) {
        showToast('Tidak ada item yang dipilih untuk di-pass.', 'info');
        return;
    }

    if (!confirm(`Apakah Anda yakin ingin menandai ${targetIds.length} item pilihan sebagai PASS?\nAlasan: ${reason}\nTindakan ini tidak dapat dibatalkan.`)) return;

    setLoading(true, `Memproses ${targetIds.length} item...`);

    try {
        if (MATERIAL_TEST_MODE) {
            await delay(2000);
            allMasterData.forEach(d => {
                const isSelected = targetIds.includes(d.id || d.row_idx);
                if (d.status === 'pending' && isSelected) d.status = 'done';
            });
            setLoading(false);
            showToast(`Pass berhasil: ${targetIds.length} item ditandai sebagai Pass. (simulasi)`, 'success');
            await loadPassAllPreview();
            renderMasterTable();
            return;
        }

        const result = await apiPassAll(
            targetIds,
            currentUser?.nik || 'admin',
            currentUser?.name || 'Admin Material',
            reason
        );

        setLoading(false);
        showToast(result?.message || `Pass berhasil: ${targetIds.length} item diproses.`, 'success');
        await loadMasterData();
        if (typeof renderMasterTable === 'function') renderMasterTable();
        await loadPassAllPreview();

    } catch (err) {
        setLoading(false);
        showToast('Pass gagal: ' + err.message, 'error');
    }
};

// ─── UTILS ───────────────────────────────────────────────────

function setLoading(show, text = 'Memproses...') {
    const overlay = document.getElementById('loading-overlay');
    const textEl = document.getElementById('loading-text');
    if (overlay) overlay.classList.toggle('visible', show);
    if (textEl && text) textEl.textContent = text;
}

let toastTimer = null;
function showToast(message, type = 'success') {
    const toast = document.getElementById('alert-toast');
    const iconEl = document.getElementById('toast-icon');
    const textEl = document.getElementById('toast-text');
    if (!toast) return;
    const styles = {
        success: { icon: 'check_circle', color: '#16a34a', border: '#86efac' },
        error: { icon: 'error', color: '#dc2626', border: '#fca5a5' },
        info: { icon: 'info', color: '#2563eb', border: '#93c5fd' },
    };
    const s = styles[type] || styles.info;
    if (iconEl) { iconEl.textContent = s.icon; iconEl.style.color = s.color; }
    if (textEl) textEl.textContent = message;
    toast.querySelector('div').style.borderColor = s.border;
    toast.style.display = 'block';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.style.display = 'none'; }, 5000);
}

function esc(str) {
    return String(str)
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

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

// Expose for passall tab switch
document.addEventListener('DOMContentLoaded', () => {
    // Load pass all preview when tab is opened
    const passallTab = document.getElementById('tab-passall');
    if (passallTab) {
        passallTab.addEventListener('click', () => { window.loadPassAllPreview(); });
    }
    const assignmentTab = document.getElementById('tab-assignment');
    if (assignmentTab) {
        assignmentTab.addEventListener('click', () => { window.loadMaterialAssignments(); });
    }
});

// ─── MATERIAL ASSIGNMENT TAB ──────────────────────────────────

let allAssignments = [];
let editingAssignmentMaterialType = null;

window.loadMaterialAssignments = async function () {
    const tbody = document.getElementById('assignment-tbody');
    if (!tbody) return;

    tbody.innerHTML = `<tr><td colspan="5" style="padding:40px;text-align:center;color:#94a3b8;font-size:13px;">Memuat data assignment...</td></tr>`;

    populateAssignmentFormOptions();

    try {
        if (MATERIAL_TEST_MODE) {
            allAssignments = [
                { material_type: 'LEATHER', inspector_nik: 'inspector1', inspector_name: 'Budi Santoso', updated_by: 'Admin Material', updated_at: '2026-07-20T10:00:00Z' },
                { material_type: 'TEXTILE', inspector_nik: 'inspector2', inspector_name: 'Siti Rahma', updated_by: 'Admin Material', updated_at: '2026-07-21T11:30:00Z' },
            ];
        } else {
            const result = await apiGetAssignments();
            allAssignments = result.data || [];
        }
        renderAssignmentsTable();
    } catch (err) {
        console.error(err);
        showToast('Gagal memuat material assignments: ' + err.message, 'error');
        tbody.innerHTML = `<tr><td colspan="5" style="padding:40px;text-align:center;color:#dc2626;font-size:13px;">Gagal memuat data assignment.</td></tr>`;
    }
};

async function populateAssignmentFormOptions() {
    const datalist = document.getElementById('mat-type-suggestions');
    if (datalist) {
        const types = [...new Set(allMasterData.map(d => d.material_type || d.MaterialType).filter(Boolean))].sort();
        ['LEATHER', 'TEXTILE', 'SYNTHETIC', 'RUBBER', 'FOAM', 'PACKAGING', 'HARDWARE'].forEach(t => {
            if (!types.includes(t)) types.push(t);
        });
        datalist.innerHTML = types.map(t => `<option value="${esc(t)}"></option>`).join('');
    }

    const inspectorSelect = document.getElementById('assign-inspector');
    if (!inspectorSelect) return;

    try {
        if (!allUsers.length) {
            if (MATERIAL_TEST_MODE) {
                allUsers = [
                    { nik: 'admin', name: 'Admin Material', role: 'admin' },
                    { nik: 'inspector1', name: 'Budi Santoso', role: 'inspector' },
                    { nik: 'inspector2', name: 'Siti Rahma', role: 'inspector' }
                ];
            } else {
                const result = await apiGetUsers();
                allUsers = result.data || [];
            }
        }

        inspectorSelect.innerHTML = `<option value="">Pilih Inspector...</option>` +
            allUsers.map(u => `<option value="${esc(u.name || u.nik)}" data-nik="${esc(u.nik)}">${esc(u.name || u.nik)} (${esc(u.nik)} - ${u.role})</option>`).join('');
    } catch (e) {
        console.error('Failed to populate inspector select:', e);
    }
}

function renderAssignmentsTable() {
    const tbody = document.getElementById('assignment-tbody');
    const countEl = document.getElementById('assignment-count');
    if (!tbody) return;

    if (countEl) countEl.textContent = allAssignments.length;

    if (!allAssignments.length) {
        tbody.innerHTML = `<tr><td colspan="5" style="padding:48px;text-align:center;color:rgba(255,255,255,0.45);">Belum ada assignment material_type.</td></tr>`;
        return;
    }

    tbody.innerHTML = allAssignments.map((a, idx) => {
        const dateStr = a.updated_at ? new Date(a.updated_at).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
        const inspectorDisp = a.inspector_name || a.inspector_nik || '—';

        return `<tr>
            <td style="padding:12px 14px;font-weight:700;color:rgba(255,255,255,0.5);">${idx + 1}</td>
            <td style="padding:12px 14px;font-weight:700;color:#34d399;">${esc(a.material_type)}</td>
            <td style="padding:12px 14px;font-weight:600;color:white;">${esc(inspectorDisp)}</td>
            <td style="padding:12px 14px;color:rgba(255,255,255,0.5);">${esc(a.updated_by || 'Admin')} (${esc(dateStr)})</td>
            <td style="padding:12px 14px;text-align:center;">
                <div style="display:flex;gap:12px;justify-content:center;">
                    <button onclick="window.editAssignment(${a.id})" class="btn-secondary" style="padding:4px 10px;border-radius:6px;font-size:11px;font-weight:700;color:#60a5fa;border-color:rgba(96,165,250,0.3);">Edit</button>
                    <button onclick="window.deleteAssignment(${a.id})" class="btn-secondary" style="padding:4px 10px;border-radius:6px;font-size:11px;font-weight:700;color:#f87171;border-color:rgba(248,113,113,0.3);">Hapus</button>
                </div>
            </td>
        </tr>`;
    }).join('');
}

window.handleAssignmentSubmit = async function (e) {
    e.preventDefault();
    const mtInput = document.getElementById('assign-material-type');
    const inspSelect = document.getElementById('assign-inspector');

    const materialType = mtInput.value.trim().toUpperCase();
    const inspectorName = inspSelect.value;
    const selectedOpt = inspSelect.options[inspSelect.selectedIndex];
    const inspectorNik = selectedOpt ? (selectedOpt.dataset.nik || inspectorName) : inspectorName;

    if (!materialType || !inspectorName) {
        showToast('Material Type dan Inspector wajib diisi.', 'error');
        return;
    }

    setLoading(true, 'Menyimpan material assignment...');

    try {
        if (MATERIAL_TEST_MODE) {
            await delay(1000);
            const now = new Date().toISOString();
            const editId = editingAssignmentId;
            if (editId != null) {
                const idx = allAssignments.findIndex(a => a.id === editId);
                if (idx >= 0) allAssignments[idx] = { ...allAssignments[idx], material_type: materialType, inspector_nik: inspectorNik, inspector_name: inspectorName, updated_by: currentUser?.name || 'Admin', updated_at: now };
            } else {
                allAssignments.push({ id: Date.now(), material_type: materialType, inspector_nik: inspectorNik, inspector_name: inspectorName, updated_by: currentUser?.name || 'Admin', updated_at: now });
            }
            setLoading(false);
            showToast('Assignment berhasil disimpan (simulasi)', 'success');
            resetAssignmentForm();
            renderAssignmentsTable();
            return;
        }

        await apiSaveAssignment({
            id: editingAssignmentId || null,
            materialType: materialType,
            inspectorNik: inspectorNik,
            inspectorName: inspectorName,
            updatedBy: currentUser?.name || currentUser?.nik || 'Admin',
        });

        setLoading(false);
        showToast('Assignment berhasil disimpan.', 'success');
        resetAssignmentForm();
        await loadMaterialAssignments();

    } catch (err) {
        setLoading(false);
        showToast('Gagal menyimpan assignment: ' + err.message, 'error');
    }
};

let editingAssignmentId = null;

window.editAssignment = function (id) {
    const item = allAssignments.find(a => a.id === id);
    if (!item) return;

    editingAssignmentId = item.id;
    document.getElementById('assign-material-type').value = item.material_type;

    const inspSelect = document.getElementById('assign-inspector');
    if (inspSelect) inspSelect.value = item.inspector_name || item.inspector_nik || '';

    const titleEl = document.getElementById('assignment-form-title');
    const submitBtn = document.getElementById('assign-submit-btn');
    const cancelBtn = document.getElementById('assign-cancel-btn');

    if (titleEl) titleEl.textContent = `Edit Assignment: ${item.material_type} — ${item.inspector_name || item.inspector_nik}`;
    if (submitBtn) submitBtn.textContent = 'Update Assignment';
    if (cancelBtn) cancelBtn.style.display = 'block';
};

window.resetAssignmentForm = function () {
    editingAssignmentId = null;
    editingAssignmentMaterialType = null;
    document.getElementById('assignment-form')?.reset();

    const titleEl = document.getElementById('assignment-form-title');
    const submitBtn = document.getElementById('assign-submit-btn');
    const cancelBtn = document.getElementById('assign-cancel-btn');

    if (titleEl) titleEl.textContent = 'Assign Inspector per Material';
    if (submitBtn) submitBtn.textContent = 'Tambah Assignment';
    if (cancelBtn) cancelBtn.style.display = 'none';
};

window.deleteAssignment = async function (id) {
    const item = allAssignments.find(a => a.id === id);
    const label = item ? `"${item.material_type} — ${item.inspector_name || item.inspector_nik}"` : `id ${id}`;
    if (!confirm(`Hapus assignment ${label}?`)) return;

    setLoading(true, 'Menghapus assignment...');

    try {
        if (MATERIAL_TEST_MODE) {
            await delay(800);
            allAssignments = allAssignments.filter(a => a.id !== id);
            setLoading(false);
            showToast('Assignment dihapus (simulasi)', 'success');
            renderAssignmentsTable();
            return;
        }

        await apiDeleteAssignment(id);

        setLoading(false);
        showToast('Assignment berhasil dihapus.', 'success');
        await loadMaterialAssignments();

    } catch (err) {
        setLoading(false);
        showToast('Gagal menghapus assignment: ' + err.message, 'error');
    }
};

// ─── USER MANAGEMENT TAB ─────────────────────────────────────

let allUsers = [];
let editingUserNik = null;

// Expose users list loader
window.loadUsersList = async function () {
    const tbody = document.getElementById('users-tbody');
    if (!tbody) return;

    tbody.innerHTML = `<tr><td colspan="6" style="padding:40px;text-align:center;color:#94a3b8;font-size:13px;">Memuat data user...</td></tr>`;

    // Populate material type datalist suggestions
    const datalist = document.getElementById('mat-type-suggestions');
    if (datalist && allMasterData.length) {
        const types = [...new Set(allMasterData.map(d => d.material_type || d.MaterialType).filter(Boolean))].sort();
        ['LEATHER', 'TEXTILE', 'SYNTHETIC', 'RUBBER', 'FOAM', 'PACKAGING', 'HARDWARE'].forEach(t => {
            if (!types.includes(t)) types.push(t);
        });
        datalist.innerHTML = types.map(t => `<option value="${esc(t)}"></option>`).join('');
    }

    try {
        if (MATERIAL_TEST_MODE) {
            allUsers = [
                { nik: 'admin', name: 'Admin Material', role: 'admin', material_assignment: 'ALL', created_at: '2026-07-10T12:00:00Z' },
                { nik: 'inspector1', name: 'Budi Santoso', role: 'inspector', material_assignment: 'LEATHER', created_at: '2026-07-12T08:30:00Z' },
                { nik: 'inspector2', name: 'Siti Rahma', role: 'inspector', material_assignment: 'TEXTILE', created_at: '2026-07-14T09:45:00Z' },
            ];
        } else {
            const result = await apiGetUsers();
            allUsers = (result.data || []).map(u => ({
                ...u,
                name: u.display_name || u.name || u.nik || '',
            }));
        }
        renderUsersTable();
    } catch (err) {
        console.error(err);
        showToast('Gagal memuat daftar user: ' + err.message, 'error');
        tbody.innerHTML = `<tr><td colspan="6" style="padding:40px;text-align:center;color:#dc2626;font-size:13px;">Gagal memuat data user.</td></tr>`;
    }
};

function renderUsersTable() {
    const tbody = document.getElementById('users-tbody');
    const countEl = document.getElementById('users-count');
    if (!tbody) return;

    if (countEl) countEl.textContent = allUsers.length;

    if (!allUsers.length) {
        tbody.innerHTML = `<tr><td colspan="6" style="padding:48px;text-align:center;color:rgba(255,255,255,0.45);">Tidak ada user terdaftar.</td></tr>`;
        return;
    }

    tbody.innerHTML = allUsers.map(u => {
        const dateStr = u.created_at ? new Date(u.created_at).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
        let roleLabel = '';
        if (u.role === 'admin') {
            roleLabel = `<span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:99px;background:rgba(139,92,246,0.15);color:#c084fc;border:1px solid rgba(139,92,246,0.3);">Admin</span>`;
        } else if (u.role === 'supervisor') {
            roleLabel = `<span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:99px;background:rgba(99,102,241,0.15);color:#a5b4fc;border:1px solid rgba(99,102,241,0.3);">Supervisor</span>`;
        } else if (u.role === 'manager') {
            roleLabel = `<span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:99px;background:rgba(16,185,129,0.15);color:#34d399;border:1px solid rgba(16,185,129,0.3);">Manager</span>`;
        } else {
            roleLabel = `<span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:99px;background:rgba(59,130,246,0.15);color:#60a5fa;border:1px solid rgba(59,130,246,0.3);">Inspector</span>`;
        }

        const rawAssign = (u.material_assignment || u.material_type || '').trim();
        let badgeHtml = '<span style="color:rgba(255,255,255,0.35);font-size:12px;">—</span>';
        if (rawAssign) {
            const tokens = rawAssign.split(/[,&/]+/).map(t => t.trim()).filter(Boolean);
            badgeHtml = tokens.map(tok => {
                const upper = tok.toUpperCase();

                // 1. Exact Inspection Type matches
                if (upper === 'RAW MATERIAL' || upper === 'RAW') {
                    return `<span style="font-size:10px;font-weight:700;padding:3px 8px;border-radius:6px;background:rgba(16,185,129,0.15);color:#34d399;border:1px solid rgba(16,185,129,0.3);white-space:nowrap;display:inline-flex;align-items:center;gap:3px;"><span class="material-symbols-outlined" style="font-size:11px;">inventory_2</span>Raw Material</span>`;
                }
                if (upper === 'ROLLING INSPECTION' || upper === 'ROLLING INSP' || upper === 'ROLLING') {
                    return `<span style="font-size:10px;font-weight:700;padding:3px 8px;border-radius:6px;background:rgba(6,182,212,0.15);color:#22d3ee;border:1px solid rgba(6,182,212,0.3);white-space:nowrap;display:inline-flex;align-items:center;gap:3px;"><span class="material-symbols-outlined" style="font-size:11px;">autorenew</span>Rolling</span>`;
                }
                if (upper === 'LAMINATING' || upper === 'LAMINATING MATERIAL') {
                    return `<span style="font-size:10px;font-weight:700;padding:3px 8px;border-radius:6px;background:rgba(245,158,11,0.15);color:#fbbf24;border:1px solid rgba(245,158,11,0.3);white-space:nowrap;display:inline-flex;align-items:center;gap:3px;"><span class="material-symbols-outlined" style="font-size:11px;">layers</span>Laminating</span>`;
                }
                if (upper === 'BONDING TEST' || upper === 'BONDING') {
                    return `<span style="font-size:10px;font-weight:700;padding:3px 8px;border-radius:6px;background:rgba(244,63,94,0.15);color:#fb7185;border:1px solid rgba(244,63,94,0.3);white-space:nowrap;display:inline-flex;align-items:center;gap:3px;"><span class="material-symbols-outlined" style="font-size:11px;">science</span>Bonding</span>`;
                }

                // 2. Standard Material Categories
                const isStandardCat = ['TEXTILE', 'SYNTHETIC', 'SYNTHETIC / PU', 'PU', 'LEATHER', 'ACCESSORIES', 'ALL'].includes(upper);
                if (isStandardCat) {
                    return `<span style="font-size:10px;font-weight:700;padding:3px 8px;border-radius:6px;background:rgba(56,189,248,0.12);color:#38bdf8;border:1px solid rgba(56,189,248,0.25);white-space:nowrap;">${esc(tok)}</span>`;
                }

                // 3. Custom / Specific Material Items (e.g. "LAMINATING TEXTILE", "RM.TXT.001")
                return `<span style="font-size:10px;font-weight:600;padding:3px 8px;border-radius:6px;background:rgba(148,163,184,0.12);color:#cbd5e1;border:1px solid rgba(148,163,184,0.25);white-space:nowrap;">${esc(tok)}</span>`;
            }).join('');
        }

        return `<tr>
            <td style="padding:12px 14px;font-weight:700;color:white;vertical-align:middle;white-space:nowrap;">${esc(u.nik)}</td>
            <td style="padding:12px 14px;color:rgba(255,255,255,0.85);vertical-align:middle;font-weight:600;">${esc(u.name)}</td>
            <td style="padding:12px 14px;vertical-align:middle;white-space:nowrap;">${roleLabel}</td>
            <td style="padding:12px 14px;vertical-align:middle;">
                <div style="display:flex;flex-wrap:wrap;gap:4px;align-items:center;">
                    ${badgeHtml}
                </div>
            </td>
            <td style="padding:12px 14px;color:rgba(255,255,255,0.5);vertical-align:middle;white-space:nowrap;font-size:12px;">${esc(dateStr)}</td>
            <td style="padding:12px 14px;text-align:center;vertical-align:middle;white-space:nowrap;">
                <div style="display:flex;gap:8px;justify-content:center;align-items:center;">
                    <button onclick="window.editUser('${u.nik}')" class="btn-secondary" style="padding:4px 10px;border-radius:6px;font-size:11px;font-weight:700;color:#60a5fa;border-color:rgba(96,165,250,0.3);">Edit</button>
                    <button onclick="window.deleteUser('${u.nik}')" class="btn-secondary" style="padding:4px 10px;border-radius:6px;font-size:11px;font-weight:700;color:#f87171;border-color:rgba(248,113,113,0.3);">Delete</button>
                </div>
            </td>
        </tr>`;
    }).join('');
}

window.handleUserSubmit = async function (e) {
    e.preventDefault();
    const nikInput = document.getElementById('user-nik');
    const nameInput = document.getElementById('user-name');
    const roleInput = document.getElementById('user-role');
    const customAssignInput = document.getElementById('user-material-assignment');

    const nik = nikInput.value.trim();
    const name = nameInput.value.trim();
    const role = roleInput.value;

    // Gather selected checkboxes for inspection types & material categories
    const selectedTypes = Array.from(document.querySelectorAll('.assign-chk-type:checked')).map(cb => cb.value);
    const selectedCats = Array.from(document.querySelectorAll('.assign-chk-cat:checked')).map(cb => cb.value);
    const customVal = customAssignInput ? customAssignInput.value.trim() : '';

    const allAssignments = [...selectedTypes, ...selectedCats];
    if (customVal) {
        customVal.split(/[,&/]+/).forEach(t => {
            const trimmed = t.trim();
            if (trimmed && !allAssignments.includes(trimmed)) allAssignments.push(trimmed);
        });
    }

    const matAssignment = allAssignments.join(', ');

    if (!nik || !name || !role) {
        showToast('NIK, Nama, dan Role wajib diisi.', 'error');
        return;
    }

    setLoading(true, 'Menyimpan data user...');

    try {
        if (MATERIAL_TEST_MODE) {
            await delay(1000);
            if (editingUserNik) {
                const idx = allUsers.findIndex(u => u.nik === editingUserNik);
                if (idx !== -1) {
                    allUsers[idx].display_name = name;
                    allUsers[idx].role = role;
                    allUsers[idx].material_assignment = matAssignment;
                }
            } else {
                allUsers.push({ nik, display_name: name, role, material_assignment: matAssignment, created_at: new Date().toISOString() });
            }
            showToast('User berhasil disimpan (simulasi)!', 'success');
        } else {
            const rawPw = document.getElementById('user-password')?.value?.trim();
            const password = rawPw || (!editingUserNik ? 'user123' : '');
            await apiSaveUser({
                nik,
                name,
                role,
                material_assignment: matAssignment,
                password,
                isNew: !editingUserNik
            });
            showToast(`User ${nik} berhasil disimpan!`, 'success');
        }
        resetUserForm();
        await window.loadUsersList();
    } catch (err) {
        console.error(err);
        showToast('Gagal menyimpan user: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
};

window.editUser = function (nik) {
    const user = allUsers.find(u => String(u.nik).trim() === String(nik).trim());
    if (!user) {
        console.error('User not found for NIK:', nik);
        return;
    }

    editingUserNik = String(user.nik).trim();

    const nikInput = document.getElementById('user-nik');
    const nameInput = document.getElementById('user-name');
    const roleInput = document.getElementById('user-role');
    const customAssignInput = document.getElementById('user-material-assignment');
    const formTitle = document.getElementById('user-form-title');
    const cancelBtn = document.getElementById('btn-cancel-user-edit');

    if (nikInput) { nikInput.value = editingUserNik; nikInput.disabled = true; }
    if (nameInput) nameInput.value = user.name || '';
    if (roleInput) roleInput.value = String(user.role || 'inspector').trim().toLowerCase();

    // Reset all checkboxes first
    document.querySelectorAll('.assign-chk-type, .assign-chk-cat').forEach(cb => { cb.checked = false; });

    const rawAssign = (user.material_assignment || user.material_type || '').trim();
    const customTokens = [];

    if (rawAssign) {
        const tokens = rawAssign.split(/[,&/]+/).map(t => t.trim()).filter(Boolean);
        tokens.forEach(tok => {
            const upper = tok.toUpperCase();
            let matched = false;

            document.querySelectorAll('.assign-chk-type, .assign-chk-cat').forEach(cb => {
                const cbUpper = cb.value.toUpperCase();
                if (cbUpper === upper) {
                    cb.checked = true;
                    matched = true;
                } else if (cbUpper === 'SYNTHETIC' && (upper === 'SYNTHETIC / PU' || upper === 'PU')) {
                    cb.checked = true;
                    matched = true;
                } else if (cbUpper === 'ROLLING INSP' && (upper === 'ROLLING INSPECTION' || upper === 'ROLLING')) {
                    cb.checked = true;
                    matched = true;
                } else if (cbUpper === 'RAW MATERIAL' && upper === 'RAW') {
                    cb.checked = true;
                    matched = true;
                } else if (cbUpper === 'BONDING TEST' && upper === 'BONDING') {
                    cb.checked = true;
                    matched = true;
                } else if (cbUpper === 'ALL' && upper === 'ALL (GENERAL INSPECTOR)') {
                    cb.checked = true;
                    matched = true;
                }
            });

            if (!matched) customTokens.push(tok);
        });
    }

    if (customAssignInput) customAssignInput.value = customTokens.join(', ');
    if (formTitle) formTitle.textContent = 'Edit Pengguna: ' + user.nik;
    if (cancelBtn) cancelBtn.style.display = 'block';

    const pwInput = document.getElementById('user-password');
    if (pwInput) {
        pwInput.value = '';
        pwInput.placeholder = 'Kosongkan jika tidak ingin mengubah password';
    }

    if (nameInput) nameInput.focus();
};

window.deleteUser = async function (nik) {
    const nikStr = String(nik).trim();
    if (nikStr.toLowerCase() === 'admin') {
        showToast('User default "admin" tidak dapat dihapus.', 'error');
        return;
    }

    if (!confirm(`Yakin ingin menghapus user "${nikStr}"? User ini tidak akan bisa login lagi.`)) {
        return;
    }

    setLoading(true, 'Menghapus user...');

    try {
        if (MATERIAL_TEST_MODE) {
            await delay(1000);
            allUsers = allUsers.filter(u => String(u.nik).trim() !== nikStr);
            showToast('User berhasil dihapus (simulasi)!', 'success');
        } else {
            await apiDeleteUser(nikStr);
            showToast('User berhasil dihapus!', 'success');
        }
        await window.loadUsersList();
    } catch (err) {
        console.error(err);
        showToast('Gagal menghapus user: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
};

window.resetUserForm = function () {
    editingUserNik = null;
    const form = document.getElementById('user-form');
    if (form) form.reset();

    const nikInput = document.getElementById('user-nik');
    const customAssignInput = document.getElementById('user-material-assignment');
    const formTitle = document.getElementById('user-form-title');
    const cancelBtn = document.getElementById('btn-cancel-user-edit');

    // Uncheck all checkboxes
    document.querySelectorAll('.assign-chk-type, .assign-chk-cat').forEach(cb => { cb.checked = false; });

    if (nikInput) nikInput.disabled = false;
    if (customAssignInput) customAssignInput.value = '';
    if (formTitle) formTitle.textContent = 'Tambah Pengguna Baru';
    if (cancelBtn) cancelBtn.style.display = 'none';

    const pwInput = document.getElementById('user-password');
    if (pwInput) {
        pwInput.value = '';
        pwInput.placeholder = 'Kosongkan jika ingin default: user123';
    }
};

// ─── SPREADSHEET STATUS (deprecated — replaced by Supabase) ──
// Tab Spreadsheet sekarang menunjukkan info koneksi Supabase
window.loadSpreadsheetStatus = async function () {
    const infoContainer = document.getElementById('admin-spreadsheet-info');
    const openBtn = document.getElementById('admin-open-spreadsheet-btn');
    if (!infoContainer) return;

    infoContainer.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:6px;">
            <span style="color:#34d399;font-weight:700;">✅ Supabase PostgreSQL — Aktif</span>
            <span style="font-size:12px;color:rgba(255,255,255,0.5);">Database telah berhasil dimigrasikan dari Google Sheets ke Supabase.</span>
            <span style="font-size:11px;color:rgba(255,255,255,0.3);font-family:monospace;">Project: mymzszufrwmpkpmmlnnc.supabase.co</span>
        </div>
    `;
    if (openBtn) {
        openBtn.href = 'https://supabase.com/dashboard/project/mymzszufrwmpkpmmlnnc';
        openBtn.textContent = 'Buka Supabase Dashboard';
        openBtn.style.display = 'flex';
    }
};

window.loadMockADFFile = function () {
    parsedFileData = [
        {
            "Material Name": "RM.LTH.1070000003.00A",
            "Material Description": "FP JUNIOR BUCK - 1.4-1.6MM - DYE THROUGH - N/A - N/A - BLACK(00A)",
            "UOM": "Square Feet",
            "Supplier": "YOUNGIL LEATHER INDONESIA PT.",
            "Supplier Name": "",
            "PO Area": "RM-LKL",
            "Batch Size": "9605.5",
            "Product Code": "CU6620-001",
            "Model Name": "NIKE COURT VISION MID - BLACK/BLACK",
            "Bucket": "260525,260810",
            "Receive Date": "01-07-2026",
            "PO Number": "1263026745,1263035401",
            "Shipment Number": "YLI/DO/26/11490,YLI/DO/26/11491",
            "No BC": "105743",
            "BC Type": "BC 2.7",
            "Receive Number": "111260042835,111260042840",
            "Material Type": "LEATHER "
        },
        {
            "Material Name": "RM.LTH.1090700002.0AN",
            "Material Description": "79564 - PM PU COATED NUBUCK - 1.2-1.4MM - DYE THROUGH - N/A - N/A - GREY FOG(0AN)",
            "UOM": "Square Feet",
            "Supplier": "OIA Global Logistics-SCM, Inc.",
            "Supplier Name": "YOUNGIL LEATHER INDONESIA PT.",
            "PO Area": "RM-IMP",
            "Batch Size": "72",
            "Product Code": "IH7681-004",
            "Model Name": "NIKE TERRASCOUT (PS) - IH7681-20259",
            "Bucket": "260727",
            "Receive Date": "01-07-2026",
            "PO Number": "1263026744",
            "Shipment Number": "YLI/DO/26/11492",
            "No BC": "105743",
            "BC Type": "BC 2.7",
            "Receive Number": "111260042837",
            "Material Type": "LEATHER "
        },
        {
            "Material Name": "RM.LTH.3060200003.00A",
            "Material Description": "FP GENERIC SPLIT SUEDE - 1.4-1.6MM - DYE THROUGH - N/A - N/A - BLACK(00A)",
            "UOM": "Square Feet",
            "Supplier": "DAEHWA LEATHER LESTARI PT.",
            "Supplier Name": "",
            "PO Area": "RM-LKL",
            "Batch Size": "20",
            "Product Code": "IU7628-001",
            "Model Name": "WMNS NIKE MD RUNNER 2 MM - IU7628-2",
            "Bucket": "260713",
            "Receive Date": "01-07-2026",
            "PO Number": "1263031843",
            "Shipment Number": "NC-26060144",
            "No BC": "364948",
            "BC Type": "BC 2.7",
            "Receive Number": "111260042828",
            "Material Type": "LEATHER "
        }
    ];
    document.getElementById('file-name').textContent = 'mock_adf_raw_material_layout.xlsx';
    document.getElementById('file-rows').textContent = `${parsedFileData.length} baris data`;
    renderPreviewTable(parsedFileData);
    document.getElementById('file-preview').style.display = 'block';
};

// ─── LEADER MONITORING LOG ──────────────────────────────────
let allLeaderMonitorInspections = [];

window.loadLeaderMonitorLog = async function () {
    const tbody = document.getElementById('leadermonitor-tbody');
    if (!tbody) return;
    tbody.innerHTML = '<tr><td colspan="9" style="padding:48px;text-align:center;color:rgba(255,255,255,0.45);">Memuat data log...</td></tr>';

    const today = new Date();
    const todayStr = toLocalDateStr(today);
    const startEl = document.getElementById('leadermonitor-filter-start');
    const endEl = document.getElementById('leadermonitor-filter-end');
    if (startEl && !startEl.value) startEl.value = todayStr;
    if (endEl && !endEl.value) endEl.value = todayStr;

    try {
        if (MATERIAL_TEST_MODE) {
            allLeaderMonitorInspections = [
                {
                    po_no: '1263026745',
                    material_name: 'FP JUNIOR BUCK',
                    qty_inspect: 100,
                    qty_fail: 5,
                    status: 'done',
                    inspector_nik: 'auditor1',
                    approved_by_leader: 'Supervisor A',
                    evidence_url: 'https://example.com/evidence1.jpg',
                    inspection_date: new Date().toISOString()
                },
                {
                    po_no: '1263026744',
                    material_name: 'FP GENERIC SPLIT SUEDE',
                    qty_inspect: 80,
                    qty_fail: 0,
                    status: 'in-progress',
                    inspector_nik: 'auditor2',
                    approved_by_leader: '',
                    evidence_url: '',
                    inspection_date: new Date().toISOString()
                }
            ];
        } else {
            const result = await apiGetInspectionData({
                limit: 5000,
            });
            allLeaderMonitorInspections = result.data || [];
        }

        window.renderLeaderMonitorLog();
    } catch (err) {
        console.error(err);
        showToast('Gagal memuat log leader: ' + err.message, 'error');
        tbody.innerHTML = '<tr><td colspan="9" style="padding:48px;text-align:center;color:#f87171;">Gagal memuat data log.</td></tr>';
    }
};

window.renderLeaderMonitorLog = function () {
    const tbody = document.getElementById('leadermonitor-tbody');
    if (!tbody) return;

    const startVal = document.getElementById('leadermonitor-filter-start')?.value;
    const endVal = document.getElementById('leadermonitor-filter-end')?.value;
    const statusVal = document.getElementById('leadermonitor-filter-status')?.value || 'all';

    const startDate = startVal ? new Date(startVal + 'T00:00:00') : null;
    const endDate = endVal ? new Date(endVal + 'T23:59:59') : null;

    const filtered = allLeaderMonitorInspections.filter(item => {
        const dateStr = item.inspection_date || item.uploaded_at;
        if (dateStr) {
            const dateObj = new Date(dateStr);
            if (!isNaN(dateObj.getTime())) {
                if (startDate && dateObj < startDate) return false;
                if (endDate && dateObj > endDate) return false;
            }
        }

        const fail = Number(item.qty_fail || item.no_qty) || 0;
        const hasDefects = fail > 0;
        const stLower = String(item.status || '').toLowerCase().trim();
        const isOnHold = stLower === 'in-progress' || stLower === 'in progress';
        const leaderApproved = item.approved_by_leader && item.approved_by_leader.trim().length > 0;

        if (statusVal === 'pending') {
            return hasDefects && !leaderApproved;
        } else if (statusVal === 'approved') {
            return hasDefects && leaderApproved;
        } else if (statusVal === 'autopass') {
            return !hasDefects && !isOnHold;
        }
        return true;
    });

    if (!filtered.length) {
        tbody.innerHTML = '<tr><td colspan="9" style="padding:48px;text-align:center;color:rgba(255,255,255,0.45);">Tidak ada data monitoring yang sesuai filter.</td></tr>';
        return;
    }

    filtered.sort((a, b) => new Date(b.inspection_date || b.uploaded_at) - new Date(a.inspection_date || a.uploaded_at));

    tbody.innerHTML = filtered.map(item => {
        const fail = Number(item.qty_fail || item.no_qty) || 0;
        const inspect = Number(item.qty_inspect) || 0;
        const hasDefects = fail > 0;
        const leaderApproved = item.approved_by_leader && item.approved_by_leader.trim().length > 0;

        let dateFormatted = '—';
        const rawDate = item.inspection_date || item.uploaded_at || item.created_at;
        if (rawDate) {
            const dObj = new Date(rawDate);
            if (!isNaN(dObj.getTime())) {
                dateFormatted = dObj.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
            } else {
                dateFormatted = String(rawDate).slice(0, 10);
            }
        }

        const stLower = String(item.status || '').toLowerCase().trim();
        const isOnHold = stLower === 'in-progress' || stLower === 'in progress';
        let statusBadge = '';
        if (hasDefects && leaderApproved) {
            statusBadge = '<span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:99px;background:rgba(59,130,246,0.15);color:#60a5fa;border:1px solid rgba(59,130,246,0.3);display:inline-block;white-space:nowrap;">Approved</span>';
        } else if (hasDefects) {
            statusBadge = '<span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:99px;background:rgba(245,158,11,0.15);color:#fbbf24;border:1px solid rgba(245,158,11,0.3);display:inline-block;white-space:nowrap;">Pending Approval</span>';
        } else if (isOnHold) {
            statusBadge = '<span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:99px;background:rgba(245,158,11,0.15);color:#fbbf24;border:1px solid rgba(245,158,11,0.3);display:inline-block;white-space:nowrap;">On Hold</span>';
        } else {
            statusBadge = '<span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:99px;background:rgba(16,185,129,0.15);color:#34d399;border:1px solid rgba(16,185,129,0.3);display:inline-block;white-space:nowrap;">Auto-Pass</span>';
        }

        const approvedText = item.approved_by_leader || '<span style="color:rgba(255,255,255,0.35);font-style:italic;">—</span>';

        const badges = [];
        const safeBondUrl = safeHref(item.bonding_test_url);
        if (safeBondUrl) {
            badges.push(`<a href="${safeBondUrl}" target="_blank" rel="noopener noreferrer"
                style="display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:6px;background:rgba(59,130,246,0.15);border:1px solid rgba(59,130,246,0.35);color:#60a5fa;text-decoration:none;transition:all 0.15s;"
                title="Lihat Berkas Bonding Test"
                onmouseover="this.style.background='rgba(59,130,246,0.3)'" onmouseout="this.style.background='rgba(59,130,246,0.15)'">
                <span class="material-symbols-outlined" style="font-size:15px;">science</span>
            </a>`);
        }
        const safeEvUrl = safeHref(item.evidence_url);
        if (safeEvUrl && item.evidence_url !== item.bonding_test_url) {
            badges.push(`<a href="${safeEvUrl}" target="_blank" rel="noopener noreferrer"
                style="display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:6px;background:rgba(16,185,129,0.15);border:1px solid rgba(16,185,129,0.35);color:#34d399;text-decoration:none;transition:all 0.15s;"
                title="Lihat Foto Bukti"
                onmouseover="this.style.background='rgba(16,185,129,0.3)'" onmouseout="this.style.background='rgba(16,185,129,0.15)'">
                <span class="material-symbols-outlined" style="font-size:15px;">image</span>
            </a>`);
        }
        const evidenceLink = badges.length > 0
            ? `<div style="display:inline-flex;gap:5px;justify-content:center;align-items:center;flex-direction:row;">${badges.join('')}</div>`
            : '<span style="color:rgba(255,255,255,0.35);font-style:italic;">—</span>';

        let actionBtn = '<span style="color:rgba(255,255,255,0.3);font-size:11px;">—</span>';
        if (hasDefects && !leaderApproved) {
            actionBtn = `
                <button type="button" onclick="window.approveMaterialLeader(${item.id})" 
                    style="background:rgba(16,185,129,0.2);border:1px solid rgba(16,185,129,0.4);color:#34d399;border-radius:6px;padding:4px 8px;font-size:11px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;gap:3px;transition:all 0.15s;"
                    onmouseover="this.style.background='rgba(16,185,129,0.35)'" onmouseout="this.style.background='rgba(16,185,129,0.2)'" title="Setujui Lot Material Defect ini">
                    <span class="material-symbols-outlined" style="font-size:14px;">check_circle</span> Approve
                </button>
            `;
        } else if (hasDefects && leaderApproved) {
            actionBtn = `<span style="font-size:11px;font-weight:700;color:#34d399;display:inline-flex;align-items:center;gap:2px;"><span class="material-symbols-outlined" style="font-size:14px;">verified</span> Disetujui</span>`;
        }

        return `<tr>
            <td style="padding:12px 14px;color:rgba(255,255,255,0.7);">${dateFormatted}</td>
            <td style="padding:12px 14px;font-weight:700;color:white;">${esc(item.inspector_nik || '—')}</td>
            <td style="padding:12px 14px;">
                <div style="font-weight:700;color:white;margin-bottom:2px;">PO: ${esc(item.po_no || item.po_number || '—')}</div>
                <div style="font-size:11px;color:rgba(255,255,255,0.5);">${esc(item.material_description || item.item_description || item.material_name || '—')}</div>
            </td>
            <td style="padding:12px 14px;text-align:right;font-weight:600;color:white;">${inspect.toLocaleString('id-ID')}</td>
            <td style="padding:12px 14px;text-align:right;font-weight:600;color:${fail > 0 ? '#f87171' : 'rgba(255,255,255,0.7)'};">${fail.toLocaleString('id-ID')}</td>
            <td style="padding:12px 14px;text-align:center;">${statusBadge}</td>
            <td style="padding:12px 14px;font-weight:700;color:white;">${approvedText}</td>
            <td style="padding:12px 14px;text-align:center;">${evidenceLink}</td>
            <td style="padding:12px 14px;text-align:center;">${actionBtn}</td>
        </tr>`;
    }).join('');
};

window.approveMaterialLeader = async function (id) {
    let leaderName = (currentUser?.name || currentUser?.display_name || currentUser?.nik || '').trim();
    if (!leaderName || leaderName.toUpperCase().includes('OPERATOR')) {
        leaderName = prompt('Masukkan Nama / NIK Leader yang menyetujui lot ini:', leaderName || 'Leader IQC');
    }
    if (!leaderName || !leaderName.trim()) return;
    leaderName = leaderName.trim();

    try {
        const { error } = await supabase
            .from('material_inspections')
            .update({ approved_by_leader: leaderName })
            .eq('id', id);

        if (error) throw new Error(error.message);

        // Update local state
        const item = allLeaderMonitorInspections.find(i => i.id === id);
        if (item) item.approved_by_leader = leaderName;

        showToast(`Lot berhasil disetujui oleh ${leaderName}`, 'success');
        window.renderLeaderMonitorLog();
    } catch (err) {
        console.error('approveMaterialLeader error:', err);
        showToast('Gagal menyetujui lot: ' + err.message, 'error');
    }
};

window.applyLeaderMonitorFilter = function () {
    window.renderLeaderMonitorLog();
};

window.resetLeaderMonitorFilter = function () {
    const today = new Date();
    const todayStr = toLocalDateStr(today);
    const startEl = document.getElementById('leadermonitor-filter-start');
    const endEl = document.getElementById('leadermonitor-filter-end');
    const statusSelect = document.getElementById('leadermonitor-filter-status');
    if (startEl) startEl.value = todayStr;
    if (endEl) endEl.value = todayStr;
    if (statusSelect) statusSelect.value = 'all';
    window.renderLeaderMonitorLog();
};

// ─── PASS ALL MATERIAL TYPE FILTER ────────────────────────────

function populatePassAllMaterialTypeFilter() {
    const select = document.getElementById('passall-filter-material-type');
    if (!select) return;

    // Collect unique non-empty material types from allMasterData (pending only)
    const types = [...new Set(
        allMasterData
            .filter(d => d.material_type && d.material_type.trim())
            .map(d => d.material_type.trim())
    )].sort();

    select.innerHTML = `<option value="all">Semua Material Type</option>`
        + types.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
}

// ─── CLAIM MECHANISM ──────────────────────────────────────────

let claimTargetData = null;

window.openClaimModal = function (rowIdx) {
    const d = allMasterData.find(m => m.row_idx === rowIdx);
    if (!d) { showToast('Data tidak ditemukan.', 'error'); return; }

    claimTargetData = d;

    const el = id => document.getElementById(id);
    if (el('claim-po-display')) el('claim-po-display').textContent = d.po_number;
    if (el('claim-material-display')) el('claim-material-display').textContent = d.material_name;
    if (el('claim-vendor-display')) el('claim-vendor-display').textContent = d.vendor_name;
    if (el('claim-mattype-display')) el('claim-mattype-display').textContent = d.material_type || '—';
    if (el('claim-planned-display')) el('claim-planned-display').textContent = `${Number(d.planned_qty).toLocaleString('id-ID')} ${d.uom}`;
    if (el('claim-qty-input')) { el('claim-qty-input').value = ''; el('claim-qty-input').max = d.planned_qty - 1; }
    if (el('claim-reason-input')) el('claim-reason-input').value = '';
    if (el('claim-ref-input')) el('claim-ref-input').value = '';
    if (el('claim-error-msg')) el('claim-error-msg').textContent = '';

    const modal = document.getElementById('claim-modal');
    if (modal) {
        modal.style.display = 'flex';
        requestAnimationFrame(() => {
            modal.style.opacity = '1';
            const box = modal.querySelector('.claim-modal-box');
            if (box) box.style.transform = 'scale(1)';
        });
    }
};

window.closeClaimModal = function () {
    const modal = document.getElementById('claim-modal');
    if (modal) {
        modal.style.opacity = '0';
        const box = modal.querySelector('.claim-modal-box');
        if (box) box.style.transform = 'scale(0.95)';
        setTimeout(() => { modal.style.display = 'none'; }, 200);
    }
    claimTargetData = null;
};

window.submitClaim = async function () {
    if (!claimTargetData) return;

    const claimQty = Number(document.getElementById('claim-qty-input')?.value);
    const reason = document.getElementById('claim-reason-input')?.value.trim();
    const refNumber = document.getElementById('claim-ref-input')?.value.trim() || '';
    const errorEl = document.getElementById('claim-error-msg');

    if (!claimQty || claimQty <= 0) {
        if (errorEl) errorEl.textContent = 'Qty klaim harus lebih dari 0.';
        return;
    }
    if (claimQty >= claimTargetData.planned_qty) {
        if (errorEl) errorEl.textContent = `Qty klaim tidak boleh melebihi atau sama dengan planned qty (${claimTargetData.planned_qty}).`;
        return;
    }
    if (!reason) {
        if (errorEl) errorEl.textContent = 'Alasan klaim wajib diisi.';
        return;
    }
    if (errorEl) errorEl.textContent = '';

    const submitBtn = document.getElementById('claim-submit-btn');
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Memproses...'; }

    try {
        if (MATERIAL_TEST_MODE) {
            await new Promise(r => setTimeout(r, 1000));
            const oldPlanned = Number(claimTargetData.planned_qty) || 0;
            const idx = allMasterData.findIndex(m => m.row_idx === claimTargetData.row_idx);
            if (idx >= 0) allMasterData[idx].planned_qty = oldPlanned - claimQty;
            window.closeClaimModal();
            renderMasterTable();
            showToast(`Klaim berhasil (simulasi): Qty dikurangi ${claimQty}. Planned Qty baru: ${oldPlanned - claimQty}`, 'success');
            return;
        }

        const result = await apiSubmitClaim({
            masterDataId: claimTargetData.id || claimTargetData.row_idx,
            claimQty,
            reason,
            refNumber,
            submittedBy: currentUser?.name || currentUser?.nik || 'admin'
        });

        window.closeClaimModal();
        showToast(result?.message || 'Klaim berhasil.', 'success');
        await loadMasterData();
        renderMasterTable();
    } catch (err) {
        if (errorEl) errorEl.textContent = 'Gagal: ' + err.message;
        console.error(err);
    } finally {
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Ajukan Klaim'; }
    }
};

// ─── CLAIMS HISTORY TAB ───────────────────────────────────────

window.loadClaimsHistory = async function () {
    const tbody = document.getElementById('claims-tbody');
    const countEl = document.getElementById('claims-count');
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="9" style="padding:32px;text-align:center;color:#94a3b8;">Memuat data...</td></tr>`;

    try {
        if (MATERIAL_TEST_MODE) {
            tbody.innerHTML = `<tr><td colspan="9" style="padding:32px;text-align:center;color:#94a3b8;">Belum ada riwayat klaim (test mode).</td></tr>`;
            return;
        }

        const result = await apiGetClaims();
        const data = result.data || [];
        if (countEl) countEl.textContent = `${data.length} record`;

        if (!data.length) {
            tbody.innerHTML = `<tr><td colspan="9" style="padding:32px;text-align:center;color:#94a3b8;">Belum ada riwayat klaim.</td></tr>`;
            return;
        }

        tbody.innerHTML = data.map((c, i) => {
            const dateStr = c.created_at ? String(c.created_at).substring(0, 16).replace('T', ' ') : '—';
            return `<tr style="border-bottom:1px solid rgba(255,255,255,0.06);">
                <td style="padding:10px 14px;color:rgba(255,255,255,0.5);font-size:12px;">${dateStr}</td>
                <td style="padding:10px 14px;font-weight:700;color:#ffffff;font-size:13px;">${esc(String(c.po_number || '—'))}</td>
                <td style="padding:10px 14px;color:#34d399;font-weight:600;font-size:13px;">${esc(String(c.material_name || '—'))}</td>
                <td style="padding:10px 14px;color:rgba(255,255,255,0.7);font-size:12px;">${esc(String(c.vendor_name || '—'))}</td>
                <td style="padding:10px 14px;color:rgba(255,255,255,0.55);font-size:12px;">${esc(String(c.material_type || '—'))}</td>
                <td style="padding:10px 14px;text-align:right;font-weight:700;color:#f87171;">${Number(c.claimed_qty || 0).toLocaleString('id-ID')}</td>
                <td style="padding:10px 14px;text-align:right;color:rgba(255,255,255,0.6);font-size:12px;">${Number(c.original_planned_qty || 0).toLocaleString('id-ID')} → <span style='color:#34d399;font-weight:700;'>${Number(c.new_planned_qty || 0).toLocaleString('id-ID')}</span></td>
                <td style="padding:10px 14px;color:rgba(255,255,255,0.7);font-size:12px;max-width:200px;">${esc(String(c.reason || '—'))}</td>
                <td style="padding:10px 14px;color:rgba(255,255,255,0.5);font-size:12px;">${esc(String(c.submitted_by || '—'))}</td>
            </tr>`;
        }).join('');
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="9" style="padding:32px;text-align:center;color:#f87171;">Gagal memuat: ${err.message}</td></tr>`;
        if (countEl) countEl.textContent = '0 record';
    }
};

// ─── SYNC ORPHANED STATUS ─────────────────────────────────────
// Status di-sync otomatis oleh trigger trg_sync_md_status di PostgreSQL.

window.syncOrphanedStatus = async function () {
    showToast('Status dikelola otomatis oleh database trigger. Tidak perlu sync manual.', 'info');
    await loadMasterData();
};
