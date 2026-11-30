import {
  avanceDe,
  haceCuanto,
  localizacionGrave,
  robotPerdido,
  robotsDe,
  RobotStatusData,
  RobotInventory,
  RobotProgress,
  textoDeAviso,
  textoDeEstado,
  textoDeFinDeZona,
  textoDeLocalizacion,
  textoDePausa,
  textoDeRechazo,
  ubicacionDe
} from './robot.models';

function progreso(cambios: Partial<RobotProgress>): RobotProgress {
  return {
    IdInventory: 'inv-1',
    TotalSides: 1664,
    CoveredSides: 220,
    Readings: 56943,
    LastReadAt: null,
    Closed: false,
    Consolidated: false,
    ...cambios
  };
}

describe('avanceDe', () => {
  it('con ruta, el avance son los tramos hechos sobre los de la misión', () => {
    // Un recorrido de 10 tramos en un plano de 1.664 caras: contra el plano parecería un 13 %.
    expect(avanceDe(progreso({ TramosDone: 5, TramosTotal: 10 }))).toBe(50);
  });

  it('sin ruta —no llegó el inicio— vuelve a las caras del plano', () => {
    expect(avanceDe(progreso({ TotalSides: 10, CoveredSides: 4 }))).toBe(40);
  });

  it('no pasa del 100 % ni divide entre cero', () => {
    expect(avanceDe(progreso({ TramosDone: 12, TramosTotal: 10 }))).toBe(100);
    expect(avanceDe(progreso({ TotalSides: 0 }))).toBe(0);
    expect(avanceDe(null)).toBe(0);
  });
});

describe('ubicacionDe', () => {
  const pose = { X: 44.31, Y: 46.51, Heading: -1.53, Zone: 'AISLE', Cooler: 2, Aisle: 20, Tramo: 'SUPERIOR', Segment: 18 };

  it('en un pasillo da la dirección, con el segmento como lo numera el robot', () => {
    expect(ubicacionDe(pose)).toBe('Pasillo 20 · tramo superior · segmento 18');
  });

  it('fuera de un pasillo da la zona', () => {
    // El primer latido real (2026-10-27): en el dock, con la dirección a null.
    expect(ubicacionDe({ ...pose, Zone: 'DOCK', Aisle: null, Tramo: null, Segment: null })).toBe('En el dock');
    expect(ubicacionDe({ ...pose, Zone: 'CORRIDOR', Aisle: null })).toBe('En el corredor');
  });

  it('sin pose no inventa nada', () => {
    expect(ubicacionDe(null)).toBe('Sin posición');
  });
});

describe('textos del latido', () => {
  it('traduce lo conocido y enseña tal cual lo que no', () => {
    expect(textoDeEstado('CHARGING')).toBe('Cargando');
    expect(textoDeEstado('ALGO_NUEVO')).toBe('ALGO_NUEVO');
    expect(textoDeEstado(null)).toBe('Desconocido');
    expect(textoDeAviso('BATTERY_LOW')).toBe('Batería baja');
    expect(textoDeAviso('OTRO')).toBe('OTRO');
  });

  it('traduce las alertas del vigía', () => {
    expect(textoDeAviso('POSE_LOST')).toBe('Robot perdido en el mapa');
    expect(textoDeAviso('POSE_OFFSET')).toBe('Posición desfasada en el mapa');
    expect(textoDeAviso('POSE_MONITOR_DOWN')).toBe('El vigía de posición no está mirando');
  });

  it('dice quién pausó la misión, y sin motivo es una pausa de siempre', () => {
    expect(textoDePausa('POSE_RECOVERY')).toBe('Reubicándose · se reanuda sola');
    expect(textoDePausa('POSE_LOST')).toBe('Perdido en el mapa');
    expect(textoDePausa('OPERATOR')).toBe('En pausa');
    expect(textoDePausa(null)).toBe('En pausa');
    expect(textoDePausa('ALGO_NUEVO')).toBe('En pausa (ALGO_NUEVO)');
  });

  it('el vigía en sospecha o dudoso no es grave; perdido o desfasado, sí', () => {
    expect(localizacionGrave('SUSPECT')).toBe(false);
    expect(localizacionGrave('AMBIGUOUS')).toBe(false);
    expect(localizacionGrave('LOST')).toBe(true);
    expect(localizacionGrave('OFFSET')).toBe(true);
    expect(textoDeLocalizacion('OK')).toBe('Bien ubicado');
    expect(textoDeLocalizacion('NUEVO')).toBe('NUEVO');
  });

  it('el robot está perdido con la pausa POSE_LOST o con su alerta, no con POSE_RECOVERY', () => {
    const data = (cambios: Partial<RobotStatusData>): RobotStatusData =>
      ({ Alerts: [], Mission: null, ...cambios }) as unknown as RobotStatusData;
    const mision = (PauseReason: string) =>
      ({ RunId: 'r', Type: 'INVENTORY', Tramo: null, TramosDone: 0, TramosTotal: 1, Status: 'PAUSED' as const, PauseReason });

    expect(robotPerdido(data({ Mission: mision('POSE_LOST') }))).toBe(true);
    expect(robotPerdido(data({ Alerts: ['POSE_OFFSET'] }))).toBe(true);
    expect(robotPerdido(data({ Mission: mision('POSE_RECOVERY') }))).toBe(false);
    expect(robotPerdido(data({ Mission: mision('OPERATOR') }))).toBe(false);
    expect(robotPerdido(null)).toBe(false);
  });

  it('dice cuánto hace en la unidad que se lee', () => {
    expect(haceCuanto(12.4)).toBe('hace 12 s');
    expect(haceCuanto(600)).toBe('hace 10 min');
    expect(haceCuanto(7200)).toBe('hace 2 h');
  });
});

