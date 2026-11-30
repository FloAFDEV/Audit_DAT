// scripts/data-safety-e2e.cjs
// =================================================================
// Intégrité des données dans un vrai navigateur (Playwright), sur un build
// de production servi localement, profils isolés — jamais de données
// réelles : uniquement le référentiel de démonstration semé au démarrage.
//
//  B1 — écritures concurrentes : station alourdie (+15 Mo de copies photo),
//       processeur ralenti (×6, Chromium) ; taps rapprochés sur deux
//       adhésifs, frappe rapide d'un commentaire ; écran = base.
//  B2 — imports invalides refusés via le menu, base inchangée ; restauration
//       depuis l'écran « Chargement impossible ».
//  B3 — date affichée = sauvegarde réellement restaurable ; restauration
//       répétée de la même sauvegarde.
//
// Usage : npm run build && node scripts/data-safety-e2e.cjs
//   DATA_E2E_BROWSERS=chromium,webkit (défaut : les deux)
// =================================================================
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { chromium, webkit, devices } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const PORT = Number(process.env.DATA_E2E_PORT || 4395);
const URL = `http://localhost:${PORT}/`;
const BROWSERS = (process.env.DATA_E2E_BROWSERS || 'chromium,webkit').split(',');
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? '✔' : '✘'} ${name}${detail ? ` — ${detail}` : ''}`); };

if (!fs.existsSync(path.join(DIST, 'index.html'))) { console.error('dist/ absent : lancez npm run build'); process.exit(2); }
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new globalThis.URL(req.url, URL).pathname);
    let file = path.join(DIST, pathname === '/' ? 'index.html' : pathname);
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=0, must-revalidate' });
    fs.createReadStream(file).pipe(res);
});

// ---------------------------------------------------------------- IndexedDB
const idb = (page, dbName, body) => page.evaluate(`new Promise((res, rej) => { const q = indexedDB.open('${dbName}'); q.onerror = () => rej(q.error); q.onsuccess = () => { const db = q.result; (${body})(db).then(v => { db.close(); res(v); }, e => { db.close(); rej(e); }); }; })`);
const allLieux = `db => new Promise(r => { const g = db.transaction('lieux').objectStore('lieux').getAll(); g.onsuccess = () => r(g.result); })`;
const dbDigest = async page => { const lieux = await idb(page, 'TisseoAuditDB', allLieux); const s = JSON.stringify(lieux); return `${lieux.length}:${s.length}:${[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)}`; };
const backupsMeta = page => idb(page, 'TisseoAuditBackups', `db => new Promise(r => { const g = db.transaction('meta').objectStore('meta').getAll(); g.onsuccess = () => r(g.result.sort((a, b) => b.createdAt.localeCompare(a.createdAt))); })`);
const backupContent = (page, id) => idb(page, 'TisseoAuditBackups', `db => new Promise(r => { const g = db.transaction('contents').objectStore('contents').get('${id}'); g.onsuccess = () => r(g.result && g.result.json); })`);
const inflate = (name, mb) => `db => new Promise(r => { const t = db.transaction('lieux', 'readwrite'); const s = t.objectStore('lieux'); const g = s.getAll();
  g.onsuccess = () => { const l = g.result.find(x => x.name === '${name}'); const holders = [];
    const walk = o => { if (!o || typeof o !== 'object') return; if (Array.isArray(o.adhesives)) o.adhesives.forEach(a => holders.push(a)); Object.values(o).forEach(walk); };
    l.modules.filter(m => m.type !== 'DAT').forEach(m => walk(m.data));
    const n = Math.max(1, Math.min(holders.length, 40)); const per = Math.floor(${mb} * 1024 * 1024 / n);
    const str = 'data:image/jpeg;base64,' + 'A'.repeat(per); holders.slice(0, n).forEach(h => { h.photo_base64 = str; });
    s.put(l); t.oncomplete = () => r(JSON.stringify(l).length); }; })`;
const findDat03 = `db => new Promise(r => { const g = db.transaction('lieux').objectStore('lieux').getAll(); g.onsuccess = () => { const out = [];
  const walk = o => { if (!o || typeof o !== 'object') return; if (o.name === 'DAT 03' && o.adhesives && !Array.isArray(o.adhesives)) out.push(o); Object.values(o).forEach(walk); };
  walk(g.result.find(l => l.name === 'Basso Cambo')); r(out[0]); }; })`;
const corruptLieu = `db => new Promise(r => { const t = db.transaction('lieux', 'readwrite'); t.objectStore('lieux').put({ id: 'corrompu', name: 'Corrompu', modules: [null] }); t.oncomplete = () => r(true); })`;

// ---------------------------------------------------------------- UI
const home = async page => { await page.goto(URL); await page.locator('.lieu-card').first().waitFor({ timeout: 90000 }); };
const openDat03 = async page => {
    await page.getByPlaceholder(/Rechercher|station/i).first().fill('Basso Cambo');
    await page.locator('.lieu-card', { hasText: 'Basso Cambo' }).first().click();
    await page.getByText('Sélectionner un module').waitFor({ timeout: 15000 });
    await page.getByText('DAT', { exact: true }).first().click();
    await page.getByText('Salle des billets').first().click();
    await page.getByText('DAT 03').first().click();
    await page.getByRole('button', { name: 'OK', exact: true }).first().waitFor({ timeout: 15000 });
};
const openSyncMenu = page => page.getByRole('button', { name: /^Sauvegarde/ }).first().click();
const confirmWithCode = async page => {
    const dialog = page.getByRole('dialog').last();
    const code = (await dialog.locator('.font-mono.text-2xl').innerText()).trim();
    await dialog.locator('input[inputmode="numeric"]').fill(code);
    await dialog.getByRole('button', { name: /Restaurer|Confirmer/ }).first().click();
};
const importFile = async (page, json) => {
    const file = path.join(os.tmpdir(), `auditref-e2e-${Date.now()}.json`);
    fs.writeFileSync(file, json);
    await page.locator('input[type="file"][accept="application/json"]').setInputFiles(file);
    await confirmWithCode(page);
    await page.waitForTimeout(2500);
    fs.rmSync(file, { force: true });
};
const settle = page => page.waitForTimeout(1500);

// ---------------------------------------------------------------- scénarios
const scenarioB1 = async (browser, name) => {
    for (const [mb, cpu] of [[0, 1], [15, name === 'chromium' ? 6 : 1]]) {
        const ctx = await browser.newContext(device(name));
        await ctx.addInitScript(() => localStorage.setItem('tisseo-audit-auth', 'true'));
        const page = await ctx.newPage();
        const errors = []; page.on('pageerror', e => errors.push(e.message));
        await home(page);
        if (mb) await idb(page, 'TisseoAuditDB', inflate('Basso Cambo', mb));
        if (cpu > 1) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: cpu });
        await home(page);
        await openDat03(page);
        const label = `[${name}] B1 station +${mb} Mo, CPU ×${cpu}`;
        let k = 0;
        for (const gap of [0, 10, 50]) {
            const i = k, j = k + 1; k += 2;
            await page.evaluate(([i, j, gap]) => new Promise(res => { const bs = [...document.querySelectorAll('button')].filter(b => b.textContent.trim() === 'OK'); bs[i].click(); setTimeout(() => { bs[j].click(); res(); }, gap); }), [i, j, gap]);
            await settle(page);
            const d = await idb(page, 'TisseoAuditDB', findDat03); const ids = Object.keys(d.adhesives);
            check(`${label} : 2 taps à ${gap} ms sur deux adhésifs`, d.adhesives[ids[i]] === 'OK' && d.adhesives[ids[j]] === 'OK', `${d.adhesives[ids[i]]} / ${d.adhesives[ids[j]]}`);
        }
        const ta = page.locator('textarea').first();
        for (const delay of [0, 60]) {
            await ta.fill(''); await settle(page);
            const text = 'Adhesif decolle cote quai';
            await ta.click(); await ta.pressSequentially(text, { delay });
            await settle(page);
            const d = await idb(page, 'TisseoAuditDB', findDat03);
            const shown = await ta.inputValue();
            check(`${label} : frappe ${delay} ms/touche, écran = base = texte saisi`, d.comment === text && shown === text, `base « ${d.comment} » écran « ${shown} »`);
        }
        check(`${label} : aucune erreur JavaScript`, errors.length === 0, errors.slice(0, 2).join(' | '));
        await ctx.close();
    }
};

const scenarioB2B3 = async (browser, name) => {
    const ctx = await browser.newContext({ ...device(name), acceptDownloads: true });
    await ctx.addInitScript(() => localStorage.setItem('tisseo-audit-auth', 'true'));
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await home(page);
    const L = `[${name}]`;

    // B2 — imports invalides via le menu : refusés, base inchangée, aucune sauvegarde consommée.
    for (const [label, json] of [['[]', '[]'], ['{"data":[]}', '{"data":[]}'], ['{"name":"x"}', '{"name":"x"}'],
        ['modules:[null]', JSON.stringify([{ id: 'x', name: 'X', modules: [null] }])],
        ['DAT data:null', JSON.stringify([{ id: 'x', name: 'X', modules: [{ id: 'm', type: 'DAT', name: 'DAT', data: null }] }])],
        ['modules:[{}]', JSON.stringify([{ id: 'x', name: 'X', modules: [{}] }])]]) {
        const before = await dbDigest(page);
        const backupsBefore = (await backupsMeta(page)).length;
        await importFile(page, json);
        const toastText = await page.getByText(/Données invalides|Format de fichier invalide/).first().innerText({ timeout: 8000 }).catch(() => '(aucun message)');
        const after = await dbDigest(page);
        await page.reload(); await page.locator('.lieu-card').first().waitFor({ timeout: 60000 });
        check(`${L} B2 import ${label} refusé, base intacte, redémarrage sain`, before === after && (await backupsMeta(page)).length === backupsBefore && (await dbDigest(page)) === before, toastText.replace(/\s+/g, ' ').slice(0, 110));
    }

    // B3 — import valide : sauvegarde préalable ; la date affichée est la sienne.
    const exportJson = await page.evaluate(() => new Promise(res => { const q = indexedDB.open('TisseoAuditDB'); q.onsuccess = () => { const t = q.result.transaction(['lieux', 'signageReferences']); const a = t.objectStore('lieux').getAll(); const b = t.objectStore('signageReferences').getAll(); t.oncomplete = () => { q.result.close(); res(JSON.stringify({ exportDate: new Date().toISOString(), formatVersion: 2, data: a.result, signageReferences: b.result })); }; }; }));
    const original = await dbDigest(page);
    await importFile(page, exportJson.replace('"Basso Cambo"', '"Basso Cambo (import E2E)"'));
    const latest = (await backupsMeta(page))[0];
    await openSyncMenu(page);
    const menuText = await page.getByText(/Dernier backup auto/).innerText();
    const shown = new Date(latest.createdAt).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    check(`${L} B3 date affichée = sauvegarde la plus récente (${latest.scope})`, menuText.includes(shown) && latest.scope === 'pre-import', menuText);
    // Restauration de cette sauvegarde, deux fois de suite, depuis la liste.
    for (const attempt of [1, 2]) {
        if (attempt === 2) await openSyncMenu(page);
        await page.getByText('Restaurer depuis un backup auto…').click();
        await page.locator(`[data-backup-id="${latest.id}"]`).getByRole('button', { name: 'Restaurer' }).click();
        await confirmWithCode(page);
        await page.waitForTimeout(2500);
        check(`${L} B3 restauration n°${attempt} de la même sauvegarde : état d'origine`, (await dbDigest(page)) === original && !!(await backupContent(page, latest.id)));
    }

    // B2 — écran « Chargement impossible » : restauration accessible.
    await idb(page, 'TisseoAuditDB', corruptLieu);
    await page.reload();
    await page.getByText('Chargement impossible').waitFor({ timeout: 60000 });
    await page.getByRole('button', { name: 'Restaurer une sauvegarde' }).click();
    await page.getByTestId('backups-list').waitFor({ timeout: 15000 });
    const list = await page.getByTestId('backups-list').locator('li').count();
    await page.locator(`[data-backup-id="${latest.id}"]`).getByRole('button', { name: 'Restaurer' }).click();
    await confirmWithCode(page);
    await page.locator('.lieu-card').first().waitFor({ timeout: 90000 });
    check(`${L} B2 écran d'erreur → restauration → application rechargée, données d'origine`, (await dbDigest(page)) === original, `${list} sauvegarde(s) listée(s)`);
    check(`${L} B2/B3 aucune erreur JavaScript`, errors.length === 0, errors.slice(0, 2).join(' | '));
    await ctx.close();
};

const device = name => { const d = { ...devices['iPad (gen 7)'] }; delete d.defaultBrowserType; if (name === 'webkit') delete d.isMobile; return d; };

(async () => {
    await new Promise(r => server.listen(PORT, r));
    try {
        for (const name of BROWSERS) {
            const browser = await (name === 'webkit' ? webkit : chromium).launch();
            try {
                await scenarioB2B3(browser, name);
                await scenarioB1(browser, name);
            } catch (e) { check(`[${name}] exécution`, false, e.message.split('\n')[0]); }
            finally { await browser.close(); }
        }
    } finally { server.close(); }
    const failed = results.filter(r => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} vérifications réussies`);
    process.exit(failed.length ? 1 : 0);
})();
