// ============================================================
// db.js — Supabase Data Service untuk Admin CRUD
// Mengelola: defects, app_users, vendors, components
// ============================================================

import { createClient }  from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { supabase as authClient } from './auth.js';

const SUPABASE_URL      = 'https://mymzszufrwmpkpmmlnnc.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im15bXpzenVmcndtcGtwbW1sbm5jIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyNzgwODksImV4cCI6MjA5Mjg1NDA4OX0.gGu3xJ0yjUmLncz277gGSP8qiV8TiBrlJvg3C-t6ZJw';

// Gunakan client auth yang sudah ada (production), atau buat baru (test mode)
export const db = authClient ?? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: 'eqms_auth_v1',
    },
});
export const supabase = db;

// ─── Helper internal ─────────────────────────────────────────

function unwrap({ data, error }, ctx) {
    if (error) throw new Error(`[db.${ctx}] ${error.message}`);
    return data;
}

// ─── DEFECTS ─────────────────────────────────────────────────

export async function dbGetDefects() {
    return unwrap(await db.from('defects').select('*').order('id'), 'getDefects');
}

export async function dbInsertDefect({ name, label, category }) {
    return unwrap(
        await db.from('defects').insert({ name, label, category }).select().single(),
        'insertDefect'
    );
}

export async function dbUpdateDefect(id, { name, label, category }) {
    return unwrap(
        await db.from('defects').update({ name, label, category }).eq('id', id).select().single(),
        'updateDefect'
    );
}

export async function dbDeleteDefect(id) {
    unwrap(await db.from('defects').delete().eq('id', id), 'deleteDefect');
}

// ─── APP USERS ───────────────────────────────────────────────

export async function dbGetAppUsers() {
    return unwrap(await db.from('app_users').select('*').order('id'), 'getAppUsers');
}

// ─── Helper: ambil JWT sesi aktif ─────────────────────────────────────────────
async function getAccessToken() {
    const { data: { session } } = await db.auth.getSession();
    return session?.access_token ?? null;
}

