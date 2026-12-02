import { Injectable, computed, inject, signal } from '@angular/core';

import { apiFailure } from '../../core/http/api-error';
import { InventoriesApiService } from '../inventories/inventories-api.service';
import { Inventory } from '../inventories/inventories.models';
import { RobotApiService } from '../robot/robot-api.service';
import {
  NivelDeConfianza,
  RobotInventoryBox,
  RobotInventoryBoxes,
  RobotInventoryZoneCount,
  ladoTexto,
  nivelDeConfianza,
  pasilloTexto,
  seccionDe,
  textoDeConfianza,
  tramoTexto
} from '../robot/robot.models';
import { MarcadorEnElPlano, ZonaPintada, zonasPintadasDe } from '../warehouse-map/plan-canvas/plan-canvas';
import { WarehouseMap } from '../warehouse-map/warehouse-map.models';
import { Async } from '../warehouse-map/warehouse-map.store';

const OCIOSO = { status: 'idle' } as const;

/** Una zona que se puede consultar: las del inventario, o `'none'` (las cajas sin zona). */
export type ZonaConsultable = number | 'none';

/** Los filtros activos: trabajan sobre lo ya consultado, sin volver a pedir. */
export interface FiltrosDeLecturas {
  readonly texto: string;
  /** Un pasillo por su número, o un tramo de borde por su código (`C2`). */
  readonly pasillo: number | string | null;
  readonly lado: 'left' | 'right' | null;
  readonly estado: 'Resolved' | 'Ambiguous' | null;
  readonly confianza: NivelDeConfianza | null;
}

const SIN_FILTROS: FiltrosDeLecturas = { texto: '', pasillo: null, lado: null, estado: null, confianza: null };

/** Una fila de la tabla. */
export interface FilaDeLectura {
  readonly numero: number;
  readonly epc: string;
  readonly codigo: string | null;
  readonly zona: string;
  readonly estado: 'Ubicada' | 'Ambigua';
  readonly pasillo: string;
  readonly lado: string;
  readonly tramo: string;
  readonly segmento: string;
  readonly estanteria: string;
  readonly lecturas: number;
  readonly senal: string;
  readonly confianza: string;
  readonly nivel: NivelDeConfianza;
  readonly visto: string | null;
  readonly rackId: string | null;
  readonly rackSide: string | null;
}

export const FILAS_POR_PAGINA = [50, 100, 200] as const;

/**
 * «Lecturas del inventario»: dónde quedó cada caja de un inventario (abierto o cerrado).
 *
 * <p>Se eligen una o varias zonas y se <b>consulta una vez</b>; los filtros (EPC/código, pasillo, lado,
 * estado, confianza) y la paginación trabajan en el navegador sobre lo traído. El plano solo marca
 * las cajas de la página que se ve: con miles de cajas, marcarlas todas no se leería.</p>
 */
@Injectable()
export class InventoryReadingsStore {
  private readonly api = inject(RobotApiService);
  private readonly inventariosApi = inject(InventoriesApiService);

  private readonly _inventario = signal<Async<Inventory>>(OCIOSO);
  private readonly _conteos = signal<Async<RobotInventoryZoneCount[]>>(OCIOSO);
  private readonly _mapa = signal<Async<WarehouseMap>>(OCIOSO);
  private readonly _consulta = signal<Async<RobotInventoryBoxes>>(OCIOSO);
  /** Las zonas de la última consulta (lo elegido puede haber cambiado después). */
  private readonly _consultadas = signal<readonly ZonaConsultable[]>([]);

  readonly inventario = this._inventario.asReadonly();
  readonly conteos = this._conteos.asReadonly();
  readonly mapa = this._mapa.asReadonly();
  readonly consulta = this._consulta.asReadonly();
  readonly consultadas = this._consultadas.asReadonly();

