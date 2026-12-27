/**
 * ============================================================================
 * KARAOKE SAAS - MOTOR DE BASE DE DATOS EN GOOGLE SHEETS (GOOGLE APPS SCRIPT)
 * ============================================================================
 * Hoja vinculada: Karaoke_SaaS_DB
 * ID de la Hoja:  1vP53et5Mcjy3uKFTx2xIehHFeIhx2FO1HksfcftRmI0
 *
 * INSTRUCCIONES RÁPIDAS:
 * 1. Abre tu hoja "Karaoke_SaaS_DB" en Google Sheets.
 * 2. Ve a: Extensiones > Apps Script.
 * 3. Borra cualquier código existente, pega TODO este archivo y guarda (Ctrl+S).
 * 4. Con la función "instalarYMigrarTodo" seleccionada arriba, haz clic en "▶ Ejecutar"
 *    (acepta los permisos de tu cuenta Google la primera vez).
 *    -> Esto creará las 5 pestañas y migrará automáticamente los 709 registros desde Supabase.
 * 5. Haz clic arriba a la derecha en: Implementar > Nueva implementación
 *    - Tipo: "Aplicación web"
 *    - Ejecutar como: "Yo" (tu cuenta)
 *    - Quién tiene acceso: "Cualquier persona" (IMPORTANTE para que la TV y celulares conecten)
 * 6. Copia la URL de la Aplicación Web (termina en /exec) y pégala en el Panel Admin
 *    o en tu variable NEXT_PUBLIC_GOOGLE_SCRIPT_URL.
 * ============================================================================
 */

const SPREADSHEET_ID = '1vP53et5Mcjy3uKFTx2xIehHFeIhx2FO1HksfcftRmI0';

// Configuración de solo lectura de Supabase para migración automática 1-clic
const SUPABASE_MIGRATION_URL = 'https://kxspgbrirenhjyaptciu.supabase.co';
const SUPABASE_MIGRATION_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt4c3BnYnJpcmVuaGp5YXB0Y2l1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMxMTE4MjksImV4cCI6MjA5ODY4NzgyOX0.-wXRm2vyG3Q_2sAAw6PQ1mBvNHpAtHjiwvtaDIWaNjE';

const TABLE_SCHEMAS = {
  usuarios: {
    columns: ['id', 'usuario', 'password', 'rol', 'dias_asignados', 'tarifa_diaria', 'fecha_activacion'],
    numberCols: ['dias_asignados', 'tarifa_diaria'],
    nullableCols: ['fecha_activacion'],
    dateCols: ['fecha_activacion']
  },
  salas: {
    columns: ['id', 'codigo_sala', 'creado_en', 'cliente_id'],
    numberCols: [],
    nullableCols: ['cliente_id'],
    dateCols: ['creado_en']
  },
  lista_reproduccion: {
    columns: ['id', 'sala_id', 'youtube_url', 'titulo', 'posicion', 'estado', 'puntuacion', 'creado_en', 'cantante'],
    numberCols: ['posicion', 'puntuacion'],
    nullableCols: ['puntuacion', 'posicion'],
    dateCols: ['creado_en']
  },
  historial_canciones: {
    columns: ['id', 'cliente_id', 'youtube_url', 'titulo', 'fecha', 'cantante'],
    numberCols: [],
    nullableCols: [],
    dateCols: ['fecha']
  },
  log_ingresos: {
    columns: ['id', 'usuario', 'evento', 'fecha'],
    numberCols: [],
    nullableCols: [],
    dateCols: ['fecha']
  }
};

/**
 * 1. FUNCIÓN PRINCIPAL DE INSTALACIÓN Y MIGRACIÓN (EJECUTAR UNA VEZ EN EL EDITOR)
 * Crea las 5 pestañas con formato seguro y copia todos los registros actuales de Supabase.
 */
function instalarYMigrarTodo() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = obtenerSpreadsheet_();
    asegurarTodasLasTablas_(ss);

    const resumen = {};
    const tableNames = Object.keys(TABLE_SCHEMAS);

    for (let i = 0; i < tableNames.length; i++) {
      const table = tableNames[i];
      const rows = descargarTablaSupabase_(table);
      escribirTablaCompleta_(ss, table, rows);
      resumen[table] = rows.length;
      Logger.log('✅ Tabla migrada: ' + table + ' (' + rows.length + ' registros)');
    }

    limpiarHojaPorDefectoVacia_(ss);
    SpreadsheetApp.flush();

    Logger.log('🎉 MIGRACIÓN COMPLETADA CON ÉXITO: ' + JSON.stringify(resumen));
    return resumen;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Crea únicamente las 5 pestañas y encabezados (sin sobrescribir datos existentes).
 */
