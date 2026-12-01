// ============================================================================
//  Crear las reuniones de entre semana a partir del programa de un mes.
//
//  Es el ÚNICO sitio donde se crean: lo usan los dos caminos, el Excel de
//  Vida y Ministerio y el PDF de la Guía de actividades. Así los dos dejan
//  exactamente la misma estructura (mismas casillas, mismo orden, mismos
//  títulos) y respetan las mismas reglas:
//
//   · Una reunión que ya existe NO se toca: ni sus nombres ni sus
//     asignaciones. Como mucho se le completan los datos del programa impreso
//     (lectura semanal y canciones) que estuvieran vacíos.
//   · Las casillas que quedarían vacías no se crean… salvo las fijas (el
//     presidente, las dos oraciones y el lector del Estudio Bíblico), que van
//     siempre aunque el programa no las traiga: ver SLOTS_SIEMPRE.
//   · Si dos personas crean la misma semana a la vez, gana la primera y la
//     segunda se cuenta como omitida, no revienta.
//
//  No es un "use server": aquí dentro no hay acciones que pueda llamar el
//  navegador, solo una función que usan las acciones ya autenticadas.
// ============================================================================

import { prisma } from "@/lib/prisma";
import {
  slotsForDay,
  MEETING_DAYS,
  CONFIRM_STATUS,
  sectionAllowsSecondary,
} from "@/lib/constants";
import { isUniqueViolation } from "@/server/actions-shared";
import { buildSlotData, programFieldsToFill, type Week } from "@/lib/vymc-parser";

