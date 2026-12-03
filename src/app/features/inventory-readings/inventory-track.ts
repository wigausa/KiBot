import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { formatDate } from '@angular/common';

import { apiFailure } from '../../core/http/api-error';
import { KiBotErrorState } from '../../shared/ui/kibot-error-state/kibot-error-state';
import { KiBotLoadingIndicator } from '../../shared/ui/kibot-loading-indicator/kibot-loading-indicator';
import { KiBotOpcionId } from '../../shared/ui/kibot-multiselect/kibot-multiselect';
import { KiBotSelect, KiBotSelectOpcion } from '../../shared/ui/kibot-select/kibot-select';
import { Inventory } from '../inventories/inventories.models';
import { RobotApiService } from '../robot/robot-api.service';
import { RobotInventoryRun, textoDeFinDeZona } from '../robot/robot.models';
import { RobotTrack } from '../robot-track/robot-track';
import { RecorridoAPedir } from '../robot-track/robot-track.store';
import { Async } from '../warehouse-map/warehouse-map.store';

/**
 * Cómo se nombra un recorrido en el selector: cuándo, qué zonas, qué robot y cómo terminó.
 * «30/11 14:15 – 15:02 · Cooler 2, DRY · RobotInventario01 · Terminada».
 */
export function textoDelRecorrido(run: RobotInventoryRun, nombreDelRobot: (id: number) => string, locale = 'en-US'): string {
  const hora = (iso: string, formato: string) => formatDate(iso, formato, locale);
  const inicio = run.StartedAt ?? run.ClosedAt;
  let cuando = inicio ? hora(inicio, 'dd/MM HH:mm') : 'Sin fecha';
  if (run.StartedAt && run.ClosedAt) {
    const mismoDia = hora(run.StartedAt, 'yyyyMMdd') === hora(run.ClosedAt, 'yyyyMMdd');
    cuando += ' – ' + hora(run.ClosedAt, mismoDia ? 'HH:mm' : 'dd/MM HH:mm');
  }

  const zonas = run.Zones.map((z) => z.Name ?? `Zona ${z.IdZone}`).join(', ');
  const estado = run.Status === 'OPEN' ? 'En curso' : textoDeFinDeZona(run.Reason);
  return [cuando, zonas, nombreDelRobot(run.IdDevice), estado].filter((x) => x).join(' · ');
}

/** La opción «Todo el recorrido» del selector: todos los recorridos juntos en el plano. */
export const TODO_EL_RECORRIDO = '__todo__';

/**
 * La pestaña «Recorrido» de un inventario, abierto o cerrado: elegir uno de sus recorridos y verlo
 * sobre el plano, en vivo si sigue abierto y en repetición si ya cerró. El dibujo es el de Control
 * (`kibot-robot-track` embebido); aquí solo se elige qué recorrido y de qué robot.
 *
 * <p>Con dos o más recorridos se ofrece también «Todo el recorrido» (2026-12-03): todos en el mismo
 * plano, cada uno con su color, de principio a fin. La vista de uno solo sigue igual.</p>
 */
