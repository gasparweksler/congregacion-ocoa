// ============================================================================
//  Repone en las reuniones de entre semana YA CREADAS las casillas fijas que
//  les falten: "Presidente de la reunión", las dos oraciones y "Lector del
//  Estudio Bíblico".
//
//  La Guía de actividades (el PDF) no nombra ni al presidente ni al lector, así
//  que las reuniones creadas desde ella se quedaban sin esas dos casillas y no
//  había dónde escribir al hermano. De ahora en adelante se crean solas; este
//  script arregla las que ya estaban.
//
//  Qué NO hace:
//   · No toca ningún nombre, ni ninguna confirmación, ni ninguna otra casilla.
//     Las nuevas nacen vacías.
//   · No duplica: si el título ya está escrito en otra casilla (alguien puso
//     "Presidente de la reunión" a mano en la de al lado), la deja como está y
//     la nombra al final para que la revises.
//   · No toca las reuniones de fin de semana.
//
//  Idempotente: se puede ejecutar las veces que haga falta.
//    npm run db:casillas-fijas
// ============================================================================
import { prisma } from "../src/lib/prisma.js";
import {
  SLOTS_SIEMPRE,
  ponerCasillasFijasQueFalten,
} from "../src/lib/crear-reuniones.js";
import { MEETING_DAYS } from "../src/lib/constants.js";

const congregaciones = await prisma.congregation.findMany({
  orderBy: { name: "asc" },
  select: { id: true, name: true },
});

let total = 0;
const pendientes: string[] = [];

for (const c of congregaciones) {
  const reuniones = await prisma.meeting.findMany({
    where: { congregationId: c.id, day: MEETING_DAYS.JUEVES },
    orderBy: { date: "asc" },
    select: {
      id: true,
      date: true,
      weekLabel: true,
      assignments: { select: { slotKey: true, order: true, label: true } },
    },
  });

  let tocadas = 0;
  for (const m of reuniones) {
    if (await ponerCasillasFijasQueFalten(m)) tocadas++;
    // ¿Alguna se quedó sin su casilla porque el título ya estaba a mano?
    const ahora = await prisma.meetingAssignment.findMany({
      where: { meetingId: m.id },
      select: { slotKey: true },
    });
    const faltan = SLOTS_SIEMPRE.filter(
      (k) => !ahora.some((a) => a.slotKey === k),
    );
    if (faltan.length > 0) {
      const cuando = m.weekLabel ?? m.date.toISOString().slice(0, 10);
      pendientes.push(`${c.name} · ${cuando} · ${faltan.join(", ")}`);
    }
  }
  total += tocadas;
  console.log(
    `  ${c.name.padEnd(26)} ${String(reuniones.length).padStart(4)} reunión(es) · ${tocadas} arreglada(s)`,
  );
}

console.log(`\n${total} reunión(es) con casillas repuestas.`);

if (pendientes.length > 0) {
  console.log(
    `\nEstas ${pendientes.length} se dejaron como estaban: el título ya figura en otra casilla, así que repetirlo sobraba. Revísalas cuando puedas:`,
  );
  for (const p of pendientes) console.log(`  ${p}`);
}

// Comprobación final: ninguna reunión queda con una casilla duplicada.
const repes = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
  `SELECT COUNT(*)::bigint AS n FROM (
     SELECT "meetingId", "slotKey" FROM "MeetingAssignment"
     GROUP BY "meetingId", "slotKey" HAVING COUNT(*) > 1
   ) t`,
);
console.log(`\nCasillas repetidas en la base: ${Number(repes[0]?.n ?? 0)}`);

await prisma.$disconnect();
