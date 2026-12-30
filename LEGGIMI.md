# Tarkompanion

Il compagno del server SPT nel browser, su PC e telefono: stash e flea market, scambi con gli amici, posta, rifugio, classifica dei giocatori e mappa in raid.

Prima si chiamava Web Flea. Il vecchio nome resta solo dove cambiarlo farebbe danni: questa cartella, i cookie e il database (`web/data/webflea.sqlite`), e le chiamate tra gioco e server (`/webfleagame`), così le copie vecchie della mod di gioco funzionano ancora.

- `mod/`: il ponte dentro SPT. Risponde solo a questo PC e solo con la chiave in `bridge.key`, creata al primo avvio.
- `client/`: la mod dentro Tarkov, che aggiorna lo stash e il rifugio del gioco quando cambi qualcosa dal sito e, in raid, manda al sito la tua posizione.
- `web/`: il sito (Bun, Vite, React, Drizzle, Better Auth).

Il sito è in italiano e in inglese (English): parte nella lingua del browser e si cambia dal menu dell'account.

## Avvio

1. Avvia il server SPT. Il sito si apre da solo in una finestra ridotta a icona e si chiude insieme al server.
2. Apri <http://localhost:3210>, crea un account e scegli il tuo profilo. Il codice arriva nei messaggi di gioco.

Quale file aprire è scritto in `user\mods\Tarkompanion\site.txt`: svuotalo per non far partire il sito da solo, correggilo se sposti la cartella. A mano si avvia con un doppio clic su `Avvia Tarkompanion.cmd`.

Se SPT non è in `C:\spt\SPT_Runtime`, imposta la variabile `SPT_DIR`. Le altre sono `PORT`, `HOST`, `DATA_DIR` e `TARKOMPANION_LANG`.

## Cosa sapere

- **Con Tarkov aperto** le modifiche funzionano dal menu principale e dal rifugio, se in quel Tarkov c'è la mod `client/`. Senza la mod, o in raid, si può solo guardare. Dopo aver chiuso il gioco può servire un minuto.
- **Ritira tutto** (pagina Posta) mette nello stash tutto quello che ci sta. Il resto rimane nella posta e il sito dice quanti oggetti sono.
- Gli acquisti e le vendite ai trader arrivano subito nello stash. L'incasso delle vendite sul flea e gli oggetti ritirati arrivano **per posta**: li ritiri dalla pagina Posta o nel gioco.
- Per comprare da giocatori e bot, o vendere sul flea, serve il livello 15. Alcuni oggetti ne chiedono uno più alto. Sono le regole di SPT.
- **Flea**: una riga per oggetto, con il prezzo più basso e chi lo vende. Un clic apre tutte le sue offerte, e si compra da lì. "Anche baratto" vuol dire che qualcuno lo scambia con altri oggetti. Le intestazioni della tabella cambiano l'ordine; di lato ci sono solo le categorie con qualcosa in vendita. In "Giocatori", "Le mie" e "Cerca richiesti" le offerte restano una per riga.
- Vendendo puoi scegliere "Solo i giocatori": i bot non compreranno l'offerta.
- **Regali e scambi** (pagina Scambi, o "Regala o scambia" su un oggetto): un regalo parte subito e non si può riprendere; uno scambio aspetta che l'altro accetti, e fino ad allora gli oggetti restano a chi li offre. Arriva tutto per posta e resta lì 60 giorni.
- Chi dà qualcosa non deve essere in raid, e se ha Tarkov aperto gli serve la mod. Chi riceve può fare quello che vuole.
- I regali si possono fare a qualunque profilo del server. Per gli scambi l'altro deve avere un account sul sito.
- Per spostare: trascina, anche dentro e fuori dai contenitori. Su PC `R` ruota ed `Esc` annulla; sul telefono tieni premuto l'oggetto finché vibra. Oppure apri l'oggetto e premi "Sposta".
- **Accesso**: dietro al modulo c'è il rilievo di una mappa misurata nelle vostre raid, scelta a caso (senza mappe misurate, colline inventate). Chi non ha ancora fatto l'accesso riceve solo quella forma, a bassa risoluzione, e il nome della mappa: la prepara `web/src/server/relief.ts`. Con il movimento ridotto del sistema resta ferma.
- **Tema**: Classico oppure OLED (nero vero, colori più morbidi), dal pulsante in alto a destra. Resta su quel dispositivo.
- **Più profili**: un account può avere più profili di gioco. Dal pulsante in alto a destra si passa dall'uno all'altro, e con "Aggiungi o gestisci" si collegano e si scollegano. Il profilo in uso si ricorda per ogni browser.
- **Sezioni**: di lato o in alto, dallo stesso menu. Quelle di lato spariscono del tutto con il pulsante in alto a sinistra. Sul telefono restano in basso.
- **Classifica**: tutti i giocatori del server, anche senza account sul sito, ordinati per livello, raid, uccisioni, patrimonio e altro. I numeri sono quelli che il gioco salva nel profilo e contano le raid da PMC. Il patrimonio è tutto quello che uno possiede, a prezzi di listino, e lo vedono tutti.
- **Caricamento della raid**: quando il gioco comincia a caricare, sul sito si apre da solo un popup con il tempo che manca, e all'inizio dice IN RAID. Serve la mod `client/` 0.9.0. Il gioco non sa quanto manca: è una stima sul caricamento precedente della stessa mappa (o dell'ultima giocata, se è nuova), quindi il primo in assoluto mostra solo il tempo trascorso. I tempi sono in `user\mods\Tarkompanion\loadings`.