function inicializarSoloEstructura() {
  const ss = obtenerSpreadsheet_();
  asegurarTodasLasTablas_(ss);
  limpiarHojaPorDefectoVacia_(ss);
  SpreadsheetApp.flush();
  return { ok: true, tables: Object.keys(TABLE_SCHEMAS) };
}

/**
 * Endpoint HTTP GET: Verificación de salud y consultas rápidas.
 */
function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    if (params.action === 'select' && params.payload) {
      const req = JSON.parse(params.payload);
      return respuestaJson_(ejecutarSelect_(req));
    }

    const ss = obtenerSpreadsheet_();
    asegurarTodasLasTablas_(ss);
    const counts = obtenerConteoTablas_(ss);

    return respuestaJson_({
      ok: true,
      service: 'Karaoke_SaaS_DB Google Apps Script Engine',
      spreadsheetId: ss.getId(),
      spreadsheetName: ss.getName(),
      tables: counts,
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    return respuestaJson_({
      ok: false,
      data: null,
      error: { message: String(err && err.message ? err.message : err) }
    });
  }
}

/**
 * Endpoint HTTP POST: Motor CRUD completo compatible con el cliente de Next.js.
 */
function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return respuestaJson_({ data: null, error: { message: 'Cuerpo POST vacío' } });
    }

    const body = JSON.parse(e.postData.contents);
    const configuredSecret = PropertiesService.getScriptProperties().getProperty('API_SECRET_TOKEN');
    if (configuredSecret && body.secret !== configuredSecret) {
      return respuestaJson_({ data: null, error: { message: 'Token de seguridad inválido' } });
    }

    const action = body.action;

    if (action === 'ping') {
      const ss = obtenerSpreadsheet_();
      asegurarTodasLasTablas_(ss);
      return respuestaJson_({
        ok: true,
        data: {
          spreadsheetId: ss.getId(),
          spreadsheetName: ss.getName(),
          tables: obtenerConteoTablas_(ss)
        },
        error: null
      });
    }

    if (action === 'select') {
      return respuestaJson_(ejecutarSelect_(body));
    }

    // Todas las operaciones de escritura usan LockService para soportar múltiples invitados simultáneos
    const lock = LockService.getScriptLock();
    lock.waitLock(25000);
    try {
      if (action === 'insert') {
        return respuestaJson_(ejecutarInsert_(body));
      }
      if (action === 'update') {
        return respuestaJson_(ejecutarUpdate_(body));
      }
      if (action === 'delete') {
        return respuestaJson_(ejecutarDelete_(body));
      }
      if (action === 'migrate_from_supabase') {
        const counts = instalarYMigrarSinLock_();
        return respuestaJson_({ data: counts, error: null });
      }
      if (action === 'bulk_import') {
        return respuestaJson_(ejecutarBulkImport_(body));
      }

      return respuestaJson_({ data: null, error: { message: 'Acción no soportada: ' + action } });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return respuestaJson_({
      data: null,
      error: { message: String(err && err.message ? err.message : err) }
    });
  }
}

/* ============================================================================
 * OPERACIONES CRUD INTERNAS
 * ============================================================================ */

