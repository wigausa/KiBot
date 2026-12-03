import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { ApiFailure, apiFailure } from '../../core/http/api-error';
import { API_BASE_URL } from '../../core/http/api.config';
import { WarehouseMap } from '../warehouse-map/warehouse-map.models';
import {
  RobotPosition,
  BoxSearchResult,
  BoxSearchStatus,
  RobotBatchView,
  RobotInventory,
  RobotOccupancy,
  RobotProgress,
  RobotSearch,
  RobotSearchSummary,
  RobotInventoryBoxes,
  RobotInventoryZoneCount,
  RobotStatusView,
  RobotInventoryRun,
  RobotTrack,
  textoDeRechazo
} from './robot.models';

/** Un fallo de una orden al robot, con el motivo en código para quien tenga que decidir por él. */
export interface FalloDeOrden extends ApiFailure {
  /** `BATTERY_LOW`, `BATCH_RUNNING`, `GEOFENCE_INVALID`… Nulo si el fallo no trae motivo. */
  readonly reason: string | null;
}

/**
 * Lee el fallo de una orden. Las órdenes contestan <c>{ Reason, Detail, Message }</c> (409 si el
 * robot la rechaza, 400 si una zona no tiene geocerca válida): el motivo se enseña en palabras y el
 * detalle debajo, porque «Zona 4: .1–.S» dice qué arreglar. Sin motivo (502/504, la red), el
 * `Message` o lo que saque `apiFailure`.
 */
export function falloDeOrden(error: unknown): FalloDeOrden {
  const cuerpo = error instanceof HttpErrorResponse ? (error.error as unknown) : null;
  if (cuerpo !== null && typeof cuerpo === 'object' && !Array.isArray(cuerpo)) {
    const registro = cuerpo as Record<string, unknown>;
    const reason = typeof registro['Reason'] === 'string' && registro['Reason'] !== '' ? registro['Reason'] : null;
    const detail = typeof registro['Detail'] === 'string' && registro['Detail'].trim() !== '' ? registro['Detail'] : null;
    const mensaje = typeof registro['Message'] === 'string' && registro['Message'].trim() !== '' ? registro['Message'] : null;

    if (reason !== null) return { reason, message: textoDeRechazo(reason), details: detail ? [detail] : [] };
    if (mensaje !== null) return { reason: null, message: mensaje, details: detail ? [detail] : [] };
  }
  return { reason: null, ...apiFailure(error) };
}

/**
 * Los caminos del robot que usan las pantallas de Control y Buscar (B12).
 *
 * <p>Promesas y sin `catchError`, como `WarehouseMapService`: el fallo sube tal cual y lo cuenta el
 * store, que es quien sabe qué enseñar.</p>
 */
