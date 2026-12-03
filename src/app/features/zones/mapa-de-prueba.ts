import { WarehouseMap, WarehouseShelvingUnit } from '../warehouse-map/warehouse-map.models';

/**
 * Un estante con sus dos caras, centrado donde se diga. La izquierda da al pasillo de su izquierda
 * (el de número menor, lado A) y la derecha al de su derecha (lado B), como en el expansor.
 */
function rack(
  id: string,
  x: number,
  y: number,
  izquierda: string | null,
  derecha: string | null,
  tramo: 'INFERIOR' | 'SUPERIOR' = 'INFERIOR'
): WarehouseShelvingUnit {
  return {
    RackId: id,
    Name: id,
    Length: 1.27,
    Levels: 4,
    Slots: 1,
    CenterX: x,
    CenterY: y,
    Faces: [
      { Side: 'left', X: x - 0.98, Y: y, AisleId: izquierda, GridSide: 'A', Tramo: tramo, Segment: 1 },
      { Side: 'right', X: x + 0.98, Y: y, AisleId: derecha, GridSide: 'B', Tramo: tramo, Segment: 1 }
    ]
  };
}

/**
 * Tres pasillos (x = 0, 3.56, 7.12) con anclas en y = 0 (.1), 8.25 (.I), 10.25 (.S) y 18.5 (.3);
 * la transversal queda entre .I y .S. Estanterías:
 * dos en el tramo inferior entre P1-P2 y P2-P3, una en el superior entre P1-P2 y una pegada por
 * fuera de P1.
 */
export function mapaDePrueba(zonas: WarehouseMap['Zones'] = []): WarehouseMap {
  const pasillo = (n: number, x: number) => ({
    AisleId: `P${n}`,
    Name: `P${n}`,
    Number: n,
    X: x,
    Y: 9.25,
    Length: 18.5,
    Width: 1.6,
    Rotation: 90,
    Anchors: [
      { Ordinal: 4, Code: '3', X: x, Y: 18.5 },
      { Ordinal: 1, Code: '1', X: x, Y: 0 },
      { Ordinal: 2, Code: 'I', X: x, Y: 8.25 },
      { Ordinal: 3, Code: 'S', X: x, Y: 10.25 }
    ]
  });

  return {
    MapId: 'map-1',
    Name: 'Prueba',
    CompanyId: 1,
    Version: 3,
    Unit: 'meter',
    Origin: { Description: 'esquina', X: 0, Y: 0 },
    Plane: { X: -4, Y: -2, Width: 16, Depth: 22 },
    Inventory: { X: -2, Y: 0, Width: 12, Depth: 18.5 },
    Aisles: [pasillo(2, 3.56), pasillo(1, 0), pasillo(3, 7.12)],
    ShelvingUnits: [
      rack('P1-P2-inf', 1.78, 0.635, 'P1', 'P2'),
      rack('P2-P3-inf', 5.34, 0.635, 'P2', 'P3'),
      rack('P1-P2-sup', 1.78, 17.0, 'P1', 'P2', 'SUPERIOR'),
      rack('fuera-P1', -1.78, 0.635, null, 'P1')
    ],
    Walls: [],
    ResolvedWith: { ShelvingWidth: 1.96, ShelvingSlotSpacing: 1.27, FaceOffset: 0.98, GridSize: 1 },
    Zones: zonas
  };
}

/**
 * El mismo plano con un **tramo de borde** `C1` encima de los `.3`, de P1 a P3 (2026-11-26): una
 * franja horizontal en y = 19.3, de 7,12 m entre `pC1.1` (x = 0) y `pC1.i` (x = 7,12), y dos racks
 * acostados de una cara, con la cara hacia abajo. Como pide el robot (2026-12-02): cara `B`, racks de
 * 2,74 m alineados desde el `.i` y un hueco de 1,64 m junto al `.1` que es del segmento 1.
 */
export function mapaConBorde(zonas: WarehouseMap['Zones'] = []): WarehouseMap {
  const mapa = mapaDePrueba(zonas);
  const yFranja = 18.5 + 0.8;
  const yCara = 18.5 + 1.6;
  const largo = 2.74;
  const xI = 7.12;
  const acostado = (s: number): WarehouseShelvingUnit => {
    const x = xI - (2 - s + 0.5) * largo;
    return {
      RackId: `C1-0${s}`,
      Name: `Borde C1 ${s}`,
      Length: largo,
      Levels: 4,
      Slots: 1,
      CenterX: x,
      CenterY: yCara + 0.49,
      Rotation: 90,
      Faces: [{ Side: 'left', X: x, Y: yCara, AisleId: 'C1', GridSide: 'B', Tramo: 'BORDE', Segment: s }]
    };
  };
  return {
    ...mapa,
    Aisles: [
      ...mapa.Aisles,
      {
        AisleId: 'C1',
        Name: 'Borde C1',
        Number: null,
        Section: 'C1',
        X: 3.56,
        Y: yFranja,
        Length: 7.12,
        Width: 1.6,
        Rotation: 0,
        Anchors: [
          { Ordinal: 1, Code: '1', X: 0, Y: yFranja },
          { Ordinal: 2, Code: 'I', X: 7.12, Y: yFranja }
        ]
      }
    ],
    ShelvingUnits: [...mapa.ShelvingUnits, acostado(1), acostado(2)]
  };
}
