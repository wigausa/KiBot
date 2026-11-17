import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { InventoriesApiService } from '../inventories/inventories-api.service';
import { Inventory } from '../inventories/inventories.models';
import { RobotApiService } from '../robot/robot-api.service';
import { RobotInventoryBox, RobotInventoryBoxes } from '../robot/robot.models';
import { WarehouseMap } from '../warehouse-map/warehouse-map.models';
import { InventoryReadingsStore } from './inventory-readings.store';

const inventario: Inventory = {
  _id: 'inv-1',
  Name: 'Inventario 7K',
  StartDate: '2026-11-10T00:00:00Z',
  EndDate: '2026-11-12T00:00:00Z',
  MapId: 'mapa-1',
  MapVersion: 9,
  Zones: [
    { IdZone: 26, Name: 'ZonaPrueba1' },
    { IdZone: 33, Name: 'Zona 25 a 24' }
  ]
};

function caja(epc: string, cambios: Partial<RobotInventoryBox> = {}): RobotInventoryBox {
  return {
    Epc: epc, Code: null, IdZone: 26, Status: 'Resolved', AisleNumber: 24, RackSide: 'left', Tramo: 'INFERIOR',
    Segment: 3, RackId: 'B24-25-I03', Readings: 5, MeanRssi: -55.4, Confidence: 0.95, FirstReadAt: '2026-11-11T10:00:00Z',
    ...cambios
  };
}

/** 250 cajas: 200 en la 26 (pasillo 24, izquierda), 40 en la 33 (pasillo 25, derecha), 10 sin zona y ambiguas. */
const cajas: RobotInventoryBox[] = [
  ...Array.from({ length: 200 }, (_, i) => caja(`E26-${i}`, i === 0 ? { Code: 'FSZWWR' } : {})),
  ...Array.from({ length: 40 }, (_, i) => caja(`E33-${i}`, { IdZone: 33, AisleNumber: 25, RackSide: 'right', Confidence: 0.7 })),
  ...Array.from({ length: 10 }, (_, i) =>
    caja(`EN-${i}`, { IdZone: null, Status: 'Ambiguous', RackId: null, RackSide: null, AisleNumber: null, Confidence: 0.4 })
  )
];

class ApiFalsa {
  pedidas: (readonly (number | 'none')[])[] = [];

  async cajasDelInventario(_id: string, zonas: readonly (number | 'none')[]): Promise<RobotInventoryBoxes> {
    this.pedidas.push(zonas);
    const quiere = (c: RobotInventoryBox) => (c.IdZone == null ? zonas.includes('none') : zonas.includes(c.IdZone));
    return { IdInventory: 'inv-1', MapId: 'mapa-1', MapVersion: 9, ConsolidatedAt: null, Items: cajas.filter(quiere) };
  }

  async zonasConCajas() {
    return [{ IdZone: 26, Count: 200 }, { IdZone: 33, Count: 40 }, { IdZone: null, Count: 10 }];
  }

  async mapa(): Promise<WarehouseMap> {
    return { MapId: 'mapa-1', Version: 9, ShelvingUnits: [], Zones: [] } as unknown as WarehouseMap;
  }
}

describe('InventoryReadingsStore (lecturas del inventario)', () => {
  let store: InventoryReadingsStore;
  let api: ApiFalsa;

  beforeEach(async () => {
    api = new ApiFalsa();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        InventoryReadingsStore,
        { provide: RobotApiService, useValue: api },
        { provide: InventoriesApiService, useValue: { inventarios: async () => [inventario] } }
      ]
    });
    store = TestBed.inject(InventoryReadingsStore);
    await store.cargar('inv-1');
  });

  it('carga el inventario (también cerrado), preelige su primera zona y ofrece «Sin zona»', () => {
    expect(store.inv()?.Name).toBe('Inventario 7K');
    expect(store.zonasElegidas()).toEqual([26]);
    expect(store.opcionesDeZona().map((o) => o.id)).toEqual([26, 33, 'none']);
    expect(store.opcionesDeZona()[2].nombre).toBe('Sin zona · 10');
  });

  it('consulta varias zonas y las sin zona en una sola llamada', async () => {
    store.zonasElegidas.set([33, 'none']);
    await store.consultar();
    expect(api.pedidas).toEqual([[33, 'none']]);
    expect(store.resumen().traidas).toBe(50);
    expect(store.filas()[0].zona).toBe('Zona 25 a 24');
    expect(store.filas().at(-1)?.zona).toBe('Sin zona');
  });

  it('los filtros trabajan sobre lo traído, sin volver a pedir, y vuelven a la página 1', async () => {
    store.zonasElegidas.set([26, 33, 'none']);
    await store.consultar();
    store.irAPagina(3);

    store.fijarFiltro({ pasillo: 25 });
    expect(store.resumen().total).toBe(40);
    expect(store.paginaActual()).toBe(1);

    store.fijarFiltro({ pasillo: null, lado: 'left' });
    expect(store.resumen().total).toBe(200);

    store.fijarFiltro({ lado: null, estado: 'Ambiguous' });
    expect(store.resumen().total).toBe(10);

    store.fijarFiltro({ estado: null, confianza: 'media' });
    expect(store.resumen().total).toBe(40);

    store.limpiarFiltros();
    store.fijarFiltro({ texto: 'fszw' });
    expect(store.filas().map((f) => f.codigo)).toEqual(['FSZWWR']);
    expect(store.filtrosActivos().map((f) => f.texto)).toEqual(['«fszw»']);

    expect(api.pedidas.length).toBe(1);
  });

  it('pagina en el navegador y el plano solo marca las cajas de la página', async () => {
    store.zonasElegidas.set([26, 33, 'none']);
    await store.consultar();
    expect(store.totalPaginas()).toBe(3);
    expect(store.filas().length).toBe(100);
    expect(store.marcadores().length).toBe(100);

    store.irAPagina(3);
    expect(store.rango()).toEqual({ desde: 201, hasta: 250, total: 250 });
    // Las 10 sin zona son ambiguas y no tienen estantería: no se marcan.
    expect(store.marcadores().length).toBe(40);
    expect(store.filas()[0].numero).toBe(201);

    store.fijarPorPagina(200);
    expect(store.paginaActual()).toBe(1);
    expect(store.totalPaginas()).toBe(2);
  });

  it('la fila elegida se destaca en su marca', async () => {
    await store.consultar();
    store.elegida.set('E26-1');
    expect(store.marcadores().find((m) => m.etiqueta === '2')?.activo).toBeTrue();
  });
});