@Injectable({ providedIn: 'root' })
export class RobotApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = inject(API_BASE_URL);

  /**
   * Los inventarios a los que tiene acceso quien mira, abiertos y cerrados: Buscar y la repetición
   * del recorrido también sirven con uno cerrado. Quien solo quiere los abiertos filtra por `EndDate`.
   */
  inventarios(): Promise<RobotInventory[]> {
    return firstValueFrom(
      this.http.get<RobotInventory[]>(`${this.baseUrl}/GetInventories`, { params: { includeClosed: true } })
    );
  }

  /** La tanda en marcha del robot, o la última. `null` si nunca tuvo ninguna (el backend responde 404). */
  async tanda(idInventory: string, idDevice: number): Promise<RobotBatchView | null> {
    try {
      return await firstValueFrom(this.http.get<RobotBatchView>(this.rutaDeTanda(idInventory, idDevice)));
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 404) return null;
      throw error;
    }
  }

  /**
   * Empieza una tanda: las zonas en el orden en que se recorren. La nube manda el `START` de la
   * primera y encadena las demás sola. Un rechazo del robot llega como 409 (ver `falloDeOrden`).
   */
  iniciarTanda(idInventory: string, idDevice: number, zones: readonly number[]): Promise<RobotBatchView> {
    return firstValueFrom(
      this.http.post<RobotBatchView>(this.rutaDeTanda(idInventory, idDevice), { Zones: [...zones] })
    );
  }

  /** Pausa la zona en curso. De la pausa se sale reanudando, cancelando o volviendo al dock. */
  pausar(idInventory: string, idDevice: number): Promise<RobotBatchView> {
    return this.orden(idInventory, idDevice, 'pause');
  }

  /** Sigue la zona pausada donde se quedó (RESUME). Si no está en pausa, el robot contesta NOT_PAUSED. */
  reanudar(idInventory: string, idDevice: number): Promise<RobotBatchView> {
    return this.orden(idInventory, idDevice, 'resume');
  }

  /** Cancela la zona en curso y con ella la tanda: el robot se queda donde está y no se encadena la siguiente. */
  cancelar(idInventory: string, idDevice: number): Promise<RobotBatchView> {
    return this.orden(idInventory, idDevice, 'cancel');
  }

  /** Lo manda al dock (RTH). También detiene la tanda. */
  volverAlDock(idInventory: string, idDevice: number): Promise<RobotBatchView> {
    return this.orden(idInventory, idDevice, 'rth');
  }

  /** El avance del inventario o, con `zona`, el de esa zona: su último recorrido y solo sus caras. */
  progreso(idInventory: string, zona: number | null = null): Promise<RobotProgress> {
    const params: Record<string, string> = zona === null ? {} : { zone: String(zona) };
    return firstValueFrom(
      this.http.get<RobotProgress>(`${this.baseUrl}/inventory/${idInventory}/robot/progress`, { params })
    );
  }

  /** La ocupación del inventario: lo calculado del último recorrido y cada cara con su zona. */
  ocupacion(idInventory: string): Promise<RobotOccupancy> {
    return firstValueFrom(
      this.http.get<RobotOccupancy>(`${this.baseUrl}/inventory/${idInventory}/robot/occupancy`)
    );
  }

  /** Si ya se puede buscar una caja en el inventario. */
  estadoDeBusqueda(idInventory: string): Promise<BoxSearchStatus> {
    return firstValueFrom(
      this.http.get<BoxSearchStatus>(`${this.baseUrl}/inventory/${idInventory}/robot/box-search`)
    );
  }

  /** Busca una caja por su USDA o su EPC; con `zona`, solo dónde quedó dentro de esa zona. Con el recorrido sin terminar, el backend responde 409. */
  buscarCaja(idInventory: string, codigo: string, zona: number | null = null): Promise<BoxSearchResult> {
    const params: Record<string, string> = zona === null ? {} : { zone: String(zona) };
    return firstValueFrom(
      this.http.get<BoxSearchResult>(
        `${this.baseUrl}/inventory/${idInventory}/robot/box/${encodeURIComponent(codigo.trim())}`,
        { params }
      )
    );
  }

  /** El plano que congeló el inventario, para señalar en él dónde está la caja. */
  mapa(mapId: string, version: number): Promise<WarehouseMap> {
    return firstValueFrom(
      this.http.get<WarehouseMap>(`${this.baseUrl}/warehouseMap/${mapId}/version/${version}`)
    );
  }

  /** El último latido de cada robot. Los que nunca latieron no vienen. */
  estados(idDevices: readonly number[]): Promise<RobotStatusView[]> {
    return firstValueFrom(
      this.http.get<RobotStatusView[]>(`${this.baseUrl}/robot/status`, {
        params: { devices: idDevices.join(',') }
      })
    );
  }

  /** El último latido de un robot con sus cambios recientes, o `null` si nunca latió (404). */
  async estado(idDevice: number): Promise<RobotStatusView | null> {
    try {
      return await firstValueFrom(
        this.http.get<RobotStatusView>(`${this.baseUrl}/robot/${idDevice}/status`)
      );
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 404) return null;
      throw error;
    }
  }

  /**
   * Manda al robot a buscar unas cajas (USDA o EPC) en una zona de un plano, sin inventario. El
   * rechazo (409/400) trae `{ Reason, Detail, Search }`: se lee con `falloDeOrden`.
   */
  iniciarBusqueda(idDevice: number, mapId: string, zona: number, codigos: readonly string[]): Promise<RobotSearch> {
    return firstValueFrom(
      this.http.post<RobotSearch>(`${this.baseUrl}/robot/${idDevice}/search`, {
        MapId: mapId,
        Zone: zona,
        Codes: codigos
      })
    );
  }

  /** Dónde está el robot ahora en el plano del inventario, por su último latido. Null si no hay. */
  async posicion(idInventory: string, idDevice: number): Promise<RobotPosition | null> {
    try {
      return await firstValueFrom(
        this.http.get<RobotPosition>(`${this.baseUrl}/inventory/${idInventory}/robot/${idDevice}/position`)
      );
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 404) return null;
      throw error;
    }
  }

  /** Cómo va una búsqueda: avance por tramos, lo encontrado (en vivo mientras corre) y lo que falta. */
  busqueda(searchId: string): Promise<RobotSearch> {
    return firstValueFrom(this.http.get<RobotSearch>(`${this.baseUrl}/robot/search/${searchId}`));
  }

  /** Lecturas del inventario: las cajas de esas zonas (`'none'` = las sin zona), con dónde quedaron. */
  cajasDelInventario(idInventory: string, zonas: readonly (number | 'none')[]): Promise<RobotInventoryBoxes> {
    return firstValueFrom(
      this.http.get<RobotInventoryBoxes>(`${this.baseUrl}/inventory/${idInventory}/robot/boxes`, {
        params: { zones: zonas.join(',') }
      })
    );
  }

  /** Cuántas cajas tiene cada zona del inventario (para elegir qué consultar). */
  zonasConCajas(idInventory: string): Promise<RobotInventoryZoneCount[]> {
    return firstValueFrom(
      this.http.get<RobotInventoryZoneCount[]>(`${this.baseUrl}/inventory/${idInventory}/robot/boxes/zones`)
    );
  }

  /** El historial de búsquedas de la compañía, la más reciente primero. */
  historialDeBusquedas(companyId: number, take = 30): Promise<RobotSearchSummary[]> {
    return firstValueFrom(
      this.http.get<RobotSearchSummary[]>(`${this.baseUrl}/robot/searches`, {
        params: { companyId: String(companyId), take: String(take) }
      })
    );
  }

  /** Por dónde va (o fue) el robot en una búsqueda, en el plano de la búsqueda. */
  recorridoDeBusqueda(searchId: string, since?: string | null): Promise<RobotTrack> {
    const params: Record<string, string> = since ? { since } : {};
    return firstValueFrom(this.http.get<RobotTrack>(`${this.baseUrl}/robot/search/${searchId}/track`, { params }));
  }

  /** Pausar, Reanudar, Cancelar o Volver al dock de una búsqueda. */
  ordenDeBusqueda(searchId: string, accion: 'pause' | 'resume' | 'cancel' | 'rth'): Promise<RobotSearch> {
    return firstValueFrom(this.http.post<RobotSearch>(`${this.baseUrl}/robot/search/${searchId}/${accion}`, {}));
  }

  /** Los recorridos del inventario, abierto o cerrado: el abierto primero y luego del más reciente al más antiguo. */
  recorridosDelInventario(idInventory: string): Promise<RobotInventoryRun[]> {
    return firstValueFrom(this.http.get<RobotInventoryRun[]>(`${this.baseUrl}/inventory/${idInventory}/robot/runs`));
  }

  /**
   * Por dónde va (o fue) el robot en el plano del inventario. Sin `runId`, el recorrido abierto o el
   * último; con `since` (ISO), solo los puntos posteriores, para ir sumando en vivo.
   */
  recorrido(idInventory: string, idDevice: number, runId?: string | null, since?: string | null): Promise<RobotTrack> {
    const params: Record<string, string> = {};
    if (runId) params['runId'] = runId;
    if (since) params['since'] = since;
    return firstValueFrom(
      this.http.get<RobotTrack>(`${this.baseUrl}/inventory/${idInventory}/robot/${idDevice}/track`, { params })
    );
  }

  private orden(idInventory: string, idDevice: number, accion: 'pause' | 'resume' | 'cancel' | 'rth'): Promise<RobotBatchView> {
    return firstValueFrom(
      this.http.post<RobotBatchView>(`${this.baseUrl}/inventory/${idInventory}/robot/${idDevice}/${accion}`, {})
    );
  }

  private rutaDeTanda(idInventory: string, idDevice: number): string {
    return `${this.baseUrl}/inventory/${idInventory}/robot/${idDevice}/batch`;
  }
}
