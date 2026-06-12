/**
 * SYNAXON MailStore Dashboard – Backend
 *
 * Zero-Dependency Node.js-Server (Node >= 18, nutzt eingebautes fetch).
 * - Liest Zugangsdaten ausschließlich aus .env (nie an den Browser!)
 * - Holt Bearer-Token via Basic-Auth, cached ihn mit 60 s Sicherheitsabzug
 * - Proxy-Endpunkte: /api/instances (alle Seiten aggregiert), /api/profiles
 * - Liefert das Frontend aus ./public aus
 */

'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

// ---------------------------------------------------------------------------
// .env laden (bewusst ohne dotenv-Paket – keine Abhängigkeiten)
// ---------------------------------------------------------------------------
function loadEnv(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      // optionale Anführungszeichen entfernen
      if ((value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = value;
    }
  } catch {
    // keine .env vorhanden – Variablen können auch aus der Umgebung kommen
  }
}
loadEnv(path.join(__dirname, '.env'));

const BASE = process.env.SYNAXON_BASE_URL || 'https://api.synaxon.com/marketplace/v1';
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1'; // bewusst nur localhost

// ---------------------------------------------------------------------------
// Basic-Auth-Wert ermitteln (Variante A: SYNAXON_BASIC, Variante B: ID+Secret)
// ---------------------------------------------------------------------------
function getBasicAuth() {
  if (process.env.SYNAXON_BASIC) return process.env.SYNAXON_BASIC.trim();
  const id = process.env.SYNAXON_CLIENT_ID;
  const secret = process.env.SYNAXON_CLIENT_SECRET;
  if (id && secret) return Buffer.from(`${id}:${secret}`).toString('base64');
  return null;
}

// ---------------------------------------------------------------------------
// Token-Handling mit Cache (expires_in - 60 s)
// ---------------------------------------------------------------------------
let tokenCache = { token: null, expiresAt: 0 };

async function getToken() {
  const now = Date.now();
  if (tokenCache.token && now < tokenCache.expiresAt) return tokenCache.token;

  const basic = getBasicAuth();
  if (!basic) {
    const err = new Error('Keine Zugangsdaten konfiguriert. Bitte SYNAXON_BASIC oder SYNAXON_CLIENT_ID/SYNAXON_CLIENT_SECRET in der .env hinterlegen.');
    err.status = 503;
    throw err;
  }

  const res = await fetch(`${BASE}/auth/token`, {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials&scope=sys-app',
  });

  if (!res.ok) {
    const err = new Error(`Token-Anfrage fehlgeschlagen (HTTP ${res.status}). Zugangsdaten prüfen.`);
    err.status = res.status === 401 ? 401 : 502;
    throw err;
  }

  const data = await res.json();
  tokenCache = {
    token: data.access_token,
    expiresAt: now + (Number(data.expires_in || 3599) - 60) * 1000,
  };
  return tokenCache.token;
}

