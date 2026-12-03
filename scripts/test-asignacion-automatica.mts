// ============================================================================
//  Reparto automático de responsabilidades: los escenarios que importan.
//
//   1. Caso normal: se cubre todo, sin conflictos y repartido.
//   2. Nadie hace dos cosas en la misma reunión (regla que no se incumple).
//   3. Quien ya tiene una PARTE no recibe responsabilidad... salvo que no haya
//      más remedio, y entonces se informa del conflicto con su parte.
//   4. Sin nadie registrado, el puesto queda sin cubrir y se dice por qué.
//   5. Disponibilidad escasa: se cubre lo que se puede y se informa del resto.
//   6. Quien está en varias categorías: su carga suma todas.
//   7. Se respeta la carga previa del mes.
//   8. El azar varía el reparto, pero con la misma semilla sale igual.
//   9. Quien conduce la Atalaya no recibe nada en el fin de semana.
//  10. Turnos espaciados: a nadie le tocan dos reuniones seguidas si hay con
//      quién turnarse, ni siquiera al cambiar de mes.
//  11. Entrada y Auditorio se reparten cada una con su propia lista.
//  12. La misma responsabilidad: dos veces al mes como mucho, y nunca en dos
//      reuniones seguidas.
//
//  No toca la base de datos.
//    npx tsx scripts/test-asignacion-automatica.mts
// ============================================================================
import {
  autoAssign,
  makeRandom,
  type Candidate,
  type MeetingContext,
  type Position,
} from "../src/lib/resp-auto-assign.js";

let fallos = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`  ${ok ? "OK  " : "FALLA "}${msg}`);
  if (!ok) fallos++;
};

const FECHAS = ["2026-11-05", "2026-11-12", "2026-11-19", "2026-11-26"];

/** Entrada y auditorio son dos listas: estos hermanos están en las dos. */
const ACOM = ["ACOM_ENTRADA", "ACOM_AUDITORIO"];

/** Las 6 casillas de publicador de una fecha. */
function posiciones(fechas: string[]): Position[] {
  const slots: [string, string, string][] = [
    ["r_acom_entrada", "Acomodador de Entrada", "ACOM_ENTRADA"],
    ["r_acom_auditorio", "Acomodador de Auditorio", "ACOM_AUDITORIO"],
    ["r_microfono", "Pasa Micrófono 1", "MICROFONO"],
    ["r_microfono_2", "Pasa Micrófono 2", "MICROFONO"],
    ["r_acom_plataforma", "Acomodador de Plataforma", "PLATAFORMA"],
    ["r_audio", "Audio", "AUDIO"],
    ["r_video", "Video", "VIDEO"],
  ];
  return fechas.flatMap((dateISO) =>
    slots.map(([slotKey, slotLabel, category]) => ({
      dateISO,
      day: "JUEVES" as const,
      slotKey,
      slotLabel,
      category,
    })),
  );
}

function reuniones(
  fechas: string[],
  partes: Record<string, Record<string, string>> = {},
): MeetingContext[] {
  return fechas.map((dateISO) => {
    const p = partes[dateISO] ?? {};
    return {
      dateISO,
      label: dateISO,
      partNames: Object.keys(p),
      respNames: [],
      partLabelByName: Object.fromEntries(
        Object.entries(p).map(([n, etiqueta]) => [
          n.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim(),
          etiqueta,
        ]),
      ),
    };
  });
}

function hermano(
  name: string,
  categories: string[],
  loadBefore = 0,
): Candidate {
  return { publisherId: name.toLowerCase().replace(/\s+/g, "-"), name, categories, loadBefore };
}

// --- 1. Caso normal -------------------------------------------------------
console.log("1. Caso normal: gente de sobra");
{
  const cands = [
    ...["Ana", "Beto", "Caro", "Dani", "Eva", "Fito"].map((n) => hermano(n, ACOM)),
    ...["Gabi", "Hugo", "Iván", "Juli"].map((n) => hermano(n, ["MICROFONO"])),
    ...["Keti", "Luis"].map((n) => hermano(n, ["PLATAFORMA"])),
    ...["Mara", "Nico"].map((n) => hermano(n, ["AUDIO"])),
    ...["Olga", "Pepe"].map((n) => hermano(n, ["VIDEO"])),
  ];
  const r = autoAssign(posiciones(FECHAS), reuniones(FECHAS), cands, makeRandom(7));
  check(r.uncovered.length === 0, `no queda nada sin cubrir (${r.uncovered.length})`);
  check(r.proposals.length === 28, `se cubren las 28 casillas (${r.proposals.length})`);
  check(r.proposals.every((p) => !p.conflict), "sin conflictos");
  // Equidad: entre los de una misma categoría, la diferencia no pasa de 1.
  const acom = r.loads.filter((l) => ["Ana","Beto","Caro","Dani","Eva","Fito"].includes(l.name));
  const dif = Math.max(...acom.map((a) => a.total)) - Math.min(...acom.map((a) => a.total));
  check(dif <= 1, `reparto equilibrado entre acomodadores (diferencia ${dif})`);
}

