import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';

import { apiFailure } from '../../core/http/api-error';
import { RobotApiService } from '../robot/robot-api.service';
import { RobotInventory, RobotTrack, RobotTrackPoint, RobotTrackTramo, robotsDe } from '../robot/robot.models';
import {
  PuntoDelRecorrido,
  RobotEnElPlano,
  TramoDelRecorrido
} from '../warehouse-map/plan-canvas/plan-canvas';
import { WarehouseMap } from '../warehouse-map/warehouse-map.models';
import { Async } from '../warehouse-map/warehouse-map.store';

const OCIOSO = { status: 'idle' } as const;

/** Cada cuánto se piden los puntos nuevos con el recorrido abierto. El robot late cada 2 s en marcha. */
export const REFRESCO_RECORRIDO_MS = 2000;

/** Cada cuánto avanza la repetición. */
export const PASO_DE_REPETICION_MS = 100;

export const VELOCIDADES = [1, 4, 16, 64] as const;
export type Velocidad = (typeof VELOCIDADES)[number];

/** Cuántos trazos se piden a la vez en «Todo el recorrido». */
export const TOPE_DE_PETICIONES = 4;

/**
 * En la repetición de «Todo el recorrido», un hueco sin puntos más largo que esto (entre una zona y
 * la siguiente, o entre dos días) se salta: a 64× un día entero tardaría más de 20 minutos.
 */
export const HUECO_DE_REPETICION_MS = 2 * 60 * 1000;

/** Los colores de zona del plano (`--kibot-zona-0` … `-5`): uno por recorrido, en orden. */
export const COLORES_DE_RECORRIDO = 6;

/** Un recorrido que se pide para «Todo el recorrido»: su clave (`runId`), su robot y cómo se nombra. */
export interface RecorridoAPedir {
  readonly key: string;
  readonly idDevice: number;
  readonly etiqueta: string;
}

/** Un recorrido de «Todo», ya traído, con su color. */
export interface RecorridoCargado extends RecorridoAPedir {
  readonly color: number;
  readonly track: RobotTrack;
}

/** Una línea de la lista de tramos: de qué recorrido es (en «Todo»), para decirlo al lado. */
export interface TramoDeLaLista {
  readonly clave: string;
  readonly tramo: RobotTrackTramo;
  readonly recorrido: string | null;
  readonly color: number | null;
}

/** El trazo de un recorrido, para dibujarlo con su color en «Todo el recorrido». */
export interface RutaDeRecorrido {
  readonly id: string;
  readonly color: number;
  readonly puntos: readonly PuntoDelRecorrido[];
}

/** Un punto con su instante ya convertido, para no volver a leer fechas en cada fotograma. */
interface Punto extends RobotTrackPoint {
  readonly t: number;
  /** De qué recorrido es (su clave), en «Todo el recorrido»; vacío con uno solo. */
  readonly run: string;
}

/**
 * Dónde estaba el robot en un instante: entre los dos puntos que lo rodean, a la parte
 * proporcional. El rumbo, el del punto anterior (el robot avanza hacia el siguiente).
 */
export function robotEn(puntos: readonly (RobotTrackPoint & { readonly t: number })[], instante: number): RobotEnElPlano | null {
  if (puntos.length === 0 || instante < puntos[0].t) return null;
  let i = puntos.length - 1;
  while (i > 0 && puntos[i].t > instante) i--;
  const a = puntos[i];
  const b = puntos[i + 1];
  if (!b || b.t === a.t) return { x: a.X, y: a.Y, heading: a.Heading };
  const f = Math.min(1, Math.max(0, (instante - a.t) / (b.t - a.t)));
  return { x: a.X + (b.X - a.X) * f, y: a.Y + (b.Y - a.Y) * f, heading: a.Heading ?? b.Heading };
}

/**
 * La pantalla «Recorrido»: por dónde va el robot sobre el plano del inventario, en vivo mientras el
 * recorrido está abierto y en repetición cuando ya cerró.
 *
 * <p>Los puntos llegan <b>ya en coordenadas del plano</b>: el backend los lleva desde el mapa del
 * robot con triángulos entre anclas. Aquí solo se juntan, se interpolan y se dibujan.</p>
 */
@Injectable()
export class RobotTrackStore implements OnDestroy {
  private readonly api = inject(RobotApiService);

