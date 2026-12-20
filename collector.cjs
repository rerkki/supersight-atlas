const { MongoClient } = require('mongodb');
const { setTimeout: sleep } = require('node:timers/promises');

const HOUR_MS = 60 * 60 * 1000;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error('Asetus puuttuu: ' + name);
  return value;
}

async function collect(collection, orgId, areaId, apiKey, requestedAt, fetcher = fetch) {
  const hourStart = new Date(Math.floor(requestedAt.getTime() / HOUR_MS) * HOUR_MS);
  const id = [orgId, areaId, hourStart.toISOString()].join(':');
  if (await collection.findOne({ _id: id }, { projection: { _id: 1 } })) {
    console.log('Tämän tunnin otos on jo tallennettu.');
    return;
  }

  const area = await fetchArea(orgId, areaId, apiKey, 'occupancy/live', fetcher);
  if (!Number.isFinite(area.occupancy)) {
    throw new Error('SuperSight ei palauttanut alueen numeerista henkilömäärää.');
  }

  await collection.updateOne(
    { _id: id },
    {
      $setOnInsert: {
        source: 'supersight',
        orgId,
        areaId,
        areaName: typeof area.areaName === 'string' ? area.areaName : null,
        hourStart,
        requestedAt,
        occupancy: area.occupancy,
        occupancyRate: Number.isFinite(area.occupancyRate) ? area.occupancyRate : null,
      },
    },
    { upsert: true },
  );
  console.log('Atlas OK, henkilömäärä ' + area.occupancy + ', ' + requestedAt.toISOString());
}

async function fetchArea(orgId, areaId, apiKey, endpoint, fetcher, date) {
  const url = 'https://api.supersight.eu/api/organization/area/' +
    endpoint + '/' + orgId + '/' + areaId;
  const requestUrl = new URL(url);
  if (date) requestUrl.searchParams.set('date', date);
  const response = await fetcher(requestUrl.href, {
    headers: { 'x-api-key': apiKey, Accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error('SuperSight HTTP ' + response.status);

  const result = await response.json();
  const matchesArea = (row) => row?.areaId?.toString().toLowerCase() === areaId;
  const area = Array.isArray(result?.payload)
    ? result.payload.find(matchesArea)
    : result?.payload;

  if (result?.success !== true || !matchesArea(area)) {
    throw new Error('SuperSight ei palauttanut pyydetyn alueen tietoja.');
  }

  return area;
}

function previousDay(format, now) {
  const parts = Object.fromEntries(format.formatToParts(now).map(({ type, value }) => [type, value]));
  return new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day) - 1))
    .toISOString().slice(0, 10);
}

async function collectDaily(collection, orgId, areaId, apiKey, date, fetcher = fetch) {
  const id = [orgId, areaId, date].join(':');
  if (await collection.findOne({ _id: id }, { projection: { _id: 1 } })) return;

  const area = await fetchArea(orgId, areaId, apiKey, 'accuracy/daily', fetcher, date);
  if (!Number.isSafeInteger(area.totalIn) || !Number.isSafeInteger(area.totalOut)) {
    throw new Error('SuperSight ei palauttanut päivän sisään- ja uloskulkuja.');
  }

  await collection.updateOne(
    { _id: id },
    {
      $setOnInsert: {
        source: 'supersight',
        orgId,
        areaId,
        areaName: typeof area.areaName === 'string' ? area.areaName : null,
        date,
        fetchedAt: new Date(),
        totalIn: area.totalIn,
        totalOut: area.totalOut,
        accuracy: Number.isFinite(area.accuracy) ? area.accuracy : null,
      },
    },
    { upsert: true },
  );
  console.log('Atlas OK, päiväkooste ' + date);
}

function report(error) {
  if (/^(SuperSight |Asetus )/.test(error.message)) {
    console.error(error.message);
  } else {
    console.error('Ajo epäonnistui (' + error.name + '). Tarkista API-yhteys tai Atlas-asetukset.');
  }
}

async function main() {
  const orgId = required('SUPERSIGHT_ORG_ID').toLowerCase();
  const areaId = required('SUPERSIGHT_AREA_ID').toLowerCase();
  const apiKey = required('SUPERSIGHT_API_KEY');
  if (!UUID.test(orgId) || !UUID.test(areaId)) {
    throw new Error('Asetus SUPERSIGHT_ORG_ID tai SUPERSIGHT_AREA_ID ei ole UUID.');
  }
  const client = new MongoClient(required('MONGODB_URI'), {
    serverSelectionTimeoutMS: 10_000,
    timeoutMS: 15_000,
  });
  const db = client.db(process.env.MONGODB_DB || 'supersight');
  const hourlyName = process.env.MONGODB_COLLECTION || 'occupancy';
  const dailyName = process.env.MONGODB_DAILY_COLLECTION || 'daily_summary';
  if (hourlyName === dailyName) throw new Error('Asetus MONGODB_DAILY_COLLECTION: valitse oma kokoelma.');
  const collection = db.collection(hourlyName);
  const dailyCollection = db.collection(dailyName);
  const format = new Intl.DateTimeFormat('fi-FI', {
    timeZone: process.env.SUPERSIGHT_TIME_ZONE || 'Europe/Helsinki',
    year: 'numeric', month: 'numeric', day: 'numeric',
    hour: '2-digit', hourCycle: 'h23',
  });
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort());
  process.once('SIGTERM', () => stop.abort());
  const once = process.argv.includes('--once');

  try {
    while (!stop.signal.aborted) {
      const now = new Date();
      const jobs = [['Tuntiotos', () => collect(collection, orgId, areaId, apiKey, now)]];
      const localHour = format.formatToParts(now).find(({ type }) => type === 'hour').value;
      if (once || localHour !== '00') {
        const date = previousDay(format, now);
        jobs.push(['Päiväkooste', () => collectDaily(dailyCollection, orgId, areaId, apiKey, date)]);
      }

      for (const [label, job] of jobs) {
        try {
          await job();
        } catch (error) {
          console.error(label + ' epäonnistui.');
          report(error);
          if (once) process.exitCode = 1;
        }
      }
      if (once || stop.signal.aborted) break;
      const waitMs = HOUR_MS - (Date.now() % HOUR_MS);
      await sleep(waitMs, undefined, { signal: stop.signal });
    }
  } catch (error) {
    if (!stop.signal.aborted || error.name !== 'AbortError') throw error;
  } finally {
    await client.close();
  }
}

module.exports = { collect, collectDaily, previousDay };

if (require.main === module) {
  main().catch((error) => {
    report(error);
    process.exitCode = 1;
  });
}
