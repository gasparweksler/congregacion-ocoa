// ============================================================================
//  Separa la lista de "Acomodadores" en dos: Entrada y Auditorio.
//
//  Antes los dos puestos compartían una sola lista de disponibles, guardada
//  con la categoría "ACOMODADORES". Ahora cada casilla tiene la suya
//  ("ACOM_ENTRADA" y "ACOM_AUDITORIO"), para poder apuntar a hermanos
//  distintos en la puerta y dentro del salón.
//
//  Qué hace, por congregación:
//   1. Copia a cada hermano de la lista vieja a LAS DOS listas nuevas. Así
//      nadie desaparece y el reparto sigue saliendo igual que hasta ahora,
//      hasta que se quite a quien no corresponda en cada una.
//   2. Solo entonces borra la fila vieja, y únicamente si ese hermano quedó
//      copiado en las dos. Si algo fallara, no se pierde nada.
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
let borradas = 0;

for (const cong of congregaciones) {
  const viejas = await prisma.responsibilityVolunteer.findMany({
    where: { congregationId: cong.id, category: VIEJA },
    select: { publisherId: true, publisher: { select: { fullName: true } } },
  });
  if (viejas.length === 0) {
    console.log(`${cong.name.padEnd(26)} sin lista vieja que separar`);
    continue;
  }

  const res = await prisma.responsibilityVolunteer.createMany({
    data: NUEVAS.flatMap((category) =>
      viejas.map((v) => ({
        congregationId: cong.id,
        category,
        publisherId: v.publisherId,
      })),
    ),
    skipDuplicates: true,
  });
  copiadas += res.count;

  // Quiénes quedaron ya en las dos listas nuevas: solo esos se borran de la
  // vieja.
  const ahora = await prisma.responsibilityVolunteer.findMany({
    where: { congregationId: cong.id, category: { in: NUEVAS } },
    select: { category: true, publisherId: true },
  });
  const enAmbas = new Set(
    viejas
      .map((v) => v.publisherId)
      .filter((id) =>
        NUEVAS.every((cat) =>
          ahora.some((a) => a.category === cat && a.publisherId === id),
        ),
      ),
  );
  const faltan = viejas.filter((v) => !enAmbas.has(v.publisherId));

  const del = await prisma.responsibilityVolunteer.deleteMany({
    where: {
      congregationId: cong.id,
      category: VIEJA,
      publisherId: { in: [...enAmbas] },
    },
  });
  borradas += del.count;

  console.log(
    `${cong.name.padEnd(26)} ${viejas.length} hermano(s) → entrada y auditorio` +
      ` · ${res.count} fila(s) nuevas · ${del.count} fila(s) viejas retiradas`,
  );
  for (const v of faltan) {
    console.log(`   ⚠ ${v.publisher.fullName}: no quedó en las dos listas, su fila vieja se conserva`);
  }
}

// --- Cómo quedó ------------------------------------------------------------
const quedan = await prisma.responsibilityVolunteer.count({
  where: { category: VIEJA },
});
const porCategoria = await prisma.responsibilityVolunteer.groupBy({
  by: ["category"],
  _count: { _all: true },
});

console.log(`\nCopiadas ${copiadas} · retiradas ${borradas} · quedan ${quedan} fila(s) con la categoría vieja`);
console.log("Disponibles por categoría:");
for (const c of porCategoria.sort((a, b) => a.category.localeCompare(b.category))) {
  console.log(`  ${c.category.padEnd(16)} ${c._count._all}`);
}

await prisma.$disconnect();
