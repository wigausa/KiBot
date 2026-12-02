import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { WarehouseMap, WarehouseRackFace } from '../warehouse-map.models';
import { filaDeBorde, GeocercaElegida, PlanCanvas, PlanCanvasAction } from './plan-canvas';

function cara(side: string, gridSide: string, aisleId: string, segment: number): WarehouseRackFace {
  return { Side: side, X: 0, Y: 0, AisleId: aisleId, GridSide: gridSide, Tramo: 'INFERIOR', Segment: segment };
}

/** Dos pasillos y un bloque de dos segmentos entre ellos. */
function mapa(): WarehouseMap {
  return {
    MapId: 'map-1',
    Name: 'Prueba',
    CompanyId: 1,
    Version: 1,
    Unit: 'meter',
    Origin: { Description: 'esquina', X: 0, Y: 0 },
    Plane: { X: -2, Y: -2, Width: 10, Depth: 10 },
    Inventory: { X: 0, Y: 0, Width: 6, Depth: 6 },
    ResolvedWith: { ShelvingWidth: 1, ShelvingSlotSpacing: 1.3, FaceOffset: 0.5, GridSize: 4 },
    Walls: [],
    Aisles: [
      {
        AisleId: 'P1', Name: 'Pasillo 1', Number: 1,
        X: 1, Y: 2.6, Length: 5.2, Width: 1.6, Rotation: 90,
        Anchors: [
          { Ordinal: 1, X: 1, Y: 0 },
          { Ordinal: 2, X: 1, Y: 2.6 },
          { Ordinal: 3, X: 1, Y: 5.2 }
        ]
      },
      {
        AisleId: 'P2', Name: 'Pasillo 2', Number: 2,
        X: 3.6, Y: 2.6, Length: 5.2, Width: 1.6, Rotation: 90,
        Anchors: [
          { Ordinal: 1, X: 3.6, Y: 0 },
          { Ordinal: 2, X: 3.6, Y: 2.6 },
          { Ordinal: 3, X: 3.6, Y: 5.2 }
        ]
      }
    ],
    ShelvingUnits: [
      {
        RackId: 'B1-2-I01', Name: '', Length: 1.3, Levels: 4, Slots: 1,
        CenterX: 2.3, CenterY: 0.65,
        Faces: [cara('left', 'A', 'P1', 1), cara('right', 'B', 'P2', 1)]
      },
      {
        RackId: 'B1-2-I02', Name: '', Length: 1.3, Levels: 4, Slots: 1,
        CenterX: 2.3, CenterY: 1.95,
        Faces: [cara('left', 'A', 'P1', 2), cara('right', 'B', 'P2', 2)]
      }
    ]
  };
}

/**
 * El lienzo <b>no calcula geometría</b>: pinta lo que el backend ya resolvió, y cada gesto suyo se
 * traduce a una línea del plano. Lo que estos tests protegen es eso: que dibuje lo que le llega, y
 * que lo que pide cambiar sea lo que el usuario hizo.
 */
