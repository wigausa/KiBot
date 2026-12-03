import { Injectable, computed, inject, signal } from '@angular/core';

import { CompanyStore } from '../../core/company/company.store';
import { apiFailure } from '../../core/http/api-error';
import { WarehouseMap, WarehouseMapZone } from '../warehouse-map/warehouse-map.models';
import { Async } from '../warehouse-map/warehouse-map.store';
import { ZonaPintada, zonasPintadasDe } from '../warehouse-map/plan-canvas/plan-canvas';
import {
  Ancla,
  anclasDe,
  anclasDeLaGeocerca,
  anclasDelBorde,
  anclasDelMapa,
  bordesBloqueados as bordesBloqueadosDe,
  carasDeLaZona,
  carasDelSpan,
  carasOcupadas,
  geocercaEntre,
  pasillosBloqueados as bloqueadosDe,
  SpanDeZona,
  spanDeBorde,
  spanDeLaZona,
  TRAMO_SIN_ANCLAS,
  TramoDeZona
} from './geofence';
import { ZonesApiService } from './zones-api.service';
import {
  ExternalHeader,
  ExternalParam,
  ExternalZoneConfig,
  ManualZone,
  MapSaveResult,
  MapSummary,
  ZonaEnUso,
  ZoneOption
} from './zones.models';

const OCIOSO = { status: 'idle' } as const;

export type PestanaDeZonas = 'manuales' | 'externa' | 'geocercas';

/**
 * El estado de la pantalla Zonas: las manuales, la API externa y las geocercas de la compañía
 * elegida.
 *
 * <p>Se provee en el componente, como los demás stores de pantalla: al salir se destruye.</p>
 */
@Injectable()
export class ZonesStore {
  private readonly api = inject(ZonesApiService);
  private readonly companias = inject(CompanyStore);

  readonly pestana = signal<PestanaDeZonas>('manuales');
  readonly companiaId = this.companias.companiaId;

  // --- zonas manuales ---------------------------------------------------------------------------

  private readonly _manuales = signal<Async<ManualZone[]>>(OCIOSO);
  readonly manuales = this._manuales.asReadonly();

  /** La que se está editando; nula para crear una nueva. */
  readonly editandoId = signal<number | null>(null);
  readonly nombre = signal('');
  readonly idDelCliente = signal('');

  private readonly _accionManual = signal<Async<string>>(OCIOSO);
  readonly accionManual = this._accionManual.asReadonly();

  readonly puedeGuardarManual = computed(
    () => this.companiaId() !== null && this.nombre().trim() !== '' && this._accionManual().status !== 'loading'
  );

  // --- zona externa -----------------------------------------------------------------------------

  private readonly _externa = signal<Async<ExternalZoneConfig | null>>(OCIOSO);
  readonly externa = this._externa.asReadonly();

  readonly nombreExterna = signal('');
  readonly url = signal('');
  readonly cabeceras = signal<ExternalHeader[]>([]);
  readonly parametros = signal<ExternalParam[]>([]);

  private readonly _accionExterna = signal<Async<string>>(OCIOSO);
  readonly accionExterna = this._accionExterna.asReadonly();

  readonly puedeGuardarExterna = computed(
    () =>
      this.companiaId() !== null &&
      this.nombreExterna().trim() !== '' &&
      this.url().trim() !== '' &&
      this._accionExterna().status !== 'loading'
  );

  // --- geocercas --------------------------------------------------------------------------------

  private readonly _planos = signal<Async<MapSummary[]>>(OCIOSO);
  readonly planos = this._planos.asReadonly();
  private readonly _zonas = signal<Async<ZoneOption[]>>(OCIOSO);
  readonly zonas = this._zonas.asReadonly();
  private readonly _mapa = signal<Async<WarehouseMap>>(OCIOSO);
  readonly mapa = this._mapa.asReadonly();

  /**
   * Las zonas de este plano que ya usó algún inventario, con los nombres de esos inventarios. Su
   * geocerca está fija (el backend lo exige): moverla haría que el mismo id fuese otra superficie.
   */
  private readonly _enUso = signal<ReadonlyMap<number, readonly string[]>>(new Map());
  readonly enUso = this._enUso.asReadonly();

