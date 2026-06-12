# SYNAXON MailStore Dashboard mit Odoo-Abrechnung

Ein kleines Web-Dashboard, das alle MailStore-Kunden (Instanzen) aus der
**SYNAXON Marketplace API** ausliest und pro Kunde per Knopfdruck einen
**Rechnungsentwurf in Odoo** erzeugt — mit der Anzahl der E-Mail-Archive
(Benutzer/Lizenzen) und dem belegten Speicher als Rechnungspositionen.

![MailStore Dashboard – Kundenübersicht mit Abrechnungs-Knopf](docs/screenshot.png)

> ## ⚠️ Wichtiger Hinweis: Das ist eine Schnell-Demo!
>
> Dieses Projekt ist **in rund 20 Minuten als Live-Demo entstanden** —
> KI-gestützt mit Claude Code („Vibe Coding"), während eines laufenden
> Vortrags. Es zeigt, was mit der SYNAXON-API und der
> Odoo External API in kürzester Zeit möglich ist — es ist **kein fertiges
> Produkt** und wurde nicht für den produktiven Dauerbetrieb gehärtet
> (kein Login, keine Tests, keine Mandantenfähigkeit, kein Audit-Log).
>
> **Du kannst es als Basis verwenden — meine Empfehlung ist aber eine andere:**
> Nimm die beiliegende Datei [`SYNAXON_API_ANLEITUNG.md`](SYNAXON_API_ANLEITUNG.md),
> gib sie deinem KI-Coding-Werkzeug deiner Wahl (Claude Code, Cursor, Copilot …)
> und lass dir die Anwendung **sauber und passend zu deinen eigenen Prozessen
> neu bauen** — mit deiner Warenwirtschaft, deinen Preismodellen, deinem
> Rechnungslauf. Die API-Anleitung enthält alles, was das Werkzeug dafür
> wissen muss. Genau so ist auch diese Demo entstanden.

---

## Was es kann

- **Dashboard:** Übersichtskarten (Kunden, Lizenzen, Gesamtspeicher, Status)
  und eine durchsuch- und sortierbare Kundentabelle, live aus der SYNAXON-API
- **Lizenz-Zählung:** System-Archive (`admin`, `@catchall` …) werden
  automatisch herausgefiltert — gezählt werden nur abrechenbare Benutzer
- **Abrechnung per Klick:** „🧾 Rechnung"-Knopf pro Kunde erzeugt einen
  **Rechnungsentwurf** in Odoo mit zwei Positionen:
  1. Benutzer-Produkt × Anzahl Archive
  2. Speicher-Produkt × belegte GB (je angefangenem GB aufgerundet)
- **Selbstheilend:** Fehlende Kunden (Kontakte) und Produkte werden in Odoo
  automatisch angelegt; das Dashboard zeigt dann eine Warnung, dass
  Stammdaten/Preise in Odoo zu pflegen sind
- **Bewusst nur Entwürfe:** Gebucht wird nichts automatisch — jede Rechnung
  wird in Odoo geprüft und erst per Klick dort bestätigt

## Architektur & Sicherheit

```
Browser ──► lokaler Node.js-Server (Proxy) ──► SYNAXON Marketplace API
   │                                      └──► Odoo External API (JSON-RPC)
   └── sieht nur aufbereitete Daten, niemals Zugangsdaten
```

- **Keine Abhängigkeiten:** reines Node.js (≥ 18), kein `npm install` nötig
- **Alle Secrets nur serverseitig** in der `.env` (per `.gitignore`
  ausgeschlossen) — der Browser spricht ausschließlich mit dem lokalen Proxy
- SYNAXON-Bearer-Token wird gecacht (Ablauf − 60 s) und bei 401 erneuert
- Rechnungsdaten werden beim Klick **frisch von SYNAXON geladen** — den
  Zahlen im Browser wird nie vertraut
- Server bindet nur an `127.0.0.1`; Schutz gegen Path-Traversal;
  API-Antworten mit `Cache-Control: no-store`

## Installation

### Voraussetzungen

- **Node.js ≥ 18** ([nodejs.org](https://nodejs.org)) — mehr nicht
- Zugangsdaten zur **SYNAXON Marketplace API** (Client-ID + Secret).
  **Noch keinen API-Zugang?** Wende dich am besten direkt an **SYNAXON**
  (Partnerbetreuung bzw. Support) — dort wird der Zugang zur Marketplace API
  freigeschaltet und du bekommst Client-ID und Client-Secret.
- Ein **Odoo** (getestet mit v19, External API/JSON-RPC, funktioniert ab v14)
  mit einem Benutzer, für den ein **API-Schlüssel** erzeugt wurde
  (Anleitung dazu in Schritt 4)

### Schritt für Schritt

1. **Projekt herunterladen / klonen** und in den Ordner wechseln.

2. **Konfiguration anlegen:**
   ```bash
   cp .env.example .env
   ```

3. **SYNAXON-Zugang eintragen** (`.env`):
   ```ini
   # Variante A: fertiger Base64-Wert aus base64("clientId:clientSecret")
   SYNAXON_BASIC=<dein-base64-wert>
   ```
   Alternativ Variante B mit `SYNAXON_CLIENT_ID` und `SYNAXON_CLIENT_SECRET`
   einzeln — Details stehen in der `.env.example` und in der
   `SYNAXON_API_ANLEITUNG.md`. Die Zugangsdaten selbst bekommst du von
   SYNAXON (siehe Voraussetzungen).

4. **Odoo-Zugang eintragen** (`.env`):
   ```ini
   ODOO_URL=https://odoo.deinefirma.de
   ODOO_DB=name-der-datenbank
   ODOO_USER=du@deinefirma.de
   ODOO_API_KEY=<api-schlüssel>
   ```
   Den API-Schlüssel erzeugst du in Odoo unter
   *Einstellungen → Benutzer & Unternehmen → Benutzer → (dein Benutzer) →
   Reiter „Kontosicherheit" → Neuen API-Schlüssel entwickeln*. Der Schlüssel
   wird nur einmal angezeigt — direkt in die `.env` kopieren.
   Den Datenbanknamen (`ODOO_DB`) kennt dein Odoo-Hoster; bei eigenen
   Installationen ist er oft im Datenbank-Manager (`/web/database/manager`)
   sichtbar.

5. **Produktnamen prüfen** (`.env`):
   ```ini
   ODOO_PRODUCT_USER=MailStore Lizenz
   ODOO_PRODUCT_STORAGE=MailStore Speicher
   ```
   Existiert ein Produkt nicht, wird es beim ersten Klick automatisch
   angelegt — dann aber mit **Verkaufspreis 0 €**. Preise und Steuern
   pflegst du immer in Odoo, nie im Code.

6. **Starten:**
   ```bash
   node server.js
   ```
   Dann im Browser öffnen: **http://127.0.0.1:3000**
   (anderer Port: `PORT=3010 node server.js`)

### Bedienung

- Suche und Sortierung direkt in der Tabelle (Klick auf Spaltenköpfe)
- „⟳ Aktualisieren" lädt die Daten live neu
- „🧾 Rechnung" → Sicherheitsabfrage → Rechnungsentwurf entsteht in Odoo
- **Screenshot-Modus:** `http://127.0.0.1:3000/?blur=1` blendet Kundennamen
  und Instanzen unscharf aus — praktisch für Demos und Doku
- Die Entwürfe findest du in Odoo in der App **Rechnungsstellung /
  Buchhaltung** unter **Kunden → Rechnungen** (nicht in der Verkaufs-App!).
  Eine Rechnungsnummer bekommen sie erst beim Buchen.

## Bekannte Grenzen (bewusst, weil Demo)

- **Kein Login / keine Zugriffskontrolle** — nur für den lokalen Betrieb
  gedacht. Nicht ohne Authentifizierung ins Netz stellen!
- **Kein Schutz vor Doppel-Rechnungen** — zweimal klicken erzeugt zwei
  Entwürfe. Die Prüfung passiert beim Buchen in Odoo.
- **Partnerabgleich über den Namen** — heißt der Kunde in Odoo anders als
  in SYNAXON, wird ein neuer Kontakt angelegt statt der bestehende gefunden.
- **Speicher-Rundung** fest auf „je angefangenes GB" — Preismodelle wie
  Staffeln oder Freikontingente müssten ergänzt werden.
- Keine automatischen Tests, kein Logging-Framework, kein Deployment-Setup.

Für den produktiven Einsatz: siehe Hinweis-Kasten ganz oben — am besten mit
der `SYNAXON_API_ANLEITUNG.md` neu und passgenau bauen lassen.

## Dateien

| Datei | Zweck |
|---|---|
| `server.js` | Node.js-Server: SYNAXON-Proxy, Odoo-Anbindung, statische Auslieferung |
| `public/` | Frontend (HTML/CSS/JS, ohne Frameworks) |
| `.env.example` | Vorlage für die Konfiguration |
| `SYNAXON_API_ANLEITUNG.md` | Doku der SYNAXON Marketplace API — **ideale Grundlage für einen Eigenbau** |

---

## Autor & Kontakt

Erstellt von **Stefan Schwarz** (AI-Guys) — live in rund 20 Minuten,
KI-gestützt mit Claude Code.

Du hast Fragen, kommst bei der Einrichtung nicht weiter oder möchtest so
etwas **für deine eigenen Prozesse** gebaut haben? Melde dich gerne einfach:

- 📧 E-Mail: [stefan.schwarz@ai-guys.de](mailto:stefan.schwarz@ai-guys.de)
- 📅 Termin buchen: [calendly.com/stefanschwarz/30-minuten](https://calendly.com/stefanschwarz/30-minuten)