## Stash come nel gioco

- Armi e caricatori mostrano i colpi che hanno dentro, le armi anche il calibro.
- Un doppio clic apre un contenitore in una finestra: se ne possono tenere aperte quante si vuole, spostarle dal titolo e trascinare gli oggetti da una all'altra. Sul telefono si apre una scheda alla volta.
- Il tasto destro su un oggetto apre il menu: apri, ispeziona, equipaggia, dividi, vendi e così via, più le ricerche nel flea "Filtra per oggetto", "Cerca collegati" (quello che ci si monta o che lo usa) e "Cerca richiesti" (le offerte che lo vogliono in cambio).

## Da trovare

Elenca gli oggetti che chiedono le quest attive e il prossimo livello di ogni area del rifugio, con quanti ne hai già e dove va ognuno. Si aggiorna da sola.

- Un oggetto posseduto conta una volta sola: se ne servono 3 per una quest e 1 per il rifugio, il totale è 4. Quelli già consegnati non si contano più.
- Dove serve "trovato in raid" contano solo quelli.
- Non ci sono le quest che chiedono un'arma montata in un certo modo, né quelle che il gioco tiene nascoste.

## Munizioni

I numeri vengono dal database dell'SPT installato, quindi cambiano da soli con lui. Si parte dai calibri delle armi che possiedi e si sceglie la classe della corazza di chi si ha davanti.

- I colpi per uccidere sono una stima nostra: al petto, contro una piastra tipica di quella classe, con le formule della corazza (`web/src/client/ballistics.ts`).

## Equipaggiamento

Accanto allo stash (sul telefono, nella scheda Equipaggiamento) c'è quello che indossa il personaggio, con tasche, gilet, zaino e contenitore sicuro.

- **Indossare**: trascina l'oggetto sul posto, oppure aprilo e premi "Equipaggia". Un posto vuoto, se lo tocchi, elenca quello che possiedi e che ci va. Quello che c'era prima torna nello stash.
- **Piastre e accessori**: apri un'armatura o un'arma, anche nello stash, e usa i riquadri sotto "Parti". Il bordo rosso segna un pezzo che manca e senza il quale l'arma non funziona.
- **Colpi**: trascinali sul caricatore, oppure aprilo e premi "Carica" o "Togli i colpi". Le scatole di munizioni e le casse sigillate si aprono dalla loro scheda.
- SPT accetta qualunque spostamento, quindi compatibilità, conflitti e ingombro li controlla la mod, in `mod/Gear.cs`. Le protezioni cucite, le tasche e la piastrina non si tolgono. Il calcio si piega solo nel gioco.
- Con Tarkov aperto serve la mod `client/` 0.11.0.

