import type { FastifyInstance } from "fastify";
import type { Pokazanie } from "../dogovor.js";
import type { Hranilishte } from "../hranilishte/tip.js";
import { proveriPokazanie } from "./pravila.js";
import type { ModulSignali } from "./signali.js";
import { proveriKluch } from "../udostoveryavane.js";

type Izhod = { kod: 201 | 409 | 422; tialo: { status: string } | { greshka: string } };

/** Модул „приемане“: проверява показанието и го добавя в дневника. */
export async function marshrutiPriemane(
  app: FastifyInstance,
  hranilishte: Hranilishte,
  signali: ModulSignali,
  chasovnik: () => Date,
  kluchTaina: string,
) {
  app.post<{ Body: Pokazanie }>(
    "/api/pokazaniya",
    {
      schema: {
        summary: "Приема едно показание от електромер",
        body: { $ref: "Pokazanie#" },
        response: {
          201: {
            type: "object",
            properties: { status: { type: "string" } },
          },
          401: { $ref: "Greshka#" },
          409: { $ref: "Greshka#" },
          422: { $ref: "Greshka#" },
        },
      },
    },
    async (req, reply) => {
      // Пълно посредничество (ADR-0004): всяко показание минава през проверка на ключа,
      // преди да се прочете или запише каквото и да е.
      if (!proveriKluch(kluchTaina, req.body.elektromerId, req.headers.authorization)) {
        req.log.warn({ elektromerId: req.body.elektromerId }, "отказано: липсващ или грешен ключ");
        return reply.code(401).send({ greshka: "Липсващ или грешен ключ на електромера." });
      }

      // Схемата (format: date-time) пропуска някои низове, които Date не разбира — например
      // „+02“ без минути или секунда 60. Те се отказват с 400, а не с 500 (находка 9).
      if (Number.isNaN(Date.parse(req.body.vreme))) {
        return reply.code(400).send({ greshka: "Времето на показанието не може да бъде разчетено." });
      }

      // Времето се свежда до милисекунди: толкова различава JavaScript. Иначе база с
      // микросекунди би видяла два различни момента там, където правилата виждат един.
      const novo: Pokazanie = { ...req.body, vreme: new Date(req.body.vreme).toISOString() };

      // Четенето на предишното, проверката и записът са едно цяло за този електромер.
      const izhod = await hranilishte.posledovatelno<Izhod>(novo.elektromerId, async (tx) => {
        const predishno = await tx.posledno(novo.elektromerId);
        const reshenie = proveriPokazanie(novo, predishno, chasovnik());

        if (reshenie.vid === "otkazhi") {
          if (reshenie.signal) await signali.vdigni(reshenie.signal, tx);
          return { kod: 422, tialo: { greshka: reshenie.prichina } };
        }

        // Произходът (R1) се записва в същия ред: ключът вече е проверен, така че номерът на
        // електромера е удостоверен, а адресът и заявката свързват реда с лога.
        const rezultat = await tx.zapishi(novo, {
          adres: req.ip,
          zayavka: req.id,
          udostoverenie: "hmac-sha256",
        });
        if (rezultat === "dublikat") {
          return { kod: 409, tialo: { greshka: "Показание за този момент вече е записано." } };
        }
        // Сигналът за скок се записва само ако самото показание е записано.
        if (reshenie.signal) await signali.vdigni(reshenie.signal, tx);
        return { kod: 201, tialo: { status: "zapisano" } };
      });

      if (izhod.kod === 422) {
        req.log.warn({ elektromerId: novo.elektromerId, izhod: izhod.tialo }, "отказано показание");
      }
      return reply.code(izhod.kod).send(izhod.tialo);
    },
  );
}
