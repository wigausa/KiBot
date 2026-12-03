import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';

import { apiFailure } from '../../core/http/api-error';
import { FalloDeOrden, RobotApiService, falloDeOrden } from '../robot/robot-api.service';
import {
  RobotBatchView,
  RobotInventory,
  RobotMissionOwner,
  RobotProgress,
  RobotStatusView,
  avanceDe,
  robotPerdido
} from '../robot/robot.models';
import { Async } from '../warehouse-map/warehouse-map.store';

const OCIOSO = { status: 'idle' } as const;

/** Cada cuánto se refresca el avance mientras el robot anda. El robot tarda minutos por pasillo. */
export const REFRESCO_MS = 5000;

/** Qué botones de Control se pueden pulsar en la vista que se mira, y por qué no los demás. */
export interface EstadoDeBotones {
  readonly iniciar: boolean;
  /** En pausa, «Iniciar» pasa a ser «Reanudar». */
  readonly reanudar: boolean;
  readonly pausar: boolean;
  readonly detener: boolean;
  readonly casa: boolean;
  /** Por qué hay botones apagados, para la persona. Nulo si todo lo que aplica está activo. */
  readonly motivo: string | null;
}

/** Lo que pasa con una orden: como `Async`, pero el fallo lleva el motivo del robot. */
export type EstadoDeOrden =
  | { status: 'idle' }
  | { status: 'loading' }
  | ({ status: 'error' } & FalloDeOrden)
  | { status: 'ready'; value: RobotBatchView };

/**
 * El estado de la pantalla de Control (B12): elegir inventario, robot y zonas en orden, iniciar la
 * tanda, ver el avance y pausarla, reanudarla, cancelarla o mandar el robot al dock.
 *
 * <p>La tanda la lleva la nube: manda un `START` por zona y encadena la siguiente cuando la anterior
 * termina bien. Aquí solo se pide y se mira. La pausa no viene en la tanda sino en el latido del
 * robot, así que el sondeo trae las dos cosas, junto con el avance.</p>
 *
 * <p><b>No es singleton</b>: se provee en el componente, como el del plano. Al salir de la pantalla
 * se destruye y con él el refresco del avance; si viviera en la raíz, seguiría consultando al
 * backend cada pocos segundos desde una pantalla que nadie mira.</p>
 */
@Injectable()
export class RobotControlStore implements OnDestroy {
  private readonly api = inject(RobotApiService);

  private readonly _inventarios = signal<Async<RobotInventory[]>>(OCIOSO);
  private readonly _tanda = signal<Async<RobotBatchView | null>>(OCIOSO);
  private readonly _accion = signal<EstadoDeOrden>(OCIOSO);
  private readonly _progreso = signal<RobotProgress | null>(null);
  private readonly _latido = signal<RobotStatusView | null>(null);

  readonly inventarios = this._inventarios.asReadonly();
  readonly tanda = this._tanda.asReadonly();
  readonly accion = this._accion.asReadonly();
  readonly progreso = this._progreso.asReadonly();
  readonly latido = this._latido.asReadonly();

  readonly inventarioId = signal<string | null>(null);
  readonly robotId = signal<number | null>(null);
  /** Las zonas marcadas, en el orden en que se recorren (pestaña General). */
  readonly zonasMarcadas = signal<readonly number[]>([]);

  /** La zona que se mira (su pestaña). Nula: «General», el recorrido de varias zonas. */
  readonly zonaVista = signal<number | null>(null);
  private readonly _progresoPorZona = signal<ReadonlyMap<number, RobotProgress>>(new Map());
  readonly progresoPorZona = this._progresoPorZona.asReadonly();
  /** Las zonas cuyo avance se está pidiendo ahora mismo. */
  private readonly _pidiendo = signal<ReadonlySet<number>>(new Set());

  private temporizador: ReturnType<typeof setInterval> | null = null;

  readonly inventario = computed(() => {
    const lista = this._inventarios();
    return lista.status === 'ready' ? lista.value.find((i) => i._id === this.inventarioId()) ?? null : null;
  });

  /** Solo los robots del inventario: las puertas y pistolas no recorren. Uno por id. */
  readonly robots = computed(() => {
    const vistos = new Map<number, string>();
    for (const d of this.inventario()?.Devices ?? []) {
      if (d.Type?.toLowerCase() === 'robot' && !vistos.has(d.IdDevice)) vistos.set(d.IdDevice, d.Name);
    }
    return [...vistos].map(([IdDevice, Name]) => ({ IdDevice, Name }));
  });

