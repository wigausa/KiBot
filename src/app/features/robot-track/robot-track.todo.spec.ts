import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { RobotApiService } from '../robot/robot-api.service';
import { RobotInventory, RobotTrack, RobotTrackPoint } from '../robot/robot.models';
import { WarehouseMap } from '../warehouse-map/warehouse-map.models';
import {
  HUECO_DE_REPETICION_MS,
  RecorridoAPedir,
  RobotTrackStore,
  enParalelo,
  saltarHueco
} from './robot-track.store';

/** «Todo el recorrido» de un inventario: varios recorridos juntos en el plano (2026-12-03). */
describe('RobotTrackStore · Todo el recorrido', () => {
  const T0 = Date.UTC(2026, 11, 2, 10, 0, 0);
  const iso = (s: number) => new Date(T0 + s * 1000).toISOString();

  function punto(s: number, x: number, cambios: Partial<RobotTrackPoint> = {}): RobotTrackPoint {
    return {
      T: iso(s), X: x, Y: 1, Heading: 0, Zone: 'AISLE', Aisle: 1, Tramo: 'INFERIOR', Segment: 1, State: 'MOVING',
      MissionTramo: '1-INFERIOR', ReadsPerS: 1, BatteryPct: 90, Method: 'TRIANGLE', Mismatch: false, Source: 'HEARTBEAT',
      ...cambios
    };
  }

  function track(key: string, abierto: boolean, puntos: RobotTrackPoint[], pasillo: number, pares = 40): RobotTrack {
    return {
      IdInventory: 'inv-1',
      IdDevice: 39,
      RunId: key,
      RobotRunId: key,
      MapId: 'mapa-1',
      MapVersion: 3,
      Run: {
        Status: abierto ? 'OPEN' : 'CLOSED',
        StartedAt: puntos[0]?.T ?? null,
        ClosedAt: abierto ? null : (puntos.at(-1)?.T ?? null),
        Reason: null
      },
      Transform: { Pairs: pares, Triangles: 10, RmsM: 0.5, Reflected: false },
      Points: puntos,
      Tramos: [
        {
          Aisle: pasillo, AisleId: 'P' + pasillo, Tramo: 'INFERIOR', Status: 'COMPLETO', Direction: 'SUBE',
          CoveredAt: puntos.at(-1)?.T ?? iso(0)
        }
      ]
    };
  }

  const recorridos: RecorridoAPedir[] = [
    { key: 'run-a', idDevice: 39, etiqueta: 'Cooler 1' },
    { key: 'run-b', idDevice: 39, etiqueta: 'Cooler 2' }
  ];

  class ApiFalsa {
    tracks = new Map<string, RobotTrack>();
    pedidos: { runId: string | null | undefined; since: string | null | undefined }[] = [];
    async inventarios(): Promise<RobotInventory[]> {
      return [];
    }
    async recorrido(_inv: string, _dev: number, runId?: string | null, since?: string | null): Promise<RobotTrack> {
      this.pedidos.push({ runId, since });
      return this.tracks.get(runId!)!;
    }
    async mapa(): Promise<WarehouseMap> {
      return { MapId: 'mapa-1', Version: 3 } as WarehouseMap;
    }
  }

  let api: ApiFalsa;
  let store: RobotTrackStore;

  beforeEach(() => {
    api = new ApiFalsa();
    // El segundo empieza 1 h después del primero.
    api.tracks.set('run-a', track('run-a', false, [punto(0, 1), punto(10, 2)], 1));
    api.tracks.set('run-b', track('run-b', false, [punto(3600, 5), punto(3610, 6)], 3, 20));
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), RobotTrackStore, { provide: RobotApiService, useValue: api }]
    });
    store = TestBed.inject(RobotTrackStore);
  });

  afterEach(() => store.ngOnDestroy());

  it('junta los puntos de todos por orden de tiempo, con un trazo y un color por recorrido', async () => {
    await store.verTodo('inv-1', recorridos);

    expect(store.puntos().map((p) => p.X)).toEqual([1, 2, 5, 6]);
    // Repetición lista desde el principio del primero.
    expect(store.instante()).toBe(T0);

    // Al final de la repetición se ven los dos trazos enteros.
    store.irA(store.fin()!);
    expect(store.rutas().map((r) => [r.id, r.color, r.puntos.length])).toEqual([
      ['run-a', 0, 2],
      ['run-b', 1, 2]
    ]);
    // El trazo único no se usa en «Todo».
    expect(store.ruta()).toEqual([]);
    expect(store.abierto()).toBeFalse();
  });

  it('la lista de tramos dice de qué recorrido es cada uno; en el plano no se repiten', async () => {
    api.tracks.set('run-b', track('run-b', false, [punto(3600, 5), punto(3610, 6)], 1));
    await store.verTodo('inv-1', recorridos);

    expect(store.listaDeTramos().map((t) => t.recorrido)).toEqual(['Cooler 1', 'Cooler 2']);
    expect(store.tramos().filter((t) => t.aisleId === 'P1').length).toBe(1);
  });

  it('de la transformación avisa por lo peor: las anclas del que menos tiene', async () => {
    await store.verTodo('inv-1', recorridos);
    const r = store.recorrido();
    expect(r.status === 'ready' && r.value.Transform.Pairs).toBe(20);
  });

  it('con uno abierto, sondea solo el abierto y desde su último punto', async () => {
    api.tracks.set('run-b', track('run-b', true, [punto(3600, 5), punto(3610, 6)], 3));
    await store.verTodo('inv-1', recorridos);
    expect(store.abierto()).toBeTrue();
    expect(store.instante()).toBeNull();

    api.pedidos = [];
    api.tracks.set('run-b', track('run-b', false, [punto(3612, 7)], 3));
    await store.refrescar();

    expect(api.pedidos).toEqual([{ runId: 'run-b', since: iso(3610) }]);
    expect(store.puntos().map((p) => p.X)).toEqual([1, 2, 5, 6, 7]);
    expect(store.abierto()).toBeFalse();
  });

  it('en la repetición se salta el hueco entre un recorrido y el siguiente', async () => {
    await store.verTodo('inv-1', recorridos);
    store.irA(T0 + 10_000);
    store.avanzar(1000);
    expect(store.instante()).toBe(T0 + 3_600_000);
  });

  it('volver a un solo recorrido sale de «Todo»', async () => {
    await store.verTodo('inv-1', recorridos);
    await store.elegirInventario('inv-1');
    expect(store.todo()).toBeNull();
    expect(store.varios()).toEqual([]);
  });
});

describe('saltarHueco y enParalelo', () => {
  it('salta solo los huecos largos', () => {
    const puntos = [{ t: 0 }, { t: 1000 }, { t: 1000 + HUECO_DE_REPETICION_MS + 1 }];
    expect(saltarHueco(puntos, 500)).toBe(500);
    expect(saltarHueco(puntos, 2000)).toBe(1000 + HUECO_DE_REPETICION_MS + 1);
  });

  it('no pasa del tope de peticiones a la vez y devuelve en orden', async () => {
    let enVuelo = 0;
    let maximo = 0;
    const r = await enParalelo([1, 2, 3, 4, 5, 6], 2, async (x) => {
      maximo = Math.max(maximo, ++enVuelo);
      await new Promise((ok) => setTimeout(ok, 1));
      enVuelo--;
      return x * 10;
    });
    expect(r).toEqual([10, 20, 30, 40, 50, 60]);
    expect(maximo).toBe(2);
  });
});