function newToken(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

/**
 * Casillas que se crean SIEMPRE, aunque el programa importado no las traiga y
 * aunque todavía no tengan a nadie.
 *
 * No son asignaciones opcionales: están en todas las reuniones de entre
 * semana, y si la casilla no existe no hay dónde escribir al hermano.
 *
 *  · El PRESIDENTE dirige la reunión y las dos ORACIONES la abren y la
 *    cierran. Sin la casilla de la oración final, el programa impreso salía
 *    hasta sin "Canción final y oración".
 *  · El LECTOR DEL ESTUDIO BÍBLICO no viene en la Guía de actividades (el PDF
 *    solo nombra la parte, no quién lee), pero lo hay todas las semanas.
 *
 * El orden es el de JUEVES_SLOTS: el presidente abre, y el lector va justo
 * antes de la oración final.
 */
export const SLOTS_SIEMPRE = [
  "j_presidente",
  "j_oracion_inicio",
  "j_vc_lector",
  "j_oracion_final",
];

export type ResumenCreacion = {
  creadas: number;
  omitidas: number;
  completadas: number;
  /** Reuniones que ya existían y a las que se les repuso alguna casilla fija. */
  conCasillasFijas: number;
};

export async function crearReunionesDesdeSemanas(
  weeks: Week[],
  quien: { userId: string | null; userName: string | null; congregationId: string },
): Promise<ResumenCreacion> {
  const { userId, userName, congregationId: cong } = quien;
  const juevesSlots = slotsForDay(MEETING_DAYS.JUEVES);
  const resumen: ResumenCreacion = {
    creadas: 0,
    omitidas: 0,
    completadas: 0,
    conCasillasFijas: 0,
  };

  for (const w of weeks) {
    const existing = await prisma.meeting.findFirst({
      where: { congregationId: cong, day: MEETING_DAYS.JUEVES, date: w.date },
      include: { assignments: { select: { slotKey: true, order: true, label: true } } },
    });

    if (existing) {
      // La reunión ya está: NO se tocan sus asignaciones ni sus nombres. Solo
      // se rellenan los datos del programa impreso (lectura semanal y
      // canciones) que todavía estén vacíos, nunca los que ya tengan valor.
      const faltantes = programFieldsToFill(existing, w);
      if (Object.keys(faltantes).length > 0) {
        await prisma.meeting.update({ where: { id: existing.id }, data: faltantes });
        resumen.completadas++;
      }
      // Y se reponen las casillas fijas que le falten: vacías, sin tocar nada más.
      if (await ponerCasillasFijasQueFalten(existing)) resumen.conCasillasFijas++;
      resumen.omitidas++;
      continue;
    }

    const data = buildSlotData(w);
    const assignments = juevesSlots
      .map((s, i) => {
        const d = data[s.key] ?? {};
        const primaryName = d.p || null;
        // "Nuestra Vida Cristiana" nunca crea Auxiliar. En el resto, si el
        // programa trae Auxiliar se respeta aunque la casilla por defecto sea
        // de un solo hermano (así no se pierde ningún nombre).
        const sectionOk = sectionAllowsSecondary(s.section);
        const secondaryName = sectionOk ? d.s || null : null;
        const allowsSecondary = sectionOk && (s.allowTwo || !!secondaryName);
        // Las casillas que quedarían vacías no se crean; las fijas sí.
        if (
          !d.label &&
          !primaryName &&
          !secondaryName &&
          !SLOTS_SIEMPRE.includes(s.key)
        ) {
          return null;
        }
        return {
          slotKey: s.key,
          section: s.section,
          label: d.label ?? s.label,
          order: i,
          allowTwo: allowsSecondary,
          equalPair: !!s.equalPair,
          primaryName,
          primaryToken: primaryName ? newToken() : null,
          primaryStatus: CONFIRM_STATUS.PENDIENTE,
          secondaryName,
          secondaryToken: secondaryName ? newToken() : null,
          secondaryStatus: CONFIRM_STATUS.PENDIENTE,
        };
      })
      .filter((a): a is NonNullable<typeof a> => a !== null);

    // Partes que no caben en las casillas fijas: el número de asignaciones de
    // "Seamos Mejores Maestros" y "Nuestra Vida Cristiana" cambia cada semana,
    // así que las que sobran se añaden como casillas nuevas en vez de perderse.
    const extras = Object.entries(data)
      .filter(([, d]) => d.extra)
      .map(([key, d], i) => {
        const sectionOk = sectionAllowsSecondary(d.extra!.section);
        const secondaryName = sectionOk ? d.s || null : null;
        const primaryName = d.p || null;
        return {
          slotKey: key,
          section: d.extra!.section,
          label: d.label ?? "Asignación",
          // Después de las fijas, conservando el orden del programa.
          order: juevesSlots.length + i,
          allowTwo: sectionOk && (d.extra!.allowTwo || !!secondaryName),
          equalPair: false,
          primaryName,
          primaryToken: primaryName ? newToken() : null,
          primaryStatus: CONFIRM_STATUS.PENDIENTE,
          secondaryName,
          secondaryToken: secondaryName ? newToken() : null,
          secondaryStatus: CONFIRM_STATUS.PENDIENTE,
        };
      });
    assignments.push(...extras);

    try {
      await prisma.meeting.create({
        data: {
          date: w.date,
          day: MEETING_DAYS.JUEVES,
          congregationId: cong,
          weekLabel: w.label,
          // Datos del programa impreso (no son asignaciones de nadie).
          weeklyReading: w.reading || null,
          songStart: w.songStart || null,
          songMiddle: w.songMiddle || null,
          songEnd: w.songEnd || null,
          createdById: userId,
          confirmadorName: userName ?? null,
          assignments: { create: assignments },
        },
      });
      resumen.creadas++;
    } catch (error) {
      // Otra persona la creó mientras se importaba: se cuenta como omitida.
      if (isUniqueViolation(error)) {
        resumen.omitidas++;
        continue;
      }
      throw error;
    }
  }

  return resumen;
}

/**
 * Para comparar títulos escritos a mano: sin tildes, sin artículos y en
 * minúsculas, así "Lector Estudio Bíblico" y "Lector del Estudio Bíblico" son
 * el mismo título.
 */
function claveDeTitulo(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(de|del|la|el|los|las)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Dónde entra una casilla fija que falta: justo detrás de la última que la
 * precede en el programa o, si no hay ninguna delante, en el puesto de la
 * primera que va detrás. Así cae en su sitio sin mover el orden de lo demás.
 */
function ordenDeInsercion(
  canon: string[],
  actuales: { slotKey: string; order: number }[],
  key: string,
): number {
  const puesto = canon.indexOf(key);
  const conocidas = actuales
    .map((a) => ({ order: a.order, pos: canon.indexOf(a.slotKey) }))
    .filter((a) => a.pos >= 0);
  const delante = conocidas.filter((a) => a.pos < puesto);
  if (delante.length > 0) return Math.max(...delante.map((a) => a.order)) + 1;
  const detras = conocidas.filter((a) => a.pos > puesto);
  if (detras.length > 0) {
    const primera = Math.min(...detras.map((a) => a.order));
    // Si el puesto de delante está libre, se mete ahí y no se mueve nadie.
    const hueco = primera - 1;
    return hueco >= 0 && !actuales.some((a) => a.order === hueco) ? hueco : primera;
  }
  // Ninguna casilla del programa: solo queda mirar si abre o cierra.
  if (actuales.length === 0) return 0;
  const ordenes = actuales.map((a) => a.order);
  return puesto === 0 ? Math.min(...ordenes) : Math.max(...ordenes) + 1;
}

/**
 * Repone en una reunión que ya existe las casillas fijas que le falten,
 * vacías.
 *
 * No duplica ni toca ningún nombre: solo crea la que no está, y tampoco esa
 * si el título ya está escrito en otra casilla (alguien que puso "Presidente
 * de la reunión" a mano en la de al lado no se encuentra con dos).
 */
export async function ponerCasillasFijasQueFalten(meeting: {
  id: string;
  assignments: { slotKey: string; order: number; label: string }[];
}): Promise<boolean> {
  const juevesSlots = slotsForDay(MEETING_DAYS.JUEVES);
  const canon = juevesSlots.map((s) => s.key);
  // Las responsabilidades mensuales van en 100 y pico: se dejan fuera para
  // que la oración final no acabe detrás de ellas.
  const actuales = meeting.assignments
    .filter((a) => a.order < 100)
    .map((a) => ({ slotKey: a.slotKey, order: a.order, label: a.label }));
  const titulos = new Set(actuales.map((a) => claveDeTitulo(a.label)));

  let puestas = 0;
  for (const key of SLOTS_SIEMPRE) {
    if (actuales.some((a) => a.slotKey === key)) continue;
    const slot = juevesSlots.find((s) => s.key === key)!;
    if (titulos.has(claveDeTitulo(slot.label))) continue;

    const destino = ordenDeInsercion(canon, actuales, key);
    // Si ese puesto está ocupado se hace sitio: lo que estaba ahí y lo de
    // detrás corren uno. Si está libre no se mueve nada.
    if (actuales.some((a) => a.order === destino)) {
      await prisma.meetingAssignment.updateMany({
        where: { meetingId: meeting.id, order: { gte: destino, lt: 100 } },
        data: { order: { increment: 1 } },
      });
      for (const a of actuales) if (a.order >= destino) a.order++;
    }

    await prisma.meetingAssignment.create({
      data: {
        meetingId: meeting.id,
        slotKey: slot.key,
        section: slot.section,
        label: slot.label,
        order: destino,
        allowTwo: slot.allowTwo && sectionAllowsSecondary(slot.section),
        equalPair: !!slot.equalPair,
        primaryStatus: CONFIRM_STATUS.PENDIENTE,
      },
    });
    actuales.push({ slotKey: slot.key, order: destino, label: slot.label });
    titulos.add(claveDeTitulo(slot.label));
    puestas++;
  }
  return puestas > 0;
}