// ---------------------------------------------------------------------------
// API-Aufruf mit Bearer-Token (bei 401 einmal Token erneuern und retry)
// ---------------------------------------------------------------------------
async function apiGet(pathname, params = {}) {
  const url = new URL(`${BASE}${pathname}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getToken();
    const res = await fetch(url, { headers: { 'Authorization': `Bearer ${token}` } });
    if (res.status === 401 && attempt === 0) {
      tokenCache = { token: null, expiresAt: 0 }; // Token verworfen, neu holen
      continue;
    }
    if (!res.ok) {
      const err = new Error(`SYNAXON-API antwortete mit HTTP ${res.status} für ${pathname}`);
      err.status = 502;
      throw err;
    }
    return res.json();
  }
}

// Alle Seiten eines paginierten Endpunkts einsammeln
async function fetchAllPages(pathname, extraParams = {}) {
  const limit = 100;
  const all = [];
  let page = 0;
  let totalItems = Infinity;

  while (all.length < totalItems && page < 1000) {
    const result = await apiGet(pathname, { limit, page, ...extraParams });
    const data = Array.isArray(result?.data) ? result.data : [];
    totalItems = Number(result?.totalItems ?? data.length);
    if (data.length === 0) break;
    all.push(...data);
    page++;
  }
  return all;
}

// System-Archive (admin, @...) sind keine abrechenbaren Benutzer
function isBillableArchive(archive) {
  const name = String(archive?.name ?? '');
  return name !== 'admin' && !name.startsWith('@');
}

// ---------------------------------------------------------------------------
// Odoo External API (JSON-RPC) – Rechnungsentwurf je Kunde
// ---------------------------------------------------------------------------
let odooUidCache = null;

function odooConfig() {
  const { ODOO_URL, ODOO_DB, ODOO_USER, ODOO_API_KEY } = process.env;
  if (!ODOO_URL || !ODOO_DB || !ODOO_USER || !ODOO_API_KEY) {
    const err = new Error('Odoo ist nicht konfiguriert. Bitte ODOO_URL, ODOO_DB, ODOO_USER und ODOO_API_KEY in der .env hinterlegen.');
    err.status = 503;
    throw err;
  }
  return { url: ODOO_URL.replace(/\/+$/, ''), db: ODOO_DB, user: ODOO_USER, key: ODOO_API_KEY };
}

async function odooRpc(service, method, args) {
  const { url } = odooConfig();
  const res = await fetch(`${url}/jsonrpc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      method: 'call',
      params: { service, method, args },
      id: Math.floor(Math.random() * 1e9),
    }),
  });
  if (!res.ok) {
    const err = new Error(`Odoo antwortete mit HTTP ${res.status}`);
    err.status = 502;
    throw err;
  }
  const data = await res.json();
  if (data.error) {
    const msg = data.error.data?.message || data.error.message || 'Unbekannter Odoo-Fehler';
    const err = new Error(`Odoo-Fehler: ${msg}`);
    err.status = 502;
    throw err;
  }
  return data.result;
}

async function odooUid() {
  if (odooUidCache) return odooUidCache;
  const { db, user, key } = odooConfig();
  const uid = await odooRpc('common', 'authenticate', [db, user, key, {}]);
  if (!uid) {
    const err = new Error('Odoo-Anmeldung fehlgeschlagen – Benutzer/API-Schlüssel prüfen.');
    err.status = 401;
    throw err;
  }
  odooUidCache = uid;
  return uid;
}

async function odooExec(model, method, args, kwargs = {}) {
  const { db, key } = odooConfig();
  const uid = await odooUid();
  return odooRpc('object', 'execute_kw', [db, uid, key, model, method, args, kwargs]);
}

// Datensatz per Name finden: erst exakt (case-insensitive), dann unscharf.
// Bei Mehrdeutigkeit lieber abbrechen als falsch abrechnen.
async function odooFindByName(model, name, fields, label) {
  const search = (domain) =>
    odooExec(model, 'search_read', [domain], { fields, limit: 5 });

  let hits = await search([['name', '=ilike', name]]);
  if (hits.length === 0) hits = await search([['name', 'ilike', name]]);

  if (hits.length === 0) {
    const err = new Error(`${label} „${name}" wurde in Odoo nicht gefunden.`);
    err.status = 404;
    throw err;
  }
  if (hits.length > 1 && !hits.every((h) => h.name === hits[0].name)) {
    const err = new Error(`${label} „${name}" ist in Odoo mehrdeutig: ${hits.map((h) => h.name).join(', ')}. Bitte Namen eindeutig machen.`);
    err.status = 409;
    throw err;
  }
  return hits[0];
}