describe('robotsDe', () => {
  it('junta los robots de todos los inventarios, uno por id, sin puertas', () => {
    const inv = (id: string, devices: RobotInventory['Devices']): RobotInventory =>
      ({ _id: id, Name: id, EndDate: null, Devices: devices });

    expect(
      robotsDe([
        inv('a', [
          { Type: 'Robot', Name: 'R1', IdDevice: 7, IdZone: 1, Zone: 'Z1' },
          { Type: 'Robot', Name: 'R1', IdDevice: 7, IdZone: 2, Zone: 'Z2' },
          { Type: 'Portal Inventario', Name: 'P', IdDevice: 9, IdZone: 1, Zone: 'Z1' }
        ]),
        inv('b', [{ Type: 'robot', Name: 'R2', IdDevice: 8, IdZone: 1, Zone: 'Z1' }])
      ])
    ).toEqual([
      { IdDevice: 7, Name: 'R1' },
      { IdDevice: 8, Name: 'R2' }
    ]);
  });
});

describe('textos de las órdenes', () => {
  it('cuenta en palabras por qué el robot rechazó una orden', () => {
    expect(textoDeRechazo('BATTERY_LOW')).toBe('Batería baja para salir');
    expect(textoDeRechazo('ESTOP')).toBe('Seta de emergencia pulsada');
    expect(textoDeRechazo('ROBOT_BUSY')).toBe('El robot ya tiene un recorrido en marcha');
    expect(textoDeRechazo('MISSING_POINTS')).toBe('Al robot le faltan puntos de algún pasillo');
    expect(textoDeRechazo('GEOFENCE_INVALID')).toBe('La geocerca no es válida para el robot');
    expect(textoDeRechazo('NO_RESPONSE')).toBe('El robot no contestó');
  });

  it('un motivo que no conocemos se enseña tal cual, y sin motivo, una raya', () => {
    expect(textoDeRechazo('ALGO_NUEVO')).toBe('ALGO_NUEVO');
    expect(textoDeRechazo(null)).toBe('—');
    expect(textoDeRechazo(undefined)).toBe('—');
  });

  it('cuenta cómo terminó una zona o por qué se detuvo la tanda', () => {
    expect(textoDeFinDeZona('COMPLETED')).toBe('Terminada');
    expect(textoDeFinDeZona('CANCELLED')).toBe('Cancelada');
    expect(textoDeFinDeZona('RTH')).toBe('Mandado volver al dock');
    expect(textoDeFinDeZona('REJECTED')).toBe('El robot rechazó la orden');
    expect(textoDeFinDeZona('OTRO')).toBe('OTRO');
    expect(textoDeFinDeZona(null)).toBe('—');
  });
});