describe('PlanCanvas', () => {
  let fixture: ComponentFixture<PlanCanvas>;
  let svg: SVGSVGElement;
  let acciones: PlanCanvasAction[];

  const botones = () =>
    [...fixture.nativeElement.querySelectorAll('button')] as HTMLButtonElement[];

  const boton = (texto: string) => botones().find((b) => b.textContent?.includes(texto))!;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [PlanCanvas],
      providers: [provideZonelessChangeDetection()]
    });

    fixture = TestBed.createComponent(PlanCanvas);
    fixture.componentRef.setInput('map', mapa());
    fixture.componentRef.setInput('rejilla', {
      inferior: 2,
      superior: 0,
      largoSegmento: 1.3,
      hueco: 2
    });
    await fixture.whenStable();

    // Por clase y no por etiqueta: las figuras de la paleta tambien son <svg>.
    svg = fixture.nativeElement.querySelector('.lienzo__svg');
    acciones = [];
    fixture.componentInstance.accion.subscribe((a) => acciones.push(a));
  });

  // --- dibujar ------------------------------------------------------------------------------

  it('encuadra en metros, con el lienzo que calculó el backend', () => {
    // Una unidad del viewBox es un metro. Sin eso habría un factor de escala que mantener a mano.
    expect(svg.getAttribute('viewBox')).toBe('-2 -2 10 10');
  });

  // --- zoom ---------------------------------------------------------------------------------

  it('acercar enseña un trozo del plano alrededor del centro, y ajustar vuelve a enseñarlo entero', async () => {
    (fixture.nativeElement.querySelector('button[aria-label="Acercar"]') as HTMLButtonElement).click();
    await fixture.whenStable();

    // 10 m / 1,5 alrededor del centro (3, 3).
    const [x, y, ancho, alto] = svg.getAttribute('viewBox')!.split(' ').map(Number);
    expect(ancho).toBeCloseTo(10 / 1.5, 6);
    expect(alto).toBeCloseTo(10 / 1.5, 6);
    expect(x + ancho / 2).toBeCloseTo(3, 6);
    expect(y + alto / 2).toBeCloseTo(3, 6);

    boton('Ajustar').click();
    await fixture.whenStable();

    expect(svg.getAttribute('viewBox')).toBe('-2 -2 10 10');
  });

  it('con el plano entero no se puede alejar más', () => {
    const botonAlejar = fixture.nativeElement.querySelector('button[aria-label="Alejar"]') as HTMLButtonElement;
    expect(botonAlejar.disabled).toBeTrue();
  });

  it('alejar desde el zoom vuelve al plano entero, sin pasarse', async () => {
    (fixture.nativeElement.querySelector('button[aria-label="Acercar"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    (fixture.nativeElement.querySelector('button[aria-label="Alejar"]') as HTMLButtonElement).click();
    await fixture.whenStable();

    expect(svg.getAttribute('viewBox')).toBe('-2 -2 10 10');
  });

  it('dibuja cada estantería partida en sus dos celdas', () => {
    // Un bloque son DOS filas espalda contra espalda, y verlo es justo lo que costó entender.
    expect(svg.querySelectorAll('rect.celda').length).toBe(4);
    expect(svg.querySelectorAll('rect.calle__calzada').length).toBe(2);
  });

  it('el ancho de la celda sale del mapa, no de una constante escrita aquí', () => {
    // Replicar la constante del backend es lo que desincroniza los dos lados. Sale de ResolvedWith,
    // y cada celda es la mitad del bloque.
    const celda = svg.querySelector('rect.celda')!;
    expect(Number(celda.getAttribute('width'))).toBe(0.5);
    expect(Number(celda.getAttribute('x'))).toBeCloseTo(1.8, 6);
  });

  it('dibuja con la Y hacia arriba, como se lee el plano', () => {
    // En SVG la Y crece hacia abajo. Sin espejar, el tramo INFERIOR -el del extremo .1- saldría
    // arriba del todo y el plano se leería del revés. Con tramos simétricos no se nota; en cuanto
    // uno tiene 13 segmentos y el otro 8, sí.
    // Dos celdas por estanteria, asi que 0 y 1 son las dos caras de la MISMA: hay que comparar
    // la primera celda de un segmento con la del siguiente.
    const ys = [...svg.querySelectorAll('rect.celda')].map((r) => Number(r.getAttribute('y')));

    // El primer segmento es el de Y menor, así que tiene que quedar MÁS ABAJO en pantalla.
    expect(ys[0]).toBeGreaterThan(ys[2]);
  });

  it('pinta las tres anclas de cada pasillo', () => {
    expect(svg.querySelectorAll('circle.ancla').length).toBe(6);
    expect(svg.querySelectorAll('circle.ancla--transversal').length).toBe(2);
  });

  it('con anclas .1/.I/.S/.3, las dos de junto a la transversal se distinguen', async () => {
    const con = mapa();
    con.Aisles = con.Aisles.map((a) => ({
      ...a,
      Anchors: [
        { Ordinal: 1, Code: '1', X: a.X, Y: 0 },
        { Ordinal: 2, Code: 'I', X: a.X, Y: 2 },
        { Ordinal: 3, Code: 'S', X: a.X, Y: 3 },
        { Ordinal: 4, Code: '3', X: a.X, Y: 5.2 }
      ]
    }));
    fixture.componentRef.setInput('map', con);
    await fixture.whenStable();

    expect(svg.querySelectorAll('circle.ancla').length).toBe(8);
    expect(svg.querySelectorAll('circle.ancla--transversal').length).toBe(4);
  });

  it('sin espejo no transforma nada', () => {
    expect(svg.querySelector(':scope > g')!.getAttribute('transform')).toBeNull();
    expect(svg.querySelector('text.numero')!.getAttribute('transform')).toBeNull();
  });

  it('con la numeración hacia la izquierda dibuja en espejo y endereza los textos', async () => {
    // El cooler 2 del 7000 numera hacia la izquierda: así se ve como el plano del cliente. El eje
    // del espejo es el centro del lienzo (-2 + 10 / 2 = 3, o sea 2·X + ancho = 6).
    fixture.componentRef.setInput('map', { ...mapa(), AisleNumberingTowards: 'izquierda' });
    await fixture.whenStable();

    expect(svg.querySelector(':scope > g')!.getAttribute('transform')).toBe('matrix(-1 0 0 1 6 0)');
    const numero = svg.querySelector('text.numero')!;
    const x = Number(numero.getAttribute('x'));
    expect(numero.getAttribute('transform')).toBe(`matrix(-1 0 0 1 ${2 * x} 0)`);
    // Las coordenadas no cambian: el espejo es solo del dibujo.
    expect(Number(svg.querySelector('rect.celda')!.getAttribute('x'))).toBeCloseTo(1.8, 6);
  });

  it('enseña la numeración impresa del plano', () => {
    const numeros = [...svg.querySelectorAll('text.numero')].map((t) => t.textContent?.trim());
    expect(numeros).toEqual(['1', '2']);
  });

  it('dibuja los muros que trae el mapa', async () => {
    const con = mapa();
    con.Walls = [
      { WallId: 'M01', Name: 'Muro 1', X: 3, Y: 0, Length: 6, Rotation: 0, Thickness: 0.2 }
    ];
    fixture.componentRef.setInput('map', con);
    await fixture.whenStable();

    expect(fixture.nativeElement.querySelectorAll('rect.muro').length).toBe(1);
  });

  // --- las piezas que se arrastran ------------------------------------------------------------

  it('sin arrastrar nada no hay huecos marcados', () => {
    expect(svg.querySelectorAll('g.hueco').length).toBe(0);
  });

  it('un bloque se suelta en un tramo, arriba o abajo', async () => {
    boton('Bloque').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await fixture.whenStable();

    // Tres columnas -antes del primero, entre los dos, despues del ultimo- por dos tramos cada una.
    // Que haya un hueco POR TRAMO es lo que permite un bloque de un solo tramo.
    expect(svg.querySelectorAll('g.hueco').length).toBe(6);
  });

  it('el plano crece por los dos lados', async () => {
    // Hacia la izquierda la numeración no cabe por debajo del 1, así que se corre entera. Un plano
    // se dibuja hacia donde haga falta, no solo hacia la derecha.
    boton('Pasillo').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await fixture.whenStable();

    expect(svg.querySelectorAll('g.hueco').length).toBe(2);
  });

  it('un pasillo también se suelta por tramo cuando hay dos', async () => {
    fixture.componentRef.setInput('rejilla', {
      inferior: 13,
      superior: 13,
      largoSegmento: 1.27,
      hueco: 1.96
    });
    await fixture.whenStable();

    boton('Pasillo').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await fixture.whenStable();

    // Tres por cada extremo -abajo, los dos y arriba-, que es lo que permite un pasillo que
    // recorre un solo tramo. Y dos mas para COMPLETAR: con este marco los dos pasillos del mapa se
    // quedan cortos, asi que se ofrece terminarlos en vez de abrir otro numero.
    expect(svg.querySelectorAll('g.hueco').length).toBe(8);
  });

  it('un pasillo que ya recorre todo el marco no se ofrece completar', async () => {
    // El marco del fixture lo cubren de sobra los pasillos, asi que no hay nada que terminar.
    boton('Pasillo').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await fixture.whenStable();

    // Un solo tramo declarado, asi que un hueco por cada extremo y ninguno de completar.
    expect(svg.querySelectorAll('g.hueco').length).toBe(2);
  });

  it('sin pasillos pero con estantería, el hueco va pegado a ella', async () => {
    // Es donde de verdad va a caer el pasillo, y el único sitio que le daría dirección a esas
    // caras. En el centro del lienzo prometía un sitio que no era.
    const soloBloque = mapa();
    soloBloque.Aisles = [];
    fixture.componentRef.setInput('map', soloBloque);
    await fixture.whenStable();

    boton('Pasillo').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await fixture.whenStable();

    const hueco = svg.querySelector('g.hueco rect')!;

    // Las estanterías del fixture tienen su centro en 2.3 y el bloque mide 1, así que su borde
    // derecho cae en 2.8: ahí empieza el pasillo.
    expect(Number(hueco.getAttribute('x'))).toBeCloseTo(2.8, 6);
  });

  it('un muro se suelta en cada columna vacía, por tramo o cerrado, y nunca al lado de un bloque', async () => {
    fixture.componentRef.setInput('rejilla', {
      inferior: 13,
      superior: 13,
      largoSegmento: 1.27,
      hueco: 1.96
    });
    await fixture.whenStable();

    boton('Muro').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await fixture.whenStable();

    // El norte y el sur, y tres franjas -abajo, cerrado, arriba- en las dos columnas vacías: antes
    // del 1 y después del 2. La del medio tiene el bloque del fixture y no ofrece nada.
    expect(svg.querySelectorAll('g.hueco').length).toBe(2 + 2 * 3);
  });

  it('con un solo tramo, un muro va al norte, al sur o a una de las columnas vacías', async () => {
    boton('Muro').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await fixture.whenStable();

    expect(svg.querySelectorAll('g.hueco').length).toBe(2 + 2);
  });

  /** El fixture con un muro entre el 1 y el 2: la columna mide 0,2 y el 2 queda pegado a él. */
  function conMuroEntre(): WarehouseMap {
    const m = mapa();
    m.ShelvingUnits = [];
    m.Aisles = m.Aisles.map((a) => (a.Number === 2 ? { ...a, X: 1 + 1.6 + 0.2 } : a));
    m.Walls = [{ WallId: 'ME1-2.inferior', Name: 'Muro entre 1 y 2', X: 1.9, Y: 1.3, Length: 2.6, Rotation: 90, Thickness: 0.2 }];
    return m;
  }

  it('al lado de un muro solo van pasillos: su columna no ofrece sitio para un bloque', async () => {
    fixture.componentRef.setInput('map', conMuroEntre());
    await fixture.whenStable();

    boton('Bloque').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await fixture.whenStable();

    // Dos franjas -abajo y arriba- por columna, y solo quedan las de los extremos.
    expect(svg.querySelectorAll('g.hueco').length).toBe(2 * 2);
  });

  /** El fixture con un muro en un extremo, tal como lo devuelve el backend. */
  function conMuro(wallId: 'MI.ambos' | 'MF.ambos', x: number): WarehouseMap {
    const m = mapa();
    m.Walls = [{ WallId: wallId, Name: 'Muro', X: x, Y: 2.6, Length: 5.2, Rotation: 90, Thickness: 0.2 }];
    return m;
  }

  it('con un muro en un extremo, ese extremo tampoco ofrece bloque', async () => {
    fixture.componentRef.setInput('map', conMuro('MI.ambos', 0.1));
    await fixture.whenStable();

    boton('Bloque').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await fixture.whenStable();

    expect(svg.querySelectorAll('g.hueco').length).toBe(2 * 2);
  });

  it('las sombras salen del mapa que se ve, no del plano escrito', async () => {
    // Un backend que todavía no entiende los muros de columna los ignora sin error: el plano dice
    // que hay muro y el mapa no lo trae. Las sombras tienen que caer sobre lo que se ve.
    fixture.componentRef.setInput('rejilla', { inferior: 2, superior: 0, largoSegmento: 1.3, hueco: 2 });
    await fixture.whenStable();

    boton('Bloque').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await fixture.whenStable();

    // Sin muros en el mapa, las tres columnas son de bloque.
    expect(svg.querySelectorAll('g.hueco').length).toBe(3 * 2);
  });

  it('con un muro final, el pasillo nuevo cae pegado al otro lado del muro', async () => {
    fixture.componentRef.setInput('map', conMuro('MF.ambos', 4.5));
    await fixture.whenStable();

    boton('Pasillo').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await fixture.whenStable();

    // El 2 está en 3,6 y mide 1,6: su borde cae en 4,4, el muro ocupa hasta 4,6 y ahí empieza el nuevo.
    const xs = [...svg.querySelectorAll('g.hueco rect')].map((r) => Number(r.getAttribute('x')));
    expect(xs.some((x) => Math.abs(x - 4.6) < 1e-6)).toBeTrue();
  });

  it('soltar fuera de todo hueco no cambia el plano', async () => {
    boton('Bloque').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await fixture.whenStable();

    // Sin layout real getScreenCTM no resuelve, así que el punto no cae en ningún hueco.
    fixture.nativeElement.dispatchEvent(
      new PointerEvent('pointerup', { bubbles: true, clientX: 0, clientY: 0 })
    );
    await fixture.whenStable();

    expect(acciones).toEqual([]);
  });

  // --- los bloques --------------------------------------------------------------------------

  it('junta las estanterías en el bloque al que pertenecen', async () => {
    // En el plano un bloque no es una entidad: es lo que hay entre dos pasillos. El lienzo lo
    // vuelve a juntar para poder hablar de él.
    svg.querySelector<SVGRectElement>('rect.bloque-zona')!.dispatchEvent(
      new MouseEvent('click', { bubbles: true })
    );
    await fixture.whenStable();

    expect(fixture.nativeElement.textContent).toContain('Bloque entre P1 y P2');
  });

  it('se puede dejar un bloque con un solo tramo', async () => {
    svg.querySelector<SVGRectElement>('rect.bloque-zona')!.dispatchEvent(
      new MouseEvent('click', { bubbles: true })
    );
    await fixture.whenStable();

    // Quitar el tramo de abajo deja el bloque solo con el de arriba. No toda bodega tiene los dos.
    // La tarjeta pone arriba primero, como el plano: el segundo «Ninguno» es el de abajo.
    botones().filter((b) => b.textContent?.includes('Ninguno'))[1].click();
    await fixture.whenStable();

    expect(acciones.at(-1)).toEqual({ tipo: 'poner-bloque', donde: [1, 2], inferior: 0, superior: 0 });
  });

  it('elegir un largo lo pide para ese tramo y deja el otro como estaba', async () => {
    svg.querySelector<SVGRectElement>('rect.bloque-zona')!.dispatchEvent(
      new MouseEvent('click', { bubbles: true })
    );
    await fixture.whenStable();

    // Los largos que dijo el cliente y el CAD: 7, 9, 13 o 14. La primera fila es la de arriba.
    const arriba = fixture.nativeElement.querySelectorAll('.edicion__fila')[0] as HTMLElement;
    [...arriba.querySelectorAll('button')].find((b) => b.textContent?.trim() === '7')!.click();
    await fixture.whenStable();

    expect(acciones.at(-1)).toEqual({ tipo: 'poner-bloque', donde: [1, 2], inferior: 2, superior: 7 });
  });

  it('ofrece tramos de 8 segmentos, los del mapa del robot del 18 de noviembre', async () => {
    svg.querySelector<SVGRectElement>('rect.bloque-zona')!.dispatchEvent(
      new MouseEvent('click', { bubbles: true })
    );
    await fixture.whenStable();

    const arriba = fixture.nativeElement.querySelectorAll('.edicion__fila')[0] as HTMLElement;
    [...arriba.querySelectorAll('button')].find((b) => b.textContent?.trim() === '8')!.click();
    await fixture.whenStable();

    expect(acciones.at(-1)).toEqual({ tipo: 'poner-bloque', donde: [1, 2], inferior: 2, superior: 8 });
  });

  // --- quitar -------------------------------------------------------------------------------

  it('quitar pasillo se refiere siempre al de numeración mayor', async () => {
    boton('Quitar pasillo').click();
    await fixture.whenStable();

    expect(acciones.at(-1)).toEqual({ tipo: 'quitar-pasillo', numero: 2 });
  });

  // --- resaltar (Buscar caja) ---------------------------------------------------------------

  it('sin nada que resaltar no apaga ninguna celda', () => {
    expect(svg.querySelectorAll('rect.celda--apagada').length).toBe(0);
    expect(svg.querySelectorAll('rect.celda--resaltada').length).toBe(0);
  });

  it('resalta solo la cara pedida —no la de la espalda— y apaga el resto', async () => {
    fixture.componentRef.setInput('resaltadas', [{ rackId: 'B1-2-I02', side: 'left' }]);
    await fixture.whenStable();

    // Una estantería son dos caras a pasillos distintos: señalar las dos mandaría a mirar al pasillo
    // equivocado la mitad de las veces.
    expect(svg.querySelectorAll('rect.celda--resaltada').length).toBe(1);
    expect(svg.querySelectorAll('rect.celda--apagada').length).toBe(3);
  });

  it('resalta varias caras a la vez, como las candidatas de una ambigua', async () => {
    fixture.componentRef.setInput('resaltadas', [
      { rackId: 'B1-2-I01', side: 'left' },
      { rackId: 'B1-2-I02', side: 'right' }
    ]);
    await fixture.whenStable();

    expect(svg.querySelectorAll('rect.celda--resaltada').length).toBe(2);
  });

  it('sin editable no se puede cambiar nada del plano, pero sí acercarse a mirarlo', async () => {
    fixture.componentRef.setInput('editable', false);
    await fixture.whenStable();

    expect(fixture.nativeElement.querySelector('.paleta')).toBeNull();
    // Solo quedan los del zoom, que no tocan el plano: mirar de cerca sirve también en Zonas y en
    // Buscar caja.
    expect(botones().filter((b) => !b.closest('.zoom')).length).toBe(0);
    expect(fixture.nativeElement.querySelectorAll('.zoom button').length).toBe(3);
  });

  // --- elegir una geocerca ------------------------------------------------------------------

  describe('modo geocerca', () => {
    let pulsados: number[];
    let sobre: (number | null)[];

    beforeEach(async () => {
      pulsados = [];
      sobre = [];
      fixture.componentInstance.pasilloPulsado.subscribe((n) => pulsados.push(n));
      fixture.componentInstance.pasilloSobre.subscribe((n) => sobre.push(n));
      fixture.componentRef.setInput('editable', false);
      fixture.componentRef.setInput('geocerca', { desde: null, hasta: null } satisfies GeocercaElegida);
      await fixture.whenStable();
    });

    const pasillo = (n: number) =>
      [...fixture.nativeElement.querySelectorAll('rect.pasillo-elegible')].find((r) =>
        (r as Element).querySelector('title')?.textContent?.trim().startsWith(`Pasillo ${n}`)
      ) as SVGRectElement;

    it('sin geocerca los pasillos son solo dibujo; con ella, cada uno se puede pulsar', async () => {
      expect(pasillo(1)).toBeTruthy();
      expect(pasillo(2)).toBeTruthy();

      fixture.componentRef.setInput('geocerca', null);
      await fixture.whenStable();
      expect(fixture.nativeElement.querySelectorAll('rect.pasillo-elegible').length).toBe(0);
    });

    it('pulsar un pasillo lo dice por su número', () => {
      pasillo(2).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      pasillo(1).dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(pulsados).toEqual([2, 1]);
    });

    it('marca los pasillos elegidos, del primero al último', async () => {
      fixture.componentRef.setInput('geocerca', { desde: 2, hasta: 1 });
      await fixture.whenStable();

      expect(svg.querySelectorAll('rect.pasillo-elegible--elegido').length).toBe(2);
    });

    it('un pasillo de otra zona se ve bloqueado y no se puede pulsar', async () => {
      fixture.componentRef.setInput('geocerca', { desde: null, hasta: null, bloqueados: [2] });
      await fixture.whenStable();

      expect(pasillo(2).classList).toContain('pasillo-elegible--bloqueado');
      pasillo(2).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(pulsados).toEqual([]);
    });

    it('al pasar por encima de un pasillo lo dice, y al salir, null', () => {
      pasillo(1).dispatchEvent(new PointerEvent('pointerenter'));
      pasillo(1).dispatchEvent(new PointerEvent('pointerleave'));

      expect(sobre).toEqual([1, null]);
    });

    it('las anclas ya no se eligen: se dibujan como siempre', () => {
      expect(svg.querySelectorAll('circle.ancla').length).toBe(6);
    });
  });

  // --- zonas pintadas por caras ---------------------------------------------------------------

  it('una zona por pasillo pinta sus caras con su color, y no el rectángulo', async () => {
    fixture.componentRef.setInput('zonas', [
      {
        idZone: 10,
        nombre: 'Cocina',
        color: 2,
        puntos: [{ X: 1, Y: 0 }, { X: 1, Y: 5.2 }],
        caras: [{ rackId: 'B1-2-I01', side: 'left' }, { rackId: 'B1-2-I02', side: 'left' }]
      }
    ]);
    await fixture.whenStable();

    expect(svg.querySelectorAll('rect.celda--zona-c2').length).toBe(2);
    expect(svg.querySelector('rect.zona-pintada__area')).toBeNull();
    expect(svg.querySelector('text.zona-pintada__nombre')?.textContent?.trim()).toBe('Cocina');
  });

  // --- el recorrido del robot -----------------------------------------------------------------

  describe('recorrido del robot', () => {
    it('sin recorrido no dibuja ni ruta ni robot', () => {
      expect(svg.querySelector('polyline.ruta')).toBeNull();
      expect(svg.querySelector('g.robot')).toBeNull();
    });

    it('dibuja la ruta en metros del plano, con la Y hacia arriba', async () => {
      fixture.componentRef.setInput('ruta', [{ x: 1, y: 0.5 }, { x: 2.3, y: 2.6 }, { x: 3.6, y: 4 }]);
      await fixture.whenStable();

      // espejoY = 2·(-2) + 10 = 6, así que y = 0,5 se pinta en 5,5.
      expect(svg.querySelector('polyline.ruta')!.getAttribute('points')).toBe('1,5.5 2.3,3.4 3.6,2');
    });

    it('la ruta va dentro del espejo: con la numeración hacia la izquierda se refleja con el plano', async () => {
      fixture.componentRef.setInput('map', { ...mapa(), AisleNumberingTowards: 'izquierda' });
      fixture.componentRef.setInput('ruta', [{ x: 1, y: 0.5 }, { x: 1, y: 2 }]);
      await fixture.whenStable();

      expect(svg.querySelector(':scope > g')!.contains(svg.querySelector('polyline.ruta'))).toBeTrue();
    });

    it('la flecha del robot apunta hacia donde mira, también con la Y invertida', async () => {
      // Mirando hacia arriba en el plano (+Y): la punta queda más arriba en pantalla (Y menor).
      fixture.componentRef.setInput('robot', { x: 1, y: 2, heading: Math.PI / 2 });
      await fixture.whenStable();

      const puntos = svg.querySelector('polygon.robot__flecha')!.getAttribute('points')!
        .split(' ').map((p) => p.split(',').map(Number));
      const centroY = 6 - 2;
      expect(puntos[0][0]).toBeCloseTo(1, 6);
      expect(puntos[0][1]).toBeLessThan(centroY);
      expect(puntos[1][1]).toBeGreaterThan(centroY);
    });

    it('sin rumbo el robot es un punto', async () => {
      fixture.componentRef.setInput('robot', { x: 1, y: 2, heading: null });
      await fixture.whenStable();

      expect(svg.querySelector('polygon.robot__flecha')).toBeNull();
      expect(svg.querySelector('circle.robot__flecha')).toBeTruthy();
    });

    it('colorea cada tramo sobre el eje de su pasillo, entre sus anclas', async () => {
      const conCodigos = mapa();
      conCodigos.Aisles[0].Anchors = [
        { Ordinal: 1, Code: '1', X: 1, Y: 0 },
        { Ordinal: 2, Code: 'I', X: 1, Y: 2 },
        { Ordinal: 3, Code: 'S', X: 1, Y: 3 },
        { Ordinal: 4, Code: '3', X: 1, Y: 5.2 }
      ];
      fixture.componentRef.setInput('map', conCodigos);
      fixture.componentRef.setInput('tramos', [
        { aisleId: 'P1', tramo: 'INFERIOR', estado: 'completo' },
        { aisleId: 'P1', tramo: 'SUPERIOR', estado: 'recorriendo' },
        { aisleId: 'P9', tramo: 'INFERIOR', estado: 'completo' }   // no está en el plano: no se pinta
      ]);
      await fixture.whenStable();

      const lineas = [...svg.querySelectorAll('line.tramo-recorrido')];
      expect(lineas.length).toBe(2);
      expect(lineas[0].classList).toContain('tramo-recorrido--completo');
      expect([lineas[0].getAttribute('y1'), lineas[0].getAttribute('y2')]).toEqual(['6', '4']);
      expect(lineas[1].classList).toContain('tramo-recorrido--recorriendo');
    });
  });

  describe('tramos de borde (2026-11-26)', () => {
    /**
     * El mapa de siempre con un borde C1 encima de los .3, que acaba en P2: dos racks acostados de
     * 2,74 m alineados desde el .i (x = 3,6) y un largo total de 6,18 m, así que junto al .1 queda un
     * hueco de 0,7 m que es del segmento 1, como en C2 (2026-12-02). La cara es del lado B.
     */
    function conBorde(): WarehouseMap {
      const m = mapa();
      const largo = 2.74;
      const xI = 3.6;
      const x1 = xI - 6.18;
      return {
        ...m,
        Aisles: [
          ...m.Aisles,
          {
            AisleId: 'C1', Name: 'Borde C1', Number: null, Section: 'C1',
            X: (x1 + xI) / 2, Y: 6, Length: 6.18, Width: 1.6, Rotation: 0,
            Anchors: [
              { Ordinal: 1, Code: '1', X: x1, Y: 6 },
              { Ordinal: 2, Code: 'I', X: xI, Y: 6 }
            ]
          }
        ],
        ShelvingUnits: [
          ...m.ShelvingUnits,
          ...[1, 2].map((s) => ({
            RackId: `C1-0${s}`, Name: '', Length: largo, Levels: 4, Slots: 1,
            CenterX: xI - (2 - s + 0.5) * largo, CenterY: 7.05, Rotation: 90,
            Faces: [{ Side: 'left', X: xI - (2 - s + 0.5) * largo, Y: 6.8, AisleId: 'C1', GridSide: 'B', Tramo: 'BORDE', Segment: s }]
          }))
        ]
      };
    }

    const lienzo = () => fixture.componentInstance as unknown as Record<string, () => unknown>;

    it('dibuja el borde: una celda por rack acostado, su código y sus anclas pC1.1 y pC1.i', async () => {
      fixture.componentRef.setInput('map', conBorde());
      await fixture.whenStable();

      const celdas = [...svg.querySelectorAll('rect.celda--borde')];
      expect(celdas.length).toBe(2);
      // Acostado: corre en X (un rack de 9 ft, 2,74 m) y su fondo es medio bloque (0,5 m).
      expect(Number(celdas[0].getAttribute('width'))).toBeCloseTo(2.74, 6);
      expect(Number(celdas[0].getAttribute('height'))).toBeCloseTo(0.5, 6);

      expect(svg.querySelector('text.borde__codigo')?.textContent?.trim()).toBe('C1');
      expect([...svg.querySelectorAll('text.borde__ancla')].map((t) => t.textContent?.trim())).toEqual(['pC1.1', 'pC1.i']);
    });

    it('los racks de un borde no forman un bloque, y la franja se dibuja en horizontal', async () => {
      fixture.componentRef.setInput('map', conBorde());
      await fixture.whenStable();

      expect(svg.querySelectorAll('rect.bloque-zona').length).toBe(1);
      const franja = svg.querySelectorAll('g.calle--borde rect.calle__calzada')[0];
      expect(Number(franja.getAttribute('width'))).toBeCloseTo(6.18, 6);
      expect(Number(franja.getAttribute('height'))).toBeCloseTo(1.6, 6);
    });

    it('dibuja el hueco junto al .1 cuando el largo total es mayor que los racks: es del segmento 1', async () => {
      fixture.componentRef.setInput('map', conBorde());
      await fixture.whenStable();

      const hueco = svg.querySelector('rect.borde__hueco')!;
      expect(Number(hueco.getAttribute('x'))).toBeCloseTo(3.6 - 6.18, 6);
      expect(Number(hueco.getAttribute('width'))).toBeCloseTo(0.7, 6);
      expect(hueco.querySelector('title')?.textContent).toContain('segmento 1');
    });

    it('sin hueco (largo total = racks × 2,74 m) no se dibuja ninguno', async () => {
      const m = conBorde();
      const sinHueco: WarehouseMap = {
        ...m,
        Aisles: m.Aisles.map((a) =>
          a.Section === 'C1'
            ? { ...a, X: 3.6 - 2.74, Length: 5.48, Anchors: [{ ...a.Anchors[0], X: 3.6 - 5.48 }, a.Anchors[1]] }
            : a
        )
      };
      fixture.componentRef.setInput('map', sinHueco);
      await fixture.whenStable();
      expect(svg.querySelectorAll('rect.borde__hueco').length).toBe(0);
    });

    it('arrastrar un borde ofrece la mitad de cada bloque, abajo y arriba, y en horizontal si caben los pasillos', async () => {
      boton('Tramo de borde').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      await fixture.whenStable();

      // Un bloque, dos mitades, dos extremos. En horizontal hacen falta 4 pasillos y hay 2.
      expect(svg.querySelectorAll('g.hueco').length).toBe(4);

      const huecos = lienzo()['huecos']() as { id: string; accion: PlanCanvasAction }[];
      expect(huecos.find((h) => h.id === 'borde-bajoBloque-1-2-2')?.accion).toEqual({
        tipo: 'anadir-borde',
        borde: { codigo: 'C1', bajoBloque: [1, 2], caraHacia: 2, segmentos: 3 }
      });
    });

    interface Rect { x: number; y: number; ancho: number; fondo: number }
    interface HuecoDeBorde { id: string; previa: Rect; previaRacks: Rect[]; previaHueco: Rect | null; accion: PlanCanvasAction }
    const huecosDeBorde = () => lienzo()['huecos']() as HuecoDeBorde[];
    const poner = (metodo: string, valor: string) => (lienzo()[metodo] as unknown as (v: string) => void)(valor);

    it('la vista previa mide 2,74 m por rack, en vertical, y sin largo total no deja hueco', async () => {
      boton('Tramo de borde').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      await fixture.whenStable();

      const h = huecosDeBorde().find((x) => x.id === 'borde-bajoBloque-1-2-2')!;
      expect(h.previa.fondo).toBeCloseTo(3 * 2.74, 6);
      // Debajo de la rejilla: el .i a un pasillo de los .1 y el .1 lejos.
      expect(h.previa.y + h.previa.fondo).toBeCloseTo(-1.6, 6);
      expect(h.previaRacks.length).toBe(3);
      h.previaRacks.forEach((r) => expect(r.fondo).toBeCloseTo(2.74, 6));
      expect(h.previaHueco).toBeNull();
    });

    it('con largo total, el hueco que sobra queda junto al .1, dentro del segmento 1 (C2: 5 racks en 14,4 m)', async () => {
      poner('ponerRacksNuevos', '5');
      poner('ponerLargoTotalNuevo', '14,4');
      boton('Tramo de borde').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      await fixture.whenStable();

      const h = huecosDeBorde().find((x) => x.id === 'borde-bajoBloque-1-2-2')!;
      expect(h.previa.fondo).toBeCloseTo(14.4, 6);
      // Abajo, el .1 es lo más bajo: ahí va el hueco de 0,7 m y justo encima el rack del segmento 1.
      expect(h.previaHueco!.y).toBeCloseTo(h.previa.y, 6);
      expect(h.previaHueco!.fondo).toBeCloseTo(0.7, 6);
      const racks = [...h.previaRacks].sort((a, b) => a.y - b.y);
      expect(racks[0].y).toBeCloseTo(h.previa.y + 0.7, 6);
      expect(racks[4].y + racks[4].fondo).toBeCloseTo(-1.6, 6);
      expect(h.accion).toEqual({
        tipo: 'anadir-borde',
        borde: { codigo: 'C1', bajoBloque: [1, 2], caraHacia: 2, segmentos: 5, largoTotal: 14.4 }
      });

      // Al pasar por encima se ven los cinco racks y el hueco.
      (fixture.componentInstance as unknown as { huecoActivo: { set: (v: string) => void } }).huecoActivo.set(h.id);
      await fixture.whenStable();
      expect(svg.querySelectorAll('rect.hueco-previa__rack').length).toBe(5);
      expect(svg.querySelectorAll('rect.hueco-previa__hueco').length).toBe(1);
    });

    it('si los racks no caben en el largo total no ofrece sitio y lo dice', async () => {
      poner('ponerLargoTotalNuevo', '5');
      boton('Tramo de borde').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      await fixture.whenStable();

      expect(huecosDeBorde().length).toBe(0);
      expect(lienzo()['textoDelArrastre']()).toContain('No caben');
    });

    it('con el número de pasillos que cubre, también ofrece los dos lados en horizontal', async () => {
      (lienzo()['ponerPasillosQueCubre'] as unknown as (v: string) => void)('2');
      (lienzo()['ponerCodigoNuevo'] as unknown as (v: string) => void)('c1a');
      boton('Tramo de borde').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      await fixture.whenStable();

      const huecos = huecosDeBorde();
      expect(huecos.length).toBe(6);
      const sobre = huecos.find((h) => h.id === 'borde-sobre-1')!;
      expect(sobre.accion).toEqual({
        tipo: 'anadir-borde',
        borde: { codigo: 'C1A', sobre: { desde: 1, hasta: 2 }, segmentos: 3 }
      });
      // En horizontal también 2,74 m por rack: el .1 en P1 (x = 1) y el .i a 8,22 m, sin hueco.
      expect(sobre.previa.x).toBeCloseTo(1, 6);
      expect(sobre.previa.ancho).toBeCloseTo(8.22, 6);
      sobre.previaRacks.forEach((r, i) => {
        expect(r.x).toBeCloseTo(1 + i * 2.74, 6);
        expect(r.ancho).toBeCloseTo(2.74, 6);
      });
      expect(sobre.previaHueco).toBeNull();
    });

    it('donde ya hay un borde no se ofrece otro', async () => {
      fixture.componentRef.setInput('map', conBorde());
      await fixture.whenStable();
      boton('Tramo de borde').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      await fixture.whenStable();

      const ids = (lienzo()['huecos']() as { id: string }[]).map((h) => h.id);
      expect(ids.some((id) => id.startsWith('borde-sobreBloque'))).toBeFalse();
      expect(ids.filter((id) => id.startsWith('borde-bajoBloque')).length).toBe(2);
    });

    it('pulsar un borde lo deja editar: quitarlo o cambiarle los racks', async () => {
      fixture.componentRef.setInput('map', conBorde());
      await fixture.whenStable();

      svg.querySelector('rect.borde-pulsable')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await fixture.whenStable();
      expect(fixture.nativeElement.textContent).toContain('Editando: borde C1');
      // Se recorre siempre de su .i a su .1, y el hueco es del segmento 1.
      expect(fixture.nativeElement.textContent).toContain('Se recorre pC1.i → pC1.1');
      expect(fixture.nativeElement.textContent).toContain('incluye el hueco de 0.70 m');

      (lienzo()['editarBorde'] as unknown as (c: string, n: string, s: number) => void)('C1', 'C1', 4);
      boton('Quitar borde').click();
      expect(acciones).toEqual([
        { tipo: 'editar-borde', codigo: 'C1', nuevoCodigo: 'C1', segmentos: 4 },
        { tipo: 'quitar-borde', codigo: 'C1' }
      ]);
    });

    it('en modo geocerca el borde se pulsa para elegirlo, salvo si ya es de otra zona', async () => {
      const pulsados: string[] = [];
      fixture.componentInstance.bordePulsado.subscribe((c) => pulsados.push(c));
      fixture.componentRef.setInput('map', conBorde());
      fixture.componentRef.setInput('editable', false);
      fixture.componentRef.setInput('geocerca', { desde: null, hasta: null, seccion: 'C1' } satisfies GeocercaElegida);
      await fixture.whenStable();

      const borde = svg.querySelector('rect.borde-pulsable')!;
      expect(borde.classList).toContain('borde-pulsable--elegido');
      borde.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(pulsados).toEqual(['C1']);

      fixture.componentRef.setInput('geocerca', { desde: null, hasta: null, bordesBloqueados: ['C1'] } satisfies GeocercaElegida);
      await fixture.whenStable();
      svg.querySelector('rect.borde-pulsable')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(pulsados).toEqual(['C1']);
    });

    it('sin editar ni elegir zona, el borde es solo dibujo', async () => {
      fixture.componentRef.setInput('map', conBorde());
      fixture.componentRef.setInput('editable', false);
      await fixture.whenStable();
      expect(svg.querySelectorAll('rect.borde-pulsable').length).toBe(0);
    });
  });
});

