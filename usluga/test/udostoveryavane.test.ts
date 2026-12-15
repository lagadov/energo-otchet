// Задача 7 от Е2: заплахи S1 + T1 (docs/e2/stride.md), решение ADR-0004.
// Тези тестове са написани ПРЕДИ поправката и трябва да паднат без нея.
import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sazdaiPrilozhenie } from "../src/app.js";
import { HranilishtePamet } from "../src/hranilishte/pamet.js";

// След поправката тайната трябва да е поне 32 знака (безопасно при отказ) — променена е само тя.
const TAINA = "taina-samo-za-testove-dalga-pone-32-znaka";
const SEGA = new Date("2026-11-27T12:00:00Z");

/** Ключът на електромер според ADR-0004: HMAC-SHA256(тайна, номер). */
const kluch = (elektromerId: string) =>
  createHmac("sha256", TAINA).update(elektromerId).digest("hex");

const pokazanie = (elektromerId: string, vreme: string, energiyaWh: number, kluchZa?: string) => ({
  method: "POST" as const,
  url: "/api/pokazaniya",
  headers: kluchZa === undefined ? {} : { authorization: `Bearer ${kluch(kluchZa)}` },
  payload: { elektromerId, vreme, energiyaWh },
});

describe("удостоверяване на електромера (S1 + T1)", () => {
  let hranilishte: HranilishtePamet;
  let app: Awaited<ReturnType<typeof sazdaiPrilozhenie>>;

  beforeEach(async () => {
    hranilishte = new HranilishtePamet();
    // `as`: настройката `kluchTaina` се появява с поправката; без нея тестът трябва
    // да падне на проверката, а не още при компилиране.
    app = await sazdaiPrilozhenie({
      hranilishte,
      chasovnik: () => SEGA,
      kluchTaina: TAINA,
    } as Parameters<typeof sazdaiPrilozhenie>[0]);
  });

  it("показание без ключ се отказва с 401 и не се записва", async () => {
    const r = await app.inject(pokazanie("EM-0001", "2026-11-27T11:00:00Z", 1000));
    expect(r.statusCode).toBe(401);
    expect(hranilishte.pokazaniya).toHaveLength(0);
  });

  it("показание с ключа на друг електромер се отказва с 401", async () => {
    const r = await app.inject(pokazanie("EM-0001", "2026-11-27T11:00:00Z", 1000, "EM-0002"));
    expect(r.statusCode).toBe(401);
    expect(hranilishte.pokazaniya).toHaveLength(0);
  });

  it("показание с грешен ключ се отказва с 401", async () => {
    const r = await app.inject({
      ...pokazanie("EM-0001", "2026-11-27T11:00:00Z", 1000),
      headers: { authorization: "Bearer " + "0".repeat(64) },
    });
    expect(r.statusCode).toBe(401);
  });

  it("показание с верния ключ се приема", async () => {
    const r = await app.inject(pokazanie("EM-0001", "2026-11-27T11:00:00Z", 1000, "EM-0001"));
    expect(r.statusCode).toBe(201);
  });

  it("T1: чуждо завишено показание не поврежда дневника — следващото истинско минава", async () => {
    await app.inject(pokazanie("EM-0001", "2026-11-27T11:00:00Z", 1000, "EM-0001"));
    // Нападател без ключа на EM-0001 опитва да вдигне регистъра с милион Wh.
    const napadenie = await app.inject(pokazanie("EM-0001", "2026-11-27T11:15:00Z", 1_000_000, "EM-0002"));
    expect(napadenie.statusCode).toBe(401);
    // Истинският уред продължава нормално — не е отказан като „намаляващ“.
    const istinsko = await app.inject(pokazanie("EM-0001", "2026-11-27T11:30:00Z", 1300, "EM-0001"));
    expect(istinsko.statusCode).toBe(201);
  });

  // Задача #2 от спринт 1 (Codex, находка 23): отказът трябва да е ПРЕДИ всяко докосване на
  // базата — иначе неудостоверени заявки заемат връзки от пула (D1) и четат данни.
  for (const [ime, kluchZa] of [["без ключ", undefined], ["с чужд ключ", "EM-0002"]] as const) {
    it(`отказ ${ime}: хранилището не е извикано нито веднъж`, async () => {
      const posledovatelno = vi.spyOn(hranilishte, "posledovatelno");
      const posledno = vi.spyOn(hranilishte, "posledno");
      const zapishi = vi.spyOn(hranilishte, "zapishi");
      const r = await app.inject(pokazanie("EM-0001", "2026-11-27T11:00:00Z", 1000, kluchZa));
      expect(r.statusCode).toBe(401);
      expect(posledovatelno).not.toHaveBeenCalled();
      expect(posledno).not.toHaveBeenCalled();
      expect(zapishi).not.toHaveBeenCalled();
    });
  }
});