function ejecutarSelect_(body) {
  const table = body.table;
  const schema = TABLE_SCHEMAS[table];
  if (!schema) {
    return { data: null, error: { message: 'Tabla desconocida: ' + table } };
  }

  const ss = obtenerSpreadsheet_();
  const sheet = asegurarTabla_(ss, table);
  let records = leerRegistrosTabla_(sheet, schema);

  // 1. Filtros (.eq, .neq, .in)
  const filters = Array.isArray(body.filters) ? body.filters : [];
  if (filters.length > 0) {
    records = records.filter(function(item) {
      return cumpleFiltros_(item.record, filters);
    });
  }

  // 2. Ordenamiento (.order)
  if (body.order && body.order.column) {
    const col = body.order.column;
    const asc = body.order.ascending !== false;
    const isDateCol = schema.dateCols.indexOf(col) !== -1;
    const isNumCol = schema.numberCols.indexOf(col) !== -1;

    // Caso especial: en historial_canciones el frontend ordena por 'id' descendente esperando ver las más recientes primero.
    // Como 'id' es UUIDv4, usamos 'fecha' o el orden cronológico de fila en la hoja para mostrar las más recientes arriba.
    if (table === 'historial_canciones' && col === 'id') {
      records.sort(function(a, b) {
        const ta = parseTimestampSeguro_(a.record.fecha);
        const tb = parseTimestampSeguro_(b.record.fecha);
        if (ta !== null && tb !== null && ta !== tb) {
          return asc ? (ta - tb) : (tb - ta);
        }
        return asc ? (a.rowIndex - b.rowIndex) : (b.rowIndex - a.rowIndex);
      });
    } else {
      records.sort(function(a, b) {
        const va = a.record[col];
        const vb = b.record[col];
        const cmp = compararValores_(va, vb, isDateCol, isNumCol);
        return asc ? cmp : -cmp;
      });
    }
  }

  // 3. Límite (.limit)
  if (typeof body.limit === 'number' && body.limit >= 0) {
    records = records.slice(0, body.limit);
  }

  // 4. Proyección de columnas (.select('usuario, rol') o '*')
  const projected = proyectarColumnas_(
    records.map(function(item) { return item.record; }),
    body.columns,
    schema
  );

  // 5. Modo .single()
  if (body.single) {
    if (projected.length === 0) {
      return {
        data: null,
        error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' }
      };
    }
    return { data: projected[0], error: null };
  }

  return { data: projected, error: null };
}

function ejecutarInsert_(body) {
  const table = body.table;
  const schema = TABLE_SCHEMAS[table];
  if (!schema) {
    return { data: null, error: { message: 'Tabla desconocida: ' + table } };
  }

  const inputRows = Array.isArray(body.rows) ? body.rows : (body.rows ? [body.rows] : []);
  if (inputRows.length === 0) {
    return { data: [], error: null };
  }

  const ss = obtenerSpreadsheet_();
  const sheet = asegurarTabla_(ss, table);
  const existing = leerRegistrosTabla_(sheet, schema);

  let nextPosicion = 1;
  if (table === 'lista_reproduccion') {
    for (let i = 0; i < existing.length; i++) {
      const pos = Number(existing[i].record.posicion);
      if (!isNaN(pos) && pos >= nextPosicion) {
        nextPosicion = pos + 1;
      }
    }
  }

  const nowIso = new Date().toISOString();
  const insertedRecords = [];
  const matrix = [];

  for (let i = 0; i < inputRows.length; i++) {
    const raw = inputRows[i] || {};
    const normalized = aplicarDefaultsInsert_(table, raw, nowIso, nextPosicion);
    if (table === 'lista_reproduccion' && (raw.posicion === undefined || raw.posicion === null)) {
      nextPosicion++;
    }
    insertedRecords.push(normalized);
    matrix.push(objetoAFilaSheet_(normalized, schema));
  }

  const startRow = Math.max(2, sheet.getLastRow() + 1);
  aplicarFormatoTextoColumnas_(sheet, schema, startRow, matrix.length);
  sheet.getRange(startRow, 1, matrix.length, schema.columns.length).setValues(matrix);
  SpreadsheetApp.flush();

  const projected = proyectarColumnas_(insertedRecords, body.columns || '*', schema);
  if (body.single) {
    return { data: projected[0] || null, error: null };
  }
  return { data: projected, error: null };
}

function ejecutarUpdate_(body) {
  const table = body.table;
  const schema = TABLE_SCHEMAS[table];
  if (!schema) {
    return { data: null, error: { message: 'Tabla desconocida: ' + table } };
  }

  const patch = body.values || {};
  const filters = Array.isArray(body.filters) ? body.filters : [];
  if (filters.length === 0) {
    return { data: null, error: { message: 'Update requiere al menos un filtro por seguridad' } };
  }

  const ss = obtenerSpreadsheet_();
  const sheet = asegurarTabla_(ss, table);
  const items = leerRegistrosTabla_(sheet, schema);
  const updated = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (cumpleFiltros_(item.record, filters)) {
      const merged = {};
      for (let c = 0; c < schema.columns.length; c++) {
        const colName = schema.columns[c];
        merged[colName] = Object.prototype.hasOwnProperty.call(patch, colName)
          ? normalizarValorColumna_(patch[colName], colName, schema)
          : item.record[colName];
      }
      const rowValues = objetoAFilaSheet_(merged, schema);
      aplicarFormatoTextoColumnas_(sheet, schema, item.rowIndex, 1);
      sheet.getRange(item.rowIndex, 1, 1, schema.columns.length).setValues([rowValues]);
      updated.push(merged);
    }
  }

  if (updated.length > 0) {
    SpreadsheetApp.flush();
  }

  const projected = proyectarColumnas_(updated, body.columns || '*', schema);
  if (body.single) {
    return { data: projected[0] || null, error: projected.length === 0 ? { message: 'No rows updated' } : null };
  }
  return { data: projected, error: null };
}