// --- 2. Nadie hace dos cosas en la misma reunión ---------------------------
console.log("\n2. Nadie dos veces en la misma reunión");
{
  // Solo dos acomodadores para dos casillas: uno en cada una, nunca repetido.
  const cands = [
    ...["Ana", "Beto"].map((n) => hermano(n, ACOM)),
    ...["Gabi", "Hugo"].map((n) => hermano(n, ["MICROFONO"])),
    hermano("Keti", ["PLATAFORMA"]),
    hermano("Mara", ["AUDIO"]),
    hermano("Olga", ["VIDEO"]),
  ];
  const r = autoAssign(posiciones(FECHAS), reuniones(FECHAS), cands, makeRandom(3));
  let repetidos = 0;
  for (const f of FECHAS) {
    const nombres = r.proposals.filter((p) => p.dateISO === f).map((p) => p.name);
    if (new Set(nombres).size !== nombres.length) repetidos++;
  }
  check(repetidos === 0, `ninguna reunión repite a un hermano (${repetidos})`);
}

// --- 3. Conflicto con una parte -------------------------------------------
console.log("\n3. Conflicto con una parte de la reunión");
{
  // Un solo hermano de audio, y justo tiene una parte esa semana.
  const partes = { "2026-11-05": { Mara: "3. Lectura de la Biblia (4 mins.)" } };
  const cands = [
    ...["Ana", "Beto"].map((n) => hermano(n, ACOM)),
    ...["Gabi", "Hugo"].map((n) => hermano(n, ["MICROFONO"])),
    hermano("Keti", ["PLATAFORMA"]),
    hermano("Mara", ["AUDIO"]),
    hermano("Olga", ["VIDEO"]),
  ];
  const r = autoAssign(
    posiciones(["2026-11-05"]),
    reuniones(["2026-11-05"], partes),
    cands,
    makeRandom(11),
  );
  const audio = r.proposals.find((p) => p.slotKey === "r_audio");
  check(audio?.name === "Mara", "se asigna igualmente (no se deja el puesto vacío)");
  check(audio?.conflict === true, "pero se marca como conflicto");
  check(
    audio?.conflictWith === "3. Lectura de la Biblia (4 mins.)",
    `y se dice con qué parte choca: «${audio?.conflictWith}»`,
  );

  // Con otro hermano de audio libre, se prefiere al que no tiene parte.
  const r2 = autoAssign(
    posiciones(["2026-11-05"]),
    reuniones(["2026-11-05"], partes),
    [...cands, hermano("Nico", ["AUDIO"])],
    makeRandom(11),
  );
  const audio2 = r2.proposals.find((p) => p.slotKey === "r_audio");
  check(audio2?.name === "Nico", "con alternativa libre, se elige a quien no tiene parte");
  check(audio2?.conflict === false, "y no hay conflicto");
}

// --- 4. Categoría sin nadie -----------------------------------------------
console.log("\n4. Una categoría sin hermanos registrados");
{
  const cands = [
    ...["Ana", "Beto"].map((n) => hermano(n, ACOM)),
    hermano("Gabi", ["MICROFONO"]),
  ];
  const r = autoAssign(posiciones(["2026-11-05"]), reuniones(["2026-11-05"]), cands, makeRandom(5));
  const sinCubrir = r.uncovered.map((u) => u.slotKey).sort();
  check(
    sinCubrir.includes("r_audio") && sinCubrir.includes("r_video") && sinCubrir.includes("r_acom_plataforma"),
    `quedan sin cubrir audio, vídeo y plataforma (${sinCubrir.join(", ")})`,
  );
  check(
    ["r_audio", "r_video", "r_acom_plataforma"].every((s) =>
      r.uncovered.find((u) => u.slotKey === s)?.reason.includes("No hay ningún hermano registrado"),
    ),
    "y en esas tres se explica que no hay nadie registrado",
  );
  // Micrófono 2 también: solo hay un hermano y ya está en Micrófono 1.
  check(
    sinCubrir.includes("r_microfono_2"),
    "con un solo hermano de micrófono, la segunda casilla queda libre",
  );
  check(
    !!r.uncovered
      .find((u) => u.slotKey === "r_microfono_2")
      ?.reason.includes("ya tienen algo"),
    "explicando que ya tiene algo en esa reunión",
  );
}

