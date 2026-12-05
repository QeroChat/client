<h1 align="center">QeroChat · Client</h1>

<p align="center">
  Webová aplikace <a href="https://qero.chat">QeroChat</a>, real-time chatu pro hráče, který je aktuálně ve veřejné betě.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/React-18-61DAFB" alt="React 18">
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6" alt="TypeScript 5">
  <img src="https://img.shields.io/badge/Vite-8-646CFF" alt="Vite 8">
  <img src="https://img.shields.io/badge/WebSocket-STOMP-black" alt="WebSocket STOMP">
  <img src="https://img.shields.io/badge/PWA-ano-5A0FC8" alt="PWA">
  <img src="https://img.shields.io/badge/verze-1.1.0--beta-blue" alt="Verze 1.1.0-beta">
  <a href="LICENSE.md"><img src="https://img.shields.io/badge/licence-PolyForm%20Shield%201.0.0-lightgrey" alt="Licence PolyForm Shield 1.0.0"></a>
</p>

---

## O projektu

Client je to, co uživatel vidí na `app.qero.chat`: přihlášení, seznam přátel, chaty a nastavení profilu. Data bere z [QeroChat backendu](https://github.com/QeroChat/backend) přes REST API a zprávy, psaní a online stav dostává v reálném čase přes WebSocket.

## Funkce

**Účty**
- Přihlášení, registrace přes pozvánku, obnova hesla
- Úprava profilu (jméno, avatar, banner, status), změna e-mailu a hesla, smazání účtu
- Ochrana formulářů proti botům přes Cloudflare Turnstile

**Chat**
- Víc chatů s jedním kontaktem, vlastní název a ikonka chatu
- Posílání, úprava a mazání zpráv, načítání starší historie
- Odpovědi na zprávy s citací, kliknutím na citaci se chat posune na původní zprávu
- Indikátor psaní, online stav a počet nepřečtených zpráv
- Červená čára „nové zprávy“ nad první nepřečtenou zprávou
- Fronta zpráv při výpadku připojení, které se odešlou po obnovení
- Varování před otevřením odkazu na cizí web

**Přátelé**
- Přidávání přes kód přítele, žádosti o přátelství
- Blokování a odebírání kontaktů

**Aplikace**
- Instalace jako aplikace (PWA) na počítači i mobilu, vlastní ikona a okno
- Odkazy přímo na chat (`/me/<id chatu>`), funkční tlačítka zpět a vpřed v prohlížeči
- Načtení rozhraní i bez připojení, data se dotáhnou po obnovení sítě

**Ostatní**
- Tmavý a světlý vzhled
- Úvodní průvodce pro nové uživatele
- Responzivní rozhraní pro mobil i desktop

## Technologie

- **React 18** + **TypeScript**, bez dalšího UI frameworku
- **Vite** pro vývoj i build
- **@stomp/stompjs** pro WebSocket
- Čisté CSS s proměnnými pro témata

## Spuštění

Potřebuješ Node.js 20+ a běžící [backend](https://github.com/QeroChat/backend).

```bash
npm install
npm run dev
```

| Proměnná | Popis |
|---|---|
| `VITE_API_BASE` | adresa backendu, prázdná = stejná doména (v devu přes Vite proxy) |
| `VITE_IMG_HOSTS` | domény, ze kterých se smí načítat obrázky |
| `VITE_CSP_CONNECT` | povolené adresy pro WebSocket v Content Security Policy |
| `VITE_CSP_IMG` | povolené adresy obrázků v Content Security Policy |
| `VITE_TURNSTILE_SITE_KEY` | veřejný klíč Cloudflare Turnstile |

Produkční build:

```bash
npm run build
```

Výsledek je ve složce `dist/` a stačí ho servírovat jako statický web s přesměrováním všech cest na `index.html`. Web musí běžet přes **HTTPS**, jinak prohlížeč nepovolí instalaci aplikace (PWA) ani service worker.

Service worker se registruje jen v produkčním buildu, v `npm run dev` neběží. PWA se dá lokálně vyzkoušet přes `npm run build` a `npm run preview`.

Build pro testovací server (proměnné z `.env.test`):

```bash
npx vite build --mode test
```

## Přispívání

Nahlášení chyb, nápady i pull requesty jsou vítané. Za nalezené chyby a přijaté příspěvky tě rád uvedu na webu.

### Práva k příspěvkům

Odesláním pull requestu, nebo jiného příspěvku (kód, dokumentace, grafika, návrhy) do tohoto repozitáře:

- potvrzuješ, že jsi autorem příspěvku, nebo k němu máš všechna potřebná práva a že jeho poskytnutím neporušuješ práva nikoho dalšího;
- udělíš autorovi projektu, **bezplatnou, nevýhradní, trvalou, neodvolatelnou a celosvětovou licenci** k užití příspěvku jakýmkoli způsobem, zejména k jeho rozmnožování, úpravám, spojení s jinými díly, šíření, zveřejnění a poskytování dalších licencí (sublicencí), a to i pod jinou licencí než PolyForm Shield;
- souhlasíš s tím, že za příspěvek ti nevzniká nárok na odměnu a že autor projektu není povinen příspěvek použít.

Pokud s těmito podmínkami nesouhlasíš, pull request prosím neposílej.

## Licence

Projekt je **source-available**, ne open source. Je licencován pod **[PolyForm Shield 1.0.0](https://polyformproject.org/licenses/shield/1.0.0/)**.

Zjednodušeně (závazné je pouze plné znění v [LICENSE.md](LICENSE.md)):

- ✅ kód si můžeš prohlížet, stáhnout, spustit, upravovat a posílat pull requesty;
- ✅ kód můžeš použít i k jiným účelům, pokud tím nevytváříš produkt, který QeroChatu konkuruje;
- ❌ kód ani jeho části nesmíš použít k vytvoření nebo provozu konkurenční aplikace, a to ani zdarma;
- ❌ licence se nevztahuje na názvy „Qero“ a „QeroChat“ ani na loga.

---

<p align="center">Vytvořil s ❤️ <a href="https://github.com/Rob24Dev">Rob24Dev</a> s pomocí Claude AI</p>
