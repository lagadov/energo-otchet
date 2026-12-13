import { readFileSync } from "node:fs";

/** Най-малка дължина на парола към базата (ADR-0005). */
export const MIN_DALZHINA_PAROLA = 16;

/**
 * Чете списъка със забранени пароли (baza/zabraneni-paroli.txt): по една на ред, с малки
 * букви, без празните редове и коментарите. Същият файл чете и проверката на базата.
 * Празен списък е грешка, както и липсващ файл: липсваща проверка не бива да изглежда като
 * минала (находка 3 от прегледа на Codex, 2026-12-13).
 */
export function cheteSpisak(pat: string): string[] {
  const redove = readFileSync(pat, "utf-8")
    .split(/\r?\n/)
    .map((red) => red.trim().toLowerCase())
    .filter((red) => red !== "" && !red.startsWith("#"));
  if (redove.length === 0) throw new Error(`Списъкът със забранени пароли е празен: ${pat}`);
  return redove;
}

/**
 * Защо паролата е слаба, или null, ако е приемлива. Сравнява се цялата парола, без значение
 * от главни и малки букви — не части от нея (NIST SP 800-63B-4, 3.1.1.2). Причината никога
 * не съдържа паролата, нито кой ред е съвпаднал — тя отива в лога.
 */
export function slabaParola(parola: string, zabraneni: string[]): string | null {
  if (parola.length < MIN_DALZHINA_PAROLA) {
    return `липсва или е по-къса от ${MIN_DALZHINA_PAROLA} знака`;
  }
  if (zabraneni.includes(parola.toLowerCase())) {
    return "е в списъка със забранени пароли";
  }
  return null;
}