// --- 5. Disponibilidad escasa ---------------------------------------------
console.log("\n5. Disponibilidad escasa: se cubre lo posible");
{
  const cands = [hermano("Ana", [...ACOM, "MICROFONO", "AUDIO", "VIDEO", "PLATAFORMA"])];
  const r = autoAssign(posiciones(FECHAS), reuniones(FECHAS), cands, makeRandom(9));
  check(r.proposals.length === FECHAS.length, `una casilla por reunión (${r.proposals.length})`);
  check(
    r.uncovered.length === FECHAS.length * 6,
    `y el resto se informa sin cubrir (${r.uncovered.length})`,
  );
  check(r.loads[0].total === FECHAS.length, `su carga total suma ${r.loads[0].total}`);
}

// --- 6. Funciones múltiples -----------------------------------------------
console.log("\n6. Un hermano en varias categorías");
{
  const cands = [
    hermano("Ana", [...ACOM, "AUDIO"]),
    hermano("Beto", ACOM),
    hermano("Caro", ACOM),
    hermano("Nico", ["AUDIO"]),
    ...["Gabi", "Hugo"].map((n) => hermano(n, ["MICROFONO"])),
    hermano("Keti", ["PLATAFORMA"]),
    hermano("Olga", ["VIDEO"]),
  ];
  const r = autoAssign(posiciones(FECHAS), reuniones(FECHAS), cands, makeRandom(21));
  const ana = r.loads.find((l) => l.name === "Ana")!;
  const beto = r.loads.find((l) => l.name === "Beto")!;
  const nico = r.loads.find((l) => l.name === "Nico")!;
  console.log(`  carga -> Ana ${ana.total} · Beto ${beto.total} · Nico ${nico.total}`);
  check(
    Math.abs(ana.total - beto.total) <= 2,
    "su carga cuenta las dos categorías, no se le llena de trabajo",
  );
  check(r.uncovered.length === 0, "y aun así se cubre todo");
}

// --- 7. Carga previa del mes ----------------------------------------------
console.log("\n7. Se tiene en cuenta lo que ya tenían");
{
  const cands = [
    hermano("Ana", ["AUDIO"], 4), // ya lleva 4
    hermano("Nico", ["AUDIO"], 0), // no lleva ninguna
    // Un tercero, porque nadie puede llevarse las 4 de Audio: el tope son dos.
    hermano("Mara", ["AUDIO"], 0),
    ...["Beto", "Caro"].map((n) => hermano(n, ACOM)),
    ...["Gabi", "Hugo"].map((n) => hermano(n, ["MICROFONO"])),
    hermano("Keti", ["PLATAFORMA"]),
    hermano("Olga", ["VIDEO"]),
  ];
  const r = autoAssign(posiciones(FECHAS), reuniones(FECHAS), cands, makeRandom(13));
  const deAna = r.proposals.filter((p) => p.name === "Ana").length;
  const deNico = r.proposals.filter((p) => p.name === "Nico").length;
  const deMara = r.proposals.filter((p) => p.name === "Mara").length;
  console.log(`  audio -> Ana ${deAna} · Nico ${deNico} · Mara ${deMara} (Ana ya llevaba 4)`);
  check(deNico > deAna && deMara > deAna, "se empieza por quien menos lleva");
}

// --- 8. Aleatoriedad reproducible -----------------------------------------
console.log("\n8. Varía entre repartos, pero es reproducible");
{
  const cands = [
    ...["Ana", "Beto", "Caro", "Dani"].map((n) => hermano(n, ACOM)),
    ...["Gabi", "Hugo", "Iván"].map((n) => hermano(n, ["MICROFONO"])),
    ...["Keti", "Luis"].map((n) => hermano(n, ["PLATAFORMA"])),
    ...["Mara", "Nico"].map((n) => hermano(n, ["AUDIO"])),
    ...["Olga", "Pepe"].map((n) => hermano(n, ["VIDEO"])),
  ];
  const firma = (semilla: number) =>
    autoAssign(posiciones(FECHAS), reuniones(FECHAS), cands, makeRandom(semilla))
      .proposals.map((p) => `${p.dateISO}${p.slotKey}${p.name}`)
      .join("|");
  check(firma(1) === firma(1), "con la misma semilla, el mismo reparto");
  const distintas = new Set([firma(1), firma(2), firma(3), firma(4), firma(5)]);
  check(distintas.size > 1, `con semillas distintas, repartos distintos (${distintas.size}/5)`);
}

