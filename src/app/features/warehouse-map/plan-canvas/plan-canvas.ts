import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild
} from '@angular/core';
import { DecimalPipe, NgTemplateOutlet } from '@angular/common';

import { anclasDelMapa, carasDeLaZona } from '../../zones/geofence';
import {
  codigoDeAncla,
  PlanBorde,
  PlanCuarto,
  TRAMO_BORDE,
  WarehouseAisle,
  WarehouseMap,
  WarehouseRackFace,
  WarehouseShelvingUnit
} from '../warehouse-map.models';

/**
 * Las piezas que se pueden colocar. No hay más, y eso es lo que mantiene el plano sano. El tramo de
 * borde (2026-11-26) es una fila de racks acostados de una cara, fuera de la rejilla.
 */
export type PiezaDelPlano = 'pasillo' | 'bloque' | 'muro' | 'borde';

export type Extremo = 'inicio' | 'fin';
export type Lado = 'norte' | 'sur' | 'este' | 'oeste';
export type Tramo = 'inferior' | 'superior';

/** Por qué tramos corre un pasillo. Uno que corre por uno solo no llega a las caras del otro. */
export type TramosDePasillo = 'ambos' | 'inferior' | 'superior';

/** Dónde va un bloque: entre dos pasillos, o contra el muro de un extremo. */
export type SitioDelBloque = readonly [number, number] | Extremo;

/** El cuerpo de letra en pantalla de las anclas y de los números de pasillo, en píxeles. */
const PIXELES_DE_ANCLA = 14;
const PIXELES_DE_NUMERO = 11;

/**
 * La unidad de trazo en pantalla, en píxeles. Los trazos van en múltiplos de ella: un muro, 8
 * (3,2 px); el punto de un ancla, 4 de radio; una línea de la cuadrícula, 1,6.
 */
const PIXELES_DE_TRAZO = 0.4;

/** Hasta dónde se puede acercar: ocho veces el plano entero. */
const ZOOM_MAXIMO = 8;

/**
 * Los tamaños de tramo que dijo el cliente; el 9, del CAD del cooler 2 (2026-10-26); el 8, del mapa
 * del robot del 18 de noviembre (tramo superior de los pasillos 12, 13 y 14).
 */
export const LARGOS_DE_BLOQUE = [7, 8, 9, 13, 14] as const;
export type LargoDeBloque = (typeof LARGOS_DE_BLOQUE)[number];

/** Lo que el lienzo pide cambiar del plano. Lo aplica la pantalla, que es quien tiene el texto. */
export type PlanCanvasAction =
  | { tipo: 'anadir-pasillo'; extremo: Extremo; tramos: TramosDePasillo }
  | { tipo: 'completar-pasillo'; numero: number }
  | { tipo: 'quitar-pasillo'; numero: number }
  | { tipo: 'poner-bloque'; donde: SitioDelBloque; inferior: number; superior: number }
  /** Un muro del norte o del sur, de lado a lado de la bodega. */
  | { tipo: 'anadir-muro'; lado: 'norte' | 'sur' }
  /**
   * Un muro en una columna de la rejilla, pegado a los pasillos de cada lado. Soltado en la franja
   * del medio es `completo`: corre de punta a punta y cierra la transversal.
   */
  | { tipo: 'poner-muro'; donde: SitioDelBloque; tramos: 'inferior' | 'superior' | 'completo' }
  /** Quita un muro del mapa por su id: `M01` es uno por coordenadas; `ME4-5.inferior`, el tramo de una columna. */
  | { tipo: 'quitar-muro'; wallId: string }
  /** Un tramo de borde nuevo, ya con su sitio en la rejilla. */
  | { tipo: 'anadir-borde'; borde: PlanBorde }
  /**
   * Cambia el código o los racks de un borde, por su código actual. Con `largoTotal` cambia también
   * los metros entre su `.1` y su `.i`; `null` lo quita (vuelve a ser racks × 2,74 m).
   */
  | { tipo: 'editar-borde'; codigo: string; nuevoCodigo: string; segmentos: number; largoTotal?: number | null }
  | { tipo: 'quitar-borde'; codigo: string }
  /** Cambia la lista entera de cuartos (2026-11-27). */
  | { tipo: 'poner-cuartos'; cuartos: PlanCuarto[] };

/** Si una cara es de un tramo de borde. */
export function esCaraDeBorde(f: Pick<WarehouseRackFace, 'Tramo'>): boolean {
  return f.Tramo === TRAMO_BORDE;
}

/** Si un rack es de un tramo de borde: tiene una cara de tramo `BORDE`. */
export function esRackDeBorde(u: WarehouseShelvingUnit): boolean {
  return u.Faces.some(esCaraDeBorde);
}

/** Si un rack está acostado: corre a lo largo de X (un borde horizontal). */
function acostado(u: Pick<WarehouseShelvingUnit, 'Rotation'>): boolean {
  return Math.abs((u.Rotation ?? 0) - 90) < 1;
}

/**
 * La celda de una cara en metros del plano: esquina de abajo a la izquierda, ancho y fondo.
 *
 * <p>Un rack de la rejilla son dos celdas lado a lado (la <c>left</c> a la izquierda). Uno de borde
 * tiene una sola cara y su celda es el rack entero; acostado, corre en X.</p>
 */
export function celdaDe(
  u: WarehouseShelvingUnit,
  f: Pick<WarehouseRackFace, 'Side'>,
  medioBloque: number
): { x: number; y: number; ancho: number; fondo: number } {
  const unaCara = u.Faces.length === 1;
  if (acostado(u)) {
    const y = unaCara ? u.CenterY - medioBloque / 2 : f.Side === 'left' ? u.CenterY - medioBloque : u.CenterY;
    return { x: u.CenterX - u.Length / 2, y, ancho: u.Length, fondo: medioBloque };
  }
  const x = unaCara ? u.CenterX - medioBloque / 2 : f.Side === 'left' ? u.CenterX - medioBloque : u.CenterX;
  return { x, y: u.CenterY - u.Length / 2, ancho: medioBloque, fondo: u.Length };
}

/**
 * El hueco junto al `.1` de un borde, entre el ancla y el rack del segmento 1 (2026-12-02): es parte
 * del segmento 1 y se dibuja en la fila de racks. Nulo si el rack llega al `.1`.
 */
function huecoDelSegmento1(
  racks: readonly WarehouseShelvingUnit[],
  celdas: readonly { x: number; y: number; ancho: number; fondo: number }[],
  uno: { x: number; y: number } | null,
  enY: boolean
): { x: number; y: number; ancho: number; fondo: number; metros: number } | null {
  const i = racks.findIndex((u) => u.Faces[0]?.Segment === 1);
  if (i < 0 || uno === null) return null;
  const c = celdas[i];
  const [ini, fin, ancla] = enY ? [c.y, c.y + c.fondo, uno.y] : [c.x, c.x + c.ancho, uno.x];
  const desde = ancla < ini ? ancla : fin;
  const hasta = ancla < ini ? ini : ancla;
  const metros = hasta - desde;
  if (metros < 0.01) return null;
  return enY
    ? { x: c.x, y: desde, ancho: c.ancho, fondo: metros, metros }
    : { x: desde, y: c.y, ancho: metros, fondo: c.fondo, metros };
}

/** Si un pasillo corre a lo largo de Y (90°, los de la rejilla) y no de X (la franja de un borde horizontal). */
function vertical(a: Pick<WarehouseAisle, 'Rotation'>): boolean {
  return Math.abs(a.Rotation - 90) < 1;
}

/** El rectángulo de un pasillo en metros del plano, respetando su orientación. */
export function rectanguloDePasillo(a: WarehouseAisle): { x: number; y: number; ancho: number; fondo: number } {
  return vertical(a)
    ? { x: a.X - a.Width / 2, y: a.Y - a.Length / 2, ancho: a.Width, fondo: a.Length }
    : { x: a.X - a.Length / 2, y: a.Y - a.Width / 2, ancho: a.Length, fondo: a.Width };
}

/**
 * La zona que se está situando, por pasillos (2026-11-19): el primero y el último, este falta
 * mientras se elige. Los bloqueados ya tienen otra zona en ese tramo y no se pueden pulsar.
 */
export interface GeocercaElegida {
  readonly desde: number | null;
  readonly hasta: number | null;
  readonly bloqueados?: readonly number[];
  /** El tramo de borde elegido (`C2`), si la zona es un borde: entonces no hay pasillos. */
  readonly seccion?: string | null;
  /** Los bordes que ya son enteros de otra zona: no se pueden pulsar. */
  readonly bordesBloqueados?: readonly string[];
}

/**
 * El largo por defecto de un rack acostado de un borde, en vertical y en horizontal: 9 ft, 2,74 m
 * (contrato con el ingeniero del robot, 2026-12-02). Un rack es un segmento. Como en el backend
 * (`WarehousePlanExpander.LargoDeRackDeBorde`).
 */
export const LARGO_DE_RACK_DE_BORDE = 2.74;

/** Lo que se tolera al comprobar que los racks caben entre las anclas, como en el backend. */
const TOLERANCIA_DE_LARGO = 1e-6;

/** Un tramo a lo largo de un borde, en metros desde su `.1`. */
export interface TramoDeBorde {
  readonly segmento: number;
  readonly desde: number;
  readonly hasta: number;
}

/**
 * Cómo se reparte un borde entre su `.1` y su `.i` (2026-12-02), igual que en el backend: cada rack
 * mide `largoRack` y la fila se alinea desde el `.i`. Lo que sobra hasta `largoTotal` es el `hueco`,
 * junto al `.1`, y es del segmento 1: el segmento 1 va de 0 a hueco + rack. Todo se cuenta desde el
 * `.1`. Nulo si los racks no caben en `largoTotal` (el backend lo rechaza).
 *
 * <p>C2: 5 racks en 14,4 m dejan un hueco de 0,7 m y el segmento 1 mide 3,44 m.</p>
 */
