# ioTuyApp — rodinný smart-home dashboard

Vite + React + TypeScript + Firebase (projekt `iotuyapp`). Repo je **VEŘEJNÉ** (github.com/jfnukal/IoTuyApp) — nikdy necommitovat klíče ani osobní údaje rodiny.

## Deploy (nic ručního přes Cloud Shell!)
- **Web (hosting)**: `git push` → Netlify nasadí samo (~1–2 min). Ostrá adresa pro rodinu: **https://iottuyapp.netlify.app/** (`iotuyapp.web.app` je nepoužívaná Firebase kopie).
- **Cloud Functions**: překlad pustí nasazení samo (`firebase.json` → predeploy `npm run build`, ten napřed zkopíruje `src/api` do `functions/src/sdilene/`). Nasazovat JMENOVITĚ a s delším limitem na načtení kódu (jinak spadne na „Cannot determine backend specification. Timeout after 10000"):
  ```
  FUNCTIONS_DISCOVERY_TIMEOUT=120 npx firebase-tools deploy --only functions:<jméno> --project iotuyapp
  ```
  Log: `npx firebase-tools functions:log --project iotuyapp`.
- **Python funkce `sync-strava-meals`** (`functions-python/`) do `firebase deploy` NEPATŘÍ — nasazuje se přes `gcloud`, viz její README.
- **Firestore rules**: jsou v repu (`firestore.rules`) → `npx firebase-tools deploy --only firestore:rules --project iotuyapp`. Neupravovat ručně v konzoli.

## Verze runtime a knihoven ve funkcích (stav 31. 8. 2026)
- Runtime **Node.js 22** (`functions/package.json` → `engines.node`). Node 20 byl zrušen k 30. 10. 2026, nešlo by už nasazovat.
- **firebase-functions 7.x**. Pozor: od verze 6 ukazuje kořen balíčku na API v2, takže staré funkce (`functions.region(...).pubsub.schedule(...)`, `.https.onCall`, `.firestore.document(...)`) musí importovat z **`firebase-functions/v1`** — jinak `functions.region is not a function`. Verze 7 navíc úplně zrušila `functions.config()` (tenhle projekt ho nepoužívá, tajemství jdou přes `secrets:` / Secret Manager).
- **firebase-admin ZÁMĚRNĚ zůstává na 13.x.** Verze 14 zrušila celý starý namespace, takže `admin.firestore()`, `admin.messaging()` ani `admin.firestore.FieldValue` by nefungovaly a všechny soubory by se musely přepsat na modulární importy (`getFirestore()`, `getMessaging()`, `FieldValue` z `firebase-admin/firestore`). Až na to dojde, je to mechanická, ale plošná změna — dělat ji samostatně a ověřit push notifikace.

## Letákové ceny (nákupní seznam)
Scraper kupi.cz na Apify **nepíše do Firestore přímo** (do 8/2026 to dělal generálním klíčem Firebase administrátora — ten je pryč). Posílá surová data POSTem funkci `prijmiLetaky` (`functions/src/letaky.ts`), která se prokazuje tajemstvím `SCRAPER_SECRET`, položky znormalizuje (`functions/src/normalizacePotravin.ts`) a uloží do `priceDeals` + razítko do `priceIndex/aktualni`.
- Scraper posílá do DVOU projektů: `family-dashboard-405db` (placený produkt, povinný cíl) a `iotuyapp` (tady, nepovinný cíl přes `IOTUYAPP_URL`/`IOTUYAPP_SECRET`). Každý má **vlastní, jiné** tajemství. Zdroják scraperu žije v repu Family-Dashboard (`scraper/src/main.js`) a do Apify se nahrává **ručně** — actor není napojený na git.
- `functions/src/letaky.ts` je kopie z Family-Dashboard. Vylepšení se mezi projekty nepřenášejí samy.
- Úklid starých nabídek dělá Firestore TTL nad polem `expiresAt` (Google Cloud konzole → Firestore → Time-to-live). **Zapnutý a funguje** (ověřeno čtením 30. 9. 2026: `npx firebase-tools firestore:indexes --project iotuyapp` → `priceDeals.expiresAt "ttl": true`, žádná nabídka s `expiresAt` starším než 24 h). ALE **1 958 nabídek ze starého přímého zápisu scraperu** (25.–29. 8., ID ve tvaru `Obchod--nazev`, konce 30. 8.–6. 9.) pole `expiresAt` nemá → úklid je nesmaže NIKDY. Hledání je vyřazuje jako prošlé, v databázi ale leží a stahují se s každou dávkou (~35 % kolekce). **Smaže je Jarek sám** (Claude trvalé mazání dat v ostré databázi dělat nesmí a auto-mode ho blokuje — nezkoušet): celou sbírku `priceDeals` ve Firebase konzoli těsně před úterním během scraperu, ten ji naplní znovu; návod má v Claude dokumentu „Úklid starých cen v nástěnce" (30. 9. 2026). Potom ověřit čtením: 0 nabídek bez `expiresAt`.

### PROŠLÁ AKCE SE NEUKAZUJE (30. 9. 2026, z FD 0201f24)
- `jeProslaAkce` v `priceMatching.ts`: `hledejVNabidkach` i `nabidniDruhy` (4. parametr `dnes`) vyřadí nabídky s `validUntil` před dneškem UŽ PŘED hledáním, ne až z výsledků (prošlá opravdová vejce by jinak schovávala dnešní aspik a výběr druhu by se řídil neplatným letákem). Nabídka bez `validUntil` zůstává, poslední den letáku ještě platí. `dnes` = MÍSTNÍ den `dnesniDatum()` (`src/hooks/useDnes.ts`; v komentářích převzatých z FD se jmenuje `klicDne`), nikdy `toISOString`.
- Paměť hledání v `pricesAPI.ts` platí jen ten den (`hlidejDen` + den v `klicHledani`). `PriceBadge` a `ShoppingRecommendation` mají `useDnes()` v závislostech efektu → hledají znovu do minuty po půlnoci a hned po rozsvícení displeje. **Každé nové místo, které hledá nebo ukazuje letákové ceny, musí brát `dnes` stejně.**
- Proč: FD 30. 9. ukázal „V Billa ušetříš 13 Kč oproti Kaufland, platí do 29. 9." — server drží nabídky 3 dny po konci letáku (`DNI_PO_VYPRSENI`), úterní dávka nový leták Billy nepřinesla a hledání hlídalo jen `isFuture`. Tady hledání do té doby bralo jako platné i ty staré nabídky bez `expiresAt` (výš, konce už 30. 8.–6. 9.).

### Hledání cen je srovnané s Family-Dashboard k commitu **0201f24** (30. 9. 2026)
- **1:1 s FD** (při dalším srovnání jen přenést, co v FD přibylo po 0201f24): `src/api/priceMatching.ts` (i s háčky ve volbách druhů — `puvodniSlovo`, „Instantní" ne „Instantni"), `src/api/productDictionary.ts`, `tests/ceny/spustit.mjs` + `ocekavani.mjs` + `vzorek.json`. `tests/ceny/doporuceni.mjs` jen bez případu „obchody kolem nás" (+ poznámka v hlavičce). `functions/src/normalizacePotravin.ts` se liší jen hlavičkou, `letaky.ts` jen komentáři (v FD beze změny od 31. 8.).
  `git -C C:/Users/jfnuk/Desktop/Family-Dashboard log --oneline 0201f24.. -- src/api/priceMatching.ts src/api/productDictionary.ts src/api/pricesAPI.ts src/api/shoppingAnalyzer.ts src/components/Widgets/ShoppingList tests/ceny functions/src/normalizacePotravin.ts functions/src/letaky.ts`
- `shoppingAnalyzer.ts` má i FD 2d0747e: **úspora v tipu jen proti obchodu, který věta jmenuje, a jen za zboží, které mají v aktuální akci OBA**, celé koruny (dřív proti nejdražšímu: „V Penny ušetříš 28 Kč oproti Albert", proti Albertu přitom 4 Kč). Pole `savings` zmizelo.
- **V FD navíc, sem NEPŘENESENO:** c8874d0 „Obchody kolem nás" (vypínání řetězců v Nastavení — nová funkce, ne oprava), e39663a čitelnost okna ve vzhledech FD (tady barvy natvrdo — netýká se), zkouška `test:ceny-obrazovka` (níž).
- **Upraveno pro jednu rodinu** (bez tarifů/vypínače cen, šablon, telemetrie, `households/{hid}` a ukázky `?simulace=ceny`): `pricesAPI.ts`, `shoppingAnalyzer.ts`, `PriceBadge.tsx`, `PriceDetailModal.tsx`, `DruhChooserModal.tsx`, `ShoppingRecommendation.tsx`, `ShoppingListModal.css`. Hlášky přes `alert()` (tady není `useDialog`), barvy natvrdo místo `--s-modal-*`.
- **Záměrně jinak než FD:** ruční hledání lupou se NEUČÍ alias (učí jen výběr druhu a výběr jiného nálezu po „✕ Špatný"); `DruhChooserModal` má `rezim="jine"` s poctivým tlačítkem „napíšu sám" a stačí mu 1 volba (v FD se po „Špatný" s jedinou další nabídkou neukáže nic — týká se 15 ze 71 běžných položek); `findCanonical`/`deleteAliasBySearch` berou i celou víceslovnou položku; „✕ Špatný" nemaže stažené ceny (`zapomenHledani`, v FD to stojí nové stažení celé kolekce); tip doporučení bez dvojité tečky. `aliasesAPI.ts` je bez `ensureResetOnce` (stejně jako FD — mazal aliasy v každém novém prohlížeči).
- Zkouška `npm run test:ceny`: **120/120** (stará logika před 29. 9. na téže sadě 41/50 — „vejce" vracelo Vejce v aspiku). Prošlá akce: 6 případů k 26. 8. + u KAŽDÉHO případu kontrola, že žádný výsledek není prošlý; kalibrace `CENY_SOUBOR=<stará verze>`: kód před 30. 9. propadne 8× (5× prošlá akce + 3× háčky), bez háčků 3×, vyřazení až z výsledků 3×, bez vyřazení ve výběru druhu 2×, „poslední den už neplatí" 7×. Půlnoc ověřena dočasnou stránkou (skutečná cenovka + doporučení nad falešnou databází, hodiny 29. 9. 23:59 → 0:00:26: nový kód přepne na Kaufland, paměť bez dne i starý kód dál „Billa … platí do 29. 9.").
- Zkouška `npm run test:ceny-doporuceni` (tip „Doporučení: …", z FD, od 30. 9. 2026 se souhlasem Jarka): **10/10**; kalibrace `DOPORUCENI_SOUBOR=<starý shoppingAnalyzer.ts>` 6×, s `CENY_SOUBOR=<staré hledání>` navíc zopakuje doslova „V Billa ušetříš 13 Kč oproti Kaufland, platí do 29. 9.". **Kdo mění `shoppingAnalyzer.ts` nebo hledání, pouští obě zkoušky.** `test:ceny-obrazovka` tu NENÍ (v FD potřebuje ukázku `npm run demo` s falešnou databází a Playwright — tady nic z toho; 30. 9. Jarek chtěl jen zkoušku doporučení).
- Nový serverový slovník platí až pro DALŠÍ dávku ze scraperu. Mezidobí (nový web, v databázi staré kategorie) je změřené: všech 50 hledání projde.

## Hlídané položky, výběr obchodu, živé ceny (21. 12. 2026)
- **⭐ Hlídané**: `allFamily/nakupHlidane` (seznam + `odbyto` = klíče nabídek, na které už člověk odpověděl; nový leták = nový klíč = ozve se znovu). Čistá logika `src/api/hlidane.ts`, UI `Hlidane.tsx` (pruh pod hlavičkou + okno). Hledá PŘÍSNĚJI než cenovka (všechna napsaná slova v názvu). Upozornění na telefon: funkce `hlidaneLetaky` (změna `priceIndex/aktualni` → 90 s klidu → jedna zpráva tomu, kdo věc přidal; co už se poslalo, je v `priceIndex/hlidaneOznameno`).
- **`functions/src/sdilene/` = kopie z `src/api`** (`kopiruj-sdilene.mjs` v `prebuild`, není v gitu, needitovat). `hlidane.ts`, `obchody.ts`, `priceMatching.ts`, `productDictionary.ts` proto smí importovat jen sebe navzájem. Po jejich změně nasadit i `functions:hlidaneLetaky`.
- **Obchody**: `allFamily/nakupObchody.stavy` (`rad`/`ne`), u položky `obchod` („Koupit tady", 📌). Pořadí dorovnává `src/api/obchody.ts` AŽ PO `hledejVNabidkach` (ten je 1:1 s FD a při stejné ceně nechával náhodné pořadí z databáze). Kdo ukazuje nabídky, volá `seradObchody`; kdo z nich počítá, `jenKamChodime`.
- **Ceny se obnovují samy**: `pricesAPI.ts` poslouchá razítko dávky, po minutě klidu (dávka chodí na dvakrát) zahodí staré ceny a zvedne `verzeCen`. **Vše, co ukazuje letákové ceny, musí mít v závislostech `useVerzeCen()` i `useDnes()`.** Ruční `obnovCeny()` = tlačítko 🔄 v detailu.
- **Ceny z offline paměti se NEPODEPISUJÍ novou verzí** — tak se staré ceny zasekly až do příští dávky. Klíč prohlížeče obsahuje i čas razítka.
- Stahují se jen platné nabídky (`validUntil >= dnes` + bez konce): 886 čtení místo 4 334, staré záznamy bez `expiresAt` už appku nestojí nic.
- Fotka letáku bez data konce platí týden (`konecLetaku`), dřív visela napořád.
- **Detail ceny** (`PriceDetailModal`) se otevře i u položky BEZ akce (🔍). Dodatky počítá `src/api/podobne.ts`: komu chybí platný leták (< 20 nabídek; bez toho „jinde to není" lhalo) a „Podobné jinde" → „Vyměnit" změní text položky i obchod. „Koupit jinde, i bez akce" = `obchod` + `obchodBezAkce`; taková položka se do doporučení jinam nepočítá.
- **Albert = jen leták HYPERmarketu** (rozhodnutí Jarka 25. 8.; Albert Krnov má na kupi.cz právě ten). Supermarket má jiné ceny — když uživatel ukáže na kupi.cz „Albert supermarket", není to chyba.
- **Kdy kupi.cz letáky zveřejňuje** (tabulka Jarka, FD `NAVRH-ceny-letaky.md` §3): Lidl pá večer–so, Kaufland ne ráno, Penny po dopoledne, Billa po večer–út ráno, Albert út 5–7; platnost většinou od středy, Lidl od pondělí. Sběr v Apify: so + út 12:00 celý, ne + po 13:00 rychlý (`celyBlok:false`).
- Zkouška `npm run test:hlidane` **37/37**. V FD tohle NENÍ.

## Fotka z letáku (📷 u nákupního seznamu, 30. 11. 2026)
- `FotoLetaku.tsx` (tlačítko + okno) → `AI/services/cteniLetaku.ts` (fotka zmenšená a bez GPS → Gemini, klíč jako hlas) → `api/letakMatching.ts` (čistá logika: poznání obchodu, „levněji jinde"). Položka nese `letak` (`LetakInfo`), cenovku kreslí `Cenovka` v `LetakBadge.tsx`; po konci letáku zase běžný `PriceBadge`. Nic se nezapíše bez potvrzení.
- **Obchod se pozná hlavně podle CEN** ze všech výrobků na fotce proti `priceDeals` (logo na výřezu nebývá), logo jen přidá hlas; při remíze se ptá, nehádá.
- **„Levněji" jen u TÉHOŽ výrobku** (`jeTotez`, slova se musí krýt celá) — schválně přísnější než `priceMatching.ts`, do kterého to nepatří (je 1:1 s FD). kupi.cz NEUVÁDÍ velikost balení (u 3 435 z 3 435 nabídek chybí) → cena pod 55 % letákové = „asi jiné balení".
- **Přepnutí na levnější obchod** = `letak.vybrano` (údaje z letáku zůstávají, jde vrátit). Platí do konce té akce (`platnaVolba`), pak se položka sama vrátí na leták. Porovnává se vždy proti letáku; změna obchodu letáku přepnutí ruší.
- **Učení**: po potvrzení alias „jak tomu říká leták" → název na kupi.cz, jen když sedí obchod + cena na haléř, jen víceslovné.
- Modely Gemini: `gemini-3.6-flash` (3 s), záloha `*-latest`. `gemini-flash-latest` 30. 11. neodpovídal ani za 45 s a `gemini-3.1-flash` / `gemini-3-flash` vracejí 404 = NEEXISTUJÍ (ze záloh v `geminiApi.ts` a `parseRecipeUrl.ts` vyřazeny 22. 12. 2026).
- Zkouška `npm run test:letak` **83/83** (Jarkova fotka Penny: Müller Mix 12,90 měl ve stejném týdnu i Albert). Kdo mění `letakMatching.ts`, pouští ji; kdo `shoppingAnalyzer.ts`, i `test:ceny-doporuceni`.
- V FD tohle NENÍ.

## Kontrola typů
`tsc --noEmit -p tsconfig.app.json` (spouštět přes `& "C:\Program Files\nodejs\node.exe" node_modules\typescript\bin\tsc` — npx tsc tu zlobí).

## Pozor
- Commit messages v PowerShellu psát JEDNOŘÁDKOVÉ `-m` (heredoc se láme na diakritice).
- Slovníky kategorií/stop-slov nákupního seznamu existují 2× — v klientovi (`src/api/productDictionary.ts`) a ve funkci (`functions/src/normalizacePotravin.ts`). Klient určuje kategorii HLEDANÉHO výrazu, funkce kategorii NABÍDKY, a `priceMatching.ts` je porovnává (shoda +4 body, neshoda −4) → když se rozejdou, appka zahazuje správné nabídky. Při změně upravit obě strany. Scraper (FD `scraper/src/main.js`) pořád nese vlastní STARŠÍ kopii, ale jen jako předfiltr nepotravin před odesláním — kategorie počítá server; změřeno 29. 9. 2026 na 2 935 názvech, že nezahodí nic, co by server pustil. `Desktop/apify/source-code` je zastaralá kopie z 25. 8. (ještě zápis přímo do Firestore), z ní se nenasazuje.
- Widgety V2 jsou self-contained: vlastní data/subscriptions, žádné props od rodiče.
- Env klíče (Tuya, Gemini) jen v `.env` (gitignore) a Netlify UI.
- Netlify funkce (`netlify/functions/`) pouští jen přihlášenou rodinu: klient posílá Firebase ID token (`tuyaService.callFunction`), funkce ho ověří v `netlify/lib/familyAuth.cjs` (podpis klíči Google + zkušební čtení `appSettings/main` → rozhodnou Firestore pravidla `isFamily()`, žádné env proměnné). Nová funkce = `exports.handler = protect(handler, { methods })`. Pravidlo pro `appSettings` musí zůstat jen pro rodinu.
- **Výjimka `teplota.js`** (17. 12. 2026): venkovní teplota pro aplikaci Fuki Kino v projektoru, který Google přihlášení nemá. Místo `protect()` vlastní klíč v hlavičce `Authorization`, v repu je jen jeho otisk SHA-256. Čte jediný senzor (ID je v kódu, stejné jako ve `WeatherMiniWidget.tsx`), ven jde jen teplota a čas, kdy ji senzor opravdu poslal (Tuya shadow properties); bez toho času nebo starší než 6 h se nevrací nic. Zkouška `npm run test:teplota`.
- **`kalendarProjektor`** (Cloud Function, `functions/src/kalendarProjektor.ts`, 17. 12. 2026): dnešek + 2 dny z kalendáře pro Fuki Kino, stejný princip klíče jako `teplota.js` (jiný klíč). Ven jde den, svátek, čas a název, NIKDY osobní události. Nasazení jen téhle funkce: `--only functions:kalendarProjektor`. Zkouška `npm run test:kalendar`.
- **`domaProjektor`** (Cloud Function, `functions/src/domaProjektor.ts`, 18. 12. 2026): poslední vzkazy, nákupní seznam a kdo má myčku pro obrazovku „Doma“ ve Fuki Kinu. Stejný klíč jako `kalendarProjektor` (otisk je jen tam). Jen čte, ven jdou zkrácené texty, žádná ID ani kdo co koupil. Nasazení jen téhle funkce: `--only functions:domaProjektor`. Zkouška `npm run test:doma`.
- Plná synchronizace (tlačítko Synchronizovat → `deviceService.saveUserDevices`) maže zařízení chybějící v Tuya jen podle úplného seznamu (`method: 'automatic'`) a nejvýš max(3, 10 %) naráz — jinak je nechá a stránka Zařízení ukáže hlášení. `get-device-list` při výpadku vrací 502, žádný „nouzový" seznam (ten dřív hrozil smazáním skoro všech zařízení i s místnostmi a nastavením karet).

## Pravidla z noční kontroly 22. 12. 2026
- **Kdo smí dovnitř, rozhodují jen Firestore pravidla `isFamily()`** (rodinný e-mail + `email_verified`). Každá nová funkce, která něco vrací nebo stojí peníze, musí volajícího ověřit: Netlify `protect()`, callable jako `overRodinu` v `parseRecipeUrl.ts`, Python `check_caller`. Klíče a hesla nikdy do Remote Config — appka ho už nepoužívá a je čitelný bez přihlášení.
- `familyMembers` smí klient měnit jen v polích `daySummary` a `taskReminder`, `mealOrders` vůbec. Nové pole = nejdřív pravidla.
- **Zařízení jsou společná pro celou rodinu** — nečíst je s filtrem `userId`. `lastUpdated` = čas MĚŘENÍ (podle něj jede auto-sync), změna nastavení nebo místnosti píše `updatedAt`.
- **Nákupní seznam se nikdy nepřepisuje celý**: měnit přes `zmenPolozky` (firestoreService), smazané ID drží mapa `smazane`. Kdo čte `items` přímo z databáze (`domaProjektor.ts`, `hlidaneLetaky.ts`), musí použít stejné pravidlo jako `platnePolozky`.
- **Opakované události se počítají na dvou místech**: `src/utils/recurrenceUtils.ts` a `functions/src/pripominky.ts` (projektor má navíc vlastní `kalendarProjektor.ts`). Měnit obě a pustit `npm run test:opakovani` + `npm run test:kalendar`.
- Označené svátky: klíč `0000-MM-DD`; starší `YYYY-MM-DD` jsou o den dřív a při čtení se opravují (`oznaceneSvatky.ts`, `denSvatku` v `daySummary.ts`).
- Push posílá jen `functions/src/posliPush.ts` (sám maže neplatné adresy telefonů).
- **`netlify.toml` → `ignore`**: změna jen ve funkcích, testech, docs nebo pravidlech web nesestaví. Ruční nasazení po takovém commitu = „Clear cache and deploy site“.
- Topení se nastavuje tlačítky + a −, posuvník se nevrací (při rolování nastavoval 30 °C).

## Známé otevřené problémy (neřešit znovu od nuly — viz paměť)
- Duplicitní push notifikace (řešeno opakovaně, zatím nedořešeno).
- Venkovní teplota z Tuya senzoru visela na starých datech i 24 h+ (auto-sync čekal 15 min nepřerušeného běhu stránky, tablet mezitím zhasne). Oprava dd86bb5 (9/2026) čeká na nasazení a pár dní ověření — synchronizace teď jede podle stáří dat, jen při zapnutém displeji a jen pro to, co je vidět (`src/tuya/services/tuyaAutoSync.ts`, `useTuya({ autoSync })`).
- Widget dopravy jede na mock datech (`VITE_USE_MOCK_TRANSPORT=true`); plán = GTFS data + Cloud Function, IDOS API není.
