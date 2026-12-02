import { HttpErrorResponse } from '@angular/common/http';

import { falloDeOrden } from './robot-api.service';
import {
  BUSQUEDA_SIN_BORDES,
  pasilloTexto,
  RobotCommandResolved,
  RobotEdgeWarning,
  RobotStatusPose,
  seccionDe,
  sentidoDeBordeInesperado,
  textoDeDescuadre,
  textoDeRechazo,
  textoDeResolved,
  tramoTexto,
  ubicacionDe
} from './robot.models';

/** Las direcciones de los tramos de borde (Fase B, 2026-12-02). */
describe('direcciones de los tramos de borde', () => {
  function pose(cambios: Partial<RobotStatusPose>): RobotStatusPose {
    return { X: 1, Y: 2, Heading: 0, Zone: 'AISLE', Cooler: 1, Aisle: 22, Tramo: 'INFERIOR', Segment: 3, ...cambios };
  }

  it('ubicacionDe dice «Borde C2 · segmento 3» en un borde, y un pasillo sigue igual', () => {
    expect(ubicacionDe(pose({ Zone: 'SECTION', Aisle: null, Section: 'C2', Tramo: 'BORDE', Segment: 3 }))).toBe(
      'Borde C2 · segmento 3'
    );
    expect(ubicacionDe(pose({}))).toBe('Pasillo 22 · tramo inferior · segmento 3');
  });

  it('pasilloTexto nombra el borde por su código; tramoTexto dice «Borde»', () => {
    expect(pasilloTexto(null, null, 'C1A')).toBe('Borde C1A');
    expect(pasilloTexto(20, 'P20')).toBe('20');
    expect(tramoTexto('BORDE')).toBe('Borde');
  });

  it('seccionDe lee Section; un pasillo (sin Section) no tiene', () => {
    expect(seccionDe({ Section: 'c2' })).toBe('C2');
    expect(seccionDe({ Section: null })).toBeNull();
    expect(seccionDe({})).toBeNull();
  });
});

describe('lo que entendió el robot de un START (M2)', () => {
  const resolved = (cambios: Partial<RobotCommandResolved>): RobotCommandResolved => ({
    Aisles: [],
    Tramos: ['BORDE'],
    TramosTotal: 1,
    Sections: ['C2'],
    Direction: 'BAJA',
    ReaderPowerDbm: 27,
    MaxSpeedMps: 0.5,
    ...cambios
  });

  it('en un borde dice «Borde C2 · .i → .1 (BAJA)» y no avisa', () => {
    expect(textoDeResolved(resolved({}))).toBe('Borde C2 · .i → .1 (BAJA)');
    expect(sentidoDeBordeInesperado(resolved({}))).toBeFalse();
  });

  it('avisa si en un borde el robot responde un sentido que no es BAJA', () => {
    expect(textoDeResolved(resolved({ Direction: 'SUBE' }))).toBe('Borde C2 · .1 → .i (SUBE)');
    expect(sentidoDeBordeInesperado(resolved({ Direction: 'SUBE' }))).toBeTrue();
    // Sin sentido no hay nada que comparar.
    expect(sentidoDeBordeInesperado(resolved({ Direction: null }))).toBeFalse();
  });

  it('en una zona de pasillos dice los pasillos y el tramo; un acuse viejo sin Sections también vale', () => {
    const viejo = { Aisles: [18, 22, 20], Tramos: ['INFERIOR'], TramosTotal: 3, ReaderPowerDbm: null, MaxSpeedMps: null };
    expect(textoDeResolved(viejo)).toBe('Pasillos 18–22 · inferior');
    expect(sentidoDeBordeInesperado(viejo)).toBeFalse();
    expect(textoDeResolved({ ...viejo, Direction: 'SUBE' })).toBe('Pasillos 18–22 · inferior · SUBE');
    expect(sentidoDeBordeInesperado({ ...viejo, Sections: [], Direction: 'SUBE' })).toBeFalse();
    expect(textoDeResolved(null)).toBe('');
  });
});

describe('borde descuadrado (M3)', () => {
  const aviso: RobotEdgeWarning = {
    Code: 'ROBOT_BORDE_DESCUADRADO',
    Section: 'C2',
    PlanLengthM: 14.4,
    RobotLengthM: 12.1,
    Offset1M: 1.5,
    OffsetIM: 0.3,
    Method: 'AFFINE',
    ToleranceM: 1.37,
    Message: ''
  };

  it('dice los dos largos, cuánto se alejan las anclas y el método', () => {
    expect(textoDeDescuadre(aviso)).toBe(
      'Borde C2: 14,40 m en el plano y 12,10 m según el robot · su .1 a 1,50 m y su .i a 0,30 m del plano · ' +
        'por afín, ~1 m de error (tolerancia 1,37 m)'
    );
  });

  it('sin desvíos ni método, solo los largos y la tolerancia', () => {
    expect(textoDeDescuadre({ ...aviso, Offset1M: null, OffsetIM: null, Method: 'TRIANGLE' })).toBe(
      'Borde C2: 14,40 m en el plano y 12,10 m según el robot · por triángulos (tolerancia 1,37 m)'
    );
  });
});

describe('Búsqueda sin bordes', () => {
  it('entiende el rechazo SEARCH_EDGE_NOT_SUPPORTED del backend', () => {
    const error = new HttpErrorResponse({
      status: 400,
      error: { Message: 'La Búsqueda con el robot no admite zonas de borde por ahora.', Reason: 'SEARCH_EDGE_NOT_SUPPORTED', Detail: 'Zona 7 es el borde C2' }
    });
    const fallo = falloDeOrden(error);
    expect(fallo.reason).toBe('SEARCH_EDGE_NOT_SUPPORTED');
    expect(fallo.message).toBe(BUSQUEDA_SIN_BORDES);
    expect(fallo.details).toEqual(['Zona 7 es el borde C2']);
    expect(textoDeRechazo('SEARCH_EDGE_NOT_SUPPORTED')).toBe(BUSQUEDA_SIN_BORDES);
  });
});