  readonly zonasElegidas = signal<readonly ZonaConsultable[]>([]);
  readonly filtros = signal<FiltrosDeLecturas>(SIN_FILTROS);
  readonly pagina = signal(1);
  readonly porPagina = signal<number>(100);
  /** La caja elegida (su EPC): resalta su fila y su marca. */
  readonly elegida = signal<string | null>(null);

  /** El inventario, si ya está. */
  readonly inv = computed(() => {
    const i = this._inventario();
    return i.status === 'ready' ? i.value : null;
  });

  private readonly nombresDeZona = computed(() => {
    const m = new Map<number, string>();
    for (const z of this.inv()?.Zones ?? []) m.set(z.IdZone, z.Name);
    return m;
  });

  private nombreDeZona(id: number | null | undefined): string {
    return id === null || id === undefined ? 'Sin zona' : (this.nombresDeZona().get(id) ?? `Zona ${id}`);
  }

  /** Lo que se ofrece en el multiselect: las zonas del inventario y las que tienen cajas, más «Sin zona». */
  readonly opcionesDeZona = computed(() => {
    const c = this._conteos();
    const cuenta = new Map<number | null, number>(
      c.status === 'ready' ? c.value.map((x) => [x.IdZone, x.Count] as const) : []
    );
    const ids = new Set<number>([
      ...(this.inv()?.Zones ?? []).map((z) => z.IdZone),
      ...[...cuenta.keys()].filter((k): k is number => k !== null)
    ]);
    const n = (k: number | null) => (cuenta.get(k) ?? 0).toLocaleString('en-US');
    const opciones: { id: ZonaConsultable; nombre: string }[] = [...ids].map((id) => ({
      id,
      nombre: `${this.nombreDeZona(id)} · ${n(id)}`
    }));
    if ((cuenta.get(null) ?? 0) > 0) opciones.push({ id: 'none', nombre: `Sin zona · ${n(null)}` });
    return opciones;
  });

  readonly cajas = computed<readonly RobotInventoryBox[]>(() => {
    const c = this._consulta();
    return c.status === 'ready' ? c.value.Items : [];
  });

  readonly filtradas = computed<readonly RobotInventoryBox[]>(() => {
    const f = this.filtros();
    const texto = f.texto.trim().toUpperCase();
    return this.cajas().filter(
      (c) =>
        (texto === '' || c.Epc.toUpperCase().includes(texto) || (c.Code ?? '').toUpperCase().includes(texto)) &&
        (f.pasillo === null || esDelPasillo(c, f.pasillo)) &&
        (f.lado === null || c.RackSide === f.lado) &&
        (f.estado === null || c.Status === f.estado) &&
        (f.confianza === null || nivelDeConfianza(c) === f.confianza)
    );
  });

  readonly totalPaginas = computed(() => Math.max(1, Math.ceil(this.filtradas().length / this.porPagina())));

  /** La página que se ve, siempre dentro de rango aunque los filtros dejen menos filas. */
  readonly paginaActual = computed(() => Math.min(Math.max(1, this.pagina()), this.totalPaginas()));

  readonly filas = computed<readonly FilaDeLectura[]>(() => {
    const desde = (this.paginaActual() - 1) * this.porPagina();
    return this.filtradas()
      .slice(desde, desde + this.porPagina())
      .map((c, i) => this.fila(c, desde + i + 1));
  });

  /** «1–100 de 1.204». */
  readonly rango = computed(() => {
    const total = this.filtradas().length;
    if (total === 0) return { desde: 0, hasta: 0, total };
    const desde = (this.paginaActual() - 1) * this.porPagina() + 1;
    return { desde, hasta: Math.min(total, desde + this.porPagina() - 1), total };
  });

  readonly resumen = computed(() => {
    const f = this.filtradas();
    const ambiguas = f.filter((c) => c.Status === 'Ambiguous').length;
    return { total: f.length, ubicadas: f.length - ambiguas, ambiguas, traidas: this.cajas().length };
  });

