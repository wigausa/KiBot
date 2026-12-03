import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';

import { KiBotButton } from '../../shared/ui/kibot-button/kibot-button';
import { KiBotConfirm } from '../../shared/ui/kibot-confirm/kibot-confirm';
import { KiBotErrorState } from '../../shared/ui/kibot-error-state/kibot-error-state';
import { KiBotLoadingIndicator } from '../../shared/ui/kibot-loading-indicator/kibot-loading-indicator';
import {
  estadoGrave,
  haceCuanto,
  localizacionGrave,
  robotPerdido,
  textoDeActividad,
  textoDeAviso,
  textoDeEstado,
  textoDeLocalizacion,
  textoDePausa,
  textoDeDescuadre,
  ubicacionDe
} from '../robot/robot.models';
import { RobotStatusStore } from './robot-status.store';

/**
 * Estado del equipo y alertas: qué hace cada robot, su batería, si da señal y qué avisa.
 *
 * <p>Todo sale del latido (<c>robotStatus</c>). «Sin señal» lo calcula el backend; la pantalla solo
 * lo enseña.</p>
 */
@Component({
  selector: 'kibot-robot-status',
  imports: [KiBotButton, KiBotErrorState, KiBotLoadingIndicator, DatePipe, DecimalPipe],
  providers: [RobotStatusStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './robot-status.html',
  styleUrl: './robot-status.scss'
})
export class RobotStatus implements OnInit {
  protected readonly store = inject(RobotStatusStore);
  private readonly confirmar = inject(KiBotConfirm);

  protected readonly textoDeEstado = textoDeEstado;
  protected readonly textoDeActividad = textoDeActividad;
  protected readonly textoDeAviso = textoDeAviso;
  protected readonly estadoGrave = estadoGrave;
  protected readonly ubicacionDe = ubicacionDe;
  protected readonly textoDeDescuadre = textoDeDescuadre;
  protected readonly haceCuanto = haceCuanto;
  protected readonly textoDePausa = textoDePausa;
  protected readonly textoDeLocalizacion = textoDeLocalizacion;
  protected readonly localizacionGrave = localizacionGrave;
  protected readonly robotPerdido = robotPerdido;

  /** El robot se perdió en el mapa: mandarlo a casa, confirmándolo como en Control. */
  protected async volverACasa(idInventory: string, idDevice: number): Promise<void> {
    const si = await this.confirmar.preguntar({
      titulo: '¿Mandar el robot a casa?',
      mensaje: 'Vuelve a su estación de carga. Se detiene la tanda y no se recorren las zonas que faltan.',
      aceptar: 'Volver a casa'
    });
    if (si) await this.store.volverACasa(idInventory, idDevice);
  }

  ngOnInit(): void {
    void this.store.cargar();
  }

  protected alternarDetalle(idDevice: number): void {
    void this.store.elegir(this.store.elegido() === idDevice ? null : idDevice);
  }

  /** Un booleano del latido en palabras; sin dato, «—». */
  protected estadoDe(valor: boolean | null | undefined, si: string, no: string): string {
    if (valor === null || valor === undefined) return '—';
    return valor ? si : no;
  }

  /** `true` → «Sí», `false` → «No», sin dato → «—». */
  protected siNo(valor: boolean | null | undefined): string {
    if (valor === null || valor === undefined) return '—';
    return valor ? 'Sí' : 'No';
  }
}