// --- 9. Quien conduce la Atalaya no recibe nada el fin de semana ----------
console.log("\n9. El conductor de la Atalaya, libre el fin de semana");
{
  const slotsFin: Position[] = ["2026-11-01", "2026-11-08"].flatMap((dateISO) => [
    { dateISO, day: "SABADO" as const, slotKey: "r_audio", slotLabel: "Audio", category: "AUDIO" },
  ]);
  const slotsSemana: Position[] = ["2026-11-05", "2026-11-12"].flatMap((dateISO) => [
    { dateISO, day: "JUEVES" as const, slotKey: "r_audio", slotLabel: "Audio", category: "AUDIO" },
  ]);
  const fechas = ["2026-11-01", "2026-11-05", "2026-11-08", "2026-11-12"];

  // Mara conduce la Atalaya; Nico no.
  const cands: Candidate[] = [
    { ...hermano("Mara", ["AUDIO"]), unavailableDays: ["SABADO"] },
    hermano("Nico", ["AUDIO"]),
  ];
  const r = autoAssign([...slotsFin, ...slotsSemana], reuniones(fechas), cands, makeRandom(4));
  const finDeSemana = r.proposals.filter((x) => x.day === "SABADO");
  const entreSemana = r.proposals.filter((x) => x.day === "JUEVES");
  check(
    finDeSemana.every((x) => x.name !== "Mara"),
    `no aparece en el fin de semana (${finDeSemana.map((x) => x.name).join(", ")})`,
  );
  check(
    finDeSemana.length === 2,
    "y el puesto del fin de semana se cubre con el otro hermano",
  );
  check(
    entreSemana.some((x) => x.name === "Mara"),
    `pero sí entre semana (${entreSemana.map((x) => x.name).join(", ")})`,
  );

  // Si el único disponible conduce la Atalaya, el puesto queda sin cubrir y se
  // dice por qué (no se le asigna igualmente).
  const r2 = autoAssign(slotsFin, reuniones(fechas), [cands[0]], makeRandom(4));
  check(r2.proposals.length === 0, "si es el único, no se le asigna");
  check(
    r2.uncovered.every((u) => u.reason.includes("no están disponibles en esa reunión")),
    "y se explica que no está disponible en esa reunión",
  );
}