@Component({
  selector: 'kibot-inventory-track',
  imports: [KiBotErrorState, KiBotLoadingIndicator, KiBotSelect, RobotTrack],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (recorridos().status) {
      @case ('loading') {
        <kibot-loading-indicator label="Cargando los recorridos" />
      }
      @case ('error') {
        @if (recorridos(); as e) {
          @if (e.status === 'error') {
            <kibot-error-state [message]="e.message" [details]="e.details" (retry)="cargar()" />
          }
        }
      }
      @case ('ready') {
        @if (opciones().length === 0) {
          <p class="dato">
            {{ inventario()?.EndDate ? 'Este inventario no tuvo ningún recorrido del robot.' : 'El robot todavía no ha hecho ningún recorrido en este inventario.' }}
          </p>
        } @else {
          <div class="elegir">
            <div class="campo elegir__recorrido">
              <span class="campo__etiqueta">Recorrido</span>
              <kibot-select
                etiqueta="Recorrido"
                [opciones]="opciones()"
                [seleccionada]="todo() ? TODO : (elegido()?.Key ?? null)"
                (cambia)="elegir($event)"
              />
            </div>
            <span class="dato">{{ cuantos() }} {{ cuantos() === 1 ? 'recorrido' : 'recorridos' }}</span>
          </div>

          @if (todo()) {
            <kibot-robot-track [embebido]="true" [inventarioId]="inventario()!._id" [recorridos]="aPedir()" />
          } @else if (elegido(); as run) {
            <kibot-robot-track
              [embebido]="true"
              [inventarioId]="inventario()!._id"
              [robotId]="run.IdDevice"
              [runId]="run.Key"
            />
          }
        }
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--kibot-spacing-4);
    }

    .elegir {
      display: flex;
      align-items: flex-end;
      flex-wrap: wrap;
      gap: var(--kibot-spacing-3);
    }

    .elegir__recorrido {
      flex: 1 1 24rem;
    }
  `
})
export class InventoryTrack {
  private readonly api = inject(RobotApiService);

  readonly inventario = input<Inventory | null>(null);

  protected readonly recorridos = signal<Async<RobotInventoryRun[]>>({ status: 'idle' });
  private readonly elegidoKey = signal<string | null>(null);
  protected readonly TODO = TODO_EL_RECORRIDO;

  /** Cuántos recorridos tiene el inventario. */
  protected readonly cuantos = computed(() => {
    const r = this.recorridos();
    return r.status === 'ready' ? r.value.length : 0;
  });

  /** Se mira «Todo el recorrido». Con uno solo no se ofrece: sería ese mismo. */
  protected readonly todo = computed(() => this.elegidoKey() === TODO_EL_RECORRIDO && this.cuantos() > 1);

  /**
   * Los recorridos de «Todo», del más antiguo al más reciente (la lista llega con el abierto primero
   * y luego del más reciente al más antiguo): así el color 0 es el primero que se hizo.
   */
  protected readonly aPedir = computed<readonly RecorridoAPedir[]>(() => {
    const r = this.recorridos();
    if (r.status !== 'ready') return [];
    const nombre = this.nombreDelRobot();
    const momento = (x: RobotInventoryRun) => Date.parse(x.StartedAt ?? x.ClosedAt ?? '') || 0;
    return [...r.value]
      .sort((a, b) => momento(a) - momento(b))
      .map((run) => ({ key: run.Key, idDevice: run.IdDevice, etiqueta: textoDelRecorrido(run, nombre) }));
  });

  private readonly nombreDelRobot = computed(() => {
    const robots = new Map((this.inventario()?.Devices ?? []).map((d) => [d.IdDevice, d.Name]));
    return (id: number) => robots.get(id) ?? `Robot ${id}`;
  });

  /** El elegido o, si no se ha elegido ninguno, el primero: el abierto o el último. */
  protected readonly elegido = computed(() => {
    const r = this.recorridos();
    if (r.status !== 'ready') return null;
    return r.value.find((x) => x.Key === this.elegidoKey()) ?? r.value[0] ?? null;
  });

  protected readonly opciones = computed<KiBotSelectOpcion[]>(() => {
    const r = this.recorridos();
    if (r.status !== 'ready') return [];
    const nombre = this.nombreDelRobot();
    const uno = r.value.map((run) => ({ id: run.Key, nombre: textoDelRecorrido(run, nombre) }));
    return r.value.length > 1
      ? [{ id: TODO_EL_RECORRIDO, nombre: `Todo el recorrido · ${r.value.length} recorridos juntos` }, ...uno]
      : uno;
  });

  constructor() {
    effect(() => {
      const id = this.inventario()?._id ?? null;
      untracked(() => {
        this.elegidoKey.set(null);
        if (id === null) this.recorridos.set({ status: 'idle' });
        else void this.cargar();
      });
    });
  }

  async cargar(): Promise<void> {
    const id = this.inventario()?._id;
    if (!id) return;
    this.recorridos.set({ status: 'loading' });
    try {
      const lista = await this.api.recorridosDelInventario(id);
      if (this.inventario()?._id === id) this.recorridos.set({ status: 'ready', value: lista });
    } catch (error) {
      if (this.inventario()?._id === id) this.recorridos.set({ status: 'error', ...apiFailure(error) });
    }
  }

  protected elegir(key: KiBotOpcionId | null): void {
    if (key !== null) this.elegidoKey.set(String(key));
  }
}
