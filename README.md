# 🎄 Sint & Kerst Quiz

Een quiz voor op de tv, waarbij iedereen meedoet met zijn telefoon. Geen app, geen account en geen eigen server nodig.

- **Tv-scherm:** `https://jurriaan295.github.io/Kerstquiz/`
- **Meedoen (telefoon):** scan de QR-code op de tv, of ga naar `…/speel.html` en vul de code in
- **Editor:** `https://jurriaan295.github.io/Kerstquiz/editor.html`

## Zo speel je
1. Open op de Firestick de **Silk-browser** (of Amazon Silk / Downloader) en ga naar het tv-adres.
2. Druk op **Volledig scherm** en daarna op **Test geluid**.
3. Iedereen scant de QR-code en vult een naam in.
4. Druk op **Start de quiz** (OK-knop van de afstandsbediening). Met "Automatisch doorgaan" loopt de quiz vanzelf; met OK ga je direct verder, met ▼ pauzeer je het automatisch doorgaan.

Tip: laat iedereen op de wifi zitten. Als de tv-pagina per ongeluk herlaadt, blijven de scores bewaard en verbinden de telefoons vanzelf opnieuw.

## Vragen aanpassen
Open de editor op je laptop, pas vragen aan (eigen mp3/mp4 van je computer, of een YouTube-link, met start- en eindtijd in seconden) en druk op **Stuur naar tv** met de code die op de tv staat. De tv onthoudt die quiz en de bestanden. Eigen bestanden gaan rechtstreeks van laptop naar tv en komen niet openbaar op internet.

YouTube-fragmenten worden een vraag van tevoren stil voorgeladen, zodat reclame al voorbij is als de vraag begint. De tijd loopt pas zodra het fragment echt speelt. Of download `quiz.json` en vervang het bestand in deze repo.

## Techniek
Statische site (GitHub Pages). Tv en telefoons praten direct met elkaar via WebRTC ([PeerJS](https://peerjs.com), met de gratis PeerJS-server). QR-codes met qrcode-generator.
