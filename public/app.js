'use strict';

const state = {
  instances: [],
  sortKey: 'name',
  sortAsc: true,
  search: '',
};

const $ = (sel) => document.querySelector(sel);

// ?blur=1 → Kundennamen/Instanzen unkenntlich machen (für Screenshots/Demos)
const DEMO_BLUR = new URLSearchParams(location.search).has('blur');

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** i).toFixed(i >= 3 ? 2 : 1)} ${units[i]}`;
}

function showMessage(text, isError = false) {
  const el = $('#message');
  el.textContent = text;
  el.classList.toggle('error', isError);
  el.hidden = false;
}

function hideMessage() {
  $('#message').hidden = true;
}

function render() {
  const term = state.search.toLowerCase();
  let rows = state.instances.filter((i) =>
    !term ||
    (i.name || '').toLowerCase().includes(term) ||
    (i.instanceId || '').toLowerCase().includes(term)
  );

  rows.sort((a, b) => {
    const va = a[state.sortKey] ?? '';
    const vb = b[state.sortKey] ?? '';
    const cmp = typeof va === 'number'
      ? va - vb
      : String(va).localeCompare(String(vb), 'de', { sensitivity: 'base' });
    return state.sortAsc ? cmp : -cmp;
  });

  const tbody = $('#tbody');
  tbody.replaceChildren(...rows.map((i) => {
    const tr = document.createElement('tr');

    const tdName = document.createElement('td');
    tdName.textContent = i.name || '–';
    if (!DEMO_BLUR) tdName.title = i.users.join(', ');

    const tdInstance = document.createElement('td');
    tdInstance.textContent = i.instanceId || '–';
    tdInstance.className = 'dim';

    if (DEMO_BLUR) {
      tdName.classList.add('blurred');
      tdInstance.classList.add('blurred');
    }

    const tdStatus = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = `badge ${i.status === 'running' ? 'running' : 'other'}`;
    badge.textContent = i.status || 'unbekannt';
    tdStatus.appendChild(badge);

    const tdUsers = document.createElement('td');
    tdUsers.textContent = i.userCount;
    tdUsers.className = 'num';

    const tdArchives = document.createElement('td');
    tdArchives.textContent = i.archiveCountTotal;
    tdArchives.className = 'num dim';

    const tdSize = document.createElement('td');
    tdSize.textContent = formatBytes(i.sizeBytes);
    tdSize.className = 'num';

    const tdAction = document.createElement('td');
    tdAction.className = 'action';
    const btn = document.createElement('button');
    btn.className = 'btn-invoice';
    btn.textContent = '🧾 Rechnung';
    btn.addEventListener('click', () => createInvoice(i, btn));
    tdAction.appendChild(btn);

    tr.append(tdName, tdInstance, tdStatus, tdUsers, tdArchives, tdSize, tdAction);
    return tr;
  }));

  $('#table').hidden = rows.length === 0 && state.instances.length === 0;

  if (state.instances.length > 0 && rows.length === 0) {
    showMessage('Keine Kunden passen zur Suche.');
  } else if (state.instances.length > 0) {
    hideMessage();
  }

  // Sortier-Indikator
  document.querySelectorAll('thead th').forEach((th) => {
    th.classList.toggle('sorted', th.dataset.sort === state.sortKey);
    th.classList.toggle('asc', th.dataset.sort === state.sortKey && state.sortAsc);
  });
}

function renderCards(summary) {
  $('#card-customers').textContent = summary.totalInstances;
  $('#card-users').textContent = summary.totalUsers;
  $('#card-size').textContent = formatBytes(summary.totalSizeBytes);
  $('#card-running').textContent =
    `${state.instances.filter((i) => i.status === 'running').length} / ${summary.totalInstances}`;
}

async function load() {
  const btn = $('#reload');
  btn.disabled = true;
  showMessage('Lade Daten von der SYNAXON-API …');
  try {
    const res = await fetch('/api/instances');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

    state.instances = data.instances;
    renderCards(data);
    render();
    if (state.instances.length === 0) {
      showMessage('Keine Instanzen gefunden.');
    } else {
      hideMessage();
    }
    $('#timestamp').textContent = new Date().toLocaleString('de-DE');
  } catch (err) {
    showMessage(`Fehler beim Laden: ${err.message}`, true);
  } finally {
    btn.disabled = false;
  }
}

async function createInvoice(instance, btn) {
  const gb = Math.max(1, Math.ceil(instance.sizeBytes / 1e9));
  const ok = confirm(
    `Rechnungsentwurf in Odoo erstellen?\n\n` +
    `Kunde: ${instance.name}\n` +
    `Benutzer-Archive: ${instance.userCount}\n` +
    `Speicher: ${gb} GB (angefangene GB)\n\n` +
    `Die Zahlen werden beim Erstellen frisch von SYNAXON geladen.`
  );
  if (!ok) return;

  btn.disabled = true;
  btn.textContent = '⏳ Erstelle …';
  try {
    const res = await fetch('/api/odoo/invoice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: instance.id }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

    const el = $('#message');
    el.classList.remove('error');
    el.replaceChildren();
    el.append(
      `✅ Rechnungsentwurf ${data.invoiceName || ''} für ${data.partner} erstellt ` +
      `(${data.userCount} Benutzer, ${data.gb} GB, Summe ${Number(data.amountTotal).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })}). `
    );
    const a = document.createElement('a');
    a.href = data.link;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = 'In Odoo öffnen ↗';
    el.append(a);
    for (const w of data.warnings || []) {
      el.append(document.createElement('br'), `⚠️ ${w}`);
    }
    el.hidden = false;
    btn.textContent = '✅ Erstellt';
  } catch (err) {
    showMessage(`Rechnung für ${instance.name} fehlgeschlagen: ${err.message}`, true);
    btn.disabled = false;
    btn.textContent = '🧾 Rechnung';
  }
}

$('#search').addEventListener('input', (e) => {
  state.search = e.target.value.trim();
  render();
});

$('#reload').addEventListener('click', load);

document.querySelectorAll('thead th').forEach((th) => {
  th.addEventListener('click', () => {
    const key = th.dataset.sort;
    if (state.sortKey === key) {
      state.sortAsc = !state.sortAsc;
    } else {
      state.sortKey = key;
      state.sortAsc = true;
    }
    render();
  });
});

load();