  readonly zonas = computed(() => this.inventario()?.Zones ?? []);

  /** Las marcadas con su nombre, en orden, para la lista «1. Cocina, 2. Sala…». */
  readonly zonasEnOrden = computed(() => {
    const nombres = new Map(this.zonas().map((z) => [z.IdZone, z.Name]));
    return this.zonasMarcadas().map((id) => ({ IdZone: id, Name: nombres.get(id) ?? `Zona ${id}` }));
  });

  /** La tanda del robot elegido, si tiene (en marcha o la última). */
  readonly ultima = computed(() => {
    const t = this._tanda();
    return t.status === 'ready' ? t.value : null;
  });

  /** La tanda en marcha del robot elegido, si la hay. */
  readonly enMarcha = computed(() => {
    const t = this.ultima();
    return t?.Status === 'Running' ? t : null;
  });

  /**
   * El robot está recorriendo algo sin tanda en marcha en ESTE inventario. Se sabe por el latido (una
   * misión viva) o por el avance (su recorrido sigue abierto). Mientras dure se sigue su avance y no
   * se deja iniciar otro. Puede ser:
   * <ul>
   *   <li>de <b>otro inventario</b> (`otroInventario`): la tanda es por inventario y el latido por
   *       robot, así que mirando otro inventario no se ve. El backend dice de quién es la misión.</li>
   *   <li><b>ajeno</b> (`otroInventario` nulo): lanzado en el propio robot, sin la nube. Desde el
   *       2026-11-24 sus lecturas no se guardan en ningún inventario.</li>
   * </ul>
   */
  readonly recorridoSinTanda = computed<{ runId: string | null; otroInventario: RobotMissionOwner | null } | null>(() => {
    if (this.enMarcha() !== null) return null;
    const latido = this._latido();
    const m = latido?.Signal === 'OK' ? latido.Status?.Mission ?? null : null;
    if (m && m.Status !== 'FINISHED' && m.RunId) {
      const dueno = latido?.MissionOwner ?? null;
      return { runId: m.RunId, otroInventario: dueno && dueno.IdInventory !== this.inventarioId() ? dueno : null };
    }
    const p = this._progreso();
    return p?.RunId && !p.Closed ? { runId: p.RunId, otroInventario: null } : null;
  });

  /** La zona que recorre ahora, con su posición: «Zona 2 de 3». */
  readonly zonaEnCurso = computed(() => {
    const t = this.enMarcha();
    const zona = t?.Zones[t.Current];
    return t && zona ? { numero: t.Current + 1, total: t.Zones.length, zona } : null;
  });

  /** La misión que cuenta el latido, solo si es la de la zona en curso: una vieja no dice nada. */
  private readonly mision = computed(() => {
    const t = this.enMarcha();
    const m = this._latido()?.Status?.Mission ?? null;
    return t && m && t.CurrentRunId !== null && m.RunId === t.CurrentRunId ? m : null;
  });

  /** Pausada: se puede reanudar, cancelar o volver al dock. */
  readonly enPausa = computed(() => this.mision()?.Status === 'PAUSED');

  /** Quién la pausó (`OPERATOR`, `POSE_RECOVERY`, `POSE_LOST`, `ESTOP`), solo en pausa. */
  readonly motivoDePausa = computed(() => (this.enPausa() ? this.mision()?.PauseReason ?? null : null));

  /**
   * El robot de la tanda en marcha se perdió en el mapa: pausa `POSE_LOST`, o el latido avisa
   * `POSE_LOST`/`POSE_OFFSET`. Se enseña en grande con «Volver a casa» al lado.
   */
  readonly perdido = computed(() => this.mision() !== null && robotPerdido(this._latido()?.Status));
  readonly volviendo = computed(() => this.mision()?.Status === 'RETURNING');

  /**
   * El `START` de la zona en curso quedó sin confirmar (`PENDING`, o sin respuesta) y el latido todavía
   * no la ve en marcha. La nube espera 2 minutos: si no arranca, detiene la tanda (`NOT_STARTED`).
   */
  readonly arrancando = computed(() => {
    const t = this.enMarcha();
    const ack = t?.LastAck;
    if (!t || !ack || ack.Command !== 'START' || (ack.Status !== 'PENDING' && ack.Status !== 'NO_RESPONSE')) return false;
    const m = this.mision();
    return m === null || !m.Status || m.Status === 'PREPARING';
  });

