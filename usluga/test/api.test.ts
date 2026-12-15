import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Signal } from "../src/dogovor.js";
import type { Hranilishte } from "../src/hranilishte/tip.js";
import { sazdaiPrilozhenie } from "../src/app.js";
import { HranilishtePamet } from "../src/hranilishte/pamet.js";
import { kluchNaElektromer } from "../src/udostoveryavane.js";

const TAINA = "taina-samo-za-testove-dalga-pone-32-znaka";

const SEGA = new Date("2026-11-27T12:00:00Z");

/**
 * Задача #7 от спринт 1 (Codex, находка 18): отказ СЛЕД като показанието вече е записано.
 * Обвива транзакцията така, че записът на сигнала минава и веднага след него се хвърля
 * грешка — нищо от транзакцията не бива да остане: нито показанието, нито произходът, нито
 * сигналът. Работи еднакво с двете хранилища.
 */
function otkazSledZapisa(hranilishte: Hranilishte) {
  const istinsko = hranilishte.posledovatelno.bind(hranilishte);
  return vi.spyOn(hranilishte, "posledovatelno").mockImplementation((id, rabota) =>
    istinsko(id, (tx) =>
      rabota(
        Object.assign(Object.create(tx) as Hranilishte, {
          zapishiSignal: async (s: Signal) => {
            await tx.zapishiSignal(s);
            throw new Error("изкуствен отказ след записа на показанието и сигнала");
          },
        }),
      ),
    ),
  );
}

async function prilozhenie() {
  const hranilishte = new HranilishtePamet();
  const app = await sazdaiPrilozhenie({ hranilishte, kluchTaina: TAINA, chasovnik: () => SEGA });
  return { app, hranilishte };
}

const pokazanie = (vreme: string, energiyaWh: number) => ({
  method: "POST" as const,
  url: "/api/pokazaniya",
  headers: { authorization: `Bearer ${kluchNaElektromer(TAINA, "EM-0001")}` },
  payload: { elektromerId: "EM-0001", vreme, energiyaWh },
});