  private readonly _inventarios = signal<Async<RobotInventory[]>>(OCIOSO);
  private readonly _recorrido = signal<Async<RobotTrack>>(OCIOSO);
  private readonly _mapa = signal<Async<WarehouseMap>>(OCIOSO);
  private readonly _puntos = signal<readonly Punto[]>([]);
  private readonly _refrescoFallido = signal(false);

  readonly inventarios = this._inventarios.asReadonly();
  readonly recorrido = this._recorrido.asReadonly();
  readonly mapa = this._mapa.asReadonly();
  readonly puntos = this._puntos.asReadonly();
  readonly refrescoFallido = this._refrescoFallido.asReadonly();

  readonly inventarioId = signal<string | null>(null);
  readonly robotId = signal<number | null>(null);
  /** Un recorrido concreto (el último de una zona, en Control). Nulo: el abierto o el último del robot. */
  readonly runId = signal<string | null>(null);

  /**
   * «Todo el recorrido» (2026-12-03): los recorridos que se ven juntos, en el mismo plano. Nulo: uno
   * solo (el modo de siempre).
   */
  readonly todo = signal<readonly RecorridoAPedir[] | null>(null);
  private readonly _varios = signal<readonly RecorridoCargado[]>([]);
  /** Los recorridos de «Todo», con su color, para la leyenda. Vacío con uno solo. */
  readonly varios = this._varios.asReadonly();

  /** El instante que se repite, en ms. Null: en vivo, el último punto. */
  readonly instante = signal<number | null>(null);
  readonly reproduciendo = signal(false);
  readonly velocidad = signal<Velocidad>(16);

  private sondeo: ReturnType<typeof setInterval> | null = null;
  private reproduccion: ReturnType<typeof setInterval> | null = null;

  readonly inventario = computed(() => {
    const lista = this._inventarios();
    return lista.status === 'ready' ? lista.value.find((i) => i._id === this.inventarioId()) ?? null : null;
  });

  readonly robots = computed(() => {
    const inv = this.inventario();
    return inv ? robotsDe([inv]) : [];
  });

  readonly abierto = computed(() => {
    const r = this._recorrido();
    return r.status === 'ready' && r.value.Run.Status === 'OPEN';
  });

  readonly inicio = computed(() => this._puntos()[0]?.t ?? null);
  readonly fin = computed(() => this._puntos().at(-1)?.t ?? null);

  /** En vivo, el último punto; en repetición, hasta el instante. */
  readonly visibles = computed(() => {
    const t = this.instante();
    const puntos = this._puntos();
    return t === null ? puntos : puntos.filter((p) => p.t <= t);
  });

  /** El trazo con un solo recorrido. En «Todo» va vacío: cada recorrido sale en `rutas`, con su color. */
  readonly ruta = computed<readonly PuntoDelRecorrido[]>(() =>
    this.todo() !== null ? [] : this.visibles().map((p) => ({ x: p.X, y: p.Y }))
  );

  /** En «Todo el recorrido», un trazo por recorrido, cada uno con su color. */
  readonly rutas = computed<readonly RutaDeRecorrido[]>(() => {
    if (this.todo() === null) return [];
    const visibles = this.visibles();
    return this._varios()
      .map((c) => ({
        id: c.key,
        color: c.color,
        puntos: visibles.filter((p) => p.run === c.key).map((p) => ({ x: p.X, y: p.Y }))
      }))
      .filter((r) => r.puntos.length > 1);
  });

  readonly robot = computed<RobotEnElPlano | null>(() => {
    const t = this.instante();
    const puntos = this._puntos();
    if (t !== null) return robotEn(puntos, t);
    const ultimo = puntos.at(-1);
    return ultimo ? { x: ultimo.X, y: ultimo.Y, heading: ultimo.Heading } : null;
  });

  /** El punto del que se enseñan los datos: el último visible. */
  readonly actual = computed(() => this.visibles().at(-1) ?? null);

