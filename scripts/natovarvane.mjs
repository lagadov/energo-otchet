// Тест под натоварване за допълнителното нефункционално изискване „таван на закъснението“:
//   при 100 показания в секунда за 30 секунди 95 % от тях се приемат за ≤ 100 ms
//   и нито едно не е отказано.
// Пуска се срещу работеща система:  node scripts/natovarvane.mjs
// Настройки (по избор): ADRES, SKOROST (заявки/с), SEKUNDI, PRAG_P95_MS, IZHOD (файл за резултата).
import { createHmac } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const ADRES = process.env.ADRES ?? "http://localhost:3000";
const SKOROST = Number(process.env.SKOROST ?? 100);
const SEKUNDI = Number(process.env.SEKUNDI ?? 30);
const PRAG_P95_MS = Number(process.env.PRAG_P95_MS ?? 100);
const IZHOD = process.env.IZHOD ?? "natovarvane-rezultat.json";

// Тайната за ключовете (ADR-0004): от средата, иначе от .env в текущата папка.
function vzemiTaina() {
  if (process.env.KLUCH_TAINA) return process.env.KLUCH_TAINA;
  if (existsSync(".env")) {
    const red = readFileSync(".env", "utf8").split(/\r?\n/).find((r) => r.startsWith("KLUCH_TAINA="));
    if (red) return red.slice("KLUCH_TAINA=".length).trim();
  }
  console.error("Липсва KLUCH_TAINA (в средата или в .env).");
  process.exit(1);
}
const KLUCH_TAINA = vzemiTaina();
const kluch = (id) => createHmac("sha256", KLUCH_TAINA).update(id).digest("hex");

// 100 отделни електромера (EM-8000…EM-8099), всеки праща веднъж в секунда — както истински уреди.
// Енергията е секундите от 1970 г.: винаги расте, дори между отделни пускания срещу същата база,
// и расте с 1 Wh/s = 3,6 kW — под прага за „скок“, за да не се мерят сигнали, а приемане.
const elektromeri = Array.from({ length: SKOROST }, (_, i) => `EM-${8000 + i}`);

const zakasneniya = [];
const greshki = {};

async function izprati(elektromerId) {
  const sega = Date.now();
  const tyalo = JSON.stringify({
    elektromerId,
    vreme: new Date(sega).toISOString(),
    energiyaWh: Math.floor(sega / 1000),
  });
  const t0 = performance.now();
  try {
    const r = await fetch(`${ADRES}/api/pokazaniya`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${kluch(elektromerId)}` },
      body: tyalo,
    });
    await r.arrayBuffer();
    if (r.status === 201) zakasneniya.push(performance.now() - t0);
    else greshki[r.status] = (greshki[r.status] ?? 0) + 1;
  } catch (e) {
    greshki[e.cause?.code ?? "mrezha"] = (greshki[e.cause?.code ?? "mrezha"] ?? 0) + 1;
  }
}

function percentil(sortirani, p) {
  if (sortirani.length === 0) return NaN;
  return sortirani[Math.min(sortirani.length - 1, Math.ceil((p / 100) * sortirani.length) - 1)];
}

// Заявките се разпределят равномерно в секундата, не на пакет: иначе бихме мерили
// опашката от едновременния старт, а не поведението при постоянен поток.
const interval = 1000 / SKOROST;
const vsichki = [];
const nachalo = performance.now();
for (let n = 0; n < SKOROST * SEKUNDI; n++) {
  const chakane = nachalo + n * interval - performance.now();
  if (chakane > 0) await new Promise((r) => setTimeout(r, chakane));
  vsichki.push(izprati(elektromeri[n % elektromeri.length]));
}
await Promise.all(vsichki);
const prodalzhitelnost = (performance.now() - nachalo) / 1000;

const sortirani = [...zakasneniya].sort((a, b) => a - b);
const rezultat = {
  iziskvane: `p95 ≤ ${PRAG_P95_MS} ms при ${SKOROST} показания/с (постигнати поне 95 %) за ${SEKUNDI} с, без откази`,
  izprateni: SKOROST * SEKUNDI,
  prieti: zakasneniya.length,
  greshki,
  realnaSkorost: Math.round((SKOROST * SEKUNDI) / prodalzhitelnost),
  ms: {
    p50: Number(percentil(sortirani, 50).toFixed(1)),
    p95: Number(percentil(sortirani, 95).toFixed(1)),
    p99: Number(percentil(sortirani, 99).toFixed(1)),
    max: Number((sortirani.at(-1) ?? NaN).toFixed(1)),
  },
  data: new Date().toISOString(),
};
// Изпълнено само ако (1) всички са приети, (2) скоростта наистина е постигната — иначе нисък
// p95 при по-малко натоварване би изглеждал като доказателство, и (3) p95 е под прага преди
// закръгляне (находка 27 от прегледа на Codex, 2026-12-13).
const p95Tochno = percentil(sortirani, 95);
const izpalneno =
  rezultat.prieti === rezultat.izprateni &&
  (SKOROST * SEKUNDI) / prodalzhitelnost >= SKOROST * 0.95 &&
  p95Tochno <= PRAG_P95_MS;
rezultat.izpalneno = izpalneno;

writeFileSync(IZHOD, JSON.stringify(rezultat, null, 2) + "\n");
console.log(JSON.stringify(rezultat, null, 2));
if (!izpalneno) {
  console.error("ИЗИСКВАНЕТО НЕ Е ИЗПЪЛНЕНО");
  process.exit(1);
}
console.log("ИЗИСКВАНЕТО Е ИЗПЪЛНЕНО");
