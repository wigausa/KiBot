import { RobotInventoryRun } from '../robot/robot.models';
import { textoDelRecorrido } from './inventory-track';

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