export function filaDeBorde(
  segmentos: number,
  largoTotal: number | null = null,
  largoRack = LARGO_DE_RACK_DE_BORDE
): { largoTotal: number; hueco: number; segmentos: TramoDeBorde[]; racks: TramoDeBorde[] } | null {
  const largoRacks = segmentos * largoRack;
  const total = largoTotal ?? largoRacks;
  if (segmentos < 1 || total < largoRacks - TOLERANCIA_DE_LARGO) return null;
  const hueco = Math.max(0, total - largoRacks);
  const racks = Array.from({ length: segmentos }, (_, i) => ({
    segmento: i + 1,
    desde: hueco + i * largoRack,
    hasta: hueco + (i + 1) * largoRack
  }));
  return {
    largoTotal: total,
    hueco,
    racks,
    segmentos: racks.map((r) => (r.segmento === 1 ? { ...r, desde: 0 } : r))
  };
}

/** Un código de borde libre para sugerir: `C1`, `C2`… el primero que no esté en el plano. */
export function codigoLibre(usados: readonly string[]): string {
  const ocupados = new Set(usados.map((c) => c.toUpperCase()));
  for (let i = 1; ; i++) if (!ocupados.has(`C${i}`)) return `C${i}`;
}

function seSolapan(
  a: { x: number; y: number; ancho: number; fondo: number },
  b: { x: number; y: number; ancho: number; fondo: number }
): boolean {
  const casi = 0.01;
  return a.x < b.x + b.ancho - casi && b.x < a.x + a.ancho - casi && a.y < b.y + b.fondo - casi && b.y < a.y + a.fondo - casi;
}

/** Una cara de estantería que hay que señalar: la de una caja buscada, o una de sus candidatas. */
export interface CaraResaltada {
  readonly rackId: string;
  /** `left` o `right`, como en el mapa. */
  readonly side: string;
}

/**
 * Una marca numerada sobre una cara: dónde se encontró una caja buscada. El número es el de su fila
 * en la tabla; el tono, lo seguro que está el sitio.
 */
export interface MarcadorEnElPlano {
  readonly rackId: string;
  /** `left` o `right`, como en el mapa. */
  readonly side: string;
  readonly etiqueta: string;
  readonly tono: 'alta' | 'media' | 'baja';
  /** El que está elegido en la tabla: se dibuja más grande. */
  readonly activo?: boolean;
}

/**
 * Una zona que ya tiene geocerca en el plano, pintada con su color para ver qué está ocupado y no
 * dibujar otra encima (las geocercas no pueden solaparse).
 */
export interface ZonaPintada {
  readonly idZone: number;
  readonly nombre: string;
  /** 0 a {@link COLORES_DE_ZONA}-1: el mismo número da el mismo color en todas las pantallas. */
  readonly color: number;
  readonly puntos: readonly { X: number; Y: number }[];
  /**
   * Sus caras (2026-11-19: una zona son las caras que dan a sus pasillos). Con ellas se pintan esas
   * celdas con su color; sin ellas, el rectángulo de la geocerca.
   */
  readonly caras?: readonly CaraResaltada[];
  /** La que se está editando: se dibuja con borde discontinuo. */
  readonly actual?: boolean;
  /** Ya la usó un inventario: su geocerca no se mueve. Borde más grueso. */
  readonly fija?: boolean;
}

/** Cuántos colores distintos hay para las zonas; a partir de ahí se repiten. */
export const COLORES_DE_ZONA = 6;

/**
 * Las zonas con geocerca de un plano, cada una con su color. El color sale del orden por `IdZone`,
 * así que una zona tiene el mismo en Geocercas y en la ventana del plano.
 */
export function zonasPintadasDe(
  map: WarehouseMap,
  nombre: (idZone: number) => string | null = () => null
): ZonaPintada[] {
  const anclas = anclasDelMapa(map);
  return [...(map.Zones ?? [])]
    .filter((z) => z.Points.length >= 2)
    .sort((a, b) => a.IdZone - b.IdZone)
    .map((z, i) => ({
      idZone: z.IdZone,
      nombre: nombre(z.IdZone) ?? z.Name,
      color: i % COLORES_DE_ZONA,
      puntos: z.Points,
      caras: carasDeLaZona(map, anclas, z)
    }));
}

/** Un punto del recorrido del robot, en metros DEL PLANO (el backend ya lo trajo desde el del robot). */
export interface PuntoDelRecorrido {
  readonly x: number;
  readonly y: number;
}

/** Dónde está el robot y hacia dónde mira, en el plano. `heading` en radianes, como `atan2`. */
export interface RobotEnElPlano extends PuntoDelRecorrido {
  readonly heading: number | null;
}

/** Cómo quedó un tramo del recorrido, para pintarlo sobre el eje de su pasillo. */
export interface TramoDelRecorrido {
  /** `P18`, o `C2` en un tramo de borde. */
  readonly aisleId: string;
  readonly tramo: 'INFERIOR' | 'SUPERIOR' | 'BORDE' | string;
  readonly estado: 'completo' | 'parcial' | 'pendiente' | 'recorriendo';
  /**
   * En un borde, la recta de su `.1` a su `.i` como la manda el backend (`[x, y]` del plano). Sin
   * ella se toman las anclas `.1` e `.I` de la franja.
   */
  readonly p1?: readonly [number, number] | null;
  readonly pi?: readonly [number, number] | null;
}

/** Lo que mide la rejilla, para poder dibujar el marco aunque el plano esté vacío. */
export interface RejillaDelPlano {
  readonly inferior: number;
  readonly superior: number;
  readonly largoSegmento: number;
  readonly hueco: number;
}

/**
 * Una columna de la rejilla: lo que hay entre dos pasillos, o antes del primero, o después del
 * último. Es de bloque o de muro, y la de muro mide lo que el muro.
 */
interface Columna {
  readonly id: string;
  readonly donde: SitioDelBloque;
  readonly x: number;
  readonly ancho: number;
  readonly deMuro: boolean;
}

/** Un sitio donde se puede soltar la pieza que se está arrastrando. */
interface Hueco {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly ancho: number;
  readonly fondo: number;
  readonly accion: PlanCanvasAction;
  /** Lo que ocuparía la pieza si se suelta aquí, cuando es más que el hueco (un borde). */
  readonly previa?: { x: number; y: number; ancho: number; fondo: number };
  /** Los racks de un borde dentro de la vista previa, de 2,74 m, alineados desde el `.i`. */
  readonly previaRacks?: readonly { x: number; y: number; ancho: number; fondo: number }[];
  /** El hueco junto al `.1` que sobra cuando el largo total es mayor que los racks: es del segmento 1. */
  readonly previaHueco?: { x: number; y: number; ancho: number; fondo: number } | null;
}

/** Un bloque de estantería, reconstruido desde las caras que lo forman. */
interface Bloque {
  readonly id: string;
  readonly donde: SitioDelBloque;
  readonly etiqueta: string;
  readonly x: number;
  readonly ancho: number;
  readonly inferior: number;
  readonly superior: number;
}

function enMetros(valor: number): string {
  return `${valor.toFixed(2).replace('.', ',')} m`;
}

/** Cada cuántos metros cae una marca del eje, según lo grande que sea la bodega. */
function pasoDeEje(extension: number): number {
  if (extension <= 20) return 2;
  if (extension <= 60) return 5;
  if (extension <= 150) return 10;
  return 20;
}

/**
 * El plano de bodega, dibujado y editable.
 *
 * <p><b>No calcula geometría.</b> Pinta el mapa que devolvió <c>/warehouseMap/plan/preview</c>, que
 * ya trae pasillos, estanterías y caras con sus coordenadas resueltas.</p>
 *
 * <p><b>El marco manda.</b> Aunque el plano esté vacío se dibujan las tres anclas —el extremo
 * <c>.1</c>, la transversal <c>.2</c> y el extremo <c>.3</c>— y los dos tramos que delimitan. Una
 * pieza se suelta <b>en un tramo</b>, y por eso un bloque puede existir solo abajo, o solo arriba.</p>
 */
@Component({
  selector: 'plan-canvas',
  imports: [NgTemplateOutlet, DecimalPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(pointermove)': 'mover($event)',
    '(pointerup)': 'soltar($event)',
    '(pointercancel)': 'soltar($event)',
    '(document:keydown.escape)': 'cancelar()'
  },
  templateUrl: './plan-canvas.html',
  styleUrls: ['./plan-canvas.scss', './plan-canvas.recorrido.scss', './plan-canvas.borde.scss']
})
export class PlanCanvas {
  readonly map = input.required<WarehouseMap>();
  readonly rejilla = input.required<RejillaDelPlano>();
  readonly editable = input(true);

  /**
   * Caras que señalar (B12, buscar caja). Varias porque una caja <b>ambigua</b> se enseña con todas
   * sus candidatas: elegir una sería afirmar algo que el robot no pudo decidir. Con alguna señalada,
   * el resto de celdas se apaga para que se vea dónde mirar.
   */
  readonly resaltadas = input<readonly CaraResaltada[]>([]);

  /** Las zonas que ya tienen geocerca, cada una con su color y su nombre encima. */
  readonly zonas = input<readonly ZonaPintada[]>([]);

  readonly accion = output<PlanCanvasAction>();

  /**
   * El rectángulo de cada zona pintada, en coordenadas del lienzo, con el sitio de su nombre. Una zona
   * por pasillo se pinta en sus celdas (`celdas`): aquí solo da el sitio del nombre (`area` falso).
   */
  protected readonly rectangulosDeZona = computed(() =>
    this.zonas().map((z) => {
      const porCaras = (z.caras?.length ?? 0) > 0;
      const esquinas = porCaras ? this.esquinasDeCaras(z.caras!) : z.puntos.map((p) => ({ X: p.X, Y: p.Y }));
      const xs = esquinas.map((p) => p.X);
      const ys = esquinas.map((p) => p.Y);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      const ancho = Math.max(...xs) - x;
      const fondo = Math.max(...ys) - y;
      return {
        id: z.idZone,
        nombre: z.nombre,
        clase:
          `zona-pintada zona-pintada--c${z.color}` +
          (z.actual ? ' zona-pintada--actual' : '') +
          (z.fija ? ' zona-pintada--fija' : ''),
        area: !porCaras,
        x,
        y: this.yDe(y, fondo),
        ancho,
        fondo,
        // El nombre, centrado y justo dentro del borde de arriba.
        nombreX: x + ancho / 2,
        nombreY: this.yDe(y + fondo) + this.tamanoDeNumero() * 1.2
      };
    })
  );