function ejecutarDelete_(body) {
  const table = body.table;
  const schema = TABLE_SCHEMAS[table];
  if (!schema) {
    return { data: null, error: { message: 'Tabla desconocida: ' + table } };
  }

  const filters = Array.isArray(body.filters) ? body.filters : [];
  if (filters.length === 0 && !body.allowAll) {
    return { data: null, error: { message: 'Delete requiere filtros por seguridad' } };
  }

  const ss = obtenerSpreadsheet_();
  const deleted = eliminarFilasConFiltro_(ss, table, filters);

  // Integridad referencial (ON DELETE CASCADE idéntico a PostgreSQL/Supabase)
  if (table === 'usuarios' && deleted.length > 0) {
    const deletedUserIds = deleted.map(function(u) { return String(u.id); });
    const deletedSalas = eliminarFilasConFiltro_(ss, 'salas', [
      { op: 'in', column: 'cliente_id', value: deletedUserIds }
    ]);
    if (deletedSalas.length > 0) {
      const deletedSalaIds = deletedSalas.map(function(s) { return String(s.id); });
      eliminarFilasConFiltro_(ss, 'lista_reproduccion', [
        { op: 'in', column: 'sala_id', value: deletedSalaIds }
      ]);
    }
    eliminarFilasConFiltro_(ss, 'historial_canciones', [
      { op: 'in', column: 'cliente_id', value: deletedUserIds }
    ]);
  } else if (table === 'salas' && deleted.length > 0) {
    const deletedSalaIds = deleted.map(function(s) { return String(s.id); });
    eliminarFilasConFiltro_(ss, 'lista_reproduccion', [
      { op: 'in', column: 'sala_id', value: deletedSalaIds }
    ]);
  }

  SpreadsheetApp.flush();
  return { data: deleted, error: null };
}

function ejecutarBulkImport_(body) {
  const tablesData = body.tablesData || {};
  const ss = obtenerSpreadsheet_();
  asegurarTodasLasTablas_(ss);
  const counts = {};
  const names = Object.keys(TABLE_SCHEMAS);

  for (let i = 0; i < names.length; i++) {
    const t = names[i];
    if (Array.isArray(tablesData[t])) {
      escribirTablaCompleta_(ss, t, tablesData[t]);
      counts[t] = tablesData[t].length;
    }
  }
  limpiarHojaPorDefectoVacia_(ss);
  SpreadsheetApp.flush();
  return { data: counts, error: null };
}

function instalarYMigrarSinLock_() {
  const ss = obtenerSpreadsheet_();
  asegurarTodasLasTablas_(ss);
  const resumen = {};
  const tableNames = Object.keys(TABLE_SCHEMAS);
  for (let i = 0; i < tableNames.length; i++) {
    const table = tableNames[i];
    const rows = descargarTablaSupabase_(table);
    escribirTablaCompleta_(ss, table, rows);
    resumen[table] = rows.length;
  }
  limpiarHojaPorDefectoVacia_(ss);
  SpreadsheetApp.flush();
  return resumen;
}

/* ============================================================================
 * UTILIDADES DE HOJA DE CÁLCULO, TIPOS Y MIGRACIÓN
 * ============================================================================ */

function obtenerSpreadsheet_() {
  try {
    if (SPREADSHEET_ID) {
      return SpreadsheetApp.openById(SPREADSHEET_ID);
    }
  } catch (e) {
    // Fallback al spreadsheet contenedor activo si cambiaron de archivo
  }
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) {
    throw new Error('No se pudo abrir la hoja Karaoke_SaaS_DB. Verifica SPREADSHEET_ID.');
  }
  return active;
}

function asegurarTodasLasTablas_(ss) {
  const names = Object.keys(TABLE_SCHEMAS);
  for (let i = 0; i < names.length; i++) {
    asegurarTabla_(ss, names[i]);
  }
}

