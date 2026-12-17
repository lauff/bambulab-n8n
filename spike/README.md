# Bambu Lab API spike

Kleines Testskript, das prüft, was über die Bambu Cloud (und optional LAN) wirklich geht, bevor der n8n-Node gebaut wird.

## Ausführen (Node.js 18+)

```bash
cd spike
npm install
npm run cloud:control     # Login, Drucker auflisten, Status lesen, Kammerlicht an/aus
npm run lan:control       # dasselbe über LAN (IP, Seriennummer, Access Code vom Display)
```

- Das Passwort wird nicht gespeichert. Ohne Passwort kommt ein Login per E-Mail-Code.
- Der Cloud-Token landet lokal in `.bambu-token.json` (gitignored).
- Seriennummer und User-ID werden in der Ausgabe gekürzt. Die Ausgabe kann so zurück in den Thread kopiert werden.
- Alle Eingaben lassen sich auch per Umgebungsvariable vorbelegen: `BAMBU_EMAIL`, `BAMBU_PASSWORD`, `BAMBU_CODE`, `BAMBU_TFA`, `BAMBU_PRINTER_INDEX`, `BAMBU_IP`, `BAMBU_SERIAL`, `BAMBU_ACCESS_CODE`.