  /**
   * Una banda por cuarto (`Room` de pasillos y estanterías, 2026-11-27): el rectángulo que envuelve
   * todo lo suyo, con el nombre encima. Solo se pinta; no se pulsa.
   */
  protected readonly bandasDeCuarto = computed(() => {
    const mapa = this.map();
    const cajas = new Map<string, { x0: number; x1: number; y0: number; y1: number }>();
    const meter = (cuarto: string, x: number, y: number, mx: number, my: number) => {
      const c = cajas.get(cuarto);
      if (!c) cajas.set(cuarto, { x0: x - mx, x1: x + mx, y0: y - my, y1: y + my });
      else {
        c.x0 = Math.min(c.x0, x - mx);
        c.x1 = Math.max(c.x1, x + mx);
        c.y0 = Math.min(c.y0, y - my);
        c.y1 = Math.max(c.y1, y + my);
      }
    };

    for (const a of mapa.Aisles) {
      if (!a.Room) continue;
      const aLoLargoDeY = a.Rotation === 90;
      meter(a.Room, a.X, a.Y, (aLoLargoDeY ? a.Width : a.Length) / 2, (aLoLargoDeY ? a.Length : a.Width) / 2);
    }
    const fondo = mapa.ResolvedWith.ShelvingWidth;
    for (const u of mapa.ShelvingUnits) {
      if (!u.Room) continue;
      const acostado = u.Rotation === 90;
      meter(u.Room, u.CenterX, u.CenterY, (acostado ? u.Length : fondo) / 2, (acostado ? fondo : u.Length) / 2);
    }

    return [...cajas].map(([nombre, c], i) => ({
      nombre,
      clase: `cuarto cuarto--c${i % 2}`,
      x: c.x0,
      y: this.yDe(c.y0, c.y1 - c.y0),
      ancho: c.x1 - c.x0,
      fondo: c.y1 - c.y0,
      nombreX: (c.x0 + c.x1) / 2,
      nombreY: this.yDe(c.y1) - this.tamanoDeNumero() * 0.5
    }));
  });

  /**
   * La zona que se está situando, por pasillos. Con algo aquí el lienzo entra en <b>modo geocerca</b>:
   * los pasillos se pulsan (el primero y el último). Null es el lienzo de siempre.
   */
  readonly geocerca = input<GeocercaElegida | null>(null);

  /** Se pulsó un pasillo libre, por su número. */
  readonly pasilloPulsado = output<number>();

  /** El pasillo bajo el cursor en modo geocerca (null al salir), para enseñar lo que entraría. */
  readonly pasilloSobre = output<number | null>();

  /**
   * Por dónde pasó el robot, en metros del plano. Se dibuja dentro del espejo, como todo lo demás:
   * con la numeración hacia la izquierda se refleja junto al plano y sigue cayendo en su pasillo.
   */
  readonly ruta = input<readonly PuntoDelRecorrido[]>([]);
  /**
   * Varios trazos a la vez, cada uno con su color de zona (`--kibot-zona-N`): «Todo el recorrido» de
   * un inventario, un recorrido por zona (2026-12-03).
   */
  readonly rutas = input<readonly { id: string; color: number; puntos: readonly PuntoDelRecorrido[] }[]>([]);

  /** Dónde está el robot ahora, o en el instante que se repite. Null: no se dibuja. */
  readonly robot = input<RobotEnElPlano | null>(null);

  /** Los tramos del recorrido, coloreados sobre el eje de su pasillo según cómo quedaron. */
  readonly tramos = input<readonly TramoDelRecorrido[]>([]);

  /** Marcas numeradas sobre caras (las cajas que encontró una búsqueda). */
  readonly marcadores = input<readonly MarcadorEnElPlano[]>([]);

  /** Se pulsó una marca: devuelve su etiqueta, para elegir su fila en la tabla. */
  readonly marcadorPulsado = output<string>();

  /**
   * Cada marca en el centro de su celda. Si varias caen en la misma celda, se reparten a lo largo de
   * la cara para que se lean todas.
   */
  protected readonly marcasDibujadas = computed(() => {
    const unidades = new Map(this.map().ShelvingUnits.map((u) => [u.RackId, u]));
    const ancho = this.anchoBloque() / 2;
    const porCelda = new Map<string, number>();
    const lista = this.marcadores();
    const totales = new Map<string, number>();
    for (const m of lista) totales.set(`${m.rackId}-${m.side}`, (totales.get(`${m.rackId}-${m.side}`) ?? 0) + 1);

    return lista.flatMap((m) => {
      const u = unidades.get(m.rackId);
      if (!u) return [];
      const clave = `${m.rackId}-${m.side}`;
      const orden = porCelda.get(clave) ?? 0;
      porCelda.set(clave, orden + 1);
      const total = totales.get(clave) ?? 1;
      const c = celdaDe(u, { Side: m.side }, ancho);
      // Se reparten a lo largo de la celda: en Y en un rack de pie, en X en uno acostado.
      const enX = c.ancho > c.fondo;
      const cx = enX ? c.x + (c.ancho / (total + 1)) * (orden + 1) : c.x + c.ancho / 2;
      const y = enX ? c.y + c.fondo / 2 : c.y + (c.fondo / (total + 1)) * (orden + 1);
      return [{ ...m, cx, cy: this.yDe(y) }];
    });
  });

  protected readonly rutasDibujadas = computed(() =>
    this.rutas().map((r) => ({
      id: r.id,
      color: `var(--kibot-zona-${r.color})`,
      puntos: r.puntos.map((p) => `${p.x},${this.yDe(p.y)}`).join(' ')
    }))
  );

  protected readonly puntosDeRuta = computed(() =>
    this.ruta()
      .map((p) => `${p.x},${this.yDe(p.y)}`)
      .join(' ')
  );

  /**
   * La flecha del robot: un triángulo de tamaño fijo en pantalla, con la punta hacia donde mira. Se
   * calcula en metros del plano y luego se pasa a la Y de la pantalla, punto a punto: girarla con
   * un `rotate` tras invertir la Y la haría mirar al revés.
   */
  protected readonly flechaDelRobot = computed(() => {
    const r = this.robot();
    if (r === null) return null;
    const largo = this.trazo() * 30;
    const h = r.heading ?? Math.PI / 2;
    const punta = { x: r.x + largo * Math.cos(h), y: r.y + largo * Math.sin(h) };
    const izquierda = { x: r.x + largo * 0.6 * Math.cos(h + 2.4), y: r.y + largo * 0.6 * Math.sin(h + 2.4) };
    const derecha = { x: r.x + largo * 0.6 * Math.cos(h - 2.4), y: r.y + largo * 0.6 * Math.sin(h - 2.4) };
    return {
      cx: r.x,
      cy: this.yDe(r.y),
      conRumbo: r.heading !== null,
      puntos: [punta, izquierda, derecha].map((p) => `${p.x},${this.yDe(p.y)}`).join(' ')
    };
  });

  /** Cada tramo, como una línea sobre el eje de su pasillo: de `.1` a `.I` o de `.S` a `.3`. */
  protected readonly lineasDeTramo = computed(() => {
    const porPasillo = new Map(this.pasillos().map((a) => [a.AisleId, a]));
    return this.tramos().flatMap((t) => {
      if (t.p1 && t.pi) {
        const [x1, y1] = t.p1;
        const [x2, y2] = t.pi;
        return [{ id: `${t.aisleId}-${t.tramo}`, estado: t.estado, x1, y1: this.yDe(y1), x2, y2: this.yDe(y2) }];
      }
      const pasillo = porPasillo.get(t.aisleId);
      if (!pasillo) return [];
      const ancla = (codigo: string) => pasillo.Anchors.find((a) => codigoDeAncla(a) === codigo);
      const [desde, hasta] = t.tramo.toUpperCase() === 'SUPERIOR' ? [ancla('S'), ancla('3')] : [ancla('1'), ancla('I')];
      if (!desde || !hasta) return [];
      return [
        {
          id: `${t.aisleId}-${t.tramo}`,
          estado: t.estado,
          x1: desde.X,
          y1: this.yDe(desde.Y),
          x2: hasta.X,
          y2: this.yDe(hasta.Y)
        }
      ];
    });
  });

  private readonly clavesResaltadas = computed(
    () => new Set(this.resaltadas().map((c) => `${c.rackId}-${c.side}`))
  );

  protected readonly hayResaltado = computed(() => this.clavesResaltadas().size > 0);

  /** El color de zona de cada cara de una zona por pasillo, para pintar sus celdas. */
  private readonly colorDeCara = computed(() => {
    const colores = new Map<string, number>();
    for (const z of this.zonas()) for (const c of z.caras ?? []) colores.set(`${c.rackId}-${c.side}`, z.color);
    return colores;
  });

  /** Las esquinas de las celdas de esas caras, en metros del plano. */
  private esquinasDeCaras(caras: readonly CaraResaltada[]): { X: number; Y: number }[] {
    const ancho = this.anchoBloque() / 2;
    const porRack = new Map(this.map().ShelvingUnits.map((u) => [u.RackId, u] as const));
    return caras.flatMap((c) => {
      const u = porRack.get(c.rackId);
      if (!u) return [];
      const celda = celdaDe(u, { Side: c.side }, ancho);
      return [
        { X: celda.x, Y: celda.y },
        { X: celda.x + celda.ancho, Y: celda.y + celda.fondo }
      ];
    });
  }

  private readonly svg = viewChild<ElementRef<SVGSVGElement>>('lienzo');

  /** Lo que mide el lienzo en pantalla, en píxeles. Cambia con la ventana, no con el plano. */
  private readonly enPantalla = signal<{ ancho: number; alto: number } | null>(null);