## Quest

La pagina Quest elenca le quest di ogni mercante con testo, obiettivi e ricompense. Da lì si accettano, si consegnano gli oggetti, si completano, si ritentano quelle fallite che lo permettono e si cambiano le giornaliere e le settimanali.

- **Completa tutte** chiude in un colpo le quest pronte, tranne quelle che ne escludono altre. **Accetta tutte** prende quelle in attesa, tranne giornaliere e settimanali.
- Le regole sono quelle di SPT (livello, reputazione, quest precedenti, attese), in `mod/Quests.cs`. Gli oggetti delle ricompense arrivano per posta.
- Premendo "Consegna" scegli tu quali oggetti dare. Quello che è montato su un oggetto va via con lui, ed è scritto.
- Quello che si fa in raid si fa solo in raid: la pagina mostra a che punto sei.
- Restano solo nel gioco: le quest che vanno avanti con un dialogo (Lightkeeper, autista del BTR) e le armi da assemblare per il Meccanico.
- Con Tarkov aperto, dopo ogni azione il gioco rilegge il profilo: può volerci qualche secondo.

## Storia

I dieci capitoli della storia e i quattro finali, con i passi per arrivarci, le scelte che ne chiudono altri, le prove da consegnare e a che punto è il tuo personaggio. Come va a finire si legge solo aprendo la voce "spoiler".

- I testi sono in `web/src/client/storyText.ts`, lo stato del profilo arriva da `mod/Story.cs`. A SPT 5.0 mancano alcuni compiti, quindi qualche passo può andare diversamente.

## Kits

Le build migliori di ogni arma e quattro equipaggiamenti completi, da comprare e montare con un clic.

- Non sono liste copiate: le calcola `mod/Gunsmith.cs` dai numeri dell'SPT installato, usando solo quello che trader e flea ti vendono in quel momento, in denaro. Niente baratti.
- "Solo nuove" compra soltanto armi, piastre e medicinali alla durabilità massima di fabbrica. "Anche usate buone" accetta anche l'usato con almeno l'85%, e nell'elenco dei pezzi dice quanto è usato.
- Su ogni arma con un attacco adatto finisce anche un laser con torcia, o in mancanza un laser o una torcia. Il gioco non dice quale dispositivo è meglio: la graduatoria è nostra (`_devices` in `mod/Gunsmith.cs`).
- Si filtra per calibro, tipo di arma, mirino (punto rosso o ottica) e silenziata sì o no. Nel dettaglio si sceglie il mirino preciso tra quelli in vendita che si montano su quella build.
- Armi e mirini si scelgono da una finestra con le immagini. Quella delle armi ha gli stessi filtri della scheda Armi. Di ogni arma si vedono modalità di fuoco, cadenza, rinculo, peso, distanza efficace, danno e penetrazione.
- La build fatta nella scheda Armi resta quando passi a Equipaggiamento completo, dove la voce "La tua build" la usa. Tutto è nell'indirizzo della pagina.
- Nel completo si sceglie anche lo zaino, per grandezza, ergonomia, velocità, peso o prezzo. Con "Nessuno" resta quello che indossi.
- Si sceglie il caricatore, con la sua capienza, e quanti averne (fino a 10). Quelli di scorta vanno nel tattico, e nello zaino solo se lo permetti: nel completo il tattico viene scelto in modo che ci stiano.
- Nelle immagini delle armi il mirino montato si vede nell'angolo. Nello stash e addosso le armi hanno invece l'icona del gioco, con tutti gli accessori: compare dopo che il gioco l'ha mostrata almeno una volta.
- Con il gioco aperto (menu o rifugio, mai in raid) il gioco disegna da solo le icone che mancano: prima la build che stai guardando in Kits, poi le armi dello stash. Restano nella cartella `looks` della mod. Si spegne dal file di configurazione della mod client: `Pictures`, `DrawForTheSite`.
- Prima di comprare il server rifà i conti: se prezzi o pezzi sono cambiati non compra niente e lo dice.
- Equipaggiando, quello che indossi va nello stash così com'è. I pezzi di serie avanzati restano nello stash.
- L'ordine "Le migliori" è una stima nostra: tempo per uccidere contro classe 5, corretto con rinculo ed ergonomia.
## Rifugio

