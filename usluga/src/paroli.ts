import { readFileSync } from "node:fs";

/** Най-малка дължина на парола към базата (ADR-0005). */
export const MIN_DALZHINA_PAROLA = 16;

/**
 * Чете списъка със забранени думи (baza/zabraneni-paroli.txt): по една на ред, малки букви,
 * без празните редове и коментарите. Същият файл чете и проверката на базата.
 */
export function cheteSpisak(pat: string): string[] {
  return readFileSync(pat, "utf-8")
    .split(/\r?\n/)
    .map((red) => red.trim().toLowerCase())
    .filter((red) => red !== "" && !red.startsWith("#"));
}

/**
 * Защо паролата е слаба, или null, ако е приемлива. Причината никога не съдържа паролата,
 * нито коя забранена дума е съвпаднала — тя отива в лога.
 */
export function slabaParola(parola: string, zabraneni: string[]): string | null {
  if (parola.length < MIN_DALZHINA_PAROLA) {
    return `липсва или е по-къса от ${MIN_DALZHINA_PAROLA} знака`;
  }
  const malki = parola.toLowerCase();
  if (zabraneni.some((duma) => malki.includes(duma))) {
    return "съдържа дума от списъка със забранени пароли";
  }
  return null;
}