  constructor() {
    const destroyRef = inject(DestroyRef);
    let observador: ResizeObserver | null = null;

    effect(() => {
      const svg = this.svg()?.nativeElement;
      if (!svg || observador) return;

      // Una medida ya, sin esperar al observador: con la página en segundo plano no avisa hasta
      // que vuelve a pintarse, y mientras tanto todo se dibujaba a la escala de reserva.
      this.medir();
      if (typeof ResizeObserver === 'undefined') return;

      observador = new ResizeObserver(([entrada]) =>
        this.enPantalla.set({ ancho: entrada.contentRect.width, alto: entrada.contentRect.height })
      );
      observador.observe(svg);
    });

    destroyRef.onDestroy(() => observador?.disconnect());
  }

  /** Mide el lienzo en pantalla. Una medida de cero (lienzo oculto) no se guarda. */
  private medir(): void {
    const r = this.svg()?.nativeElement.getBoundingClientRect();
    if (r && r.width > 10 && r.height > 10) this.enPantalla.set({ ancho: r.width, alto: r.height });
  }

  /**
   * Cuántos metros del plano caben en un píxel de pantalla. El SVG se ajusta para que quepa todo
   * (<c>meet</c>), así que manda el lado que más aprieta. Null hasta que el lienzo se ha medido.
   */
  private readonly metrosPorPixel = computed(() => {
    const t = this.enPantalla();
    const v = this.vista();
    if (!t || t.ancho <= 0 || t.alto <= 0) return null;
    // Sobre lo que se VE, no el plano entero: con zoom un píxel son menos metros, y así los trazos
    // y los textos siguen midiendo lo mismo en pantalla.
    return Math.max(v.ancho / t.ancho, v.alto / t.alto);
  });

  protected readonly largos = LARGOS_DE_BLOQUE;
  protected readonly largoElegido = signal<LargoDeBloque>(13);

  protected readonly arrastrando = signal<PiezaDelPlano | null>(null);
  protected readonly huecoActivo = signal<string | null>(null);

  /**
   * Dónde está el cursor mientras se arrastra, en píxeles de pantalla. La pieza lo acompaña: sin
   * eso, arrastrar no se veía y parecía que el botón no hacía nada hasta soltar.
   */
  protected readonly cursor = signal<{ x: number; y: number } | null>(null);

  /** Qué dice la pieza que se arrastra: si cae en un sitio, o dónde buscarlo. */
  protected readonly textoDelArrastre = computed(() => {
    const pieza = this.arrastrando();
    if (pieza === null) return '';
    if (this.huecoActivo() !== null) return 'Suelta para colocarlo';
    if (pieza === 'borde') {
      return this.filaNueva() === null
        ? `No caben: ${this.racksNuevos()} racks de 2,74 m miden ${enMetros(this.racksNuevos() * LARGO_DE_RACK_DE_BORDE)}; sube el largo total o quítalo`
        : 'Llévalo encima de los .3, debajo de los .1 o junto a un bloque';
    }
    return pieza === 'muro'
      ? 'Llévalo a una zona marcada: junto a un pasillo, arriba o abajo'
      : 'Llévalo a una zona marcada del plano';
  });
  protected readonly bloqueActivo = signal<string | null>(null);

  // --- el marco de anclas ---------------------------------------------------------------------

  /**
   * El lienzo. Mientras se arrastra un borde crece por arriba y por abajo lo que ocuparía uno: sus
   * huecos van fuera de la rejilla, y sin esto quedaban fuera de la vista.
   */
  protected readonly plano = computed(() => {
    const p = this.map().Plane;
    if (this.arrastrando() !== 'borde') return p;
    const extra =
      this.anchoPasillo() +
      Math.max(this.anchoBloque() / 2, this.largoTotalDelNuevo()) +
      this.anchoPasillo();
    return { ...p, Y: p.Y - extra, Depth: p.Depth + 2 * extra };
  });
  protected readonly pasillos = computed(() => this.map().Aisles);
  protected readonly muros = computed(() => this.map().Walls ?? []);
  protected readonly sinPasillos = computed(() => this.pasillos().length === 0);

  /**
   * Las tres alturas del plano, calculadas igual que en el backend.
   *
   * <p>El hueco de la transversal <b>solo existe si hay dos tramos</b>: con uno solo sería alargar
   * el pasillo por un pasaje que no está.</p>
   */
  protected readonly marco = computed(() => {
    const r = this.rejilla();
    const dosTramos = r.inferior > 0 && r.superior > 0;

    const finInferior = r.inferior * r.largoSegmento;
    const inicioSuperior = finInferior + (dosTramos ? r.hueco : 0);
    const total = inicioSuperior + r.superior * r.largoSegmento;

    return {
      finInferior,
      inicioSuperior,
      total,
      dosTramos
    };
  });

  // --- zoom y desplazamiento ----------------------------------------------------------------

  /** Cuánto se acerca: 1 es el plano entero. Lo cambian los botones, nada más. */
  protected readonly zoom = signal(1);

  /**
   * El centro de lo que se ve, en coordenadas del SVG. Null es el centro del plano: así, mientras
   * no se mueva, sigue al plano aunque crezca.
   */
  private readonly centro = signal<{ x: number; y: number } | null>(null);

  /** Lo que se ve del plano: entero con zoom 1, o un trozo alrededor del centro. */
  private readonly vista = computed(() => {
    const p = this.plano();
    const z = this.zoom();
    const ancho = p.Width / z;
    const alto = p.Depth / z;

    // El centro no puede alejarse tanto que la vista se salga del plano.
    const c = this.centro() ?? { x: p.X + p.Width / 2, y: p.Y + p.Depth / 2 };
    const cx = Math.min(Math.max(c.x, p.X + ancho / 2), p.X + p.Width - ancho / 2);
    const cy = Math.min(Math.max(c.y, p.Y + alto / 2), p.Y + p.Depth - alto / 2);

    return { x: cx - ancho / 2, y: cy - alto / 2, ancho, alto };
  });

  protected readonly viewBox = computed(() => {
    const v = this.vista();
    return `${v.x} ${v.y} ${v.ancho} ${v.alto}`;
  });

  protected readonly ampliado = computed(() => this.zoom() > 1);

  protected acercar(): void {
    this.medir();
    this.zoom.set(Math.min(this.zoom() * 1.5, ZOOM_MAXIMO));
  }

  protected alejar(): void {
    this.medir();
    const z = Math.max(this.zoom() / 1.5, 1);
    this.zoom.set(z < 1.01 ? 1 : z);
    if (z < 1.01) this.centro.set(null);
  }

  protected ajustar(): void {
    this.zoom.set(1);
    this.centro.set(null);
  }

  /** Desde dónde se está moviendo el lienzo con el ratón, si se está moviendo. */
  private desplazando: { x: number; y: number; centro: { x: number; y: number } } | null = null;

  /**
   * Si lo último fue mover el lienzo. El clic que llega al soltar no debe seleccionar el bloque
   * sobre el que se empezó a arrastrar.
   */
  private seMovio = false;

  /** Empezar a mover el lienzo: solo con zoom, y nunca mientras se arrastra una pieza. */
  protected empezarAMover(evento: PointerEvent): void {
    this.seMovio = false;
    if (!this.ampliado() || this.arrastrando() !== null || evento.button !== 0) return;

    const v = this.vista();
    this.desplazando = { x: evento.clientX, y: evento.clientY, centro: { x: v.x + v.ancho / 2, y: v.y + v.alto / 2 } };
  }

  private moverLienzo(evento: PointerEvent): void {
    const d = this.desplazando;
    // La escala de este instante, del propio SVG: no depende de que el lienzo ya se haya medido.
    const ctm = this.svg()?.nativeElement.getScreenCTM();
    const m = ctm && ctm.a > 0 ? 1 / ctm.a : this.metrosPorPixel();
    if (d === null || m === null) return;

    const dx = evento.clientX - d.x;
    const dy = evento.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) this.seMovio = true;