  readonly ocupado = computed(() => this._accion().status === 'loading');

  /** La tanda en marcha incluye la zona que se mira (en General, cualquiera). */
  readonly tandaDeLaVista = computed(() => {
    const t = this.enMarcha();
    const z = this.zonaVista();
    return t !== null && (z === null || t.Zones.some((x) => x.IdZone === z));
  });

  /** «Parte del recorrido general · zona 2 de 3», si la zona que se mira va en una tanda de varias. */
  readonly parteDeGeneral = computed(() => {
    const t = this.ultima();
    const z = this.zonaVista();
    if (t === null || z === null || t.Zones.length < 2) return null;
    const i = t.Zones.findIndex((x) => x.IdZone === z);
    return i === -1 ? null : { numero: i + 1, total: t.Zones.length, enMarcha: t.Status === 'Running' };
  });

  /** El avance de la zona que se mira. */
  readonly progresoDeLaVista = computed(() => {
    const z = this.zonaVista();
    return z === null ? null : this._progresoPorZona().get(z) ?? null;
  });

  /**
   * El avance de la vista en %: de la zona, o en General el total de la tanda —tramos hechos sobre
   * tramos de todas sus zonas; si alguna aún no sabe su ruta, la media de las zonas—.
   */
  readonly avanceDeLaVista = computed(() => {
    const z = this.zonaVista();
    if (z !== null) return avanceDe(this.progresoDeLaVista());
    const zonas = this.zonasDeGeneral();
    if (zonas.length === 0) return 0;
    const progresos = zonas.map((id) => this._progresoPorZona().get(id) ?? null);
    if (progresos.every((p) => p?.TramosTotal)) {
      const hechos = progresos.reduce((a, p) => a + (p!.TramosDone ?? 0), 0);
      const total = progresos.reduce((a, p) => a + (p!.TramosTotal ?? 0), 0);
      return total > 0 ? Math.min(100, (hechos / total) * 100) : 0;
    }
    return progresos.reduce((a, p) => a + avanceDe(p), 0) / zonas.length;
  });

  /** Las zonas que cuenta «General»: las de la última tanda o, sin tanda, las marcadas. */
  readonly zonasDeGeneral = computed<readonly number[]>(() => {
    const t = this.ultima();
    return t && t.Zones.length > 0 ? t.Zones.map((z) => z.IdZone) : this.zonasMarcadas();
  });

  /**
   * Si una zona todavía no tiene su avance y se está pidiendo (o aún no se sabe qué zonas cuenta
   * General porque la tanda está llegando): la pantalla enseña «cargando» y no un 0 % que no es.
   */
  zonaCargando(id: number): boolean {
    return !this._progresoPorZona().has(id) && (this._pidiendo().has(id) || this._tanda().status === 'loading');
  }

  /**
   * El avance de la vista está llegando (puntos 1 y 2, 2026-12-03): en una zona, el suyo; en General,
   * el de alguna de sus zonas, o la tanda misma (sin ella no se sabe qué zonas cuentan). Lo ya traído
   * se sigue enseñando mientras se refresca: no hay parpadeo a 0 %.
   */
  readonly cargandoAvance = computed(() => {
    if (this.inventarioId() === null) return false;
    const z = this.zonaVista();
    if (z !== null) return this.zonaCargando(z);
    if (this.robotId() !== null && this._tanda().status === 'loading') return true;
    return this.zonasDeGeneral().some((id) => this.zonaCargando(id));
  });

  /** El robot, según su último latido con señal: dónde está y qué hace. Nulo si no hay señal. */
  private readonly robotAhora = computed(() => {
    const l = this._latido();
    if (!l || l.Signal !== 'OK' || !l.Status) return null;
    const s = l.Status;
    const estado = (s.State ?? '').toUpperCase();
    return {
      enCasa: s.Pose?.Zone === 'DOCK' || estado === 'CHARGING' || estado === 'DOCKED' || !!s.Chassis?.Charging,
      seta: estado === 'ESTOP' || !!s.Chassis?.EmergencyStop,
      volviendo: (s.Activity ?? '').toUpperCase() === 'RETURNING' || s.Mission?.Status === 'RETURNING',
      conMision: !!s.Mission && s.Mission.Status !== 'FINISHED'
    };
  });

