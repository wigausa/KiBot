import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { Inventory } from '../inventories/inventories.models';
import { RobotApiService } from '../robot/robot-api.service';
import { RobotInventoryRun } from '../robot/robot.models';
import { InventoryTrack, TODO_EL_RECORRIDO, textoDelRecorrido } from './inventory-track';

function run(cambios: Partial<RobotInventoryRun> = {}): RobotInventoryRun {
  return {
    Key: 'r-1',
    RunId: 'r-1',
    RobotRunId: null,
    IdDevice: 39,
    Status: 'CLOSED',
    StartedAt: '2026-11-30T14:15:00',
    ClosedAt: '2026-11-30T15:02:00',
    Reason: 'COMPLETED',
    Zones: [
      { IdZone: 101, Name: 'Cooler 2' },
      { IdZone: 102, Name: null }
    ],
    ...cambios
  };
}

const nombre = (id: number) => (id === 39 ? 'RobotInventario01' : `Robot ${id}`);

describe('textoDelRecorrido', () => {
  it('dice cuándo, qué zonas, qué robot y cómo terminó', () => {
    expect(textoDelRecorrido(run(), nombre)).toBe('30/11 14:15 – 15:02 · Cooler 2, Zona 102 · RobotInventario01 · Terminada');
  });

  it('el abierto va «En curso» y sin hora de fin', () => {
    expect(textoDelRecorrido(run({ Status: 'OPEN', ClosedAt: null, Reason: null, Zones: [] }), nombre)).toBe(
      '30/11 14:15 · RobotInventario01 · En curso'
    );
  });

  it('si termina otro día, la fecha del fin también', () => {
    expect(textoDelRecorrido(run({ ClosedAt: '2026-12-01T00:30:00', IdDevice: 40 }), nombre)).toBe(
      '30/11 14:15 – 01/12 00:30 · Cooler 2, Zona 102 · Robot 40 · Terminada'
    );
  });
});

describe('InventoryTrack · Todo el recorrido', () => {
  interface Vista {
    opciones: () => { id: string; nombre: string }[];
    aPedir: () => { key: string }[];
    todo: () => boolean;
    elegir: (k: string) => void;
  }

  async function montar(recorridos: RobotInventoryRun[]): Promise<Vista> {
    const api = {
      recorridosDelInventario: async () => recorridos,
      inventarios: async () => [],
      recorrido: () => new Promise(() => undefined),
      mapa: () => new Promise(() => undefined)
    };
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: RobotApiService, useValue: api }]
    });
    const fixture = TestBed.createComponent(InventoryTrack);
    const inv = { _id: 'inv-1', Name: 'Inv', Devices: [{ IdDevice: 39, Name: 'RobotInventario01' }] };
    fixture.componentRef.setInput('inventario', inv as unknown as Inventory);
    await fixture.whenStable();
    return fixture.componentInstance as unknown as Vista;
  }

  it('con dos o más recorridos ofrece «Todo el recorrido» primero, del más antiguo al más reciente', async () => {
    const c = await montar([
      run({ Key: 'r-2', StartedAt: '2026-11-30T16:00:00', ClosedAt: '2026-11-30T16:30:00' }),
      run({ Key: 'r-1' })
    ]);
    expect(c.opciones()[0].id).toBe(TODO_EL_RECORRIDO);
    expect(c.opciones()[0].nombre).toContain('2 recorridos');
    expect(c.aPedir().map((r) => r.key)).toEqual(['r-1', 'r-2']);

    // Por defecto se ve uno, como antes; «Todo» se elige.
    expect(c.todo()).toBeFalse();
    c.elegir(TODO_EL_RECORRIDO);
    expect(c.todo()).toBeTrue();
  });

  it('con uno solo no lo ofrece: sería ese mismo', async () => {
    const c = await montar([run()]);
    expect(c.opciones().map((o) => o.id)).toEqual(['r-1']);
    c.elegir(TODO_EL_RECORRIDO);
    expect(c.todo()).toBeFalse();
  });
});
