# Rhönrad-Vereinsmanager

Rundenbasiertes Browser-Managementspiel um einen Rhönrad-Verein. Mit dem kleinen Backend
können bis zu etwa 10 Freunde gemeinsam spielen.

## Was der Mehrspieler kann

- **Wettkämpfe gegen andere Spieler:** Wer einen Wettkampf (z. B. Hallen-Cup, Woche 2) turnt,
  lädt das Ergebnis seiner Turnerinnen und Turner auf den Server. Wer denselben Wettkampf später turnt,
  hat diese Leute mit ihren Punkten im Feld (in der Rangliste als «Spieler» markiert). Pro Wettkampf
  gibt es eine **Online-Rangliste** (im Tab «Wettkämpfe»).
  Jeder spielt in seinem eigenen Tempo. Darum trifft, wer einen Wettkampf als Erster turnt,
  nur auf computergesteuerte Gegner.
- **Gemeinsamer Trainermarkt:** Alle Vereine sehen dieselben Trainer. Wer einen einstellt,
  nimmt ihn vom Markt. Wird er entlassen, ist er wieder für alle frei.
- **Exklusive Sponsoren:** Jeder Sponsor kann nur bei einem Verein unter Vertrag sein. Wenn der Vertrag
  ausläuft, wird er wieder frei. Der Startsponsor «Gönnerverein» gehört jedem Verein selbst.
- **Vereinswechsel:** Fällt die Moral einer Turnerin oder eines Turners unter 25, verlässt sie oder er
  den Verein mit 25 % Wahrscheinlichkeit pro Woche und bietet sich einem zufälligen anderen Spieler an
  (aktiv in den letzten 7 Tagen). Dieser kann annehmen oder absagen. Ab Moral 35 warnt das Spiel.
- **Liga:** Der Tab «Liga» zeigt alle Vereine, die in den letzten 14 Tagen gespielt haben, mit Saison,
  Woche, Prestige, Kontostand, Kader, Trainern, Sponsoren, Bestwert und internationalen Siegen. Jeder
  Verein meldet diese Zahlen am Ende jeder Woche. Daneben steht ein Liveticker: neue Vereine,
  verpflichtete Sponsoren und Trainer, Wettkampfresultate, Vereinswechsel und abgeschlossene Saisons.
  Die neuesten Meldungen der anderen stehen auch in der Übersicht unter «Aus der Liga».
- **Gemeinsame Uhr:** Eine Spielwoche dauert für alle Vereine eine Minute (`WEEK_MS` in
  `worker/index.js`). Oben rechts läuft der Counter bis zur nächsten Woche; einen Knopf zum Weiterschalten
  gibt es nicht mehr. Ist niemand online, steht die Uhr still. Wer neu dazukommt, steigt direkt in die
  laufende Woche ein. Wer zurückliegt (Tab zu, Verbindung weg), holt die verpassten Wochen im
  Schnelldurchlauf mit dem bestehenden Trainingsplan und den gemeldeten Starts auf.
- **Gemeinsame Wettkämpfe:** Weil alle in derselben Woche sind, turnen alle einen Wettkampf gleichzeitig,
  nämlich am Ende der Wettkampfwoche. Alle turnen gegen dasselbe Feld computergesteuerter Gegner und sehen
  am Schluss dieselbe Rangliste mit allen Spieler-Vereinen. Jeder Start eines Spielers ersetzt einen
  computergesteuerten Gegner; es bleiben aber immer mindestens 4 Bots im Feld.
- **Pause und Zurücksetzen:** Unter «Finanzen & Verein» kann jeder Verein das Spiel für alle pausieren und
  fortsetzen (der Counter bleibt stehen) oder nach einer Rückfrage für alle zurücksetzen. Zurücksetzen
  löscht alle Daten auf dem Server; alle Browser beginnen danach in Saison 1, Woche 1 und zeigen
  «Neustart der Liga».
- **Lernbaum:** Jedes Element hat einen Vorgänger. Ein Element ist erst lernbar, wenn der Vorgänger sitzt
  und die Disziplinstufe fast erreicht ist; gelernt wird über mehrere Trainings in dieser Disziplin.
  Im Kader öffnet «Lernbaum» den Baum (von oben nach unten, umschaltbar zwischen Gerade, Spirale und
  Sprung). Ein Klick auf ein Element zeigt darunter, was es braucht; «Als Lernziel wählen» setzt das Ziel.
  Das Ziel darf auch noch weit weg sein: Dann kommt der ganze Weg dorthin in die Warteliste und wird der
  Reihe nach gelernt. Ist die Stufe für den nächsten Schritt noch zu tief, meldet der Wochenbericht das.
  An Verzweigungen (z. B. Kraft oder Flug) schliesst das erste gelernte Element die anderen Äste aus.
  In die Kür kommen nur gelernte Elemente. Ohne gewähltes Ziel nimmt der Trainer das einfachste freie
  Element, Entscheidungen überlässt er dem Verein.
