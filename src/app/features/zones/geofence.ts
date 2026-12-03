// Solo el tipo: el lienzo importa `geocercaValida` de aquí, y un import de valor cerraría el ciclo.
import type { CaraResaltada } from '../warehouse-map/plan-canvas/plan-canvas';
import { codigoDeAncla, WarehouseMap, WarehouseMapZone } from '../warehouse-map/warehouse-map.models';

/**
 * La geocerca por dos anclas de pasillo (decisión del usuario, 2026-10-23; ver la wiki,
 * `geocerca-por-dos-anclas`).
 *
 * <p>Una geocerca son <b>dos anclas</b>, esquinas opuestas: <c>P12.1 → P14.I</c> es del pasillo 12
 * al 14, desde el extremo inferior hasta el final del tramo inferior. Son puntos que alguien puede
 * ir a señalar con el dedo, así que no hay que medir nada. Cada pasillo tiene <c>.1</c>, <c>.I</c>,
 * <c>.S</c> y <c>.3</c> (2026-10-26); los planos anteriores, <c>.1</c>, <c>.2</c> y <c>.3</c>.</p>
 *
 * <p><b>Zona por pasillo (2026-11-19).</b> Una cara de estantería es de la zona si da a uno de los
 * pasillos de sus anclas y está en su tramo (<c>.1→.I</c> inferior, <c>.S→.3</c> superior,
 * <c>.1→.3</c> los dos), igual que en el backend (<c>ZoneFaces</c>). Es lo que lee el robot: recorre
 * cada pasillo y ve sus dos lados, así que entran también las caras de los bloques vecinos que dan a
 * esos pasillos. Un pasillo solo puede estar en una zona por tramo.</p>
 *
 * <p><b>Regla vieja.</b> Una geocerca que no sale de dos anclas (dibujada a mano) sigue con el centro
 * del rack dentro del rectángulo (<c>WarehouseGeometry.ZoneContains</c>).</p>
 *
 * <p>Todo aquí es puro: lo que se guarda y lo que se enseña salen de las mismas cuentas.</p>
 */

/**
 * Un ancla del plano: <c>P12.1</c> es el extremo inferior del pasillo 12. Las de un tramo de borde
 * (2026-11-26) llevan su código en `seccion`, se escriben <c>pC2.1</c> y <c>pC2.i</c>, y su `pasillo`
 * es 0: no tienen número.
 */
export interface Ancla {
  readonly etiqueta: string;
  readonly pasillo: number;
  readonly seccion?: string;
  /** Orden a lo largo del pasillo, de abajo arriba. */
  readonly ordinal: number;
  /** `1`, `I`, `S` o `3` (o `2` en un plano viejo). */
  readonly codigo: string;
  readonly x: number;
  readonly y: number;
}

export type Puntos = readonly { X: number; Y: number }[];

/** Lo que se le dice a quien elige un par de anclas que el robot no sabe recorrer. */
export const GEOCERCA_INVALIDA = 'Una zona tiene que ir de .1 a .I, de .S a .3 o de .1 a .3';

/** Lo que se dice si en esos pasillos no existe el tramo elegido (no tienen sus anclas). */
export const TRAMO_SIN_ANCLAS = 'Esos pasillos no tienen las anclas de ese tramo en el plano: elige otro tramo';

/** Los únicos pares que entiende el robot (órdenes de la nube v1), con el código ordenado. */
const PARES_VALIDOS: ReadonlySet<string> = new Set(['1-I', '3-S', '1-3']);

/**
 * Si dos anclas forman una geocerca que el robot sabe recorrer: los tramos inferiores
 * (<c>.1</c>–<c>.I</c>), los superiores (<c>.S</c>–<c>.3</c>) o los pasillos completos
 * (<c>.1</c>–<c>.3</c>). El orden de las dos da igual. Cualquier otra combinación —<c>.1</c>–<c>.S</c>,
 * dos <c>.I</c>, o el <c>.2</c> de un plano viejo— la rechazaría el robot con `GEOFENCE_INVALID`.
 */
export function geocercaValida(a: Pick<Ancla, 'codigo'>, b: Pick<Ancla, 'codigo'>): boolean {
  const par = [a.codigo.toUpperCase(), b.codigo.toUpperCase()].sort().join('-');
  return PARES_VALIDOS.has(par);
}

/**
 * Las anclas de los pasillos con número, ordenadas por pasillo y luego por ordinal; detrás, las de los
 * tramos de borde, por su código.
 */