  readonly planoId = signal<string | null>(null);
  readonly zonaId = signal<number | null>(null);
  /** El primer pasillo elegido (2026-11-19: la zona se elige por pasillos, no por anclas). */
  readonly desde = signal<number | null>(null);
  /** El último; igual al primero en una zona de un solo pasillo. */
  readonly hasta = signal<number | null>(null);
  readonly tramo = signal<TramoDeZona>('todo');
  /**
   * El tramo de borde elegido (`C2`), si la zona es un borde (2026-11-26). Un borde va solo en su
   * zona: elegirlo olvida los pasillos, y elegir un pasillo lo olvida a él.
   */
  readonly seccion = signal<string | null>(null);
  /** El pasillo bajo el cursor en el lienzo, para la vista previa antes del segundo clic. */
  readonly sobre = signal<number | null>(null);
  /**
   * Si entra la cara de borde del primer pasillo (su lado B, la del bloque de antes) y la del último
   * (su lado A, la del bloque de después). Por defecto sí (2026-11-23).
   */
  readonly incluirPrimero = signal(true);
  readonly incluirUltimo = signal(true);

  private readonly _guardado = signal<Async<MapSaveResult>>(OCIOSO);
  readonly guardado = this._guardado.asReadonly();

  private readonly mapaListo = computed(() => {
    const m = this._mapa();
    return m.status === 'ready' ? m.value : null;
  });

  readonly anclas = computed<Ancla[]>(() => {
    const m = this.mapaListo();
    return m ? anclasDelMapa(m) : [];
  });

  /** La geocerca que ya tiene la zona elegida en este plano, si tiene. */
  readonly geocercaActual = computed<WarehouseMapZone | null>(() => {
    const m = this.mapaListo();
    const id = this.zonaId();
    return m && id !== null ? (m.Zones ?? []).find((z) => z.IdZone === id && z.Points.length >= 2) ?? null : null;
  });

  /**
   * Las zonas que ya tienen geocerca en este plano, cada una con su color: así se ve lo ocupado y no
   * se dibuja otra encima. La elegida va con el borde discontinuo.
   */
  readonly zonasPintadas = computed<ZonaPintada[]>(() => {
    const m = this.mapaListo();
    const elegida = this.zonaId();
    return m
      ? zonasPintadasDe(m, (id) => this.nombreDeZona(id)).map((z) => ({
          ...z,
          actual: z.idZone === elegida,
          fija: this._enUso().has(z.idZone)
        }))
      : [];
  });

  /**
   * Si la zona elegida tiene ya geocerca en este plano y algún inventario la usó: los nombres de
   * esos inventarios. Desde el 2026-11-13 se puede mover igual (opción A): los inventarios ya
   * hechos no cambian, porque congelaron su versión; solo se avisa.
   */
  readonly zonaEnUso = computed<readonly string[] | null>(() => {
    const id = this.zonaId();
    if (id === null || this.geocercaActual() === null) return null;
    return this._enUso().get(id) ?? null;
  });

  /** Las zonas del plano con su geocerca, para la lista: «Cocina · P1.1 → P3.I», con su color. */
  readonly geocercasDelPlano = computed(() => {
    const m = this.mapaListo();
    if (!m) return [];
    const colores = new Map(this.zonasPintadas().map((z) => [z.idZone, z.color]));
    return (m.Zones ?? []).map((z) => {
      const par = anclasDeLaGeocerca(this.anclas(), z);
      return {
        idZone: z.IdZone,
        color: colores.get(z.IdZone) ?? null,
        fija: this._enUso().has(z.IdZone),
        nombre: this.nombreDeZona(z.IdZone) ?? z.Name,
        anclas: par
          ? `${par[0].seccion ? `Borde ${par[0].seccion} · ` : ''}${par[0].etiqueta} → ${par[1].etiqueta}`
          : 'dibujada a mano',
        bordes: textoDeBordes(spanDeLaZona(this.anclas(), z)),
        caras: carasDeLaZona(m, this.anclas(), z).length
      };
    });
  });