  /**
   * «Volver a casa» con tanda en marcha (punto 3, 2026-12-03). Solo con su misión viva —en marcha, en
   * pausa o perdido—: arrancando, entre una zona y la siguiente o sin señal, un RTH choca con el START
   * que la nube manda o se pierde. Con la seta pulsada el robot lo rechaza (`ESTOP`).
   */
  private readonly casaEnTanda = computed<{ casa: boolean; motivo: string | null }>(() => {
    if (this.volviendo()) return { casa: false, motivo: 'El robot vuelve a casa.' };
    const ahora = this.robotAhora();
    if (ahora?.seta) return { casa: false, motivo: 'Seta de emergencia pulsada: suéltala para poder mandarlo a casa.' };
    if (this.arrancando()) return { casa: false, motivo: null };
    if (this.mision() === null) {
      return {
        casa: false,
        motivo:
          ahora === null
            ? 'Sin señal del robot: no se le puede mandar a casa hasta que vuelva a latir.'
            : 'El robot pasa a la siguiente zona: podrás mandarlo a casa cuando arranque, o detén el recorrido.'
      };
    }
    return { casa: true, motivo: null };
  });

  /**
   * «Volver a casa» sin tanda en marcha: solo si el robot está fuera del dock y sin misión (p. ej.
   * tras Detener, que lo deja donde está). En casa, cargando, volviendo o sin señal, apagado.
   */
  private readonly casaSinTanda = computed<{ casa: boolean; motivo: string }>(() => {
    const ahora = this.robotAhora();
    if (ahora === null) return { casa: false, motivo: 'sin señal del robot no se le puede mandar a casa' };
    if (ahora.enCasa) return { casa: false, motivo: 'el robot ya está en casa' };
    if (ahora.volviendo) return { casa: false, motivo: 'el robot ya vuelve a casa' };
    if (ahora.seta) return { casa: false, motivo: 'con la seta pulsada no se le puede mandar a casa' };
    if (ahora.conMision) return { casa: false, motivo: 'el robot tiene una misión en curso' };
    return { casa: true, motivo: 'el robot está fuera de casa: puedes mandarlo de vuelta' };
  });

  /** Qué se puede pulsar en la vista que se mira (puntos 4 y 5: los 4 botones siempre a la vista). */
  readonly botones = computed<EstadoDeBotones>(() => {
    const enMarcha = this.enMarcha();
    const listo = this.robotId() !== null && this._tanda().status === 'ready' && !this.ocupado();
    if (!listo) {
      return { iniciar: false, reanudar: false, pausar: false, detener: false, casa: false, motivo: null };
    }
    const sinTanda = enMarcha === null ? this.recorridoSinTanda() : null;
    if (sinTanda !== null) {
      return {
        iniciar: false,
        reanudar: false,
        pausar: false,
        detener: false,
        casa: false,
        motivo: sinTanda.otroInventario
          ? `El robot está recorriendo el inventario «${sinTanda.otroInventario.InventoryName ?? 'otro'}». ` +
            'Cámbiate a ese inventario para seguirlo o mandarle órdenes.'
          : 'El robot está en un recorrido que no se inició desde KiBot (desde su panel o el celular): sus ' +
            'lecturas no se guardan en ningún inventario. No se puede iniciar otro ni mandarle órdenes hasta que termine.'
      };
    }
    if (enMarcha === null) {
      const hayZonas = this.zonaVista() !== null || this.zonasMarcadas().length > 0;
      const casa = this.casaSinTanda();
      return {
        iniciar: hayZonas,
        reanudar: false,
        pausar: false,
        detener: false,
        casa: casa.casa,
        motivo: hayZonas
          ? `Inicia el recorrido para poder pausarlo o detenerlo; ${casa.motivo}.`
          : `Elige las zonas del recorrido para poder iniciarlo; ${casa.motivo}.`
      };
    }
    if (!this.tandaDeLaVista()) {
      const z = this.zonaEnCurso();
      return {
        iniciar: false,
        reanudar: false,
        pausar: false,
        detener: false,
        casa: false,
        motivo: `El robot está recorriendo «${z?.zona.Name ?? 'otra zona'}». Míralo en su pestaña o en General.`
      };
    }
    const pausa = this.enPausa();
    const volviendo = this.volviendo();
    const arrancando = this.arrancando();
    const casa = this.casaEnTanda();
    return {
      iniciar: pausa,
      reanudar: pausa,
      pausar: !pausa && !volviendo && !arrancando,
      detener: true,
      casa: casa.casa,
      motivo: volviendo
        ? 'El robot vuelve a casa.'
        : casa.motivo !== null
          ? casa.motivo
          : arrancando
          ? 'El robot está preparando la misión: se podrá pausar cuando arranque.'
          : this.motivoDePausa() === 'POSE_RECOVERY'
            ? 'El robot se está reubicando en el mapa y se reanudará solo en unos segundos. Si reanudas ahora, ' +
              'interrumpes la reubicación.'
            : this.perdido()
              ? 'El robot se perdió en el mapa: revísalo y reanuda, o mándalo a casa.'
              : null
    };
  });