- Wer 14 Tage nicht spielt, gibt seine Sponsoren und Trainer automatisch wieder frei.
- **Neustart der Liga:** In `worker/index.js` steht `const GEN = '…'`. Weicht dieser Wert von der
  gespeicherten Generation ab, löscht der Server beim ersten Aufruf nach dem Deploy einmalig alle Daten
  (Vereine, Sponsoren, Trainer, Ranglisten, Liveticker). Jeder Browser löscht dann beim Verbinden seinen
  Spielstand und beginnt von vorn. Für einen weiteren Neustart den Wert ändern und neu deployen.
- **Nur online spielbar:** Ohne Verbindung zum Server (oder wenn die Datei direkt geöffnet wird)
  blockiert das Spiel, und die nächste Woche lässt sich nicht starten.

## Spielregeln (Auszug)

- **Saisonkalender:** 12 Wettkämpfe über die Saison verteilt (Regional, National, International),
  alle ohne Qualifikation offen. Stärkere Wettkämpfe haben höhere Startgelder, stärkere Gegner
  und höhere Preisgelder.
- **Mehrkampf:** Gerade, Spirale und Sprung werden nacheinander geturnt und zusammengezählt.
  Jede Disziplin hat eine eigene Kür. Startgeld und Preisgeld × 1.5.
- **Massage:** Im Trainingsplan statt einer Einheit wählbar. Frische +12, Moral +5, CHF 25,
  braucht keinen Trainingsplatz.
- **Karriereende:** Nach jeder Saison im Verein steigt die Rücktrittswahrscheinlichkeit um 15 %
  (nach der 1. Saison 15 %, nach der 2. Saison 30 % usw.).
- **Räder** nutzen sich etwa halb so schnell ab wie früher, Kondition belastet sie gar nicht.

Der Spielstand selbst bleibt im Browser des jeweiligen Spielers gespeichert, also immer im selben
Browser auf demselben Gerät spielen.

## Aufbau

| Datei | Inhalt |
|---|---|
| `public/index.html` | Das Spiel |
| `worker/index.js` | Backend: Cloudflare Worker mit einem Durable Object, das den gemeinsamen Zustand speichert |
| `wrangler.toml` | Konfiguration für Cloudflare |

## Gratis-Server einrichten (Cloudflare Workers)

Der Gratisplan von Cloudflare Workers reicht für 10 Spieler locker: Er erlaubt 100'000 Anfragen und
100'000 Schreibvorgänge pro Tag. Ein Spieler braucht pro Spielwoche nur ein paar Anfragen. Der Server
schläft nicht ein, und die Daten bleiben dauerhaft gespeichert.

1. **Node.js installieren** (falls noch nicht da): <https://nodejs.org>, Version «LTS».
2. **Cloudflare-Konto anlegen:** <https://dash.cloudflare.com/sign-up>, der Gratisplan reicht.
3. **Abhängigkeiten installieren:** im Projektordner in PowerShell
   ```powershell
   npm install
   ```
4. **Bei Cloudflare anmelden** (öffnet den Browser, dort bestätigen):
   ```powershell
   npx wrangler login
   ```
5. **Veröffentlichen:**
   ```powershell
   npx wrangler deploy
   ```
   Beim ersten Mal fragt Cloudflare evtl. nach einer eigenen `workers.dev`-Subdomain. Am Ende steht
   die Adresse, z. B. `https://rhoenrad.deinname.workers.dev`.
6. **Link an die Freunde schicken.** Fertig. Beim ersten Öffnen fragt das Spiel nach dem Vereinsnamen.

Nach Änderungen am Spiel oder am Backend einfach wieder `npx wrangler deploy` ausführen.
Die gespeicherten Daten bleiben dabei erhalten.

## Lokal testen

```powershell
npm run dev
```

Dann <http://127.0.0.1:8787> öffnen. Für einen zweiten Spieler im selben Browser `?p=2` an die Adresse
hängen (<http://127.0.0.1:8787/?p=2>), für einen dritten `?p=3` usw. Jeder hat dann einen eigenen Spielstand.

## Alternativen

- **Render, Koyeb und ähnliche Gratis-Hoster:** Die Instanz schläft nach Inaktivität ein (erster Aufruf
  dauert dann lange), und die Festplatte wird bei Neustarts gelöscht. Man bräuchte zusätzlich eine
  externe Datenbank. Für dieses Projekt umständlicher.
- **Eigener PC als Server:** geht auch, aber nur solange der PC läuft. Für Freunde ausserhalb des
  Heimnetzes braucht es zusätzlich einen Tunnel.