  /** Las dos anclas que se guardan, sacadas de los pasillos y el tramo elegidos. */
  readonly par = computed<[Ancla, Ancla] | null>(() => {
    const s = this.seccion();
    if (s !== null) return anclasDelBorde(this.anclas(), s);
    const d = this.desde();
    const h = this.hasta();
    return d !== null && h !== null ? anclasDe(this.anclas(), d, h, this.tramo()) : null;
  });

  /** Si ya hay algo elegido: los dos pasillos, o un borde. */
  readonly hayEleccion = computed(() => this.seccion() !== null || (this.desde() !== null && this.hasta() !== null));

  /** Los tramos de borde del plano, para elegirlos también desde una lista. */
  readonly bordesDelPlano = computed(() => {
    const m = this.mapaListo();
    if (!m) return [];
    const bloqueados = new Set(this.bordesBloqueados());
    return m.Aisles.filter((a) => a.Number === null && !!a.Section).map((a) => ({
      codigo: a.Section as string,
      bloqueado: bloqueados.has(a.Section as string)
    }));
  });

  /** Los bordes con todas sus caras en otra zona. */
  readonly bordesBloqueados = computed(() => {
    const m = this.mapaListo();
    return m ? bordesBloqueadosDe(m, this.ocupadas()) : [];
  });

  /** El rectángulo que dibujan las dos anclas elegidas. */
  readonly puntos = computed(() => {
    const p = this.par();
    return p ? geocercaEntre(p[0], p[1]) : null;
  });

  /**
   * Los pasillos elegidos no tienen las anclas de ese tramo en este plano (un pasillo sin tramo
   * superior, por ejemplo): el robot no sabría recorrer la zona.
   */
  readonly parInvalido = computed(() => this.hayEleccion() && this.par() === null);

  /**
   * Las caras que ya son de otra zona (2026-11-23: por cara). Una cara solo puede ser de una zona.
   */
  readonly ocupadas = computed<Map<string, number>>(() => {
    const m = this.mapaListo();
    return m ? carasOcupadas(m, this.anclas(), this.zonaId()) : new Map();
  });

  /** Los pasillos con sus dos lados de otra zona en el tramo elegido: el lienzo los enseña bloqueados. */
  readonly pasillosBloqueados = computed(() => {
    const m = this.mapaListo();
    return m ? bloqueadosDe(m, this.ocupadas(), this.tramo()) : [];
  });

  /** Lo elegido, con el último pasillo provisional (el que está bajo el cursor) mientras falta. */
  private readonly spanElegido = computed<SpanDeZona | null>(() => {
    const s = this.seccion();
    if (s !== null) return spanDeBorde(s);
    const d = this.desde();
    // Con el primero elegido, el pasillo bajo el cursor enseña lo que entraría antes del segundo clic.
    const h = this.hasta() ?? (d !== null ? (this.sobre() ?? d) : null);
    return d !== null && h !== null
      ? { desde: d, hasta: h, tramo: this.tramo(), sinPrimero: !this.incluirPrimero(), sinUltimo: !this.incluirUltimo() }
      : null;
  });

  /**
   * Los dos bordes de lo elegido, para las casillas: el lado B del primer pasillo (bloque de antes) y
   * el lado A del último (bloque de después). En un solo pasillo son sus dos lados.
   */
  readonly bordes = computed(() => {
    const d = this.desde();
    const h = this.hasta();
    // Un tramo de borde no tiene bloques vecinos: entra entero.
    if (d === null || h === null || this.seccion() !== null) return null;
    const [lo, hi] = [Math.min(d, h), Math.max(d, h)];
    return {
      primero: { pasillo: lo, lado: 'B', bloque: `${lo - 1}-${lo}` },
      ultimo: { pasillo: hi, lado: 'A', bloque: `${hi}-${hi + 1}` }
    };
  });

  /** Qué se señala en el lienzo: lo que entraría con los pasillos elegidos, o lo que ya tiene. */
  readonly resaltadas = computed(() => {
    const m = this.mapaListo();
    if (!m) return [];
    const span = this.spanElegido();
    if (span) return carasDelSpan(m, span);
    const actual = this.geocercaActual();
    return actual ? carasDeLaZona(m, this.anclas(), actual) : [];
  });

  /** Cuántas caras entrarían en la zona con lo elegido. */
  readonly carasQueEntran = computed(() => (this.hayEleccion() ? this.resaltadas().length : 0));