  /** Los pasillos que hay en lo consultado, para el filtro. Las cajas de un borde no cuentan. */
  readonly pasillos = computed(() =>
    [
      ...new Set(
        this.cajas()
          .filter((c) => seccionDe(c) === null)
          .map((c) => c.AisleNumber)
          .filter((n): n is number => n !== null && n !== undefined)
      )
    ].sort((a, b) => a - b)
  );

  /** Los tramos de borde que hay en lo consultado (`C1A`, `C2`), para el filtro. */
  readonly bordes = computed(() =>
    [...new Set(this.cajas().map((c) => seccionDe(c)).filter((s): s is string => s !== null))].sort()
  );

  /** Los filtros aplicados, para enseñarlos como chips que se quitan. */
  readonly filtrosActivos = computed(() => {
    const f = this.filtros();
    const chips: { clave: keyof FiltrosDeLecturas; texto: string }[] = [];
    if (f.texto.trim() !== '') chips.push({ clave: 'texto', texto: `«${f.texto.trim()}»` });
    if (f.pasillo !== null)
      chips.push({ clave: 'pasillo', texto: typeof f.pasillo === 'string' ? `Borde ${f.pasillo}` : `Pasillo ${f.pasillo}` });
    if (f.lado !== null) chips.push({ clave: 'lado', texto: ladoTexto(f.lado) });
    if (f.estado !== null) chips.push({ clave: 'estado', texto: f.estado === 'Resolved' ? 'Ubicadas' : 'Ambiguas' });
    if (f.confianza !== null) chips.push({ clave: 'confianza', texto: `Confianza ${f.confianza}` });
    return chips;
  });

  /** Las cajas de la página, marcadas en el plano con su número. */
  readonly marcadores = computed<readonly MarcadorEnElPlano[]>(() =>
    this.filas().flatMap((f) =>
      f.rackId && f.rackSide
        ? [{ rackId: f.rackId, side: f.rackSide, etiqueta: String(f.numero), tono: f.nivel, activo: this.elegida() === f.epc }]
        : []
    )
  );

  /** Las zonas consultadas, pintadas en el plano. */
  readonly zonasPintadas = computed<readonly ZonaPintada[]>(() => {
    const m = this._mapa();
    if (m.status !== 'ready') return [];
    const ids = new Set(this._consultadas().filter((z): z is number => z !== 'none'));
    return zonasPintadasDe(m.value, (id) => this.nombresDeZona().get(id) ?? null).filter((z) => ids.has(z.idZone));
  });

  readonly puedeConsultar = computed(() => this.zonasElegidas().length > 0 && this._consulta().status !== 'loading');

  // --- acciones ------------------------------------------------------------------------------

  /** El inventario (de la lista, que incluye cerrados), sus conteos por zona y su plano. */
  async cargar(idInventory: string): Promise<void> {
    if (this.inv()?._id !== idInventory) {
      // Otro inventario: nada de lo consultado ni elegido del anterior vale.
      this._consulta.set(OCIOSO);
      this._consultadas.set([]);
      this._mapa.set(OCIOSO);
      this.zonasElegidas.set([]);
      this.filtros.set(SIN_FILTROS);
      this.pagina.set(1);
      this.elegida.set(null);
    }
    this._inventario.set({ status: 'loading' });
    try {
      const inv = (await this.inventariosApi.inventarios()).find((i) => i._id === idInventory);
      if (!inv) {
        this._inventario.set({ status: 'error', message: 'No existe ese inventario o no tienes acceso.', details: [] });
        return;
      }
      this._inventario.set({ status: 'ready', value: inv });
      if (this.zonasElegidas().length === 0 && (inv.Zones ?? []).length > 0) this.zonasElegidas.set([inv.Zones![0].IdZone]);
      await Promise.all([this.cargarConteos(idInventory), this.cargarMapa(inv)]);
    } catch (error) {
      this._inventario.set({ status: 'error', ...apiFailure(error) });
    }
  }