describe('filaDeBorde (2026-12-02)', () => {
  it('C2: 5 racks de 2,74 m en 14,4 m dejan 0,7 m junto al .1, dentro del segmento 1', () => {
    const fila = filaDeBorde(5, 14.4)!;
    expect(fila.hueco).toBeCloseTo(0.7, 6);
    expect(fila.segmentos[0].desde).toBe(0);
    expect(fila.segmentos[0].hasta).toBeCloseTo(3.44, 6);
    expect(fila.racks[0].desde).toBeCloseTo(0.7, 6);
    fila.segmentos.slice(1).forEach((s) => expect(s.hasta - s.desde).toBeCloseTo(2.74, 6));
    // Alineados desde el .i: el último rack acaba justo en él.
    expect(fila.racks[4].hasta).toBeCloseTo(14.4, 6);
  });

  it('C1A y C1B: 3 racks miden 8,22 m, sin hueco', () => {
    const fila = filaDeBorde(3)!;
    expect(fila.largoTotal).toBeCloseTo(8.22, 6);
    expect(fila.hueco).toBe(0);
    expect(fila.segmentos[0]).toEqual(fila.racks[0]);
  });

  it('si los racks no caben en el largo total, no hay fila', () => {
    expect(filaDeBorde(3, 8)).toBeNull();
  });
});