function asegurarTabla_(ss, tableName) {
  const schema = TABLE_SCHEMAS[tableName];
  let sheet = ss.getSheetByName(tableName);
  if (!sheet) {
    sheet = ss.insertSheet(tableName);
  }

  const numCols = schema.columns.length;
  const lastRow = sheet.getLastRow();
  let needsHeader = lastRow === 0;

  if (!needsHeader) {
    const currentHeader = sheet.getRange(1, 1, 1, numCols).getValues()[0];
    for (let i = 0; i < numCols; i++) {
      if (String(currentHeader[i]).trim() !== schema.columns[i]) {
        needsHeader = true;
        break;
      }
    }
  }

  if (needsHeader && lastRow === 0) {
    const headerRange = sheet.getRange(1, 1, 1, numCols);
    headerRange.setValues([schema.columns]);
    headerRange.setBackground('#581c87');
    headerRange.setFontColor('#ffffff');
    headerRange.setFontWeight('bold');
    sheet.setFrozenRows(1);
  } else if (needsHeader && lastRow > 0) {
    // Si los encabezados estaban vacíos o desalineados en fila 1, actualizamos fila 1
    const headerRange = sheet.getRange(1, 1, 1, numCols);
    headerRange.setValues([schema.columns]);
    headerRange.setBackground('#581c87');
    headerRange.setFontColor('#ffffff');
    headerRange.setFontWeight('bold');
    sheet.setFrozenRows(1);
  }

  return sheet;
}

function limpiarHojaPorDefectoVacia_(ss) {
  const defaults = ['Hoja 1', 'Sheet1'];
  const allSheets = ss.getSheets();
  if (allSheets.length <= Object.keys(TABLE_SCHEMAS).length) return;

  for (let i = 0; i < defaults.length; i++) {
    const s = ss.getSheetByName(defaults[i]);
    if (s && s.getLastRow() === 0 && ss.getSheets().length > 1) {
      ss.deleteSheet(s);
    }
  }
}

function aplicarFormatoTextoColumnas_(sheet, schema, startRow, numRows) {
  if (numRows <= 0) return;
  for (let c = 0; c < schema.columns.length; c++) {
    const colName = schema.columns[c];
    if (schema.numberCols.indexOf(colName) === -1) {
      sheet.getRange(startRow, c + 1, numRows, 1).setNumberFormat('@');
    }
  }
}

function escribirTablaCompleta_(ss, tableName, rows) {
  const schema = TABLE_SCHEMAS[tableName];
  const sheet = asegurarTabla_(ss, tableName);
  const lastRow = sheet.getLastRow();

  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, schema.columns.length).clearContent();
  }

  if (!rows || rows.length === 0) {
    return;
  }

  const matrix = rows.map(function(row) {
    const normalized = {};
    for (let c = 0; c < schema.columns.length; c++) {
      const col = schema.columns[c];
      normalized[col] = normalizarValorColumna_(row[col], col, schema);
    }
    return objetoAFilaSheet_(normalized, schema);
  });

  // Asegurar capacidad de filas en la hoja antes de escribir bloques grandes
  const requiredRows = matrix.length + 1;
  if (sheet.getMaxRows() < requiredRows) {
    sheet.insertRowsAfter(sheet.getMaxRows(), requiredRows - sheet.getMaxRows());
  }

  aplicarFormatoTextoColumnas_(sheet, schema, 2, matrix.length);
  sheet.getRange(2, 1, matrix.length, schema.columns.length).setValues(matrix);
}

function leerRegistrosTabla_(sheet, schema) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];

  const numRows = lastRow - 1;
  const numCols = schema.columns.length;
  const values = sheet.getRange(2, 1, numRows, numCols).getValues();
  const result = [];

  for (let r = 0; r < values.length; r++) {
    const row = values[r];
    let hasContent = false;
    const obj = {};

    for (let c = 0; c < numCols; c++) {
      const colName = schema.columns[c];
      const rawCell = row[c];
      if (rawCell !== '' && rawCell !== null && rawCell !== undefined) {
        hasContent = true;
      }
      obj[colName] = normalizarCeldaLeida_(rawCell, colName, schema);
    }

    if (hasContent) {
      result.push({
        rowIndex: r + 2,
        record: obj
      });
    }
  }

  return result;
}