// ─── Helper: panggil admin API endpoint (Vercel functions) ────────────────────
async function callAdminApi(endpoint, method, body) {
    const token = await getAccessToken();
    if (!token) throw new Error('Tidak ada sesi aktif. Silakan login ulang.');
    const res = await fetch(endpoint, {
        method,
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || `Server error (${res.status})`);
    return json;
}

/**
 * Buat user baru di Supabase Auth + app_users via Vercel API.
 * Menggantikan dbInsertAppUser untuk pembuatan user yang bisa login.
 */
export async function dbCreateAuthUser({ nik, display_name, role, password, assigned_vendor }) {
    return callAdminApi('/api/create-user', 'POST', { nik, display_name, role, password, assigned_vendor: assigned_vendor || null });
}

/**
 * Perbarui display_name, role (+ opsional reset password & assigned_vendor) di auth + app_users.
 * @param {number} app_user_id — id dari tabel app_users
 */
export async function dbUpdateAuthUser(app_user_id, { display_name, role, password, assigned_vendor }) {
    return callAdminApi('/api/update-user', 'PATCH', { app_user_id, display_name, role, password, assigned_vendor: assigned_vendor || null });
}

/**
 * Hapus user dari Supabase Auth + app_users via Vercel API.
 * @param {number} app_user_id — id dari tabel app_users
 */
export async function dbDeleteAuthUser(app_user_id) {
    return callAdminApi('/api/delete-user', 'DELETE', { app_user_id });
}

// ─── Legacy stubs (tidak digunakan untuk user baru, tetap ada agar tidak break) ─
/** @deprecated Gunakan dbCreateAuthUser */
export async function dbInsertAppUser({ nik, display_name, role }) {
    return unwrap(
        await db.from('app_users').insert({ nik, display_name, role }).select().single(),
        'insertAppUser'
    );
}
/** @deprecated Gunakan dbUpdateAuthUser */
export async function dbUpdateAppUser(id, { nik, display_name, role }) {
    return unwrap(
        await db.from('app_users').update({ nik, display_name, role }).eq('id', id).select().single(),
        'updateAppUser'
    );
}
/** @deprecated Gunakan dbDeleteAuthUser */
export async function dbDeleteAppUser(id) {
    unwrap(await db.from('app_users').delete().eq('id', id), 'deleteAppUser');
}

// ─── VENDORS ─────────────────────────────────────────────────

export async function dbGetVendors() {
    return unwrap(await db.from('vendors').select('*').order('id'), 'getVendors');
}

export async function dbInsertVendor({ name, material_type }) {
    return unwrap(
        await db.from('vendors').insert({ name, material_type: material_type || null }).select().single(),
        'insertVendor'
    );
}

export async function dbUpdateVendor(id, { name, material_type }) {
    return unwrap(
        await db.from('vendors').update({ name, material_type: material_type || null }).eq('id', id).select().single(),
        'updateVendor'
    );
}

export async function dbDeleteVendor(id) {
    unwrap(await db.from('vendors').delete().eq('id', id), 'deleteVendor');
}

// ─── COMPONENTS ──────────────────────────────────────────────

export async function dbGetComponents() {
    return unwrap(await db.from('components').select('*').order('id'), 'getComponents');
}

export async function dbInsertComponent({ name, vendor_id }) {
    return unwrap(
        await db.from('components').insert({ name, vendor_id: vendor_id || null }).select().single(),
        'insertComponent'
    );
}

export async function dbUpdateComponent(id, { name, vendor_id }) {
    return unwrap(
        await db.from('components').update({ name, vendor_id: vendor_id || null }).eq('id', id).select().single(),
        'updateComponent'
    );
}

export async function dbDeleteComponent(id) {
    unwrap(await db.from('components').delete().eq('id', id), 'deleteComponent');
}

// ─── PROCESSES ──────────────────────────────────────────────

export async function dbGetProcesses() {
    return unwrap(await db.from('processes').select('*').order('id'), 'getProcesses');
}

export async function dbInsertProcess({ name, component_id, material_type }) {
    return unwrap(
        await db.from('processes').insert({ name, component_id: component_id || null, material_type: material_type || null }).select().single(),
        'insertProcess'
    );
}

export async function dbUpdateProcess(id, { name, component_id, material_type }) {
    return unwrap(
        await db.from('processes').update({ name, component_id: component_id || null, material_type: material_type || null }).eq('id', id).select().single(),
        'updateProcess'
    );
}

export async function dbDeleteProcess(id) {
    unwrap(await db.from('processes').delete().eq('id', id), 'deleteProcess');
}

// ─── STYLE MODELS ────────────────────────────────────────────

export async function dbGetStyleModels() {
    let allData = [];
    let page = 0;
    const pageSize = 1000;
    
    while (true) {
        const from = page * pageSize;
        const to = from + pageSize - 1;
        
        const res = await db.from('style_models')
            .select('*')
            .order('style_number')
            .range(from, to);
            
        const data = unwrap(res, 'getStyleModels');
        if (!data || data.length === 0) {
            break;
        }
        
        allData = allData.concat(data);
        if (data.length < pageSize) {
            break; // Tidak ada halaman berikutnya
        }
        page++;
    }
    
    return allData;
}

export async function dbInsertStyleModel({ style_number, model_name }) {
    return unwrap(
        await db.from('style_models')
            .insert({ style_number: style_number.trim().toUpperCase(), model_name: model_name.trim() })
            .select().single(),
        'insertStyleModel'
    );
}

export async function dbUpdateStyleModel(id, { style_number, model_name }) {
    return unwrap(
        await db.from('style_models')
            .update({ style_number: style_number.trim().toUpperCase(), model_name: model_name.trim() })
            .eq('id', id).select().single(),
        'updateStyleModel'
    );
}

/** Upsert banyak model sekaligus (batch). Duplikat style_number akan di-update. */
export async function dbUpsertStyleModelsBatch(rows) {
    // rows = [{ style_number, model_name }, ...]
    const clean = rows.map(r => ({
        style_number: String(r.style_number).trim().toUpperCase(),
        model_name:   String(r.model_name).trim(),
    })).filter(r => r.style_number && r.model_name);

    if (clean.length === 0) return [];

    return unwrap(
        await db.from('style_models')
            .upsert(clean, { onConflict: 'style_number' })
            .select(),
        'upsertStyleModelsBatch'
    );
}

export async function dbDeleteStyleModel(id) {
    unwrap(await db.from('style_models').delete().eq('id', id), 'deleteStyleModel');
}

/**
 * Sinkronkan perubahan master style_models ke seluruh baris subcont_inspections
 * yang memiliki style_number terkait (termasuk multi-style dipisah koma).
 */
export async function dbSyncModelToSubcontInspections(pairs) {
    const styleModelMap = new Map();
    (pairs || []).forEach(p => {
        const st = String(p?.style_number || '').trim().toUpperCase();
        const mn = String(p?.model_name || '').trim();
        if (st && mn) styleModelMap.set(st, mn);
    });
    if (styleModelMap.size === 0) return 0;

    let allRows = [];
    let page = 0;
    const pageSize = 1000;
    while (true) {
        const from = page * pageSize;
        const to = from + pageSize - 1;
        const res = await db
            .from('subcont_inspections')
            .select('session_id, style_number, model')
            .not('style_number', 'is', null)
            .range(from, to);
        const data = unwrap(res, 'syncModelToSubcontFetch');
        if (!data || data.length === 0) break;
        allRows = allRows.concat(data);
        if (data.length < pageSize) break;
        page++;
    }

    const updates = [];
    allRows.forEach(row => {
        const styles = String(row.style_number || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
        if (!styles.some(st => styleModelMap.has(st))) return;

        const existingModels = String(row.model || '').split(',').map(m => m.trim());
        const resolvedModels = styles.map((st, idx) => styleModelMap.get(st) || existingModels[idx] || '—');
        const newModel = resolvedModels.join(', ');
        if (newModel !== String(row.model || '')) {
            updates.push({ session_id: row.session_id, model: newModel });
        }
    });

    const nowIso = new Date().toISOString();
    for (let i = 0; i < updates.length; i += 20) {
        const chunk = updates.slice(i, i + 20);
        await Promise.all(chunk.map(u =>
            unwrap(
                db.from('subcont_inspections')
                    .update({ model: u.model, updated_at: nowIso })
                    .eq('session_id', u.session_id),
                'syncModelToSubcontUpdate'
            )
        ));
    }

    return updates.length;
}