// Produkt suchen, bei Bedarf automatisch anlegen (Preis 0 → in Odoo pflegen)
async function odooEnsureProduct(name) {
  const search = (domain) =>
    odooExec('product.product', 'search_read', [domain], { fields: ['id', 'name', 'lst_price'], limit: 5 });

  let hits = await search([['name', '=ilike', name]]);
  if (hits.length === 0) hits = await search([['name', 'ilike', name]]);
  if (hits.length > 0) return hits[0];

  const ids = await odooExec('product.product', 'create', [[{ name, sale_ok: true, list_price: 0 }]]);
  const id = Array.isArray(ids) ? ids[0] : ids;
  console.log(`[Odoo] Produkt „${name}" neu angelegt (id ${id}, Preis 0 – bitte in Odoo pflegen).`);
  return { id, name, lst_price: 0, created: true };
}

async function createOdooInvoice(instance) {
  const productUserName = process.env.ODOO_PRODUCT_USER || 'MailStore Benutzer';
  const productStorageName = process.env.ODOO_PRODUCT_STORAGE || 'MailStore Speicher';

  const archives = Array.isArray(instance.archives) ? instance.archives : [];
  const userCount = archives.filter(isBillableArchive).length;
  // Abrechnung je angefangenem GB
  const gb = Math.max(1, Math.ceil(Number(instance.sizeCount || 0) / 1e9));

  const warnings = [];

  // Kunde suchen, bei Bedarf neu anlegen (nur Name – Stammdaten in Odoo pflegen)
  let partner;
  try {
    partner = await odooFindByName('res.partner', instance.name, ['id', 'name'], 'Kunde');
  } catch (err) {
    if (err.status !== 404) throw err; // Mehrdeutigkeit bleibt ein harter Fehler
    const ids = await odooExec('res.partner', 'create', [[{
      name: instance.name,
      is_company: true,
      comment: `Automatisch angelegt aus dem MailStore-Dashboard (SYNAXON-Instanz ${instance.instanceId}).`,
    }]]);
    partner = { id: Array.isArray(ids) ? ids[0] : ids, name: instance.name };
    warnings.push(`Kunde „${instance.name}" wurde neu in Odoo angelegt – bitte Adresse/Stammdaten dort ergänzen.`);
    console.log(`[Odoo] Kunde „${instance.name}" neu angelegt (id ${partner.id}).`);
  }

  const productUser = await odooEnsureProduct(productUserName);
  const productStorage = await odooEnsureProduct(productStorageName);

  for (const p of [productUser, productStorage]) {
    if (p.created) warnings.push(`Produkt „${p.name}" wurde neu in Odoo angelegt – bitte Verkaufspreis und Steuer dort pflegen.`);
    else if (!p.lst_price) warnings.push(`Produkt „${p.name}" hat Verkaufspreis 0 – bitte in Odoo pflegen.`);
  }

  const origin = `SYNAXON MailStore ${instance.instanceId || instance.id}`;
  const moveIds = await odooExec('account.move', 'create', [[{
    move_type: 'out_invoice',
    partner_id: partner.id,
    invoice_origin: origin,
    narration: `Automatisch erzeugt aus dem MailStore-Dashboard. Instanz: ${origin}, Status: ${instance.status}.`,
    invoice_line_ids: [
      [0, 0, {
        product_id: productUser.id,
        name: `${productUser.name} – ${userCount} Benutzer-Archive (Instanz ${instance.instanceId})`,
        quantity: userCount,
        price_unit: productUser.lst_price,
      }],
      [0, 0, {
        product_id: productStorage.id,
        name: `${productStorage.name} – ${gb} GB belegter Speicher (Instanz ${instance.instanceId})`,
        quantity: gb,
        price_unit: productStorage.lst_price,
      }],
    ],
  }]]);

  const moveId = Array.isArray(moveIds) ? moveIds[0] : moveIds;
  const [move] = await odooExec('account.move', 'read', [[moveId]], { fields: ['name', 'amount_total'] });

  return {
    invoiceId: moveId,
    invoiceName: move?.name,
    amountTotal: move?.amount_total,
    partner: partner.name,
    userCount,
    gb,
    warnings,
    link: `${odooConfig().url}/web#id=${moveId}&model=account.move&view_type=form`,
  };
}