  /** Las zonas que ya tienen alguna de las caras elegidas. El backend no dejaría guardarla. */
  readonly pisa = computed(() => {
    const m = this.mapaListo();
    if (!m || !this.hayEleccion()) return [];
    const ocupadas = this.ocupadas();
    const ids = new Set(
      this.resaltadas()
        .map((c) => ocupadas.get(`${c.rackId}|${c.side}`))
        .filter((id): id is number => id !== undefined)
    );
    return [...ids].map((id) => this.nombreDeZona(id) ?? (m.Zones ?? []).find((z) => z.IdZone === id)?.Name ?? `Zona ${id}`);
  });

  readonly puedeGuardarGeocerca = computed(
    () =>
      this.zonaId() !== null &&
      this.puntos() !== null &&
      !this.parInvalido() &&
      this.carasQueEntran() > 0 &&
      this.pisa().length === 0 &&
      this._guardado().status !== 'loading'
  );

  /**
   * Un clic en un pasillo del lienzo: el primero fija el inicio, el segundo el final (el mismo dos
   * veces, una zona de un solo pasillo). Un tercer clic empieza de nuevo.
   */
  elegirPasillo(numero: number): void {
    if (this.pasillosBloqueados().includes(numero)) return;
    if (this.seccion() !== null) {
      // Se pasa de un borde a pasillos: se empieza de cero con ellos.
      this.seccion.set(null);
      this.desde.set(null);
      this.hasta.set(null);
      if (this.tramo() === 'borde') this.tramo.set('todo');
    }
    if (this.desde() === null || this.hasta() !== null) {
      this.desde.set(numero);
      this.hasta.set(null);
    } else {
      this.hasta.set(numero);
    }
    this._guardado.set(OCIOSO);
  }

  /**
   * Un tramo de borde como zona, pulsándolo en el plano o en la lista: entra entero y se recorre de su
   * .i a su .1.
   * Pulsar el mismo otra vez lo suelta.
   */
  elegirBorde(codigo: string): void {
    if (this.bordesBloqueados().includes(codigo)) return;
    const mismo = this.seccion() === codigo;
    this.seccion.set(mismo ? null : codigo);
    this.desde.set(null);
    this.hasta.set(null);
    this.tramo.set(mismo ? 'todo' : 'borde');
    this.incluirPrimero.set(true);
    this.incluirUltimo.set(true);
    this._guardado.set(OCIOSO);
  }

  /** Cambia el tramo. Lo elegido se queda: se ve al momento qué caras entran en el otro tramo. */
  elegirTramo(tramo: TramoDeZona): void {
    if (this.seccion() !== null) this.seccion.set(null);
    this.tramo.set(tramo);
    this._guardado.set(OCIOSO);
  }

  /** «Empezar de nuevo»: olvida los pasillos elegidos y sus bordes, no la zona. */
  borrarPasillos(): void {
    this.seccion.set(null);
    if (this.tramo() === 'borde') this.tramo.set('todo');
    this.desde.set(null);
    this.hasta.set(null);
    this.incluirPrimero.set(true);
    this.incluirUltimo.set(true);
    this._guardado.set(OCIOSO);
  }

  /** Mete o deja fuera la cara de un borde. */
  incluirBorde(cual: 'primero' | 'ultimo', incluir: boolean): void {
    (cual === 'primero' ? this.incluirPrimero : this.incluirUltimo).set(incluir);
    this._guardado.set(OCIOSO);
  }

  // --- carga ------------------------------------------------------------------------------------

  /** Todo lo de la compañía elegida. Se llama al entrar y al cambiar de compañía. */
  async cargar(): Promise<void> {
    this.limpiarManual();
    this.limpiarGeocerca();
    this.planoId.set(null);
    this._mapa.set(OCIOSO);

    const compania = this.companiaId();
    if (compania === null) {
      this._manuales.set(OCIOSO);
      this._externa.set(OCIOSO);
      this._planos.set(OCIOSO);
      this._zonas.set(OCIOSO);
      return;
    }

    await Promise.all([
      this.cargarManuales(compania),
      this.cargarExterna(compania),
      this.cargarPlanos(compania),
      this.cargarZonas(compania)
    ]);
  }

