// ============================================================================
//  Reparto automático de las responsabilidades del mes.
//
//  Módulo PURO (sin base de datos ni azar incontrolado: la aleatoriedad entra
//  por un generador que se puede fijar), para poder probarlo a fondo.
//
//  Reglas, en este orden:
//   1. Solo se propone a quien está registrado como disponible para esa
//      categoría.
//   2. Nadie hace DOS cosas en la misma reunión. Es imposible físicamente, así
//      que nunca se incumple: antes se deja el puesto sin cubrir.
//   3. La MISMA responsabilidad, como mucho dos veces al mes, y nunca en dos
//      reuniones seguidas. Se incumple solo si no queda nadie más (antes eso
//      que dejar la casilla vacía), y entonces la propuesta sale marcada.
//   4. Se evita que quien ya tiene una PARTE en esa reunión reciba además una
//      responsabilidad. Esto sí se incumple como último recurso, y entonces se
//      informa del conflicto en vez de ocultarlo.
//   5. Reparto equilibrado: entre los candidatos válidos va el que menos carga
//      lleva en el mes (contando lo que ya tenía antes de repartir).
//   6. Turnos espaciados: entre los que llevan la misma carga va el que lleva
//      MÁS reuniones sin que le toque. Sin esta regla, el azar de la regla 7
//      hacía que a un hermano le tocaran dos reuniones seguidas mientras otro,
//      igual de libre, no salía en toda la hoja.
//   7. Entre iguales, al azar, para que no salgan siempre los mismos.
// ============================================================================

import { normalizeName } from "@/lib/assignment-stats";

/**
 * Cuántas veces, como mucho, puede tocarle a un hermano la MISMA
 * responsabilidad dentro de un mes. Otra responsabilidad distinta sí puede
 * tocarle: el tope es por tarea, no por hermano.
 */
export const TOPE_MISMA_RESP = 2;

/** Una casilla de responsabilidad que hay que cubrir en una fecha concreta. */
export type Position = {
  dateISO: string;
  day: "JUEVES" | "SABADO";
  slotKey: string;
  slotLabel: string;
  category: string;
};

/** Lo que ya hay en una reunión, para no pisarlo ni crear conflictos. */
export type MeetingContext = {
  dateISO: string;
  /** Nombres que ya tienen una PARTE (Tesoros, SMM, VC…) en esa reunión. */
  partNames: string[];
  /** Nombres que ya tienen una RESPONSABILIDAD en esa reunión. */
  respNames: string[];
  /** Etiqueta para los mensajes ("12-18 de Octubre", "Jueves 15"…). */
  label: string;
  /** Parte concreta de cada nombre, para poder explicar el conflicto. */
  partLabelByName: Record<string, string>;
  /**
   * Qué responsabilidad (categoría) tiene ya cada nombre en esta reunión, con
   * el nombre normalizado. Hace falta para la regla 3: no es lo mismo repetir
   * "Audio" que hacer otra cosa distinta.
   */
  respCategoryByName?: Record<string, string[]>;
  /**
   * Es una reunión de al lado (del mes anterior o del siguiente). Cuenta para
   * no repetir en reuniones seguidas, pero no para el tope del mes, que es de
   * este mes.
   */
  fueraDelMes?: boolean;
};

export type Candidate = {
  publisherId: string;
  name: string;
  /** Categorías en las que está disponible. */
  categories: string[];
  /** Responsabilidades que YA tiene este mes antes de repartir. */
  loadBefore: number;
  /**
   * Tipos de reunión en los que NO está disponible, pase lo que pase. Se usa
   * para quien conduce el Estudio de La Atalaya: ya está ocupado en la reunión
   * de fin de semana, así que no puede recibir además una responsabilidad.
   */
  unavailableDays?: string[];
};

