// Тестове срещу истинска PostgreSQL. Пускат се, когато е зададен TEST_DATABASE_URL
// (в конвейера — да; локално — по желание). Иначе се прескачат.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Signal } from "../src/dogovor.js";
import type { Hranilishte } from "../src/hranilishte/tip.js";
import { sazdaiPrilozhenie } from "../src/app.js";
import { HranilishtePostgres } from "../src/hranilishte/postgres.js";
import { kluchNaElektromer } from "../src/udostoveryavane.js";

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

const URL = process.env.TEST_DATABASE_URL;
const TAINA = "taina-samo-za-testove-dalga-pone-32-znaka";

describe.skipIf(!URL)("PostgreSQL", () => {
  let hranilishte: HranilishtePostgres;
  let app: Awaited<ReturnType<typeof sazdaiPrilozhenie>>;
  // Дневникът не позволява изтриване, затова всеки пуск ползва нов електромер. Задача #16 от
  // спринт 1 (Codex, находка 24): случаен номер от 10 000 може вече да е ползван с по-късни
  // показания и тогава тестовете падат с 422 — случи се на 2026-12-15 при повторно ползвана
  // база. Затова номерът се избира измежду онези, които базата още НЕ познава.
  let id: string;

  beforeAll(async () => {
    const pg = (await import("pg")).default;
    const klient = new pg.Client({ connectionString: URL });
    await klient.connect();
    const r = await klient.query("SELECT DISTINCT elektromer_id FROM pokazaniya");
    await klient.end();
    const zaeti = new Set(r.rows.map((x: { elektromer_id: string }) => x.elektromer_id));
    const svobodni = Array.from({ length: 10_000 }, (_, i) => `EM-${String(i).padStart(4, "0")}`).filter(
      (x) => !zaeti.has(x),
    );
    if (svobodni.length === 0) throw new Error("Всички 10 000 номера на електромери са заети — пресъздай тестовата база.");
    id = svobodni[Math.floor(Math.random() * svobodni.length)]!;

    hranilishte = new HranilishtePostgres(URL!);
    app = await sazdaiPrilozhenie({
      hranilishte,
      kluchTaina: TAINA,
      chasovnik: () => new Date("2100-01-01T00:00:00Z"),
    });
  });
  afterAll(async () => {
    await app.close();
    await hranilishte.zatvori();
  });

  it("30 едновременни показания: регистърът в базата никога не намалява", async () => {
    const nachalo = Date.parse("2026-01-01T00:00:00Z") + Math.floor(Math.random() * 1e9);
    const zaiavki = Array.from({ length: 30 }, (_, i) =>
      app.inject({
        method: "POST",
        url: "/api/pokazaniya",
        headers: { authorization: `Bearer ${kluchNaElektromer(TAINA, id)}` },
        payload: {
          elektromerId: id,
          vreme: new Date(nachalo + i * 15 * 60_000).toISOString(),
          // Нарочно разбъркани стойности: някои по-малки от предишните.
          energiyaWh: 1_000_000 + Math.floor(Math.random() * 2_000),
        },
      }),
    );
    const otgovori = await Promise.all(zaiavki);
    expect(otgovori.every((r) => [201, 422].includes(r.statusCode))).toBe(true);

    const r = await app.inject({
      method: "GET",
      url: `/api/elektromeri/${id}/konsumaciya?ot=2000-01-01T00:00:00Z&do=2100-01-01T00:00:00Z`,
    });
    expect(r.statusCode).toBe(200);

    // Проверка директно в базата, по реда на времето.
    const pg = (await import("pg")).default;
    const klient = new pg.Client({ connectionString: URL });
    await klient.connect();
    const redove = await klient.query(
      "SELECT energiya_wh FROM pokazaniya WHERE elektromer_id = $1 ORDER BY vreme",
      [id],
    );
    await klient.end();
    const stoinosti = redove.rows.map((x) => Number(x.energiya_wh));
    expect(stoinosti.length).toBeGreaterThan(0);
    expect(stoinosti).toEqual([...stoinosti].sort((a, b) => a - b));
  });

  it("потребителят на приложението не може да променя или изтрива показания", async () => {
    const pg = (await import("pg")).default;
    const klient = new pg.Client({ connectionString: URL });
    await klient.connect();
    // Пита за правата, без да опитва промяна: ако правото по грешка съществува, опитът би
    // нулирал показанията, преди тестът да отчете провала (находка 2 от прегледа на Codex).
    for (const tablica of ["pokazaniya", "signali"]) {
      for (const pravo of ["UPDATE", "DELETE", "TRUNCATE"]) {
        const r = await klient.query("SELECT has_table_privilege(current_user, $1, $2) AS ima", [tablica, pravo]);
        expect(r.rows[0].ima, `${pravo} върху ${tablica}`).toBe(false);
      }
    }
    await klient.end();
  });

  it("R1: произходът на показанието се пази в базата, не само в лога", async () => {
    const vreme = new Date(Date.parse("2030-01-01T00:00:00Z") + Math.floor(Math.random() * 1e9)).toISOString();
    const r = await app.inject({
      method: "POST",
      url: "/api/pokazaniya",
      remoteAddress: "10.0.0.7",
      headers: { authorization: `Bearer ${kluchNaElektromer(TAINA, id)}` },
      payload: { elektromerId: id, vreme, energiyaWh: 9_000_000 },
    });
    expect(r.statusCode).toBe(201);
    const pg = (await import("pg")).default;
    const klient = new pg.Client({ connectionString: URL });
    await klient.connect();
    const red = await klient.query(
      "SELECT adres, zayavka, udostoverenie FROM pokazaniya WHERE elektromer_id = $1 AND vreme = $2",
      [id, vreme],
    );
    await klient.end();
    expect(red.rows[0]).toMatchObject({ adres: "10.0.0.7", udostoverenie: "hmac-sha256" });
    expect(red.rows[0].zayavka).toMatch(/^[0-9a-f-]{36}$/);
  });

  // Задача #6 от спринт 1 (Codex, находка 17): JavaScript различава милисекунди, PostgreSQL —
  // микросекунди. Без свеждането до милисекунди в priemane.ts „.000Z“ и „.0004Z“ са един
  // момент за правилата, но два различни реда в базата. Хранилището в паметта не го вижда,
  // защото само сравнява с Date.parse — затова тестът е тук, срещу истинската база.
  it("„.000Z“ и „.0004Z“ са един запис: второто е 409, в базата има един ред", async () => {
    // Време след всичко, което може вече да е записано за този електромер (Codex, находка 24).
    const sekunda = new Date(Date.parse("2050-01-01T00:00:00Z") + Math.floor(Math.random() * 1e8) * 1000)
      .toISOString()
      .slice(0, 19);
    const izprati = (vreme: string) =>
      app.inject({
        method: "POST",
        url: "/api/pokazaniya",
        headers: { authorization: `Bearer ${kluchNaElektromer(TAINA, id)}` },
        payload: { elektromerId: id, vreme, energiyaWh: 900_000_000 }, // над всичко от другите тестове
      });
    expect((await izprati(`${sekunda}.000Z`)).statusCode).toBe(201);
    expect((await izprati(`${sekunda}.0004Z`)).statusCode).toBe(409);
    const pg = (await import("pg")).default;
    const klient = new pg.Client({ connectionString: URL });
    await klient.connect();
    const r = await klient.query(
      "SELECT count(*)::int AS broi FROM pokazaniya WHERE elektromer_id = $1 AND vreme >= $2 AND vreme < $3",
      [id, `${sekunda}.000Z`, `${sekunda}.001Z`],
    );
    await klient.end();
    expect(r.rows[0].broi).toBe(1);
  });

  it("отказ след записа: ROLLBACK маха показанието, произхода и сигнала (PostgreSQL)", async () => {
    const t0 = Date.parse("2060-01-01T00:00:00Z") + Math.floor(Math.random() * 1e8) * 1000;
    const izprati = (vreme: string, energiyaWh: number) =>
      app.inject({
        method: "POST",
        url: "/api/pokazaniya",
        headers: { authorization: `Bearer ${kluchNaElektromer(TAINA, id)}` },
        payload: { elektromerId: id, vreme, energiyaWh },
      });
    const parvo = new Date(t0).toISOString();
    const vtoro = new Date(t0 + 15 * 60_000).toISOString();
    expect((await izprati(parvo, 2_000_000_000)).statusCode).toBe(201);
    const shpion = otkazSledZapisa(hranilishte);
    // +20 000 Wh за 15 минути = 80 000 W → сигнал „скок“ след записа, после изкуствена грешка
    expect((await izprati(vtoro, 2_000_020_000)).statusCode).toBe(500);
    shpion.mockRestore();
    const pg = (await import("pg")).default;
    const klient = new pg.Client({ connectionString: URL });
    await klient.connect();
    const p = await klient.query("SELECT count(*)::int AS broi FROM pokazaniya WHERE elektromer_id = $1 AND vreme = $2", [id, vtoro]);
    const s = await klient.query("SELECT count(*)::int AS broi FROM signali WHERE elektromer_id = $1 AND vreme = $2", [id, vtoro]);
    await klient.end();
    expect(p.rows[0].broi).toBe(0); // показанието и произходът са в един ред
    expect(s.rows[0].broi).toBe(0);
  });

  // Задача #9: същото срещу истинската база — грешна парола дава „удостоверяване“, не
  // „недостъпна“. Това е точно случаят от 2026-12-13.
  it("здраве с грешна парола: причината е удостоверяване", async () => {
    const adres = new globalThis.URL(URL!);
    adres.password = "napalno-greshna-parola-za-testa";
    const greshna = new HranilishtePostgres(adres.toString());
    try {
      expect(await greshna.zdrave()).toEqual({ ok: false, prichina: "udostoveryavane" });
    } finally {
      await greshna.zatvori();
    }
  });
});
