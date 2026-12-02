import { mapaConBorde, mapaDePrueba as mapa } from './mapa-de-prueba';
import {
  anclasDe,
  anclasDeLaGeocerca,
  anclasDelBorde,
  anclasDelMapa,
  bordesBloqueados,
  carasDeLaZona,
  carasDelSpan,
  carasDentro,
  conQuienSePisa,
  geocercaEntre,
  geocercaValida,
  carasOcupadas,
  pasillosBloqueados,
  racksDentro,
  sePisan,
  spanDeBorde,
  spanDeLaZona,
  tramoDelPar
} from './geofence';

describe('geocerca por anclas', () => {
  it('lista las anclas por pasillo y ordinal, con su nombre de plano', () => {
    expect(anclasDelMapa(mapa()).map((a) => a.etiqueta)).toEqual([
      'P1.1', 'P1.I', 'P1.S', 'P1.3', 'P2.1', 'P2.I', 'P2.S', 'P2.3', 'P3.1', 'P3.I', 'P3.S', 'P3.3'
    ]);
  });

  it('un plano anterior a .I/.S sigue nombrando sus anclas .1, .2 y .3', () => {
    const viejo = mapa();
    viejo.Aisles = viejo.Aisles.map((a) => ({
      ...a,
      Anchors: [
        { Ordinal: 1, X: a.X, Y: 0 },
        { Ordinal: 2, X: a.X, Y: 9.25 },
        { Ordinal: 3, X: a.X, Y: 18.5 }
      ]
    }));

    expect(anclasDelMapa(viejo).slice(0, 3).map((a) => a.etiqueta)).toEqual(['P1.1', 'P1.2', 'P1.3']);
  });

  it('dos anclas dan el rectángulo de esquina mínima a máxima, en cualquier orden', () => {
    const anclas = anclasDelMapa(mapa());
    const [p1_1, p3_i] = [anclas[0], anclas[9]];
    const esperado = [{ X: 0, Y: 0 }, { X: 7.12, Y: 8.25 }];

    expect(p3_i.etiqueta).toBe('P3.I');
    expect(geocercaEntre(p1_1, p3_i)).toEqual(esperado);
    expect(geocercaEntre(p3_i, p1_1)).toEqual(esperado);
  });

  it('entran los racks entre los pasillos del borde, y no la fila pegada por fuera', () => {
    const anclas = anclasDelMapa(mapa());
    const puntos = geocercaEntre(anclas[0], anclas[9]); // P1.1 → P3.I

    expect(racksDentro(mapa(), puntos).map((r) => r.RackId)).toEqual(['P1-P2-inf', 'P2-P3-inf']);
  });

  it('señala las dos caras de cada rack que entra', () => {
    const anclas = anclasDelMapa(mapa());
    const caras = carasDentro(mapa(), geocercaEntre(anclas[0], anclas[5])); // P1.1 → P2.I

    expect(caras).toEqual([
      { rackId: 'P1-P2-inf', side: 'left' },
      { rackId: 'P1-P2-inf', side: 'right' }
    ]);
  });

  it('dos geocercas vecinas que comparten un pasillo no se pisan; dos que se cruzan sí', () => {
    const a = [{ X: 0, Y: 0 }, { X: 3.56, Y: 9.25 }];
    const vecina = [{ X: 3.56, Y: 0 }, { X: 7.12, Y: 9.25 }];
    const cruzada = [{ X: 1, Y: 1 }, { X: 5, Y: 5 }];

    expect(sePisan(a, vecina)).toBeFalse();
    expect(sePisan(a, cruzada)).toBeTrue();
  });

  it('al comprobar solapes no se compara una zona consigo misma', () => {
    const m = mapa([
      { IdZone: 10, Name: 'A', Shape: 'rect', Points: [{ X: 0, Y: 0 }, { X: 3.56, Y: 9.25 }] },
      { IdZone: 20, Name: 'B', Shape: 'rect', Points: [{ X: 3.56, Y: 0 }, { X: 7.12, Y: 18.5 }] }
    ]);

    expect(conQuienSePisa(m, 10, [{ X: 0, Y: 0 }, { X: 3.56, Y: 9.25 }])).toEqual([]);
    expect(conQuienSePisa(m, 10, [{ X: 0, Y: 0 }, { X: 7.12, Y: 9.25 }]).map((z) => z.Name)).toEqual(['B']);
  });

  it('reconoce las anclas de una geocerca guardada, aunque las esquinas vengan cruzadas', () => {
    const anclas = anclasDelMapa(mapa());
    const zona = { IdZone: 10, Name: 'A', Shape: 'rect', Points: [{ X: 7.12, Y: 0 }, { X: 0, Y: 8.25 }] };

    expect(anclasDeLaGeocerca(anclas, zona)?.map((a) => a.etiqueta)).toEqual(['P1.1', 'P3.I']);
  });

  it('una geocerca dibujada a mano no sale de anclas', () => {
    const zona = { IdZone: 10, Name: 'A', Shape: 'rect', Points: [{ X: 0.5, Y: 0 }, { X: 3, Y: 4 }] };

    expect(anclasDeLaGeocerca(anclasDelMapa(mapa()), zona)).toBeNull();
  });
});