  readonly puedeIniciar = computed(
    () =>
      this.inventarioId() !== null &&
      this.robotId() !== null &&
      this.zonasMarcadas().length > 0 &&
      this.enMarcha() === null &&
      this._tanda().status === 'ready' &&
      !this.ocupado()
  );

  async cargar(): Promise<void> {
    this._inventarios.set({ status: 'loading' });
    try {
      const todos = await this.api.inventarios();
      // Solo los abiertos: en un inventario cerrado no se recorre.
      this._inventarios.set({ status: 'ready', value: todos.filter((i) => !i.EndDate) });
    } catch (error) {
      this._inventarios.set({ status: 'error', ...apiFailure(error) });
    }
  }

  elegirInventario(id: string | null): void {
    this.inventarioId.set(id);
    this.robotId.set(null);
    this.zonasMarcadas.set([]);
    this._progresoPorZona.set(new Map());
    this._pidiendo.set(new Set());
    this._tanda.set(OCIOSO);
    this._accion.set(OCIOSO);
    this.pararRefresco();
    this._progreso.set(null);
    this._latido.set(null);
  }

  async elegirRobot(id: number | null): Promise<void> {
    this.robotId.set(id);
    this._accion.set(OCIOSO);
    this.pararRefresco();
    this._progreso.set(null);
    this._latido.set(null);
    if (id === null) {
      this._tanda.set(OCIOSO);
      return;
    }
    await this.consultarTanda();
  }

  /** Mira otra pestaña: la de una zona, o General (`null`). Trae su avance enseguida. */
  verZona(id: number | null): void {
    if (id === this.zonaVista()) return;
    this.zonaVista.set(id);
    const inv = this.inventarioId();
    if (inv !== null) void this.refrescarProgreso(inv);
  }

  /** Las zonas de General de una vez (el multiselect ordenado). */
  fijarZonas(ids: readonly number[]): void {
    this.zonasMarcadas.set([...ids]);
    this.traerLasQueFaltan();
  }

  /** Marcar la pone al final del recorrido; desmarcarla la quita y las de detrás suben. */
  alternarZona(idZone: number): void {
    const actuales = this.zonasMarcadas();
    this.zonasMarcadas.set(
      actuales.includes(idZone) ? actuales.filter((z) => z !== idZone) : [...actuales, idZone]
    );
    this.traerLasQueFaltan();
  }

  /** Sin tanda, General cuenta las marcadas: la que se acaba de marcar trae su avance (si ya lo tuvo). */
  private traerLasQueFaltan(): void {
    const inv = this.inventarioId();
    if (inv === null || this.zonaVista() !== null) return;
    const faltan = this.zonasDeGeneral().filter((id) => !this._progresoPorZona().has(id) && !this._pidiendo().has(id));
    if (faltan.length > 0) void this.traerZonas(inv, faltan);
  }

  /** El número de la zona en el recorrido (1, 2…), o `null` si no está marcada. */
  ordenDe(idZone: number): number | null {
    const i = this.zonasMarcadas().indexOf(idZone);
    return i === -1 ? null : i + 1;
  }

  /** Mueve una zona marcada un puesto antes (`-1`) o después (`1`) en el recorrido. */
  moverZona(idZone: number, sentido: -1 | 1): void {
    const lista = [...this.zonasMarcadas()];
    const i = lista.indexOf(idZone);
    const j = i + sentido;
    if (i === -1 || j < 0 || j >= lista.length) return;
    [lista[i], lista[j]] = [lista[j], lista[i]];
    this.zonasMarcadas.set(lista);
  }

