import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { DatePipe, DecimalPipe } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';

import { KiBotButton } from '../../shared/ui/kibot-button/kibot-button';
import { KiBotConfirm } from '../../shared/ui/kibot-confirm/kibot-confirm';
import { KiBotErrorState } from '../../shared/ui/kibot-error-state/kibot-error-state';
import { KiBotLoadingIndicator } from '../../shared/ui/kibot-loading-indicator/kibot-loading-indicator';
import { KiBotMultiselect, KiBotOpcionId } from '../../shared/ui/kibot-multiselect/kibot-multiselect';
import { KiBotSelect, KiBotSelectOpcion } from '../../shared/ui/kibot-select/kibot-select';
import { KiBotTab, KiBotTabs } from '../../shared/ui/kibot-tabs/kibot-tabs';
import { rejillaDelMapa } from '../box-search/box-search';
import { Inventory } from '../inventories/inventories.models';
import { InventoriesStore } from '../inventories/inventories.store';
import { InventoryDetail } from '../inventories/inventory-detail';
import { RobotContextStore } from '../robot/robot-context.store';
import { PlanCanvas } from '../warehouse-map/plan-canvas/plan-canvas';
import { InventoryTrack } from './inventory-track';
import {
  FILAS_POR_PAGINA,
  FiltrosDeLecturas,
  InventoryReadingsStore,
  valorDePasillo,
  ZonaConsultable
} from './inventory-readings.store';

export type PestanaDeInventario = 'ficha' | 'recorrido' | 'cajas';

const PESTANAS: readonly KiBotTab[] = [
  { id: 'ficha', label: 'Ficha' },
  { id: 'recorrido', label: 'Recorrido' },
  { id: 'cajas', label: 'Cajas' }
];

const NOTAS: Record<PestanaDeInventario, string> = {
  ficha: 'Los datos del inventario y lo que se ha recorrido hasta ahora.',
  recorrido: 'Por dónde fue el robot en cada recorrido: en vivo si sigue abierto, y para repetirlo si ya terminó.',
  cajas: 'Dónde quedó cada caja de las zonas que consultes. Los filtros trabajan sobre lo ya consultado.'
};

function pestanaDe(valor: string | null): PestanaDeInventario {
  return valor === 'recorrido' || valor === 'cajas' ? valor : 'ficha';
}

/**
 * Un inventario (`/inventarios/:id/lecturas`), en tres pestañas (`?tab=`): la ficha, el recorrido
 * del robot sobre el plano y dónde quedó cada caja de las zonas que se consulten.
 *
 * <p>Sustituye al panel lateral de Inventarios (2026-11-17): la tarjeta de un inventario, abierto o
 * cerrado, abre esta pantalla. Lo que hacía el panel —ir a Control o Buscar, editar, cerrar— sigue
 * aquí, en la cabecera, que es el mismo `kibot-inventory-detail`.</p>
 */