// --- 10. Turnos espaciados: nada de dos reuniones seguidas ----------------
console.log("\n10. A nadie le tocan dos reuniones seguidas");
{
  // El caso real: 7 reuniones en el mes y solo 3 hermanos de audio. Repetir es
  // inevitable (3+2+2), pero pegado no: entre turno y turno hay descanso.
  const MES = [
    "2026-12-10",
    "2026-12-12",
    "2026-12-17",
    "2026-12-19",
    "2026-12-24",
    "2026-12-26",
    "2026-12-31",
  ];
  const soloAudio = (fechas: string[]): Position[] =>
    fechas.map((dateISO) => ({
      dateISO,
      day: "JUEVES" as const,
      slotKey: "r_audio",
      slotLabel: "Audio",
      category: "AUDIO",
    }));
  const tres = ["Cecil", "Luis", "Juan"].map((n) => hermano(n, ["AUDIO"]));

  let pegados = 0;
  let desparejos = 0;
  for (let semilla = 1; semilla <= 20; semilla++) {
    const r = autoAssign(soloAudio(MES), reuniones(MES), tres, makeRandom(semilla));
    const seguidas = MES.map((f) => r.proposals.find((p) => p.dateISO === f)?.name);
    for (let i = 1; i < seguidas.length; i++) {
      if (seguidas[i] && seguidas[i] === seguidas[i - 1]) pegados++;
    }
    const totales = tres.map((c) => r.proposals.filter((p) => p.name === c.name).length);
    if (Math.max(...totales) - Math.min(...totales) > 1) desparejos++;
  }
  check(pegados === 0, `en 20 repartos distintos, ningún turno pegado (${pegados})`);
  check(desparejos === 0, `y el reparto sigue siendo parejo (${desparejos} desparejos)`);

  // Con la misma carga, le toca al que lleva más tiempo sin salir.
  {
    const fechas = ["2026-12-03", "2026-12-05", "2026-12-10", "2026-12-12", "2026-12-17"];
    const ctx = reuniones(fechas);
    ctx[1].respNames = ["Ana"]; // a Ana le tocó la reunión anterior
    ctx[4].respNames = ["Beto"]; // a Beto, una del final
    const r = autoAssign(
      soloAudio(["2026-12-10"]),
      ctx,
      [hermano("Ana", ["AUDIO"], 1), hermano("Beto", ["AUDIO"], 1)],
      makeRandom(1),
    );
    check(
      r.proposals[0]?.name === "Beto",
      `con la misma carga sale el que lleva más sin salir (${r.proposals[0]?.name})`,
    );
  }

  // El cambio de mes: la reunión de al lado también cuenta.
  {
    const fechas = ["2026-11-28", "2026-12-03", "2026-12-05"];
    const ctx = reuniones(fechas);
    ctx[0].respNames = ["Ana"]; // última reunión del mes pasado
    const r = autoAssign(
      soloAudio(["2026-12-03"]),
      ctx,
      [hermano("Ana", ["AUDIO"]), hermano("Beto", ["AUDIO"])],
      makeRandom(1),
    );
    check(
      r.proposals[0]?.name === "Beto",
      `quien cerró el mes pasado no abre el siguiente (${r.proposals[0]?.name})`,
    );
  }

  // Y si no hay con quién turnarse, repite: antes eso que dejar el puesto solo.
  {
    const fechas = ["2026-12-03", "2026-12-05", "2026-12-10"];
    const r = autoAssign(
      soloAudio(fechas),
      reuniones(fechas),
      [hermano("Ana", ["AUDIO"])],
      makeRandom(1),
    );
    check(
      r.proposals.length === 3 && r.proposals.every((p) => p.name === "Ana"),
      "con un solo hermano disponible repite, en vez de dejar el puesto vacío",
    );
  }
}

// --- 11. Entrada y auditorio, cada una con su lista -----------------------
console.log("\n11. Entrada y Auditorio son dos listas distintas");
{
  const fechas = ["2026-11-05", "2026-11-12"];
  const acom: Position[] = fechas.flatMap((dateISO) => [
    {
      dateISO,
      day: "JUEVES" as const,
      slotKey: "r_acom_entrada",
      slotLabel: "Acomodador de Entrada",
      category: "ACOM_ENTRADA",
    },
    {
      dateISO,
      day: "JUEVES" as const,
      slotKey: "r_acom_auditorio",
      slotLabel: "Acomodador de Auditorio",
      category: "ACOM_AUDITORIO",
    },
  ]);
  const r = autoAssign(
    acom,
    reuniones(fechas),
    [hermano("Ana", ["ACOM_ENTRADA"]), hermano("Beto", ["ACOM_AUDITORIO"])],
    makeRandom(2),
  );
  check(
    r.proposals.filter((p) => p.slotKey === "r_acom_entrada").every((p) => p.name === "Ana"),
    "en la entrada solo sale quien está apuntado en la entrada",
  );
  check(
    r.proposals.filter((p) => p.slotKey === "r_acom_auditorio").every((p) => p.name === "Beto"),
    "y en el auditorio solo quien está apuntado en el auditorio",
  );

  // Sin nadie en la lista del auditorio, esa casilla queda sin cubrir; la de
  // entrada se reparte igual.
  const r2 = autoAssign(
    acom,
    reuniones(fechas),
    [hermano("Ana", ["ACOM_ENTRADA"])],
    makeRandom(2),
  );
  check(
    r2.proposals.length === 2 &&
      r2.proposals.every((p) => p.slotKey === "r_acom_entrada"),
    `sin nadie en el auditorio, la entrada se cubre igual (${r2.proposals.length})`,
  );
  check(
    r2.uncovered.length === 2 &&
      r2.uncovered.every(
        (u) =>
          u.slotKey === "r_acom_auditorio" &&
          u.reason.includes("No hay ningún hermano registrado"),
      ),
    "y el auditorio queda sin cubrir, diciendo que no hay nadie apuntado",
  );
}