export function anclasDelMapa(mapa: WarehouseMap): Ancla[] {
  const numeradas = mapa.Aisles.filter((a) => a.Number !== null)
    .flatMap((a) =>
      a.Anchors.map((p) => ({
        etiqueta: `P${a.Number}.${codigoDeAncla(p)}`,
        pasillo: a.Number as number,
        ordinal: p.Ordinal,
        codigo: codigoDeAncla(p),
        x: p.X,
        y: p.Y
      }))
    )
    .sort((a, b) => a.pasillo - b.pasillo || a.ordinal - b.ordinal);

  const deBordes = mapa.Aisles.filter((a) => a.Number === null && !!a.Section)
    .flatMap((a) =>
      a.Anchors.map((p) => ({
        etiqueta: `p${a.Section}.${codigoDeAncla(p).toLowerCase()}`,
        pasillo: 0,
        seccion: a.Section as string,
        ordinal: p.Ordinal,
        codigo: codigoDeAncla(p),
        x: p.X,
        y: p.Y
      }))
    )
    .sort((a, b) => a.seccion.localeCompare(b.seccion) || a.ordinal - b.ordinal);

  return [...numeradas, ...deBordes];
}

/**
 * Las dos anclas de un tramo de borde en el sentido en que se recorre, o nulo si el plano no las
 * tiene. Un borde se recorre siempre de su `.i` a su `.1` (2026-12-02, decisión del usuario con el
 * ingeniero del robot): `pC2.i → pC2.1`. No hay selector de sentido.
 */
export function anclasDelBorde(anclas: readonly Ancla[], seccion: string): [Ancla, Ancla] | null {
  const uno = anclas.find((x) => x.seccion === seccion && x.codigo.toUpperCase() === '1');
  const ii = anclas.find((x) => x.seccion === seccion && x.codigo.toUpperCase() === 'I');
  return uno && ii ? [ii, uno] : null;
}

/** El rectángulo de dos anclas, como lo guarda el mapa: esquina mínima y esquina máxima. */
export function geocercaEntre(desde: Ancla, hasta: Ancla): Puntos {
  return [
    { X: Math.min(desde.x, hasta.x), Y: Math.min(desde.y, hasta.y) },
    { X: Math.max(desde.x, hasta.x), Y: Math.max(desde.y, hasta.y) }
  ];
}