    // Arrastrar hacia la derecha trae lo de la izquierda: el centro va al revés que el ratón. El
    // viewBox está fuera del grupo en espejo, así que esto vale con espejo o sin él.
    this.centro.set({ x: d.centro.x - dx * m, y: d.centro.y - dy * m });
  }

  private readonly espejoY = computed(() => 2 * this.plano().Y + this.plano().Depth);

  /**
   * Si el plano impreso numera los pasillos hacia la izquierda (el cooler 2 del 7000). Entonces se
   * dibuja en espejo en X para que se vea como el plano del cliente y el del robot. <b>Solo el
   * dibujo</b>: las coordenadas del mapa, y con ellas las direcciones y las geocercas, no cambian.
   */
  protected readonly espejo = computed(() => this.map().AisleNumberingTowards === 'izquierda');

  private readonly ejeDelEspejo = computed(() => 2 * this.plano().X + this.plano().Width);

  /** El espejo de todo el dibujo, o nada. */
  protected readonly transformacionEspejo = computed(() =>
    this.espejo() ? `matrix(-1 0 0 1 ${this.ejeDelEspejo()} 0)` : null
  );

  /** Endereza un texto que el espejo dejaría al revés, girándolo sobre su propia X. */
  protected derecho(x: number): string | null {
    return this.espejo() ? `matrix(-1 0 0 1 ${2 * x} 0)` : null;
  }

  /** Dónde van las notas de las anclas del marco: en el borde por el que empieza la numeración. */
  protected readonly xDeNota = computed(() => this.plano().X + this.trazo() * 12);

  /** De una Y del plano a la Y de la pantalla. <c>alto</c> es el de la figura que se dibuja. */
  protected yDe(y: number, alto = 0): number {
    return this.espejoY() - y - alto;
  }

  /**
   * La unidad de todo lo que se dibuja <b>encima</b> del plano —grosor de líneas, puntos de las
   * anclas, muros, el eje de la calle—, en metros, para que en pantalla mida siempre lo mismo.
   *
   * <p>El plano se ajusta para caber entero, y eso está bien; lo que no puede es que, al ajustarse,
   * los trazos y los puntos crezcan o encojan con él. Hasta que el lienzo se ha medido, la cuenta
   * vieja, proporcional al plano.</p>
   */
  protected readonly trazo = computed(() => {
    const m = this.metrosPorPixel();
    return m === null ? Math.max(this.vista().ancho, this.vista().alto) / 900 : PIXELES_DE_TRAZO * m;
  });

  protected readonly anchoPasillo = computed(() => this.pasillos()[0]?.Width ?? 1.6);
  protected readonly anchoBloque = computed(() => this.map().ResolvedWith.ShelvingWidth);
  protected readonly paso = computed(() => this.anchoPasillo() + this.anchoBloque());

  /**
   * El cuerpo de letra de las anclas (.1 .I .S .3), en metros del plano, para que en pantalla mida
   * <b>siempre lo mismo</b>.
   *
   * <p>Antes iba proporcional al lado mayor del plano: una bodega más ancha que cabía por el alto
   * no se dibujaba más pequeña, pero sus letras sí crecían. Ahora sale de lo que mide el lienzo en
   * pantalla; hasta que se mide, la cuenta vieja.</p>
   */
  protected readonly tamanoDeAncla = computed(() => {
    const m = this.metrosPorPixel();
    return m === null ? Math.max(this.vista().ancho, this.vista().alto) / 22 : PIXELES_DE_ANCLA * m;
  });

  /** El número de cada pasillo, también de tamaño fijo en pantalla. */
  protected readonly tamanoDeNumero = computed(() => {
    const m = this.metrosPorPixel();
    return m === null ? this.vista().ancho / 90 : PIXELES_DE_NUMERO * m;
  });

  /** La raya del eje de la calle, en metros, para que no cambie de grosor con el zoom. */
  protected readonly rayaDelEje = computed(() => `${this.trazo() * 14} ${this.trazo() * 10}`);

  protected readonly anchoPasilloTexto = computed(() => enMetros(this.anchoPasillo()));
  protected readonly anchoBloqueTexto = computed(() => enMetros(this.anchoBloque()));

  // --- lo que se dibuja -----------------------------------------------------------------------

  /**
   * Los pasillos y las franjas de los bordes, con su eje. La franja de un borde horizontal corre en X,
   * así que su eje también.
   */
  protected readonly pasillosDibujables = computed(() =>
    this.pasillos().map((a) => {
      const r = rectanguloDePasillo(a);
      return {
        id: a.AisleId,
        ...r,
        borde: !!a.Section,
        eje: vertical(a)
          ? { x1: a.X, y1: r.y, x2: a.X, y2: r.y + r.fondo }
          : { x1: r.x, y1: a.Y, x2: r.x + r.ancho, y2: a.Y }
      };
    })
  );

  /**
   * Los tramos de borde: su código junto a la franja y sus dos anclas, `pC2.1` y `pC2.i`, que es
   * como se nombran en una zona y como las dice el robot. La caja abarca franja y racks: es lo que
   * se pulsa para editarlo o para elegirlo como zona.
   */
  protected readonly bordesDibujados = computed(() => {
    const medio = this.anchoBloque() / 2;
    const unidades = this.map().ShelvingUnits;
    return this.pasillos()
      .filter((a) => !!a.Section)
      .map((a) => {
        const codigo = a.Section as string;
        const r = rectanguloDePasillo(a);
        const racks = unidades.filter((u) => u.Faces.some((f) => f.AisleId === a.AisleId));
        const celdas = racks.map((u) => celdaDe(u, u.Faces[0], medio));
        const xs = celdas.flatMap((c) => [c.x, c.x + c.ancho]).concat([r.x, r.x + r.ancho]);
        const ys = celdas.flatMap((c) => [c.y, c.y + c.fondo]).concat([r.y, r.y + r.fondo]);
        const caja = {
          x: Math.min(...xs),
          y: Math.min(...ys),
          ancho: Math.max(...xs) - Math.min(...xs),
          fondo: Math.max(...ys) - Math.min(...ys)
        };
        const anclas = a.Anchors.map((p) => ({
          id: `${codigo}.${codigoDeAncla(p)}`,
          codigo: codigoDeAncla(p).toUpperCase(),
          texto: `p${codigo}.${codigoDeAncla(p).toLowerCase()}`,
          x: p.X,
          y: p.Y
        }));
        const uno = anclas.find((p) => p.codigo === '1');
        const ii = anclas.find((p) => p.codigo === 'I');
        return {
          codigo,
          racks: racks.length,
          vertical: vertical(a),
          caja,
          centro: { x: a.X, y: a.Y },
          anclas,
          // Se recorre siempre de su .i a su .1 (2026-12-02): es la orden que manda la nube.
          recorrido: uno && ii ? `${ii.texto} → ${uno.texto}` : '',
          largoTotal: a.Length,
          hueco: huecoDelSegmento1(racks, celdas, uno ?? null, vertical(a))
        };
      });
  });

  /**
   * Cada estantería, partida en sus <b>dos celdas</b>.
   *
   * <p>Es lo que de verdad hay: un bloque son dos filas espalda contra espalda, y cada una se
   * atiende desde un pasillo distinto. Dibujarlo como un rectángulo liso escondía justo eso.</p>
   */
  protected readonly celdas = computed(() => {
    const ancho = this.anchoBloque() / 2;
    // Con zonas pintadas por caras, lo que no es de ninguna va en neutro: si no, el color de las celdas
    // se confunde con el de varias zonas.
    const hayZonas = this.colorDeCara().size > 0;

    return this.map().ShelvingUnits.flatMap((u) =>
      u.Faces.map((f) => ({
        id: `${u.RackId}-${f.Side}`,
        ...celdaDe(u, f, ancho),
        borde: esCaraDeBorde(f),
        huerfana: f.AisleId === null,
        resaltada: this.clavesResaltadas().has(`${u.RackId}-${f.Side}`),
        zona: this.colorDeCara().get(`${u.RackId}-${f.Side}`) ?? null,
        fuera: hayZonas && !this.colorDeCara().has(`${u.RackId}-${f.Side}`)
      }))
    );
  });

  /** Los bloques, agrupados por su X y por el tramo al que pertenecen sus caras. */
  protected readonly bloques = computed<Bloque[]>(() => {
    const porX = new Map<number, { inferior: number; superior: number; x: number }>();

    const m = this.marco();

    // Los racks de un borde no son de ningún bloque: van fuera de la rejilla.
    for (const unidad of this.map().ShelvingUnits.filter((u) => !esRackDeBorde(u))) {
      const clave = Math.round(unidad.CenterX * 100);
      const actual = porX.get(clave) ?? { inferior: 0, superior: 0, x: unidad.CenterX };

      // El tramo se deduce de DÓNDE está, no de lo que diga su cara: una estantería sin pasillo al
      // lado no tiene dirección todavía —ni tramo ni lado— y aun así hay que saber en qué mitad
      // está para poder añadirle la otra.
      if (unidad.CenterY < m.inicioSuperior) actual.inferior++;
      else actual.superior++;

      porX.set(clave, actual);
    }

    const numerados = this.pasillos()
      .map((a) => ({ x: a.X, n: a.Number }))
      .filter((a) => a.n !== null)
      .sort((a, b) => a.x - b.x);

    return [...porX.values()]
      .sort((a, b) => a.x - b.x)
      .map((b) => {
        const izquierda = numerados.filter((a) => a.x < b.x).at(-1)?.n ?? null;
        const derecha = numerados.find((a) => a.x > b.x)?.n ?? null;

        const donde: SitioDelBloque =
          izquierda !== null && derecha !== null
            ? ([izquierda, derecha] as const)
            : izquierda === null
              ? 'inicio'
              : 'fin';

        return {
          id: `b-${Math.round(b.x * 100)}`,
          donde,
          etiqueta:
            typeof donde === 'string'
              ? 'Bloque contra el muro'
              : `Bloque entre P${donde[0]} y P${donde[1]}`,
          x: b.x - this.anchoBloque() / 2,
          ancho: this.anchoBloque(),
          inferior: b.inferior,
          superior: b.superior
        };
      });
  });

  /**
   * Lo que ocupa la rejilla en Y: del `.1` al más alto del marco y de sus racks. Es la columna que se
   * pulsa para editar un bloque; el inventario entero ya no vale, porque incluye los bordes.
   */
  protected readonly rejillaY = computed(() => {
    const deLaRejilla = this.map().ShelvingUnits.filter((u) => !esRackDeBorde(u));
    const arriba = Math.max(this.marco().total, ...deLaRejilla.map((u) => u.CenterY + u.Length / 2));
    const abajo = Math.min(0, ...deLaRejilla.map((u) => u.CenterY - u.Length / 2));
    return { desde: abajo, alto: arriba - abajo };
  });

  protected readonly bloqueSeleccionado = computed(
    () => this.bloques().find((b) => b.id === this.bloqueActivo()) ?? null
  );

  // Las de los bordes van aparte, con su etiqueta (`bordesDibujados`).
  protected readonly anclas = computed(() =>
    this.pasillos().filter((a) => !a.Section).flatMap((a) =>
      a.Anchors.map((p) => {
        const codigo = codigoDeAncla(p);
        return {
          id: `${a.AisleId}.${codigo}`,
          x: p.X,
          y: p.Y,
          codigo,
          // .I y .S a los lados de la transversal; .2 era la transversal en los planos viejos.
          juntoATransversal: codigo === 'I' || codigo === 'S' || codigo === '2'
        };
      })
    )
  );

  // --- elegir una geocerca --------------------------------------------------------------------

  protected readonly eligiendoGeocerca = computed(() => this.geocerca() !== null);

  /**
   * Los pasillos que se pueden pulsar en modo geocerca: la calle entera es la zona de toque. Los
   * elegidos se ven marcados (del primero al último) y los de otra zona, bloqueados.
   */
  protected readonly pasillosElegibles = computed(() => {
    const g = this.geocerca();
    if (g === null) return [];
    const bloqueados = new Set(g.bloqueados ?? []);
    const extremos = [g.desde, g.hasta].filter((n): n is number => n !== null);
    const lo = extremos.length ? Math.min(...extremos) : null;
    const hi = extremos.length ? Math.max(...extremos) : null;
    return this.pasillos()
      .filter((a) => a.Number !== null)
      .map((a) => {
        const numero = a.Number as number;
        return {
          id: a.AisleId,
          numero,
          x: a.X - a.Width / 2,
          y: a.Y - a.Length / 2,
          ancho: a.Width,
          fondo: a.Length,
          elegido: lo !== null && hi !== null && numero >= lo && numero <= hi,
          bloqueado: bloqueados.has(numero)
        };
      });
  });

  protected pulsarPasillo(numero: number, bloqueado: boolean, evento: Event): void {
    evento.stopPropagation();
    if (!bloqueado) this.pasilloPulsado.emit(numero);
  }

  protected sobrePasillo(numero: number | null): void {
    this.pasilloSobre.emit(numero);
  }

  protected readonly marcasX = computed(() => this.marcas(this.plano().X, this.plano().Width));
  protected readonly marcasY = computed(() => this.marcas(this.plano().Y, this.plano().Depth));

  protected readonly numeros = computed(() =>
    this.pasillos()
      .filter((a) => a.Number !== null)
      .map((a) => ({ id: a.AisleId, numero: a.Number as number, x: a.X, y: a.Y - a.Length / 2 }))
  );

  // --- los huecos donde encaja lo que arrastras -----------------------------------------------

  protected readonly huecos = computed<Hueco[]>(() => {
    const pieza = this.arrastrando();
    if (pieza === null) return [];
    if (pieza === 'muro') return this.huecosDeMuro();
    if (pieza === 'pasillo') return this.huecosDePasillo();
    if (pieza === 'borde') return this.huecosDeBorde();
    return this.huecosDeBloque();
  });

  /** Lo que ocuparía el borde bajo el cursor, para verlo entero antes de soltarlo. */
  protected readonly previaActiva = computed(() => {
    const id = this.huecoActivo();
    const hueco = id === null ? null : this.huecos().find((h) => h.id === id);
    return hueco?.previa ? { ...hueco.previa, racks: hueco.previaRacks ?? [], hueco: hueco.previaHueco ?? null } : null;
  });

  // --- tramos de borde (2026-11-26) -----------------------------------------------------------

  /** El código del borde que se va a poner. Vacío: el sugerido. */
  protected readonly codigoNuevo = signal('');
  /** Cuántos racks lleva. Un rack acostado es un segmento. */
  protected readonly racksNuevos = signal(3);
  /** Cuántos pasillos cubre uno horizontal, contando el primero y el último. */
  protected readonly pasillosQueCubre = signal(4);
  /** Lo que mide cada rack de un borde, para el texto de ayuda. */
  protected readonly largoRack = LARGO_DE_RACK_DE_BORDE;
  /** Los metros entre su `.1` y su `.i`, si son más que los racks (C2: 14,4). Nulo: racks × 2,74 m. */
  protected readonly largoTotalNuevo = signal<number | null>(null);

  /** Cómo quedaría el borde nuevo; nulo si sus racks no caben en el largo total pedido. */
  protected readonly filaNueva = computed(() => filaDeBorde(this.racksNuevos(), this.largoTotalNuevo()));
  private readonly largoTotalDelNuevo = computed(
    () => this.filaNueva()?.largoTotal ?? this.racksNuevos() * LARGO_DE_RACK_DE_BORDE
  );

  protected readonly codigoSugerido = computed(() => codigoLibre(this.bordesDibujados().map((b) => b.codigo)));
  private readonly codigoDelBorde = computed(() => this.codigoNuevo().trim().toUpperCase() || this.codigoSugerido());

  protected ponerCodigoNuevo(valor: string): void {
    this.codigoNuevo.set(valor);
  }

  protected ponerRacksNuevos(valor: string): void {
    const n = Math.round(Number(valor));
    if (n >= 1 && n <= 40) this.racksNuevos.set(n);
  }

  protected ponerPasillosQueCubre(valor: string): void {
    const n = Math.round(Number(valor));
    if (n >= 2 && n <= 40) this.pasillosQueCubre.set(n);
  }

  /** Vacío deja el largo total en racks × 2,74 m, sin hueco. Admite coma decimal. */
  protected ponerLargoTotalNuevo(valor: string): void {
    const limpio = valor.trim().replace(',', '.');
    if (limpio === '') {
      this.largoTotalNuevo.set(null);
      return;
    }
    const n = Number(limpio);
    if (Number.isFinite(n) && n > 0) this.largoTotalNuevo.set(n);
  }

  /**
   * Dónde puede ir un borde nuevo:
   *
   * <ul>
   *   <li><b>En horizontal</b>, encima de los <c>.3</c> o debajo de los <c>.1</c>: un hueco por
   *     pasillo de arranque, y lo que ocuparía —de ese pasillo a los que cubre— se ve al pasar por
   *     encima.</li>
   *   <li><b>En vertical</b>, debajo o encima de un bloque, en la mitad del pasillo hacia el que mira:
   *     la cara da a la línea de ese pasillo, que es por donde pasa el robot.</li>
   * </ul>
   *
   * <p>No se ofrece donde ya hay un borde. El resto lo revisa el backend al previsualizar.</p>
   */
  private huecosDeBorde(): Hueco[] {
    const numerados = this.pasillos()
      .filter((a) => a.Number !== null)
      .sort((a, b) => a.X - b.X);
    const fila = this.filaNueva();
    // Si los racks no caben en el largo total pedido, no hay dónde ponerlo: el backend lo rechazaría.
    if (numerados.length === 0 || fila === null) return [];

    const m = this.marco();
    const anchoP = this.anchoPasillo();
    const medio = this.anchoBloque() / 2;
    const codigo = this.codigoDelBorde();
    const segmentos = this.racksNuevos();
    const largoTotal = this.largoTotalNuevo();
    const total = fila.largoTotal;
    const ocupado = this.bordesDibujados().map((b) => b.caja);
    const libre = (r: { x: number; y: number; ancho: number; fondo: number }) => !ocupado.some((c) => seSolapan(c, r));
    const salida: Hueco[] = [];
    const conLargo = (borde: PlanBorde): PlanBorde => (largoTotal === null ? borde : { ...borde, largoTotal });

    // Horizontal: la franja pegada a la rejilla y la fila de racks más allá. Como en el backend, el .i
    // queda a racks × 2,74 m del pasillo de `desde` y el .1 a largoTotal del .i.
    const n = this.pasillosQueCubre();
    const alto = anchoP + medio;
    for (let i = 0; i + n - 1 < numerados.length; i++) {
      const a = numerados[i];
      const b = numerados[i + n - 1];
      const rango = { desde: a.Number as number, hasta: b.Number as number };
      const x1 = a.X + segmentos * LARGO_DE_RACK_DE_BORDE - total;
      for (const lado of ['sobre', 'bajo'] as const) {
        const y = lado === 'sobre' ? m.total : -alto;
        const yRacks = lado === 'sobre' ? m.total + anchoP : -alto;
        const previa = { x: x1, y, ancho: total, fondo: alto };
        if (!libre(previa)) continue;
        salida.push({
          id: `borde-${lado}-${rango.desde}`,
          x: a.X - this.paso() / 2,
          y,
          ancho: this.paso(),
          fondo: alto,
          previa,
          previaRacks: fila.racks.map((r) => ({ x: x1 + r.desde, y: yRacks, ancho: r.hasta - r.desde, fondo: medio })),
          previaHueco: fila.hueco > 0 ? { x: x1, y: yRacks, ancho: fila.hueco, fondo: medio } : null,
          accion: { tipo: 'anadir-borde', borde: conLargo({ codigo, [lado]: rango, segmentos }) }
        });
      }
    }

    // Vertical: bajo o sobre un bloque entre dos pasillos, en la mitad que da al pasillo elegido. El .i
    // queda junto a la rejilla y el .1 lejos, a largoTotal de él.
    const conBloque = (c: Columna) =>
      this.bloques().some((bl) => bl.x + bl.ancho / 2 > c.x && bl.x + bl.ancho / 2 < c.x + c.ancho);
    for (const c of this.columnas()) {
      if (typeof c.donde === 'string' || c.deMuro || !conBloque(c)) continue;
      const par = c.donde as readonly [number, number];
      for (const lado of ['bajoBloque', 'sobreBloque'] as const) {
        const bajo = lado === 'bajoBloque';
        const y = bajo ? -anchoP - total : m.total + anchoP;
        // De metros desde el .1 a la Y del plano: abajo el .1 es lo más bajo; arriba, lo más alto.
        const tramoEnY = (desde: number, hasta: number) =>
          bajo ? { y: y + desde, fondo: hasta - desde } : { y: y + total - hasta, fondo: hasta - desde };
        for (const hacia of par) {
          const x = hacia === par[0] ? c.x : c.x + c.ancho / 2;
          const previa = { x, y, ancho: c.ancho / 2, fondo: total };
          if (!libre(previa)) continue;
          salida.push({
            id: `borde-${lado}-${par[0]}-${par[1]}-${hacia}`,
            x,
            y,
            ancho: c.ancho / 2,
            fondo: total,
            previa,
            previaRacks: fila.racks.map((r) => ({ x, ancho: c.ancho / 2, ...tramoEnY(r.desde, r.hasta) })),
            previaHueco: fila.hueco > 0 ? { x, ancho: c.ancho / 2, ...tramoEnY(0, fila.hueco) } : null,
            accion: {
              tipo: 'anadir-borde',
              borde: conLargo({ codigo, [lado]: [par[0], par[1]], caraHacia: hacia, segmentos })
            }
          });
        }
      }
    }

    return salida;
  }

  /** El borde que se está editando, por su código. */
  protected readonly bordeActivo = signal<string | null>(null);

  protected readonly bordeSeleccionado = computed(
    () => this.bordesDibujados().find((b) => b.codigo === this.bordeActivo()) ?? null
  );

  /**
   * Lo que se pulsa de cada borde: para editarlo dibujando, o para elegirlo como zona. En modo
   * geocerca los que ya son de otra zona salen bloqueados.
   */
  protected readonly bordesPulsables = computed(() => {
    const g = this.geocerca();
    if (g === null && !this.editable()) return [];
    const bloqueados = new Set(g?.bordesBloqueados ?? []);
    return this.bordesDibujados().map((b) => ({
      codigo: b.codigo,
      caja: b.caja,
      activo: g === null && b.codigo === this.bordeActivo(),
      elegido: g !== null && g.seccion === b.codigo,
      bloqueado: g !== null && bloqueados.has(b.codigo),
      titulo:
        g !== null
          ? `Borde ${b.codigo}${bloqueados.has(b.codigo) ? ' · ya es de otra zona' : ' · pulsa para elegirlo'}`
          : `Borde ${b.codigo} · ${b.racks} racks — pulsa para editarlo`
    }));
  });

  /** Se pulsó un borde en modo geocerca, por su código. */
  readonly bordePulsado = output<string>();

  protected pulsarBorde(codigo: string, bloqueado: boolean, evento: Event): void {
    evento.stopPropagation();
    if (this.geocerca() !== null) {
      if (!bloqueado) this.bordePulsado.emit(codigo);
      return;
    }
    if (!this.editable() || this.seMovio) return;
    this.bloqueActivo.set(null);
    this.bordeActivo.set(this.bordeActivo() === codigo ? null : codigo);
  }

  protected editarBorde(codigo: string, nuevoCodigo: string, segmentos: number): void {
    const limpio = nuevoCodigo.trim().toUpperCase();
    if (!limpio || segmentos < 1) return;
    this.accion.emit({ tipo: 'editar-borde', codigo, nuevoCodigo: limpio, segmentos });
    if (limpio !== codigo) this.bordeActivo.set(limpio);
  }

  /**
   * Cambia los metros entre el `.1` y el `.i` de un borde. Vacío los quita (racks × 2,74 m). Si los
   * racks no caben, no se pide: el backend lo rechazaría.
   */
  protected editarLargoTotal(codigo: string, segmentos: number, valor: string): void {
    const limpio = valor.trim().replace(',', '.');
    const largoTotal = limpio === '' ? null : Number(limpio);
    if (largoTotal !== null && (!Number.isFinite(largoTotal) || filaDeBorde(segmentos, largoTotal) === null)) return;
    this.accion.emit({ tipo: 'editar-borde', codigo, nuevoCodigo: codigo, segmentos, largoTotal });
  }

  protected quitarBorde(codigo: string): void {
    this.accion.emit({ tipo: 'quitar-borde', codigo });
    this.bordeActivo.set(null);
  }

  /**
   * Las columnas de la rejilla, de izquierda a derecha: la de antes del primer pasillo, una entre
   * cada dos y la de después del último.
   *
   * <p><b>Todo sale del mapa que se dibuja</b>, nunca del plano escrito: si los dos no coinciden —un
   * backend que todavía no entiende los muros de columna los ignora sin error—, las sombras tienen
   * que caer sobre lo que se ve. Entre dos pasillos la columna se mide: más estrecha que un bloque es
   * de muro. En los extremos lo dicen los muros del mapa por su id (<c>MI.</c>, <c>MF.</c>).</p>
   */
  protected readonly columnas = computed<Columna[]>(() => {
    const pasillos = this.pasillos()
      .filter((a) => a.Number !== null)
      .sort((a, b) => a.X - b.X);
    if (pasillos.length === 0) return [];

    const mitad = this.anchoPasillo() / 2;
    const bloque = this.anchoBloque();

    const muroDe = (prefijo: string) => this.muros().find((w) => w.WallId.startsWith(prefijo)) ?? null;
    const inicial = muroDe('MI.');
    const final = muroDe('MF.');

    const primero = pasillos[0];
    const ultimo = pasillos[pasillos.length - 1];
    const anchoInicial = inicial?.Thickness ?? bloque;
    const anchoFinal = final?.Thickness ?? bloque;

    const salida: Columna[] = [
      { id: 'inicio', donde: 'inicio', x: primero.X - mitad - anchoInicial, ancho: anchoInicial, deMuro: inicial !== null }
    ];

    for (let i = 0; i + 1 < pasillos.length; i++) {
      const a = pasillos[i];
      const b = pasillos[i + 1];
      const x = a.X + mitad;
      const ancho = b.X - mitad - x;
      salida.push({
        id: `e${a.Number}-${b.Number}`,
        donde: [a.Number as number, b.Number as number] as const,
        x,
        ancho,
        deMuro: ancho < bloque - 0.01
      });
    }

    salida.push({ id: 'fin', donde: 'fin', x: ultimo.X + mitad, ancho: anchoFinal, deMuro: final !== null });
    return salida;
  });

  /**
   * Las franjas donde se suelta algo que corre por tramos, como un pasillo o un muro de columna:
   * una por mitad y, sobre la transversal, una para los dos.
   *
   * <p>La franja del medio es la del elemento completo porque es ahí donde está el paso de un tramo
   * al otro.</p>
   */
  private franjas(id: string, x: number, ancho: number, accion: (tramos: TramosDePasillo) => PlanCanvasAction): Hueco[] {
    const m = this.marco();
    if (!m.dosTramos) {
      return [{ id, x, y: 0, ancho, fondo: m.total, accion: accion('ambos') }];
    }

    const margen = (m.inicioSuperior - m.finInferior) / 2;

    return [
      { id: `${id}-inferior`, x, y: 0, ancho, fondo: m.finInferior - margen, accion: accion('inferior') },
      { id: `${id}-ambos`, x, y: m.finInferior - margen, ancho, fondo: (m.inicioSuperior - m.finInferior) + 2 * margen, accion: accion('ambos') },
      { id: `${id}-superior`, x, y: m.inicioSuperior + margen, ancho, fondo: m.total - m.inicioSuperior - margen, accion: accion('superior') }
    ];
  }

  /**
   * Dónde puede ir un muro.
   *
   * <p><b>Los que corren a lo largo de los pasillos ocupan una columna</b>: la de un extremo o una
   * entre dos pasillos, y <b>solo si está vacía</b>: un muro va al lado de pasillos, nunca de un
   * bloque. Ahí queda pegado a los pasillos de cada lado, sin hueco. Se suelta por tramo, o en la franja del
   * medio para uno cerrado de punta a punta.</p>
   *
   * <p>Los del norte y el sur cruzan la bodega de lado a lado y van <b>por fuera</b>, con un segmento
   * de holgura: su sombra está ahí, donde va a caer el muro, y no encima de las estanterías.</p>
   */
  private huecosDeMuro(): Hueco[] {
    const inv = this.map().Inventory;
    const holgura = this.rejilla().largoSegmento;

    const extremos: Hueco[] = [
      { id: 'norte', x: inv.X, y: inv.Y + inv.Depth, ancho: inv.Width, fondo: holgura, accion: { tipo: 'anadir-muro', lado: 'norte' } },
      { id: 'sur', x: inv.X, y: inv.Y - holgura, ancho: inv.Width, fondo: holgura, accion: { tipo: 'anadir-muro', lado: 'sur' } }
    ];

    // Un muro va SOLO al lado de pasillos: una columna con un bloque, aunque sea de un tramo, no
    // ofrece sitio. Antes lo ofrecía y el muro se comía el bloque.
    const conBloque = (c: Columna) =>
      this.bloques().some((b) => b.x + b.ancho / 2 > c.x && b.x + b.ancho / 2 < c.x + c.ancho);

    return [
      ...extremos,
      // La franja del medio es la del muro cerrado: de punta a punta, sin hueco en la transversal.
      // Para dejarla abierta se suelta abajo y arriba por separado.
      ...this.columnas().filter((c) => !conBloque(c)).flatMap((c) =>
        this.franjas(`muro-${c.id}`, c.x, c.ancho, (tramos) => ({
          tipo: 'poner-muro',
          donde: c.donde,
          tramos: tramos === 'ambos' ? 'completo' : tramos
        }))
      )
    ];
  }

  /**
   * Un pasillo también se suelta <b>en un tramo</b>, igual que un bloque.
   *
   * <p>Soltarlo en una mitad hace un pasillo que recorre solo esa; en la franja del medio, uno
   * completo. Un pasillo de un tramo <b>no llega</b> a las estanterías del otro, y esas caras se
   * quedan sin pasillo — marcadas en ámbar, que es lo que tiene que pasar.</p>
   */
  private huecosDePasillo(): Hueco[] {
    const inv = this.map().Inventory;
    const ancho = this.anchoPasillo();

    const porTramo = (id: string, x: number, extremo: Extremo): Hueco[] =>
      this.franjas(id, x, ancho, (tramos) => ({ tipo: 'anadir-pasillo', extremo, tramos }));

    if (this.sinPasillos()) {
      // Si ya hay una estantería puesta, el pasillo va PEGADO a ella: es el sitio donde de verdad
      // va a caer, y además el único que le daría dirección a esas caras. En un lienzo del todo
      // vacío no hay nada a lo que pegarse, así que va al centro.
      const unidades = this.map().ShelvingUnits;
      const x =
        unidades.length > 0
          ? Math.max(...unidades.map((u) => u.CenterX)) + this.anchoBloque() / 2
          : inv.X + inv.Width / 2 - ancho / 2;

      return porTramo('primero', x, 'fin');
    }

    // El hueco va donde de verdad va a caer el pasillo nuevo: pasada la columna del extremo, sea
    // de bloque o de muro. Midiéndolo desde el borde del recinto caía encima del bloque del
    // extremo, y la sombra prometía un sitio que ya estaba ocupado. Con un muro en el extremo, el
    // pasillo nuevo cae al otro lado del muro, pegado a él.
    const columnas = this.columnas();
    const inicio = columnas[0];
    const fin = columnas[columnas.length - 1];

    // Los dos extremos, siempre. Hacia la izquierda la numeración no cabe por debajo del 1, así
    // que la pantalla corre la numeración entera — un plano se dibuja hacia donde haga falta.
    return [
      ...porTramo('inicio', inicio.x - ancho, 'inicio'),
      ...porTramo('fin', fin.x + fin.ancho, 'fin'),
      ...this.huecosParaCompletar()
    ];
  }

  /**
   * Los huecos que completan un pasillo que hoy solo recorre un tramo.
   *
   * <p>Sin esto, soltar un pasillo en el tramo que le falta abría uno nuevo con otro número en vez
   * de terminar el que ya está, que es lo que uno espera.</p>
   */
  private huecosParaCompletar(): Hueco[] {
    const m = this.marco();
    if (!m.dosTramos) return [];

    const ancho = this.anchoPasillo();

    return this.pasillos()
      .filter((a) => a.Number !== null && a.Length < m.total - 0.01)
      .map((a) => {
        const suInicio = a.Y - a.Length / 2;
        const leFaltaArriba = suInicio < m.finInferior + 0.01;

        return {
          id: `completar-${a.Number}`,
          x: a.X - ancho / 2,
          y: leFaltaArriba ? m.inicioSuperior : 0,
          ancho,
          fondo: leFaltaArriba ? m.total - m.inicioSuperior : m.finInferior,
          accion: { tipo: 'completar-pasillo', numero: a.Number as number }
        };
      });
  }

  /**
   * Un bloque se suelta <b>en un tramo</b>: arriba o abajo.
   *
   * <p>Por eso un bloque puede tener un solo tramo: no se coloca el otro y ya. Y por eso el marco de
   * anclas está dibujado desde el principio — es el que dice dónde está cada mitad.</p>
   */
  private huecosDeBloque(): Hueco[] {
    const inv = this.map().Inventory;
    const m = this.marco();
    const ancho = this.anchoBloque();

    // Las dos zonas son EXACTAMENTE los dos tramos del marco, sin estirarse al largo elegido:
    // estirándolas, un bloque de 14 hacía que la de abajo cruzara la transversal y se tragara la
    // de arriba, y entonces no había forma de colocar nada en el tramo superior.
    const porTramo = (id: string, x: number, donde: SitioDelBloque, existente: Bloque | null): Hueco[] => [
      {
        id: `${id}-inferior`,
        x,
        y: 0,
        ancho,
        fondo: m.finInferior,
        accion: {
          tipo: 'poner-bloque',
          donde,
          inferior: this.largoElegido(),
          superior: existente?.superior ?? 0
        }
      },
      {
        id: `${id}-superior`,
        x,
        y: m.inicioSuperior,
        ancho,
        fondo: m.total - m.inicioSuperior,
        accion: {
          tipo: 'poner-bloque',
          donde,
          inferior: existente?.inferior ?? 0,
          superior: this.largoElegido()
        }
      }
    ];

    if (this.sinPasillos()) {
      // Con un muro inicial ya no hay columna para un bloque antes del primer pasillo.
      if (this.muros().some((w) => w.WallId.startsWith('MI.'))) return [];

      // El bloque que ya esté puesto tiene que encontrarse a sí mismo: pasando null, soltar en el
      // tramo de arriba borraba el de abajo en vez de sumarse a él.
      const yaPuesto = this.bloques()[0] ?? null;
      const x = yaPuesto !== null ? yaPuesto.x : inv.X + inv.Width / 2 - ancho / 2;

      return porTramo('primero', x, 'inicio', yaPuesto);
    }

    const existentes = this.bloques();
    const bloqueEn = (centro: number) =>
      existentes.find((b) => Math.abs(b.x + b.ancho / 2 - centro) < 0.01) ?? null;

    // Al lado de un muro solo van pasillos: una columna de muro no ofrece sitio para un bloque.
    return this.columnas()
      .filter((c) => !c.deMuro)
      .flatMap((c) => porTramo(c.id, c.x, c.donde, bloqueEn(c.x + c.ancho / 2)));
  }

  // --- arrastrar ------------------------------------------------------------------------------

  protected elegirLargo(largo: LargoDeBloque): void {
    this.largoElegido.set(largo);
  }

  protected empezar(pieza: PiezaDelPlano, evento: PointerEvent): void {
    if (!this.editable()) return;
    evento.preventDefault();

    // Sin setPointerCapture a propósito: capturar en el botón de la paleta desvía hacia él todos
    // los pointermove siguientes, y entonces el plano nunca se entera de que el cursor está encima.
    this.arrastrando.set(pieza);
    this.cursor.set({ x: evento.clientX, y: evento.clientY });
    this.bloqueActivo.set(null);
    this.bordeActivo.set(null);
  }

  protected mover(evento: PointerEvent): void {
    if (this.desplazando !== null) {
      this.moverLienzo(evento);
      return;
    }
    if (this.arrastrando() === null) return;
    this.cursor.set({ x: evento.clientX, y: evento.clientY });
    const punto = this.enMetros(evento);
    this.huecoActivo.set(punto === null ? null : (this.huecoBajo(punto)?.id ?? null));
  }

  protected soltar(evento: PointerEvent): void {
    this.desplazando = null;

    const pieza = this.arrastrando();
    if (pieza === null) return;

    const punto = this.enMetros(evento);
    const hueco = punto === null ? null : this.huecoBajo(punto);

    this.arrastrando.set(null);
    this.huecoActivo.set(null);
    this.cursor.set(null);

    if (hueco !== null) this.accion.emit(hueco.accion);
  }

  /** Esc: suelta lo que se arrastra sin colocarlo, o deja de editar el bloque seleccionado. */
  protected cancelar(): void {
    if (this.arrastrando() !== null) {
      this.arrastrando.set(null);
      this.huecoActivo.set(null);
      this.cursor.set(null);
      return;
    }
    this.bloqueActivo.set(null);
    this.bordeActivo.set(null);
  }

  /**
   * De píxel de pantalla a metro del plano.
   *
   * <p>Por <c>getScreenCTM()</c> y no por el rectángulo del elemento: con
   * <c>preserveAspectRatio</c> el SVG deja franjas muertas a los lados, y medir sobre el rectángulo
   * las cuenta como área útil.</p>
   */
  private enMetros(evento: PointerEvent): { x: number; y: number } | null {
    const svg = this.svg()?.nativeElement;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;

    const punto = new DOMPoint(evento.clientX, evento.clientY).matrixTransform(ctm.inverse());
    // El espejo en X está en un grupo de dentro, que el CTM del svg no ve: se deshace aquí.
    const x = this.espejo() ? this.ejeDelEspejo() - punto.x : punto.x;
    return { x, y: this.espejoY() - punto.y };
  }

  /** El hueco bajo el cursor; si no hay ninguno, el más cercano dentro de medio paso. */
  private huecoBajo(punto: { x: number; y: number }): Hueco | null {
    const huecos = this.huecos();

    const dentro = huecos.find(
      (h) => punto.x >= h.x && punto.x <= h.x + h.ancho && punto.y >= h.y && punto.y <= h.y + h.fondo
    );
    if (dentro !== undefined) return dentro;

    const alcance = this.paso();
    let mejor: Hueco | null = null;
    let menor = Number.POSITIVE_INFINITY;

    for (const h of huecos) {
      const dx = Math.max(h.x - punto.x, 0, punto.x - (h.x + h.ancho));
      const dy = Math.max(h.y - punto.y, 0, punto.y - (h.y + h.fondo));
      const d = Math.hypot(dx, dy);
      if (d < menor && d <= alcance) {
        menor = d;
        mejor = h;
      }
    }

    return mejor;
  }

  // --- pulsar ---------------------------------------------------------------------------------

  protected seleccionarBloque(id: string): void {
    if (!this.editable() || this.seMovio) return;
    this.bordeActivo.set(null);
    this.bloqueActivo.set(this.bloqueActivo() === id ? null : id);
  }

  protected quitarPasillo(numero: number): void {
    this.accion.emit({ tipo: 'quitar-pasillo', numero });
  }

  protected quitarMuro(wallId: string): void {
    this.accion.emit({ tipo: 'quitar-muro', wallId });
  }

  /** Quita un tramo entero del bloque: es lo que deja un bloque de un solo tramo. */
  /** Quita el bloque entero: la columna queda vacía, y ahí ya puede ir un muro. */
  protected quitarBloque(bloque: Bloque): void {
    this.accion.emit({ tipo: 'poner-bloque', donde: bloque.donde, inferior: 0, superior: 0 });
    this.bloqueActivo.set(null);
  }

  protected quitarTramo(bloque: Bloque, tramo: Tramo): void {
    this.accion.emit({
      tipo: 'poner-bloque',
      donde: bloque.donde,
      inferior: tramo === 'inferior' ? 0 : bloque.inferior,
      superior: tramo === 'superior' ? 0 : bloque.superior
    });
  }

  protected ponerLargo(bloque: Bloque, tramo: Tramo, largo: LargoDeBloque): void {
    this.accion.emit({
      tipo: 'poner-bloque',
      donde: bloque.donde,
      inferior: tramo === 'inferior' ? largo : bloque.inferior,
      superior: tramo === 'superior' ? largo : bloque.superior
    });
  }

  protected pasilloExtremo(cual: 'min' | 'max'): number | null {
    const numeros = this.pasillos()
      .map((a: WarehouseAisle) => a.Number)
      .filter((n): n is number => n !== null);
    if (numeros.length === 0) return null;
    return cual === 'min' ? Math.min(...numeros) : Math.max(...numeros);
  }

  /**
   * El grosor con el que se dibuja un muro: <b>fijo en pantalla</b>, como el resto de trazos.
   *
   * <p>Con el grosor real (0,20 m) en una bodega grande era uno o dos píxeles y se confundía con el
   * borde del pasillo; en una pequeña, el ajuste lo engordaba. Solo cambia el dibujo: el muro
   * sigue centrado donde está y mide lo que mide en el mapa.</p>
   */
  protected grosorVisible(_muro: { Thickness: number }): number {
    return this.trazo() * 8;
  }

  /** Al dibujar con la Y hacia arriba, un ángulo del plano gira al revés en pantalla. */
  protected transformacion(muro: { X: number; Y: number; Rotation: number }): string {
    return `rotate(${-muro.Rotation} ${muro.X} ${this.yDe(muro.Y)})`;
  }

  private marcas(inicio: number, extension: number): number[] {
    const paso = pasoDeEje(extension);
    const primera = Math.ceil(inicio / paso) * paso;
    const salida: number[] = [];
    for (let v = primera; v <= inicio + extension; v += paso) salida.push(Math.round(v * 100) / 100);
    return salida;
  }
}
