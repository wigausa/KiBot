import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { CompanyStore } from '../../core/company/company.store';
import { WarehouseMap } from '../warehouse-map/warehouse-map.models';
import { mapaConBorde, mapaDePrueba } from './mapa-de-prueba';
import { ZonesApiService } from './zones-api.service';
import { ZonesStore } from './zones.store';
import { ExternalZoneConfig, ManualZone, MapSaveResult, MapSummary, ZonaEnUso, ZoneOption } from './zones.models';

/** Un doble a mano: lo que se prueba es el store, no HTTP. */
class ApiFalsa {
  mapa: WarehouseMap & { Doors?: unknown[] } = { ...mapaDePrueba(), Doors: [{ DoorId: 'D1' }] };
  guardados: WarehouseMap[] = [];
  llamadas: string[] = [];
  validarFalla: unknown = null;

  async manuales(): Promise<ManualZone[]> {
    return [
      { ID: 10, NAME: 'Cocina', COMPANY_ID: 1, ZONE_ID: null, ACTIVE: true },
      { ID: 11, NAME: 'De otra', COMPANY_ID: 2, ZONE_ID: null, ACTIVE: true }
    ];
  }
  async externas(): Promise<ExternalZoneConfig[]> {
    return [];
  }
  async planosDeCompania(): Promise<MapSummary[]> {
    return [];
  }
  async zonasDeCompania(): Promise<ZoneOption[]> {
    return [
      { ID: 10, NAME: 'Cocina', COMPANY_ID: 1, ACTIVE: true },
      { ID: 20, NAME: 'Sala', COMPANY_ID: 1, ACTIVE: true }
    ];
  }
  enUso: ZonaEnUso[] = [];
  async zonasEnUso(): Promise<ZonaEnUso[]> {
    return this.enUso;
  }
  async planoVigente(): Promise<WarehouseMap> {
    return structuredClone(this.mapa);
  }
  async guardarVersion(m: WarehouseMap): Promise<MapSaveResult> {
    this.guardados.push(m);
    this.mapa = { ...(m as typeof this.mapa), Version: m.Version + 1 };
    return { MapId: m.MapId, Version: m.Version + 1, Warnings: [] };
  }
  async validarBorrado(id: number): Promise<unknown> {
    this.llamadas.push(`validar ${id}`);
    if (this.validarFalla) throw this.validarFalla;
    return {};
  }
  async borrarManual(id: number): Promise<unknown> {
    this.llamadas.push(`borrar ${id}`);
    return {};
  }
}

