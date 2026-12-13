// Проверка на паролите (ADR-0005): дължина и списък със забранени думи.
// Последният тест пуска и shell проверката на базата със същите пароли — двете проверки
// четат един файл и трябва да решават еднакво.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { cheteSpisak, slabaParola } from "../src/paroli.js";

const SPISAK = resolve(__dirname, "../../baza/zabraneni-paroli.txt");
const zabraneni = cheteSpisak(SPISAK);

describe("пароли към базата", () => {
  it("списъкът се чете без коментари и празни редове, с малки букви", () => {
    expect(zabraneni).toContain("smeni_me");
    expect(zabraneni.every((d) => d === d.toLowerCase() && d.length >= 6 && !d.startsWith("#"))).toBe(true);
  });

  it("къса парола се отказва", () => {
    expect(slabaParola("kratka", zabraneni)).toMatch(/по-къса от 16/);
  });

  it("дълга парола със забранена дума се отказва, без значение от главни и малки букви", () => {
    for (const p of ["SMENI_ME_SMENI_ME_1", "Energo-Otchet-dalga-parola-2026", "MyPassword-is-very-long"]) {
      expect(slabaParola(p, zabraneni)).toMatch(/забранени пароли/);
    }
  });

  it("причината не издава паролата, нито думата", () => {
    const prichina = slabaParola("Energo-Otchet-dalga-parola-2026", zabraneni)!;
    expect(prichina).not.toMatch(/energo|otchet|parola/i);
  });

  it("случайни пароли като в конвейера (openssl rand -hex 32) минават — 1000 опита", () => {
    for (let i = 0; i < 1000; i++) {
      expect(slabaParola(randomBytes(32).toString("hex"), zabraneni)).toBeNull();
    }
  });

  it("проверката на базата (shell) решава като тази на услугата", () => {
    // Фалшива входна точка: ако проверката мине, скриптът я изпълнява и тя отпечатва „ТРЪГНА“.
    const papka = mkdtempSync(join(tmpdir(), "paroli-"));
    writeFileSync(join(papka, "docker-entrypoint.sh"), "#!/bin/sh\necho ТРЪГНА\n");
    chmodSync(join(papka, "docker-entrypoint.sh"), 0o755);
    const skript = resolve(__dirname, "../../baza/proveri-paroli.sh");
    const dobra = randomBytes(32).toString("hex");
    const sluchai = ["kratka", "SMENI_ME_SMENI_ME_1", "Energo-Otchet-dalga-parola-2026", dobra];
    for (const p of sluchai) {
      let tragna: boolean;
      try {
        const izhod = execFileSync("sh", [skript], {
          env: { PATH: `${papka}:${process.env.PATH}`, ZABRANENI_PAROLI: SPISAK, POSTGRES_PASSWORD: dobra, APP_DB_PASSWORD: p },
          stdio: ["ignore", "pipe", "pipe"],
        }).toString();
        tragna = izhod.includes("ТРЪГНА");
      } catch {
        tragna = false;
      }
      expect(tragna, `парола с дължина ${p.length}`).toBe(slabaParola(p, zabraneni) === null);
    }
  });
});
