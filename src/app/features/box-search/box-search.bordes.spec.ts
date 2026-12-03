import { mapaConBorde, mapaDePrueba } from '../zones/mapa-de-prueba';
import { rejillaDelMapa } from './box-search';

/** La rejilla de un plano con tramos de borde (Fase B, 2026-12-02): sus racks no son de la rejilla. */
describe('rejillaDelMapa con bordes', () => {
  it('ignora los racks BORDE: mide y cuenta igual que sin ellos', () => {
    const sin = rejillaDelMapa(mapaDePrueba());
    const conBorde = mapaConBorde();
    // Los racks del borde primero: tampoco deciden el largo del segmento.
    const bordesPrimero = {
      ...conBorde,
      ShelvingUnits: [
        ...conBorde.ShelvingUnits.filter((u) => u.RackId.startsWith('C1-')),
        ...conBorde.ShelvingUnits.filter((u) => !u.RackId.startsWith('C1-'))
      ]
    };
    expect(rejillaDelMapa(bordesPrimero)).toEqual(sin);
  });
});