  /** Inicia la tanda con las zonas marcadas, en su orden. La nube las encadena una tras otra. */
  async iniciar(): Promise<void> {
    const inv = this.inventarioId();
    const robot = this.robotId();
    if (!this.puedeIniciar() || inv === null || robot === null) return;

    const zonas = this.zonasMarcadas();
    await this.ordenar(() => this.api.iniciarTanda(inv, robot, zonas));
  }

  /** Inicia el recorrido de UNA zona (su pestaña): una tanda con solo esa zona. */
  async iniciarZona(idZone: number): Promise<void> {
    const inv = this.inventarioId();
    const robot = this.robotId();
    if (inv === null || robot === null || this.enMarcha() !== null || this._tanda().status !== 'ready' || this.ocupado())
      return;
    await this.ordenar(() => this.api.iniciarTanda(inv, robot, [idZone]));
  }

  /** Pausa la zona en curso. Se puede reanudar después. */
  async pausar(): Promise<void> {
    await this.ordenEnMarcha((inv, robot) => this.api.pausar(inv, robot));
  }

  /** Sigue la zona pausada donde se quedó. */
  async reanudar(): Promise<void> {
    await this.ordenEnMarcha((inv, robot) => this.api.reanudar(inv, robot));
  }

  /** Cancela la zona en curso y con ella la tanda entera. El robot se queda donde está. */
  async cancelar(): Promise<void> {
    await this.ordenEnMarcha((inv, robot) => this.api.cancelar(inv, robot));
  }

  /**
   * Manda el robot al dock: con tanda, también la detiene. Sin tanda (el robot quedó fuera de casa
   * tras Detener) solo lo manda al dock: la respuesta no es una tanda, así que se vuelve a consultar.
   */
  async volverAlDock(): Promise<void> {
    if (this.enMarcha() !== null) {
      await this.ordenEnMarcha((inv, robot) => this.api.volverAlDock(inv, robot));
      return;
    }
    const inv = this.inventarioId();
    const robot = this.robotId();
    if (inv === null || robot === null || !this.botones().casa) return;
    this._accion.set({ status: 'loading' });
    try {
      await this.api.volverAlDock(inv, robot);
      if (this.inventarioId() !== inv || this.robotId() !== robot) return;
      this._accion.set(OCIOSO);
      await this.refrescarLatido(robot);
    } catch (error) {
      this._accion.set({ status: 'error', ...falloDeOrden(error) });
    }
  }

  /**
   * Lo que se sondea mientras hay tanda: el avance, la tanda (en qué zona va, o si se detuvo) y el
   * latido (la pausa). Cuando la tanda deja de estar en marcha se deja de sondear: lo último que se
   * trajo ya cuenta cómo terminó.
   */
  async refrescar(): Promise<void> {
    const inv = this.inventarioId();
    const robot = this.robotId();
    if (inv === null) return;
    await Promise.all([
      this.refrescarProgreso(inv),
      robot !== null ? this.refrescarTanda(inv, robot) : Promise.resolve(),
      robot !== null ? this.refrescarLatido(robot) : Promise.resolve()
    ]);
    if (
      this.temporizador !== null &&
      this.enMarcha() === null &&
      this.recorridoSinTanda() === null &&
      this._tanda().status === 'ready'
    ) {
      this.pararRefresco();
    }
  }

  ngOnDestroy(): void {
    this.pararRefresco();
  }

  private async ordenEnMarcha(
    llamar: (inv: string, robot: number) => Promise<RobotBatchView>
  ): Promise<void> {
    const inv = this.inventarioId();
    const robot = this.robotId();
    if (inv === null || robot === null || this.enMarcha() === null || this.ocupado()) return;

    await this.ordenar(() => llamar(inv, robot));
  }

  /** Manda una orden y deja la tanda que devuelve como la que se mira. */
  private async ordenar(llamar: () => Promise<RobotBatchView>): Promise<void> {
    const inv = this.inventarioId();
    const robot = this.robotId();
    this._accion.set({ status: 'loading' });
    try {
      const tanda = await llamar();
      if (this.inventarioId() !== inv || this.robotId() !== robot) return;   // respuesta tardía
      this._accion.set({ status: 'ready', value: tanda });
      this._tanda.set({ status: 'ready', value: tanda });
      // En marcha o no, se sondea al menos una vez: si ya se detuvo, el propio refresco lo apaga.
      this.empezarRefresco();
    } catch (error) {
      this._accion.set({ status: 'error', ...falloDeOrden(error) });
      // Otra tanda en marcha, o ninguna a la que mandar la orden: se trae la de verdad.
      if (inv !== null && robot !== null) await this.refrescarTanda(inv, robot);
    }
  }

