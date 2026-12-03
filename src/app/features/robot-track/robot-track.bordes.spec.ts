import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { RobotApiService } from '../robot/robot-api.service';
import { RobotInventory, RobotTrack, RobotTrackPoint } from '../robot/robot.models';
import { WarehouseMap } from '../warehouse-map/warehouse-map.models';
import { RobotTrackStore, tramoDeMision } from './robot-track.store';

/** El tramo de la misión, sin suponer que empieza por un número (Fase B, 2026-12-02). */
describe('tramoDeMision', () => {
  it('lee un pasillo (22-INFERIOR → P22) y un borde (C2-BORDE → C2)', () => {
    expect(tramoDeMision({ MissionTramo: '22-INFERIOR' })).toEqual({ aisleId: 'P22', tramo: 'INFERIOR' });
    expect(tramoDeMision({ MissionTramo: 'C2-BORDE' })).toEqual({ aisleId: 'C2', tramo: 'BORDE' });
    expect(tramoDeMision({ MissionTramo: 'c1a-borde' })).toEqual({ aisleId: 'C1A', tramo: 'BORDE' });
  });

  it('prefiere el MissionAisleId del backend', () => {
    expect(tramoDeMision({ MissionTramo: 'C2-BORDE', MissionAisleId: 'C2' })).toEqual({ aisleId: 'C2', tramo: 'BORDE' });
  });

  it('sin misión, o una que no se entiende, no hay tramo', () => {
    expect(tramoDeMision(null)).toBeNull();
    expect(tramoDeMision({ MissionTramo: null })).toBeNull();
    expect(tramoDeMision({ MissionTramo: 'INFERIOR' })).toBeNull();
  });
});

describe('RobotTrackStore · tramos de borde', () => {
  const inventarios: RobotInventory[] = [
    {
      _id: 'inv-1', Name: 'Inv', EndDate: null, MapId: 'mapa-1', MapVersion: 3,
      Devices: [{ Type: 'Robot', Name: 'Robot', IdDevice: 39, IdZone: 26, Zone: 'Z' }]
    }
  ];

  const punto: RobotTrackPoint = {
    T: '2026-12-02T10:00:00Z', X: 80, Y: -5, Heading: -Math.PI / 2, Zone: 'SECTION', Aisle: null, Section: 'C1A',
    Tramo: 'BORDE', Segment: 2, State: 'MOVING', MissionTramo: 'C1A-BORDE', MissionAisleId: 'C1A', ReadsPerS: 300,
    BatteryPct: 80, Method: 'AFFINE', Mismatch: false, Source: 'HEARTBEAT'
  };

  const recorrido: RobotTrack = {
    IdInventory: 'inv-1', IdDevice: 39, RunId: 'run-1', RobotRunId: 'r-1', MapId: 'mapa-1', MapVersion: 3,
    Run: { Status: 'OPEN', StartedAt: null, ClosedAt: null, Reason: null },
    Transform: { Pairs: 48, Triangles: 66, RmsM: 1.4, Reflected: true },
    Points: [punto],
    Tramos: [
      {
        Aisle: null, Section: 'C2', AisleId: 'C2', Tramo: 'BORDE', P1: [86.1, -17.5], Pi: [86.1, -3.1],
        Status: 'COMPLETO', Direction: 'BAJA', CoveredAt: '2026-12-02T09:50:00Z'
      }
    ]
  };

  let store: RobotTrackStore;

  beforeEach(async () => {
    const api = {
      inventarios: async () => inventarios,
      recorrido: async () => recorrido,
      mapa: async () => ({ MapId: 'mapa-1', Version: 3 }) as WarehouseMap
    };
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), RobotTrackStore, { provide: RobotApiService, useValue: api }]
    });
    store = TestBed.inject(RobotTrackStore);
    await store.cargar();
    await store.elegirInventario('inv-1');
  });

  afterEach(() => store.ngOnDestroy());

  it('el borde terminado se dibuja con su recta de .1 a .i, y el que recorre sale por su código', () => {
    expect(store.tramos()).toContain({ aisleId: 'C2', tramo: 'BORDE', estado: 'completo', p1: [86.1, -17.5], pi: [86.1, -3.1] });
    expect(store.tramos()).toContain({ aisleId: 'C1A', tramo: 'BORDE', estado: 'recorriendo' });
  });
});
