# sync-strava-meals

Cloud Function (Python 3.12, gen2), která stáhne objednaná jídla ze **strava.cz**
a uloží je do Firestore `mealOrders/johanka`. Volá ji tlačítko 🍽️ ve widgetu rozvrhu.

**Tento zdroják byl do repa zachráněn 11. 8. 2026 z Cloud Storage** — do té doby existoval
jen jako nasazená funkce v Google Cloudu a nikde jinde nebyl (kdyby ho bylo potřeba upravit,
nebylo z čeho vycházet).

Podrobný popis fungování: [`docs/ROZVRH-A-STRAVA.md`](../../docs/ROZVRH-A-STRAVA.md).

## Parametry nasazené verze

| | |
|---|---|
| region | europe-west1 |
| entry point | `sync_strava_meals` |
| runtime | python312 |
| timeout / paměť | 60 s / 256 MB |
| URL | `https://europe-west1-iotuyapp.cloudfunctions.net/sync-strava-meals` |

Přihlašovací údaje čte z Firestore `appConfig/apiKeys`
(`strava_username`, `strava_password`, `strava_canteen`) — **nejsou a nesmí být v kódu**.

## Nasazení

Tahle funkce **není** součástí `firebase deploy --only functions` (ten nasazuje jen Node.js
funkce ze složky `functions/`). Nasazuje se samostatně přes gcloud:

```bash
gcloud functions deploy sync-strava-meals \
  --gen2 --runtime=python312 --region=europe-west1 \
  --source=. --entry-point=sync_strava_meals \
  --trigger-http --allow-unauthenticated --max-instances=1 \
  --project=iotuyapp
```

`gcloud` na domácím PC není — příkaz pustit v Google Cloud Shellu ve složce s tímhle zdrojákem
(nebo si `gcloud` nainstalovat).

**Pořadí při změně přihlašování: nejdřív funkce, hned potom web** (push → Netlify). Stará funkce
nepovoluje hlavičku `Authorization`, takže by prohlížeč volání z nového webu zablokoval. Mezi oběma
kroky (a na stránkách otevřených ještě před nasazením, dokud se neobnoví) nejde jen ruční
tlačítko 🍽️; uložený jídelníček se zobrazuje dál.

Kontrola po nasazení: adresa otevřená v prohlížeči bez přihlášení musí vrátit `401 Chybí přihlášení`.

## Kdo smí funkci volat

Jen přihlášený člen rodiny — stejný postup jako `netlify/lib/familyAuth.cjs`, a to dřív, než se
načtou hesla nebo zavolá strava.cz:

1. klient pošle Firebase ID token v hlavičce `Authorization: Bearer …`, funkce ověří podpis,
   platnost a projekt,
2. s tím tokenem zkusí přečíst `appSettings/main` → rozhodnou Firestore pravidla `isFamily()`.

Odmítnutí: `401` (chybí / neplatné přihlášení), `403` (cizí účet), `503` (Google teď neodpovídá).
`--allow-unauthenticated` v příkazu musí zůstat: prohlížeč neumí ověření Google Cloudu, volajícího
kontroluje funkce sama. CORS je povolený jen pro rodinný web a jeho náhledy na Netlify, z `localhost`
tlačítko nefunguje.

Zůstatek na kontě se ukládá jen do Firestore, v odpovědi není. Když strava.cz nepošle žádná jídla,
uložený jídelníček se nepřepíše.
