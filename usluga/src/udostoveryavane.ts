// Удостоверяване на електромера — ADR-0004.
// Ключът на електромер е HMAC-SHA256(тайна, номер на електромера) в шестнадесетичен запис.
import { createHmac, timingSafeEqual } from "node:crypto";

/** Най-малката дължина на тайната: 32 знака. По-къса (напр. примерната „SMENI_ME“) не се приема. */
export const MIN_DALZHINA_TAINA = 32;

export function kluchNaElektromer(taina: string, elektromerId: string): string {
  return createHmac("sha256", taina).update(elektromerId).digest("hex");
}

/**
 * Проверява заглавката `Authorization: Bearer <ключ>` за дадения електромер.
 * Сравнението е с постоянно време: продължителността не издава колко знака съвпадат.
 */
export function proveriKluch(taina: string, elektromerId: string, zaglavka: string | undefined): boolean {
  if (!zaglavka?.startsWith("Bearer ")) return false;
  const poluchen = Buffer.from(zaglavka.slice("Bearer ".length).trim(), "utf8");
  const ochakvan = Buffer.from(kluchNaElektromer(taina, elektromerId), "utf8");
  return poluchen.length === ochakvan.length && timingSafeEqual(poluchen, ochakvan);
}