  private async consultarTanda(): Promise<void> {
    const inv = this.inventarioId();
    const robot = this.robotId();
    if (inv === null || robot === null) return;

    this._tanda.set({ status: 'loading' });
    try {
      const tanda = await this.api.tanda(inv, robot);
      if (this.inventarioId() !== inv || this.robotId() !== robot) return;   // respuesta tardía
      this._tanda.set({ status: 'ready', value: tanda });
      if (tanda?.Status === 'Running') {
        // Ya estaba andando: se marcan sus zonas en su orden y se sigue su avance.
        this.zonasMarcadas.set(tanda.Zones.map((z) => z.IdZone));
        this.empezarRefresco();
      } else {
        // Sin tanda: el avance y el latido se traen una vez. Si dicen que hay un recorrido vivo que
        // no salió de KiBot, se sigue igual que una tanda.
        await Promise.all([this.refrescarProgreso(inv), this.refrescarLatido(robot)]);
        if (this.recorridoSinTanda() !== null && this.temporizador === null) this.empezarRefresco();
      }
    } catch (error) {
      this._tanda.set({ status: 'error', ...apiFailure(error) });
    }
  }

  private async refrescarProgreso(inv: string): Promise<void> {
    // El de todo el inventario (el que cuenta el mini-reproductor) y el de cada zona que se mira:
    // la de su pestaña, o en General las de la tanda.
    const z = this.zonaVista();
    const zonas = z !== null ? [z] : [...this.zonasDeGeneral()];
    await Promise.all([
      (async () => {
        try {
          const progreso = await this.api.progreso(inv);
          // Si mientras tanto se cambió de inventario, esta respuesta ya no es de lo que se mira.
          if (this.inventarioId() === inv) this._progreso.set(progreso);
        } catch {
          // Un refresco que falla no tumba la pantalla: el siguiente lo vuelve a intentar.
        }
      })(),
      this.traerZonas(inv, zonas)
    ]);
  }

  /**
   * El avance de esas zonas, marcadas como «pidiendo» mientras llega. Una petición que falla se
   * reintenta una vez: con la tanda terminada no hay sondeo que lo vuelva a pedir, y sin esto General
   * se quedaba sin el avance de esa zona hasta entrar en su pestaña.
   */
  private async traerZonas(inv: string, zonas: readonly number[]): Promise<void> {
    if (zonas.length === 0) return;
    this._pidiendo.set(new Set([...this._pidiendo(), ...zonas]));
    await Promise.all(
      zonas.map(async (id) => {
        for (let intento = 0; intento < 2; intento++) {
          try {
            const progreso = await this.api.progreso(inv, id);
            if (this.inventarioId() !== inv) return;
            const mapa = new Map(this._progresoPorZona());
            mapa.set(id, progreso);
            this._progresoPorZona.set(mapa);
            break;
          } catch {
            // Se reintenta una vez; después, el siguiente refresco (si lo hay) o volver a la pestaña.
          }
        }
        if (this.inventarioId() === inv) {
          const pidiendo = new Set(this._pidiendo());
          pidiendo.delete(id);
          this._pidiendo.set(pidiendo);
        }
      })
    );
  }

  private async refrescarTanda(inv: string, robot: number): Promise<void> {
    try {
      const tanda = await this.api.tanda(inv, robot);
      if (this.inventarioId() === inv && this.robotId() === robot) this._tanda.set({ status: 'ready', value: tanda });
    } catch {
      // Igual que el avance: se queda la última que se vio hasta el siguiente refresco.
    }
  }

  private async refrescarLatido(robot: number): Promise<void> {
    try {
      const latido = await this.api.estado(robot);
      if (this.robotId() === robot) this._latido.set(latido);
    } catch {
      // Sin latido no se sabe si está en pausa: se enseña en marcha hasta el siguiente.
    }
  }

  private empezarRefresco(): void {
    this.pararRefresco();
    this.temporizador = setInterval(() => void this.refrescar(), REFRESCO_MS);
    void this.refrescar();
  }

  private pararRefresco(): void {
    if (this.temporizador !== null) {
      clearInterval(this.temporizador);
      this.temporizador = null;
    }
  }
}
