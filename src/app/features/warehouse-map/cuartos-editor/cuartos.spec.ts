import { PlanCuarto, WarehouseMap } from '../warehouse-map.models';
import { asignarBorde, bordesConCuarto, cuartoNuevo, quitarBordeDeCuartos, renombrarBordeEnCuartos } from './cuartos';

const COOLERS: PlanCuarto[] = [
  { nombre: 'Cooler 1', desde: 1, hasta: 14 },
  { nombre: 'Cooler 2', desde: 15, hasta: 33 }
];

describe('cuartos', () => {
  it('asignar un borde a mano lo deja en un solo cuarto, y null lo devuelve a automático', () => {
    const a = asignarBorde(COOLERS, 'c2', 'Cooler 1');
    expect(a[0].bordes).toEqual(['C2']);
    expect(a[1].bordes).toBeUndefined();

    const b = asignarBorde(a, 'C2', 'Cooler 2');
    expect(b[0].bordes).toBeUndefined();
    expect(b[1].bordes).toEqual(['C2']);

    const c = asignarBorde(b, 'C2', null);
    expect(c.every((x) => x.bordes === undefined)).toBeTrue();
  });

  it('renombrar o quitar un borde arrastra su asignación', () => {
    const conC2 = asignarBorde(COOLERS, 'C2', 'Cooler 2');

    expect(renombrarBordeEnCuartos(conC2, 'C2', 'C3')[1].bordes).toEqual(['C3']);
    expect(quitarBordeDeCuartos(conC2, 'C2')[1].bordes).toBeUndefined();
  });

  it('un cuarto nuevo toma el primer tramo seguido de pasillos libres', () => {
    const pasillos = Array.from({ length: 33 }, (_, i) => i + 1);

    expect(cuartoNuevo([], pasillos)).toEqual({ nombre: 'Cuarto 1', desde: 1, hasta: 33 });
    expect(cuartoNuevo([{ nombre: 'Cooler 1', desde: 1, hasta: 14 }], pasillos))
      .toEqual({ nombre: 'Cuarto 2', desde: 15, hasta: 33 });
    expect(cuartoNuevo([{ nombre: 'A', desde: 5, hasta: 33 }], pasillos)).toEqual({ nombre: 'Cuarto 2', desde: 1, hasta: 4 });
    expect(cuartoNuevo(COOLERS, pasillos)).toEqual({ nombre: 'Cuarto 3' });
  });

  it('los bordes del mapa salen con su cuarto y si es a mano', () => {
    const mapa = {
      Aisles: [
        { AisleId: 'P1', Number: 1, Room: 'Cooler 1' },
        { AisleId: 'C2', Number: null, Section: 'C2', Room: 'DRY' },
        { AisleId: 'C1A', Number: null, Section: 'C1A', Room: 'Cooler 1' }
      ]
    } as unknown as WarehouseMap;
    const cuartos = [...COOLERS, { nombre: 'DRY', bordes: ['C2'] }];

    expect(bordesConCuarto(mapa, cuartos)).toEqual([
      { codigo: 'C1A', cuarto: 'Cooler 1', manual: null },
      { codigo: 'C2', cuarto: 'DRY', manual: 'DRY' }
    ]);
  });
});