  private async cargarManuales(compania: number): Promise<void> {
    this._manuales.set({ status: 'loading' });
    try {
      const todas = await this.api.manuales();
      if (this.companiaId() !== compania) return;
      this._manuales.set({
        status: 'ready',
        value: todas.filter((z) => z.COMPANY_ID === compania && z.ACTIVE !== false).sort((a, b) => a.NAME.localeCompare(b.NAME))
      });
    } catch (error) {
      this._manuales.set({ status: 'error', ...apiFailure(error) });
    }
  }

  private async cargarExterna(compania: number): Promise<void> {
    this._externa.set({ status: 'loading' });
    try {
      const todas = await this.api.externas();
      if (this.companiaId() !== compania) return;
      const suya = todas.find((z) => z.CompanyId === compania && z.Active) ?? null;
      this._externa.set({ status: 'ready', value: suya });
      this.nombreExterna.set(suya?.Name ?? '');
      this.url.set(suya?.URL ?? '');
      this.cabeceras.set((suya?.Headers ?? []).map((h) => ({ ...h })));
      this.parametros.set((suya?.Params ?? []).map((p) => ({ ...p })));
    } catch (error) {
      this._externa.set({ status: 'error', ...apiFailure(error) });
    }
  }

  private async cargarPlanos(compania: number): Promise<void> {
    this._planos.set({ status: 'loading' });
    try {
      const planos = await this.api.planosDeCompania(compania);
      if (this.companiaId() === compania) this._planos.set({ status: 'ready', value: planos });
    } catch (error) {
      this._planos.set({ status: 'error', ...apiFailure(error) });
    }
  }

  private async cargarZonas(compania: number): Promise<void> {
    this._zonas.set({ status: 'loading' });
    try {
      const zonas = await this.api.zonasDeCompania(compania);
      if (this.companiaId() === compania) this._zonas.set({ status: 'ready', value: zonas.filter((z) => z.ACTIVE !== false) });
    } catch (error) {
      this._zonas.set({ status: 'error', ...apiFailure(error) });
    }
  }

  // --- zonas manuales ---------------------------------------------------------------------------

  editarManual(zona: ManualZone): void {
    this.editandoId.set(zona.ID);
    this.nombre.set(zona.NAME);
    this.idDelCliente.set(zona.ZONE_ID === null ? '' : String(zona.ZONE_ID));
    this._accionManual.set(OCIOSO);
  }

  limpiarManual(): void {
    this.editandoId.set(null);
    this.nombre.set('');
    this.idDelCliente.set('');
    this._accionManual.set(OCIOSO);
  }

  async guardarManual(): Promise<void> {
    const compania = this.companiaId();
    if (!this.puedeGuardarManual() || compania === null) return;

    const texto = this.idDelCliente().trim();
    const borrador = {
      NAME: this.nombre().trim(),
      COMPANY_ID: compania,
      ZONE_ID: texto === '' || !Number.isInteger(Number(texto)) ? null : Number(texto)
    };
    const id = this.editandoId();

    this._accionManual.set({ status: 'loading' });
    try {
      if (id === null) await this.api.crearManual(borrador);
      else await this.api.editarManual(id, borrador);
      const hecho = id === null ? `Zona «${borrador.NAME}» creada.` : `Zona «${borrador.NAME}» guardada.`;
      this.limpiarManual();
      this._accionManual.set({ status: 'ready', value: hecho });
      await Promise.all([this.cargarManuales(compania), this.cargarZonas(compania)]);
    } catch (error) {
      this._accionManual.set({ status: 'error', ...apiFailure(error) });
    }
  }

  /**
   * Borra una zona manual. Antes pregunta al backend si algún inventario la usa: si la usa, el
   * backend contesta con el motivo y se enseña tal cual, sin borrar.
   */
  async borrarManual(zona: ManualZone): Promise<void> {
    const compania = this.companiaId();
    if (compania === null || this._accionManual().status === 'loading') return;

    this._accionManual.set({ status: 'loading' });
    try {
      await this.api.validarBorrado(zona.ID);
      await this.api.borrarManual(zona.ID);
      if (this.editandoId() === zona.ID) this.limpiarManual();
      this._accionManual.set({ status: 'ready', value: `Zona «${zona.NAME}» borrada.` });
      await Promise.all([this.cargarManuales(compania), this.cargarZonas(compania)]);
    } catch (error) {
      this._accionManual.set({ status: 'error', ...apiFailure(error) });
    }
  }