describe('geocercaValida', () => {
  const ancla = (codigo: string) => ({ codigo });

  it('acepta los tramos inferiores, los superiores y los pasillos completos', () => {
    expect(geocercaValida(ancla('1'), ancla('I'))).toBeTrue();
    expect(geocercaValida(ancla('S'), ancla('3'))).toBeTrue();
    expect(geocercaValida(ancla('1'), ancla('3'))).toBeTrue();
  });

  it('el orden de las dos anclas da igual', () => {
    expect(geocercaValida(ancla('I'), ancla('1'))).toBeTrue();
    expect(geocercaValida(ancla('3'), ancla('S'))).toBeTrue();
    expect(geocercaValida(ancla('3'), ancla('1'))).toBeTrue();
  });

  it('rechaza cualquier otra combinación', () => {
    expect(geocercaValida(ancla('1'), ancla('S'))).toBeFalse();
    expect(geocercaValida(ancla('I'), ancla('3'))).toBeFalse();
    expect(geocercaValida(ancla('I'), ancla('S'))).toBeFalse();
    expect(geocercaValida(ancla('1'), ancla('1'))).toBeFalse();
    expect(geocercaValida(ancla('I'), ancla('I'))).toBeFalse();
    // El .2 de un plano viejo no lo entiende el robot.
    expect(geocercaValida(ancla('1'), ancla('2'))).toBeFalse();
  });

  it('sirve con las anclas reales del plano', () => {
    const anclas = anclasDelMapa(mapa());
    const por = (etiqueta: string) => anclas.find((a) => a.etiqueta === etiqueta)!;

    expect(geocercaValida(por('P1.1'), por('P3.I'))).toBeTrue();
    expect(geocercaValida(por('P1.S'), por('P3.3'))).toBeTrue();
    expect(geocercaValida(por('P1.1'), por('P3.S'))).toBeFalse();
  });
});

