# SuperSight → MongoDB Atlas

Kerää yhden SuperSight-alueen henkilömäärän REST-rajapinnasta. Aseta sen alueen UUID, johon puhelimen mittaus on liitetty. Jos samaan alueeseen kuuluu useampi laite, arvo kuvaa koko aluetta. Mittaus on hakua edeltäneen kokonaisen minuutin keskiarvo.

## Atlas ja paikallinen kokeilu

1. Luo Atlasissa tietokantakäyttäjä, jolla on luku- ja kirjoitusoikeus valittuun tietokantaan. Lisää kerääjän ulospäin näkyvä IP Atlas-projektin IP Access List -listaan.
2. Kopioi Atlasista yhteysmerkkijono (URI) kohdasta **Connect → Drivers**. Täytä oikea tietokantakäyttäjä ja salasana. URL-koodaa salasanan erikoismerkit yhteysmerkkijonossa.
3. Pura paketti ja aja Windowsin komentokehotteessa projektikansiossa seuraavat komennot. Käytä Node.js 24:ää.

```cmd
npm install
copy .env.example .env
notepad .env
node --env-file=.env collector.cjs --once
```

Täytä kolme SuperSight-asetusta (ORG_ID, AREA_ID ja API KEY) sekä `MONGODB_URI`. ORG_ID ja AREA_ID löytyvät SuperSight-portaalista organisaation ja alueen (Area) URL-osoitteista. Käytä eri ryhmille erillisiä tietokantoja ja tietokantakäyttäjiä, jos ryhmien pitää nähdä vain omat mittauksensa. Pidä täytetty `.env` paikallisena.

## Jatkuva ajo

Paikallinen jatkuva ajo käynnistyy komennolla `node --env-file=.env collector.cjs`. Kerääjä hakee ensimmäisen otoksen käynnistyessä ja jatkaa tasatunnein. Atlasissa on enintään yksi dokumentti aluetta ja UTC-tuntia kohti. Uudelleenkäynnistys käyttää tunnin jo tallennettua otosta. Katkon aikana väliin jääneet tunnit jäävät kuvaajaan aukoiksi. Tunnin ajo kuluttaa normaalisti 24 SuperSight-pyyntöä vuorokaudessa.

Herokussa lisää asetukset **Config Vars** -kohtaan ja käynnistä yksi `worker`. Paketissa on valmiina Procfile. Atlasin verkkopääsyn pitää sallia juuri ajopaikan ulospäin näkyvä osoite. Paikallisen koneen IP-sääntö koskee vain paikallista ajoa.

Worker-noodin käynnistäminen terminaalissa: `Heroku scale worker=1 web=0`

## Visualisointi

Tarkista ensimmäinen dokumentti Atlasin Data Explorerissa kokoelmasta `supersight.occupancy` tai valitsemastasi tietokannasta ja kokoelmasta. Valitse Atlas Chartsissa kokoelma tietolähteeksi ja tee viivakaavio. Käytä X-akselilla päivämääräkenttää `requestedAt` (ryhmittely tarvittaessa tunneittain) ja Y-akselilla numeerista `occupancy`-kenttää (keskiarvo). Jos kokoelmassa on useita alueita, suodata `areaId`:n mukaan tai käytä sitä sarjojen erotteluun. Arvo 0 tarkoittaa onnistunutta mittausta.

Myös päivittäinen koontidata on käytettävissä visualisointiin.
