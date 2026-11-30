# Lumina — gallerie fotografiche per fotografi e clienti

Applicazione self-hosted per consegnare le fotografie ai clienti: il fotografo crea una galleria, carica le foto e invia un link; il cliente vede le foto in una griglia, le apre una per una a schermo intero e le scarica singolarmente oppure tutte insieme in un file ZIP.

## Funzionalità

**Pannello del fotografo** (`/dashboard`)
- Accesso con email e password; il primo accesso crea l'account amministratore.
- Elenco delle gallerie con copertina, numero di foto, visite e download.
- Caricamento multiplo per trascinamento (anche sull'intera pagina) o selezione, con barra di avanzamento e segnalazione dei file non validi.
- Generazione automatica di miniature e anteprime (WebP), rotazione corretta in base all'EXIF, lettura della data di scatto.
- Gestione foto: selezione multipla, eliminazione, scelta della copertina, riordino per trascinamento.
- Personalizzazione della galleria:
  - titolo, messaggio per il cliente, data dell'evento, indirizzo (slug) del link;
  - colore di sfondo (con preset), colore del testo (automatico o manuale), colore dei pulsanti, carattere del titolo;
  - copertina: a tutto schermo, banner, nessuna;
  - disposizione: **Righe** (giustificata), **Mosaico** (colonne), **Quadrati**; dimensione miniature; spaziatura;
  - ordinamento: **data di scatto (EXIF)**, **data di caricamento**, **nome del file**, **personalizzato**; crescente o decrescente.
- Accesso e download: pubblicata/bozza, download singolo sì/no, download completo (ZIP) sì/no, password facoltativa, **data di scadenza** del link.
- **Preferiti dei clienti**: il fotografo vede quante volte ogni foto è stata scelta e, per ogni cliente, l'elenco dei file preferiti (copiabile).
- Statistiche: visite, foto scaricate, ZIP scaricati, spazio occupato.

**Vista del cliente** (`/g/<indirizzo>`)
- Copertina, titolo, data e messaggio con i colori scelti dal fotografo.
- Griglia responsive con caricamento progressivo delle immagini.
- Vista singola a schermo intero: frecce, tastiera (← → Esc), scorrimento con il dito, link diretto alla singola foto, tasto «indietro» del browser.
- Download della foto singola in **risoluzione originale** e di **tutte le foto in un unico ZIP** (generato in streaming, senza file temporanei, con l'ordine della galleria).
- **Preferiti**: cuoricino su ogni foto e nella vista singola, filtro «Preferiti», nome ed email facoltativi alla prima scelta; lo ZIP può riguardare solo i preferiti.
- Pagina di accesso con password per le gallerie protette.

## Requisiti

- Node.js 20 o superiore (consigliato 22), **oppure** Docker.
- Spazio su disco sufficiente per gli originali più circa il 10–20% per miniature e anteprime.

## Avvio rapido (locale)

```bash
npm install
```

```bash
npm start
```

Aprire `http://localhost:3000`: la prima schermata chiede di creare l'account del fotografo.

## Pubblicazione su un server

L'applicazione è un unico processo Node.js che salva tutto (database SQLite e foto) nella cartella indicata da `DATA_DIR`. Può quindi essere ospitata su qualunque VPS o servizio che offra un disco persistente (Hetzner, DigitalOcean, OVH, Aruba Cloud, Fly.io con volume, Railway con volume, un NAS domestico, ecc.).

### Opzione A — Docker (consigliata)

```bash
cp .env.example .env
```

```bash
docker compose up -d --build
```

I dati sono salvati nel volume Docker `lumina-data`. Per usare invece una cartella dell'host, seguire il commento in `docker-compose.yml`.

### Opzione B — Node.js direttamente

```bash
npm ci --omit=dev
```

```bash
cp .env.example .env
```

Poi avviare con il servizio systemd di esempio in `deploy/lumina.service` (o con PM2). Nota: `npm start` non legge automaticamente il file `.env`; il servizio systemd lo carica tramite `EnvironmentFile`. In alternativa:

```bash
node --env-file=.env server.js
```

### Opzione C — Raspberry Pi, senza aprire porte sul router

Requisiti: Raspberry Pi 4 o 5 (consigliati almeno 4 GB di RAM) con **sistema operativo a 64 bit** e un disco (SSD USB consigliato al posto della scheda microSD per foto e database).

1. Copiare il progetto sul Raspberry (dal proprio computer, nella stessa rete):
   ```bash
   scp lumina-gallery.tar.gz utente@raspberrypi.local:~
   ```
2. Sul Raspberry:
   ```bash
   tar -xzf lumina-gallery.tar.gz && cd lumina
   ```
   ```bash
   bash deploy/raspberry/install.sh
   ```
   Lo script installa Docker se assente, avvia Lumina, chiede email e password dell'account del fotografo **prima** di pubblicare il sito, quindi avvia un **Cloudflare Tunnel** e stampa l'indirizzo pubblico.

Il tunnel è una connessione **in uscita** dal Raspberry verso Cloudflare: il router non viene toccato e nessuna porta è aperta verso la rete di casa.

| Comando | Risultato |
|---|---|
| `bash deploy/raspberry/install.sh` | Tunnel di prova: indirizzo casuale `https://….trycloudflare.com`, nessun account necessario. **Cambia a ogni riavvio**. |
| `bash deploy/raspberry/install.sh named` | Tunnel stabile sul proprio dominio (account Cloudflare gratuito + dominio; token in `CLOUDFLARE_TUNNEL_TOKEN` nel file `.env`). |
| `bash deploy/raspberry/install.sh lan` | Solo rete di casa (`http://<ip-del-raspberry>:3000`), nulla esposto su Internet. |
| `bash deploy/raspberry/tunnel-url.sh` | Mostra l'indirizzo attuale del tunnel di prova. |

Per creare un account senza la procedura guidata: `sudo docker compose exec lumina node scripts/create-user.js email password "Nome"`.

### Opzione D — Raspberry Pi leggero (senza Docker) + Tailscale Funnel

Pensata per Raspberry con poca RAM (testata su Pi 4 da 1 GB insieme ad altri servizi): Node.js nativo, servizio systemd con limiti di memoria e priorità bassa (circa 90–100 MB di RAM), dati su disco esterno, ascolto solo su `127.0.0.1`.

```bash
DATA_DIR=/mnt/ssd/lumina bash deploy/raspberry-native/install.sh
```

Poi creare l'account del fotografo e pubblicare con [Tailscale Funnel](https://tailscale.com/kb/1223/funnel) (nessuna porta aperta sul router; porte consentite: 443, 8443, 10000):

```bash
sudo tailscale funnel --bg --https=8443 http://127.0.0.1:3000
```

Aggiornamento: copiare i nuovi file in `/opt/lumina` (come utente `lumina`) e `sudo systemctl restart lumina`. Log: `journalctl -u lumina -f`. Backup: fermare il servizio e copiare `DATA_DIR`.

### HTTPS e dominio

Mettere davanti all'applicazione un reverse proxy con HTTPS e impostare `TRUST_PROXY=true` nel file `.env`. Esempi pronti:
- `deploy/Caddyfile` — Caddy, certificato HTTPS automatico (la soluzione più semplice);
- `deploy/nginx.conf` — Nginx; ricordarsi di `client_max_body_size` (dimensione massima di upload) e dei timeout lunghi per gli ZIP di grandi dimensioni.

## Configurazione (`.env`)

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `PORT` | `3000` | Porta di ascolto. |
| `DATA_DIR` | `./data` | Cartella di database e foto. |
| `TRUST_PROXY` | `false` | `true` se dietro un reverse proxy (necessario per HTTPS corretto e limitazione dei tentativi di accesso). |
| `COOKIE_SECURE` | `auto` | Cookie `Secure` quando la richiesta è HTTPS. |
| `ALLOW_REGISTRATION` | `false` | Consente ad altri fotografi di registrarsi dopo il primo account. |
| `MAX_UPLOAD_MB` | `100` | Dimensione massima di ogni foto. |
| `SESSION_DAYS` | `30` | Durata della sessione nel pannello. |
| `SESSION_SECRET` | generato | Segreto per i cookie delle gallerie protette; se vuoto viene creato in `DATA_DIR/.secret`. |

## Backup

È sufficiente copiare l'intera cartella `DATA_DIR` (con Docker: il volume `lumina-data`). Per una copia coerente del database a servizio attivo è preferibile fermare brevemente l'applicazione, oppure usare `sqlite3 lumina.sqlite ".backup backup.sqlite"`.

## Password dimenticata

```bash
node scripts/reset-password.js email@esempio.it NuovaPassword123
```

Con Docker:

```bash
docker compose exec lumina node scripts/reset-password.js email@esempio.it NuovaPassword123
```

## Struttura del progetto

```
server.js              avvio dell'applicazione e routing delle pagine
src/config.js          configurazione da variabili d'ambiente
src/db.js              schema del database SQLite
src/auth.js            sessioni, protezione CSRF, limitazione tentativi
src/photos.js          elaborazione immagini, ordinamento, file su disco
src/routes/admin.js    API del pannello del fotografo
src/routes/public.js   API pubbliche, file immagine, download ZIP
public/                pagine e risorse statiche (login, dashboard, editor, galleria)
scripts/               utilità da riga di comando
deploy/                esempi di configurazione per Caddy, Nginx, systemd
```

## Note e limiti noti

- **Formati supportati:** JPEG, PNG, WebP, TIFF, AVIF, GIF. I file **HEIC** degli iPhone non sono decodificabili dalla libreria di immagini precompilata: vanno esportati in JPEG prima del caricamento (gli iPhone lo fanno automaticamente con l'impostazione «Più compatibile»).
- Il riordino per trascinamento nel pannello funziona con mouse (computer); su smartphone è possibile usare gli altri criteri di ordinamento.
- La data di scatto EXIF non contiene il fuso orario ed è interpretata secondo il fuso del server; l'ordinamento relativo tra le foto non ne è influenzato.
- Le foto sono servite solo tramite identificativi casuali e solo se la galleria è visibile al richiedente (pubblicata, password inserita o proprietario).