@Component({
  selector: 'kibot-inventory-readings',
  imports: [
    KiBotButton,
    KiBotErrorState,
    KiBotLoadingIndicator,
    KiBotMultiselect,
    KiBotSelect,
    KiBotTabs,
    InventoryDetail,
    InventoryTrack,
    PlanCanvas,
    RouterLink,
    DatePipe,
    DecimalPipe
  ],
  providers: [InventoryReadingsStore, InventoriesStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './inventory-readings.html',
  styleUrl: './inventory-readings.scss'
})
export class InventoryReadings {
  protected readonly store = inject(InventoryReadingsStore);
  private readonly inventarios = inject(InventoriesStore);
  private readonly contexto = inject(RobotContextStore);
  private readonly confirmar = inject(KiBotConfirm);
  private readonly router = inject(Router);
  private readonly ruta = inject(ActivatedRoute);

  protected readonly filasPorPagina = FILAS_POR_PAGINA;
  protected readonly pestanas = PESTANAS;

  /** La pestaña de `?tab=`; sin ella, la ficha. */
  protected readonly pestana = toSignal(this.ruta.queryParamMap.pipe(map((p) => pestanaDe(p.get('tab')))), {
    initialValue: pestanaDe(this.ruta.snapshot.queryParamMap.get('tab'))
  });

  protected readonly notaDePestana = computed(() => NOTAS[this.pestana()]);

  /** Cómo fue cerrar el inventario desde aquí (para enseñar un fallo). */
  protected readonly cierre = computed(() => this.inventarios.cierre());

  protected readonly rejilla = computed(() => {
    const m = this.store.mapa();
    return m.status === 'ready' ? rejillaDelMapa(m.value) : null;
  });

  protected readonly opcionesDePasillo = computed<KiBotSelectOpcion[]>(() =>
    [
      ...this.store.pasillos().map((p) => ({ id: p, nombre: `Pasillo ${p}` })),
      // Los tramos de borde, por su código: no tienen número de pasillo.
      ...this.store.bordes().map((b) => ({ id: b, nombre: `Borde ${b}` }))
    ]
  );

  protected readonly opcionesDeLado: KiBotSelectOpcion[] = [
    { id: 'left', nombre: 'Izquierda' },
    { id: 'right', nombre: 'Derecha' }
  ];

  protected readonly opcionesDeEstado: KiBotSelectOpcion[] = [
    { id: 'Resolved', nombre: 'Ubicadas' },
    { id: 'Ambiguous', nombre: 'Ambiguas' }
  ];

  protected readonly opcionesDeConfianza: KiBotSelectOpcion[] = [
    { id: 'alta', nombre: 'Alta' },
    { id: 'media', nombre: 'Media' },
    { id: 'baja', nombre: 'Baja o ambigua' }
  ];

  /** Las páginas a enseñar: la primera, la última y las vecinas de la actual. */
  protected readonly paginas = computed<(number | null)[]>(() => {
    const total = this.store.totalPaginas();
    const actual = this.store.paginaActual();
    const set = new Set([1, total, actual - 1, actual, actual + 1].filter((p) => p >= 1 && p <= total));
    const orden = [...set].sort((a, b) => a - b);
    const salida: (number | null)[] = [];
    orden.forEach((p, i) => {
      if (i > 0 && p - orden[i - 1] > 1) salida.push(null);
      salida.push(p);
    });
    return salida;
  });

  constructor() {
    // Con la pantalla abierta puede cambiar el id (otro inventario): Angular reutiliza el componente.
    this.ruta.paramMap.pipe(takeUntilDestroyed()).subscribe((p) => {
      const id = p.get('id');
      if (id) void this.store.cargar(id);
    });
  }

  protected irAPestana(id: string): void {
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { tab: id === 'ficha' ? null : id },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
  }

  protected elegirZonas(ids: KiBotOpcionId[]): void {
    this.store.zonasElegidas.set(ids.map((x) => (x === 'none' ? 'none' : Number(x))) as ZonaConsultable[]);
  }

  protected fijar<K extends keyof FiltrosDeLecturas>(clave: K, valor: KiBotOpcionId | null): void {
    const v = valor === null || valor === '' ? null : clave === 'pasillo' ? valorDePasillo(valor) : valor;
    this.store.fijarFiltro({ [clave]: v } as Partial<FiltrosDeLecturas>);
  }

  protected alEscribir(evento: Event): void {
    this.store.fijarFiltro({ texto: (evento.target as HTMLInputElement).value });
  }

  protected elegirFila(epc: string): void {
    this.store.elegida.set(this.store.elegida() === epc ? null : epc);
  }

  /** La marca del plano lleva el número de su fila. */
  protected alPulsarMarca(etiqueta: string): void {
    const fila = this.store.filas().find((f) => String(f.numero) === etiqueta);
    if (!fila) return;
    this.store.elegida.set(fila.epc);
    document.getElementById(`lectura-${etiqueta}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // --- lo que hacía el panel de Inventarios ----------------------------------------------------

  protected async irAControl(inventario: Inventory): Promise<void> {
    await this.fijarContexto(inventario);
    void this.router.navigate(['/control']);
  }

  protected async irABuscar(inventario: Inventory): Promise<void> {
    await this.fijarContexto(inventario);
    void this.router.navigate(['/buscar']);
  }

  /** Editar vive en Inventarios: se vuelve allí con el panel de edición abierto. */
  protected editar(inventario: Inventory): void {
    void this.router.navigate(['/inventarios'], { queryParams: { editar: inventario._id } });
  }

  protected async cerrar(inventario: Inventory): Promise<void> {
    const si = await this.confirmar.preguntar({
      titulo: `¿Cerrar «${inventario.Name}»?`,
      mensaje: 'Un inventario cerrado no se puede reabrir. Sus lecturas se siguen pudiendo consultar aquí.',
      aceptar: 'Cerrar inventario',
      peligro: true
    });
    if (!si) return;
    await this.inventarios.cerrarYa(inventario);
    if (this.inventarios.cierre().status === 'ready') {
      void this.contexto.cargar(true);
      await this.store.cargar(inventario._id);
    }
  }

  private async fijarContexto(inventario: Inventory): Promise<void> {
    await this.contexto.cargar();
    this.contexto.elegirInventario(inventario._id);
  }
}