function eliminarFilasConFiltro_(ss, tableName, filters) {
  const schema = TABLE_SCHEMAS[tableName];
  const sheet = asegurarTabla_(ss, tableName);
  const items = leerRegistrosTabla_(sheet, schema);
  if (items.length === 0) return [];

  const deleted = [];
  const keptMatrix = [];

  for (let i = 0; i < items.length; i++) {
    const rec = items[i].record;
    if (filters.length === 0 || cumpleFiltros_(rec, filters)) {
      deleted.push(rec);
    } else {
      keptMatrix.push(objetoAFilaSheet_(rec, schema));
    }
  }

  if (deleted.length > 0) {
    const prevCount = sheet.getLastRow() - 1;
    if (prevCount > 0) {
      sheet.getRange(2, 1, prevCount, schema.columns.length).clearContent();
    }
    if (keptMatrix.length > 0) {
      aplicarFormatoTextoColumnas_(sheet, schema, 2, keptMatrix.length);
      sheet.getRange(2, 1, keptMatrix.length, schema.columns.length).setValues(keptMatrix);
    }
  }

  return deleted;
}

function aplicarDefaultsInsert_(table, raw, nowIso, nextPosicion) {
  const schema = TABLE_SCHEMAS[table];
  const out = {};

  for (let c = 0; c < schema.columns.length; c++) {
    const col = schema.columns[c];
    out[col] = Object.prototype.hasOwnProperty.call(raw, col) ? raw[col] : undefined;
  }

  if (!out.id) {
    out.id = Utilities.getUuid();
  }

  if (table === 'usuarios') {
    if (!out.rol) {
      out.rol = String(out.usuario || '').toLowerCase() === 'admin' ? 'admin' : 'user';
    }
    if (out.dias_asignados === undefined || out.dias_asignados === null) out.dias_asignados = 1;
    if (out.tarifa_diaria === undefined || out.tarifa_diaria === null) out.tarifa_diaria = 0;
    if (out.fecha_activacion === undefined) out.fecha_activacion = null;
  } else if (table === 'salas') {
    if (!out.creado_en) out.creado_en = nowIso;
    if (out.cliente_id === undefined) out.cliente_id = null;
  } else if (table === 'lista_reproduccion') {
    if (!out.titulo) out.titulo = 'Pista de YouTube';
    if (out.posicion === undefined || out.posicion === null) out.posicion = nextPosicion;
    if (!out.estado) out.estado = 'en_espera';
    if (out.puntuacion === undefined) out.puntuacion = null;
    if (!out.creado_en) out.creado_en = nowIso;
    if (!out.cantante) out.cantante = 'Invitado';
  } else if (table === 'historial_canciones') {
    if (!out.titulo) out.titulo = 'Pista de YouTube';
    if (!out.fecha) out.fecha = nowIso;
    if (!out.cantante) out.cantante = 'Invitado';
  } else if (table === 'log_ingresos') {
    if (!out.usuario) out.usuario = 'Desconocido';
    if (out.evento === undefined || out.evento === null) out.evento = '';
    if (!out.fecha) out.fecha = nowIso;
  }

  for (let c = 0; c < schema.columns.length; c++) {
    const col = schema.columns[c];
    out[col] = normalizarValorColumna_(out[col], col, schema);
  }

  return out;
}

function normalizarValorColumna_(val, colName, schema) {
  const isNullable = schema.nullableCols.indexOf(colName) !== -1;
  const isNumber = schema.numberCols.indexOf(colName) !== -1;

  if (val === null || val === undefined || val === '') {
    if (isNullable) return null;
    if (isNumber) return 0;
    return '';
  }

  if (isNumber) {
    const n = Number(val);
    return isNaN(n) ? (isNullable ? null : 0) : n;
  }

  if (val instanceof Date) {
    return val.toISOString();
  }

  return String(val);
}

function normalizarCeldaLeida_(rawCell, colName, schema) {
  const isNullable = schema.nullableCols.indexOf(colName) !== -1;
  const isNumber = schema.numberCols.indexOf(colName) !== -1;

  if (rawCell === '' || rawCell === null || rawCell === undefined) {
    if (isNullable) return null;
    if (isNumber) return 0;
    return '';
  }

  if (rawCell instanceof Date) {
    return rawCell.toISOString();
  }

  if (isNumber) {
    const n = Number(rawCell);
    return isNaN(n) ? (isNullable ? null : 0) : n;
  }

  return String(rawCell);
}

