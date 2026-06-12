# SYNAXON Marketplace API – Kurzanleitung (MailStore-Instanzen)

So binde ich die SYNAXON Marketplace API an, um die MailStore-Kunden/-Instanzen
auszulesen. Grundlage: `https://api.synaxon.com/marketplace/v1`.

Der Ablauf ist immer **zweistufig**:
1. Mit Basic-Auth ein **Bearer-Token** holen.
2. Mit diesem Token die eigentlichen Daten (Instanzen, Profile) abfragen.

---

## 1. Authentifizierung – Token holen

**Endpunkt:** `POST {BASE}/auth/token`
**Auth:** OAuth2 `client_credentials` über HTTP-Basic-Auth im Header.

- Header `Authorization: Basic <base64(clientId:clientSecret)>`
- Body (klassisch form-urlencoded, funktioniert sicher):
  `grant_type=client_credentials&scope=sys-app`
- `scope` ist `sys-app`.

Für den `Basic`-Header gibt es **zwei gleichwertige Wege**. Welcher genutzt wird,
hängt nur davon ab, was du hinterlegt hast – das Ergebnis (der gesendete Header)
ist identisch.

### Variante A – fertiger Base64-Wert (empfohlen für die App)

Du hast den **fertigen Base64-`Basic`-Wert** (= `base64("clientId:clientSecret")`)
und sendest ihn direkt, ohne im Code etwas zusammenzubauen:

```bash
# AUTH = bereits erzeugter Base64-Wert, z. B. aus dem Portal / einmalig erstellt
AUTH="ZHVtbXk6ZHVtbXk="

curl -s -X POST "https://api.synaxon.com/marketplace/v1/auth/token" \
  -H "Authorization: Basic $AUTH" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "grant_type=client_credentials&scope=sys-app"
```

In der App entspricht das `SYNAXON_BASIC` in der `.env`.

### Variante B – clientId/clientSecret (Base64 selbst erzeugen)

Du hast `clientId` und `clientSecret` einzeln und verbindest sie mit `:` und
kodierst sie zur Laufzeit:

```bash
# Base64 aus clientId:clientSecret erzeugen
AUTH=$(printf '%s' "$CLIENT_ID:$CLIENT_SECRET" | base64)

curl -s -X POST "https://api.synaxon.com/marketplace/v1/auth/token" \
  -H "Authorization: Basic $AUTH" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "grant_type=client_credentials&scope=sys-app"
```

> Hinweis: Beide Varianten erzeugen denselben Header. Variante A spart das
> Zusammensetzen im Code; Variante B ist praktisch, wenn nur ID + Secret
> vorliegen. Den Base64-Wert für Variante A bekommst du genau über den
> `base64`-Befehl aus Variante B.

**Antwort:**
```json
{
  "access_token": "eyJ...",
  "token_type": "Bearer",
  "expires_in": 3599
}
```

### Gültigkeitsdauer
- `expires_in` ist in **Sekunden**, typisch **3599 (~1 Stunde)**.
- Praxis-Tipp: Token cachen und mit ~60 s Sicherheitsabzug erneuern, damit er
  nicht mitten in einem Request abläuft:
  `ablauf = jetzt + (expires_in - 60) * 1000`.
- Die `clientId`/`clientSecret` selbst sind dauerhaft gültig (bis im
  SYNAXON-Portal widerrufen) – nur das daraus erzeugte Token läuft ab.

---

## 2. Instanzen (= Kunden) holen

**Endpunkt:** `GET {BASE}/mailstore/instances`
**Auth:** `Authorization: Bearer <access_token>`

**Query-Parameter:**
- `limit` – Seitengröße, max. sinnvoll **100**
- `page` – Seitenindex, **0-basiert**
- `search` – optional, Volltextfilter auf den Instanznamen

```bash
curl -s "https://api.synaxon.com/marketplace/v1/mailstore/instances?limit=100&page=0" \
  -H "Authorization: Bearer $TOKEN"
```

**Antwort (paginiert):**
```json
{
  "data": [
    {
      "id": "abc123",
      "instanceId": "musterkunde",
      "name": "Muster GmbH",
      "status": "running",
      "sizeCount": 75000000000,
      "archives": [
        { "name": "admin" },
        { "name": "@catchall" },
        { "name": "user1@muster.de" },
        { "name": "user2@muster.de" }
      ]
    }
  ],
  "totalItems": 142
}
```

### Wichtige Felder
| Feld         | Bedeutung |
|--------------|-----------|
| `id`         | Eindeutige Instanz-ID (für Folge-Requests, z. B. Profile) |
| `instanceId` | Technischer Slug/Name der Instanz |
| `name`       | Anzeigename = i. d. R. der Kunde |
| `status`     | Betriebszustand, z. B. `running` |
| `sizeCount`  | Belegter Speicher in **Bytes** |
| `archives[]` | Liste der Archive (= Postfächer/Benutzer) je Instanz |

### Paginierung (Schema)
- `totalItems` = Gesamtzahl. Solange weiter blättern, bis
  `bisher_geladen >= totalItems` oder eine Seite leer (`data.length === 0`) ist.
- Letzte Seite alternativ: `floor(totalItems / limit)`.

### Archive richtig zählen (Lizenzen)
Nicht jedes Archiv ist ein abrechenbarer Benutzer. **System-Archive ausfiltern:**
- `name === "admin"`
- `name` beginnt mit `@` (z. B. `@catchall`)

Alles andere zählt als echter Benutzer/Lizenz.

---

## 3. Profile (Archivierungs-Jobs) – optional

Wenn du den Status der Archivierungsläufe je Instanz brauchst:

**Endpunkt:** `GET {BASE}/mailstore/profiles`
**Query:** `limit`, `page`, `search`, **`instanceId=<id aus Schritt 2>`**

```bash
curl -s "https://api.synaxon.com/marketplace/v1/mailstore/profiles?limit=100&page=0&instanceId=abc123" \
  -H "Authorization: Bearer $TOKEN"
```

Antwort wieder als `{ "data": [...], "totalItems": n }`. Relevante Felder pro
Profil u. a. `name` und `lastStatus` (z. B. `succeeded`). So lässt sich prüfen,
ob alle Instanzen `running` und alle Profile `succeeded` sind.

---

## Zusammenfassung der Endpunkte

| Zweck            | Methode | Pfad                          | Auth         |
|------------------|---------|-------------------------------|--------------|
| Token holen      | POST    | `/auth/token`                 | Basic        |
| Instanzen/Kunden | GET     | `/mailstore/instances`        | Bearer       |
| Profile/Jobs     | GET     | `/mailstore/profiles`         | Bearer       |

Base-URL: `https://api.synaxon.com/marketplace/v1`

## Zugangsdaten
- `clientId` + `clientSecret` bekommst du im **SYNAXON-Portal / Marketplace**.
- Zwei Ablage-Varianten (siehe Abschnitt 1):
  - **Variante A:** fertiger Base64-`Basic`-Wert → in der App `SYNAXON_BASIC`.
  - **Variante B:** `clientId` + `clientSecret` einzeln, Base64 wird zur Laufzeit
    gebildet.
- **Nie** im Repo committen, immer über `.env`/Secrets ablegen.