describe('zonas por pasillo (2026-11-19)', () => {
  const caras = (lista: { rackId: string; side: string }[]) => lista.map((c) => `${c.rackId}:${c.side}`).sort();

  it('el tramo sale del par de anclas', () => {
    expect(tramoDelPar({ codigo: '1' }, { codigo: 'I' })).toBe('inf');
    expect(tramoDelPar({ codigo: '3' }, { codigo: 'S' })).toBe('sup');
    expect(tramoDelPar({ codigo: '3' }, { codigo: '1' })).toBe('todo');
    expect(tramoDelPar({ codigo: '1' }, { codigo: 'S' })).toBeNull();
  });

  it('de pasillos y tramo salen las dos anclas que se guardan, en cualquier orden', () => {
    const anclas = anclasDelMapa(mapa());

    expect(anclasDe(anclas, 3, 1, 'inf')?.map((a) => a.etiqueta)).toEqual(['P1.1', 'P3.I']);
    expect(anclasDe(anclas, 2, 2, 'sup')?.map((a) => a.etiqueta)).toEqual(['P2.S', 'P2.3']);
    expect(anclasDe(anclas, 1, 2, 'todo')?.map((a) => a.etiqueta)).toEqual(['P1.1', 'P2.3']);
    expect(anclasDe(anclas, 1, 9, 'todo')).toBeNull();
  });

  it('un pasillo entra con sus dos lados, también la cara del estante vecino de fuera', () => {
    // El pasillo 1, abajo: la cara izquierda de P1-P2 y la derecha del estante pegado por fuera.
    expect(caras(carasDelSpan(mapa(), { desde: 1, hasta: 1, tramo: 'inf' }))).toEqual([
      'P1-P2-inf:left',
      'fuera-P1:right'
    ]);
  });

  it('dos pasillos toman todas las caras que dan a ellos, y nada del otro tramo', () => {
    expect(caras(carasDelSpan(mapa(), { desde: 1, hasta: 2, tramo: 'inf' }))).toEqual([
      'P1-P2-inf:left',
      'P1-P2-inf:right',
      'P2-P3-inf:left',
      'fuera-P1:right'
    ]);
    expect(caras(carasDelSpan(mapa(), { desde: 1, hasta: 2, tramo: 'sup' }))).toEqual([
      'P1-P2-sup:left',
      'P1-P2-sup:right'
    ]);
  });

  it('una zona guardada se lee como pasillos y tramo; una dibujada a mano, con la regla vieja', () => {
    const anclas = anclasDelMapa(mapa());
    const porAnclas = { IdZone: 10, Name: 'A', Shape: 'rect', Points: [...geocercaEntre(anclas[0], anclas[5])] }; // P1.1 → P2.I
    const aMano = { IdZone: 20, Name: 'B', Shape: 'rect', Points: [{ X: 0.5, Y: 0 }, { X: 3, Y: 4 }] };

    expect(spanDeLaZona(anclas, porAnclas)).toEqual({ desde: 1, hasta: 2, tramo: 'inf', sinPrimero: false, sinUltimo: false });
    expect(caras(carasDeLaZona(mapa(), anclas, porAnclas)).length).toBe(4);
    expect(spanDeLaZona(anclas, aMano)).toBeNull();
    expect(caras(carasDeLaZona(mapa(), anclas, aMano))).toEqual(['P1-P2-inf:left', 'P1-P2-inf:right']);
  });

  it('los pasillos con sus dos lados de otra zona quedan bloqueados; en el otro tramo, libres', () => {
    const anclas = anclasDelMapa(mapa());
    const m = mapa([{ IdZone: 20, Name: 'Sala', Shape: 'rect', Points: [...geocercaEntre(anclas[4], anclas[9])] }]); // P2.1 → P3.I
    const ocupadas = carasOcupadas(m, anclas, 10);

    expect(ocupadas.get('P1-P2-inf|right')).toBe(20);
    expect(pasillosBloqueados(m, ocupadas, 'inf').sort()).toEqual([2, 3]);
    expect(pasillosBloqueados(m, ocupadas, 'sup')).toEqual([]);
    // La propia zona no se bloquea a sí misma al editarla.
    expect(carasOcupadas(m, anclas, 20).size).toBe(0);
  });

  it('una zona puede dejar fuera sus bordes: el lado B del primero y el A del último', () => {
    // Pasillos 1 a 2, abajo: las caras que dan al 1 y al 2.
    const todo = caras(carasDelSpan(mapa(), { desde: 1, hasta: 2, tramo: 'inf' }));
    const sinPrimero = caras(carasDelSpan(mapa(), { desde: 1, hasta: 2, tramo: 'inf', sinPrimero: true }));
    const sinUltimo = caras(carasDelSpan(mapa(), { desde: 1, hasta: 2, tramo: 'inf', sinUltimo: true }));

    expect(todo.length).toBe(4);
    // El lado B del 1 es la cara del estante de fuera (bloque 0-1).
    expect(sinPrimero).toEqual(['P1-P2-inf:left', 'P1-P2-inf:right', 'P2-P3-inf:left']);
    // El lado A del 2 es la cara del bloque 2-3 que da al 2.
    expect(sinUltimo).toEqual(['P1-P2-inf:left', 'P1-P2-inf:right', 'fuera-P1:right']);
  });

  it('en un solo pasillo los dos lados son borde', () => {
    expect(caras(carasDelSpan(mapa(), { desde: 2, hasta: 2, tramo: 'inf', sinPrimero: true }))).toEqual([
      'P2-P3-inf:left'
    ]);
    expect(caras(carasDelSpan(mapa(), { desde: 2, hasta: 2, tramo: 'inf', sinPrimero: true, sinUltimo: true }))).toEqual(
      []
    );
  });

  it('una cara de borde ocupada por otra zona no bloquea el pasillo', () => {
    const anclas = anclasDelMapa(mapa());
    // Otra zona con solo el lado B del 2 (el bloque 1-2): el 2 sigue elegible por su lado A.
    const m = mapa([
      { IdZone: 20, Name: 'Sala', Shape: 'rect', Points: [...geocercaEntre(anclas[4], anclas[5])], ExcludeLastEdge: true }
    ]);
    const ocupadas = carasOcupadas(m, anclas, 10);

    expect([...ocupadas.keys()]).toEqual(['P1-P2-inf|right']);
    expect(pasillosBloqueados(m, ocupadas, 'inf')).toEqual([]);
  });
});