Dalla pagina Rifugio si accende e spegne il generatore, si avviano e ritirano le produzioni (anche Cassa degli Scav, acqua e bitcoin), si mettono e tolgono taniche, filtri e schede video, e si costruiscono o migliorano le aree.

- Con Tarkov aperto serve la mod `client/` 0.10.0. Con una versione più vecchia il server cambia lo stesso, ma il gioco può mostrare il rifugio di prima finché non lo riavvii.
- Gli oggetti si prendono dallo stash e dai suoi contenitori: prima quelli non trovati in raid, mai quelli bloccati, pieni o smontati a metà. Gli attrezzi, segnati "(torna)", ritornano insieme al prodotto.
- Una produzione avviata non si può annullare, come nel gioco.
- Per i miglioramenti, dove c'è scritto FIR contano solo gli oggetti trovati in raid. Sono le regole di SPT.
- Un tocco su un oggetto richiesto lo cerca sul flea.
- Restano solo nel gioco: circolo del cultista, muro difettoso, rastrelliera secondaria, palestra, poligono, decorazioni e le produzioni con un codice.
- Quando cambi filtro dell'acqua, schede video o livello di un'area, il gioco rilegge tutto il profilo: può volerci qualche secondo.

## Mappa

La pagina Mappa mostra dove sei durante la raid, solo sul sito: nel gioco compaiono solo i flare. Serve la mod `client/`.

