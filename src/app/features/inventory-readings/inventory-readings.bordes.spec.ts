import { pasilloTexto, RobotInventoryBox, seccionDe } from '../robot/robot.models';
import { esDelPasillo, valorDePasillo } from './inventory-readings.store';

/** Las cajas de un tramo de borde en las lecturas del inventario (Fase B, 2026-12-02). */
describe('lecturas del inventario · tramos de borde', () => {
  const caja = (cambios: Partial<RobotInventoryBox>): RobotInventoryBox => ({
    Epc: 'E1', Status: 'Resolved', AisleNumber: 24, RackSide: 'left', Tramo: 'INFERIOR', Segment: 3,
    RackId: 'B24-25-I03', Readings: 5, Confidence: 0.9, ...cambios
  });
  // Una caja de C2: el backend manda Section y AisleNumber nulo.
  const deC2 = caja({ AisleNumber: null, Section: 'C2', Tramo: 'BORDE', RackId: 'C2-03', RackSide: 'left' });

  it('la fila dice «Borde C2»', () => {
    expect(pasilloTexto(deC2.AisleNumber, null, seccionDe(deC2))).toBe('Borde C2');
  });

  it('el filtro distingue un borde por su código de un pasillo por su número', () => {
    expect(esDelPasillo(deC2, 'C2')).toBeTrue();
    expect(esDelPasillo(deC2, 'c2')).toBeTrue();
    expect(esDelPasillo(deC2, 2)).toBeFalse();
    expect(esDelPasillo(caja({ AisleNumber: 2, RackId: 'B2-3-I01' }), 2)).toBeTrue();
    expect(esDelPasillo(caja({}), 'C2')).toBeFalse();
  });

  it('lo que llega del filtro: un número para un pasillo, el código para un borde', () => {
    expect(valorDePasillo('24')).toBe(24);
    expect(valorDePasillo(24)).toBe(24);
    expect(valorDePasillo('C1A')).toBe('C1A');
  });
});