  // --- zona externa -----------------------------------------------------------------------------

  anadirCabecera(): void {
    this.cabeceras.update((l) => [...l, { HeaderName: '', Value: '' }]);
  }

  quitarCabecera(i: number): void {
    this.cabeceras.update((l) => l.filter((_, j) => j !== i));
  }

  cambiarCabecera(i: number, campo: keyof ExternalHeader, valor: string): void {
    this.cabeceras.update((l) => l.map((h, j) => (j === i ? { ...h, [campo]: valor } : h)));
  }

  anadirParametro(): void {
    this.parametros.update((l) => [...l, { ParamName: '', Value: '' }]);
  }

  quitarParametro(i: number): void {
    this.parametros.update((l) => l.filter((_, j) => j !== i));
  }

  cambiarParametro(i: number, campo: keyof ExternalParam, valor: string): void {
    this.parametros.update((l) => l.map((p, j) => (j === i ? { ...p, [campo]: valor } : p)));
  }

  /** Crea o guarda la configuración. Una segunda activa en la compañía da 409, y se enseña. */
  async guardarExterna(): Promise<void> {
    const compania = this.companiaId();
    if (!this.puedeGuardarExterna() || compania === null) return;

    const actual = this._externa();
    const id = actual.status === 'ready' ? actual.value?.IdZone ?? null : null;
    const borrador = {
      Name: this.nombreExterna().trim(),
      URL: this.url().trim(),
      // Una fila a medio llenar no se manda: el cliente la recibiría como cabecera vacía.
      Headers: this.cabeceras().filter((h) => h.HeaderName.trim() !== ''),
      Params: this.parametros().filter((p) => p.ParamName.trim() !== ''),
      CompanyId: compania
    };

    this._accionExterna.set({ status: 'loading' });
    try {
      if (id === null) await this.api.crearExterna(borrador);
      else await this.api.editarExterna(id, borrador);
      this._accionExterna.set({ status: 'ready', value: 'Configuración guardada.' });
      await Promise.all([this.cargarExterna(compania), this.cargarZonas(compania)]);
    } catch (error) {
      this._accionExterna.set({ status: 'error', ...apiFailure(error) });
    }
  }

  /** Quita la API: la compañía vuelve a sus zonas manuales. */
  async borrarExterna(): Promise<void> {
    const compania = this.companiaId();
    const actual = this._externa();
    if (compania === null || actual.status !== 'ready' || actual.value === null) return;

    this._accionExterna.set({ status: 'loading' });
    try {
      await this.api.borrarExterna(actual.value.IdZone);
      this._accionExterna.set({ status: 'ready', value: 'Configuración quitada: se usan las zonas manuales.' });
      await Promise.all([this.cargarExterna(compania), this.cargarZonas(compania)]);
    } catch (error) {
      this._accionExterna.set({ status: 'error', ...apiFailure(error) });
    }
  }

  // --- geocercas --------------------------------------------------------------------------------

  async elegirPlano(mapId: string | null): Promise<void> {
    this.planoId.set(mapId);
    this.limpiarGeocerca();
    this._enUso.set(new Map());
    if (mapId === null) {
      this._mapa.set(OCIOSO);
      return;
    }

    this._mapa.set({ status: 'loading' });
    try {
      // Si no llegan las zonas en uso, la pantalla deja intentarlo y el backend lo rechaza igual.
      const [mapa, enUso] = await Promise.all([
        this.api.planoVigente(mapId),
        this.api.zonasEnUso(mapId).catch((): ZonaEnUso[] => [])
      ]);
      if (this.planoId() !== mapId) return;
      this._enUso.set(new Map(enUso.map((z) => [z.IdZone, z.Inventories])));
      this._mapa.set({ status: 'ready', value: mapa });
    } catch (error) {
      this._mapa.set({ status: 'error', ...apiFailure(error) });
    }
  }