- Fuori dalla raid si può guardare qualunque mappa. Finché nessuno ci ha giocato è uno schizzo ricavato dai posti del loot; zone delle quest e uscite compaiono dopo la prima raid lì (`mod/Atlas.cs`).
- Con Pianifica si disegna un percorso toccando quest, uscite o punti qualsiasi. Resta salvato sul server per profilo e mappa, quindi lo ritrovi in raid anche dal telefono.
- La prima volta che qualcuno gioca una zona, il suo gioco misura il livello (altezze, terreno, materiali, alberi, acqua) e lo manda al server: prima tutta la mappa, poi i riquadri fini a 10-20 cm per pixel, da quelli vicino al giocatore, e lì intorno quelli finissimi, grandi un quarto e a 5-10 cm. Se la raid finisce prima, si riprende alla prossima. Due giocatori nella stessa raid si dividono i riquadri. Serve la mod `client/` 0.25.0; per i finissimi la 0.26.0, che completa anche le mappe già fatte.
- I colori li mette la pagina (`web/src/client/mapPaint.ts`, con la scheda grafica): il pulsante Aspetto sceglie stile, ombre, sole, rilievo, alberi, curve di livello, bordi, acqua, trama del terreno e colori. Le scelte restano nel browser. Da vicino i bordi sono dipinti come curve, più fini dei dati.
- Accanto ad Aspetto si passa da 2D a 3D. In 3D si trascina per spostarsi; tasto destro (o Maiusc) per girare e inclinare, due dita sul telefono; la bussola rimette il nord in alto. Da tastiera: frecce, Maiusc più frecce, + e −. Punti, flare e percorso si mettono anche lì. Le altezze si accentuano da Aspetto. Le case sono piene sotto il tetto: dall'alto il gioco misura solo ciò che sta più in alto (`mapCamera.ts`, `mapShaders.ts`). All'aperto le cose sottili (travi, recinti, lampioni, tronchi) sono staccate dal terreno e disegnate come pezzi a sé, così non diventano aghi (`mapSlim.ts`).
- Accanto a 2D e 3D c'è lo spazio che la mappa occupa sul disco del server: cresce mentre arrivano i dettagli. Serve la mod `mod/` 0.27.0.
- Uscite, obiettivi, punti e nomi dei luoghi hanno una targhetta scura, uguale su ogni stile. I nomi si spostano per non coprirsi; se non c'è posto, quello di un luogo compare avvicinandosi (`MapMarks.tsx`).
- Le mappe sono in `user\mods\Tarkompanion\maps`. Per rifarne una, a server spento cancella i suoi due file (`.bin` e `.json`): i riquadri vecchi se ne vanno da soli. Quelle fatte prima della 0.25.0 sono immagini (`.png`) e restano visibili finché una raid non le rifà.
- Factory e The Lab hanno una mappa per piano, e Ground Zero ha anche i sotterranei: il sito segue il tuo piano, oppure ne scegli un altro. Le altezze sono in `client/Map/IndoorLevel.cs` e `client/Map/Basement.cs`. Interchange ha l'esterno e i tre piani del centro commerciale. Le altre mappe all'aperto mostrano solo la vista dall'alto. Manca solo Icebreaker. Se cambi quello che il gioco misura, alza `Version` in `LevelMap.cs` e in `mod/Maps.cs`: le mappe vecchie vengono rifatte.
- Mentre il sito ti segue, il piano cambia da solo. Quello scelto a mano resta finché non cambi piano in raid, o finché non premi Segui me.
- I piani di Interchange (rettangoli delle ali e altezze) sono in `client/Map/Building.cs`, uguali in `mod/Maps.cs` (`Building.Interchange`). Una mappa misurata prima della 0.28.0 tiene i suoi dettagli e riceve l'interno alla prossima raid. Servono `client/` e `mod/` 0.28.0.
- Accanto alla mappa c'è chi è nel raid: giocatori vivi (tu, gli amici, i PMC simulati), Scav, e quali boss, goon, cultisti e altri sono comparsi o sono stati eliminati. Sono solo conteggi: le posizioni dei bot non partono mai dal gioco. Serve la mod `client/` 0.12.0.
- Le uscite sono verdi se pronte, arancioni se hanno una condizione. Quelle segrete non compaiono.
- Con Fika si vedono anche gli altri giocatori del server nella stessa raid, col nome. Chi è una persona lo dice il server al gioco, con l'elenco dei profili (`mod/People.cs`): il sito e la mod non usano niente di Fika, quindi funzionano anche senza. L'host headless non compare. Si vedono tutti, anche se giocate uno contro l'altro. Serve la mod `client/` 0.13.0.
- Gli obiettivi delle quest avviate compaiono dove il gioco ha messo la zona o l'oggetto in quella raid, e spariscono quando sono fatti (`mod/RaidQuests.cs` e `client/QuestFinder.cs`). Toccandone uno leggi cosa chiede. Uno Scav non ne ha. Serve la mod `client/` 0.13.0.
- Con il pulsante Flare acceso, ogni tocco sulla mappa alza lì per 5 secondi un raggio rosso verso il cielo, nel gioco di tutti quelli che sono nella stessa raid, avversari compresi. Trascinare muove ancora la mappa. Ognuno ha un flare alla volta: il nuovo spegne il vecchio. Il server lo passa ai giochi (`mod/Flares.cs`) e ognuno lo disegna da sé (`client/Flares.cs`), senza usare Fika. Parte dalla cosa più alta in quel punto, quindi anche da un tetto; nelle mappe a piani, dal pavimento del piano scelto. Attraverso i muri si vede appena. Serve la mod `client/` 0.13.0.
- Il pulsante Mostra accende e spegne la tua posizione, gli altri giocatori e gli obiettivi, e sceglie tra punto preciso e area circa: un cerchio di 45 metri di raggio (14 al chiuso) con il posto dentro, ma non al centro. Le scelte restano nel browser. Senza la tua posizione la mappa resta ferma, per non far capire dove sei.
- I nomi delle zone sono in `web/src/client/places.ts` e vengono da [tarkov.dev](https://github.com/the-hideout/tarkov-dev), licenza MIT. Per The Labyrinth, Icebreaker e Terminal non ce ne sono.
- In raid, il pulsante Operativa accanto al nome della mappa mostra tutto insieme: salute per parte del corpo, energia e idratazione, effetti a favore e contro con il tempo che manca, cure, stims, cibo, armi e caricatori con i colpi, e la mappa in piccolo. La scelta resta nel browser. Serve la mod `client/` 0.22.0.
- Con un doppio clic (o doppio tocco) su una cura il gioco la usa davvero, come con "Usa" nell'inventario: sceglie lui la parte del corpo, con la sua animazione e i suoi tempi. Se non serve o hai le mani occupate, il sito lo dice. Il gioco legge questi dati solo mentre qualcuno guarda la pagina (`mod/Vitals.cs`, `client/RaidVitals.cs`, `client/MedUse.cs`).
- I punti segnati a mano restano nel browser dove li hai messi.
- L'idea di disegnare la mappa partendo dal livello stesso viene da [Field Tablet](https://github.com/PappySmokePole/FieldTablet) di PappySmokePole. Anche l'idea di trovare i posti delle quest dai nomi delle zone è sua. Il codice qui è nostro.

## La mod nel gioco

Ogni giocatore copia `Tarkompanion.Client.dll` nella cartella `BepInEx\plugins\Tarkompanion` del proprio SPT e riavvia Tarkov. Su questo PC il file è in `C:\spt\BepInEx\plugins\Tarkompanion`. Se funziona, in `BepInEx\LogOutput.log` compare `connected: the stash can change from the web`.

Chi aveva già la mod Web Flea deve cancellare la vecchia cartella `BepInEx\plugins\WebFlea`: non vanno tenute tutte e due.

Dopo ogni modifica la mod confronta lo stash del gioco con quello del server: se non coincidono lo scrive nel log e fa rileggere il profilo al gioco.

## Amministrazione

- L'amministratore è scritto in `user\mods\Tarkompanion\tarkompanion.json`, dentro la cartella di SPT, con `email` e `password` (da 8 a 128 caratteri). Si entra nel sito con quell'email.
- Se il file manca, il sito lo crea quando parte, con una password a caso. Per cambiare accesso, o se hai dimenticato la password, modifica il file e salva: vale subito, e chi era dentro con quella vecchia deve rientrare. Se il file è sbagliato resta valido l'accesso di prima, e l'errore compare nella finestra del sito.
- La password è leggibile da chi può aprire il file: usane una solo per questo e non condividere il file.
- L'amministratore ha una voce in più, **Amministrazione**: tutti i profili del server con il loro account, da assegnare, spostare o scollegare senza codici, e tutti gli utenti, da creare, eliminare o a cui cambiare password. Può avere profili di gioco suoi come gli altri.
- Un profilo eliminato dal launcher non blocca più il suo account: se ne può collegare subito un altro.

### Aggiornamenti

In Amministrazione, Aggiornamenti scegli se Tarkompanion cerca versioni nuove su GitHub: **Mai** (com'è finché non scegli), **Avvisami e basta** o **Installa da solo**. Controlla all'avvio del server e ogni 12 ore.

- L'installazione avviene quando chiudi il server SPT, perché prima i file sono in uso. Se un file non si può cambiare torna tutto com'era, e riprova la volta dopo.
- L'archivio deve avere l'impronta SHA-256 pubblicata con la versione, ed essere fatto per il tuo SPT.
- Si aggiorna solo questo PC: gli amici copiano ancora a mano la cartella `BepInEx`.
- Una copia che gira dai sorgenti, con `site.txt`, avvisa e basta.
- Le versioni si installano da sole solo se nella release su GitHub c'è anche `update.json`, che `bun run release` scrive accanto allo zip. La 0.24.0 e le precedenti non sanno aggiornarsi.

## Profili nuovi dal launcher

- Quando crei un profilo nel launcher, ogni edizione c'è due volte: la seconda, con `(skip intro)`, salta l'introduzione. Si parte dallo stash con quello che dà finirla: esperienza, punti abilità, appunti, Therapist, Ragman e Interchange. Il codice è in `mod/Newcomers.cs`.
- Il profilo compare subito sul sito, nella pagina dove si sceglie il proprio: con "È mio" si collega senza codice. Vale per un'ora dalla creazione, poi serve il codice. Chi non ha ancora un personaggio si collega senza codice anche dopo.
- Fazione, volto e nome si scelgono nel gioco. Fino ad allora il sito aspetta, poi apre lo stash da solo.

Con la versione 0.15.0, nel livello introduttivo dei personaggi nuovi il menu di pausa (`Esc`) ha il pulsante SALTA INTRO, che porta subito allo stash.

## Per gli amici in LAN

Il firewall di Windows blocca SPT e il sito. Per aprirli solo alla rete locale, da PowerShell **come amministratore**:

```powershell
New-NetFirewallRule -DisplayName "SPT Server" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 6969 -RemoteAddress LocalSubnet
New-NetFirewallRule -DisplayName "Tarkompanion" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 3210 -RemoteAddress LocalSubnet
```

L'IP di questo PC si legge con `ipconfig`. Gli amici:

1. mettono `https://IP-DI-QUESTO-PC:6969` come indirizzo del server nel loro launcher SPT;
2. copiano la mod di gioco (vedi sopra);
3. aprono il sito su `http://IP-DI-QUESTO-PC:3210`.

SPT ascolta su tutta la rete perché in `SPT_Data\configs\http.json` `ip` e `backendIp` sono `0.0.0.0`. Un aggiornamento di SPT può rimettere i valori di partenza.

- Il sito usa `http`: password e sessioni viaggiano in chiaro. Va bene in casa, non aprirlo su internet.
- L'utente predefinito del pannello web di SPT è spento (`enableDefaultUser` nello stesso file): il pannello si apre solo da questo PC. Non riaccenderlo con la LAN aperta.

## Sviluppo

Dentro `web/`:

| Comando | Cosa fa |
| --- | --- |
| `bun run dev:server` e `bun run dev:client` | Sviluppo con ricarica automatica |
| `bun run check` | Controllo dei tipi |
| `bun run build` | Prepara il sito per l'avvio |
| `bun run db:generate` | Nuova migrazione dopo una modifica a `schema.ts` |

Nome dell'autore, GUID e versione delle due mod sono in `Identity.cs` (la versione va ripetuta nei due `.csproj`).

Il pacchetto per la Forge si fa con `bun run release` dentro `web/`: finisce in `release/`. Lì il sito è un programma a sé, `Tarkompanion.Site.exe`, con le impostazioni in `site\settings.json`. Il README in inglese è quello pubblico.

La mod, a server SPT spento:

```powershell
dotnet build C:\spt\wip-mods\web-flea\mod -c Release -p:SptDir=C:\spt\SPT_Runtime
```

La mod di gioco, a Tarkov chiuso:

```powershell
dotnet build C:\spt\wip-mods\web-flea\client -c Release -p:GameDir=C:\spt
```

`web/data` contiene account, collegamenti e immagini. Non condividerla: c'è anche il segreto delle sessioni.