  /** Los tramos terminados y, con el recorrido abierto, el que está recorriendo. */
  readonly tramos = computed<readonly TramoDelRecorrido[]>(() => {
    const r = this._recorrido();
    if (r.status !== 'ready') return [];
    const t = this.instante();
    const hechos = r.value.Tramos
      .filter((x) => x.AisleId !== null && (t === null || Date.parse(x.CoveredAt) <= t))
      .map<TramoDelRecorrido>((x) => ({
        aisleId: x.AisleId!,
        tramo: x.Tramo,
        estado: x.Status?.toUpperCase() === 'COMPLETO' ? 'completo' : 'parcial',
        // Un borde trae la recta de su .1 a su .i; un pasillo se dibuja por sus anclas.
        ...(x.P1 && x.Pi ? { p1: x.P1, pi: x.Pi } : {})
      }));

    const enCurso = tramoDeMision(this.actual());
    if (enCurso && (this.abierto() || t !== null)) {
      const { aisleId, tramo } = enCurso;
      if (!hechos.some((h) => h.aisleId === aisleId && h.tramo.toUpperCase() === tramo.toUpperCase()))
        hechos.push({ aisleId, tramo, estado: 'recorriendo' });
    }
    // En «Todo» el mismo tramo puede salir en dos recorridos: se pinta una vez, el mejor.
    return this.todo() === null ? hechos : sinRepetir(hechos);
  });

  /** La lista de tramos del panel: en «Todo», cada uno con el recorrido al que pertenece. */
  readonly listaDeTramos = computed<readonly TramoDeLaLista[]>(() => {
    if (this.todo() !== null) {
      return this._varios()
        .flatMap((c) =>
          c.track.Tramos.map((tramo, i) => ({ clave: `${c.key}-${i}`, tramo, recorrido: c.etiqueta, color: c.color }))
        )
        .sort((a, b) => Date.parse(a.tramo.CoveredAt) - Date.parse(b.tramo.CoveredAt));
    }
    const r = this._recorrido();
    return r.status === 'ready'
      ? r.value.Tramos.map((tramo, i) => ({ clave: String(i), tramo, recorrido: null, color: null }))
      : [];
  });

  /** Puntos que no cuadran con el segmento que decía el robot, y los que salieron por la afín. */
  readonly desfasados = computed(() => this.visibles().filter((p) => p.Mismatch).length);
  readonly porAfin = computed(() => this.visibles().filter((p) => p.Method === 'AFFINE').length);

  async cargar(): Promise<void> {
    this._inventarios.set({ status: 'loading' });
    try {
      this._inventarios.set({ status: 'ready', value: await this.api.inventarios() });
    } catch (error) {
      this._inventarios.set({ status: 'error', ...apiFailure(error) });
    }
  }

  async elegirInventario(id: string | null): Promise<void> {
    this.parar();
    this.salirDeTodo();
    this.inventarioId.set(id);
    this.robotId.set(null);
    this.limpiar();
    const robots = this.robots();
    if (robots.length === 1) await this.elegirRobot(robots[0].IdDevice);
  }

  async elegirRobot(id: number | null): Promise<void> {
    this.parar();
    this.salirDeTodo();
    this.robotId.set(id);
    this.limpiar();
    if (id !== null) await this.cargarRecorrido();
  }

  async cargarRecorrido(): Promise<void> {
    const inv = this.inventarioId();
    const dev = this.robotId();
    if (inv === null || dev === null) return;

    this._recorrido.set({ status: 'loading' });
    try {
      const recorrido = await this.api.recorrido(inv, dev, this.runId());
      if (inv !== this.inventarioId() || dev !== this.robotId()) return;
      this._recorrido.set({ status: 'ready', value: recorrido });
      this._puntos.set(conInstante(recorrido.Points));
      await this.cargarMapa(recorrido);

      if (recorrido.Run.Status === 'OPEN') this.empezarSondeo();
      else this.instante.set(this.inicio());
    } catch (error) {
      if (inv === this.inventarioId() && dev === this.robotId())
        this._recorrido.set({ status: 'error', ...apiFailure(error) });
    }
  }