// ---------------------------------------------------------------------------
// HTTP-Handler
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(body));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 10_000) {
        req.destroy();
        reject(Object.assign(new Error('Anfrage zu groß'), { status: 413 }));
      }
    });
    req.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}); }
      catch { reject(Object.assign(new Error('Ungültiges JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

async function handleApi(req, res, url) {
  // Rechnungsentwurf in Odoo anlegen
  if (url.pathname === '/api/odoo/invoice') {
    if (req.method !== 'POST') {
      return sendJson(res, 405, { error: 'Nur POST erlaubt' });
    }
    const body = await readJsonBody(req);
    const instanceRef = String(body.id || '');
    if (!instanceRef || !/^[\w.-]+$/.test(instanceRef)) {
      return sendJson(res, 400, { error: 'Feld „id" (Instanz-ID) fehlt oder ist ungültig' });
    }

    // Zahlen immer frisch von SYNAXON holen – nie den Client-Werten vertrauen
    const instances = await fetchAllPages('/mailstore/instances');
    const instance = instances.find((i) => String(i.id) === instanceRef);
    if (!instance) {
      return sendJson(res, 404, { error: `Instanz ${instanceRef} nicht gefunden` });
    }

    const result = await createOdooInvoice(instance);
    return sendJson(res, 200, result);
  }

  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Nur GET erlaubt' });
  }

  if (url.pathname === '/api/instances') {
    const instances = await fetchAllPages('/mailstore/instances');

    const mapped = instances.map((inst) => {
      const archives = Array.isArray(inst.archives) ? inst.archives : [];
      const billable = archives.filter(isBillableArchive);
      return {
        id: inst.id,
        instanceId: inst.instanceId,
        name: inst.name,
        status: inst.status,
        sizeBytes: Number(inst.sizeCount || 0),
        archiveCountTotal: archives.length,
        userCount: billable.length,
        users: billable.map((a) => a.name),
      };
    });

    return sendJson(res, 200, {
      totalInstances: mapped.length,
      totalUsers: mapped.reduce((s, i) => s + i.userCount, 0),
      totalSizeBytes: mapped.reduce((s, i) => s + i.sizeBytes, 0),
      instances: mapped,
    });
  }

  if (url.pathname === '/api/profiles') {
    const instanceId = url.searchParams.get('instanceId');
    if (!instanceId || !/^[\w.-]+$/.test(instanceId)) {
      return sendJson(res, 400, { error: 'Parameter instanceId fehlt oder ist ungültig' });
    }
    const profiles = await fetchAllPages('/mailstore/profiles', { instanceId });
    return sendJson(res, 200, {
      profiles: profiles.map((p) => ({ name: p.name, lastStatus: p.lastStatus })),
    });
  }

  return sendJson(res, 404, { error: 'Unbekannter API-Endpunkt' });
}

function serveStatic(res, urlPath) {
  const publicDir = path.join(__dirname, 'public');
  const safePath = path.normalize(urlPath === '/' ? '/index.html' : urlPath);
  const filePath = path.join(publicDir, safePath);

  // Path-Traversal verhindern
  if (!filePath.startsWith(publicDir + path.sep)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Nicht gefunden');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else {
      serveStatic(res, url.pathname);
    }
  } catch (err) {
    console.error(`[Fehler] ${req.method} ${url.pathname}:`, err.message);
    sendJson(res, err.status || 500, { error: err.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`SYNAXON MailStore Dashboard läuft auf http://${HOST}:${PORT}`);
  if (!getBasicAuth()) {
    console.warn('⚠️  Noch keine Zugangsdaten in der .env – bitte SYNAXON_BASIC eintragen (siehe .env.example).');
  }
});
