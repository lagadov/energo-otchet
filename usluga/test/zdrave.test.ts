// Задача #9 от спринт 1 — нова функция, разработена с тест ПРЕДИ код.
// На 2026-12-13 /health връщаше само 503 и причината (старата парола в тома на базата) се
// търсеше на ръка. Сега здравната проверка казва в лога ЗАЩО базата е недостъпна — без паролата.
// Тестовете са написани така, че да се компилират и без новия код и да падат на проверките,
// не при компилиране (както в udostoveryavane.test.ts).
import { describe, expect, it, vi } from "vitest";
import { sazdaiPrilozhenie } from "../src/app.js";
import * as postgres from "../src/hranilishte/postgres.js";
import { HranilishtePamet } from "../src/hranilishte/pamet.js";

const TAINA = "taina-samo-za-testove-dalga-pone-32-znaka";
const prichinaZaOtkaz = (postgres as Record<string, unknown>).prichinaZaOtkaz as (e: unknown) => string;

describe("здравна проверка: защо базата е недостъпна", () => {
  it("грешката на базата се разпознава: удостоверяване, недостъпна, друго", () => {
    expect(prichinaZaOtkaz({ code: "28P01" })).toBe("udostoveryavane"); // грешна парола
    expect(prichinaZaOtkaz({ code: "28000" })).toBe("udostoveryavane"); // няма такъв достъп
    for (const code of ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT"]) {
      expect(prichinaZaOtkaz({ code })).toBe("nedostapna");
    }
    expect(prichinaZaOtkaz({ code: "XX000" })).toBe("drugo");
    expect(prichinaZaOtkaz(new Error("без код"))).toBe("drugo");
  });

  async function sLog(zdrave: unknown) {
    const redove: string[] = [];
    const hranilishte = new HranilishtePamet();
    vi.spyOn(hranilishte, "zdrave").mockResolvedValue(zdrave as never);
    const app = await sazdaiPrilozhenie({
      hranilishte,
      kluchTaina: TAINA,
      logger: { level: "info", stream: { write: (red: string) => void redove.push(red) } },
    });
    const r = await app.inject({ method: "GET", url: "/health" });
    return { r, log: redove.join("") };
  }

  it("отказано удостоверяване: 503 и причината в лога, без паролата", async () => {
    const { r, log } = await sLog({ ok: false, prichina: "udostoveryavane" });
    expect(r.statusCode).toBe(503);
    expect(log).toMatch(/удостоверяването в базата е отказано/);
    expect(log).toMatch(/down -v/); // подсказката от 13.12
    expect(log).not.toMatch(/password|парола=/i);
  });

  it("базата не отговаря: 503 и друга причина в лога", async () => {
    const { r, log } = await sLog({ ok: false, prichina: "nedostapna" });
    expect(r.statusCode).toBe(503);
    expect(log).toMatch(/базата не отговаря/);
    expect(log).not.toMatch(/удостоверяването/);
  });

  it("здрава база: 200 и без предупреждение", async () => {
    const { r, log } = await sLog({ ok: true });
    expect(r.statusCode).toBe(200);
    expect(log).not.toMatch(/недостъпна/);
  });
});
