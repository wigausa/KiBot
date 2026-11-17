import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { API_BASE_URL } from '../../core/http/api.config';
import { WarehouseMap } from '../warehouse-map/warehouse-map.models';
import {
  ExternalZoneConfig,
  ExternalZoneDraft,
  ManualZone,
  ManualZoneDraft,
  DuplicateMapRequest,
  MapSaveResult,
  MapSummary,
  MapVersionInfo,
  ZonaEnUso,
  ZoneOption
} from './zones.models';

/**
 * Los caminos de zonas y geocercas. Todos existen ya en WiscanAPIs —son los que usa Witag—: KiBot
 * no añade backend, solo la pantalla.
 *
 * <p>Promesas y sin `catchError`, como el resto: el fallo sube tal cual y lo cuenta el store.</p>
 */
@Injectable({ providedIn: 'root' })
export class ZonesApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = inject(API_BASE_URL);

  // --- zonas manuales ---------------------------------------------------------------------------

  manuales(): Promise<ManualZone[]> {
    return firstValueFrom(this.http.get<ManualZone[]>(`${this.baseUrl}/InventoryZone/Manual`));
  }

  crearManual(zona: ManualZoneDraft): Promise<unknown> {
    return firstValueFrom(this.http.post(`${this.baseUrl}/InventoryZone/Manual`, zona));
  }

  editarManual(id: number, zona: ManualZoneDraft): Promise<unknown> {
    return firstValueFrom(this.http.put(`${this.baseUrl}/InventoryZone/Manual`, { ID: id, ...zona }));
  }

  /** Si algún inventario usa la zona. Se pregunta antes de borrarla. */
  validarBorrado(id: number): Promise<unknown> {
    return firstValueFrom(this.http.get(`${this.baseUrl}/InventoryZone/Manual/${id}/validate`));
  }

  borrarManual(id: number): Promise<unknown> {
    return firstValueFrom(this.http.delete(`${this.baseUrl}/InventoryZone/Manual/${id}`));
  }

  // --- zona externa -----------------------------------------------------------------------------

  externas(): Promise<ExternalZoneConfig[]> {
    return firstValueFrom(this.http.get<ExternalZoneConfig[]>(`${this.baseUrl}/InventoryZone/External`));
  }

  crearExterna(config: ExternalZoneDraft): Promise<unknown> {
    return firstValueFrom(this.http.post(`${this.baseUrl}/InventoryZone/External`, config));
  }

  editarExterna(id: number, config: ExternalZoneDraft): Promise<unknown> {
    return firstValueFrom(this.http.put(`${this.baseUrl}/InventoryZone/External`, { IdZone: id, ...config }));
  }

  borrarExterna(id: number): Promise<unknown> {
    return firstValueFrom(this.http.delete(`${this.baseUrl}/InventoryZone/External/${id}`));
  }

  // --- lo que sirve para elegir -----------------------------------------------------------------

  /** Las zonas que la compañía puede usar: las externas si tiene API, si no las manuales. */
  zonasDeCompania(companyId: number): Promise<ZoneOption[]> {
    return firstValueFrom(this.http.get<ZoneOption[]>(`${this.baseUrl}/InventoryZone/ByCompany/${companyId}`));
  }

  /** Los planos de la compañía. Sin los archivados, salvo `incluirArchivados`. */
  planosDeCompania(companyId: number, incluirArchivados = false): Promise<MapSummary[]> {
    const params: Record<string, string> = incluirArchivados ? { includeArchived: 'true' } : {};
    return firstValueFrom(this.http.get<MapSummary[]>(`${this.baseUrl}/warehouseMap/company/${companyId}`, { params }));
  }

  /** Duplica un plano: con o sin geocercas, y con el dibujo editado si va `Plan`. */
  duplicar(mapId: string, pedido: DuplicateMapRequest): Promise<MapSaveResult> {
    return firstValueFrom(this.http.post<MapSaveResult>(`${this.baseUrl}/warehouseMap/${mapId}/duplicate`, pedido));
  }

  archivar(mapId: string): Promise<unknown> {
    return firstValueFrom(this.http.post(`${this.baseUrl}/warehouseMap/${mapId}/archive`, {}));
  }

  desarchivar(mapId: string): Promise<unknown> {
    return firstValueFrom(this.http.post(`${this.baseUrl}/warehouseMap/${mapId}/unarchive`, {}));
  }

  /** El historial: quién y cuándo, qué cambió y qué inventarios usan cada versión. */
  versiones(mapId: string): Promise<MapVersionInfo[]> {
    return firstValueFrom(this.http.get<MapVersionInfo[]>(`${this.baseUrl}/warehouseMap/${mapId}/versions`));
  }

  /** Restaura las geocercas de esa versión como una versión nueva. El dibujo no cambia. */
  restaurar(mapId: string, version: number): Promise<MapSaveResult> {
    return firstValueFrom(this.http.post<MapSaveResult>(`${this.baseUrl}/warehouseMap/${mapId}/version/${version}/restore`, {}));
  }

  /** La receta del plano (la vigente sin `version`), para duplicarlo editando el dibujo. */
  receta<T>(mapId: string, version?: number): Promise<T> {
    const params: Record<string, string> = version ? { version: String(version) } : {};
    return firstValueFrom(this.http.get<T>(`${this.baseUrl}/warehouseMap/${mapId}/plan`, { params }));
  }

  /**
   * La versión vigente del plano, <b>entera</b>: con muros, puertas y todo lo que KiBot no tipa.
   * Hace falta así porque guardar una geocerca es guardar una versión nueva del plano completo, y
   * lo que no se devuelva se perdería.
   */
  planoVigente(mapId: string): Promise<WarehouseMap> {
    return firstValueFrom(this.http.get<WarehouseMap>(`${this.baseUrl}/warehouseMap/${mapId}`));
  }

  /**
   * Las zonas del plano que algún inventario (abierto o cerrado) ya usó, con sus nombres. Su
   * geocerca está fija: el backend da 409 si una versión nueva la mueve o la quita.
   */
  zonasEnUso(mapId: string): Promise<ZonaEnUso[]> {
    return firstValueFrom(this.http.get<ZonaEnUso[]>(`${this.baseUrl}/warehouseMap/${mapId}/zonesInUse`));
  }

  /**
   * Guarda una versión nueva del plano. Las versiones no se sobrescriben nunca; el backend da 409
   * si la nueva pierde una zona que tenía la anterior.
   */
  guardarVersion(mapa: WarehouseMap): Promise<MapSaveResult> {
    return firstValueFrom(
      this.http.post<MapSaveResult>(`${this.baseUrl}/warehouseMap/${mapa.MapId}/version`, mapa)
    );
  }
}