export type Proposal = {
  dateISO: string;
  day: "JUEVES" | "SABADO";
  slotKey: string;
  slotLabel: string;
  name: string;
  publisherId: string;
  /** Tiene además una parte en esa misma reunión. */
  conflict: boolean;
  /** La parte que choca, para poder explicarlo. */
  conflictWith?: string;
  /**
   * Se tuvo que saltar la regla 3 porque no quedaba nadie más disponible:
   *  "seguidas" → repite la misma responsabilidad en dos reuniones seguidas.
   *  "tope"     → pasa de dos veces esa misma responsabilidad en el mes.
   * Sin esto, la casilla se quedaría vacía; se marca para poder avisar.
   */
  forzada?: "seguidas" | "tope";
};

export type Uncovered = {
  dateISO: string;
  slotKey: string;
  slotLabel: string;
  /** Por qué no se pudo cubrir. */
  reason: string;
};

export type AutoAssignResult = {
  proposals: Proposal[];
  uncovered: Uncovered[];
  /** Carga final por hermano (lo que ya tenía + lo propuesto). */
  loads: { name: string; before: number; added: number; total: number }[];
};

/** Generador reproducible: con la misma semilla, el mismo reparto. */
export function makeRandom(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    // xorshift32: suficiente para desempatar, y reproducible en las pruebas.
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

export function autoAssign(
  positions: Position[],
  meetings: MeetingContext[],
  candidates: Candidate[],
  random: () => number = Math.random,
): AutoAssignResult {
  const porFecha = new Map(meetings.map((m) => [m.dateISO, m]));

  // Estado que se va actualizando mientras se reparte.
  const added = new Map<string, number>(); // publisherId -> cuántas se le dieron
  // Quién queda ocupado en cada reunión (partes + responsabilidades, ya sean
  // previas o recién propuestas).
  const ocupados = new Map<string, Set<string>>(); // dateISO -> nombres normalizados
  const conParte = new Map<string, Set<string>>(); // dateISO -> nombres con PARTE

  for (const m of meetings) {
    ocupados.set(
      m.dateISO,
      new Set(m.respNames.map(normalizeName).filter(Boolean)),
    );
    conParte.set(
      m.dateISO,
      new Set(m.partNames.map(normalizeName).filter(Boolean)),
    );
  }

  // --- Turnos: en qué reuniones le toca a cada hermano ---------------------
  // Las reuniones, numeradas por orden de fecha: la 0, la 1, la 2… Así "dos
  // reuniones seguidas" es una resta, y da igual que una sea de entre semana y
  // la siguiente de fin de semana.
  const indiceDe = new Map<string, number>(
    [...new Set(meetings.map((m) => m.dateISO))].sort().map((d, i) => [d, i]),
  );
  const turnos = new Map<string, number[]>(); // nombre -> reuniones que le tocan
  const apuntarTurno = (nombre: string, dateISO: string) => {
    const i = indiceDe.get(dateISO);
    const clave = normalizeName(nombre);
    if (i === undefined || !clave) return;
    const suyos = turnos.get(clave);
    if (suyos) suyos.push(i);
    else turnos.set(clave, [i]);
  };
  // Lo que ya estaba repartido cuenta como turno: el mes no empieza en blanco.
  for (const m of meetings) for (const n of m.respNames) apuntarTurno(n, m.dateISO);

  /**
   * Cuántas reuniones lleva sin que le toque, mirando hacia atrás y hacia
   * delante. Infinito si no le toca ninguna: ese es el más descansado.
   */
  const descanso = (nombre: string, idx: number): number => {
    const suyos = turnos.get(normalizeName(nombre));
    if (!suyos || suyos.length === 0) return Infinity;
    return Math.min(...suyos.map((i) => Math.abs(i - idx)));
  };

  // --- La MISMA responsabilidad: cuántas veces y en qué reuniones ----------
  // Se cuenta por categoría, no por casilla: "Pasa Micrófono 1" y "Pasa
  // Micrófono 2" son la misma responsabilidad, y la entrada y el auditorio no.
  const clave = (nombre: string, categoria: string) =>
    `${normalizeName(nombre)}|${categoria}`;
  const vecesEnElMes = new Map<string, number>();
  const reunionesDeLaResp = new Map<string, number[]>();
  const apuntarResp = (
    nombre: string,
    categoria: string,
    dateISO: string,
    delMes: boolean,
  ) => {
    if (!normalizeName(nombre) || !categoria) return;
    const k = clave(nombre, categoria);
    if (delMes) vecesEnElMes.set(k, (vecesEnElMes.get(k) ?? 0) + 1);
    const i = indiceDe.get(dateISO);
    if (i === undefined) return;
    const suyas = reunionesDeLaResp.get(k);
    if (suyas) suyas.push(i);
    else reunionesDeLaResp.set(k, [i]);
  };
  for (const m of meetings) {
    for (const [nombre, cats] of Object.entries(m.respCategoryByName ?? {})) {
      for (const cat of cats) apuntarResp(nombre, cat, m.dateISO, !m.fueraDelMes);
    }
  }

  /** Veces que lleva ESA responsabilidad este mes (lo previo y lo propuesto). */
  const vecesDe = (c: Candidate, categoria: string): number =>
    vecesEnElMes.get(clave(c.name, categoria)) ?? 0;

  /** ¿Tiene ESA responsabilidad en la reunión de antes o en la de después? */
  const seguidaDe = (c: Candidate, categoria: string, idx: number | undefined): boolean => {
    if (idx === undefined) return false;
    const suyas = reunionesDeLaResp.get(clave(c.name, categoria));
    return !!suyas?.some((i) => Math.abs(i - idx) === 1);
  };

  const porCategoria = new Map<string, Candidate[]>();
  for (const c of candidates) {
    for (const cat of c.categories) {
      if (!porCategoria.has(cat)) porCategoria.set(cat, []);
      porCategoria.get(cat)!.push(c);
    }
  }

  // Se empieza por las casillas con MENOS candidatos disponibles: así las
  // categorías con poca gente no se quedan sin nadie porque otra se los llevó.
  const orden = [...positions].sort((a, b) => {
    const na = porCategoria.get(a.category)?.length ?? 0;
    const nb = porCategoria.get(b.category)?.length ?? 0;
    return na - nb || a.dateISO.localeCompare(b.dateISO) || a.slotKey.localeCompare(b.slotKey);
  });

  const proposals: Proposal[] = [];
  const uncovered: Uncovered[] = [];

  for (const pos of orden) {
    // Quien no está disponible ese tipo de reunión (p. ej. conduce la Atalaya
    // el fin de semana) ni siquiera entra en la lista.
    const pool = (porCategoria.get(pos.category) ?? []).filter(
      (c) => !c.unavailableDays?.includes(pos.day),
    );
    if (pool.length === 0) {
      const registrados = (porCategoria.get(pos.category) ?? []).length;
      uncovered.push({
        dateISO: pos.dateISO,
        slotKey: pos.slotKey,
        slotLabel: pos.slotLabel,
        reason:
          registrados === 0
            ? "No hay ningún hermano registrado para esta responsabilidad."
            : "Los hermanos registrados no están disponibles en esa reunión.",
      });
      continue;
    }

    const ocupadosAqui = ocupados.get(pos.dateISO) ?? new Set<string>();
    const conParteAqui = conParte.get(pos.dateISO) ?? new Set<string>();

    // Regla 2: quien ya hace algo en esta reunión queda descartado del todo.
    const libres = pool.filter((c) => !ocupadosAqui.has(normalizeName(c.name)));
    if (libres.length === 0) {
      uncovered.push({
        dateISO: pos.dateISO,
        slotKey: pos.slotKey,
        slotLabel: pos.slotLabel,
        reason:
          "Todos los hermanos disponibles para esta responsabilidad ya tienen algo en esa reunión.",
      });
      continue;
    }

    // Regla 3: la misma responsabilidad, como mucho dos veces al mes y nunca
    // en dos reuniones seguidas. Se busca en este orden y se usa el primer
    // grupo que tenga a alguien; si hay que bajar un escalón, la propuesta
    // sale marcada para poder avisar.
    const idx = indiceDe.get(pos.dateISO);
    const bajoTope = libres.filter((c) => vecesDe(c, pos.category) < TOPE_MISMA_RESP);
    const noSeguidas = (lista: Candidate[]) =>
      lista.filter((c) => !seguidaDe(c, pos.category, idx));
    const escalones: [Candidate[], Proposal["forzada"]][] = [
      [noSeguidas(bajoTope), undefined],
      [bajoTope, "seguidas"],
      [noSeguidas(libres), "tope"],
      [libres, "tope"],
    ];
    const [permitidos, forzada] = escalones.find(([lista]) => lista.length > 0)!;

    // Regla 4: se prefiere a quien NO tenga una parte en esa reunión.
    const sinParte = permitidos.filter((c) => !conParteAqui.has(normalizeName(c.name)));
    const elegibles = sinParte.length > 0 ? sinParte : permitidos;
    const hayConflicto = sinParte.length === 0;

    // Regla 5: menor carga total (la previa más lo ya repartido).
    const carga = (c: Candidate) => c.loadBefore + (added.get(c.publisherId) ?? 0);
    const minima = Math.min(...elegibles.map(carga));
    const menosCargados = elegibles.filter((c) => carga(c) === minima);

    // Regla 6: de esos, el que lleva más reuniones sin que le toque. Es lo que
    // evita los turnos pegados (el sábado y, otra vez, el jueves siguiente)
    // mientras otro hermano igual de libre no sale en toda la hoja.
    let empatados = menosCargados;
    if (idx !== undefined && menosCargados.length > 1) {
      const masDescansado = Math.max(
        ...menosCargados.map((c) => descanso(c.name, idx)),
      );
      empatados = menosCargados.filter((c) => descanso(c.name, idx) === masDescansado);
    }

    // Regla 7: azar entre los que empatan.
    const elegido = empatados[Math.floor(random() * empatados.length) % empatados.length];

    const m = porFecha.get(pos.dateISO);
    proposals.push({
      dateISO: pos.dateISO,
      day: pos.day,
      slotKey: pos.slotKey,
      slotLabel: pos.slotLabel,
      name: elegido.name,
      publisherId: elegido.publisherId,
      conflict: hayConflicto,
      ...(hayConflicto
        ? {
            conflictWith:
              m?.partLabelByName[normalizeName(elegido.name)] ?? "una parte de la reunión",
          }
        : {}),
      ...(forzada ? { forzada } : {}),
    });

    added.set(elegido.publisherId, (added.get(elegido.publisherId) ?? 0) + 1);
    ocupadosAqui.add(normalizeName(elegido.name));
    ocupados.set(pos.dateISO, ocupadosAqui);
    apuntarTurno(elegido.name, pos.dateISO);
    apuntarResp(elegido.name, pos.category, pos.dateISO, true);
  }

  // Orden final por fecha y casilla, para que la vista previa se lea bien.
  proposals.sort(
    (a, b) => a.dateISO.localeCompare(b.dateISO) || a.slotKey.localeCompare(b.slotKey),
  );
  uncovered.sort(
    (a, b) => a.dateISO.localeCompare(b.dateISO) || a.slotKey.localeCompare(b.slotKey),
  );

  const loads = candidates
    .map((c) => ({
      name: c.name,
      before: c.loadBefore,
      added: added.get(c.publisherId) ?? 0,
      total: c.loadBefore + (added.get(c.publisherId) ?? 0),
    }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "es"));

  return { proposals, uncovered, loads };
}
