import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

import { KiBotButton } from '../../../shared/ui/kibot-button/kibot-button';
import { PlanCuarto } from '../warehouse-map.models';
import { asignarBorde, BordeConCuarto, cuartoNuevo } from './cuartos';

/**
 * Los cuartos del plano —`Cooler 1`, `Cooler 2`— en una tabla: nombre y rango de pasillos, y debajo
 * los tramos de borde con su cuarto (automático, por su posición, o a mano).
 *
 * <p>No guarda nada: emite la lista entera en cada cambio y quien lo usa decide (el editor de la
 * receta la previsualiza; la ventana del plano guarda una versión nueva). Los cambios salen al
 * soltar el campo (`change`), no en cada tecla, porque cada uno va al backend.</p>
 */
@Component({
  selector: 'kibot-cuartos-editor',
  imports: [KiBotButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './cuartos-editor.scss',
  template: `
    <section class="cuartos" aria-label="Cuartos del plano">
      <header class="cuartos__cabecera">
        <h2>Cuartos</h2>
        <kibot-button size="small" variant="outline" [disabled]="deshabilitado() || !puedeAnadir()" (pressed)="anadir()">
          Añadir cuarto
        </kibot-button>
      </header>

      @if (!puedeAnadir()) {
        <p class="cuartos__pista">
          Todos los pasillos ya tienen cuarto. Para añadir otro, acorta antes el rango de alguno.
        </p>
      }

      @if (cuartos().length === 0) {
        <p class="cuartos__pista">
          Sin cuartos. Añade uno por cada parte de la bodega que el cliente nombra aparte (Cooler 1, Cooler 2…).
        </p>
      } @else {
        <table class="cuartos__tabla">
          <thead>
            <tr>
              <th scope="col">Nombre</th>
              <th scope="col">Desde</th>
              <th scope="col">Hasta</th>
              <th scope="col" aria-label="Quitar"></th>
            </tr>
          </thead>
          <tbody>
            @for (c of cuartos(); track $index; let i = $index) {
              <tr>
                <td>
                  <input
                    type="text"
                    class="cuartos__nombre"
                    [value]="c.nombre"
                    [disabled]="deshabilitado()"
                    [attr.aria-label]="'Nombre del cuarto ' + (i + 1)"
                    (change)="cambiar(i, { nombre: $any($event.target).value })"
                  />
                </td>
                <td>
                  <select
                    [disabled]="deshabilitado()"
                    [attr.aria-label]="'Primer pasillo de ' + c.nombre"
                    (change)="cambiarRango(i, 'desde', $any($event.target).value)"
                  >
                    <option value="" [selected]="c.desde === undefined">—</option>
                    @for (n of pasillos(); track n) {
                      <option [value]="n" [selected]="c.desde === n">{{ n }}</option>
                    }
                  </select>
                </td>
                <td>
                  <select
                    [disabled]="deshabilitado()"
                    [attr.aria-label]="'Último pasillo de ' + c.nombre"
                    (change)="cambiarRango(i, 'hasta', $any($event.target).value)"
                  >
                    <option value="" [selected]="c.hasta === undefined">—</option>
                    @for (n of pasillos(); track n) {
                      <option [value]="n" [selected]="c.hasta === n">{{ n }}</option>
                    }
                  </select>
                </td>
                <td>
                  <button
                    type="button"
                    class="cuartos__quitar"
                    [disabled]="deshabilitado()"
                    [attr.aria-label]="'Quitar ' + c.nombre"
                    title="Quitar el cuarto: sus bordes vuelven a automático"
                    (click)="quitar(i)"
                  >
                    ✕
                  </button>
                </td>
              </tr>
              @if (bordesDe(c.nombre); as suyos) {
                @if (suyos.length > 0) {
                  <tr class="cuartos__bordes-del-cuarto">
                    <td colspan="4">
                      Bordes:
                      @for (b of suyos; track b.codigo) {
                        <span class="insignia" [class.insignia--manual]="b.manual !== null">
                          {{ b.codigo }} ({{ b.manual !== null ? 'a mano' : 'auto' }})
                        </span>
                      }
                    </td>
                  </tr>
                }
              }
            }
          </tbody>
        </table>
      }

      @if (bordes().length > 0 && cuartos().length > 0) {
        <div class="cuartos__bordes">
          <h3>Tramos de borde</h3>
          <p class="cuartos__pista">
            Por defecto toman el cuarto de los pasillos junto a los que están, y cambian solos si se mueven.
          </p>
          @for (b of bordes(); track b.codigo) {
            <label class="cuartos__borde">
              <span>{{ b.codigo }}</span>
              <select
                [disabled]="deshabilitado()"
                (change)="asignar(b.codigo, $any($event.target).value)"
              >
                <option value="" [selected]="b.manual === null">
                  Automático{{ b.manual === null ? ' (' + (b.cuarto ?? 'sin cuarto') + ')' : '' }}
                </option>
                @for (c of cuartos(); track $index) {
                  @if (c.nombre.trim()) {
                    <option [value]="c.nombre" [selected]="b.manual === c.nombre">{{ c.nombre }}</option>
                  }
                }
              </select>
            </label>
          }
        </div>
      }
    </section>
  `
})
export class CuartosEditor {
  readonly cuartos = input<readonly PlanCuarto[]>([]);
  /** Los números de pasillo del plano, para elegir el rango. */
  readonly pasillos = input<readonly number[]>([]);
  readonly bordes = input<readonly BordeConCuarto[]>([]);
  readonly deshabilitado = input(false);

  readonly cambia = output<PlanCuarto[]>();

  private readonly porCuarto = computed(() => {
    const m = new Map<string, BordeConCuarto[]>();
    for (const b of this.bordes()) if (b.cuarto) m.set(b.cuarto, [...(m.get(b.cuarto) ?? []), b]);
    return m;
  });

  /**
   * Si cabe otro cuarto: quedan pasillos sin cuarto, o hay bordes que asignarle a mano. Un cuarto
   * sin pasillos ni bordes no cubre nada y el plano dejaría de valer.
   */
  protected readonly puedeAnadir = computed(
    () => cuartoNuevo(this.cuartos(), this.pasillos()).desde !== undefined || this.bordes().length > 0
  );

  protected bordesDe(nombre: string): BordeConCuarto[] {
    return this.porCuarto().get(nombre) ?? [];
  }

  protected anadir(): void {
    this.cambia.emit([...this.cuartos(), cuartoNuevo(this.cuartos(), this.pasillos())]);
  }

  protected quitar(i: number): void {
    this.cambia.emit(this.cuartos().filter((_, j) => j !== i));
  }

  protected cambiar(i: number, cambio: Partial<PlanCuarto>): void {
    this.cambia.emit(this.cuartos().map((c, j) => (j === i ? { ...c, ...cambio } : c)));
  }

  protected cambiarRango(i: number, campo: 'desde' | 'hasta', valor: string): void {
    const n = valor === '' ? undefined : Number(valor);
    this.cambia.emit(
      this.cuartos().map((c, j) => {
        if (j !== i) return c;
        const nuevo: PlanCuarto = { ...c, [campo]: n };
        if (n === undefined) delete nuevo[campo];
        return nuevo;
      })
    );
  }

  protected asignar(borde: string, cuarto: string): void {
    this.cambia.emit(asignarBorde(this.cuartos(), borde, cuarto === '' ? null : cuarto));
  }
}
