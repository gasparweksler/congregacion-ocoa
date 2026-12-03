// ============================================================================
//  Separa la lista de "Acomodadores" en dos: Entrada y Auditorio.
//
//  Antes los dos puestos compartían una sola lista de disponibles, guardada
//  con la categoría "ACOMODADORES". Ahora cada casilla tiene la suya
//  ("ACOM_ENTRADA" y "ACOM_AUDITORIO"), para poder apuntar a hermanos
//  distintos en la puerta y dentro del salón.
//
//  Qué hace, por congregación:
//   1. Copia la lista vieja a la nueva que esté VACÍA, para no perder a nadie.
//      La que ya tenga hermanos no se toca: si se rehízo a mano, volver a
//      copiar devolvería a quien se quitó a propósito.
//   2. Retira la lista vieja solo cuando las dos nuevas tienen a alguien. Si
//      algo quedara a medias, no se borra nada.
//
//  Se puede ejecutar las veces que haga falta: la segunda no cambia nada.
//    npm run db:acomodadores-separados
// ============================================================================
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const VIEJA = "ACOMODADORES";
const NUEVAS = ["ACOM_ENTRADA", "ACOM_AUDITORIO"];

const congregaciones = await prisma.congregation.findMany({
  select: { id: true, name: true },
  orderBy: { name: "asc" },
});

let copiadas = 0;
let retiradas = 0;

for (const cong of congregaciones) {
  const filas = await prisma.responsibilityVolunteer.findMany({
    where: { congregationId: cong.id, category: { in: [VIEJA, ...NUEVAS] } },
    select: { category: true, publisherId: true },
  });
  const viejas = filas.filter((f) => f.category === VIEJA);
  const cuantos = (cat: string) => filas.filter((f) => f.category === cat).length;

  if (viejas.length === 0 && NUEVAS.every((c) => cuantos(c) === 0)) {
    console.log(`${cong.name.padEnd(26)} sin acomodadores apuntados`);
    continue;
  }

  // 1. Copiar la lista vieja a la nueva que esté vacía.
  const aLlenar = NUEVAS.filter((cat) => cuantos(cat) === 0);
  if (aLlenar.length > 0 && viejas.length > 0) {
    const res = await prisma.responsibilityVolunteer.createMany({
      data: aLlenar.flatMap((category) =>
        viejas.map((v) => ({
          congregationId: cong.id,
          category,
          publisherId: v.publisherId,
        })),
      ),
      skipDuplicates: true,
    });
    copiadas += res.count;
  }

  // 2. Retirar la vieja, ya con las dos nuevas en pie.
  const ahora = await prisma.responsibilityVolunteer.groupBy({
    by: ["category"],
    where: { congregationId: cong.id, category: { in: NUEVAS } },
    _count: { _all: true },
  });
  const listas = NUEVAS.every(
    (cat) => (ahora.find((a) => a.category === cat)?._count._all ?? 0) > 0,
  );
  let quitadas = 0;
  if (listas && viejas.length > 0) {
    const del = await prisma.responsibilityVolunteer.deleteMany({
      where: { congregationId: cong.id, category: VIEJA },
    });
    quitadas = del.count;
    retiradas += del.count;
  }

  const resumen = NUEVAS.map(
    (cat) => `${cat === "ACOM_ENTRADA" ? "entrada" : "auditorio"} ${ahora.find((a) => a.category === cat)?._count._all ?? 0}`,
  ).join(" · ");
  console.log(
    `${cong.name.padEnd(26)} ${resumen}` +
      (aLlenar.length > 0 && viejas.length > 0 ? `  (copiada la lista vieja)` : "") +
      (quitadas > 0 ? `  (retiradas ${quitadas} fila(s) viejas)` : "") +
      (!listas ? `  ⚠ alguna lista quedó vacía: la vieja se conserva` : ""),
  );
}

const quedan = await prisma.responsibilityVolunteer.count({ where: { category: VIEJA } });
console.log(
  `\nCopiadas ${copiadas} · retiradas ${retiradas} · quedan ${quedan} fila(s) con la categoría vieja`,
);

await prisma.$disconnect();