function caja(puntos: Puntos): { minX: number; minY: number; maxX: number; maxY: number } {
  const xs = puntos.map((p) => p.X);
  const ys = puntos.map((p) => p.Y);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/** Los racks cuyo centro queda dentro (borde incluido), como en el backend. */
export function racksDentro(mapa: WarehouseMap, puntos: Puntos): WarehouseMap['ShelvingUnits'] {
  if (puntos.length < 2) return [];
  const c = caja(puntos);
  return mapa.ShelvingUnits.filter(
    (u) => u.CenterX >= c.minX && u.CenterX <= c.maxX && u.CenterY >= c.minY && u.CenterY <= c.maxY
  );
}

/** Las caras de esos racks, para señalarlas en el lienzo. */
export function carasDentro(mapa: WarehouseMap, puntos: Puntos): CaraResaltada[] {
  return racksDentro(mapa, puntos).flatMap((u) => u.Faces.map((f) => ({ rackId: u.RackId, side: f.Side })));
}

/**
 * Si dos geocercas se pisan. Tocarse por el borde no es pisarse: P1.1→P3.I y P3.1→P5.I comparten
 * el pasillo 3 y son vecinas. Igual que <c>WarehouseGeometry.ZonesOverlap</c>.
 */
export function sePisan(a: Puntos, b: Puntos): boolean {
  if (a.length < 2 || b.length < 2) return false;
  const x = caja(a);
  const y = caja(b);
  return x.minX < y.maxX && y.minX < x.maxX && x.minY < y.maxY && y.minY < x.maxY;
}

/** Las otras geocercas del plano con las que esta se pisaría. */
export function conQuienSePisa(mapa: WarehouseMap, idZone: number, puntos: Puntos): WarehouseMapZone[] {
  return (mapa.Zones ?? []).filter((z) => z.IdZone !== idZone && sePisan(z.Points, puntos));
}

const CASI = 1e-6;
const igual = (a: number, b: number) => Math.abs(a - b) < CASI;

/**
 * Las dos anclas de una geocerca ya guardada, para poder enseñarla como <c>P1.1 → P3.I</c>. Nulo si
 * no sale de anclas: una dibujada a mano en Witag, por ejemplo.
 */
export function anclasDeLaGeocerca(anclas: readonly Ancla[], zona: WarehouseMapZone): [Ancla, Ancla] | null {
  if (zona.Points.length < 2) return null;
  const c = caja(zona.Points);
  for (const a of anclas) {
    for (const b of anclas) {
      const g = caja(geocercaEntre(a, b));
      if (igual(g.minX, c.minX) && igual(g.minY, c.minY) && igual(g.maxX, c.maxX) && igual(g.maxY, c.maxY)) {
        // Un borde, en el sentido en que se recorre: de su .i a su .1.
        if (a.seccion && a.seccion === b.seccion && tramoDelPar(a, b) === 'inf') {
          return a.codigo.toUpperCase() === 'I' ? [a, b] : [b, a];
        }
        // La de menor pasillo y ordinal primero: así se lee de izquierda a derecha y de abajo arriba.
        return anclas.indexOf(a) <= anclas.indexOf(b) ? [a, b] : [b, a];
      }
    }
  }
  return null;
}

// --- zonas por pasillo (2026-11-19) -------------------------------------------------------------

/**
 * El tramo de una zona: el de abajo, el de arriba o el pasillo completo. `borde` es una zona que es
 * un tramo de borde entero (2026-11-26): un borde va solo en su zona.
 */
export type TramoDeZona = 'inf' | 'sup' | 'todo' | 'borde';

/** Lo que cubre una geocerca dicho como lo recorre el robot. */
export interface SpanDeZona {
  readonly desde: number;
  readonly hasta: number;
  readonly tramo: TramoDeZona;
  /** Sin el lado B del primer pasillo (la cara del bloque de antes). */
  readonly sinPrimero?: boolean;
  /** Sin el lado A del último pasillo (la cara del bloque de después). */
  readonly sinUltimo?: boolean;
  /** El código del borde, si la zona es un borde: entonces `desde` y `hasta` no cuentan. */
  readonly seccion?: string;
}

/** Lo que cubre una zona que es un tramo de borde entero. */
export function spanDeBorde(seccion: string): SpanDeZona {
  return { desde: 0, hasta: 0, tramo: 'borde', seccion };
}

/**
 * Si es una cara de borde que la zona deja fuera (2026-11-23). Desde el pasillo N, el lado A da al N+1
 * y el B al N-1: el borde de antes es el B del primero y el de después, el A del último.
 */
export function esBordeExcluido(span: SpanDeZona, pasillo: number, lado: string | null): boolean {
  const [lo, hi] = [Math.min(span.desde, span.hasta), Math.max(span.desde, span.hasta)];
  return (!!span.sinPrimero && pasillo === lo && lado === 'B') || (!!span.sinUltimo && pasillo === hi && lado === 'A');
}

/** Los códigos de ancla de cada tramo, el de abajo primero. */
const CODIGOS_DEL_TRAMO: Record<TramoDeZona, readonly [string, string]> = {
  inf: ['1', 'I'],
  sup: ['S', '3'],
  todo: ['1', '3'],
  borde: ['1', 'I']
};

/** Los tramos de las caras (`Tramo` de la cara) que cubre cada tramo de zona. */
const TRAMOS_DE_CARA: Record<TramoDeZona, readonly string[]> = {
  inf: ['INFERIOR'],
  sup: ['SUPERIOR'],
  todo: ['INFERIOR', 'SUPERIOR'],
  borde: ['BORDE']
};

/** El tramo de un par de anclas, o nulo si el robot no lo sabe recorrer. */
export function tramoDelPar(a: Pick<Ancla, 'codigo'>, b: Pick<Ancla, 'codigo'>): TramoDeZona | null {
  const par = [a.codigo.toUpperCase(), b.codigo.toUpperCase()].sort().join('-');
  return par === '1-I' ? 'inf' : par === '3-S' ? 'sup' : par === '1-3' ? 'todo' : null;
}

/** Los pasillos y el tramo de una geocerca guardada, o nulo si no sale de dos anclas. */
export function spanDeLaZona(anclas: readonly Ancla[], zona: WarehouseMapZone): SpanDeZona | null {
  const par = anclasDeLaGeocerca(anclas, zona);
  // Un borde solo entre su .i y su .1; mezclado con otra cosa no es una zona que el robot recorra.
  if (par && (par[0].seccion || par[1].seccion)) {
    return par[0].seccion === par[1].seccion && tramoDelPar(par[0], par[1]) === 'inf' ? spanDeBorde(par[0].seccion!) : null;
  }
  const tramo = par ? tramoDelPar(par[0], par[1]) : null;
  return par && tramo
    ? {
        desde: Math.min(par[0].pasillo, par[1].pasillo),
        hasta: Math.max(par[0].pasillo, par[1].pasillo),
        tramo,
        sinPrimero: !!zona.ExcludeFirstEdge,
        sinUltimo: !!zona.ExcludeLastEdge
      }
    : null;
}

/** Las dos anclas que se guardan para unos pasillos y un tramo, o nulo si al plano le falta alguna. */
export function anclasDe(
  anclas: readonly Ancla[],
  desde: number,
  hasta: number,
  tramo: TramoDeZona
): [Ancla, Ancla] | null {
  const [abajo, arriba] = CODIGOS_DEL_TRAMO[tramo];
  const a = anclas.find((x) => !x.seccion && x.pasillo === Math.min(desde, hasta) && x.codigo.toUpperCase() === abajo);
  const b = anclas.find((x) => !x.seccion && x.pasillo === Math.max(desde, hasta) && x.codigo.toUpperCase() === arriba);
  return a && b ? [a, b] : null;
}

/** El número de cada pasillo por su id. */
function numerosDePasillo(mapa: WarehouseMap): Map<string, number> {
  return new Map(
    mapa.Aisles.filter((a) => a.Number !== null).map((a) => [a.AisleId, a.Number as number] as const)
  );
}

/** Las caras que dan a esos pasillos en ese tramo, sin los bordes que la zona deja fuera. */
export function carasDelSpan(mapa: WarehouseMap, span: SpanDeZona): CaraResaltada[] {
  if (span.seccion) {
    const ids = new Set(mapa.Aisles.filter((a) => a.Section === span.seccion).map((a) => a.AisleId));
    return mapa.ShelvingUnits.flatMap((u) =>
      u.Faces.filter((f) => f.AisleId !== null && ids.has(f.AisleId)).map((f) => ({ rackId: u.RackId, side: f.Side }))
    );
  }
  const numeros = numerosDePasillo(mapa);
  const tramos = TRAMOS_DE_CARA[span.tramo];
  const [lo, hi] = [Math.min(span.desde, span.hasta), Math.max(span.desde, span.hasta)];
  return mapa.ShelvingUnits.flatMap((u) =>
    u.Faces.filter((f) => {
      const n = f.AisleId ? numeros.get(f.AisleId) : undefined;
      return (
        n !== undefined &&
        n >= lo &&
        n <= hi &&
        f.Tramo !== null &&
        tramos.includes(f.Tramo.toUpperCase()) &&
        !esBordeExcluido(span, n, f.GridSide)
      );
    }).map((f) => ({ rackId: u.RackId, side: f.Side }))
  );
}

/**
 * Las caras de una zona guardada: por pasillo si su geocerca sale de dos anclas, y si no (dibujada a
 * mano) las de los racks con el centro dentro, la regla vieja.
 */
export function carasDeLaZona(mapa: WarehouseMap, anclas: readonly Ancla[], zona: WarehouseMapZone): CaraResaltada[] {
  const span = spanDeLaZona(anclas, zona);
  return span ? carasDelSpan(mapa, span) : carasDentro(mapa, zona.Points);
}

/**
 * Las caras que ya son de otra zona, con su id (2026-11-23: por cara; antes, por pasillo). Una zona
 * nueva no puede tomarlas: serían de las dos. Sirve igual para zonas dibujadas a mano, porque se mira
 * por sus caras. Clave: `rackId|side`.
 */
export function carasOcupadas(mapa: WarehouseMap, anclas: readonly Ancla[], exceptoId: number | null): Map<string, number> {
  const ocupadas = new Map<string, number>();
  for (const zona of mapa.Zones ?? []) {
    if (zona.IdZone === exceptoId || zona.Points.length < 2) continue;
    for (const c of carasDeLaZona(mapa, anclas, zona)) {
      const k = `${c.rackId}|${c.side}`;
      if (!ocupadas.has(k)) ocupadas.set(k, zona.IdZone);
    }
  }
  return ocupadas;
}

/**
 * Los pasillos que no se pueden elegir en ese tramo: los que ya tienen <b>sus dos lados</b> de otra
 * zona. Con un solo lado ocupado se puede elegir, dejando fuera ese borde.
 */
export function pasillosBloqueados(
  mapa: WarehouseMap,
  ocupadas: ReadonlyMap<string, number>,
  tramo: TramoDeZona
): number[] {
  const numeros = numerosDePasillo(mapa);
  const tramos = TRAMOS_DE_CARA[tramo];
  const libres = new Map<number, boolean>();
  for (const u of mapa.ShelvingUnits) {
    for (const f of u.Faces) {
      const n = f.AisleId ? numeros.get(f.AisleId) : undefined;
      if (n === undefined || f.Tramo === null || !tramos.includes(f.Tramo.toUpperCase())) continue;
      const libre = !ocupadas.has(`${u.RackId}|${f.Side}`);
      libres.set(n, (libres.get(n) ?? false) || libre);
    }
  }
  return [...libres].filter(([, libre]) => !libre).map(([n]) => n);
}

/** Los tramos de borde con todas sus caras ya en otra zona: no se pueden elegir. */
export function bordesBloqueados(mapa: WarehouseMap, ocupadas: ReadonlyMap<string, number>): string[] {
  return mapa.Aisles.filter((a) => a.Number === null && !!a.Section)
    .map((a) => a.Section as string)
    .filter((s) => {
      const caras = carasDelSpan(mapa, spanDeBorde(s));
      return caras.length > 0 && caras.every((c) => ocupadas.has(`${c.rackId}|${c.side}`));
    });
}