  /**
   * «Todo el recorrido»: trae el trazo de cada recorrido (como mucho `TOPE_DE_PETICIONES` a la vez) y
   * los junta en el mismo plano, por orden de tiempo. Cada uno conserva su color y su transformación
   * (la hace el backend por recorrido). Si alguno sigue abierto, se sondean los abiertos.
   */
  async verTodo(inv: string, recorridos: readonly RecorridoAPedir[]): Promise<void> {
    this.parar();
    this.inventarioId.set(inv);
    this.robotId.set(null);
    this.runId.set(null);
    this.todo.set(recorridos);
    this.limpiar();
    if (recorridos.length === 0) return;

    this._recorrido.set({ status: 'loading' });
    try {
      const tracks = await enParalelo(recorridos, TOPE_DE_PETICIONES, (r) => this.api.recorrido(inv, r.idDevice, r.key));
      if (this.todo() !== recorridos) return;   // respuesta tardía: ya se mira otra cosa
      const cargados = recorridos.map((r, i) => ({ ...r, color: i % COLORES_DE_RECORRIDO, track: tracks[i] }));
      this.fijarVarios(cargados);
      this._puntos.set(
        cargados.flatMap((c) => conInstante(c.track.Points, c.key)).sort((a, b) => a.t - b.t)
      );
      const r = this._recorrido();
      if (r.status === 'ready') await this.cargarMapa(r.value);

      if (this.abierto()) this.empezarSondeo();
      else this.instante.set(this.inicio());
    } catch (error) {
      if (this.todo() === recorridos) this._recorrido.set({ status: 'error', ...apiFailure(error) });
    }
  }

  /** «Reintentar» tras un fallo: lo mismo que se miraba, uno o «Todo». */
  async reintentar(): Promise<void> {
    const todo = this.todo();
    const inv = this.inventarioId();
    if (todo !== null && inv !== null) await this.verTodo(inv, todo);
    else await this.cargarRecorrido();
  }

  /** Cambia al recorrido de una zona (o al del robot, con `null`) y lo carga. */
  async elegirRecorrido(runId: string | null): Promise<void> {
    if (runId === this.runId()) return;
    this.parar();
    this.runId.set(runId);
    this.limpiar();
    await this.cargarRecorrido();
  }

  /** Los puntos nuevos desde el último. Si el recorrido cerró, para y deja la repetición lista. */
  async refrescar(): Promise<void> {
    if (this.todo() !== null) {
      await this.refrescarVarios();
      return;
    }
    const inv = this.inventarioId();
    const dev = this.robotId();
    const r = this._recorrido();
    if (inv === null || dev === null || r.status !== 'ready') return;

    const ultimo = this._puntos().at(-1)?.T ?? null;
    try {
      const nuevo = await this.api.recorrido(inv, dev, r.value.RobotRunId ?? r.value.RunId, ultimo);
      if (inv !== this.inventarioId() || dev !== this.robotId()) return;
      this._refrescoFallido.set(false);
      this._recorrido.set({ status: 'ready', value: { ...nuevo, Points: [] } });
      if (nuevo.Points.length > 0) {
        const vistos = new Set(this._puntos().map((p) => p.T + p.Source));
        const sumados = [...this._puntos(), ...conInstante(nuevo.Points).filter((p) => !vistos.has(p.T + p.Source))];
        this._puntos.set(sumados.sort((a, b) => a.t - b.t));
      }
      if (nuevo.Run.Status !== 'OPEN') {
        this.pararSondeo();
        this.instante.set(this.inicio());
      }
    } catch {
      // Un refresco fallido no borra lo que ya se ve: se avisa y se reintenta en el siguiente.
      this._refrescoFallido.set(true);
    }
  }

  // --- la repetición ---------------------------------------------------------------------------

  reproducir(): void {
    if (this.inicio() === null) return;
    const fin = this.fin()!;
    if (this.instante() === null || this.instante()! >= fin) this.instante.set(this.inicio());
    this.reproduciendo.set(true);
    this.pararReproduccion();
    this.reproduccion = setInterval(() => this.avanzar(PASO_DE_REPETICION_MS * this.velocidad()), PASO_DE_REPETICION_MS);
  }

  pausar(): void {
    this.reproduciendo.set(false);
    this.pararReproduccion();
  }

  /** Mueve la repetición `ms` hacia delante. Al llegar al final, se para. */
  avanzar(ms: number): void {
    const fin = this.fin();
    const t = this.instante();
    if (fin === null || t === null) return;
    let siguiente = Math.min(fin, t + ms);
    if (this.todo() !== null) siguiente = saltarHueco(this._puntos(), siguiente);
    this.instante.set(siguiente);
    if (siguiente >= fin) this.pausar();
  }

