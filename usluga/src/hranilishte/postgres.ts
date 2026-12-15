import pg from "pg";
import type { Konsumaciya, Pokazanie, Proizhod, Signal, VidSignal } from "../dogovor.js";
import type { Hranilishte, Zdrave } from "./tip.js";

// bigint от PostgreSQL идва като низ; стойностите ни са под 2^53, затова ги превръщаме в число.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));

const UNIKALNOST_NARUSHENA = "23505";

/** Пул от връзки или една връзка в транзакция — заявките се пишат еднакво и за двете. */
type Izpalnitel = Pick<pg.Pool, "query"> | Pick<pg.PoolClient, "query">;

export class HranilishtePostgres implements Hranilishte {
  private readonly pool: pg.Pool | null;
  private readonly db: Izpalnitel;

  /** Низ за връзка — нов пул; готова връзка — работа вътре в транзакция. */
  constructor(izvor: string | Izpalnitel) {
    if (typeof izvor === "string") {
      this.pool = new pg.Pool({ connectionString: izvor, max: 10 });
      // Прекъсната свободна връзка (рестарт на базата) излъчва „error“ на пула. Без обработчик
      // това спира целия процес; с него пулът просто отваря нова връзка при следващата заявка.
      // Съобщението не съдържа адреса, затова и паролата.
      this.pool.on("error", (e) => console.error(`Изгубена връзка с базата: ${e.message}`));
      this.db = this.pool;
    } else {
      this.pool = null;
      this.db = izvor;
    }
  }

  async posledovatelno<T>(elektromerId: string, rabota: (h: Hranilishte) => Promise<T>): Promise<T> {
    if (!this.pool) throw new Error("Вложените транзакции не се поддържат.");
    const vrazka = await this.pool.connect();
    try {
      await vrazka.query("BEGIN");
      // Заключване за този електромер до края на транзакцията. Другите електромери не чакат.
      await vrazka.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [elektromerId]);
      const rezultat = await rabota(new HranilishtePostgres(vrazka));
      await vrazka.query("COMMIT");
      return rezultat;
    } catch (e) {
      await vrazka.query("ROLLBACK");
      throw e;
    } finally {
      vrazka.release();
    }
  }

  async posledno(elektromerId: string): Promise<Pokazanie | null> {
    const r = await this.db.query(
      `SELECT elektromer_id, vreme, energiya_wh FROM pokazaniya
        WHERE elektromer_id = $1 ORDER BY vreme DESC LIMIT 1`,
      [elektromerId],
    );
    const red = r.rows[0];
    return red
      ? { elektromerId: red.elektromer_id, vreme: red.vreme.toISOString(), energiyaWh: red.energiya_wh }
      : null;
  }

  async zapishi(p: Pokazanie, proizhod: Proizhod): Promise<"zapisano" | "dublikat"> {
    // ON CONFLICT вместо прихващане на грешка: грешка би провалила цялата транзакция.
    const r = await this.db.query(
      `INSERT INTO pokazaniya (elektromer_id, vreme, energiya_wh, adres, zayavka, udostoverenie)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (elektromer_id, vreme) DO NOTHING`,
      [p.elektromerId, p.vreme, p.energiyaWh, proizhod.adres, proizhod.zayavka, proizhod.udostoverenie],
    );
    return r.rowCount === 1 ? "zapisano" : "dublikat";
  }

  async proizhodNa(elektromerId: string, vreme: string): Promise<Proizhod | null> {
    const r = await this.db.query(
      `SELECT adres, zayavka, udostoverenie FROM pokazaniya WHERE elektromer_id = $1 AND vreme = $2`,
      [elektromerId, vreme],
    );
    return r.rows[0] ?? null;
  }

  async konsumaciya(elektromerId: string, ot: Date, doMoment: Date): Promise<Konsumaciya> {
    // Натрупаният регистър само расте, затова консумацията е разликата между
    // най-голямото и най-малкото показание в интервала.
    const r = await this.db.query(
      `SELECT COALESCE(MAX(energiya_wh) - MIN(energiya_wh), 0) AS wh, COUNT(*)::int AS broi
         FROM pokazaniya
        WHERE elektromer_id = $1 AND vreme BETWEEN $2 AND $3`,
      [elektromerId, ot, doMoment],
    );
    const red = r.rows[0];
    return {
      elektromerId,
      ot: ot.toISOString(),
      do: doMoment.toISOString(),
      energiyaWh: red.wh,
      broiPokazaniya: red.broi,
    };
  }

  async elektromeri(): Promise<string[]> {
    const r = await this.db.query(
      `SELECT DISTINCT elektromer_id FROM pokazaniya ORDER BY elektromer_id`,
    );
    return r.rows.map((red) => red.elektromer_id as string);
  }

  async zapishiSignal(s: Signal): Promise<void> {
    await this.db.query(
      `INSERT INTO signali (elektromer_id, vreme, vid, opisanie) VALUES ($1, $2, $3, $4)`,
      [s.elektromerId, s.vreme, s.vid, s.opisanie],
    );
  }

  async signali(limit: number): Promise<Signal[]> {
    const r = await this.db.query(
      `SELECT elektromer_id, vreme, vid, opisanie FROM signali ORDER BY id DESC LIMIT $1`,
      [limit],
    );
    return r.rows.map((red) => ({
      elektromerId: red.elektromer_id,
      vreme: red.vreme.toISOString(),
      vid: red.vid as VidSignal,
      opisanie: red.opisanie,
    }));
  }

  async zdrave(): Promise<Zdrave> {
    try {
      await this.db.query("SELECT 1");
      return { ok: true };
    } catch (e) {
      const prichina = prichinaZaOtkaz(e);
      return prichina === "drugo" ? { ok: false, prichina, kod: kodNa(e) } : { ok: false, prichina };
    }
  }

  async zatvori(): Promise<void> {
    await this.pool?.end();
  }
}

const kodNa = (e: unknown): string | undefined =>
  typeof e === "object" && e !== null && typeof (e as { code?: unknown }).code === "string"
    ? (e as { code: string }).code
    : undefined;

/**
 * Защо връзката с базата не стана (задача #9 от спринт 1). Гледа само кода на грешката —
 * никога съобщението, в което може да има адрес. 28P01 и 28000 са кодовете на PostgreSQL за
 * отказана парола и отказан достъп; останалите са мрежови грешки на Node.
 */
export function prichinaZaOtkaz(e: unknown): "udostoveryavane" | "nedostapna" | "drugo" {
  const kod = kodNa(e);
  if (kod === "28P01" || kod === "28000") return "udostoveryavane";
  if (kod && ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "ECONNRESET", "EHOSTUNREACH"].includes(kod)) {
    return "nedostapna";
  }
  return "drugo";
}