function objetoAFilaSheet_(record, schema) {
  const row = [];
  for (let c = 0; c < schema.columns.length; c++) {
    const col = schema.columns[c];
    const val = record[col];
    row.push(val === null || val === undefined ? '' : val);
  }
  return row;
}

function cumpleFiltros_(record, filters) {
  for (let i = 0; i < filters.length; i++) {
    const f = filters[i];
    const recVal = record[f.column];
    const targetVal = f.value;

    if (f.op === 'eq') {
      if (!valoresIguales_(recVal, targetVal)) return false;
    } else if (f.op === 'neq') {
      if (valoresIguales_(recVal, targetVal)) return false;
    } else if (f.op === 'in') {
      const list = Array.isArray(targetVal) ? targetVal : [];
      let matched = false;
      for (let j = 0; j < list.length; j++) {
        if (valoresIguales_(recVal, list[j])) {
          matched = true;
          break;
        }
      }
      if (!matched) return false;
    } else if (f.op === 'is') {
      if (targetVal === null && recVal !== null && recVal !== '') return false;
    }
  }
  return true;
}

function valoresIguales_(a, b) {
  if (a === b) return true;
  if ((a === null || a === undefined || a === '') && (b === null || b === undefined || b === '')) {
    return a === b || (a === null && b === null);
  }
  if (a === null || b === null || a === undefined || b === undefined) return false;
  return String(a) === String(b);
}

function parseTimestampSeguro_(val) {
  if (!val) return null;
  const t = new Date(String(val)).getTime();
  return isNaN(t) ? null : t;
}

function compararValores_(a, b, isDateCol, isNumCol) {
  const aEmpty = (a === null || a === undefined || a === '');
  const bEmpty = (b === null || b === undefined || b === '');
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return -1;
  if (bEmpty) return 1;

  if (isDateCol) {
    const ta = parseTimestampSeguro_(a);
    const tb = parseTimestampSeguro_(b);
    if (ta !== null && tb !== null) {
      return ta === tb ? 0 : (ta < tb ? -1 : 1);
    }
  }

  if (isNumCol) {
    const na = Number(a);
    const nb = Number(b);
    if (!isNaN(na) && !isNaN(nb)) {
      return na === nb ? 0 : (na < nb ? -1 : 1);
    }
  }

  const sa = String(a);
  const sb = String(b);
  return sa === sb ? 0 : (sa < sb ? -1 : 1);
}

function proyectarColumnas_(records, columnsSpec, schema) {
  if (!columnsSpec || String(columnsSpec).trim() === '*') {
    return records;
  }
  const wanted = String(columnsSpec)
    .split(',')
    .map(function(s) { return s.trim(); })
    .filter(function(s) { return s.length > 0 && schema.columns.indexOf(s) !== -1; });

  if (wanted.length === 0) return records;

  return records.map(function(rec) {
    const projected = {};
    for (let i = 0; i < wanted.length; i++) {
      const k = wanted[i];
      projected[k] = rec[k];
    }
    return projected;
  });
}

function obtenerConteoTablas_(ss) {
  const counts = {};
  const names = Object.keys(TABLE_SCHEMAS);
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    const sheet = ss.getSheetByName(name);
    counts[name] = sheet ? Math.max(0, sheet.getLastRow() - 1) : 0;
  }
  return counts;
}

function descargarTablaSupabase_(tableName) {
  let all = [];
  let offset = 0;
  const limit = 1000;

  while (true) {
    const url = SUPABASE_MIGRATION_URL + '/rest/v1/' + tableName + '?select=*&limit=' + limit + '&offset=' + offset;
    const response = UrlFetchApp.fetch(url, {
      method: 'get',
      headers: {
        apikey: SUPABASE_MIGRATION_KEY,
        Authorization: 'Bearer ' + SUPABASE_MIGRATION_KEY
      },
      muteHttpExceptions: true
    });

    const status = response.getResponseCode();
    const text = response.getContentText();
    if (status < 200 || status >= 300) {
      throw new Error('Error leyendo Supabase (' + tableName + ') HTTP ' + status + ': ' + text);
    }

    const batch = JSON.parse(text);
    if (!Array.isArray(batch)) break;
    all = all.concat(batch);
    if (batch.length < limit) break;
    offset += limit;
  }

  return all;
}

function respuestaJson_(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}
