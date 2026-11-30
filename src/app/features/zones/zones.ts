import { ChangeDetectionStrategy, Component, OnInit, computed, effect, inject, input, untracked } from '@angular/core';

import { CompanyPicker } from '../../core/company/company-picker';
import { CompanyStore } from '../../core/company/company.store';
import { KiBotButton } from '../../shared/ui/kibot-button/kibot-button';
import { KiBotErrorState } from '../../shared/ui/kibot-error-state/kibot-error-state';
import { KiBotIcon } from '../../shared/ui/kibot-icon/kibot-icon';
import { KiBotLoadingIndicator } from '../../shared/ui/kibot-loading-indicator/kibot-loading-indicator';
import { KiBotSelect, KiBotSelectOpcion } from '../../shared/ui/kibot-select/kibot-select';
import { rejillaDelMapa } from '../box-search/box-search';
import { PlanCanvas } from '../warehouse-map/plan-canvas/plan-canvas';
import { TRAMO_SIN_ANCLAS, TramoDeZona } from './geofence';
import { PestanaDeZonas, ZonesStore } from './zones.store';

/**
 * Zonas: las de la compañía —manuales o de la API del cliente, como en Witag— y sus geocercas en el
 * plano, por pasillos y tramo (2026-11-19; antes, por dos anclas).
 *
 * <p>Desde noviembre de 2026 vive dentro de «Planos y zonas»: con `embebido`, la pestaña llega por
 * `pestana` y el título, el selector de compañía y las pestañas propias los pone el contenedor.</p>
 *
 * <p>Existe porque el cliente del robot no usa Witag: sin esto no tendría zonas ni dónde situarlas,
 * y sin zonas con geocerca no se puede crear un inventario del robot.</p>
 */
@Component({
  selector: 'kibot-zones',
  imports: [CompanyPicker, KiBotButton, KiBotErrorState, KiBotIcon, KiBotLoadingIndicator, KiBotSelect, PlanCanvas],
  providers: [ZonesStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './zones.html',
  styleUrl: './zones.scss'
})
export class Zones implements OnInit {
  protected readonly store = inject(ZonesStore);
  private readonly companias = inject(CompanyStore);

  protected readonly tramoSinAnclas = TRAMO_SIN_ANCLAS;

  /** Los tres tramos que sabe recorrer el robot. */
  protected readonly tramos: readonly { id: TramoDeZona; nombre: string }[] = [
    { id: 'inf', nombre: 'Inferior' },
    { id: 'sup', nombre: 'Superior' },
    { id: 'todo', nombre: 'Todo el pasillo' }
  ];

  readonly embebido = input(false);
  readonly pestana = input<PestanaDeZonas | null>(null);

  protected readonly pestanas: readonly { id: PestanaDeZonas; nombre: string }[] = [
    { id: 'manuales', nombre: 'Zonas manuales' },
    { id: 'externa', nombre: 'API del cliente' },
    { id: 'geocercas', nombre: 'Geocercas' }
  ];

  protected readonly opcionesDePlano = computed<KiBotSelectOpcion[]>(() => {
    const l = this.store.planos();
    return l.status === 'ready' ? l.value.map((p) => ({ id: p.MapId, nombre: p.Name, detalle: `v${p.Version}` })) : [];
  });

  protected readonly opcionesDeZona = computed<KiBotSelectOpcion[]>(() => {
    const z = this.store.zonas();
    if (z.status !== 'ready') return [];
    // Solo las que todavía no están en el plano: las situadas se editan con su lápiz, en la lista.
    const situadas = this.situadas();
    return z.value.filter((zona) => !situadas.has(zona.ID)).map((zona) => ({ id: zona.ID, nombre: zona.NAME }));
  });

  /** Las zonas que ya tienen geocerca en este plano. */
  private readonly situadas = computed(() => new Set(this.store.zonasPintadas().map((p) => p.idZone)));

  /** La geocerca que se está editando (se eligió con su lápiz), o null si se sitúa una zona nueva. */
  protected readonly editando = computed(() => {
    const id = this.store.zonaId();
    return id === null ? null : (this.store.geocercasDelPlano().find((g) => g.idZone === id) ?? null);
  });

  protected readonly rejilla = computed(() => {
    const m = this.store.mapa();
    return m.status === 'ready' ? rejillaDelMapa(m.value) : null;
  });

  /** Con API externa configurada, las zonas son las del cliente y las manuales no se usan. */
  protected readonly usaExterna = computed(() => {
    const e = this.store.externa();
    return e.status === 'ready' && e.value !== null;
  });

  constructor() {
    // Cambiar de compañía —aquí o en otra pantalla— recarga todo lo de esta.
    effect(() => {
      this.companias.companiaId();
      untracked(() => void this.store.cargar());
    });

    // Embebido, la pestaña la elige el contenedor.
    effect(() => {
      const p = this.pestana();
      if (p !== null) untracked(() => this.store.pestana.set(p));
    });
  }

  ngOnInit(): void {
    void this.companias.cargar();
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement | HTMLSelectElement).value;
  }

  protected alElegirPlano(evento: Event): void {
    const v = this.valor(evento);
    void this.store.elegirPlano(v === '' ? null : v);
  }

  protected alElegirZona(evento: Event): void {
    const v = this.valor(evento);
    this.store.elegirZona(v === '' ? null : Number(v));
  }

  /** Lo que se dice de los pasillos elegidos: «Pasillos 24 a 25», o el primero mientras falta el otro. */
  protected readonly pasillosElegidos = computed(() => {
    const s = this.store.seccion();
    if (s !== null) return `Borde ${s}`;
    const d = this.store.desde();
    const h = this.store.hasta();
    if (d === null) return null;
    if (h === null) return `Pasillo ${d}`;
    const [lo, hi] = [Math.min(d, h), Math.max(d, h)];
    return lo === hi ? `Pasillo ${lo}` : `Pasillos ${lo} a ${hi}`;
  });
}