describe("API", () => {
  let ctx: Awaited<ReturnType<typeof prilozhenie>>;
  beforeEach(async () => {
    ctx = await prilozhenie();
  });

  it("записва валидно показание — 201", async () => {
    const r = await ctx.app.inject(pokazanie("2026-11-27T11:00:00Z", 1000));
    expect(r.statusCode).toBe(201);
    expect(ctx.hranilishte.pokazaniya).toHaveLength(1);
  });

  it("отказва невалиден вход по схемата — 400, нищо не се записва", async () => {
    const r = await ctx.app.inject({
      method: "POST",
      url: "/api/pokazaniya",
      payload: { elektromerId: "лош", vreme: "вчера", energiyaWh: 1.5 },
    });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toHaveProperty("greshka");
    expect(ctx.hranilishte.pokazaniya).toHaveLength(0);
  });

  // Задача #8 от спринт 1 (Codex, находка 21): горният тест чупи три правила наведнъж и при
  // махнато едно от тях пак минава заради другите две. Тук всяко правило — поотделно, с верен
  // ключ, така че без правилото показанието би минало (201), а не би паднало на ключа (401).
  const nevalidni: [string, Record<string, unknown>][] = [
    ["номер на електромер извън формата EM-0000", { elektromerId: "EM-001" }],
    ["време, което не е ISO 8601 date-time", { vreme: "2026-11-27 11:00" }],
    ["дробна енергия", { energiyaWh: 1.5 }],
    ["отрицателна енергия", { energiyaWh: -1 }],
    ["енергия над Number.MAX_SAFE_INTEGER", { energiyaWh: 9007199254740992 }],
  ];
  for (const [opisanie, promyana] of nevalidni) {
    it(`схема: ${opisanie} — 400, нищо не се записва`, async () => {
      const payload = { elektromerId: "EM-0001", vreme: "2026-11-27T11:00:00Z", energiyaWh: 1000, ...promyana };
      const r = await ctx.app.inject({
        method: "POST",
        url: "/api/pokazaniya",
        headers: { authorization: `Bearer ${kluchNaElektromer(TAINA, String(payload.elektromerId))}` },
        payload,
      });
      expect(r.statusCode).toBe(400);
      expect(ctx.hranilishte.pokazaniya).toHaveLength(0);
    });
  }

  it("отказва непознати полета — 400", async () => {
    const r = await ctx.app.inject({
      method: "POST",
      url: "/api/pokazaniya",
      payload: { elektromerId: "EM-0001", vreme: "2026-11-27T11:00:00Z", energiyaWh: 1, admin: true },
    });
    expect(r.statusCode).toBe(400);
  });

  it("второ показание за същия момент е дубликат — 409", async () => {
    await ctx.app.inject(pokazanie("2026-11-27T11:00:00Z", 1000));
    const r = await ctx.app.inject(pokazanie("2026-11-27T11:00:00Z", 1000));
    expect(r.statusCode).toBe(409);
  });

  it("намаляваща енергия — 422 и сигнал", async () => {
    await ctx.app.inject(pokazanie("2026-11-27T11:00:00Z", 1000));
    const r = await ctx.app.inject(pokazanie("2026-11-27T11:15:00Z", 500));
    expect(r.statusCode).toBe(422);
    const s = await ctx.app.inject({ method: "GET", url: "/api/signali" });
    expect(s.json()[0].vid).toBe("namalyavashto");
  });

  // Задача #4 от спринт 1 (Codex, находка 19): правилото за „скок“ е тествано само по
  // себе си (pravila.test.ts); тук — че сигналът наистина стига до хранилището през API-то.
  it("скок: и двете показания се записват и има точно един сигнал „skok“", async () => {
    await ctx.app.inject(pokazanie("2026-11-27T11:00:00Z", 1000));
    // 20 000 Wh за 15 минути = 80 000 W, над прага от 50 000 W
    const r = await ctx.app.inject(pokazanie("2026-11-27T11:15:00Z", 21000));
    expect(r.statusCode).toBe(201);
    expect(ctx.hranilishte.pokazaniya).toHaveLength(2);
    // Повторението е дубликат (409) и не бива да добави втори сигнал. Тази част не може да
    // падне днес: повторението вижда себе си като „предишно“, разликата е 0 и сигнал няма
    // (еквивалентна мутация — docs/e3/zapisi/issue-4.txt, 1б). Остава като пазач, ако
    // правилата се променят.
    const povtor = await ctx.app.inject(pokazanie("2026-11-27T11:15:00Z", 21000));
    expect(povtor.statusCode).toBe(409);
    const s = await ctx.app.inject({ method: "GET", url: "/api/signali" });
    const skokove = s.json().filter((x: { vid: string }) => x.vid === "skok");
    expect(skokove).toHaveLength(1);
    expect(skokove[0].elektromerId).toBe("EM-0001");
  });

  it("смята консумация за период", async () => {
    await ctx.app.inject(pokazanie("2026-11-27T10:00:00Z", 1000));
    await ctx.app.inject(pokazanie("2026-11-27T10:15:00Z", 1200));
    await ctx.app.inject(pokazanie("2026-11-27T10:30:00Z", 1450));
    const r = await ctx.app.inject({
      method: "GET",
      url: "/api/elektromeri/EM-0001/konsumaciya?ot=2026-11-27T10:00:00Z&do=2026-11-27T11:00:00Z",
    });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ energiyaWh: 450, broiPokazaniya: 3 });
  });

  it("отказва период с начало след края — 400", async () => {
    const r = await ctx.app.inject({
      method: "GET",
      url: "/api/elektromeri/EM-0001/konsumaciya?ot=2026-11-27T12:00:00Z&do=2026-11-27T10:00:00Z",
    });
    expect(r.statusCode).toBe(400);
  });

  it("публикува OpenAPI договор с маршрута за показания", async () => {
    const r = await ctx.app.inject({ method: "GET", url: "/openapi.json" });
    expect(r.statusCode).toBe(200);
    expect(r.json().paths).toHaveProperty("/api/pokazaniya");
  });

  it("здравната проверка отговаря — 200", async () => {
    const r = await ctx.app.inject({ method: "GET", url: "/health" });
    expect(r.statusCode).toBe(200);
  });

  // --- Находки от прегледа на кода (Codex, 2026-11-27) ---

  it("null вместо число не се превръща тихо в 0 Wh — 400", async () => {
    const r = await ctx.app.inject({
      method: "POST",
      url: "/api/pokazaniya",
      payload: { elektromerId: "EM-0001", vreme: "2026-11-27T11:00:00Z", energiyaWh: null },
    });
    expect(r.statusCode).toBe(400);
    expect(ctx.hranilishte.pokazaniya).toHaveLength(0);
  });

  it("число, подадено като низ, се отказва — 400", async () => {
    const r = await ctx.app.inject({
      method: "POST",
      url: "/api/pokazaniya",
      payload: { elektromerId: "EM-0001", vreme: "2026-11-27T11:00:00Z", energiyaWh: "1000" },
    });
    expect(r.statusCode).toBe(400);
  });

  it("две едновременни показания: намаляващото не минава без сигнал", async () => {
    await ctx.app.inject(pokazanie("2026-11-27T11:00:00Z", 1000));
    const [a, b] = await Promise.all([
      ctx.app.inject(pokazanie("2026-11-27T11:15:00Z", 1200)),
      ctx.app.inject(pokazanie("2026-11-27T11:30:00Z", 1100)),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 422]);
    // Регистърът в дневника никога не намалява.
    const stoinosti = ctx.hranilishte.pokazaniya.map((p) => p.energiyaWh);
    expect(stoinosti).toEqual([...stoinosti].sort((x, y) => x - y));
  });

  it("време с точност под милисекунда се свежда до милисекунди — дубликат, 409", async () => {
    await ctx.app.inject(pokazanie("2026-11-27T11:00:00.000Z", 1000));
    const r = await ctx.app.inject(pokazanie("2026-11-27T11:00:00.0004Z", 900));
    expect(r.statusCode).toBe(409);
    expect(ctx.hranilishte.pokazaniya).toHaveLength(1);
  });

  it("ако записът се провали, не остава сигнал без показание", async () => {
    await ctx.app.inject(pokazanie("2026-11-27T11:00:00Z", 1000));
    (ctx.hranilishte as unknown as { dobavi: () => never }).dobavi = () => {
      throw new Error("дискът е пълен");
    };
    const r = await ctx.app.inject(pokazanie("2026-11-27T11:15:00Z", 21_000)); // би бил скок
    expect(r.statusCode).toBe(500);
    expect(ctx.hranilishte.signaliSpisak).toHaveLength(0);
  });

  it("връща последното показание на електромер и 404 за непознат", async () => {
    await ctx.app.inject(pokazanie("2026-11-27T11:00:00Z", 1000));
    const r = await ctx.app.inject({ method: "GET", url: "/api/elektromeri/EM-0001/posledno" });
    expect(r.json()).toMatchObject({ energiyaWh: 1000 });
    const n = await ctx.app.inject({ method: "GET", url: "/api/elektromeri/EM-0002/posledno" });
    expect(n.statusCode).toBe(404);
  });

  it("лимитът за сигнали се проверява — 400 за нечисло", async () => {
    const r = await ctx.app.inject({ method: "GET", url: "/api/signali?limit=abc" });
    expect(r.statusCode).toBe(400);
    const ok = await ctx.app.inject({ method: "GET", url: "/api/signali?limit=5" });
    expect(ok.statusCode).toBe(200);
  });

  it("услугата отказва да тръгне без тайна или с къса тайна", async () => {
    const hranilishte = new HranilishtePamet();
    await expect(sazdaiPrilozhenie({ hranilishte, kluchTaina: "" })).rejects.toThrow(/тайната/i);
    await expect(sazdaiPrilozhenie({ hranilishte, kluchTaina: "SMENI_ME" })).rejects.toThrow(/тайната/i);
  });

  // Задача #3 от спринт 1 (Codex, находка 22): точната граница. Числата са написани тук, не
  // са взети от MIN_DALZHINA_TAINA — иначе намалена константа би минала незабелязано.
  it("тайна от 31 знака се отказва, от 32 се приема", async () => {
    const hranilishte = new HranilishtePamet();
    await expect(sazdaiPrilozhenie({ hranilishte, kluchTaina: "k".repeat(31) })).rejects.toThrow(/тайната/i);
    await expect(sazdaiPrilozhenie({ hranilishte, kluchTaina: "k".repeat(32) })).resolves.toBeDefined();
  });

  // R1 (stride.md): показанието трябва да носи своя произход — от кой адрес е дошло, коя
  // заявка го е донесла и как е удостоверено. Без това собственикът на уреда може да отрече
  // показание, а логовете на Docker се губят при `docker compose down`.
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  it("R1: записва произхода на показанието — адрес, заявка, удостоверяване", async () => {
    const r = await ctx.app.inject({ ...pokazanie("2026-11-27T11:00:00Z", 1000), remoteAddress: "10.0.0.7" });
    expect(r.statusCode).toBe(201);
    const proizhod = await ctx.hranilishte.proizhodNa("EM-0001", "2026-11-27T11:00:00.000Z");
    expect(proizhod).toEqual({ adres: "10.0.0.7", zayavka: expect.stringMatching(UUID), udostoverenie: "hmac-sha256" });
  });

  it("R1: номерът на заявката е уникален и не започва отначало при ново пускане", async () => {
    await ctx.app.inject(pokazanie("2026-11-27T11:00:00Z", 1000));
    const vtoro = await prilozhenie(); // като рестарт на услугата: нов процес, нов брояч
    await vtoro.app.inject(pokazanie("2026-11-27T11:00:00Z", 1000));
    const a = await ctx.hranilishte.proizhodNa("EM-0001", "2026-11-27T11:00:00.000Z");
    const b = await vtoro.hranilishte.proizhodNa("EM-0001", "2026-11-27T11:00:00.000Z");
    expect(a?.zayavka).not.toBe(b?.zayavka);
  });

  // Находка 9 от прегледа на Codex (2026-12-13): време, което минава схемата, но Date не
  // разбира, е грешка в заявката (400), не в услугата (500).
  for (const vreme of ["2024-01-01T12:00:00+02", "2016-12-31T23:59:60Z"]) {
    it(`неразчетимо време ${vreme} — 400 при запис и при отчет`, async () => {
      const zapis = await ctx.app.inject(pokazanie(vreme, 1000));
      expect(zapis.statusCode).toBe(400);
      expect(ctx.hranilishte.pokazaniya).toHaveLength(0);
      const otchet = await ctx.app.inject({
        method: "GET",
        url: `/api/elektromeri/EM-0001/konsumaciya?ot=${encodeURIComponent(vreme)}&do=2026-11-28T00:00:00Z`,
      });
      expect(otchet.statusCode).toBe(400);
    });
  }

  // Задача #5 от спринт 1 (Codex, находка 20): целта на R1 е да се стигне от реда в базата до
  // конкретната заявка в лога. Затова се сравнява със самия лог, не само формата на UUID.
  it("R1: произходът носи същия номер на заявка като лога", async () => {
    const redove: string[] = [];
    const hranilishte = new HranilishtePamet();
    const app = await sazdaiPrilozhenie({
      hranilishte,
      kluchTaina: TAINA,
      chasovnik: () => SEGA,
      logger: { level: "info", stream: { write: (red: string) => void redove.push(red) } },
    });
    const r = await app.inject(pokazanie("2026-11-27T11:00:00Z", 1000));
    expect(r.statusCode).toBe(201);
    const vLoga = redove.map((x) => JSON.parse(x)).find((x) => x.msg === "incoming request");
    const proizhod = await hranilishte.proizhodNa("EM-0001", "2026-11-27T11:00:00.000Z");
    expect(vLoga?.reqId).toBeDefined();
    expect(proizhod?.zayavka).toBe(vLoga.reqId);
  });

  it("R1: дубликат от друг адрес не сменя произхода на първото показание", async () => {
    await ctx.app.inject({ ...pokazanie("2026-11-27T11:00:00Z", 1000), remoteAddress: "10.0.0.7" });
    const dublikat = await ctx.app.inject({ ...pokazanie("2026-11-27T11:00:00Z", 1000), remoteAddress: "10.0.0.9" });
    expect(dublikat.statusCode).toBe(409);
    const proizhod = await ctx.hranilishte.proizhodNa("EM-0001", "2026-11-27T11:00:00.000Z");
    expect(proizhod?.adres).toBe("10.0.0.7");
  });

  it("отказ след записа: не остават нито показание, нито произход, нито сигнал (паметта)", async () => {
    await ctx.app.inject(pokazanie("2026-11-27T11:00:00Z", 1000));
    otkazSledZapisa(ctx.hranilishte);
    // 80 000 W — правилата искат сигнал „скок“, а записът на сигнала е последната стъпка.
    const r = await ctx.app.inject(pokazanie("2026-11-27T11:15:00Z", 21000));
    expect(r.statusCode).toBe(500);
    expect(ctx.hranilishte.pokazaniya).toHaveLength(1);
    expect(await ctx.hranilishte.proizhodNa("EM-0001", "2026-11-27T11:15:00.000Z")).toBeNull();
    expect(ctx.hranilishte.signaliSpisak).toHaveLength(0);
  });
});
