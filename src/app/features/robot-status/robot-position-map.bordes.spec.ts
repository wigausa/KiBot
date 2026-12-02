import { RobotPosition } from '../robot/robot.models';
import { RobotPositionMap } from './robot-position-map';

/** Dónde está el robot en un tramo de borde, en el plano del inventario (Fase B, 2026-12-02). */
describe('RobotPositionMap · bordes', () => {
  const donde = (cambios: Partial<RobotPosition>): string => {
    const p: RobotPosition = {
      IdDevice: 39, MapId: 'm', MapVersion: 1, Signal: 'OK', ReceivedAt: '', State: 'MOVING', Activity: null,
      Zone: 'AISLE', Aisle: 22, Tramo: 'INFERIOR', Segment: 4, X: 1, Y: 2, Heading: 0, Method: 'triangle', Reason: null,
      ...cambios
    };
    // `donde` no usa nada del componente: se prueba sin montarlo.
    return (RobotPositionMap.prototype as unknown as { donde: (p: RobotPosition) => string }).donde(p);
  };

  it('con Section dice «Borde C2 · segmento N»', () => {
    expect(donde({ Zone: 'SECTION', Aisle: null, Section: 'C2', Tramo: 'BORDE', Segment: 3 })).toBe('Borde C2 · segmento 3');
  });

  it('sin Section (un backend viejo), «En un borde · segmento N»', () => {
    expect(donde({ Zone: 'SECTION', Aisle: null, Section: null, Tramo: 'BORDE', Segment: 3 })).toBe('En un borde · segmento 3');
  });

  it('un pasillo sigue igual', () => {
    expect(donde({})).toBe('Pasillo 22 · tramo inferior · segmento 4');
  });
});