  /**
   * Elige la zona y, si ya tiene geocerca hecha con anclas, precarga sus pasillos y su tramo para
   * poder moverla. Una dibujada a mano se abre vacía: se vuelve a situar por pasillos.
   */
  elegirZona(idZone: number | null): void {
    this.zonaId.set(idZone);
    this._guardado.set(OCIOSO);
    const actual = this.geocercaActual();
    const span = actual ? spanDeLaZona(this.anclas(), actual) : null;
    this.seccion.set(span?.seccion ?? null);
    this.desde.set(span?.seccion ? null : (span?.desde ?? null));
    this.hasta.set(span?.seccion ? null : (span?.hasta ?? null));
    this.tramo.set(span?.tramo ?? 'todo');
    this.incluirPrimero.set(!span?.sinPrimero);
    this.incluirUltimo.set(!span?.sinUltimo);
  }

  /** Si la zona elegida tiene una geocerca dibujada a mano (no sale de dos anclas). */
  readonly geocercaAMano = computed(() => {
    const actual = this.geocercaActual();
    return actual !== null && spanDeLaZona(this.anclas(), actual) === null;
  });

  limpiarGeocerca(): void {
    this.zonaId.set(null);
    this.seccion.set(null);
    this.desde.set(null);
    this.hasta.set(null);
    this.sobre.set(null);
    this.tramo.set('todo');
    this.incluirPrimero.set(true);
    this.incluirUltimo.set(true);
    this._guardado.set(OCIOSO);
  }

  /**
   * Guarda la geocerca como una versión nueva del plano, con todas las demás tal como estaban.
   * Se parte de la versión vigente que se cargó, entera, para no perder nada de lo que KiBot no
   * dibuja (muros, puertas…).
   */
  async guardarGeocerca(): Promise<void> {
    const mapa = this.mapaListo();
    const id = this.zonaId();
    const puntos = this.puntos();
    // Sin las anclas de ese tramo el robot no sabría recorrer la zona: mejor que no llegue a guardarse.
    if (this.parInvalido()) {
      this._guardado.set({ status: 'error', message: TRAMO_SIN_ANCLAS, details: [] });
      return;
    }
    if (!this.puedeGuardarGeocerca() || !mapa || id === null || !puntos) return;

    const nueva: WarehouseMapZone = {
      IdZone: id,
      Name: this.nombreDeZona(id) ?? `Zona ${id}`,
      Shape: 'rect',
      Points: puntos.map((p) => ({ X: p.X, Y: p.Y })),
      // Un borde entra entero: no tiene bloques vecinos que dejar fuera.
      ExcludeFirstEdge: this.seccion() === null && !this.incluirPrimero(),
      ExcludeLastEdge: this.seccion() === null && !this.incluirUltimo()
    };
    const zonas = (mapa.Zones ?? []).filter((z) => z.IdZone !== id);

    this._guardado.set({ status: 'loading' });
    try {
      const resultado = await this.api.guardarVersion({ ...mapa, Zones: [...zonas, nueva] });
      this._guardado.set({ status: 'ready', value: resultado });
      // Se recarga la vigente: la siguiente geocerca tiene que partir de la versión recién guardada.
      const vigente = await this.api.planoVigente(mapa.MapId);
      if (this.planoId() === mapa.MapId) this._mapa.set({ status: 'ready', value: vigente });
    } catch (error) {
      this._guardado.set({ status: 'error', ...apiFailure(error) });
    }
  }

  private nombreDeZona(id: number): string | null {
    const z = this._zonas();
    return z.status === 'ready' ? z.value.find((x) => x.ID === id)?.NAME ?? null : null;
  }
}

/** «sin el lado B del 22», para la lista de geocercas; vacío si entran los dos bordes. */
export function textoDeBordes(span: SpanDeZona | null): string {
  if (!span || span.seccion) return '';
  const [lo, hi] = [Math.min(span.desde, span.hasta), Math.max(span.desde, span.hasta)];
  const fuera = [
    ...(span.sinPrimero ? [`el lado B del ${lo}`] : []),
    ...(span.sinUltimo ? [`el lado A del ${hi}`] : [])
  ];
  return fuera.length ? `sin ${fuera.join(' ni ')}` : '';
}
