import { sazdaiPrilozhenie } from "./app.js";
import { HranilishtePostgres } from "./hranilishte/postgres.js";
import { cheteSpisak, slabaParola } from "./paroli.js";

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error("Липсва DATABASE_URL.");
  process.exit(1);
}
// Безопасно поведение при отказ (E1, ADR-0005): без силна парола към базата услугата не тръгва.
// Списъкът е същият файл, който чете проверката на базата; без него също не тръгваме.
const SPISAK = process.env.ZABRANENI_PAROLI ?? "/app/zabraneni-paroli.txt";
let zabraneni: string[];
try {
  zabraneni = cheteSpisak(SPISAK);
} catch {
  console.error(`Услугата не тръгва: липсва списъкът със забранени пароли (${SPISAK}).`);
  process.exit(1);
}
// Адресът се разчита без да се отпечатва: при грешка Node показва целия адрес, а в него е
// паролата (находка 1 от прегледа на Codex, 2026-12-13). Парола в параметрите (?password=)
// се отказва: клиентът на PostgreSQL предпочита нея пред тази в адреса и проверката би
// гледала друга парола (находка 4).
let adres: URL;
try {
  adres = new URL(DATABASE_URL);
} catch {
  console.error("Услугата не тръгва: DATABASE_URL не е валиден адрес (паролата не се показва).");
  process.exit(1);
}
if (adres.searchParams.has("password")) {
  console.error("Услугата не тръгва: паролата трябва да е в DATABASE_URL, не в параметъра ?password=.");
  process.exit(1);
}
const prichina = slabaParola(decodeURIComponent(adres.password), zabraneni);
if (prichina) {
  console.error(`Услугата не тръгва: паролата към базата ${prichina}.`);
  process.exit(1);
}
const PORT = Number(process.env.PORT ?? 3000);

const hranilishte = new HranilishtePostgres(DATABASE_URL);
const app = await sazdaiPrilozhenie({
  hranilishte,
  kluchTaina: process.env.KLUCH_TAINA ?? "",
  logger: true,
}).catch((e: Error) => {
  console.error(`Услугата не тръгва: ${e.message}`);
  process.exit(1);
});

// Спокойно спиране: Docker изпраща SIGTERM при `docker compose down`.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    app.log.info({ signal }, "спиране");
    await app.close();
    await hranilishte.zatvori();
    process.exit(0);
  });
}

await app.listen({ host: "0.0.0.0", port: PORT });