  irA(instante: number): void {
    this.instante.set(instante);
  }

  ngOnDestroy(): void {
    this.parar();
  }

  /** Los puntos nuevos de cada recorrido abierto de «Todo». Cuando ninguno sigue abierto, para. */
  private async refrescarVarios(): Promise<void> {
    const inv = this.inventarioId();
    const todo = this.todo();
    if (inv === null || todo === null) return;
    const abiertos = this._varios().filter((c) => c.track.Run.Status === 'OPEN');
    try {
      const nuevos = await enParalelo(abiertos, TOPE_DE_PETICIONES, (c) => {
        const ultimo = this._puntos().filter((p) => p.run === c.key).at(-1)?.T ?? null;
        return this.api.recorrido(inv, c.idDevice, c.track.RobotRunId ?? c.track.RunId ?? c.key, ultimo);
      });
      if (this.todo() !== todo) return;
      this._refrescoFallido.set(false);
      const porClave = new Map(abiertos.map((c, i) => [c.key, nuevos[i]] as const));
      this.fijarVarios(this._varios().map((c) => (porClave.has(c.key) ? { ...c, track: porClave.get(c.key)! } : c)));
      const vistos = new Set(this._puntos().map((p) => p.run + p.T + p.Source));
      const sumados = abiertos.flatMap((c) =>
        conInstante(porClave.get(c.key)!.Points, c.key).filter((p) => !vistos.has(p.run + p.T + p.Source))
      );
      if (sumados.length > 0) this._puntos.set([...this._puntos(), ...sumados].sort((a, b) => a.t - b.t));
      if (!this.abierto()) {
        this.pararSondeo();
        this.instante.set(this.inicio());
      }
    } catch {
      this._refrescoFallido.set(true);
    }
  }

  /** Guarda los recorridos de «Todo» y el recorrido combinado que lee el resto de la pantalla. */
  private fijarVarios(cargados: readonly RecorridoCargado[]): void {
    this._varios.set(cargados);
    const inv = this.inventarioId() ?? '';
    this._recorrido.set({ status: 'ready', value: combinar(inv, cargados) });
  }

  private salirDeTodo(): void {
    this.todo.set(null);
    this._varios.set([]);
  }

  private async cargarMapa(recorrido: RobotTrack): Promise<void> {
    if (!recorrido.MapId || recorrido.MapVersion === null) {
      this._mapa.set({ status: 'error', message: 'El inventario no tiene plano.', details: [] });
      return;
    }
    const actual = this._mapa();
    if (actual.status === 'ready' && actual.value.MapId === recorrido.MapId && actual.value.Version === recorrido.MapVersion) return;

    this._mapa.set({ status: 'loading' });
    try {
      this._mapa.set({ status: 'ready', value: await this.api.mapa(recorrido.MapId, recorrido.MapVersion) });
    } catch (error) {
      this._mapa.set({ status: 'error', ...apiFailure(error) });
    }
  }

  private empezarSondeo(): void {
    this.pararSondeo();
    this.instante.set(null);
    this.sondeo = setInterval(() => void this.refrescar(), REFRESCO_RECORRIDO_MS);
  }

  private limpiar(): void {
    this._recorrido.set(OCIOSO);
    this._puntos.set([]);
    this.instante.set(null);
    this._refrescoFallido.set(false);
  }

  private parar(): void {
    this.pararSondeo();
    this.pausar();
  }

  private pararSondeo(): void {
    if (this.sondeo !== null) clearInterval(this.sondeo);
    this.sondeo = null;
  }

  private pararReproduccion(): void {
    if (this.reproduccion !== null) clearInterval(this.reproduccion);
    this.reproduccion = null;
  }
}

function conInstante(puntos: readonly RobotTrackPoint[], run = ''): Punto[] {
  return puntos.map((p) => ({ ...p, t: Date.parse(p.T), run })).sort((a, b) => a.t - b.t);
}

/**
 * Los recorridos de «Todo» como uno solo, para lo que la pantalla lee de un recorrido: abierto si
 * alguno lo está; de principio a fin; los tramos de todos; y de la transformación, lo peor de cada
 * uno (las anclas del que menos tiene, el error del que más). El plano, el del primero que lo diga.
 */