describe('ZonesStore', () => {
  let store: ZonesStore;
  let api: ApiFalsa;

  beforeEach(async () => {
    api = new ApiFalsa();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        ZonesStore,
        { provide: ZonesApiService, useValue: api },
        { provide: CompanyStore, useValue: { companiaId: signal<number | null>(1) } }
      ]
    });
    store = TestBed.inject(ZonesStore);
    await store.cargar();
  });

  it('enseña solo las zonas manuales de la compañía elegida', () => {
    const m = store.manuales();
    expect(m.status).toBe('ready');
    if (m.status === 'ready') expect(m.value.map((z) => z.NAME)).toEqual(['Cocina']);
  });

  it('pregunta si la zona se usa antes de borrarla, y si se usa no la borra', async () => {
    api.validarFalla = new HttpErrorResponse({ status: 409, error: { Error: 'La usa el inventario «Octubre».' } });

    await store.borrarManual({ ID: 10, NAME: 'Cocina', COMPANY_ID: 1, ZONE_ID: null });

    expect(api.llamadas).toEqual(['validar 10']);
    const a = store.accionManual();
    expect(a.status).toBe('error');
    if (a.status === 'error') expect(a.message).toBe('La usa el inventario «Octubre».');
  });

  it('guarda la geocerca como versión nueva del plano entero, sin perder lo que KiBot no dibuja', async () => {
    api.mapa.Zones = [{ IdZone: 20, Name: 'Sala', Shape: 'rect', Points: [{ X: 3.56, Y: 10.25 }, { X: 7.12, Y: 18.5 }] }];
    await store.elegirPlano('map-1');
    store.elegirZona(10);
    store.elegirTramo('inf');
    store.elegirPasillo(1);
    store.elegirPasillo(3);

    expect(store.par()?.map((a) => a.etiqueta)).toEqual(['P1.1', 'P3.I']);
    // Los dos lados de los pasillos 1, 2 y 3 abajo: 5 caras (la izquierda de fuera-P1 no da a ninguno).
    expect(store.carasQueEntran()).toBe(5);
    expect(store.puedeGuardarGeocerca()).toBeTrue();

    await store.guardarGeocerca();

    const enviado = api.guardados[0] as WarehouseMap & { Doors?: unknown[] };
    expect(enviado.Doors).toEqual([{ DoorId: 'D1' }]);
    expect(enviado.Zones).toEqual([
      { IdZone: 20, Name: 'Sala', Shape: 'rect', Points: [{ X: 3.56, Y: 10.25 }, { X: 7.12, Y: 18.5 }] },
      {
        IdZone: 10,
        Name: 'Cocina',
        Shape: 'rect',
        Points: [{ X: 0, Y: 0 }, { X: 7.12, Y: 8.25 }],
        ExcludeFirstEdge: false,
        ExcludeLastEdge: false
      }
    ]);
    expect(store.guardado().status).toBe('ready');
  });

  it('un pasillo que ya es de otra zona en ese tramo no se puede elegir ni guardar', async () => {
    // Sala: pasillos 2 y 3, abajo (P2.1 → P3.I).
    api.mapa.Zones = [{ IdZone: 20, Name: 'Sala', Shape: 'rect', Points: [{ X: 3.56, Y: 0 }, { X: 7.12, Y: 8.25 }] }];
    await store.elegirPlano('map-1');
    store.elegirZona(10);
    store.elegirTramo('inf');

    expect(store.pasillosBloqueados().sort()).toEqual([2, 3]);
    store.elegirPasillo(2);
    expect(store.desde()).toBeNull();

    // De 1 a 3 pasa por los de Sala: no se guarda.
    store.elegirPasillo(1);
    store.hasta.set(3);
    expect(store.pisa()).toEqual(['Sala']);
    expect(store.puedeGuardarGeocerca()).toBeFalse();

    // El mismo pasillo 2 arriba sí está libre.
    store.elegirTramo('sup');
    store.borrarPasillos();
    store.elegirPasillo(2);
    store.elegirPasillo(2);
    expect(store.pisa()).toEqual([]);
    expect(store.puedeGuardarGeocerca()).toBeTrue();
  });

  it('una zona de un solo pasillo tiene sus dos lados', async () => {
    await store.elegirPlano('map-1');
    store.elegirZona(10);
    store.elegirTramo('inf');
    store.elegirPasillo(1);
    store.elegirPasillo(1);

    expect(store.par()?.map((a) => a.etiqueta)).toEqual(['P1.1', 'P1.I']);
    expect(store.carasQueEntran()).toBe(2);
    expect(store.puedeGuardarGeocerca()).toBeTrue();
  });

  it('con el primer pasillo elegido, el que está bajo el cursor enseña lo que entraría', async () => {
    await store.elegirPlano('map-1');
    store.elegirZona(10);
    store.elegirTramo('inf');
    store.elegirPasillo(1);

    expect(store.resaltadas().length).toBe(2);
    store.sobre.set(2);
    expect(store.resaltadas().length).toBe(4);
    // Solo es vista previa: hasta el segundo clic no hay nada que guardar.
    expect(store.carasQueEntran()).toBe(0);
    expect(store.puedeGuardarGeocerca()).toBeFalse();
  });

  it('al elegir una zona que ya tiene geocerca, precarga sus pasillos y su tramo', async () => {
    api.mapa.Zones = [{ IdZone: 10, Name: 'Cocina', Shape: 'rect', Points: [{ X: 0, Y: 10.25 }, { X: 3.56, Y: 18.5 }] }];
    await store.elegirPlano('map-1');

    store.elegirZona(10);

    expect(store.desde()).toBe(1);
    expect(store.hasta()).toBe(2);
    expect(store.tramo()).toBe('sup');
    expect(store.resaltadas().map((c) => c.rackId)).toEqual(['P1-P2-sup', 'P1-P2-sup']);
  });

  it('una geocerca dibujada a mano se abre vacía, para volver a situarla por pasillos', async () => {
    api.mapa.Zones = [{ IdZone: 10, Name: 'Cocina', Shape: 'rect', Points: [{ X: 0.5, Y: 0 }, { X: 3, Y: 4 }] }];
    await store.elegirPlano('map-1');

    store.elegirZona(10);

    expect(store.geocercaAMano()).toBeTrue();
    expect(store.desde()).toBeNull();
    // Hasta entonces se ve lo que tiene, con la regla vieja.
    expect(store.resaltadas().map((c) => c.rackId)).toEqual(['P1-P2-inf', 'P1-P2-inf']);
  });

  it('una zona que ya usó un inventario se puede mover: avisa y deja guardar', async () => {
    api.mapa.Zones = [{ IdZone: 10, Name: 'Cocina', Shape: 'rect', Points: [{ X: 0, Y: 10.25 }, { X: 3.56, Y: 18.5 }] }];
    api.enUso = [{ IdZone: 10, Inventories: ['Octubre'] }];
    await store.elegirPlano('map-1');

    store.elegirZona(10);
    expect(store.desde()).not.toBeNull();
    store.elegirTramo('inf');

    expect(store.zonaEnUso()).toEqual(['Octubre']);
    expect(store.puedeGuardarGeocerca()).toBeTrue();
    expect(store.zonasPintadas().find((z) => z.idZone === 10)?.fija).toBeTrue();
  });

  it('una zona usada pero sin geocerca en este plano se puede situar', async () => {
    api.enUso = [{ IdZone: 10, Inventories: ['Octubre'] }];
    await store.elegirPlano('map-1');

    store.elegirZona(10);
    store.elegirTramo('inf');
    store.elegirPasillo(1);
    store.elegirPasillo(2);

    expect(store.zonaEnUso()).toBeNull();
    expect(store.puedeGuardarGeocerca()).toBeTrue();
  });

  it('si al plano le faltan las anclas de ese tramo, no se guarda y se dice por qué', async () => {
    api.mapa.Aisles = api.mapa.Aisles.map((a) =>
      a.Number === 3 ? { ...a, Anchors: a.Anchors.filter((p) => p.Code !== '3') } : a
    );
    await store.elegirPlano('map-1');
    store.elegirZona(10);
    store.elegirTramo('sup');
    store.elegirPasillo(1);
    store.elegirPasillo(3);

    expect(store.parInvalido()).toBeTrue();
    expect(store.puedeGuardarGeocerca()).toBeFalse();

    await store.guardarGeocerca();

    expect(api.guardados).toEqual([]);
    const g = store.guardado();
    expect(g.status).toBe('error');
    if (g.status === 'error') expect(g.message).toContain('no tienen las anclas de ese tramo');
  });
  it('los bordes vienen incluidos; quitarlos baja las caras y se guarda en la zona', async () => {
    await store.elegirPlano('map-1');
    store.elegirZona(10);
    store.elegirTramo('inf');
    store.elegirPasillo(1);
    store.elegirPasillo(2);

    expect(store.incluirPrimero()).toBeTrue();
    expect(store.incluirUltimo()).toBeTrue();
    expect(store.bordes()).toEqual({
      primero: { pasillo: 1, lado: 'B', bloque: '0-1' },
      ultimo: { pasillo: 2, lado: 'A', bloque: '2-3' }
    });
    expect(store.carasQueEntran()).toBe(4);

    store.incluirBorde('primero', false);
    expect(store.carasQueEntran()).toBe(3);

    await store.guardarGeocerca();
    const zona = api.guardados[0].Zones!.find((z) => z.IdZone === 10)!;
    expect(zona.ExcludeFirstEdge).toBeTrue();
    expect(zona.ExcludeLastEdge).toBeFalse();
  });

  it('el lápiz precarga los bordes de la zona', async () => {
    api.mapa.Zones = [
      { IdZone: 10, Name: 'Cocina', Shape: 'rect', Points: [{ X: 0, Y: 0 }, { X: 3.56, Y: 8.25 }], ExcludeLastEdge: true }
    ];
    await store.elegirPlano('map-1');

    store.elegirZona(10);

    expect(store.incluirPrimero()).toBeTrue();
    expect(store.incluirUltimo()).toBeFalse();
    expect(store.geocercasDelPlano()[0].bordes).toBe('sin el lado A del 2');
  });

  it('un choque en una cara de borde se evita dejándola fuera', async () => {
    // Sala: solo el lado B del 2 (el bloque 1-2), abajo.
    api.mapa.Zones = [
      { IdZone: 20, Name: 'Sala', Shape: 'rect', Points: [{ X: 3.56, Y: 0 }, { X: 3.56, Y: 8.25 }], ExcludeLastEdge: true }
    ];
    await store.elegirPlano('map-1');
    store.elegirZona(10);
    store.elegirTramo('inf');
    store.elegirPasillo(2);
    store.elegirPasillo(3);

    expect(store.pisa()).toEqual(['Sala']);
    store.incluirBorde('primero', false);
    expect(store.pisa()).toEqual([]);
    expect(store.puedeGuardarGeocerca()).toBeTrue();
  });

  it('un solo pasillo sin ninguno de sus lados no se puede guardar', async () => {
    await store.elegirPlano('map-1');
    store.elegirZona(10);
    store.elegirTramo('inf');
    store.elegirPasillo(2);
    store.elegirPasillo(2);
    store.incluirBorde('primero', false);
    store.incluirBorde('ultimo', false);

    expect(store.carasQueEntran()).toBe(0);
    expect(store.puedeGuardarGeocerca()).toBeFalse();
  });
});