  /** La única llamada con datos: las cajas de las zonas elegidas. Los filtros se conservan. */
  async consultar(): Promise<void> {
    const inv = this.inv();
    const zonas = this.zonasElegidas();
    if (!inv || zonas.length === 0) return;
    this._consulta.set({ status: 'loading' });
    this.pagina.set(1);
    this.elegida.set(null);
    try {
      const r = await this.api.cajasDelInventario(inv._id, zonas);
      this._consultadas.set(zonas);
      this._consulta.set({ status: 'ready', value: r });
    } catch (error) {
      this._consulta.set({ status: 'error', ...apiFailure(error) });
    }
  }

  fijarFiltro(cambio: Partial<FiltrosDeLecturas>): void {
    this.filtros.update((f) => ({ ...f, ...cambio }));
    this.pagina.set(1);
  }

  quitarFiltro(clave: keyof FiltrosDeLecturas): void {
    this.fijarFiltro({ [clave]: SIN_FILTROS[clave] } as Partial<FiltrosDeLecturas>);
  }

  limpiarFiltros(): void {
    this.filtros.set(SIN_FILTROS);
    this.pagina.set(1);
  }

  irAPagina(n: number): void {
    this.pagina.set(Math.min(Math.max(1, n), this.totalPaginas()));
  }

  fijarPorPagina(n: number): void {
    this.porPagina.set(n);
    this.pagina.set(1);
  }

  private async cargarConteos(idInventory: string): Promise<void> {
    this._conteos.set({ status: 'loading' });
    try {
      this._conteos.set({ status: 'ready', value: await this.api.zonasConCajas(idInventory) });
    } catch (error) {
      this._conteos.set({ status: 'error', ...apiFailure(error) });
    }
  }

  private async cargarMapa(inv: Inventory): Promise<void> {
    if (!inv.MapId || inv.MapVersion === null || inv.MapVersion === undefined) return;
    this._mapa.set({ status: 'loading' });
    try {
      this._mapa.set({ status: 'ready', value: await this.api.mapa(inv.MapId, inv.MapVersion) });
    } catch (error) {
      this._mapa.set({ status: 'error', ...apiFailure(error) });
    }
  }

  private fila(c: RobotInventoryBox, numero: number): FilaDeLectura {
    const f = { Confidence: c.Confidence, Status: c.Status };
    return {
      numero,
      epc: c.Epc,
      codigo: c.Code ?? null,
      zona: this.nombreDeZona(c.IdZone),
      estado: c.Status === 'Ambiguous' ? 'Ambigua' : 'Ubicada',
      pasillo: pasilloTexto(c.AisleNumber ?? null, null, seccionDe(c)),
      lado: c.RackSide ? ladoTexto(c.RackSide) : '—',
      tramo: tramoTexto(c.Tramo),
      segmento: c.Segment === null || c.Segment === undefined ? '—' : String(c.Segment),
      estanteria: c.RackId ?? '—',
      lecturas: c.Readings,
      senal: c.MeanRssi === null || c.MeanRssi === undefined ? '—' : `${Math.round(c.MeanRssi)} dBm`,
      confianza: textoDeConfianza(f),
      nivel: nivelDeConfianza(f),
      visto: c.FirstReadAt ?? null,
      rackId: c.RackId ?? null,
      rackSide: c.RackSide ?? null
    };
  }
}

/** Si una caja es de ese pasillo (número) o de ese tramo de borde (código, por su `Section`). */
export function esDelPasillo(c: RobotInventoryBox, pasillo: number | string): boolean {
  const borde = seccionDe(c);
  return typeof pasillo === 'string' ? borde === pasillo.toUpperCase() : borde === null && c.AisleNumber === pasillo;
}

/** Lo que llega del filtro de pasillo: un número, o el código de un borde. */
export function valorDePasillo(valor: number | string): number | string {
  return typeof valor === 'number' || /^\d+$/.test(valor) ? Number(valor) : valor;
}
