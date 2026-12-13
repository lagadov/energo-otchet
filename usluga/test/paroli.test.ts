// Проверка на паролите (ADR-0005): дължина, списък със забранени пароли (цялата парола),
// отказ при липсващ или празен списък, различни пароли за базата и приложението.
// Последните тестове пускат и shell проверката на базата — двете проверки четат един файл и
// трябва да решават еднакво.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { cheteSpisak, slabaParola } from "../src/paroli.js";

const SPISAK = resolve(__dirname, "../../baza/zabraneni-paroli.txt");
const SKRIPT = resolve(__dirname, "../../baza/proveri-paroli.sh");
const zabraneni = cheteSpisak(SPISAK);

// Фалшива входна точка: ако проверката на базата мине, скриптът я изпълнява и тя пише „ТРЪГНА“.
const papka = mkdtempSync(join(tmpdir(), "paroli-"));
writeFileSync(join(papka, "docker-entrypoint.sh"), "#!/bin/sh\necho ТРЪГНА\n");
chmodSync(join(papka, "docker-entrypoint.sh"), 0o755);
afterAll(() => rmSync(papka, { recursive: true, force: true }));

function bazaTragva(env: Record<string, string>): boolean {
  try {
    const izhod = execFileSync("sh", [SKRIPT], {
      env: { PATH: `${papka}${delimiter}${process.env.PATH}`, ZABRANENI_PAROLI: SPISAK, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    }).toString();
    return izhod.includes("ТРЪГНА");
  } catch {
    return false;
  }
}

describe("пароли към базата", () => {
  it("списъкът се чете без коментари и празни редове, с малки букви и поне 16 знака", () => {
    expect(zabraneni).toContain("passwordpassword");
    expect(zabraneni.every((d) => d === d.toLowerCase() && d.length >= 16 && !d.startsWith("#"))).toBe(true);
  });

  it("къса парола се отказва", () => {
    expect(slabaParola("kratka", zabraneni)).toMatch(/по-къса от 16/);
  });

  it("парола от списъка се отказва, без значение от главни и малки букви", () => {
    for (const p of ["PasswordPassword", "ENERGO-OTCHET-PAROLA", "1234567890123456"]) {
      expect(slabaParola(p, zabraneni)).toMatch(/забранени пароли/);
    }
  });

  it("сравнява се цялата парола, не части от нея (NIST SP 800-63B-4)", () => {
    expect(slabaParola("passwordpassword-Zeleno-Kuche-42", zabraneni)).toBeNull();
  });

  it("причината не издава паролата", () => {
    expect(slabaParola("PasswordPassword", zabraneni)).not.toMatch(/password/i);
  });

  it("празен списък е грешка, не „няма забранени“", () => {
    const prazen = join(papka, "prazen.txt");
    writeFileSync(prazen, "# само коментар\n\n");
    expect(() => cheteSpisak(prazen)).toThrow(/празен/);
  });

  it("проверката на базата (shell) решава като тази на услугата", () => {
    const dobra = randomBytes(32).toString("hex");
    const sluchai = ["kratka", "PasswordPassword", "passwordpassword-Zeleno-Kuche-42", randomBytes(32).toString("hex")];
    for (const p of sluchai) {
      expect(bazaTragva({ POSTGRES_PASSWORD: dobra, APP_DB_PASSWORD: p }), `парола с дължина ${p.length}`).toBe(
        slabaParola(p, zabraneni) === null,
      );
    }
  });

  it("базата не тръгва с празен списък или с директория вместо списък", () => {
    const prazen = join(papka, "prazen.txt");
    writeFileSync(prazen, "# само коментар\n");
    const dve = { POSTGRES_PASSWORD: randomBytes(32).toString("hex"), APP_DB_PASSWORD: randomBytes(32).toString("hex") };
    expect(bazaTragva({ ...dve, ZABRANENI_PAROLI: prazen })).toBe(false);
    expect(bazaTragva({ ...dve, ZABRANENI_PAROLI: papka })).toBe(false);
    expect(bazaTragva(dve)).toBe(true);
  });

  it("базата не тръгва с еднакви пароли за суперпотребителя и приложението", () => {
    const edna = randomBytes(32).toString("hex");
    expect(bazaTragva({ POSTGRES_PASSWORD: edna, APP_DB_PASSWORD: edna })).toBe(false);
  });
});