describe('ZonesStore con un tramo de borde (2026-11-26)', () => {
  let store: ZonesStore;
  let api: ApiFalsa;

  beforeEach(async () => {
    api = new ApiFalsa();
    api.mapa = { ...mapaConBorde(), Doors: [] };
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        ZonesStore,
        { provide: ZonesApiService, useValue: api },
        { provide: CompanyStore, useValue: { companiaId: signal<number | null>(1) } }
      ]
    });
    store = TestBed.inject(ZonesStore);
    await store.cargar();
    await store.elegirPlano('map-1');
    store.elegirZona(10);
  });

  it('elegir el borde lo toma entero, de pC1.i a pC1.1, y se guarda sin bordes excluidos', async () => {
    store.elegirBorde('C1');

    expect(store.par()?.map((a) => a.etiqueta)).toEqual(['pC1.i', 'pC1.1']);
    expect(store.carasQueEntran()).toBe(2);
    expect(store.bordes()).toBeNull();
    expect(store.puedeGuardarGeocerca()).toBeTrue();

    await store.guardarGeocerca();
    const zona = api.guardados[0].Zones?.find((z) => z.IdZone === 10);
    expect(zona?.Points).toEqual([{ X: 0, Y: 19.3 }, { X: 7.12, Y: 19.3 }]);
    expect(zona?.ExcludeFirstEdge).toBeFalse();
    expect(zona?.ExcludeLastEdge).toBeFalse();
  });

  it('elegir un pasillo suelta el borde, y elegir el borde suelta los pasillos', () => {
    store.elegirPasillo(1);
    store.elegirBorde('C1');
    expect(store.desde()).toBeNull();
    expect(store.seccion()).toBe('C1');

    store.elegirPasillo(2);
    expect(store.seccion()).toBeNull();
    expect(store.desde()).toBe(2);
    expect(store.tramo()).toBe('todo');
  });

  it('una zona que ya es el borde se abre con el borde elegido y sale en la lista como borde', async () => {
    api.mapa.Zones = [{ IdZone: 20, Name: 'Sala', Shape: 'rect', Points: [{ X: 0, Y: 19.3 }, { X: 7.12, Y: 19.3 }] }];
    await store.elegirPlano('map-1');
    store.elegirZona(20);

    expect(store.seccion()).toBe('C1');
    expect(store.geocercasDelPlano()[0].anclas).toBe('Borde C1 · pC1.i → pC1.1');

    // Para otra zona, ese borde ya está ocupado.
    store.elegirZona(10);
    expect(store.bordesBloqueados()).toEqual(['C1']);
    store.elegirBorde('C1');
    expect(store.seccion()).toBeNull();
  });
});
