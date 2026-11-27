import { PlanCuarto, WarehouseMap } from '../warehouse-map.models';

/**
 * Los cuartos del plano (2026-11-27): `Cooler 1`, `Cooler 2`… por rango de pasillos. El cuarto de un
 * tramo de borde sale de su posición, salvo que un cuarto lo nombre en `bordes` (asignación a mano).
 *
 * Aquí solo están las operaciones sobre la lista: el backend es quien decide el cuarto de cada
 * pasillo y estantería (`Room`) y quien valida.
 */

/** Un tramo de borde con su cuarto: el que le tocó (`Room` del mapa) y, si lo hay, el puesto a mano. */
export interface BordeConCuarto {
  codigo: string;
  /** El cuarto que tiene ahora, a mano o por su posición. Nulo si ninguno. */
  cuarto: string | null;
  /** El cuarto asignado a mano, o nulo si es automático. */
  manual: string | null;
}

const codigo = (c: string) => c.trim().toUpperCase();

/** Los bordes del mapa con su cuarto, para enseñarlos y asignarlos. */
export function bordesConCuarto(mapa: WarehouseMap | null, cuartos: readonly PlanCuarto[]): BordeConCuarto[] {
  if (mapa === null) return [];
  const aMano = new Map<string, string>();
  for (const c of cuartos) for (const b of c.bordes ?? []) aMano.set(codigo(b), c.nombre);

  return mapa.Aisles.filter((a) => !!a.Section)
    .map((a) => ({ codigo: a.Section!, cuarto: a.Room ?? null, manual: aMano.get(codigo(a.Section!)) ?? null }))
    .sort((a, b) => a.codigo.localeCompare(b.codigo));
}

/** Asigna un borde a un cuarto (o lo devuelve a automático con `null`): está como mucho en uno. */
export function asignarBorde(cuartos: readonly PlanCuarto[], borde: string, cuarto: string | null): PlanCuarto[] {
  const b = codigo(borde);
  return cuartos.map((c) => {
    const sin = (c.bordes ?? []).filter((x) => codigo(x) !== b);
    const con = c.nombre === cuarto ? [...sin, b] : sin;
    return conBordes(c, con);
  });
}

/** Un borde cambió de código: sus asignaciones a mano lo siguen. */
export function renombrarBordeEnCuartos(cuartos: readonly PlanCuarto[], viejo: string, nuevo: string): PlanCuarto[] {
  const v = codigo(viejo);
  return cuartos.map((c) => conBordes(c, (c.bordes ?? []).map((x) => (codigo(x) === v ? codigo(nuevo) : x))));
}

/** Se quitó un borde: deja de estar asignado a mano en ningún cuarto. */
export function quitarBordeDeCuartos(cuartos: readonly PlanCuarto[], borde: string): PlanCuarto[] {
  return asignarBorde(cuartos, borde, null);
}

/**
 * Un cuarto nuevo: con un nombre libre y, si quedan pasillos sin cuarto, el primer tramo seguido de
 * ellos. Sin pasillos libres sale sin rango (para asignarle bordes).
 */
export function cuartoNuevo(cuartos: readonly PlanCuarto[], pasillos: readonly number[]): PlanCuarto {
  const usados = new Set<number>();
  for (const c of cuartos)
    if (c.desde !== undefined && c.hasta !== undefined) for (let n = c.desde; n <= c.hasta; n++) usados.add(n);

  const libres = [...pasillos].sort((a, b) => a - b).filter((n) => !usados.has(n));
  const nombres = new Set(cuartos.map((c) => c.nombre.trim().toLowerCase()));
  let i = cuartos.length + 1;
  while (nombres.has(`cuarto ${i}`)) i++;

  if (libres.length === 0) return { nombre: `Cuarto ${i}` };

  // El primer tramo seguido de pasillos libres: hasta el siguiente que ya tiene cuarto.
  const desde = libres[0];
  const ordenados = [...pasillos].sort((a, b) => a - b);
  let hasta = desde;
  for (const n of ordenados.filter((n) => n > desde)) {
    if (usados.has(n)) break;
    hasta = n;
  }
  return { nombre: `Cuarto ${i}`, desde, hasta };
}

/** El cuarto sin `bordes` cuando queda vacío, para que la receta no arrastre listas vacías. */
function conBordes(c: PlanCuarto, bordes: string[]): PlanCuarto {
  const { bordes: _, ...resto } = c;
  return bordes.length > 0 ? { ...resto, bordes } : resto;
}