describe('tramos de borde (2026-11-26)', () => {
  it('las anclas de un borde van detrás de las de los pasillos y se escriben pC1.1 y pC1.i', () => {
    const anclas = anclasDelMapa(mapaConBorde());
    expect(anclas.slice(-2).map((a) => a.etiqueta)).toEqual(['pC1.1', 'pC1.i']);
    expect(anclas.slice(-2).every((a) => a.seccion === 'C1')).toBeTrue();
    // Se recorre siempre de su .i a su .1 (2026-12-02).
    expect(anclasDelBorde(anclas, 'C1')?.map((a) => a.etiqueta)).toEqual(['pC1.i', 'pC1.1']);
  });

  it('elegir pasillos no toma nunca un ancla de borde', () => {
    const par = anclasDe(anclasDelMapa(mapaConBorde()), 1, 3, 'inf');
    expect(par?.map((a) => a.etiqueta)).toEqual(['P1.1', 'P3.I']);
  });

  it('una zona de borde son todas las caras del borde, y solo esas', () => {
    const caras = carasDelSpan(mapaConBorde(), spanDeBorde('C1'));
    expect(caras.map((c) => c.rackId).sort()).toEqual(['C1-01', 'C1-02']);
  });

  it('una geocerca guardada del borde se lee como el borde entero, de pC1.i a pC1.1', () => {
    const m = mapaConBorde();
    const zona = { IdZone: 1, Name: 'C1', Shape: 'rect', Points: [{ X: 0, Y: 19.3 }, { X: 7.12, Y: 19.3 }] };
    const anclas = anclasDelMapa(m);
    expect(spanDeLaZona(anclas, zona)).toEqual(spanDeBorde('C1'));
    expect(anclasDeLaGeocerca(anclas, zona)?.map((a) => a.etiqueta)).toEqual(['pC1.i', 'pC1.1']);
    expect(carasDeLaZona(m, anclas, zona).length).toBe(2);
  });

  it('una geocerca que mezcla un borde con un pasillo no es una zona del robot', () => {
    const anclas = anclasDelMapa(mapaConBorde());
    // De P1.3 (0, 18.5) a pC1.i (7.12, 19.3).
    const zona = { IdZone: 1, Name: 'X', Shape: 'rect', Points: [{ X: 0, Y: 18.5 }, { X: 7.12, Y: 19.3 }] };
    expect(spanDeLaZona(anclas, zona)).toBeNull();
  });

  it('las caras de un borde son del lado B, con tramo BORDE y segmento desde el .1', () => {
    const caras = mapaConBorde()
      .ShelvingUnits.filter((u) => u.RackId.startsWith('C1-'))
      .flatMap((u) => u.Faces);
    expect(caras.map((f) => [f.GridSide, f.Tramo, f.Segment])).toEqual([
      ['B', 'BORDE', 1],
      ['B', 'BORDE', 2]
    ]);
  });

  it('un borde con todas sus caras en otra zona sale bloqueado', () => {
    const m = mapaConBorde([{ IdZone: 5, Name: 'C1', Shape: 'rect', Points: [{ X: 0, Y: 19.3 }, { X: 7.12, Y: 19.3 }] }]);
    const ocupadas = carasOcupadas(m, anclasDelMapa(m), null);
    expect(bordesBloqueados(m, ocupadas)).toEqual(['C1']);
    expect(bordesBloqueados(m, carasOcupadas(m, anclasDelMapa(m), 5))).toEqual([]);
  });
});
