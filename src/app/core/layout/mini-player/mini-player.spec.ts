import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { RobotApiService } from '../../../features/robot/robot-api.service';
import { RobotContextStore } from '../../../features/robot/robot-context.store';
import { RobotBatchView } from '../../../features/robot/robot.models';
import { KiBotConfirm } from '../../../shared/ui/kibot-confirm/kibot-confirm';
import { MiniPlayer } from './mini-player';

const TANDA = {
  BatchId: 't', IdInventory: 'nov', IdDevice: 39, Status: 'Running', Current: 0, CurrentRunId: 'r1',
  Zones: [{ IdZone: 1, Name: 'Norte' }]
} as unknown as RobotBatchView;

describe('MiniPlayer', () => {
  const enMarcha = signal<RobotBatchView | null>(null);
  const enPausa = signal(false);
  const motivoDePausa = signal<string | null>(null);
  const perdido = signal(false);
  let pausas: [string, number][];
  let casas: [string, number][];
  let respuesta: boolean;

  beforeEach(() => {
    enMarcha.set(null);
    enPausa.set(false);
    motivoDePausa.set(null);
    perdido.set(false);
    pausas = [];
    casas = [];
    respuesta = true;
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        {
          provide: RobotContextStore,
          useValue: {
            enMarcha,
            enPausa,
            motivoDePausa,
            perdido,
            avance: signal(40),
            robot: signal({ IdDevice: 39, Name: 'KiBot 1' }),
            zonaEnCurso: signal({ numero: 1, total: 2, nombre: 'Norte' }),
            vigilar: async () => undefined
          }
        },
        {
          provide: RobotApiService,
          useValue: {
            pausar: async (inv: string, robot: number) => pausas.push([inv, robot]),
            volverAlDock: async (inv: string, robot: number) => casas.push([inv, robot])
          }
        },
        { provide: KiBotConfirm, useValue: { preguntar: async () => respuesta } }
      ]
    });
  });

  it('sin tanda en marcha no se pinta', async () => {
    const f = TestBed.createComponent(MiniPlayer);
    await f.whenStable();
    expect(f.nativeElement.querySelector('.mini')).toBeNull();
  });

  it('con tanda en marcha enseña el avance, la zona y las órdenes', async () => {
    enMarcha.set(TANDA);
    const f = TestBed.createComponent(MiniPlayer);
    await f.whenStable();

    const texto = (f.nativeElement as HTMLElement).textContent ?? '';
    expect(texto).toContain('40 %');
    expect(texto).toContain('Zona 1 de 2: Norte');
    expect(texto).toContain('Pausar');
    expect(texto).toContain('Ver control');
  });

  it('pausar pregunta antes y manda la orden al robot de la tanda', async () => {
    enMarcha.set(TANDA);
    const f = TestBed.createComponent(MiniPlayer);
    await f.whenStable();
    const boton = f.nativeElement.querySelector('.mini__boton--principal') as HTMLButtonElement;

    respuesta = false;
    boton.click();
    await f.whenStable();
    expect(pausas).toEqual([]);

    respuesta = true;
    boton.click();
    await f.whenStable();
    expect(pausas).toEqual([['nov', 39]]);
  });

  it('en pausa del vigía dice que se reubica, no «en pausa»', async () => {
    enMarcha.set(TANDA);
    enPausa.set(true);
    motivoDePausa.set('POSE_RECOVERY');
    const f = TestBed.createComponent(MiniPlayer);
    await f.whenStable();

    const texto = (f.nativeElement as HTMLElement).textContent ?? '';
    expect(texto).toContain('Reubicándose');
    expect(texto).toContain('Reanudar');
    expect(texto).not.toContain('Volver a casa');
  });

  it('perdido en el mapa ofrece volver a casa y manda el RTH a la tanda', async () => {
    enMarcha.set(TANDA);
    enPausa.set(true);
    motivoDePausa.set('POSE_LOST');
    perdido.set(true);
    const f = TestBed.createComponent(MiniPlayer);
    await f.whenStable();

    const botones = [...(f.nativeElement as HTMLElement).querySelectorAll('button')];
    const rth = botones.find((b) => b.textContent?.includes('Volver a casa'))!;
    expect(f.nativeElement.querySelector('.mini__punto--perdido')).not.toBeNull();

    rth.click();
    await f.whenStable();
    expect(casas).toEqual([['nov', 39]]);
  });
});
