import { ChangeDetectionStrategy, Component, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';

import { CompanyPicker } from '../../core/company/company-picker';
import { CompanyStore } from '../../core/company/company.store';
import { apiFailure } from '../../core/http/api-error';
import { KiBotButton } from '../../shared/ui/kibot-button/kibot-button';
import { KiBotConfirm } from '../../shared/ui/kibot-confirm/kibot-confirm';
import { KiBotErrorState } from '../../shared/ui/kibot-error-state/kibot-error-state';
import { KiBotLoadingIndicator } from '../../shared/ui/kibot-loading-indicator/kibot-loading-indicator';
import { KiBotModal } from '../../shared/ui/kibot-modal/kibot-modal';
import { KiBotTab, KiBotTabs } from '../../shared/ui/kibot-tabs/kibot-tabs';
import { rejillaDelMapa } from '../box-search/box-search';
import { RobotApiService } from '../robot/robot-api.service';
import { CaraResaltada, PlanCanvas, ZonaPintada, zonasPintadasDe } from '../warehouse-map/plan-canvas/plan-canvas';
import { PlanCuarto, PlanSaveResult, WarehouseMap as Plano, WarehousePlan } from '../warehouse-map/warehouse-map.models';
import { CuartosEditor } from '../warehouse-map/cuartos-editor/cuartos-editor';
import { bordesConCuarto } from '../warehouse-map/cuartos-editor/cuartos';
import { Async } from '../warehouse-map/warehouse-map.store';
import { WarehouseMap } from '../warehouse-map/warehouse-map';
import { Zones } from '../zones/zones';
import { ZonesApiService } from '../zones/zones-api.service';
import { MapSaveResult, MapSummary, MapVersionInfo } from '../zones/zones.models';
import { PestanaDeZonas } from '../zones/zones.store';

type PestanaDePlanos = 'planos' | 'zonas' | 'cliente' | 'geocercas';

const PESTANAS: readonly KiBotTab[] = [
  { id: 'planos', label: 'Planos' },
  { id: 'zonas', label: 'Zonas' },
  { id: 'geocercas', label: 'Geocercas' },
  { id: 'cliente', label: 'API del cliente' }
];

/** De la pestaña de aquí a la de la pantalla de Zonas. */
const PESTANA_DE_ZONAS: Record<Exclude<PestanaDePlanos, 'planos'>, PestanaDeZonas> = {
  zonas: 'manuales',
  cliente: 'externa',
  geocercas: 'geocercas'
};

/** Lo que se está duplicando: de qué plano, con qué nombre y qué se copia. */
interface Duplicado {
  readonly origen: MapSummary;
  nombre: string;
  copiarGeocercas: boolean;
  editarDibujo: boolean;
}

/**
 * Planos y zonas: todo lo que se prepara ANTES de crear un inventario, en un solo módulo.
 *
 * <ol>
 *   <li><b>Planos</b>: los planos de la compañía, el editor para dibujar uno nuevo y, por plano,
 *       ver (el mapa, sus versiones y el historial, con restaurar geocercas), duplicar y archivar.</li>
 *   <li><b>Zonas</b>: las zonas manuales de la compañía.</li>
 *   <li><b>Geocercas</b>: dónde está cada zona en el plano (dos anclas de pasillo).</li>
 *   <li><b>API del cliente</b>: si el cliente da sus zonas por API, en vez de las manuales.</li>
 * </ol>
 *
 * <p><b>El dibujo de un plano no se edita en sitio</b> (2026-11-13): para cambiarlo se duplica, con
 * o sin geocercas, editando el dibujo de la copia. Las geocercas sí se editan en cualquier plano.</p>
 */
@Component({
  selector: 'kibot-maps-zones',
  imports: [
    CompanyPicker,
    KiBotButton,
    KiBotErrorState,
    KiBotLoadingIndicator,
    KiBotModal,
    KiBotTabs,
    PlanCanvas,
    WarehouseMap,
    Zones,
    DatePipe,
    CuartosEditor
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './maps-zones.html',
  styleUrl: './maps-zones.scss'
})
export class MapsZones implements OnInit {
  protected readonly companias = inject(CompanyStore);
  private readonly zonasApi = inject(ZonesApiService);
  private readonly robotApi = inject(RobotApiService);
  private readonly confirmador = inject(KiBotConfirm);
  private readonly router = inject(Router);
  private readonly ruta = inject(ActivatedRoute);

  protected readonly pestanas = PESTANAS;
  protected readonly tab = toSignal(
    this.ruta.queryParamMap.pipe(map((p) => pestanaDe(p.get('tab')))),
    { initialValue: pestanaDe(this.ruta.snapshot.queryParamMap.get('tab')) }
  );

  protected readonly pestanaDeZonas = computed<PestanaDeZonas | null>(() => {
    const t = this.tab();
    return t === 'planos' ? null : PESTANA_DE_ZONAS[t];
  });

  protected readonly planos = signal<Async<MapSummary[]>>({ status: 'idle' });
  /** Con planos ya hechos el editor queda plegado: lo habitual es mirar, no dibujar. */
  protected readonly dibujando = signal(false);
  /** Si la lista enseña también los archivados. */
  protected readonly verArchivados = signal(false);
  /** El resultado de la última acción sobre un plano (duplicar, archivar, restaurar), para decirlo. */
  protected readonly aviso = signal<{ texto: string; detalles: readonly string[]; error: boolean } | null>(null);

  // --- La ventana con un plano: sus versiones, el mapa de la elegida y el historial ----------
  protected readonly planoAbierto = signal<MapSummary | null>(null);
  protected readonly versiones = signal<Async<MapVersionInfo[]>>({ status: 'idle' });
  /** La versión que se ve en el mapa; al abrir, la vigente. */
  protected readonly versionVista = signal<number | null>(null);
  /** El mapa de la versión vista. */
  protected readonly planoCargado = signal<Async<Plano>>({ status: 'idle' });
  protected readonly restaurando = signal(false);
  /** La zona cuyas estanterías se resaltan en el plano. */
  protected readonly zonaResaltada = signal<number | null>(null);

  // --- Los cuartos del plano (2026-11-27): se cambian en el mismo plano, con una versión nueva ---
  /** Los cuartos editados y sin guardar; null si no se ha tocado nada. */
  protected readonly cuartosEditados = signal<PlanCuarto[] | null>(null);
  protected readonly guardandoCuartos = signal(false);

  /** El mapa vigente cargado: solo en él se editan los cuartos. */
  protected readonly mapaVigente = computed(() => {
    const p = this.planoCargado();
    const abierto = this.planoAbierto();
    return p.status === 'ready' && abierto !== null && this.versionVista() === abierto.Version ? p.value : null;
  });
  protected readonly cuartosDelPlano = computed(
    () => this.cuartosEditados() ?? this.mapaVigente()?.Plan?.cuartos ?? []
  );
  protected readonly pasillosDelPlano = computed(() =>
    (this.mapaVigente()?.Aisles ?? [])
      .map((a) => a.Number)
      .filter((n): n is number => n !== null)
      .sort((a, b) => a - b)
  );
  protected readonly bordesDelPlano = computed(() => bordesConCuarto(this.mapaVigente(), this.cuartosDelPlano()));

  protected async guardarCuartos(): Promise<void> {
    const mapa = this.mapaVigente();
    const plano = this.planoAbierto();
    const cuartos = this.cuartosEditados();
    if (!mapa?.Plan || !plano || cuartos === null) return;

    this.guardandoCuartos.set(true);
    try {
      // El backend solo toma de la receta los cuartos: el resto sigue como estaba.
      const r = await this.zonasApi.guardarVersion({ ...mapa, Plan: { ...mapa.Plan, cuartos } });
      this.aviso.set({ texto: `Cuartos guardados como versión ${r.Version}.`, detalles: r.Warnings ?? [], error: false });
      this.cuartosEditados.set(null);
      void this.cargarPlanos();
      await this.abrirPlano({ ...plano, Version: r.Version });
    } catch (error) {
      const f = apiFailure(error);
      this.aviso.set({ texto: f.message, detalles: f.details, error: true });
    } finally {
      this.guardandoCuartos.set(false);
    }
  }

  protected readonly rejilla = computed(() => {
    const p = this.planoCargado();
    return p.status === 'ready' ? rejillaDelMapa(p.value) : null;
  });

  /** Las zonas con geocerca, cada una con su color (el mismo que en Geocercas). */
  protected readonly zonasPintadas = computed<ZonaPintada[]>(() => {
    const p = this.planoCargado();
    return p.status === 'ready' ? zonasPintadasDe(p.value) : [];
  });

  /** Las caras de la zona elegida: las que dan a sus pasillos (o, dibujada a mano, la regla vieja). */
  protected readonly caras = computed<readonly CaraResaltada[]>(() => {
    const id = this.zonaResaltada();
    return id === null ? [] : (this.zonasPintadas().find((z) => z.idZone === id)?.caras ?? []);
  });

  // --- Duplicar ------------------------------------------------------------------------------
  protected readonly duplicado = signal<Duplicado | null>(null);
  protected readonly duplicando = signal<Async<MapSaveResult>>({ status: 'idle' });
  /** La receta cargada para editar el dibujo de la copia; con ella, el editor aparece. */
  protected readonly recetaDeCopia = signal<WarehousePlan | null>(null);
  /** El pedido que se completa cuando el editor entrega la receta editada. */
  private pedidoDeCopia: Duplicado | null = null;

  /** Para el editor: duplicar con la receta editada, en vez de crear un plano suelto. */
  protected readonly guardarCopia = async (plan: WarehousePlan): Promise<PlanSaveResult> => {
    const d = this.pedidoDeCopia!;
    const r = await this.zonasApi.duplicar(d.origen.MapId, { Name: d.nombre, CopyZones: d.copiarGeocercas, Plan: { ...plan, nombre: d.nombre } });
    return r as unknown as PlanSaveResult;
  };

  constructor() {
    effect(() => {
      const id = this.companias.companiaId();
      this.verArchivados();
      untracked(() => void this.cargarPlanos(id));
    });
  }

  ngOnInit(): void {
    void this.companias.cargar();
  }

  protected irA(tab: string): void {
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { tab: tab === 'planos' ? null : tab },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
  }

  protected async cargarPlanos(companyId: number | null = this.companias.companiaId()): Promise<void> {
    if (companyId === null) {
      this.planos.set({ status: 'idle' });
      return;
    }
    this.planos.set({ status: 'loading' });
    try {
      const lista = await this.zonasApi.planosDeCompania(companyId, this.verArchivados());
      if (companyId !== this.companias.companiaId()) return;
      this.planos.set({ status: 'ready', value: lista });
      if (this.recetaDeCopia() === null) this.dibujando.set(lista.length === 0);
    } catch (error) {
      this.planos.set({ status: 'error', ...apiFailure(error) });
    }
  }

  // --- Ver un plano --------------------------------------------------------------------------

  protected async abrirPlano(plano: MapSummary): Promise<void> {
    this.planoAbierto.set(plano);
    void this.verVersion(plano.Version);
    await this.cargarVersiones(plano);
  }

  protected cerrarPlano(): void {
    this.planoAbierto.set(null);
    this.versionVista.set(null);
    this.versiones.set({ status: 'idle' });
    this.planoCargado.set({ status: 'idle' });
  }

  private async cargarVersiones(plano: MapSummary): Promise<void> {
    this.versiones.set({ status: 'loading' });
    try {
      const lista = await this.zonasApi.versiones(plano.MapId);
      if (this.planoAbierto()?.MapId === plano.MapId) this.versiones.set({ status: 'ready', value: lista });
    } catch (error) {
      this.versiones.set({ status: 'error', ...apiFailure(error) });
    }
  }

  /** Pinta en el mapa la versión elegida (de la lista o de una fila del historial). */
  protected async verVersion(version: number): Promise<void> {
    const plano = this.planoAbierto();
    if (!plano) return;
    this.versionVista.set(version);
    this.zonaResaltada.set(null);
    this.cuartosEditados.set(null);
    this.planoCargado.set({ status: 'loading' });
    try {
      const mapa = await this.robotApi.mapa(plano.MapId, version);
      if (this.planoAbierto()?.MapId === plano.MapId && this.versionVista() === version) {
        this.planoCargado.set({ status: 'ready', value: mapa });
      }
    } catch (error) {
      if (this.versionVista() === version) this.planoCargado.set({ status: 'error', ...apiFailure(error) });
    }
  }

  protected alternarZona(id: number): void {
    this.zonaResaltada.update((actual) => (actual === id ? null : id));
  }

  // --- Duplicar ------------------------------------------------------------------------------

  protected abrirDuplicar(plano: MapSummary): void {
    this.duplicando.set({ status: 'idle' });
    this.duplicado.set({ origen: plano, nombre: `${plano.Name} (copia)`, copiarGeocercas: true, editarDibujo: false });
  }

  protected cambiarDuplicado(cambio: Partial<Duplicado>): void {
    const d = this.duplicado();
    if (d) this.duplicado.set({ ...d, ...cambio });
  }

  protected async confirmarDuplicado(): Promise<void> {
    const d = this.duplicado();
    if (!d || d.nombre.trim() === '') return;

    if (d.editarDibujo) {
      // Se carga la receta del original en el editor; la copia se crea al guardar desde allí.
      this.duplicando.set({ status: 'loading' });
      try {
        const receta = await this.zonasApi.receta<WarehousePlan>(d.origen.MapId);
        this.pedidoDeCopia = { ...d, nombre: d.nombre.trim() };
        this.recetaDeCopia.set({ ...receta, nombre: d.nombre.trim() });
        this.dibujando.set(true);
        this.duplicado.set(null);
        this.duplicando.set({ status: 'idle' });
      } catch (error) {
        this.duplicando.set({ status: 'error', ...apiFailure(error) });
      }
      return;
    }

    this.duplicando.set({ status: 'loading' });
    try {
      const r = await this.zonasApi.duplicar(d.origen.MapId, { Name: d.nombre.trim(), CopyZones: d.copiarGeocercas });
      this.duplicado.set(null);
      this.duplicando.set({ status: 'idle' });
      this.aviso.set({ texto: `Se creó «${d.nombre.trim()}».`, detalles: r.Warnings ?? [], error: false });
      await this.cargarPlanos();
    } catch (error) {
      this.duplicando.set({ status: 'error', ...apiFailure(error) });
    }
  }

  /** El editor creó la copia con el dibujo editado. */
  protected async alGuardarCopia(r: PlanSaveResult): Promise<void> {
    const nombre = this.pedidoDeCopia?.nombre ?? 'la copia';
    this.recetaDeCopia.set(null);
    this.pedidoDeCopia = null;
    this.dibujando.set(false);
    this.aviso.set({ texto: `Se creó «${nombre}» con el dibujo editado.`, detalles: r.Warnings ?? [], error: false });
    await this.cargarPlanos();
  }

  protected cancelarCopia(): void {
    this.recetaDeCopia.set(null);
    this.pedidoDeCopia = null;
    this.dibujando.set(false);
  }

  // --- Archivar ------------------------------------------------------------------------------

  protected async archivar(plano: MapSummary): Promise<void> {
    const archivar = !plano.Archived;
    const seguro = await this.confirmador.preguntar({
      titulo: archivar ? `¿Archivar «${plano.Name}»?` : `¿Desarchivar «${plano.Name}»?`,
      mensaje: archivar
        ? 'Deja de ofrecerse para inventarios nuevos y desaparece de las listas. No se borra: los inventarios que lo usaron siguen igual, y se puede desarchivar.'
        : 'Vuelve a ofrecerse para inventarios nuevos.',
      aceptar: archivar ? 'Archivar' : 'Desarchivar'
    });
    if (!seguro) return;
    try {
      if (archivar) await this.zonasApi.archivar(plano.MapId);
      else await this.zonasApi.desarchivar(plano.MapId);
      this.aviso.set({ texto: archivar ? `«${plano.Name}» quedó archivado.` : `«${plano.Name}» vuelve a estar disponible.`, detalles: [], error: false });
      await this.cargarPlanos();
    } catch (error) {
      const f = apiFailure(error);
      this.aviso.set({ texto: f.message, detalles: f.details, error: true });
    }
  }

  // --- Restaurar ----------------------------------------------------------------------------

  protected async restaurar(v: MapVersionInfo): Promise<void> {
    const plano = this.planoAbierto();
    if (!plano || v.Current) return;
    const seguro = await this.confirmador.preguntar({
      titulo: `¿Restaurar las geocercas de la versión ${v.Version}?`,
      mensaje:
        `Vuelven las geocercas que tenía la v${v.Version}. El dibujo del plano no cambia, y las zonas que se ` +
        'crearon después se conservan. Se guarda como una versión nueva: no se pierde nada. Los inventarios ya hechos no cambian.',
      aceptar: 'Restaurar'
    });
    if (!seguro) return;

    this.restaurando.set(true);
    try {
      const r = await this.zonasApi.restaurar(plano.MapId, v.Version);
      this.aviso.set({ texto: `Restauradas las geocercas de la v${v.Version} como versión ${r.Version}.`, detalles: r.Warnings ?? [], error: false });
      // La restaurada es la nueva vigente: se ve en el mapa y encabeza el historial.
      void this.cargarPlanos();
      await this.abrirPlano({ ...plano, Version: r.Version });
    } catch (error) {
      const f = apiFailure(error);
      this.aviso.set({ texto: f.message, detalles: f.details, error: true });
    } finally {
      this.restaurando.set(false);
    }
  }
}

function pestanaDe(valor: string | null): PestanaDePlanos {
  return valor === 'zonas' || valor === 'cliente' || valor === 'geocercas' ? valor : 'planos';
}