// --- 12. La misma responsabilidad: dos veces al mes y nunca seguida -------
console.log("\n12. Dos veces al mes la misma responsabilidad, y no seguidas");
{
  const MES = [
    "2027-01-07", "2027-01-09", "2027-01-14", "2027-01-16", "2027-01-21",
    "2027-01-23", "2027-01-28", "2027-01-30",
  ];
  const audio = (fechas: string[]): Position[] =>
    fechas.map((dateISO) => ({
      dateISO,
      day: "JUEVES" as const,
      slotKey: "r_audio",
      slotLabel: "Audio",
      category: "AUDIO",
    }));
  const cinco = ["Ana", "Beto", "Caro", "Dani", "Eva"].map((n) => hermano(n, ["AUDIO"]));

  let pasados = 0;
  let seguidos = 0;
  let marcadas = 0;
  for (let semilla = 1; semilla <= 20; semilla++) {
    const r = autoAssign(audio(MES), reuniones(MES), cinco, makeRandom(semilla));
    marcadas += r.proposals.filter((p) => p.forzada).length;
    for (const c of cinco) {
      const suyas = r.proposals.filter((p) => p.name === c.name);
      if (suyas.length > 2) pasados++;
      const idxs = suyas.map((p) => MES.indexOf(p.dateISO)).sort((a, b) => a - b);
      for (let i = 1; i < idxs.length; i++) if (idxs[i] - idxs[i - 1] === 1) seguidos++;
    }
  }
  check(pasados === 0, `en 20 repartos nadie pasa de dos veces Audio (${pasados})`);
  check(seguidos === 0, `ni le toca Audio en dos reuniones seguidas (${seguidos})`);
  check(marcadas === 0, `y no hizo falta saltarse la regla (${marcadas})`);

  // Lo que ya estaba puesto a mano cuenta para el tope.
  {
    const fechas = ["2027-01-07", "2027-01-09", "2027-01-14"];
    const ctx = reuniones(fechas);
    ctx[0].respCategoryByName = { ana: ["AUDIO"] };
    ctx[1].respCategoryByName = { ana: ["AUDIO"] };
    // Los dos llevan la misma carga: lo único que los separa es el tope.
    const r = autoAssign(
      audio(["2027-01-14"]),
      ctx,
      [hermano("Ana", ["AUDIO"], 2), hermano("Beto", ["AUDIO"], 2)],
      makeRandom(1),
    );
    check(
      r.proposals[0]?.name === "Beto",
      `quien ya tiene esa responsabilidad dos veces no la recibe otra vez (${r.proposals[0]?.name})`,
    );

    // Y si no hay nadie más, se le da igualmente, pero marcado.
    const r2 = autoAssign(
      audio(["2027-01-14"]),
      ctx,
      [hermano("Ana", ["AUDIO"], 2)],
      makeRandom(1),
    );
    check(
      r2.proposals[0]?.name === "Ana" && r2.proposals[0]?.forzada === "tope",
      `sin nadie más se le da, avisando (${r2.proposals[0]?.forzada ?? "sin aviso"})`,
    );
  }

  // Responsabilidades distintas cuentan aparte: dos de Audio y dos de Video
  // no es repetir.
  {
    const fechas = ["2027-02-04", "2027-02-06", "2027-02-11", "2027-02-13"];
    const mezcla: Position[] = [
      { dateISO: fechas[0], day: "JUEVES", slotKey: "r_audio", slotLabel: "Audio", category: "AUDIO" },
      { dateISO: fechas[1], day: "JUEVES", slotKey: "r_video", slotLabel: "Video", category: "VIDEO" },
      { dateISO: fechas[2], day: "JUEVES", slotKey: "r_audio", slotLabel: "Audio", category: "AUDIO" },
      { dateISO: fechas[3], day: "JUEVES", slotKey: "r_video", slotLabel: "Video", category: "VIDEO" },
    ];
    const r = autoAssign(mezcla, reuniones(fechas), [hermano("Ana", ["AUDIO", "VIDEO"])], makeRandom(1));
    check(
      r.proposals.length === 4 && r.proposals.every((p) => p.name === "Ana"),
      `se cubren las cuatro casillas (${r.proposals.length})`,
    );
    check(
      r.proposals.every((p) => !p.forzada),
      "dos veces Audio y dos veces Video no cuenta como repetir",
    );
  }
}
console.log(fallos === 0 ? "\nTodo correcto." : `\n${fallos} comprobación(es) fallaron.`);
process.exit(fallos === 0 ? 0 : 1);