export function combinar(inv: string, cargados: readonly RecorridoCargado[]): RobotTrack {
  const tracks = cargados.map((c) => c.track);
  const conPlano = tracks.find((t) => t.MapId) ?? tracks[0];
  const fechas = (xs: (string | null)[]) => xs.filter((x): x is string => !!x).sort();
  const abierto = tracks.some((t) => t.Run.Status === 'OPEN');
  const rms = tracks.map((t) => t.Transform.RmsM).filter((x): x is number => x !== null);
  return {
    IdInventory: inv,
    IdDevice: tracks[0]?.IdDevice ?? 0,
    RunId: null,
    RobotRunId: null,
    MapId: conPlano?.MapId ?? null,
    MapVersion: conPlano?.MapVersion ?? null,
    Run: {
      Status: abierto ? 'OPEN' : 'CLOSED',
      StartedAt: fechas(tracks.map((t) => t.Run.StartedAt))[0] ?? null,
      ClosedAt: abierto ? null : (fechas(tracks.map((t) => t.Run.ClosedAt)).at(-1) ?? null),
      Reason: null
    },
    Transform: {
      Pairs: tracks.length ? Math.min(...tracks.map((t) => t.Transform.Pairs)) : 0,
      Triangles: tracks.length ? Math.min(...tracks.map((t) => t.Transform.Triangles)) : 0,
      RmsM: rms.length ? Math.max(...rms) : null,
      Reflected: tracks.some((t) => t.Transform.Reflected)
    },
    Points: [],
    Tramos: tracks.flatMap((t) => t.Tramos)
  };
}

/** Un tramo por pasillo y tramo: el completo gana al parcial y este al que se recorre. */
function sinRepetir(tramos: readonly TramoDelRecorrido[]): TramoDelRecorrido[] {
  const orden = { completo: 3, parcial: 2, recorriendo: 1, pendiente: 0 } as const;
  const mejor = new Map<string, TramoDelRecorrido>();
  for (const t of tramos) {
    const clave = `${t.aisleId}-${t.tramo.toUpperCase()}`;
    const otro = mejor.get(clave);
    if (!otro || orden[t.estado] > orden[otro.estado]) mejor.set(clave, t);
  }
  return [...mejor.values()];
}

/**
 * Si `instante` cae en un hueco sin puntos más largo que `HUECO_DE_REPETICION_MS`, el principio del
 * siguiente tramo con puntos; si no, el mismo instante.
 */
export function saltarHueco(puntos: readonly { t: number }[], instante: number): number {
  let i = -1;
  for (let k = 0; k < puntos.length && puntos[k].t <= instante; k++) i = k;
  const antes = puntos[i];
  const despues = puntos[i + 1];
  return antes && despues && despues.t - antes.t > HUECO_DE_REPETICION_MS ? despues.t : instante;
}

/** `hacer` sobre cada elemento, como mucho `tope` a la vez; los resultados, en el mismo orden. */
export async function enParalelo<T, R>(elementos: readonly T[], tope: number, hacer: (x: T) => Promise<R>): Promise<R[]> {
  const resultados = new Array<R>(elementos.length);
  let siguiente = 0;
  const trabajador = async () => {
    while (siguiente < elementos.length) {
      const i = siguiente++;
      resultados[i] = await hacer(elementos[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(tope, elementos.length) }, trabajador));
  return resultados;
}

/**
 * El tramo que está recorriendo según el latido: de `MissionAisleId` si el backend lo manda, o de
 * `MissionTramo` sin suponer un número (`22-INFERIOR` → `P22`; `C2-BORDE` → `C2`). Nulo si no hay o
 * no se entiende.
 */
export function tramoDeMision(
  p: Pick<RobotTrackPoint, 'MissionTramo' | 'MissionAisleId'> | null | undefined
): { aisleId: string; tramo: string } | null {
  const mision = (p?.MissionTramo ?? '').trim();
  const corte = mision.lastIndexOf('-');
  if (corte <= 0 || corte === mision.length - 1) return null;
  const codigo = mision.slice(0, corte).toUpperCase();
  const tramo = mision.slice(corte + 1).toUpperCase();
  const aisleId = p?.MissionAisleId || (/^\d+$/.test(codigo) ? `P${codigo}` : codigo);
  return { aisleId, tramo };
}
