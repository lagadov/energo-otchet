import { randomUUID } from "node:crypto";
import swagger from "@fastify/swagger";
import Fastify, { type FastifyServerOptions } from "fastify";
import { shemaGreshka, shemaKonsumaciya, shemaPokazanie, shemaSignal } from "./dogovor.js";
import type { Hranilishte } from "./hranilishte/tip.js";
import { marshrutiOtcheti } from "./moduli/otcheti.js";
import { marshrutiPriemane } from "./moduli/priemane.js";
import { marshrutiSignali, sazdaiSignali } from "./moduli/signali.js";
import { MIN_DALZHINA_TAINA } from "./udostoveryavane.js";

export interface Nastroiki {
  hranilishte: Hranilishte;
  /** Обща тайна, от която се извеждат ключовете на електромерите (ADR-0004). */
  kluchTaina: string;
  chasovnik?: () => Date;
  logger?: FastifyServerOptions["logger"];
}

/** Сглобява приложението. Хранилището се подава отвън — така тестовете ползват това в паметта. */
export async function sazdaiPrilozhenie({
  hranilishte,
  kluchTaina,
  chasovnik = () => new Date(),
  logger = false,
}: Nastroiki) {
  // Безопасно поведение при отказ: без достатъчно дълга тайна услугата не тръгва,
  // вместо да приема показания без проверка.
  if (!kluchTaina || kluchTaina.length < MIN_DALZHINA_TAINA) {
    throw new Error(`Тайната за ключовете на електромерите липсва или е по-къса от ${MIN_DALZHINA_TAINA} знака.`);
  }
  const app = Fastify({
    logger,
    // Номерът на заявката отива и в базата като част от произхода (R1). По подразбиране
    // Fastify брои req-1, req-2… отначало при всяко пускане — такъв номер не е уникален.
    genReqId: () => randomUUID(),
    // По подразбиране Fastify тихо поправя входа: изрязва непознатите полета и превръща
    // типовете (null → 0, "5" → 5). Договорът е строг: такъв вход се отказва с 400.
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
  });

  for (const shema of [shemaPokazanie, shemaSignal, shemaKonsumaciya, shemaGreshka]) {
    app.addSchema(shema);
  }

  await app.register(swagger, {
    openapi: {
      info: { title: "Енерго-отчет API", version: "0.1.0" },
    },
  });

  // Грешките при валидиране излизат в същата форма като останалите: { greshka }.
  app.setErrorHandler((err: { validation?: unknown; message: string; statusCode?: number }, req, reply) => {
    if (err.validation) return reply.code(400).send({ greshka: err.message });
    req.log.error(err);
    return reply.code(err.statusCode ?? 500).send({ greshka: "Вътрешна грешка." });
  });

  const signali = sazdaiSignali(hranilishte);
  await marshrutiPriemane(app, hranilishte, signali, chasovnik, kluchTaina);
  await marshrutiOtcheti(app, hranilishte);
  await marshrutiSignali(app, hranilishte);

  app.get("/health", { schema: { hide: true } }, async (_req, reply) => {
    const ok = await hranilishte.zdrave();
    return reply.code(ok ? 200 : 503).send({ status: ok ? "ok" : "bazata ne otgovarya" });
  });

  app.get("/openapi.json", { schema: { hide: true } }, async () => app.swagger());

  return app;
}
