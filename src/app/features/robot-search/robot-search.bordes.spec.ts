import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { CompanyStore } from '../../core/company/company.store';
import { InventoriesApiService } from '../inventories/inventories-api.service';
import { RobotApiService } from '../robot/robot-api.service';
import { BUSQUEDA_SIN_BORDES } from '../robot/robot.models';
import { mapaConBorde } from '../zones/mapa-de-prueba';
import { ZonesApiService } from '../zones/zones-api.service';
import { MapSummary } from '../zones/zones.models';
import { RobotSearchStore, zonasDeBordeDe } from './robot-search.store';

/** La Búsqueda con el robot no ofrece zonas de borde (Fase B, 2026-12-02). */
describe('Búsqueda con el robot · zonas de borde', () => {
  // La 7 es el borde C1 entero (de pC1.1 a pC1.i); la 8, los pasillos 1 a 3.
  const mapa = mapaConBorde([
    { IdZone: 7, Name: 'Borde C1', Shape: 'rect', Points: [{ X: 0, Y: 19.3 }, { X: 7.12, Y: 19.3 }] },
    { IdZone: 8, Name: 'Pasillos', Shape: 'rect', Points: [{ X: 0, Y: 0 }, { X: 7.12, Y: 8.25 }] }
  ]);

  it('zonasDeBordeDe reconoce la zona del borde por su geocerca', () => {
    expect([...zonasDeBordeDe(mapa)]).toEqual([7]);
  });

  describe('en el store', () => {
    let store: RobotSearchStore;

    beforeEach(async () => {
      const planos: MapSummary[] = [
        {
          MapId: 'mapa-1', Name: 'Plano', CompanyId: 1, Version: 1, CreatedAt: '2026-12-01T00:00:00Z', Racks: 1, Aisles: 3,
          Zones: [{ IdZone: 7, Name: 'Borde C1' }]
        }
      ];
      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          RobotSearchStore,
          {
            provide: RobotApiService,
            useValue: { historialDeBusquedas: async () => [], estado: async () => null }
          },
          { provide: InventoriesApiService, useValue: { dispositivos: async () => [] } },
          { provide: CompanyStore, useValue: { companiaId: () => 1 } },
          { provide: ZonesApiService, useValue: { planosDeCompania: async () => planos, planoVigente: async () => mapa } }
        ]
      });
      store = TestBed.inject(RobotSearchStore);
      await store.cargar();
    });

    afterEach(() => store.ngOnDestroy());

    it('no deja elegir la zona de un borde, y suelta la que se eligió sola', async () => {
      store.elegirPlano('mapa-1');
      // La única zona se elige sola; al llegar el plano vigente se ve que es un borde y se suelta.
      for (let i = 0; i < 5; i++) await Promise.resolve();
      expect(store.zonasDeBorde().has(7)).toBeTrue();
      expect(store.zonaId()).toBeNull();

      store.elegirZona(7);
      expect(store.zonaId()).toBeNull();
      expect(store.puedeBuscar()).toBeFalse();
      expect(BUSQUEDA_SIN_BORDES).toContain('todavía no recorre bordes');
    });
  });
});
