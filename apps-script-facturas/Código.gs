// ═══════════════════════════════════════════════════════════════════════════
// SICE — Apps Script Backend
// VERSIÓN INTEGRADA CON RESEND (Webhook + IA Centralizada + Firestore)
// ═══════════════════════════════════════════════════════════════════════════

function doGet(e) {
  return ContentService.createTextOutput(JSON.stringify({ status: "online" }))
    .setMimeType(ContentService.MimeType.JSON);
}

function formatearFecha(isoStr) {
  if (!isoStr) return '';
  var str = String(isoStr).trim();
  if (str.indexOf('/') !== -1 && str.length === 10) return str;

  if (str.indexOf('T') !== -1) str = str.split('T')[0];
  str = str.replace(/[Z]/g, '');

  var p = str.split('-');
  if (p.length === 3) {
    if (p[0].length === 4) return p[2] + "/" + p[1] + "/" + p[0];
    if (p[2].length === 4) return p[0] + "/" + p[1] + "/" + p[2];
  }

  try {
    var d = new Date(isoStr);
    if (!isNaN(d.getTime())) {
      var dia = ("0" + d.getUTCDate()).slice(-2);
      var mes = ("0" + (d.getUTCMonth() + 1)).slice(-2);
      var anio = d.getUTCFullYear();
      if (anio > 2000) return dia + "/" + mes + "/" + anio;
    }
  } catch(e) {}

  return str;
}

function doPost(e) {
  var payloadObj;
  
  // 1. Validar que el JSON sea correcto
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return responderJSON({ success: false, error: "No se recibieron datos." });
    }
    payloadObj = JSON.parse(e.postData.contents);
  } catch(err) {
    return responderJSON({ success: false, error: "Payload JSON inválido" });
  }

  // 2. INTERCEPTOR EXCLUSIVO PARA RESEND (Valida el token secreto de la URL)
  if (payloadObj.type === 'email.received') {
    var secretEsperado = PropertiesService.getScriptProperties().getProperty('WEBHOOK_SECRET');
    var tokenRecibido = e.parameter ? e.parameter.token : null;
    
    if (!secretEsperado || tokenRecibido !== secretEsperado) {
      Logger.log('[WEBHOOK-RECHAZADO] Intento de acceso no autorizado.');
      return responderJSON({ success: false, error: 'No autorizado: WEBHOOK_SECRET no coincide.' });
    }
    return procesarFacturaDesdeWebhook(payloadObj);
  }
  
  // 3. FLUJO NORMAL PARA LA APP REACT (Acá NO se pide el WEBHOOK_SECRET)
 
  
  try {
      

    // 🔑 CONTROL DE AUTENTICACIÓN FORZADO
   var enforceList = [
   'deleteByField',
   'eliminarFacturaDuplicadaPendiente', 
   'enviarCorreoConfirmacion', 
   'enviarFacturasAlContador', 
   'enviarRetencionesAlContador',
   'procesarFacturaConAI',
   'subirArchivoDrive',
   'guardarYGenerarPDF',
   'guardar_certificado_horas',
   'guardar_certificado_materiales',
   'guardarCertificado',
   'generar_pdf_orden_compra'
] ;

    if (enforceList.indexOf(payloadObj.action) !== -1) {
      var idToken = payloadObj.idToken;
      if (!idToken) {
        return responderJSON({ success: false, error: 'No autorizado: Token faltante' });
      }
      var v = validarTokenFirebase(idToken);
      if (!v.ok) {
        return responderJSON({ success: false, error: 'No autorizado: Token inválido o expirado. Detalle: ' + v.err });
      }
      Logger.log('[AUTH-ENFORCED] action=' + payloadObj.action + ' | uid=' + v.uid);
    } else {
      Logger.log('[AUTH-ALLOWED] action=' + payloadObj.action);
    }

    // FLUJO NORMAL PARA LA APP REACT
    var payload = payloadObj;
    var accion = payload.action;
    var nombreTabla = payload.tabla;
    var datos = payload.data || payload;
    var id = payload.id !== undefined ? payload.id : datos.id;

    // (Asegurate de borrar cualquier bloque viejo que diga "NUEVO BLOQUE DE LOGS DE AUTENTICACIÓN" que esté más abajo)    var datos = payload.data || payload;
    var id = payload.id !== undefined ? payload.id : datos.id;


    if (accion === 'enviarConfirmacionFactura') {
      return enviarCorreoConfirmacion(payload);
    }
    // 🔑 ACÁ VA EL NUEVO:
    if (accion === 'enviarFacturasAlContador') {
      return enviarFacturasAlContador(payload);
    }
    if (accion === 'enviarRetencionesAlContador') {
      return enviarRetencionesAlContador(payload);
    }

    if (accion === 'deleteByField') {
      return deleteByField(payload.tabla, payload.field, payload.value);
    }

    if (accion === 'eliminarFacturaDuplicadaPendiente') {
      return eliminarFacturaDuplicadaPendiente(payload.codigo);
    }

    if (accion === 'subirArchivoDrive') {
      try {
        var base64Input = payload.base64 || '';
        var tablaInput = payload.tabla || 'Facturas';
        var subseccionInput = payload.subseccion || '';

        if (!base64Input || base64Input.indexOf('data:') !== 0) {
          return responderJSON({ success: false, error: "Base64 inválido o ausente." });
        }

        var urlDrive = procesarYSubirArchivo(base64Input, tablaInput, subseccionInput);

        if (!urlDrive || urlDrive === 'Comprobante_Adjunto') {
          return responderJSON({ success: false, error: "No se pudo subir el archivo a Drive." });
        }

        return responderJSON({ success: true, archivo_url: urlDrive });
      } catch (errSubida) {
        return responderJSON({ success: false, error: "Excepción subiendo archivo: " + errSubida.toString() });
      }
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheets = ss.getSheets();

    // 🔑 NUEVO BLOQUE DE LOGS DE AUTENTICACIÓN (Modo Diagnóstico)
    try {
      var idToken = payloadObj.idToken || '';
      if (!idToken) {
        Logger.log('[AUTH-MISSING] action=' + payloadObj.action + ' | timestamp=' + new Date().toISOString());
      } else {
        var validado = validarTokenFirebase(idToken);
        if (!validado.ok) {
          Logger.log('[AUTH-INVALID] action=' + payloadObj.action + ' | err=' + validado.err);
        } else {
          Logger.log('[AUTH-OK] action=' + payloadObj.action + ' | uid=' + validado.uid);
        }
      }
    } catch (e) {
      Logger.log('[AUTH-ERROR] ' + e.toString());
    };

    var CAMPOS_PROHIBIDOS = ['password', 'contrasena', 'contraseña', 'clave', 'token', 'idtoken'];

    function limpiar(txt) {
      return String(txt || "").toLowerCase().replace(/[\s_]/g, "");
    }

    function normalizarClave(txt) {
      return String(txt || "").toLowerCase()
        .replace(/[áàäâ]/g, 'a').replace(/[éèëê]/g, 'e').replace(/[íìïî]/g, 'i')
        .replace(/[óòöô]/g, 'o').replace(/[úùüû]/g, 'u').replace(/[ñ]/g, 'n')
        .replace(/[^a-z0-9]/g, '');
    }

    function esCampoProhibido(headerTxt) {
      var hClean = normalizarClave(headerTxt);
      for (var i = 0; i < CAMPOS_PROHIBIDOS.length; i++) {
        if (hClean === normalizarClave(CAMPOS_PROHIBIDOS[i])) return true;
      }
      return false;
    }

    function encontrarValorPayload(headerSheet, payloadData) {
      var hClean = normalizarClave(headerSheet);
      for (var key in payloadData) {
        if (normalizarClave(key) === hClean) return payloadData[key];
      }
      return undefined;
    }

    function procesarYSubirArchivo(val, tablaActual, subseccionActual) {
      if (typeof val === 'string' && val.indexOf('data:') === 0) {
        try {
          var parts = val.split(';base64,');
          if (parts.length < 2) return "Comprobante_Adjunto";

          var contentType = parts[0].split(':')[1] || 'application/pdf';
          
          // 🔑 NUEVO: Validación de seguridad de archivos
          var tiposPermitidos = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png'];
          if (tiposPermitidos.indexOf(contentType.toLowerCase()) === -1) {
            return "Comprobante_Adjunto"; // Rechaza el archivo silenciosamente
          }
          
          // 🔑 NUEVO: Validación de tamaño (aprox 10MB)
          if (parts[1].length > 13500000) {
            return "Comprobante_Adjunto"; // Rechaza si es muy grande
          }

          var rawData = Utilities.base64Decode(parts[1]);

          var ext = 'pdf';
          if (contentType.indexOf('jpeg') !== -1 || contentType.indexOf('jpg') !== -1) ext = 'jpg';
          else if (contentType.indexOf('png') !== -1) ext = 'png';

          var tClean = String(tablaActual || "").trim().toLowerCase();
          var subClean = String(subseccionActual || "").trim().toLowerCase();
          var nombreDoc = "Comprobante_" + new Date().getTime() + "." + ext;
          var nombreCarpeta = "Facturas de Compras";

          if (tClean === 'facturasventa' || tClean === 'facturas_venta' || tClean.indexOf('venta') !== -1) {
            nombreCarpeta = "Facturas de Ventas";
            nombreDoc = "Venta_" + new Date().getTime() + "." + ext;
          } else if (tClean === 'legajos') {
            nombreCarpeta = "Obracal - Legajos Personal";
            nombreDoc = (subClean === 'foto_perfil') ? "Foto_Perfil_" + new Date().getTime() + "." + ext : "Legajo_" + new Date().getTime() + "." + ext;
          }

          try {
            var folders = DriveApp.getFoldersByName(nombreCarpeta);
            var folder = folders.hasNext() ? folders.next() : (nombreCarpeta === "Obracal - Legajos Personal" || nombreCarpeta === "Facturas de Ventas" ? DriveApp.createFolder(nombreCarpeta) : DriveApp.getRootFolder());
            var blob = Utilities.newBlob(rawData, contentType, nombreDoc);
            var file = folder.createFile(blob);
            try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch(err) {}
            return file.getUrl();
          } catch (driveErr) {
            return "Comprobante_Adjunto";
          }
        } catch (err) {
          return "Comprobante_Adjunto";
        }
      }
      return val;
    }

    function obtenerLogoBase64() {
      try {
        var logoFiles = DriveApp.getFilesByName("logo-07.png");
        if (!logoFiles.hasNext()) logoFiles = DriveApp.getFilesByName("logo.png");
        if (logoFiles.hasNext()) {
          var logoBlob = logoFiles.next().getBlob();
          return "data:" + logoBlob.getContentType() + ";base64," + Utilities.base64Encode(logoBlob.getBytes());
        }
      } catch (e) {}
      return "";
    }

    function cssBasePDF() {
      return "* { -webkit-print-color-adjust: exact; print-color-adjust: exact; box-sizing: border-box; }" +
        "@page { size: A4 landscape; margin: 12mm 10mm; }" +
        "body { font-family: Helvetica, Arial, sans-serif; color: #0f172a; font-size: 9.5px; margin: 0; padding: 0; background-color: #ffffff; }" +
        ".card { border: 1px solid #cbd5e1; border-radius: 10px; padding: 15px 18px; width: 100%; box-sizing: border-box; background: #ffffff; }" +
        ".top-header { border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 10px; width: 100%; border-collapse: collapse; }" +
        "h1 { font-size: 16px; font-weight: 900; text-transform: uppercase; margin: 0; color: #0f172a; text-align: right; letter-spacing: -0.3px; }" +
        ".company-title { color: #1e3a8a; font-size: 11px; font-weight: 900; margin-bottom: 12px; text-transform: uppercase; letter-spacing: 0.3px; }" +
        ".info-grid { width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 9px; background-color: #f8fafc; padding: 10px; border-radius: 6px; border: 1px solid #e2e8f0; }" +
        ".info-grid td { padding: 4px 6px; vertical-align: top; }" +
        ".info-label { color: #64748b; font-weight: 700; text-transform: uppercase; font-size: 7.5px; letter-spacing: 0.3px; display: block; margin-bottom: 1px; }" +
        ".info-value { color: #0f172a; font-weight: 700; font-size: 10px; }" +
        ".main-table { width: 100%; border-collapse: collapse; margin-top: 6px; margin-bottom: 10px; border-radius: 4px; overflow: hidden; border: 1px solid #0f172a; table-layout: fixed; }" +
        ".main-table th { background-color: #0f172a; color: #ffffff; font-size: 7.5px; font-weight: 800; text-transform: uppercase; padding: 6px 4px; border-right: 1px solid #334155; text-align: center; letter-spacing: 0.2px; white-space: nowrap; overflow: hidden; }" +
        ".main-table td { border-bottom: 1px solid #cbd5e1; border-right: 1px solid #cbd5e1; padding: 5px 4px; font-size: 9px; background-color: #ffffff; vertical-align: middle; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }" +
        ".main-table td.desc-col { white-space: normal; word-wrap: break-word; text-align: left; overflow: visible; }" +
        ".main-table th.desc-col { text-align: left; }" +
        ".main-table td.num-cell { text-align: right; font-family: 'Courier New', monospace; font-size: 8.5px; }" +
        ".main-table td.center-cell { text-align: center; }" +
        ".summary-box { border: 1px solid #fcd34d; background-color: #fffbeb; border-radius: 6px; margin-bottom: 10px; width: 100%; border-collapse: collapse; }" +
        ".sig-outer { width: 100%; border-collapse: separate; border-spacing: 12px 0; margin-top: 12px; }" +
        ".sig-box { border: 1px solid #1e293b; border-radius: 6px; overflow: hidden; background: #ffffff; width: 50%; vertical-align: top; }" +
        ".sig-header { background-color: #e2e8f0; color: #0f172a; font-weight: 900; font-size: 9px; text-transform: uppercase; padding: 8px 10px; border-bottom: 1px solid #1e293b; letter-spacing: 0.3px; }" +
        ".sig-body { padding: 10px; font-size: 9px; background: #f8fafc; }" +
        ".input-line { border: 1px solid #cbd5e1; border-radius: 3px; padding: 5px; background-color: #ffffff; margin-top: 2px; margin-bottom: 6px; font-weight: 600; color: #0f172a; font-size: 9px; }" +
        ".total-band { background-color: #0f172a; color: #ffffff; padding: 10px 18px; border-radius: 5px; font-weight: 900; font-size: 11px; text-transform: uppercase; margin-top: 5px; margin-bottom: 12px; text-align: right; letter-spacing: 0.3px; }" +
        ".total-band .total-amount { color: #fbbf24; font-size: 14px; margin-left: 15px; }" +
        ".avoid-break { page-break-inside: avoid; }" +
        ".page-break-before { page-break-before: always; }";
    }

    function htmlHeaderConLogo(titulo, subtituloDerecha) {
      var logoB64 = obtenerLogoBase64();
      var html = "<table class='top-header'><tr>";
      html += "<td style='width: 200px; vertical-align: middle;'>";
      if (logoB64) {
        html += "<img src='" + logoB64 + "' style='max-height: 55px; width: auto; display: block;' />";
      } else {
        html += "<div style='font-size: 24px; font-weight: 900; color: #0f172a; display:inline-block;'>SICE</div>";
        html += "<div style='font-size: 15px; font-weight: 600; color: #334155; display:inline-block; margin-left:4px;'>S.A.</div>";
      }
      html += "</td>";
      html += "<td style='vertical-align: middle; text-align: right;'>";
      html += "<h1>" + titulo + "</h1>";
      if (subtituloDerecha) {
        html += "<div style='font-size: 11px; font-weight: 700; color: #2563eb; margin-top: 6px;'>" + subtituloDerecha + "</div>";
      }
      html += "</td>";
      html += "</tr></table>";
      html += "<div class='company-title'>SOLVENCIAS INTEGRALES Y CONSTRUCTIVOS EMPRESARIOS S.A.</div>";
      return html;
    }

    if (accion === 'cargarCertificadosOptimizados') {
      var hojaCertificados = null;
      for (var s = 0; s < sheets.length; s++) {
        if (limpiar(sheets[s].getName()) === 'certificados') {
          hojaCertificados = sheets[s];
          break;
        }
      }
      if (!hojaCertificados) return responderJSON({ success: true, certificados: [] });
      var lastRow = hojaCertificados.getLastRow();
      var lastCol = hojaCertificados.getLastColumn();
      if (lastRow <= 1 || lastCol === 0) return responderJSON({ success: true, certificados: [] });
      var dataValues = hojaCertificados.getRange(1, 1, lastRow, lastCol).getValues();
      var headers = dataValues[0].map(function(h) { return String(h).trim().toLowerCase().replace(/\s+/g, '_'); });
      var rows = dataValues.slice(1);
      var listaCertificadosSheet = [];
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        var filaVacia = true;
        for (var c = 0; c < row.length; c++) {
          if (row[c] !== "" && row[c] !== null && row[c] !== undefined) { filaVacia = false; break; }
        }
        if (filaVacia) continue;
        var obj = {};
        for (var idx = 0; idx < headers.length; idx++) {
          if (esCampoProhibido(headers[idx])) continue;
          var val = row[idx] !== undefined && row[idx] !== null ? row[idx] : "";
          if (typeof val === 'string' && val.trim().length > 0) {
            if ((val.indexOf('[') === 0 && val.lastIndexOf(']') === val.length - 1) || (val.indexOf('{') === 0 && val.lastIndexOf('}') === val.length - 1)) {
              try { val = JSON.parse(val); } catch (eJson) {}
            }
          }
          obj[headers[idx]] = val;
        }
        if (!obj['id']) obj['id'] = row[0] !== "" ? row[0] : (i + 1);
        listaCertificadosSheet.push(obj);
      }
      return responderJSON({ success: true, certificados: listaCertificadosSheet });
    }

    if (accion === 'cargarPresupuestosOptimizados' || accion === 'getPresupuestos') {
      var hojaPresupuestos = null;
      for (var s = 0; s < sheets.length; s++) {
        if (limpiar(sheets[s].getName()) === 'presupuestos') { hojaPresupuestos = sheets[s]; break; }
      }
      if (!hojaPresupuestos) return responderJSON({ success: true, presupuestos: [] });
      var lastRow = hojaPresupuestos.getLastRow();
      var lastCol = hojaPresupuestos.getLastColumn();
      if (lastRow <= 1 || lastCol === 0) return responderJSON({ success: true, presupuestos: [] });
      var dataValues = hojaPresupuestos.getRange(1, 1, lastRow, lastCol).getValues();
      var headers = dataValues[0].map(function(h) { return String(h).trim().toLowerCase().replace(/\s+/g, '_'); });
      var rows = dataValues.slice(1);
      var listaPresupuestos = [];
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        var filaVacia = true;
        for (var c = 0; c < row.length; c++) {
          if (row[c] !== "" && row[c] !== null && row[c] !== undefined) { filaVacia = false; break; }
        }
        if (filaVacia) continue;
        var obj = {};
        for (var idx = 0; idx < headers.length; idx++) {
          if (esCampoProhibido(headers[idx])) continue;
          obj[headers[idx]] = row[idx] !== undefined && row[idx] !== null ? row[idx] : "";
        }
        if (!obj['id']) obj['id'] = row[0] !== "" ? row[0] : (i + 1);
        listaPresupuestos.push(obj);
      }
      return responderJSON({ success: true, presupuestos: listaPresupuestos });
    }

    if (accion === 'cargarDetalleCompleto' || accion === 'getData') {
      var resultadoGlobal = {};
      for (var s = 0; s < sheets.length; s++) {
        var sheet = sheets[s];
        var sNameClean = limpiar(sheet.getName());
        var lastRow = sheet.getLastRow();
        var lastCol = sheet.getLastColumn();
        if (lastRow > 1 && lastCol > 0) {
          var dataValues = sheet.getRange(1, 1, lastRow, lastCol).getValues();
          var headers = dataValues[0].map(function(h) { return String(h).trim().toLowerCase().replace(/\s+/g, '_'); });
          var rows = dataValues.slice(1);
          var resultado = [];
          for (var i = 0; i < rows.length; i++) {
            var row = rows[i];
            var filaVacia = true;
            for (var c = 0; c < row.length; c++) {
              if (row[c] !== "" && row[c] !== null && row[c] !== undefined) { filaVacia = false; break; }
            }
            if (filaVacia) continue;
            var obj = {};
            for (var idx = 0; idx < headers.length; idx++) {
              if (esCampoProhibido(headers[idx])) continue;
              var val = row[idx] !== undefined && row[idx] !== null ? row[idx] : "";
              if (typeof val === 'string' && val.trim().length > 0) {
                if ((val.indexOf('[') === 0 && val.lastIndexOf(']') === val.length - 1) || (val.indexOf('{') === 0 && val.lastIndexOf('}') === val.length - 1)) {
                  try { val = JSON.parse(val); } catch (eJson) {}
                }
              }
              obj[headers[idx]] = val;
            }
            if (!obj['id']) obj['id'] = row[0] !== "" ? row[0] : (i + 1);
            resultado.push(obj);
          }
          resultadoGlobal[sNameClean] = resultado;
        } else {
          resultadoGlobal[sNameClean] = [];
        }
      }
      var listaContratos = [];
      var listaCargas = [];
      var listaCertificacionesHoras = resultadoGlobal['certificacioneshoras'] || resultadoGlobal['certificaciones_horas'] || [];
      for (var key in resultadoGlobal) {
        if (key.indexOf('contrato') !== -1) listaContratos = listaContratos.concat(resultadoGlobal[key]);
        if (key.indexOf('carga') !== -1 || key.indexOf('semanal') !== -1 || key.indexOf('viatico') !== -1) listaCargas = listaCargas.concat(resultadoGlobal[key]);
      }
      var listaReportes = resultadoGlobal['reportessice'] || resultadoGlobal['reportesdiariossice'] || [];
      var listaUsuarios = resultadoGlobal['usuarios'] || resultadoGlobal['usuario'] || [];
      var listaCertificados = resultadoGlobal['certificados'] || [];
      return responderJSON({
        success: true,
        presupuestos: resultadoGlobal['presupuestos'] || [],
        obras: resultadoGlobal['obras'] || [],
        clientes: resultadoGlobal['clientes'] || [],
        proveedores: resultadoGlobal['proveedores'] || [],
        facturas: resultadoGlobal['facturas'] || [],
        facturas_venta: resultadoGlobal['facturasventa'] || resultadoGlobal['facturas_venta'] || [],
        ordenes_compra: resultadoGlobal['ordenescompra'] || resultadoGlobal['ordenes_compra'] || [],
        maestro: resultadoGlobal['maestrotareasrubros'] || resultadoGlobal['maestrotaresrubros'] || resultadoGlobal['maestro'] || [],
        certificados: listaCertificados,
        certificacioneshoras: listaCertificacionesHoras,
        certificaciones_horas: listaCertificacionesHoras,
        certificacionesHoras: listaCertificacionesHoras,
        insumos: resultadoGlobal['insumos'] || [],
        rubros: resultadoGlobal['rubros'] || [],
        movimientos: resultadoGlobal['tesoreria'] || resultadoGlobal['movimientotesoreria'] || [],
        personal: resultadoGlobal['personal'] || [],
        legajos: resultadoGlobal['legajos'] || [],
        contratos: listaContratos.length > 0 ? listaContratos : (resultadoGlobal['contratosmantenimiento'] || resultadoGlobal['contratos_mantenimiento'] || []),
        contratos_mantenimiento: listaContratos.length > 0 ? listaContratos : (resultadoGlobal['contratosmantenimiento'] || resultadoGlobal['contratos_mantenimiento'] || []),
        contratosMantenimiento: listaContratos.length > 0 ? listaContratos : (resultadoGlobal['contratosmantenimiento'] || resultadoGlobal['contratos_mantenimiento'] || []),
        reportes_sice: listaReportes,
        reportesSice: listaReportes,
        reportesdiariossice: listaReportes,
        cargas_semanales: listaCargas.length > 0 ? listaCargas : (resultadoGlobal['cargassemanales'] || resultadoGlobal['cargas_semanales'] || []),
        cargasSemanales: listaCargas.length > 0 ? listaCargas : (resultadoGlobal['cargassemanales'] || resultadoGlobal['cargas_semanales'] || []),
        usuarios: listaUsuarios
      });
    }
        if (accion === 'guardarYGenerarPDF') {
      var tablaPayload = String(payload.tabla || "").trim().toLowerCase();
      var tipoReportePayload = String(payload.tipoReporte || "").trim().toLowerCase();

      if (tablaPayload === 'insumos' || tablaPayload === 'insumospresupuesto' || tipoReportePayload === 'insumos') {
        try {
          var presupuestoIdInsumo = payload.presupuesto_id || payload.presupuestoId || '';
          var codigoPresupuesto = payload.codigo || '';
          var nombrePresupuesto = payload.obra || payload.nombre || 'Obra SICE';
          var clientePresupuesto = payload.cliente || payload.clienteNombre || 'LDC Argentina S.A.';
          var insumosGeneralesData = payload.insumos || payload.insumosGenerales || {};

          function agruparInsumos(items) {
            var map = {};
            if (!Array.isArray(items)) return [];
            for (var i = 0; i < items.length; i++) {
              var it = items[i] || {};
              var nombreIns = String(it.nombre || it.insumo || it.articulo || it.descripcion || '---').trim();
              var unidadIns = String(it.unidad || it.und || 'un').trim();
              var proveedorIns = String(it.proveedor || '---').trim();

              var key = nombreIns.toLowerCase() + "_" + unidadIns.toLowerCase() + "_" + proveedorIns.toLowerCase();
              var cantVal = Number(it.cantidad || it.cant || 0);
              var totalVal = Number(it.total || 0);
              var cUnitVal = Number(it.costo_unitario || it.costoUnitario || it.unitario || 0);

              if (totalVal === 0 && cantVal > 0 && cUnitVal > 0) totalVal = cantVal * cUnitVal;

              if (map[key]) {
                map[key].cantidad += cantVal;
                map[key].total += totalVal;
              } else {
                map[key] = {
                  tarea: String(it.tarea || ''),
                  nombre: nombreIns,
                  proveedor: proveedorIns,
                  unidad: unidadIns,
                  cantidad: cantVal,
                  costo_unitario: cUnitVal,
                  total: totalVal
                };
              }
            }
            var resultado = [];
            for (var k in map) {
              var itemAgrupado = map[k];
              if (itemAgrupado.cantidad > 0 && itemAgrupado.total > 0 && (itemAgrupado.costo_unitario === 0 || !itemAgrupado.costo_unitario)) {
                itemAgrupado.costo_unitario = itemAgrupado.total / itemAgrupado.cantidad;
              }
              resultado.push(itemAgrupado);
            }
            return resultado;
          }

          var htmlTemplateInsumo = "<HTML><HEAD><META charset='utf-8'><style>" +
            cssBasePDF() +
            "</style></HEAD><BODY>" +
            "<div class='card'>" +
              htmlHeaderConLogo('LISTADO DE INSUMOS', 'Presupuesto: [' + (codigoPresupuesto || presupuestoIdInsumo) + ']') +
              "<table class='info-grid'><tr>" +
                "<td style='width: 50%;'><span class='info-label'>Cliente</span><span class='info-value'>" + clientePresupuesto + "</span></td>" +
                "<td style='width: 50%;'><span class='info-label'>Obra / Presupuesto</span><span class='info-value'>" + nombrePresupuesto + "</span></td>" +
              "</tr></table>";

          var categoriasOficiales = ['Mano de Obra', 'Materiales', 'Equipos', 'Subcontratos', 'Gastos Generales'];

          for (var c = 0; c < categoriasOficiales.length; c++) {
            var catName = categoriasOficiales[c];
            var itemsList = agruparInsumos(insumosGeneralesData[catName] || []);
            if (itemsList.length === 0) continue;

            htmlTemplateInsumo += "<div class='avoid-break'>" +
                                  "<div style='font-weight: 800; font-size: 11px; color: #1e3a8a; margin-top: 14px; margin-bottom: 4px; text-transform: uppercase; border-bottom: 1px solid #94a3b8; padding-bottom: 4px;'>" + catName + "</div>" +
                                  "<table class='main-table'>" +
                                  "<thead><tr>" +
                                    "<th align='left'>Insumo / Artículo</th>" +
                                    "<th align='left'>Proveedor</th>" +
                                    "<th align='center' style='width: 45px;'>Unidad</th>" +
                                    "<th align='right' style='width: 55px;'>Cant.</th>" +
                                    "<th align='right' style='width: 80px;'>C. Unit.</th>" +
                                    "<th align='right' style='width: 85px;'>Total</th>" +
                                  "</tr></thead><tbody>";

            for (var itIdx = 0; itIdx < itemsList.length; itIdx++) {
              var rowIt = itemsList[itIdx];
              htmlTemplateInsumo += "<tr>" +
                "<td><b>" + (rowIt.nombre || '---') + "</b></td>" +
                "<td>" + (rowIt.proveedor || '---') + "</td>" +
                "<td style='text-align: center;'>" + (rowIt.unidad || 'un') + "</td>" +
                "<td class='num-cell'>" + Number(rowIt.cantidad || 0).toFixed(2) + "</td>" +
                "<td class='num-cell'>$ " + Number(rowIt.costo_unitario || 0).toLocaleString('es-AR') + "</td>" +
                "<td class='num-cell' style='font-weight: bold;'>$ " + Number(rowIt.total || 0).toLocaleString('es-AR') + "</td>" +
                "</tr>";
            }
            htmlTemplateInsumo += "</tbody></table></div>";
          }

          htmlTemplateInsumo += "</div></BODY></HTML>";

          var carpetaInsumosName = "Listados de Insumos";
          var foldersIns = DriveApp.getFoldersByName(carpetaInsumosName);
          var folderIns = foldersIns.hasNext() ? foldersIns.next() : DriveApp.createFolder(carpetaInsumosName);

          var nombreArchivoPdfIns = "Insumos_" + (codigoPresupuesto || presupuestoIdInsumo) + "_" + new Date().getTime() + ".pdf";
          var htmlOutputIns = HtmlService.createHtmlOutput(htmlTemplateInsumo);
          var pdfBlobIns = htmlOutputIns.getAs('application/pdf').setName(nombreArchivoPdfIns);
          var pdfFileIns = folderIns.createFile(pdfBlobIns);

          try { pdfFileIns.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (eInsShare) {}

          var pdfUrlIns = pdfFileIns.getUrl();

          return responderJSON({ success: true, pdfUrl: pdfUrlIns, url: pdfUrlIns, pdf_url: pdfUrlIns });

        } catch (insErr) {
          return responderJSON({ success: false, error: "Error al generar PDF de Insumos: " + insErr.toString() });
        }
      }

      try {
        var contratoId = payload.contratoId;
        var fechaParte = payload.fecha;
        var nroParte = payload.nro;
        var items = payload.items || [];
        var operarios = payload.operarios || payload.personal || payload.operariosPresentes || [];

        var nombreTablaReporte = payload.tabla || 'ReportesSice';
        var hojaReportes = null;
        var nombreTablaReporteClean = limpiar(nombreTablaReporte);

        var lockParte = LockService.getScriptLock();
        lockParte.waitLock(30000);
        try {
          for (var s = 0; s < sheets.length; s++) {
            var sheetNameClean = limpiar(sheets[s].getName());
            if (sheetNameClean === nombreTablaReporteClean || sheetNameClean === 'reportessice' || sheetNameClean === 'reportesdiariossice') {
              hojaReportes = sheets[s];
              break;
            }
          }

          if (!hojaReportes) {
            hojaReportes = ss.insertSheet('ReportesSice');
            hojaReportes.appendRow(['id', 'nro', 'fecha', 'contratoid', 'items', 'operarios', 'proveedor', 'cliente', 'totalHorasSuma', 'pdf_url']);
          }

          var lastRowRep = hojaReportes.getLastRow();
          var lastColRep = hojaReportes.getLastColumn();

          if (lastRowRep === 0) {
            hojaReportes.appendRow(['id', 'nro', 'fecha', 'contratoid', 'items', 'operarios', 'proveedor', 'cliente', 'totalHorasSuma', 'pdf_url']);
            lastRowRep = hojaReportes.getLastRow();
            lastColRep = hojaReportes.getLastColumn();
          }

          var repVals = hojaReportes.getRange(1, 1, lastRowRep, lastColRep).getValues();
          var headersRep = repVals[0].map(function(h) { return String(h).trim().toLowerCase().replace(/[\s_]/g, ''); });

          if (headersRep.indexOf('pdfurl') === -1) {
            hojaReportes.getRange(1, lastColRep + 1).setValue('pdf_url');
            lastColRep = hojaReportes.getLastColumn();
            repVals = hojaReportes.getRange(1, 1, lastRowRep, lastColRep).getValues();
            headersRep = repVals[0].map(function(h) { return String(h).trim().toLowerCase().replace(/[\s_]/g, ''); });
          }

          var maxIdRep = 0;
          var idIdxRep = headersRep.indexOf('id');
          if (idIdxRep === -1) idIdxRep = 0;

          for (var r = 1; r < repVals.length; r++) {
            var cid = parseInt(repVals[r][idIdxRep]);
            if (!isNaN(cid) && cid > maxIdRep) maxIdRep = cid;
          }
          var nuevoIdRep = maxIdRep + 1;

          if (!nroParte) nroParte = "S/N";
          nroParte = String(nroParte);

          var provPayload = payload.proveedor || {};
          var cliPayload = payload.cliente || {};

          var proveedorInfo = {
            cargo: provPayload.cargo || provPayload.cargo_proveedor || provPayload.cargoProveedor || '---',
            nombre: provPayload.nombre || provPayload.nombre_apellido || provPayload.nombreApellido || provPayload.responsable || '---'
          };

          var clienteInfo = {
            cargo: cliPayload.cargo || cliPayload.cargo_cliente || cliPayload.cargoCliente || '---',
            nombre: cliPayload.nombre || cliPayload.nombre_apellido || cliPayload.nombreApellido || cliPayload.responsable || '---'
          };

          var totalHorasSuma = payload.totalHorasSuma || 0;
          var nroContratoFinal = payload.nro_contrato_cliente || payload.contrato_nro_cliente || payload.contratoNroCliente || "";

          if (!nroContratoFinal && contratoId) {
            for (var sCont = 0; sCont < sheets.length; sCont++) {
              var nombreHojaActual = limpiar(sheets[sCont].getName());
              if (nombreHojaActual.indexOf('contrato') !== -1) {
                var cValues = sheets[sCont].getDataRange().getValues();
                if (cValues.length > 1) {
                  var cHeaders = cValues[0].map(function(h) { return limpiar(h); });
                  var cIdIdx = cHeaders.indexOf('id') !== -1 ? cHeaders.indexOf('id') : 0;
                  var cCodIdx = cHeaders.indexOf('codigo') !== -1 ? cHeaders.indexOf('codigo') : 1;
                  var cNroContratoClienteIdx = cHeaders.indexOf('nrocontratocliente') !== -1 ? cHeaders.indexOf('nrocontratocliente') : 16;

                  for (var cr = 1; cr < cValues.length; cr++) {
                    var rowIdC = String(cValues[cr][cIdIdx]);
                    var rowCodC = String(cValues[cr][cCodIdx]);
                    if (rowIdC === String(contratoId) || rowCodC === String(contratoId) || rowCodC.indexOf(String(contratoId)) !== -1 || String(contratoId).indexOf(rowCodC) !== -1) {
                      if (cValues[cr][cNroContratoClienteIdx]) {
                        nroContratoFinal = String(cValues[cr][cNroContratoClienteIdx]);
                      } else if (cValues[cr][cCodIdx]) {
                        nroContratoFinal = String(cValues[cr][cCodIdx]);
                      }
                      break;
                    }
                  }
                }
                break;
              }
            }
          }
          if (!nroContratoFinal) nroContratoFinal = "---";

          var desgloseCategorias = payload.desgloseCategorias || payload.desglose_categorias || [];
          var etiquetasCategoriasHTML = "";

          if (Array.isArray(desgloseCategorias) && desgloseCategorias.length > 0) {
            desgloseCategorias.forEach(function(d) {
              etiquetasCategoriasHTML += "<span style='display:inline-block; padding: 4px 10px; border-radius: 12px; font-size: 11px; font-weight: 800; color: #92400e; background-color: #fef3c7; border: 1px solid #f59e0b; margin-right: 8px;'>Cat. " + d.categoria + ": " + parseFloat(d.totalHoras).toFixed(2) + " hs</span>";
            });
          } else {
            etiquetasCategoriasHTML = "<span style='color:#64748b; font-size: 11px;'>Sin discriminación de categorías.</span>";
          }

          var htmlTemplate = "<HTML><HEAD><META charset='utf-8'><style>" +
            cssBasePDF() +
            ".main-table th.desc-col { width: 30%; text-align: left; }" +
            ".main-table td.desc-col { width: 30%; }" +
            ".main-table th.obs-col { width: 15%; text-align: left; }" +
            ".main-table th.ops-col { width: 18%; text-align: left; }" +
            "</style></HEAD><BODY>" +
            "<div class='card'>" +
              htmlHeaderConLogo('PARTE DIARIO DE ACTIVIDADES', '') +
              "<table class='info-grid'>" +
                "<tr>" +
                  "<td style='width: 22%;'><span class='info-label'>C.U.I.T. Nro.</span><span class='info-value'>30-71573431-8</span></td>" +
                  "<td style='width: 30%;'><span class='info-label'>Cliente</span><span class='info-value'>LDC ARGENTINA S.A.</span></td>" +
                  "<td style='width: 22%;'><span class='info-label'>Fecha</span><span class='info-value'>" + formatearFecha(fechaParte) + "</span></td>" +
                  "<td style='width: 26%;'><span class='info-label'>Número de Proveedor Nro.</span><span class='info-value'>1490175</span></td>" +
                "</tr>" +
                "<tr>" +
                  "<td><span class='info-label'>Nº Contrato Cliente</span><span class='info-value'>" + nroContratoFinal + "</span></td>" +
                  "<td><span class='info-label'>Parte Nro.</span><span class='info-value' style='color:#d97706; font-size:13px;'>" + nroParte + "</span></td>" +
                  "<td colspan='2'></td>" +
                "</tr>" +
              "</table>" +
              "<table class='main-table'>" +
                "<colgroup>" +
                  "<col style='width: 4%;'><col style='width: 30%;'><col style='width: 8%;'><col style='width: 8%;'><col style='width: 8%;'><col style='width: 14%;'><col style='width: 20%;'><col style='width: 8%;'>" +
                "</colgroup>" +
                "<thead><tr>" +
                  "<th>ÍTEM</th><th class='desc-col'>DESCRIPCIÓN DEL SERVICIO</th><th>COMIENZO</th><th>FIN</th><th>TOTAL</th><th class='obs-col'>OBSERVACIONES</th><th class='ops-col'>OPERARIOS INTERVINIENTES</th><th>TERMINÓ TAREA</th>" +
                "</tr></thead><tbody>";

          for (var idx = 0; idx < items.length; idx++) {
            var it = items[idx];
            var hIni = it.horaComienzo || '08:00';
            var hFin = it.horaFin || '17:00';
            var partsIni = hIni.split(':').map(Number);
            var partsFin = hFin.split(':').map(Number);
            var diffMin = (partsFin[0] * 60 + partsFin[1]) - (partsIni[0] * 60 + partsIni[1]);
            if (diffMin < 0) diffMin += 24 * 60;
            var hsEfectivas = diffMin / 60;
            var hsProp = (hsEfectivas > 0 ? (hsEfectivas * (11 / 9)) : 0).toFixed(2);

            var opIntervinientes = "";
            if (operarios && operarios.length > 0) {
              operarios.forEach(function(op) {
                var oNom = op.nombre || op.nombre_apellido || "Operario";
                var oCat = op.categoria || op.cat || op.abreviacion || "S";
                opIntervinientes += "<div style='font-size: 8.5px; margin-bottom: 2px;'>✓ " + oNom + " <b style='color:#b45309;'>[" + oCat + "]</b></div>";
              });
            }

            htmlTemplate += "<tr>" +
              "<td class='center-cell' style='font-weight:bold;'>" + (it.id || (idx + 1)) + "</td>" +
              "<td class='desc-col'>" + (it.descripcion || '---') + "</td>" +
              "<td class='center-cell'>" + hIni + "</td>" +
              "<td class='center-cell'>" + hFin + "</td>" +
              "<td class='center-cell' style='font-weight:900; color:#b45309; background-color:#fef3c7;'>" + hsProp + " hs</td>" +
              "<td class='desc-col' style='background-color:#fef9c3;'>" + (it.observaciones || '---') + "</td>" +
              "<td class='desc-col'>" + opIntervinientes + "</td>" +
              "<td class='center-cell'><span style='background-color: #059669; color: white; padding: 3px 8px; border-radius: 4px; font-weight: 800; font-size: 8.5px;'>" + (it.terminoTarea || 'SI') + "</span></td>" +
              "</tr>";
          }

          htmlTemplate += "</tbody></table>" +
              "<table class='summary-box avoid-break'><tr>" +
                "<td style='padding: 12px; vertical-align: middle; border-right: 1px solid #fcd34d;'>" +
                  "<div style='font-weight: 800; color: #451a03; font-size: 10px; margin-bottom: 8px;'>Horas Totales por Especialidad (Categoría):</div><div>" + etiquetasCategoriasHTML + "</div>" +
                "</td>" +
                "<td style='text-align: right; width: 220px; background-color: #f59e0b; padding: 12px 20px;'>" +
                  "<div style='font-size: 10px; font-weight: 900; text-transform: uppercase; color: #78350f;'>GRAN TOTAL HORAS HOMBRE</div>" +
                  "<div style='font-size: 22px; font-weight: 900; color: #0f172a;'>" + parseFloat(totalHorasSuma).toFixed(2) + " <span style='font-size: 12px;'>hs</span></div>" +
                "</td>" +
              "</tr></table>" +
              "<table class='sig-outer avoid-break'><tr>" +
                "<td class='sig-box'><div class='sig-header'>RESPONSABLE PROVEEDOR</div><div class='sig-body'>" +
                  "<div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>CARGO:</div><div class='input-line'>" + proveedorInfo.cargo + "</div>" +
                  "<div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>NOMBRE Y APELLIDO:</div><div class='input-line'>" + proveedorInfo.nombre + "</div>" +
                  "<div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>FIRMA:</div><div class='input-line' style='color:#059669; font-family: monospace; letter-spacing: 4px;'>••••••</div>" +
                "</div></td>" +
                "<td class='sig-box'><div class='sig-header'>RESPONSABLE CLIENTE</div><div class='sig-body'>" +
                  "<div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>CARGO:</div><div class='input-line'>" + clienteInfo.cargo + "</div>" +
                  "<div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>NOMBRE Y APELLIDO:</div><div class='input-line'>" + clienteInfo.nombre + "</div>" +
                  "<div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>FIRMA:</div><div class='input-line' style='color:#059669; font-family: monospace; letter-spacing: 4px;'>••••••</div>" +
                "</div></td>" +
              "</tr></table>" +
            "</div></BODY></HTML>";

          var nombreCarpetaDrive = "Partes Diarios SICE";
          var folders = DriveApp.getFoldersByName(nombreCarpetaDrive);
          var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(nombreCarpetaDrive);

          var nombreArchivoPdf = "Parte_SICE_" + nroParte + "_" + new Date().getTime() + ".pdf";
          var htmlOutput = HtmlService.createHtmlOutput(htmlTemplate);
          var pdfBlob = htmlOutput.getAs('application/pdf').setName(nombreArchivoPdf);
          var pdfFile = folder.createFile(pdfBlob);

          try { pdfFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (errShare) {}

          var pdfUrl = pdfFile.getUrl();
          return responderJSON({ success: true, pdfUrl: pdfUrl, url: pdfUrl, pdf_url: pdfUrl, nro: nroParte, id: nuevoIdRep });

        } finally {
          lockParte.releaseLock();
        }
      } catch (pdfErr) {
        return responderJSON({ success: false, error: "Error al generar PDF: " + pdfErr.toString() });
      }
    }

    if (accion === 'guardar_certificado_horas') {
      try {
        var contratoId = payload.contrato_id || payload.contratoId || '';
        var contratoCodigo = payload.contrato_codigo || payload.contratoCodigo || '';
        var certificadoNro = String(payload.certificado_nro || payload.certificadoNro || '0001').padStart(4, '0');
        var fechaEmision = formatearFecha(payload.fecha_emision || payload.fecha || new Date().toISOString());
        var periodoDesde = formatearFecha(payload.periodo_desde || payload.periodoDesde || '---');
        var periodoHasta = formatearFecha(payload.periodo_hasta || payload.periodoHasta || '---');
        var clienteInfoCert = payload.cliente || '---';
        var respProveedor = payload.responsable_proveedor || payload.proveedor || {};
        var respCliente = payload.responsable_cliente || payload.clienteResp || {};
        var totalGeneralMonto = payload.total_general || payload.totalGeneral || 0;
        var filasDesglose = payload.desgloseCategorias || payload.desglose_categorias || payload.filas || [];

        var provNombre = respProveedor.nombre || respProveedor.nombre_apellido || '---';
        var provCargo = respProveedor.cargo || '---';
        var cliNombre = respCliente.nombre || respCliente.nombre_apellido || '---';
        var cliCargo = respCliente.cargo || '---';
        var nroContratoClienteReal = payload.nro_contrato_cliente || payload.contrato_nro_cliente || '';
        if (!nroContratoClienteReal) nroContratoClienteReal = contratoCodigo || contratoId || "---";

        var tablaFilasHtml = "";
        if (Array.isArray(filasDesglose) && filasDesglose.length > 0) {
          filasDesglose.forEach(function(f, idx) {
            tablaFilasHtml += "<tr>" +
              "<td class='center-cell' style='font-weight: bold; color: #475569;'>" + (idx + 1) + "</td>" +
              "<td class='center-cell' style='color: #334155;'>" + formatearFecha(f.fecha) + "</td>" +
              "<td class='center-cell' style='font-weight: bold; color: #1e293b;'>" + (f.nroParte || '---') + "</td>" +
              "<td class='center-cell' style='font-weight: 800; color: #b45309;'>" + (f.categoria || f.clasificacion || f.categoriaHH || 'General') + "</td>" +
              "<td class='center-cell' style='font-weight: bold; color: #0f172a;'>" + parseFloat(f.totalHoras || 0).toLocaleString('es-AR') + "</td>" +
              "<td class='num-cell' style='color: #334155;'>$ " + Number(f.valorHora || 0).toLocaleString('es-AR') + "</td>" +
              "<td class='num-cell' style='font-weight: 900; color: #0f172a;'>$ " + Number(f.valorTotal || 0).toLocaleString('es-AR') + "</td>" +
            "</tr>";
          });
        } else {
          tablaFilasHtml += "<tr><td colspan='7' style='padding: 20px; text-align: center; color: #94a3b8;'>No hay partes diarios/categorías detalladas.</td></tr>";
        }

        var htmlTemplateHH = "<HTML><HEAD><META charset='utf-8'><style>" + cssBasePDF() + "</style></HEAD><BODY>" +
          "<div class='card'>" +
            htmlHeaderConLogo('CERTIFICADO MENSUAL DE HORAS HOMBRE', 'Certificado Nro.: <span style="border: 1px solid #cbd5e1; padding: 3px 10px; border-radius: 4px; font-weight: 900; background-color: #fef9c3; color: #b45309; font-size: 13px;">' + certificadoNro + '</span>') +
            "<table class='info-grid'><tr>" +
              "<td style='width: 40%;'><span class='info-label'>Cliente</span><span class='info-value'>" + clienteInfoCert + "</span></td>" +
              "<td style='width: 30%;'><span class='info-label'>C.U.I.T. Nro.</span><span class='info-value'>30-71573431-8</span></td>" +
              "<td style='width: 30%;'><span class='info-label'>Número de Proveedor Nro.</span><span class='info-value'>1490175</span></td>" +
            "</tr><tr>" +
              "<td><span class='info-label'>Contrato Nro. (Cliente)</span><span class='info-value'>" + nroContratoClienteReal + "</span></td>" +
              "<td><span class='info-label'>Fecha Emisión</span><span class='info-value'>" + fechaEmision + "</span></td>" +
              "<td></td>" +
            "</tr></table>" +
            "<div style='border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; margin-bottom: 12px; font-size: 10px; color: #334155; background-color: #f8fafc;'>" +
              "<span style='font-weight: 900; color: #0f172a; margin-right: 15px;'>PERÍODO:</span> DESDE <span style='border: 1px solid #cbd5e1; padding: 3px 10px; border-radius: 4px; font-weight: bold; margin: 0 10px; background: #fff;'>" + periodoDesde + "</span> HASTA <span style='border: 1px solid #cbd5e1; padding: 3px 10px; border-radius: 4px; font-weight: bold; margin-left: 10px; background: #fff;'>" + periodoHasta + "</span>" +
            "</div>" +
            "<table class='main-table'>" +
              "<colgroup><col style='width: 5%;'><col style='width: 15%;'><col style='width: 12%;'><col style='width: 15%;'><col style='width: 12%;'><col style='width: 18%;'><col style='width: 23%;'></colgroup>" +
              "<thead><tr><th>ÍTEM</th><th>FECHA (DD/MM/AAAA)</th><th>NRO PARTE</th><th>CATEGORÍA HH</th><th>TOTAL HORAS</th><th>VALOR HORA ($)</th><th>VALOR TOTAL ($)</th></tr></thead><tbody>" + tablaFilasHtml + "</tbody>" +
            "</table>" +
            "<div class='total-band avoid-break'>TOTAL GENERAL A CERTIFICAR:<span class='total-amount'>$ " + Number(totalGeneralMonto).toLocaleString('es-AR') + "</span></div>" +
            "<table class='sig-outer avoid-break'><tr>" +
              "<td class='sig-box'><div class='sig-header'>RESPONSABLE PROVEEDOR</div><div class='sig-body'>" +
                "<div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>CARGO:</div><div class='input-line'>" + provCargo + "</div>" +
                "<div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>NOMBRE Y APELLIDO:</div><div class='input-line'>" + provNombre + "</div>" +
                "<div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>FIRMA:</div><div class='input-line' style='color:#059669; font-family: monospace; letter-spacing: 4px;'>••••••</div>" +
              "</div></td>" +
              "<td class='sig-box'><div class='sig-header'>RESPONSABLE CLIENTE</div><div class='sig-body'>" +
                "<div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>CARGO:</div><div class='input-line'>" + cliCargo + "</div>" +
                "<div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>NOMBRE Y APELLIDO:</div><div class='input-line'>" + cliNombre + "</div>" +
                "<div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>FIRMA:</div><div class='input-line' style='color:#059669; font-family: monospace; letter-spacing: 4px;'>••••••</div>" +
              "</div></td>" +
            "</tr></table></div></BODY></HTML>";

        var nombreCarpetaDriveHH = payload.carpetaDestino || "Certificados Horas";
        var foldersDriveHH = DriveApp.getFoldersByName(nombreCarpetaDriveHH);
        var folderDriveHH = foldersDriveHH.hasNext() ? foldersDriveHH.next() : DriveApp.createFolder(nombreCarpetaDriveHH);

        var nombreArchivoPdfHH = "CertificadoHH_" + nroContratoClienteReal + "_" + certificadoNro + "_" + new Date().getTime() + ".pdf";
        var pdfBlobHH = HtmlService.createHtmlOutput(htmlTemplateHH).getAs('application/pdf').setName(nombreArchivoPdfHH);
        var pdfFileHH = folderDriveHH.createFile(pdfBlobHH);

        try { pdfFileHH.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}

        return responderJSON({ success: true, pdfUrl: pdfFileHH.getUrl(), url: pdfFileHH.getUrl(), pdf_url: pdfFileHH.getUrl(), certificado_nro: certificadoNro });

      } catch (errHH) {
        return responderJSON({ success: false, error: "Error procesando Certificado HH: " + errHH.toString() });
      }
    }

    if (accion === 'guardar_certificado_materiales') {
      try {
        var contratoIdMat = payload.contrato_id || payload.contratoId || '';
        var contratoCodigoMat = payload.contrato_codigo || payload.contratoCodigo || '';
        var certificadoNroMat = String(payload.certificado_nro || payload.certificadoNro || '0001').padStart(4, '0');
        var fechaEmisionMat = formatearFecha(payload.fecha_emision || payload.fecha || new Date().toISOString());
        var periodoDesdeMat = formatearFecha(payload.periodo_desde || payload.periodoDesde || '---');
        var periodoHastaMat = formatearFecha(payload.periodo_hasta || payload.periodoHasta || '---');
        var clienteInfoMat = payload.cliente || '---';
        var respProveedorMat = payload.responsable_proveedor || {};
        var respClienteMat = payload.responsable_cliente || {};
        var feeMaterialesMat = Number(payload.fee_materiales || 0);
        var totalGeneralMat = Number(payload.total_general || 0);
        var filasFacturas = payload.detalle_filas || payload.filas || [];

        var provNombreMat = respProveedorMat.nombre || '---';
        var provCargoMat = respProveedorMat.cargo || '---';
        var cliNombreMat = respClienteMat.nombre || '---';
        var cliCargoMat = respClienteMat.cargo || '---';
        var nroContratoClienteMat = payload.nro_contrato_cliente || payload.contrato_nro_cliente || '';
        if (!nroContratoClienteMat) nroContratoClienteMat = contratoCodigoMat || contratoIdMat || '---';

        var tablaFacturasHtml = '';
        if (Array.isArray(filasFacturas) && filasFacturas.length > 0) {
          filasFacturas.forEach(function(f, idx) {
            var montoSinIva = Number(f.monto_sin_iva || f.subtotal || 0);
            var factor = Number(f.factor || 1);
            var montoConFactor = Number(f.monto_con_factor || (montoSinIva * factor));
            tablaFacturasHtml += "<tr>" +
              "<td class='center-cell' style='font-weight: bold; color: #475569;'>" + (idx + 1) + "</td>" +
              "<td class='center-cell' style='color: #334155;'>" + formatearFecha(f.fecha) + "</td>" +
              "<td class='center-cell' style='font-weight: 800; color: #b45309;'>#" + (f.nFactura || 'S/N') + "</td>" +
              "<td class='desc-col' style='color: #1e293b; font-weight: 600;'>" + (f.proveedor || '---') + "</td>" +
              "<td class='num-cell' style='color: #334155;'>$ " + montoSinIva.toLocaleString('es-AR', { maximumFractionDigits: 2 }) + "</td>" +
              "<td class='center-cell' style='font-family: monospace; font-weight: 800; color: #047857;'>" + factor.toFixed(4) + "</td>" +
              "<td class='num-cell' style='font-weight: 900; color: #0f172a;'>$ " + montoConFactor.toLocaleString('es-AR', { maximumFractionDigits: 2 }) + "</td>" +
            "</tr>";
          });
        } else {
          tablaFacturasHtml = "<tr><td colspan='7' style='padding: 20px; text-align: center; color: #94a3b8;'>No hay facturas cargadas.</td></tr>";
        }

        var htmlTemplateMat = "<HTML><HEAD><META charset='utf-8'><style>" + cssBasePDF() + "</style></HEAD><BODY>" +
          "<div class='card'>" +
            htmlHeaderConLogo('CERTIFICADO MENSUAL DE MATERIALES', 'Certificado Nro.: <span style="border: 1px solid #cbd5e1; padding: 3px 10px; border-radius: 4px; font-weight: 900; background-color: #fef9c3; color: #b45309; font-size: 13px;">' + certificadoNroMat + '</span>') +
            "<table class='info-grid'><tr>" +
              "<td style='width: 40%;'><span class='info-label'>Cliente</span><span class='info-value'>" + clienteInfoMat + "</span></td>" +
              "<td style='width: 30%;'><span class='info-label'>C.U.I.T. Nro.</span><span class='info-value'>30-71573431-8</span></td>" +
              "<td style='width: 30%;'><span class='info-label'>Número de Proveedor Nro.</span><span class='info-value'>1490175</span></td>" +
            "</tr><tr>" +
              "<td><span class='info-label'>Contrato Nro. (Cliente)</span><span class='info-value'>" + nroContratoClienteMat + "</span></td>" +
              "<td><span class='info-label'>Fecha Emisión</span><span class='info-value'>" + fechaEmisionMat + "</span></td>" +
              "<td><span class='info-label'>Fee Materiales</span><span class='info-value' style='color:#047857;'>" + feeMaterialesMat.toFixed(2) + " %</span></td>" +
            "</tr></table>" +
            "<div style='border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; margin-bottom: 12px; font-size: 10px; color: #334155; background-color: #f8fafc;'>" +
              "<span style='font-weight: 900; color: #0f172a; margin-right: 15px;'>PERÍODO:</span> DESDE <span style='border: 1px solid #cbd5e1; padding: 3px 10px; border-radius: 4px; font-weight: bold; margin: 0 10px; background: #fff;'>" + periodoDesdeMat + "</span> HASTA <span style='border: 1px solid #cbd5e1; padding: 3px 10px; border-radius: 4px; font-weight: bold; margin-left: 10px; background: #fff;'>" + periodoHastaMat + "</span>" +
            "</div>" +
            "<table class='main-table'>" +
              "<colgroup><col style='width: 5%;'><col style='width: 12%;'><col style='width: 12%;'><col style='width: 30%;'><col style='width: 15%;'><col style='width: 10%;'><col style='width: 16%;'></colgroup>" +
              "<thead><tr><th>ÍTEM</th><th>FECHA</th><th>NRO FC</th><th class='desc-col'>PROVEEDOR</th><th>MONTO SIN IVA</th><th>FACTOR</th><th>MONTO CON FACTOR (= TOTAL)</th></tr></thead><tbody>" + tablaFacturasHtml + "</tbody>" +
            "</table>" +
            "<div class='total-band avoid-break'>TOTAL GENERAL A CERTIFICAR:<span class='total-amount'>$ " + totalGeneralMat.toLocaleString('es-AR', { maximumFractionDigits: 2 }) + "</span></div>" +
            "<table class='sig-outer avoid-break'><tr>" +
              "<td class='sig-box'><div class='sig-header'>RESPONSABLE PROVEEDOR</div><div class='sig-body'>" +
                "<div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>CARGO:</div><div class='input-line'>" + provCargoMat + "</div>" +
                "<div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>NOMBRE Y APELLIDO:</div><div class='input-line'>" + provNombreMat + "</div>" +
                "<div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>FIRMA:</div><div class='input-line' style='color:#059669; font-family: monospace; letter-spacing: 4px;'>••••••</div>" +
              "</div></td>" +
              "<td class='sig-box'><div class='sig-header'>RESPONSABLE CLIENTE</div><div class='sig-body'>" +
                "<div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>CARGO:</div><div class='input-line'>" + cliCargoMat + "</div>" +
                "<div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>NOMBRE Y APELLIDO:</div><div class='input-line'>" + cliNombreMat + "</div>" +
                "<div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>FIRMA:</div><div class='input-line' style='color:#059669; font-family: monospace; letter-spacing: 4px;'>••••••</div>" +
              "</div></td>" +
            "</tr></table></div></BODY></HTML>";

        var nombreCarpetaDriveMat = payload.carpetaDestino || "Certificados Materiales";
        var foldersDriveMat = DriveApp.getFoldersByName(nombreCarpetaDriveMat);
        var folderDriveMat = foldersDriveMat.hasNext() ? foldersDriveMat.next() : DriveApp.createFolder(nombreCarpetaDriveMat);

        var nombreArchivoPdfMat = "CertificadoMat_" + nroContratoClienteMat + "_" + certificadoNroMat + "_" + new Date().getTime() + ".pdf";
        var pdfBlobMat = HtmlService.createHtmlOutput(htmlTemplateMat).getAs('application/pdf').setName(nombreArchivoPdfMat);
        var pdfFileMat = folderDriveMat.createFile(pdfBlobMat);

        try { pdfFileMat.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}

        return responderJSON({ success: true, pdfUrl: pdfFileMat.getUrl(), url: pdfFileMat.getUrl(), pdf_url: pdfFileMat.getUrl(), certificado_nro: certificadoNroMat });

      } catch (errMat) {
        return responderJSON({ success: false, error: "Error procesando Certificado Materiales: " + errMat.toString() });
      }
    }

    if (accion === 'guardarCertificado') {
      try {
        var presupuestoId = payload.presupuestoId || payload.presupuesto_id || payload.presupuesto || '';

        if (!presupuestoId || String(presupuestoId).trim() === '') {
          return responderJSON({ success: false, error: "ERROR CRITICO: presupuesto_id llegó vacío." });
        }

        var certificadoNro = payload.certificadoNro || payload.certificado_nro || '';
        var fechaCert = formatearFecha(payload.fecha || new Date().toISOString().split('T')[0]);
        var clienteInfoCert = payload.cliente || '';
        var proveedorInfoCert = payload.proveedor || {};
        var obraNombre = payload.obra || '';
        var ordenCompra = payload.ordenCompra || payload.orden_compra || '';
        var filas = payload.filas || payload.items || [];
        var totalPeriodo = payload.totalPeriodo || payload.total_periodo || 0;
        var adelantoDescuento = payload.adelantoDescuento || payload.adelanto_descuento || 0;
        var adicionales = payload.adicionales || 0;
        var redeterminacion = payload.redeterminacion || 0;
        var totalGeneral = payload.totalGeneral || payload.total_general || 0;

        var proveedorNombreTexto = payload.proveedor_nombre || payload.proveedorNombre || (typeof proveedorInfoCert === 'object' ? (proveedorInfoCert.nombre || proveedorInfoCert.responsable || proveedorInfoCert.nombre_apellido) : '') || '---';
        var proveedorCargoTexto = payload.proveedor_cargo || payload.proveedorCargo || (typeof proveedorInfoCert === 'object' ? proveedorInfoCert.cargo : '') || '---';

        var hojaPresupuestosLook = null, hojaObrasLook = null, hojaClientesLook = null;
        for (var sLook = 0; sLook < sheets.length; sLook++) {
          var sNameClean = limpiar(sheets[sLook].getName());
          if (sNameClean === 'presupuestos') hojaPresupuestosLook = sheets[sLook];
          if (sNameClean === 'obras') hojaObrasLook = sheets[sLook];
          if (sNameClean === 'clientes') hojaClientesLook = sheets[sLook];
        }

        var clienteNombreReal = "", clienteContactoReal = "", sheetCargoClienteVal = "", obraIdRelacionado = "", presupuestoPreciosMap = {};

        if (presupuestoId && hojaPresupuestosLook) {
          var pValues = hojaPresupuestosLook.getDataRange().getValues();
          if (pValues.length > 1) {
            var pHeaders = pValues[0].map(function(h) { return limpiar(h); });
            var pIdIdx = pHeaders.indexOf('id') !== -1 ? pHeaders.indexOf('id') : 0;
            var pObraIdIdx = pHeaders.indexOf('obraid') !== -1 ? pHeaders.indexOf('obraid') : 3;
            var pOcIdx = -1, pCliResp = -1, pCliCargoIdx = -1, pProvResp = -1, pItemsIdx = -1;

            for (var hi = 0; hi < pHeaders.length; hi++) {
              var h = pHeaders[hi];
              if (h.indexOf('ordencompra') !== -1 || h.indexOf('nroorden') !== -1) pOcIdx = hi;
              if (h.indexOf('clienteresponsable') !== -1 || h.indexOf('responsablecliente') !== -1 || h.indexOf('clientenombre') !== -1 || h.indexOf('contacto') !== -1) pCliResp = hi;
              if (h.indexOf('cargocliente') !== -1 || h.indexOf('clientecargo') !== -1) pCliCargoIdx = hi;
              if (h.indexOf('proveedorresponsable') !== -1 || h.indexOf('responsableproveedor') !== -1 || h.indexOf('proveedornombre') !== -1) pProvResp = hi;
              if (h.indexOf('item') !== -1 || h.indexOf('detalle') !== -1 || h.indexOf('rubro') !== -1 || h.indexOf('cuerpo') !== -1 || h.indexOf('filas') !== -1 || h.indexOf('json') !== -1) pItemsIdx = hi;
            }

            for (var pr = 1; pr < pValues.length; pr++) {
              if (String(pValues[pr][pIdIdx]).trim() === String(presupuestoId).trim()) {
                obraIdRelacionado = pValues[pr][pObraIdIdx];
                if (!ordenCompra && pOcIdx !== -1 && pValues[pr][pOcIdx]) ordenCompra = pValues[pr][pOcIdx];
                if (pCliResp !== -1 && pValues[pr][pCliResp]) clienteContactoReal = String(pValues[pr][pCliResp]);
                if (pCliCargoIdx !== -1 && pValues[pr][pCliCargoIdx]) sheetCargoClienteVal = String(pValues[pr][pCliCargoIdx]);
                if (pProvResp !== -1 && pValues[pr][pProvResp]) proveedorNombreTexto = String(pValues[pr][pProvResp]);
                
                if (pItemsIdx !== -1 && pValues[pr][pItemsIdx]) {
                  try {
                    var parsedPresItems = typeof pValues[pr][pItemsIdx] === 'string' ? JSON.parse(pValues[pr][pItemsIdx]) : pValues[pr][pItemsIdx];
                    if (Array.isArray(parsedPresItems)) {
                      parsedPresItems.forEach(function(pItem, pIdx) {
                        var rNom = limpiar(pItem.nombre || pItem.rubro || '');
                        var rTot = Number(pItem.totalRubro || pItem.total || pItem.subtotal || 0);
                        if (rNom) presupuestoPreciosMap['rubro_' + rNom] = rTot;
                        if (pItem.tareasFilas && Array.isArray(pItem.tareasFilas)) {
                          pItem.tareasFilas.forEach(function(tItem, tIdx) {
                            var tNom = limpiar(tItem.tarea || tItem.descripcion || '');
                            var tTot = Number(tItem.totalItem || tItem.total || tItem.subtotal || (Number(tItem.cant || tItem.cantidad || 0) * Number(tItem.precioUnitario || tItem.precio_unitario || 0)) || 0);
                            if (tNom) presupuestoPreciosMap['tarea_' + tNom] = tTot;
                            presupuestoPreciosMap['idx_' + pIdx + '_' + tIdx] = tTot;
                          });
                        }
                      });
                    }
                  } catch (e) {}
                }
                break;
              }
            }
          }
        }

        if (obraIdRelacionado && hojaObrasLook) {
          var oValues = hojaObrasLook.getDataRange().getValues();
          if (oValues.length > 1) {
            var oHeaders = oValues[0].map(function(h) { return limpiar(h); });
            var oIdIdx = oHeaders.indexOf('id') !== -1 ? oHeaders.indexOf('id') : 0;
            var oClienteIdIdx = oHeaders.indexOf('clienteid') !== -1 ? oHeaders.indexOf('clienteid') : 3;
            var oNombreObraIdx = oHeaders.indexOf('nombre');
            for (var or = 1; or < oValues.length; or++) {
              if (String(oValues[or][oIdIdx]) === String(obraIdRelacionado)) {
                var clienteIdEncontrado = oValues[or][oClienteIdIdx];
                if (!obraNombre && oNombreObraIdx !== -1) obraNombre = oValues[or][oNombreObraIdx];
                if (clienteIdEncontrado && hojaClientesLook) {
                  var cValues = hojaClientesLook.getDataRange().getValues();
                  if (cValues.length > 1) {
                    var cHeaders = cValues[0].map(function(h) { return limpiar(h); });
                    var cIdIdx = cHeaders.indexOf('id') !== -1 ? cHeaders.indexOf('id') : 0;
                    var cRazonSocialIdx = cHeaders.indexOf('razonsocial') !== -1 ? cHeaders.indexOf('razonsocial') : 2;
                    var cContactoIdx = -1;
                    for (var ch = 0; ch < cHeaders.length; ch++) {
                      if (cHeaders[ch].indexOf('contacto') !== -1 || cHeaders[ch].indexOf('responsable') !== -1 || cHeaders[ch].indexOf('nombre') !== -1) { cContactoIdx = ch; break; }
                    }
                    for (var cr = 1; cr < cValues.length; cr++) {
                      if (String(cValues[cr][cIdIdx]) === String(clienteIdEncontrado)) {
                        clienteNombreReal = String(cValues[cr][cRazonSocialIdx] || '');
                        if (!clienteContactoReal && cContactoIdx !== -1 && cValues[cr][cContactoIdx]) clienteContactoReal = String(cValues[cr][cContactoIdx]);
                        break;
                      }
                    }
                  }
                }
                break;
              }
            }
          }
        }

        if (!clienteNombreReal && clienteInfoCert) {
          if (typeof clienteInfoCert === 'object') {
            clienteNombreReal = clienteInfoCert.nombre || clienteInfoCert.razon_social || clienteInfoCert.empresa || '';
            clienteContactoReal = clienteInfoCert.contacto || clienteInfoCert.responsable || clienteInfoCert.nombre_contacto || clienteInfoCert.nombre || '';
          } else { clienteNombreReal = String(clienteInfoCert); }
        }

        var nombreEmpresaCliente = clienteNombreReal || "---";
        var clienteNombreTexto = clienteContactoReal || "---";
        var clienteCargoTexto = sheetCargoClienteVal || payload.cliente_cargo || payload.clienteCargo || (typeof clienteInfoCert === 'object' ? clienteInfoCert.cargo : '') || "---";

        if (Array.isArray(filas) && filas.length > 0) {
          filas.forEach(function(rubro, rIdx) {
            var rKey = limpiar(rubro.nombre || rubro.rubro || '');
            var presupuestoRubroTotal = presupuestoPreciosMap['rubro_' + rKey] || Number(rubro.totalRubro || rubro.total || 0);
            var sumaTareasPresupuesto = 0;
            if (rubro.tareasFilas && Array.isArray(rubro.tareasFilas)) {
              rubro.tareasFilas.forEach(function(t, tIdx) {
                var tKey = limpiar(t.tarea || t.descripcion || '');
                var precioPresupuestoTarea = presupuestoPreciosMap['tarea_' + tKey] || presupuestoPreciosMap['idx_' + rIdx + '_' + tIdx] || Number(t.totalItem || t.total || 0);
                if (precioPresupuestoTarea > 0) t.totalItem = precioPresupuestoTarea;
                else if (t.cant && t.precioUnitario) t.totalItem = Number(t.cant) * Number(t.precioUnitario);
                else if (t.cantidad && t.precio_unitario) t.totalItem = Number(t.cantidad) * Number(t.precio_unitario);
                sumaTareasPresupuesto += Number(t.totalItem || 0);
              });
            }
            if (presupuestoRubroTotal > 0) rubro.totalRubro = presupuestoRubroTotal;
            else if (sumaTareasPresupuesto > 0) rubro.totalRubro = sumaTareasPresupuesto;
          });
        }

        var itemsHtml = "";
        var filasParsed = typeof filas === 'string' ? JSON.parse(filas) : filas;

        if (Array.isArray(filasParsed) && filasParsed.length > 0) {
          itemsHtml = "<table class='main-table' style='table-layout: fixed;'><colgroup><col style='width: 4%;'><col style='width: 30%;'><col style='width: 4%;'><col style='width: 4%;'><col style='width: 9%;'><col style='width: 4.5%;'><col style='width: 9%;'><col style='width: 4.5%;'><col style='width: 9%;'><col style='width: 4.5%;'><col style='width: 9%;'></colgroup>" +
            "<thead><tr style='background-color: #0f172a; color: #ffffff; font-size: 7.5px; font-weight: 800; text-transform: uppercase;'>" +
            "<th align='center' style='padding: 6px 3px;' rowspan='2'>Ítem</th><th class='desc-col' style='padding: 6px 5px;' rowspan='2'>Descripción del Rubro / Tarea</th><th align='center' style='padding: 6px 2px;' rowspan='2'>Und</th><th align='right' style='padding: 6px 2px;' rowspan='2'>Cant.</th><th align='right' style='padding: 6px 4px;' rowspan='2'>Total Cotizado</th>" +
            "<th align='center' style='padding: 3px 2px; background-color: #334155;' colspan='2'>ANTERIOR</th><th align='center' style='padding: 3px 2px; background-color: #334155;' colspan='2'>ACTUAL (PERÍODO)</th><th align='center' style='padding: 3px 2px; background-color: #334155;' colspan='2'>ACUMULADO</th>" +
            "</tr><tr style='background-color: #334155; color: #ffffff; font-size: 7px; font-weight: 700;'><th align='center' style='padding: 3px;'>%</th><th align='right' style='padding: 3px;'>Importe ($)</th><th align='center' style='padding: 3px;'>%</th><th align='right' style='padding: 3px;'>Importe ($)</th><th align='center' style='padding: 3px;'>%</th><th align='right' style='padding: 3px;'>Importe ($)</th></tr></thead><tbody>";

          filasParsed.forEach(function(rubro) {
            var rIdx = Number(rubro.rIdx) || 0;
            var totalRubro = Number(rubro.totalRubro || 0);
            var rubroAnterior = Number(rubro.rubroAnterior || 0);
            var rubroActual = Number(rubro.rubroActual || 0);
            var rubroAcumulado = rubroAnterior + rubroActual;
            var pctRubroAnterior = totalRubro > 0 ? Math.round((rubroAnterior / totalRubro) * 100) : 0;
            var pctRubroActual = totalRubro > 0 ? Math.round((rubroActual / totalRubro) * 100) : 0;
            var pctRubroAcumulado = totalRubro > 0 ? Math.round((rubroAcumulado / totalRubro) * 100) : 0;

            itemsHtml += "<tr class='rubro-block' style='font-weight: 900; color: #020617; font-size: 9px; border-top: 2px solid #94a3b8;'>" +
            "<td class='center-cell' style='background-color: #cbd5e1; border-right: 1px solid #94a3b8;'>" + (rIdx + 1) + "</td><td class='desc-col' colspan='3' style='background-color: #cbd5e1; border-right: 1px solid #94a3b8;'>" + String(rubro.nombre || '').toUpperCase() + "</td>" +
            "<td class='num-cell' style='background-color: #cbd5e1; border-right: 1px solid #94a3b8;'>$ " + totalRubro.toLocaleString('es-AR', { maximumFractionDigits: 0 }) + "</td><td class='center-cell' style='background-color: #cbd5e1; border-right: 1px solid #94a3b8;'>" + pctRubroAnterior + "%</td>" +
            "<td class='num-cell' style='background-color: #cbd5e1; border-right: 1px solid #94a3b8;'>$ " + rubroAnterior.toLocaleString('es-AR', { maximumFractionDigits: 0 }) + "</td><td class='center-cell' style='background-color: #cbd5e1; border-right: 1px solid #94a3b8;'>" + pctRubroActual + "%</td>" +
            "<td class='num-cell' style='background-color: #cbd5e1; border-right: 1px solid #94a3b8;'>$ " + rubroActual.toLocaleString('es-AR', { maximumFractionDigits: 0 }) + "</td><td class='center-cell' style='background-color: #cbd5e1; border-right: 1px solid #94a3b8;'>" + pctRubroAcumulado + "%</td>" +
            "<td class='num-cell' style='background-color: #cbd5e1;'>$ " + rubroAcumulado.toLocaleString('es-AR', { maximumFractionDigits: 0 }) + "</td></tr>";

            var tareasFilas = rubro.tareasFilas || rubro.tareas || [];
            if (Array.isArray(tareasFilas)) {
              tareasFilas.forEach(function(t) {
                var tIdx = Number(t.tIdx) || 0;
                var pctAnt = Number(t.pctAnterior || 0), impAnt = Number(t.impAnterior || 0), pctAct = Number(t.pctActual || 0), impAct = Number(t.impActual || 0);
                var pctAcum = Number(t.pctAcumulado || (pctAnt + pctAct)), impAcum = Number(t.impAcumulado || (impAnt + impAct));

                itemsHtml += "<tr style='background-color: #ffffff; font-size: 9px; border-bottom: 1px solid #e2e8f0;'>" +
                  "<td class='center-cell' style='border-right: 1px solid #e2e8f0; color: #475569; font-weight: bold;'>" + (rIdx + 1) + "." + (tIdx + 1) + "</td><td class='desc-col' style='border-right: 1px solid #e2e8f0; color: #1e293b;'>" + String(t.tarea || t.descripcion || '') + "</td>" +
                  "<td class='center-cell' style='border-right: 1px solid #e2e8f0; color: #64748b;'>" + String(t.unidad || 'un') + "</td><td class='num-cell' style='border-right: 1px solid #e2e8f0;'>" + Number(t.cant || t.cantidad || 0) + "</td>" +
                  "<td class='num-cell' style='border-right: 1px solid #e2e8f0; font-weight: bold;'>$ " + Number(t.totalItem || t.total || 0).toLocaleString('es-AR', { maximumFractionDigits: 0 }) + "</td><td class='center-cell' style='border-right: 1px solid #e2e8f0; color: #64748b;'>" + pctAnt + "%</td>" +
                  "<td class='num-cell' style='border-right: 1px solid #e2e8f0; color: #64748b;'>$ " + impAnt.toLocaleString('es-AR', { maximumFractionDigits: 0 }) + "</td><td class='center-cell' style='border-right: 1px solid #e2e8f0; font-weight: bold; background-color: #fffbeb;'>" + pctAct + "%</td>" +
                  "<td class='num-cell' style='border-right: 1px solid #e2e8f0; font-weight: bold; background-color: #fffbeb; color: #92400e;'>$ " + impAct.toLocaleString('es-AR', { maximumFractionDigits: 0 }) + "</td><td class='center-cell' style='border-right: 1px solid #e2e8f0; font-weight: bold;'>" + pctAcum + "%</td>" +
                  "<td class='num-cell' style='font-weight: bold;'>$ " + impAcum.toLocaleString('es-AR', { maximumFractionDigits: 0 }) + "</td></tr>";
              });
            }
          });
          itemsHtml += "</tbody></table>";
        }

        var htmlTemplateCert = "<HTML><HEAD><META charset='utf-8'><style>" + cssBasePDF() + "</style></HEAD><BODY><div class='card'>" +
            htmlHeaderConLogo('CERTIFICADO POR AVANCE DE OBRA', 'Certificado Nro.: ' + certificadoNro + (certificadoNro === '0' ? ' (Adelanto Financiero)' : '')) +
            "<table class='info-grid'><tr><td style='width: 50%;'><span class='info-label'>Cliente (Razón Social)</span><span class='info-value'>" + nombreEmpresaCliente + "</span></td><td style='width: 25%;'><span class='info-label'>Presupuesto Nro.</span><span class='info-value'>" + presupuestoId + "</span></td><td style='width: 25%;'><span class='info-label'>Fecha Emisión</span><span class='info-value'>" + fechaCert + "</span></td></tr>" +
            "<tr><td><span class='info-label'>Obra</span><span class='info-value'>" + obraNombre + "</span></td><td colspan='2'><span class='info-label'>Orden de Compra</span><span class='info-value'>" + ordenCompra + "</span></td></tr></table>" + itemsHtml +
            "<div class='avoid-break' style='background-color: #f8fafc; border: 2px solid #0f172a; border-radius: 10px; padding: 14px; margin-top: 12px;'>" +
            "<div style='font-weight: 900; font-size: 11px; text-transform: uppercase; color: #0f172a; border-bottom: 1px solid #cbd5e1; padding-bottom: 8px; margin-bottom: 12px;'>RESUMEN Y LIQUIDACIÓN FINANCIERA</div>" +
            "<table style='width: 100%; border-collapse: collapse; font-size: 10px;'><tr><td style='padding: 5px 0; color: #334155;'><b>Total Certificado Período (Actual):</b></td><td style='text-align: right; font-weight: 900; color: #0f172a;'>$ " + Number(totalPeriodo).toLocaleString('es-AR') + "</td></tr>" +
            "<tr><td style='padding: 5px 0; color: #334155;'><b>Descuento / Adelanto Financiero:</b></td><td style='text-align: right; font-weight: 900; color: #be123c;'>- $ " + Number(adelantoDescuento).toLocaleString('es-AR') + "</td></tr>" +
            "<tr><td style='padding: 5px 0; color: #334155;'><b>Adicionales Aprobados:</b></td><td style='text-align: right; font-weight: 900; color: #047857;'>$ " + Number(adicionales).toLocaleString('es-AR') + "</td></tr>" +
            "<tr><td style='padding: 5px 0; color: #334155;'><b>Redeterminación de Precio:</b></td><td style='text-align: right; font-weight: 900; color: #0f172a;'>$ " + Number(redeterminacion).toLocaleString('es-AR') + "</td></tr></table>" +
            "<div class='total-band' style='margin-top: 12px; margin-bottom: 0; text-align: right;'><span>TOTAL GENERAL A CERTIFICAR:</span><span class='total-amount'>$ " + Number(totalGeneral).toLocaleString('es-AR') + "</span></div></div>" +
            "<table class='sig-outer avoid-break'><tr><td class='sig-box'><div class='sig-header'>RESPONSABLE PROVEEDOR</div><div class='sig-body'><span class='info-label'>CARGO</span><div class='input-line'>" + proveedorCargoTexto + "</div><span class='info-label'>NOMBRE Y APELLIDO</span><div class='input-line'>" + proveedorNombreTexto + "</div><span class='info-label'>FIRMA</span><div class='input-line' style='color:#059669; font-family: monospace; letter-spacing: 3px; font-weight: bold;'>••••••</div></div></td>" +
            "<td class='sig-box'><div class='sig-header'>RESPONSABLE CLIENTE</div><div class='sig-body'><span class='info-label'>CARGO</span><div class='input-line'>" + clienteCargoTexto + "</div><span class='info-label'>NOMBRE Y APELLIDO</span><div class='input-line'>" + clienteNombreTexto + "</div><span class='info-label'>FIRMA</span><div class='input-line' style='color:#059669; font-family: monospace; letter-spacing: 3px; font-weight: bold;'>••••••</div></div></td></tr></table></div></BODY></HTML>";

        var carpetaCertName = "Certificados de Obra";
        var foldersCert = DriveApp.getFoldersByName(carpetaCertName);
        var folderCert = foldersCert.hasNext() ? foldersCert.next() : DriveApp.createFolder(carpetaCertName);

        var nombreArchivoPdfCert = "Certificado_" + certificadoNro + "_" + new Date().getTime() + ".pdf";
        var pdfBlobCert = HtmlService.createHtmlOutput(htmlTemplateCert).getAs('application/pdf').setName(nombreArchivoPdfCert);
        var pdfFileCert = folderCert.createFile(pdfBlobCert);

        try { pdfFileCert.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (eShare) {}

        return responderJSON({ success: true, pdfUrl: pdfFileCert.getUrl(), url: pdfFileCert.getUrl(), pdf_url: pdfFileCert.getUrl() });

      } catch (certErr) {
        return responderJSON({ success: false, error: "Error al procesar certificado: " + certErr.toString() });
      }
    }

    // 🔑 ACCIÓN CORREGIDA PARA LA IA DESDE EL FRONTEND
    if (accion === 'procesarFacturaConAI') {
      var base64String = payload.base64;
      var mimeType = payload.mimeType || "application/pdf";

      if (!base64String) {
        return responderJSON({ success: false, error: "No se recibió el archivo (base64 vacío)." });
      }

      var resultadoIA = obtenerDatosFacturaConIA(base64String, mimeType);
      
      if (resultadoIA.success) {
        return responderJSON({ success: true, ...resultadoIA.data });
      } else {
        return responderJSON({ success: false, error: resultadoIA.error });
      }
    }

    if (accion === 'regenerar_pdf_certificado') {
      try {
        var tipoRegen = String(payload.tipo || '').toLowerCase();

        if (tipoRegen === 'hh' || tipoRegen === 'horas_hombre') {
          var certificadoNro = String(payload.certificado_nro || '0001').padStart(4, '0');
          var fechaEmision = formatearFecha(payload.fecha_emision || '');
          var periodoDesde = formatearFecha(payload.periodo_desde || '---');
          var periodoHasta = formatearFecha(payload.periodo_hasta || '---');
          var clienteInfoCert = payload.cliente || '---';
          var respProveedor = payload.responsable_proveedor || {};
          var respCliente = payload.responsable_cliente || {};
          var totalGeneralMonto = payload.total_general || 0;
          var filasDesglose = payload.detalle_filas || [];

          var provNombre = respProveedor.nombre || '---';
          var provCargo = respProveedor.cargo || '---';
          var cliNombre = respCliente.nombre || '---';
          var cliCargo = respCliente.cargo || '---';
          var nroContratoClienteReal = payload.nro_contrato_cliente || payload.contrato_codigo || '---';

          var tablaFilasHtml = "";
          if (Array.isArray(filasDesglose) && filasDesglose.length > 0) {
            filasDesglose.forEach(function(f, idx) {
              tablaFilasHtml += "<tr><td class='center-cell' style='font-weight: bold; color: #475569;'>" + (idx + 1) + "</td><td class='center-cell' style='color: #334155;'>" + formatearFecha(f.fecha) + "</td><td class='center-cell' style='font-weight: bold; color: #1e293b;'>" + (f.nroParte || '---') + "</td><td class='center-cell' style='font-weight: 800; color: #b45309;'>" + (f.categoria || f.clasificacion || 'General') + "</td><td class='center-cell' style='font-weight: bold; color: #0f172a;'>" + parseFloat(f.totalHoras || 0).toLocaleString('es-AR') + "</td><td class='num-cell' style='color: #334155;'>$ " + Number(f.valorHora || 0).toLocaleString('es-AR') + "</td><td class='num-cell' style='font-weight: 900; color: #0f172a;'>$ " + Number(f.valorTotal || 0).toLocaleString('es-AR') + "</td></tr>";
            });
          } else {
            tablaFilasHtml = "<tr><td colspan='7' style='padding: 20px; text-align: center; color: #94a3b8;'>Sin filas.</td></tr>";
          }

          var htmlRegenHH = "<HTML><HEAD><META charset='utf-8'><style>" + cssBasePDF() + "</style></HEAD><BODY><div class='card'>" +
              htmlHeaderConLogo('CERTIFICADO MENSUAL DE HORAS HOMBRE', 'Certificado Nro.: <span style="border: 1px solid #cbd5e1; padding: 3px 10px; border-radius: 4px; font-weight: 900; background-color: #fef9c3; color: #b45309; font-size: 13px;">' + certificadoNro + '</span>') +
              "<table class='info-grid'><tr><td style='width: 40%;'><span class='info-label'>Cliente</span><span class='info-value'>" + clienteInfoCert + "</span></td><td style='width: 30%;'><span class='info-label'>C.U.I.T. Nro.</span><span class='info-value'>30-71573431-8</span></td><td style='width: 30%;'><span class='info-label'>Número de Proveedor Nro.</span><span class='info-value'>1490175</span></td></tr><tr><td><span class='info-label'>Contrato Nro. (Cliente)</span><span class='info-value'>" + nroContratoClienteReal + "</span></td><td><span class='info-label'>Fecha Emisión</span><span class='info-value'>" + fechaEmision + "</span></td><td></td></tr></table>" +
              "<div style='border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; margin-bottom: 12px; font-size: 10px; color: #334155; background-color: #f8fafc;'><span style='font-weight: 900; color: #0f172a; margin-right: 15px;'>PERÍODO:</span> DESDE <span style='border: 1px solid #cbd5e1; padding: 3px 10px; border-radius: 4px; font-weight: bold; margin: 0 10px; background: #fff;'>" + periodoDesde + "</span> HASTA <span style='border: 1px solid #cbd5e1; padding: 3px 10px; border-radius: 4px; font-weight: bold; margin-left: 10px; background: #fff;'>" + periodoHasta + "</span></div>" +
              "<table class='main-table'><colgroup><col style='width: 5%;'><col style='width: 15%;'><col style='width: 12%;'><col style='width: 15%;'><col style='width: 12%;'><col style='width: 18%;'><col style='width: 23%;'></colgroup><thead><tr><th>ÍTEM</th><th>FECHA (DD/MM/AAAA)</th><th>NRO PARTE</th><th>CATEGORÍA HH</th><th>TOTAL HORAS</th><th>VALOR HORA ($)</th><th>VALOR TOTAL ($)</th></tr></thead><tbody>" + tablaFilasHtml + "</tbody></table>" +
              "<div class='total-band avoid-break'>TOTAL GENERAL A CERTIFICAR:<span class='total-amount'>$ " + Number(totalGeneralMonto).toLocaleString('es-AR') + "</span></div>" +
              "<table class='sig-outer avoid-break'><tr><td class='sig-box'><div class='sig-header'>RESPONSABLE PROVEEDOR</div><div class='sig-body'><div style='color: #64748b; font-weight: 800; font-size: 8.5px;'>CARGO:</div><div class='input-line'>" + provCargo + "</div><div style='color: #64748b; font-weight: 800; font-size: 8.5px;'>NOMBRE Y APELLIDO:</div><div class='input-line'>" + provNombre + "</div><div style='color: #64748b; font-weight: 800; font-size: 8.5px;'>FIRMA:</div><div class='input-line' style='color:#059669; font-family: monospace; letter-spacing: 4px;'>••••••</div></div></td>" +
              "<td class='sig-box'><div class='sig-header'>RESPONSABLE CLIENTE</div><div class='sig-body'><div style='color: #64748b; font-weight: 800; font-size: 8.5px;'>CARGO:</div><div class='input-line'>" + cliCargo + "</div><div style='color: #64748b; font-weight: 800; font-size: 8.5px;'>NOMBRE Y APELLIDO:</div><div class='input-line'>" + cliNombre + "</div><div style='color: #64748b; font-weight: 800; font-size: 8.5px;'>FIRMA:</div><div class='input-line' style='color:#059669; font-family: monospace; letter-spacing: 4px;'>••••••</div></div></td></tr></table></div></BODY></HTML>";

          var nombreCarpetaDriveHH = "Certificados Horas";
          var foldersDriveHH = DriveApp.getFoldersByName(nombreCarpetaDriveHH);
          var folderDriveHH = foldersDriveHH.hasNext() ? foldersDriveHH.next() : DriveApp.createFolder(nombreCarpetaDriveHH);

          var nombreArchivoPdfHH = "CertificadoHH_" + nroContratoClienteReal + "_" + certificadoNro + "_regen_" + new Date().getTime() + ".pdf";
          var pdfBlobHH = HtmlService.createHtmlOutput(htmlRegenHH).getAs('application/pdf').setName(nombreArchivoPdfHH);
          var pdfFileHH = folderDriveHH.createFile(pdfBlobHH);
          try { pdfFileHH.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}

          return responderJSON({ success: true, pdf_url: pdfFileHH.getUrl(), pdfUrl: pdfFileHH.getUrl() });
        }

        if (tipoRegen === 'materiales') {
          var certificadoNroMat = String(payload.certificado_nro || '0001').padStart(4, '0');
          var fechaEmisionMat = formatearFecha(payload.fecha_emision || '');
          var periodoDesdeMat = formatearFecha(payload.periodo_desde || '---');
          var periodoHastaMat = formatearFecha(payload.periodo_hasta || '---');
          var clienteInfoMat = payload.cliente || '---';
          var respProveedorMat = payload.responsable_proveedor || {};
          var respClienteMat = payload.responsable_cliente || {};
          var feeMaterialesMat = Number(payload.fee_materiales || 0);
          var totalGeneralMat = Number(payload.total_general || 0);
          var filasFacturas = payload.detalle_filas || [];

          var provNombreMat = respProveedorMat.nombre || '---';
          var provCargoMat = respProveedorMat.cargo || '---';
          var cliNombreMat = respClienteMat.nombre || '---';
          var cliCargoMat = respClienteMat.cargo || '---';
          var nroContratoClienteMat = payload.nro_contrato_cliente || payload.contrato_codigo || '---';

          var tablaFacturasHtml = '';
          if (Array.isArray(filasFacturas) && filasFacturas.length > 0) {
            filasFacturas.forEach(function(f, idx) {
              var montoSinIva = Number(f.monto_sin_iva || f.subtotal || 0);
              var factor = Number(f.factor || 1);
              var montoConFactor = Number(f.monto_con_factor || (montoSinIva * factor));
              tablaFacturasHtml += "<tr><td class='center-cell' style='font-weight: bold; color: #475569;'>" + (idx + 1) + "</td><td class='center-cell' style='color: #334155;'>" + formatearFecha(f.fecha) + "</td><td class='center-cell' style='font-weight: 800; color: #b45309;'>#" + (f.nFactura || 'S/N') + "</td><td class='desc-col' style='color: #1e293b; font-weight: 600;'>" + (f.proveedor || '---') + "</td><td class='num-cell' style='color: #334155;'>$ " + montoSinIva.toLocaleString('es-AR', { maximumFractionDigits: 2 }) + "</td><td class='center-cell' style='font-family: monospace; font-weight: 800; color: #047857;'>" + factor.toFixed(4) + "</td><td class='num-cell' style='font-weight: 900; color: #0f172a;'>$ " + montoConFactor.toLocaleString('es-AR', { maximumFractionDigits: 2 }) + "</td></tr>";
            });
          } else {
            tablaFacturasHtml = "<tr><td colspan='7' style='padding: 20px; text-align: center; color: #94a3b8;'>Sin facturas.</td></tr>";
          }

          var htmlRegenMat = "<HTML><HEAD><META charset='utf-8'><style>" + cssBasePDF() + "</style></HEAD><BODY><div class='card'>" +
              htmlHeaderConLogo('CERTIFICADO MENSUAL DE MATERIALES', 'Certificado Nro.: <span style="border: 1px solid #cbd5e1; padding: 3px 10px; border-radius: 4px; font-weight: 900; background-color: #fef9c3; color: #b45309; font-size: 13px;">' + certificadoNroMat + '</span>') +
              "<table class='info-grid'><tr><td style='width: 40%;'><span class='info-label'>Cliente</span><span class='info-value'>" + clienteInfoMat + "</span></td><td style='width: 30%;'><span class='info-label'>C.U.I.T. Nro.</span><span class='info-value'>30-71573431-8</span></td><td style='width: 30%;'><span class='info-label'>Número de Proveedor Nro.</span><span class='info-value'>1490175</span></td></tr><tr><td><span class='info-label'>Contrato Nro. (Cliente)</span><span class='info-value'>" + nroContratoClienteMat + "</span></td><td><span class='info-label'>Fecha Emisión</span><span class='info-value'>" + fechaEmisionMat + "</span></td><td><span class='info-label'>Fee Materiales</span><span class='info-value' style='color:#047857;'>" + feeMaterialesMat.toFixed(2) + " %</span></td></tr></table>" +
              "<div style='border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; margin-bottom: 12px; font-size: 10px; color: #334155; background-color: #f8fafc;'><span style='font-weight: 900; color: #0f172a; margin-right: 15px;'>PERÍODO:</span> DESDE <span style='border: 1px solid #cbd5e1; padding: 3px 10px; border-radius: 4px; font-weight: bold; margin: 0 10px; background: #fff;'>" + periodoDesdeMat + "</span> HASTA <span style='border: 1px solid #cbd5e1; padding: 3px 10px; border-radius: 4px; font-weight: bold; margin-left: 10px; background: #fff;'>" + periodoHastaMat + "</span></div>" +
              "<table class='main-table'><colgroup><col style='width: 5%;'><col style='width: 12%;'><col style='width: 12%;'><col style='width: 30%;'><col style='width: 15%;'><col style='width: 10%;'><col style='width: 16%;'></colgroup><thead><tr><th>ÍTEM</th><th>FECHA</th><th>NRO FC</th><th class='desc-col'>PROVEEDOR</th><th>MONTO SIN IVA</th><th>FACTOR</th><th>MONTO CON FACTOR (= TOTAL)</th></tr></thead><tbody>" + tablaFacturasHtml + "</tbody></table>" +
              "<div class='total-band avoid-break'>TOTAL GENERAL A CERTIFICAR:<span class='total-amount'>$ " + totalGeneralMat.toLocaleString('es-AR', { maximumFractionDigits: 2 }) + "</span></div>" +
              "<table class='sig-outer avoid-break'><tr><td class='sig-box'><div class='sig-header'>RESPONSABLE PROVEEDOR</div><div class='sig-body'><div style='color: #64748b; font-weight: 800; font-size: 8.5px;'>CARGO:</div><div class='input-line'>" + provCargoMat + "</div><div style='color: #64748b; font-weight: 800; font-size: 8.5px;'>NOMBRE Y APELLIDO:</div><div class='input-line'>" + provNombreMat + "</div><div style='color: #64748b; font-weight: 800; font-size: 8.5px;'>FIRMA:</div><div class='input-line' style='color:#059669; font-family: monospace; letter-spacing: 4px;'>••••••</div></div></td>" +
              "<td class='sig-box'><div class='sig-header'>RESPONSABLE CLIENTE</div><div class='sig-body'><div style='color: #64748b; font-weight: 800; font-size: 8.5px;'>CARGO:</div><div class='input-line'>" + cliCargoMat + "</div><div style='color: #64748b; font-weight: 800; font-size: 8.5px;'>NOMBRE Y APELLIDO:</div><div class='input-line'>" + cliNombreMat + "</div><div style='color: #64748b; font-weight: 800; font-size: 8.5px;'>FIRMA:</div><div class='input-line' style='color:#059669; font-family: monospace; letter-spacing: 4px;'>••••••</div></div></td></tr></table></div></BODY></HTML>";

          var nombreCarpetaDriveMat = "Certificados Materiales";
          var foldersDriveMat = DriveApp.getFoldersByName(nombreCarpetaDriveMat);
          var folderDriveMat = foldersDriveMat.hasNext() ? foldersDriveMat.next() : DriveApp.createFolder(nombreCarpetaDriveMat);

          var nombreArchivoPdfMat = "CertificadoMat_" + nroContratoClienteMat + "_" + certificadoNroMat + "_regen_" + new Date().getTime() + ".pdf";
          var pdfBlobMat = HtmlService.createHtmlOutput(htmlRegenMat).getAs('application/pdf').setName(nombreArchivoPdfMat);
          var pdfFileMat = folderDriveMat.createFile(pdfBlobMat);
          try { pdfFileMat.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}

          return responderJSON({ success: true, pdf_url: pdfFileMat.getUrl(), pdfUrl: pdfFileMat.getUrl() });
        }

        if (tipoRegen === 'parte_diario' || tipoRegen === 'parte') {
          var nroParte = String(payload.nro || 'S/N');
          var fechaParte = formatearFecha(payload.fecha || '');
          var items = payload.items || [];
          var operarios = payload.operarios || [];
          var desgloseCategorias = payload.desgloseCategorias || [];
          var totalHorasSuma = payload.totalHorasSuma || 0;
          var proveedorInfo = payload.proveedor || { cargo: '---', nombre: '---' };
          var clienteInfo = payload.cliente || { cargo: '---', nombre: '---' };
          var nroContratoFinal = payload.nro_contrato_cliente || '---';

          var etiquetasCategoriasHTML = "";
          if (Array.isArray(desgloseCategorias) && desgloseCategorias.length > 0) {
            desgloseCategorias.forEach(function(d) {
              etiquetasCategoriasHTML += "<span style='display:inline-block; padding: 4px 10px; border-radius: 12px; font-size: 11px; font-weight: 800; color: #92400e; background-color: #fef3c7; border: 1px solid #f59e0b; margin-right: 8px;'>Cat. " + d.categoria + ": " + parseFloat(d.totalHoras).toFixed(2) + " hs</span>";
            });
          } else {
            etiquetasCategoriasHTML = "<span style='color:#64748b; font-size: 11px;'>Sin discriminación de categorías.</span>";
          }

          var htmlRegenParte = "<HTML><HEAD><META charset='utf-8'><style>" + cssBasePDF() + "</style></HEAD><BODY><div class='card'>" +
              htmlHeaderConLogo('PARTE DIARIO DE ACTIVIDADES', '') +
              "<table class='info-grid'><tr><td style='width: 22%;'><span class='info-label'>C.U.I.T. Nro.</span><span class='info-value'>30-71573431-8</span></td><td style='width: 30%;'><span class='info-label'>Cliente</span><span class='info-value'>LDC ARGENTINA S.A.</span></td><td style='width: 22%;'><span class='info-label'>Fecha</span><span class='info-value'>" + fechaParte + "</span></td><td style='width: 26%;'><span class='info-label'>Número de Proveedor Nro.</span><span class='info-value'>1490175</span></td></tr><tr><td><span class='info-label'>Nº Contrato Cliente</span><span class='info-value'>" + nroContratoFinal + "</span></td><td><span class='info-label'>Parte Nro.</span><span class='info-value' style='color:#d97706; font-size:13px;'>" + nroParte + "</span></td><td colspan='2'></td></tr></table>" +
              "<table class='main-table'><colgroup><col style='width: 4%;'><col style='width: 30%;'><col style='width: 8%;'><col style='width: 8%;'><col style='width: 8%;'><col style='width: 14%;'><col style='width: 20%;'><col style='width: 8%;'></colgroup><thead><tr><th>ÍTEM</th><th class='desc-col'>DESCRIPCIÓN DEL SERVICIO</th><th>COMIENZO</th><th>FIN</th><th>TOTAL</th><th class='obs-col'>OBSERVACIONES</th><th class='ops-col'>OPERARIOS INTERVINIENTES</th><th>TERMINÓ TAREA</th></tr></thead><tbody>";

          for (var idx = 0; idx < items.length; idx++) {
            var it = items[idx];
            var hIni = it.horaComienzo || '08:00';
            var hFin = it.horaFin || '17:00';
            var partsIni = hIni.split(':').map(Number);
            var partsFin = hFin.split(':').map(Number);
            var diffMin = (partsFin[0] * 60 + partsFin[1]) - (partsIni[0] * 60 + partsIni[1]);
            if (diffMin < 0) diffMin += 24 * 60;
            var hsEfectivas = diffMin / 60;
            var hsProp = (hsEfectivas > 0 ? (hsEfectivas * (11 / 9)) : 0).toFixed(2);

            var opIntervinientes = "";
            if (operarios && operarios.length > 0) {
              operarios.forEach(function(op) {
                var oNom = op.nombre || "Operario";
                var oCat = op.categoria || op.cat || op.abreviacion || "S";
                opIntervinientes += "<div style='font-size: 8.5px; margin-bottom: 2px;'>✓ " + oNom + " <b style='color:#b45309;'>[" + oCat + "]</b></div>";
              });
            }

            htmlRegenParte += "<tr><td class='center-cell' style='font-weight:bold;'>" + (it.id || (idx + 1)) + "</td><td class='desc-col'>" + (it.descripcion || '---') + "</td><td class='center-cell'>" + hIni + "</td><td class='center-cell'>" + hFin + "</td><td class='center-cell' style='font-weight:900; color:#b45309; background-color:#fef3c7;'>" + hsProp + " hs</td><td class='desc-col' style='background-color:#fef9c3;'>" + (it.observaciones || '---') + "</td><td class='desc-col'>" + opIntervinientes + "</td><td class='center-cell'><span style='background-color: #059669; color: white; padding: 3px 8px; border-radius: 4px; font-weight: 800; font-size: 8.5px;'>" + (it.terminoTarea || 'SI') + "</span></td></tr>";
          }

          htmlRegenParte += "</tbody></table><table class='summary-box avoid-break'><tr><td style='padding: 12px; vertical-align: middle; border-right: 1px solid #fcd34d;'><div style='font-weight: 800; color: #451a03; font-size: 10px; margin-bottom: 8px;'>Horas Totales por Especialidad:</div><div>" + etiquetasCategoriasHTML + "</div></td><td style='text-align: right; width: 220px; background-color: #f59e0b; padding: 12px 20px;'><div style='font-size: 10px; font-weight: 900; text-transform: uppercase; color: #78350f;'>GRAN TOTAL HORAS HOMBRE</div><div style='font-size: 22px; font-weight: 900; color: #0f172a;'>" + parseFloat(totalHorasSuma).toFixed(2) + " <span style='font-size: 12px;'>hs</span></div></td></tr></table>" +
              "<table class='sig-outer avoid-break'><tr><td class='sig-box'><div class='sig-header'>RESPONSABLE PROVEEDOR</div><div class='sig-body'><div style='color: #64748b; font-weight: 800; font-size: 8.5px;'>CARGO:</div><div class='input-line'>" + proveedorInfo.cargo + "</div><div style='color: #64748b; font-weight: 800; font-size: 8.5px;'>NOMBRE Y APELLIDO:</div><div class='input-line'>" + proveedorInfo.nombre + "</div><div style='color: #64748b; font-weight: 800; font-size: 8.5px;'>FIRMA:</div><div class='input-line' style='color:#059669; font-family: monospace; letter-spacing: 4px;'>••••••</div></div></td>" +
              "<td class='sig-box'><div class='sig-header'>RESPONSABLE CLIENTE</div><div class='sig-body'><div style='color: #64748b; font-weight: 800; font-size: 8.5px;'>CARGO:</div><div class='input-line'>" + clienteInfo.cargo + "</div><div style='color: #64748b; font-weight: 800; font-size: 8.5px;'>NOMBRE Y APELLIDO:</div><div class='input-line'>" + clienteInfo.nombre + "</div><div style='color: #64748b; font-weight: 800; font-size: 8.5px;'>FIRMA:</div><div class='input-line' style='color:#059669; font-family: monospace; letter-spacing: 4px;'>••••••</div></div></td></tr></table></div></BODY></HTML>";

          var nombreCarpetaDriveParte = "Partes Diarios SICE";
          var foldersDriveParte = DriveApp.getFoldersByName(nombreCarpetaDriveParte);
          var folderDriveParte = foldersDriveParte.hasNext() ? foldersDriveParte.next() : DriveApp.createFolder(nombreCarpetaDriveParte);

          var nombreArchivoPdfParte = "Parte_SICE_" + nroParte + "_regen_" + new Date().getTime() + ".pdf";
          var pdfBlobParte = HtmlService.createHtmlOutput(htmlRegenParte).getAs('application/pdf').setName(nombreArchivoPdfParte);
          var pdfFileParte = folderDriveParte.createFile(pdfBlobParte);
          try { pdfFileParte.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}

          return responderJSON({ success: true, pdf_url: pdfFileParte.getUrl(), pdfUrl: pdfFileParte.getUrl() });
        }

        return responderJSON({ success: false, error: "Tipo de regeneración no soportado: " + tipoRegen });
      } catch (errRegen) {
        return responderJSON({ success: false, error: "Error regenerando PDF: " + errRegen.toString() });
      }
    }

  

    if (accion === 'generar_pdf_orden_compra') {
      try {
        var orden = payload.orden || {};
        var prov = payload.proveedor || {};
        var obr = payload.obra || {};
        var insumos = Array.isArray(payload.insumos) ? payload.insumos : [];
        var ocCodigo = orden.codigo || 'OC-S/N';
        var ocFecha = formatearFecha(orden.fecha || '');
        var ocFechaEntrega = formatearFecha(orden.fecha_entrega || '');
        var ocSubtotal = Number(orden.subtotal || 0);
        var ocIva21 = Number(orden.iva_21 || 0);
        var ocTotal = Number(orden.total || 0);
        var condicionesPago = orden.condiciones_pago || '---';
        var plazoEntrega = orden.plazo_entrega || '---';
        var lugarEntrega = orden.lugar_entrega || '---';
        var observaciones = orden.observaciones || '---';
        var firmaSice = orden.firma_sice || '';
        var firmaProveedor = orden.firma_proveedor || '';

        var itemsHtml = '';
        if (insumos.length === 0) {
          itemsHtml = "<tr><td colspan='6' style='padding: 20px; text-align: center; color: #94a3b8;'>Sin ítems cargados.</td></tr>";
        } else {
          insumos.forEach(function (it, idx) {
            var cant = Number(it.cantidad || 0);
            var pUnit = Number(it.p_unitario || 0);
            var totalIt = Number(it.total || (cant * pUnit));
            itemsHtml += "<tr><td class='center-cell' style='font-weight:bold; color: #475569;'>" + (idx + 1) + "</td><td class='desc-col' style='color: #1e293b;'>" + (it.descripcion || '---') + "</td><td class='center-cell' style='color: #64748b;'>" + (it.unidad || 'un') + "</td><td class='num-cell' style='color: #334155;'>" + cant.toLocaleString('es-AR') + "</td><td class='num-cell' style='color: #334155;'>$ " + pUnit.toLocaleString('es-AR', { maximumFractionDigits: 2 }) + "</td><td class='num-cell' style='font-weight: 900; color: #0f172a;'>$ " + totalIt.toLocaleString('es-AR', { maximumFractionDigits: 2 }) + "</td></tr>";
          });
        }

        var htmlOC = "<HTML><HEAD><META charset='utf-8'><style>" + cssBasePDF() + "</style></HEAD><BODY><div class='card'>" +
            htmlHeaderConLogo('ORDEN DE COMPRA', 'N°: <span style=\"border: 1px solid #cbd5e1; padding: 3px 10px; border-radius: 4px; font-weight: 900; background-color: #fef9c3; color: #b45309; font-size: 13px;\">' + ocCodigo + '</span>') +
            "<table class='info-grid'><tr><td style='width: 50%;'><span class='info-label'>Proveedor</span><span class='info-value'>" + (prov.razon_social || '---') + "</span></td><td style='width: 25%;'><span class='info-label'>C.U.I.T.</span><span class='info-value'>" + (prov.cuit || '---') + "</span></td><td style='width: 25%;'><span class='info-label'>Teléfono</span><span class='info-value'>" + (prov.telefono || '---') + "</span></td></tr>" +
            "<tr><td><span class='info-label'>Dirección</span><span class='info-value'>" + (prov.direccion || '---') + "</span></td><td colspan='2'><span class='info-label'>Obra</span><span class='info-value'>" + ((obr.codigo ? '[' + obr.codigo + '] ' : '') + (obr.nombre || '---')) + "</span></td></tr>" +
            "<tr><td><span class='info-label'>Fecha Emisión</span><span class='info-value'>" + ocFecha + "</span></td><td colspan='2'><span class='info-label'>Fecha Entrega</span><span class='info-value'>" + ocFechaEntrega + "</span></td></tr></table>" +
            "<table class='main-table'><colgroup><col style='width: 5%;'><col style='width: 45%;'><col style='width: 10%;'><col style='width: 10%;'><col style='width: 15%;'><col style='width: 15%;'></colgroup><thead><tr><th>ÍTEM</th><th class='desc-col'>DESCRIPCIÓN</th><th>UNIDAD</th><th>CANTIDAD</th><th>P. UNITARIO</th><th>TOTAL</th></tr></thead><tbody>" + itemsHtml + "</tbody></table>" +
            "<table style='width: 100%; margin-top: 8px;'><tr><td style='vertical-align: top; width: 55%; padding-right: 12px;'><div style='border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; background-color: #f8fafc; font-size: 10px;'><div style='font-weight: 900; color: #0f172a; margin-bottom: 6px; text-transform: uppercase; font-size: 10px;'>Condiciones Comerciales</div><div style='margin-bottom: 6px;'><b style='color: #64748b;'>CONDICIONES DE PAGO:</b> " + condicionesPago + "</div><div style='margin-bottom: 6px;'><b style='color: #64748b;'>PLAZO DE ENTREGA:</b> " + plazoEntrega + "</div><div style='margin-bottom: 6px;'><b style='color: #64748b;'>LUGAR DE ENTREGA:</b> " + lugarEntrega + "</div><div><b style='color: #64748b;'>OBSERVACIONES:</b> " + observaciones + "</div></div></td>" +
            "<td style='vertical-align: top; width: 45%;'><table style='width: 100%; border-collapse: collapse; font-size: 11px; border: 1px solid #0f172a; border-radius: 6px;'><tr><td style='padding: 8px 12px; color: #334155; background: #f1f5f9; border-bottom: 1px solid #cbd5e1;'>SUBTOTAL</td><td style='padding: 8px 12px; text-align: right; font-weight: 700; background: #f1f5f9; border-bottom: 1px solid #cbd5e1;'>$ " + ocSubtotal.toLocaleString('es-AR', { maximumFractionDigits: 2 }) + "</td></tr><tr><td style='padding: 8px 12px; color: #334155; border-bottom: 1px solid #cbd5e1;'>IVA 21%</td><td style='padding: 8px 12px; text-align: right; font-weight: 700; border-bottom: 1px solid #cbd5e1;'>$ " + ocIva21.toLocaleString('es-AR', { maximumFractionDigits: 2 }) + "</td></tr><tr style='background: #0f172a; color: #ffffff;'><td style='padding: 10px 12px; font-weight: 900; font-size: 12px;'>TOTAL</td><td style='padding: 10px 12px; text-align: right; font-weight: 900; font-size: 14px; color: #fbbf24;'>$ " + ocTotal.toLocaleString('es-AR', { maximumFractionDigits: 2 }) + "</td></tr></table></td></tr></table>" +
            "<table class='sig-outer avoid-break' style='margin-top: 20px;'><tr><td class='sig-box'><div class='sig-header'>POR SICE S.A.</div><div class='sig-body'><div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>FIRMA Y ACLARACIÓN:</div><div style='min-height: 30px; border-bottom: 1px solid #0f172a; padding: 6px 0 4px 0; font-weight: 600; color: #0f172a; font-size: 11px;'>" + (firmaSice || '') + "</div><div style='text-align: center; color: #64748b; font-weight: 700; font-size: 8.5px; margin-top: 4px; text-transform: uppercase; letter-spacing: 0.5px;'>p/ SICE S.A.</div></div></td>" +
            "<td class='sig-box'><div class='sig-header'>PROVEEDOR</div><div class='sig-body'><div style='color: #64748b; font-weight: 800; font-size: 8.5px; margin-bottom: 2px;'>FIRMA Y ACLARACIÓN:</div><div style='min-height: 30px; border-bottom: 1px solid #0f172a; padding: 6px 0 4px 0; font-weight: 600; color: #0f172a; font-size: 11px;'>" + (firmaProveedor || '') + "</div><div style='text-align: center; color: #64748b; font-weight: 700; font-size: 8.5px; margin-top: 4px; text-transform: uppercase; letter-spacing: 0.5px;'>Aclaración / Fecha</div></div></td></tr></table></div></BODY></HTML>";

        var nombreCarpetaOC = "Ordenes de Compra";
        var foldersOC = DriveApp.getFoldersByName(nombreCarpetaOC);
        var folderOC = foldersOC.hasNext() ? foldersOC.next() : DriveApp.createFolder(nombreCarpetaOC);

        var nombreArchivoPdfOC = ocCodigo + "_" + new Date().getTime() + ".pdf";
        var pdfBlobOC = HtmlService.createHtmlOutput(htmlOC).getAs('application/pdf').setName(nombreArchivoPdfOC);
        var pdfFileOC = folderOC.createFile(pdfBlobOC);
        try { pdfFileOC.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}

        return responderJSON({ success: true, pdf_url: pdfFileOC.getUrl(), pdfUrl: pdfFileOC.getUrl() });

      } catch (errOC) {
        return responderJSON({ success: false, error: "Error generando PDF de OC: " + errOC.toString() });
      }
    }

    return responderJSON({ success: false, error: "Acción no válida." });
  } catch (err) {
    return responderJSON({ success: false, error: "Error interno del servidor: " + err.toString() });
  }
}
// ═══════════════════════════════════════════════════════════════════════════
// FUNCIONES GLOBALES (Webhook, Firestore y Helpers)
// ═══════════════════════════════════════════════════════════════════════════

function deleteByField(tabla, field, value) {
  try {
    if (!tabla || !field || value === undefined || value === null || value === '') {
      return responderJSON({ success: false, error: "Parámetros incompletos para deleteByField." });
    }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheets = ss.getSheets();
    var hoja = null;
    var tablaClean = String(tabla).toLowerCase().replace(/[\s_]/g, '');
    
    for (var s = 0; s < sheets.length; s++) {
      if (String(sheets[s].getName()).toLowerCase().replace(/[\s_]/g, '') === tablaClean) {
        hoja = sheets[s]; break;
      }
    }
    if (!hoja) return responderJSON({ success: false, error: "Pestaña '" + tabla + "' no encontrada." });

    var lastRow = hoja.getLastRow();
    var lastCol = hoja.getLastColumn();
    if (lastRow <= 1 || lastCol === 0) return responderJSON({ success: true, borrados: 0 });

    var dataValues = hoja.getRange(1, 1, lastRow, lastCol).getValues();
    var headersClean = dataValues[0].map(function(h) { return String(h).toLowerCase().replace(/[\s_]/g, ''); });
    var colIndex = headersClean.indexOf(String(field).toLowerCase().replace(/[\s_]/g, ''));
    
    if (colIndex === -1) return responderJSON({ success: false, error: "Campo no encontrado." });

    var valorBuscado = String(value).trim();
    var borrados = 0;
    for (var i = dataValues.length - 1; i >= 1; i--) {
      if (String(dataValues[i][colIndex] !== undefined && dataValues[i][colIndex] !== null ? dataValues[i][colIndex] : '').trim() === valorBuscado) {
        hoja.deleteRow(i + 1);
        borrados++;
      }
    }
    if (borrados > 0) SpreadsheetApp.flush();
    return responderJSON({ success: true, borrados: borrados });
  } catch (err) {
    return responderJSON({ success: false, error: "Excepción en deleteByField: " + err.toString() });
  }
}

function responderJSON(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}


function obtenerDatosFacturaConIA(base64String, mimeType) {
  try {
    if (base64String.indexOf('base64,') !== -1) base64String = base64String.split('base64,')[1];

    var scriptProperties = PropertiesService.getScriptProperties();
    var apiKey = scriptProperties.getProperty('GEMINI_API_KEY');
    if (!apiKey) return { success: false, error: "Falta configurar GEMINI_API_KEY." };

    var MODELOS_CASCADA = ["gemini-2.5-flash", "gemini-3.6-flash", "gemini-flash-latest"];
    var promptText = "Analiza este comprobante comercial. Extrae la información y devuelve ÚNICAMENTE un objeto JSON válido. " +
      "Presta especial atención a las percepciones e impuestos:\n" +
      "Devuelve todos los importes limpios con punto decimal (sin símbolos de moneda ni comas de miles).\n" +
      "CLASIFICACIÓN: Determina el tipo_comprobante: 'Factura', 'Nota de Crédito', 'Nota de Débito', 'Recibo', 'Otro'.\n" +
      "CAMPO comprobante_anula: SOLO para NC y ND, formato '00001-00000172', si no, vacío.\n" +
      "Claves obligatorias:\n- tipo_comprobante\n- comprobante_anula\n- n_factura (formato '0002-00011834')\n- tipo_factura ('Factura A', 'Factura B' o 'Factura C')\n- fecha (YYYY-MM-DD)\n- vencimiento (YYYY-MM-DD)\n- subtotal\n- iva_21\n- iva_10_5\n- persp_iibb_bs_as\n- percepcion_iibb\n- iibb_bs_as\n- persp_iibb_caba\n- otros_impuestos\n- total\n- proveedor\n- cuit\n- cliente\n- items (array de objetos: descripcion, cantidad, precio_unitario, subtotal)";

    var body = {
      contents: [{ parts: [{ text: promptText }, { inline_data: { mime_type: mimeType, data: base64String } }] }],
      generationConfig: { temperature: 0.1, responseMimeType: "application/json" }
    };

    var options = { method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true, timeoutInSeconds: 45 };
    var response = null, httpCode = 0, responseText = "", modeloUsado = "", ultimoError = "";

    for (var mIdx = 0; mIdx < MODELOS_CASCADA.length; mIdx++) {
      var modeloActual = MODELOS_CASCADA[mIdx];
      var url = "https://generativelanguage.googleapis.com/v1beta/models/" + modeloActual + ":generateContent?key=" + apiKey;
      var exitoEsteModelo = false;

      for (var intento = 1; intento <= 2; intento++) {
        try {
          response = UrlFetchApp.fetch(url, options);
          httpCode = response.getResponseCode();
          responseText = response.getContentText();
          if (httpCode === 200) { exitoEsteModelo = true; modeloUsado = modeloActual; break; }
          if (httpCode === 503 || httpCode === 429) { Utilities.sleep(1000); continue; }
          ultimoError = "HTTP " + httpCode + " en " + modeloActual;
          break;
        } catch (fetchErr) {
          ultimoError = "Excepción fetch: " + fetchErr.toString();
          Utilities.sleep(500);
        }
      }
      if (exitoEsteModelo) break;
    }

    if (httpCode !== 200) return { success: false, error: "Modelos fallaron. Último error: " + ultimoError };

    var jsonRes = JSON.parse(responseText);
    if (jsonRes.error) return { success: false, error: "Error API Gemini: " + jsonRes.error.message };

    if (jsonRes.candidates && jsonRes.candidates[0]) {
      var candidate = jsonRes.candidates[0];
      if (candidate.finishReason && candidate.finishReason !== "STOP") return { success: false, error: "Documento bloqueado: " + candidate.finishReason };
      
      if (candidate.content && candidate.content.parts && candidate.content.parts[0]) {
        var textOutput = candidate.content.parts[0].text || "";
        var jsonMatch = textOutput.match(/\{[\s\S]*\}/);
        textOutput = jsonMatch ? jsonMatch[0] : textOutput.replace(/```json/g, '').replace(/```/g, '').trim();
        var rawData = JSON.parse(textOutput);

        function normNum(val) {
          if (!val) return 0;
          var s = String(val).trim().replace(/[$€ARS\s]/g, '');
          if (s.indexOf(',') !== -1 && s.indexOf('.') !== -1) {
            if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
            else s = s.replace(/,/g, '');
          } else if (s.indexOf(',') !== -1) {
            if (s.split(',')[0].length <= 3 && s.split(',')[1].length === 2) s = s.replace(',', '.');
            else s = s.replace(/,/g, '');
          } else if ((s.match(/\./g) || []).length > 1) {
            var lastDot = s.lastIndexOf('.');
            s = s.replace(/\./g, function(match, idx) { return idx === lastDot ? '.' : ''; });
          }
          var num = parseFloat(s);
          return isNaN(num) ? 0 : Number(num.toFixed(2));
        }

        function normalizarTipoComprobante(raw) {
          var s = String(raw || "").trim().toLowerCase();
          if (!s) return "Factura";
          if (s.indexOf('credito') !== -1 || s === 'nc') return "Nota de Crédito";
          if (s.indexOf('debito') !== -1 || s === 'nd') return "Nota de Débito";
          if (s.indexOf('recibo') !== -1) return "Recibo";
          if (s.indexOf('factura') !== -1) return "Factura";
          return "Otro";
        }

        function sanitizarComprobanteAnula(raw, tipo) {
          if (tipo !== "Nota de Crédito" && tipo !== "Nota de Débito") return "";
          var s = String(raw || "").trim().replace(/[#\s]/g, '');
          if (!s) return "";
          var partes = s.split('-');
          if (partes.length === 2) return partes[0].replace(/\D/g, '').padStart(5, '0') + '-' + partes[1].replace(/\D/g, '').padStart(8, '0');
          var digitos = s.replace(/\D/g, '');
          if (digitos.length === 13) return digitos.substring(0, 5) + '-' + digitos.substring(5);
          if (digitos.length <= 12) return '00001-' + digitos.padStart(8, '0');
          return "";
        }

        var valIibbBsAs = normNum(rawData.persp_iibb_bs_as || rawData.percepcion_iibb || rawData.iibb_bs_as);
        var tipoComprobanteFinal = normalizarTipoComprobante(rawData.tipo_comprobante);
        
        var parsedData = {
          tipo_comprobante: tipoComprobanteFinal,
          comprobante_anula: sanitizarComprobanteAnula(rawData.comprobante_anula, tipoComprobanteFinal),
          n_factura: rawData.n_factura || "",
          tipo_factura: rawData.tipo_factura || "Factura A",
          fecha: rawData.fecha || "",
          vencimiento: rawData.vencimiento || "",
          subtotal: normNum(rawData.subtotal),
          iva_21: normNum(rawData.iva_21),
          iva_10_5: normNum(rawData.iva_10_5),
          persp_iibb_bs_as: valIibbBsAs,
          percepcion_iibb: valIibbBsAs,
          iibb_bs_as: valIibbBsAs,
          persp_iibb_caba: normNum(rawData.persp_iibb_caba),
          otros_impuestos: normNum(rawData.otros_impuestos),
          total: normNum(rawData.total),
          proveedor: rawData.proveedor || "",
          cuit: String(rawData.cuit || "").replace(/\D/g, ''),
          cliente: rawData.cliente || "",
          items: Array.isArray(rawData.items) ? rawData.items.map(function(item) {
            return {
              descripcion: item.descripcion || "",
              cantidad: normNum(item.cantidad) || 1,
              precio_unitario: normNum(item.precio_unitario),
              subtotal: normNum(item.subtotal)
            };
          }) : [],
          _modelo_usado: modeloUsado
        };

        return { success: true, data: parsedData };
      }
    }
    return { success: false, error: "Respuesta inesperada de la IA." };
  } catch (errIA) {
    return { success: false, error: "Excepción en IA: " + errIA.toString() };
  }
}

function procesarFacturaDesdeWebhook(webhookData) {
  Logger.log("🔔 WEBHOOK RECIBIDO: " + JSON.stringify(webhookData));
  try {
    if (!webhookData || !webhookData.data) throw new Error("Payload inválido: falta 'data'.");
    
    var emailId = webhookData.data.email_id;
    if (!emailId) throw new Error("No se recibió email_id.");

    var resendApiKey = PropertiesService.getScriptProperties().getProperty('RESEND_API_KEY');
    if (!resendApiKey) throw new Error("Falta RESEND_API_KEY.");

    // ⏳ Espera 3 segundos para que Resend termine de disponibilizar los adjuntos en su API
    Utilities.sleep(3000);

    var attachmentsUrl = "https://api.resend.com/emails/receiving/" + emailId + "/attachments";
    var attachmentsResponse = UrlFetchApp.fetch(attachmentsUrl, { 
      method: 'get', 
      headers: { 'Authorization': 'Bearer ' + resendApiKey }, 
      muteHttpExceptions: true 
    });

    if (attachmentsResponse.getResponseCode() !== 200) {
      throw new Error("Error adjuntos Resend (" + attachmentsResponse.getResponseCode() + "): " + attachmentsResponse.getContentText());
    }

    var attachmentsData = JSON.parse(attachmentsResponse.getContentText());
    var attachmentsList = attachmentsData.data || [];
    Logger.log("📎 Adjuntos encontrados en Resend: " + attachmentsList.length);
    
    var facturaProcesada = false;

    function parsearFechaSegura(fechaStr) {
      if (!fechaStr) return new Date().toISOString().split('T')[0];
      var s = String(fechaStr).trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
      var match = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
      if (match) {
        var dia = match[1].padStart(2, '0');
        var mes = match[2].padStart(2, '0');
        var anio = match[3];
        if (anio.length === 2) anio = '20' + anio;
        return anio + '-' + mes + '-' + dia;
      }
      var d = new Date(s);
      if (!isNaN(d.getTime())) return d.toISOString().split('T')[0];
      return new Date().toISOString().split('T')[0];
    }

    for (var i = 0; i < attachmentsList.length; i++) {
      var adj = attachmentsList[i];
      var contentTypeAdjunto = String(adj.content_type || '').toLowerCase();
      var nombreAdjunto = String(adj.filename || '');
      var esPdf = contentTypeAdjunto.indexOf('pdf') !== -1 || nombreAdjunto.toLowerCase().endsWith('.pdf');
      var esImagen = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].indexOf(contentTypeAdjunto) !== -1 ||
                     /\.(jpe?g|png|webp)$/i.test(nombreAdjunto);

      if (esPdf || esImagen) {
        Logger.log("📄 Procesando PDF: " + adj.filename);
        var fileResponse = UrlFetchApp.fetch(adj.download_url);
        var blob = fileResponse.getBlob().setName(adj.filename || 'Factura_Recibida.pdf');
        var base64String = Utilities.base64Encode(blob.getBytes());

        var folders = DriveApp.getFoldersByName("Facturas de Compras");
        var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder("Facturas de Compras");
        var file = folder.createFile(blob);
        file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
        
        var mimeTypeIA = esPdf ? "application/pdf" : (contentTypeAdjunto || "image/jpeg");
        var resultadoIA = obtenerDatosFacturaConIA(base64String, mimeTypeIA);
        
        if (!resultadoIA.success) {
          Logger.log("❌ Error OCR: " + resultadoIA.error);
          if (esImagen && /^(image|img)\d+\.(png|jpe?g|webp)$/i.test(nombreAdjunto)) {
            file.setTrashed(true);
            Logger.log("Descartando imagen inline ilegible que no parece factura: " + nombreAdjunto);
            continue;
          }
          guardarEnFirestore("facturas_compras", {
            archivo_url: file.getUrl(),
            estado_ia: "Error OCR: " + resultadoIA.error,
            estado_pago: "a asignar",
            _creadoEn: new Date().toISOString(),
            _actualizadoEn: new Date().toISOString(),
            resend_email_id: webhookData.data.email_id || '',
            resend_attachment_id: String(i) + ':' + nombreAdjunto.toLowerCase(),
            origen: 'Webhook (Resend)'
          }, true);
          facturaProcesada = true;
          continue;
        }

        var d = resultadoIA.data;
        var nFactura = d.n_factura || "A completar";
        // Detectar comprobantes ya registrados antes de crear una factura "A asignar".
        // Esta detección ocurre al recibir el mail, sin esperar a que alguien abra Compras.
        var facturaExistente = buscarFacturaExistentePorCuitYNumero(d.cuit, nFactura);
        if (facturaExistente) {
          var avisoEnviado = enviarAvisoFacturaRepetida(webhookData.data, d, nFactura, facturaExistente);
          if (avisoEnviado) {
            file.setTrashed(true);
            Logger.log("Factura repetida detectada y aviso enviado: " + nFactura);
            facturaProcesada = true;
            continue;
          }
        }
        var tieneImportes = (Number(d.total) || 0) > 0 || (Number(d.subtotal) || 0) > 0 ||
          (Number(d.iva_21) || 0) > 0 || (Number(d.iva_10_5) || 0) > 0 ||
          (Number(d.persp_iibb_bs_as) || 0) > 0 || (Number(d.persp_iibb_caba) || 0) > 0 ||
          (Number(d.otros_impuestos) || 0) > 0;
        var tieneCuitYNumero = String(d.cuit || '').replace(/\D/g, '').length === 11 && /\d{3,}\s*-\s*\d{4,}/.test(String(nFactura));
        var tieneItems = Array.isArray(d.items) && d.items.some(function(item) { return String(item.descripcion || '').trim().length > 2; });
        if (esImagen && !tieneImportes && !tieneItems && !tieneCuitYNumero) {
          file.setTrashed(true);
          Logger.log("Descartando imagen sin datos suficientes de factura: " + nombreAdjunto);
          continue;
        }
        var pv = nFactura.indexOf('-') !== -1 ? nFactura.split('-')[0] : "";
        
        var dataToSave = {
          _creadoEn: new Date().toISOString(),
          _actualizadoEn: new Date().toISOString(),
          archivo_url: file.getUrl(),
          codigo: "FAC-WEB-" + new Date().getTime(), 
          comprobante_anula: d.comprobante_anula || "",
          comprobante_tipo: d.tipo_factura || "Factura A",
          contrato_id: "",
          detalle_gasto: (d.items && d.items.length > 0) ? d.items[0].descripcion : "",
          es_nota_credito: d.tipo_comprobante === "Nota de Crédito",
          estado_pago: "a asignar",
          fecha: parsearFechaSegura(d.fecha), 
          insumo: (d.items && d.items.length > 0) ? d.items[0].descripcion : "",
          iva_10_5: d.iva_10_5 || 0,
          iva_21: d.iva_21 || 0,
          n_factura: nFactura,
          numero_comp: nFactura,
          obra_id: "",
          otros_impuestos: d.otros_impuestos || 0,
          persp_iibb_bs_as: d.persp_iibb_bs_as || 0,
          persp_iibb_caba: d.persp_iibb_caba || 0,
          presupuesto_id: "",
          proveedor_id: "",
          proveedor: d.proveedor || "A completar",
          cuit: d.cuit || "",
          punto_venta: pv,
          rubro: "",
          rubro_imputacion: "",
          rubro_presupuesto: "",
          subtotal: d.subtotal || 0,
          tipo_gasto: "Presupuesto",
          tipo_insumo: "Material",
          total: (Number(d.subtotal) || 0) + (Number(d.iva_21) || 0) + (Number(d.iva_10_5) || 0) + (Number(d.persp_iibb_bs_as) || 0) + (Number(d.persp_iibb_caba) || 0) + (Number(d.otros_impuestos) || 0),
          vencimiento: parsearFechaSegura(d.vencimiento),
          remitente: webhookData.data.from || 'Desconocido',
          resend_email_id: webhookData.data.email_id || '',
          resend_attachment_id: String(i) + ':' + nombreAdjunto.toLowerCase(),
          resend_message_id: webhookData.data.message_id || '',
          origen: 'Webhook (Resend)',
          asunto: webhookData.data.subject || 'Sin Asunto',
          notificado_proveedor: false,
          estado_ia: "Procesada OK"
        };

        Logger.log("💾 Guardando en Firestore...");
        guardarEnFirestore("facturas_compras", dataToSave, true);
        Logger.log("✅ Factura guardada exitosamente.");
        facturaProcesada = true;
      }
    }

    return responderJSON({ 
      success: true, 
      facturaProcesada: facturaProcesada,
      adjuntosEncontrados: attachmentsList.length,
      message: facturaProcesada ? "Guardada." : "Sin adjuntos de factura procesables." 
    });
  } catch (error) {
    Logger.log("🚨 Error general: " + error.toString());
    return responderJSON({ success: false, error: error.toString() });
  }
}

function obtenerTokenFirestoreWebhook() {
  var props = PropertiesService.getScriptProperties();
  var clientEmail = props.getProperty('FIREBASE_CLIENT_EMAIL');
  var privateKey = props.getProperty('FIREBASE_PRIVATE_KEY');
  if (!clientEmail || !privateKey) throw new Error('Faltan credenciales de Firebase.');
  privateKey = privateKey.replace(/\\n/g, '\n');
  var now = Math.floor(Date.now() / 1000);
  var header = Utilities.base64EncodeWebSafe(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  var claims = Utilities.base64EncodeWebSafe(JSON.stringify({
    iss: clientEmail,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    exp: now + 3600,
    iat: now
  }));
  var input = header + '.' + claims;
  var signature = Utilities.computeRsaSha256Signature(input, privateKey);
  var jwt = input + '.' + Utilities.base64EncodeWebSafe(signature);
  var response = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', {
    method: 'post',
    payload: { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt },
    muteHttpExceptions: true
  });
  var result = JSON.parse(response.getContentText());
  if (!result.access_token) throw new Error('No se pudo autenticar con Firestore.');
  return result.access_token;
}

function buscarFacturaExistentePorCuitYNumero(cuit, numero) {
  var cuitNormalizado = String(cuit || '').replace(/\D/g, '');
  var numeroNormalizado = String(numero || '').replace(/\D/g, '');
  if (cuitNormalizado.length !== 11 || !numeroNormalizado || numero === 'A completar') return null;
  try {
    var token = obtenerTokenFirestoreWebhook();
    var url = 'https://firestore.googleapis.com/v1/projects/gi-mo-sicesa/databases/(default)/documents:runQuery';
    var cuitVariantes = [String(cuit || '').trim(), cuitNormalizado, cuitNormalizado.slice(0, 2) + '-' + cuitNormalizado.slice(2, 10) + '-' + cuitNormalizado.slice(10)];
    var vistos = {};
    for (var v = 0; v < cuitVariantes.length; v++) {
      var query = { structuredQuery: {
        from: [{ collectionId: 'facturas_compras' }],
        where: { fieldFilter: { field: { fieldPath: 'cuit' }, op: 'EQUAL', value: { stringValue: cuitVariantes[v] } } },
        limit: 100
      }};
      var response = UrlFetchApp.fetch(url, {
        method: 'post', contentType: 'application/json',
        headers: { Authorization: 'Bearer ' + token }, payload: JSON.stringify(query), muteHttpExceptions: true
      });
      if (response.getResponseCode() !== 200) throw new Error(response.getContentText());
      var rows = JSON.parse(response.getContentText()) || [];
      for (var i = 0; i < rows.length; i++) {
        var document = rows[i].document;
        var fields = document && document.fields;
        if (!fields || vistos[document.name]) continue;
        vistos[document.name] = true;
        var cuitExistente = String(fields.cuit && fields.cuit.stringValue || '').replace(/\D/g, '');
        var numeroExistente = fields.n_factura && fields.n_factura.stringValue || fields.numero_comp && fields.numero_comp.stringValue || '';
        if (cuitExistente === cuitNormalizado && String(numeroExistente).replace(/\D/g, '') === numeroNormalizado) {
          return {
            id: document.name.split('/').pop(),
            codigo: fields.codigo && fields.codigo.stringValue || '',
            proveedor: fields.proveedor && fields.proveedor.stringValue || ''
          };
        }
      }
    }
  } catch (error) {
    Logger.log('No se pudo buscar factura repetida por CUIT y número: ' + error.toString());
  }
  return null;
}

function enviarAvisoFacturaRepetida(emailData, facturaData, numero, existente) {
  var emailCrudo = String(emailData.from || '').trim();
  var match = emailCrudo.match(/<([^<>]+)>/);
  var destino = (match ? match[1] : emailCrudo).trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destino)) return false;
  var props = PropertiesService.getScriptProperties();
  var apiKey = props.getProperty('RESEND_API_KEY');
  var remitente = props.getProperty('RESEND_FROM_EMAIL');
  if (!apiKey || !remitente) throw new Error('Faltan RESEND_API_KEY o RESEND_FROM_EMAIL en Apps Script.');
  var invoice = String(numero || 'S/N');
  var proveedor = String(facturaData.proveedor || existente.proveedor || '');
  var codigo = existente.codigo ? ' Ya figura registrada con el código ' + existente.codigo + '.' : ' Ya figura registrada en el sistema.';
  var body = 'Hola,\n\nLa factura ' + invoice + (proveedor ? ' de ' + proveedor : '') +
    ' ya existe.' + codigo + ' No se registró nuevamente.\n\nSaludos.';
  var idempotencyInput = String(emailData.email_id || emailData.message_id || destino + ':' + invoice) +
    ':' + String(existente.id) + ':factura-duplicada';
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, idempotencyInput);
  var idempotencyKey = Utilities.base64EncodeWebSafe(digest).replace(/=+$/g, '');
  var headers = {};
  if (emailData.message_id) {
    var messageId = String(emailData.message_id).replace(/[<>]/g, '');
    headers['In-Reply-To'] = '<' + messageId + '>';
    headers.References = '<' + messageId + '>';
  }
  var response = UrlFetchApp.fetch('https://api.resend.com/emails', {
    method: 'post', contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + apiKey, 'Idempotency-Key': idempotencyKey },
    payload: JSON.stringify({ from: remitente, to: [destino], subject: 'Factura ' + invoice + ': ya existe', text: body, headers: headers }),
    muteHttpExceptions: true
  });
  if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) {
    throw new Error('Resend no pudo enviar el aviso: ' + response.getContentText());
  }
  return true;
}

function eliminarFacturaDuplicadaPendiente(codigo) {
  try {
    var codigoBuscado = String(codigo || '').trim();
    if (!codigoBuscado) return responderJSON({ success: false, error: 'Falta el c?digo de la factura pendiente.' });

    var props = PropertiesService.getScriptProperties();
    var clientEmail = props.getProperty('FIREBASE_CLIENT_EMAIL');
    var privateKey = props.getProperty('FIREBASE_PRIVATE_KEY');
    var projectId = 'gi-mo-sicesa';
    if (!clientEmail || !privateKey) throw new Error('Faltan credenciales de Firebase.');
    privateKey = privateKey.replace(/\\n/g, '\n');

    var now = Math.floor(Date.now() / 1000);
    var header = Utilities.base64EncodeWebSafe(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    var claims = Utilities.base64EncodeWebSafe(JSON.stringify({
      iss: clientEmail,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now
    }));
    var input = header + '.' + claims;
    var signature = Utilities.computeRsaSha256Signature(input, privateKey);
    var jwt = input + '.' + Utilities.base64EncodeWebSafe(signature);
    var tokenResponse = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', {
      method: 'post',
      payload: { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt },
      muteHttpExceptions: true
    });
    var tokenData = JSON.parse(tokenResponse.getContentText());
    if (!tokenData.access_token) throw new Error('No se pudo autenticar para borrar el pendiente.');

    var queryUrl = 'https://firestore.googleapis.com/v1/projects/' + projectId + '/databases/(default)/documents:runQuery';
    var queryPayload = { structuredQuery: {
      from: [{ collectionId: 'facturas_compras' }],
      where: { fieldFilter: { field: { fieldPath: 'codigo' }, op: 'EQUAL', value: { stringValue: codigoBuscado } } },
      limit: 10
    }};
    var queryResponse = UrlFetchApp.fetch(queryUrl, {
      method: 'post', contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + tokenData.access_token },
      payload: JSON.stringify(queryPayload), muteHttpExceptions: true
    });
    if (queryResponse.getResponseCode() !== 200) throw new Error('Firestore no pudo buscar el pendiente: ' + queryResponse.getContentText());

    var rows = JSON.parse(queryResponse.getContentText()) || [];
    var idsEliminados = [];
    rows.forEach(function(row) {
      if (!row.document || !row.document.name) return;
      var fields = row.document.fields || {};
      var estado = String(fields.estado_pago && fields.estado_pago.stringValue || '').trim().toLowerCase();
      var codigoDocumento = String(fields.codigo && fields.codigo.stringValue || '').trim();
      if (estado !== 'a asignar' || codigoDocumento !== codigoBuscado) return;

      var deleteResponse = UrlFetchApp.fetch('https://firestore.googleapis.com/v1/' + row.document.name, {
        method: 'delete',
        headers: { Authorization: 'Bearer ' + tokenData.access_token },
        muteHttpExceptions: true
      });
      var status = deleteResponse.getResponseCode();
      if (status === 200 || status === 204) {
        idsEliminados.push(row.document.name.split('/').pop());
      } else {
        throw new Error('Firestore rechaz? el borrado (' + status + '): ' + deleteResponse.getContentText());
      }
    });

    if (!idsEliminados.length) {
      return responderJSON({ success: false, error: 'No se encontr? un documento con ese c?digo que siga en estado a asignar.' });
    }
    return responderJSON({ success: true, borrados: idsEliminados.length, ids: idsEliminados });
  } catch (error) {
    Logger.log('Error borrando pendiente duplicado: ' + error.toString());
    return responderJSON({ success: false, error: error.toString() });
  }
}

function guardarEnFirestore(coleccion, data, omitirChequeoDuplicado) {
  var props = PropertiesService.getScriptProperties();
  var clientEmail = props.getProperty('FIREBASE_CLIENT_EMAIL');
  var privateKey = props.getProperty('FIREBASE_PRIVATE_KEY');
  var projectId = "gi-mo-sicesa";

  if (!clientEmail || !privateKey) throw new Error("Faltan credenciales de Firebase.");

  privateKey = privateKey.replace(/\\n/g, '\n');
  var header = { alg: "RS256", typ: "JWT" };
  var now = Math.floor(Date.now() / 1000);
  var claimSet = { iss: clientEmail, scope: "https://www.googleapis.com/auth/datastore", aud: "https://oauth2.googleapis.com/token", exp: now + 3600, iat: now };
  
  var encodedHeader = Utilities.base64EncodeWebSafe(JSON.stringify(header));
  var encodedClaimSet = Utilities.base64EncodeWebSafe(JSON.stringify(claimSet));
  var signatureInput = encodedHeader + "." + encodedClaimSet;
  var signature = Utilities.computeRsaSha256Signature(signatureInput, privateKey);
  var jwt = signatureInput + "." + Utilities.base64EncodeWebSafe(signature);

  var tokenResponse = UrlFetchApp.fetch("https://oauth2.googleapis.com/token", {
    method: "post",
    payload: { grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt },
    muteHttpExceptions: true
  });
  
  var tokenData = JSON.parse(tokenResponse.getContentText());
  if (!tokenData.access_token) throw new Error("Error de autenticación: " + tokenResponse.getContentText());

  // Idempotencia de Resend: un reintento del mismo evento/adjunto no crea otro documento.
  if (data.resend_email_id && data.resend_attachment_id) {
    try {
      var queryIdempotenciaUrl = "https://firestore.googleapis.com/v1/projects/" + projectId + "/databases/(default)/documents:runQuery";
      var filtroIdempotencia = {
        structuredQuery: {
          from: [{ collectionId: coleccion }],
          where: {
            fieldFilter: {
              field: { fieldPath: "resend_email_id" },
              op: "EQUAL",
              value: { stringValue: String(data.resend_email_id) }
            }
          },
          limit: 50
        }
      };
      var respuestaIdempotencia = UrlFetchApp.fetch(queryIdempotenciaUrl, {
        method: "post",
        contentType: "application/json",
        headers: { Authorization: "Bearer " + tokenData.access_token },
        payload: JSON.stringify(filtroIdempotencia),
        muteHttpExceptions: true
      });
      if (respuestaIdempotencia.getResponseCode() === 200) {
        var resultadoIdempotencia = JSON.parse(respuestaIdempotencia.getContentText());
        var adjuntoYaProcesado = resultadoIdempotencia && resultadoIdempotencia.some(function(fila) {
          return fila.document && fila.document.fields &&
            fila.document.fields.resend_attachment_id &&
            fila.document.fields.resend_attachment_id.stringValue === String(data.resend_attachment_id);
        });
        if (adjuntoYaProcesado) {
          Logger.log("Evento de Resend ya procesado; se ignora reintento: " + data.resend_email_id + " / " + data.resend_attachment_id);
          return true;
        }
      } else {
        Logger.log("No se pudo comprobar idempotencia de Resend; se contin?a para no perder la factura.");
      }
    } catch (errorIdempotencia) {
      Logger.log("Error comprobando idempotencia de Resend; se contin?a: " + errorIdempotencia.toString());
    }
  }

  // VERIFICAR DUPLICADOS (Con manejo de errores para no bloquear el guardado)
  if (!omitirChequeoDuplicado && data.n_factura && data.n_factura !== "A completar") {
    try {
      var queryUrl = "https://firestore.googleapis.com/v1/projects/" + projectId + "/databases/(default)/documents:runQuery";
      var queryPayload = { structuredQuery: { from: [{ collectionId: coleccion }], where: { fieldFilter: { field: { fieldPath: "n_factura" }, op: "EQUAL", value: { stringValue: data.n_factura } } }, limit: 1 } };
      var queryRes = UrlFetchApp.fetch(queryUrl, { method: "post", contentType: "application/json", headers: { Authorization: "Bearer " + tokenData.access_token }, payload: JSON.stringify(queryPayload), muteHttpExceptions: true });
      
      if (queryRes.getResponseCode() === 200) {
        var queryData = JSON.parse(queryRes.getContentText());
        if (queryData && queryData[0] && queryData[0].document) {
          Logger.log("Factura duplicada detectada. Ignorando: " + data.n_factura);
          return true; 
        }
      } else {
        Logger.log("⚠️ No se pudo verificar duplicados (posible falta de índice). Se intentará guardar igual.");
      }
    } catch (qErr) {
      Logger.log("⚠️ Error consultando duplicados: " + qErr.toString());
    }
  }

  // ARMAR EL DOCUMENTO PARA FIRESTORE
  var fields = {};
  for (var key in data) {
    if (data[key] === null || data[key] === undefined) continue;
    
    if (typeof data[key] === 'number') {
      fields[key] = Number.isInteger(data[key]) ? { integerValue: data[key] } : { doubleValue: data[key] };
    } else if (typeof data[key] === 'boolean') {
      fields[key] = { booleanValue: data[key] };
    } else if (key === '_creadoEn' || key === '_actualizadoEn' || key === 'fecha_recepcion') {
      // 🔑 PROTECCIÓN: Si la fecha no es válida, se guarda como string para no romper Firestore
      try {
        var dateObj = new Date(data[key]);
        fields[key] = isNaN(dateObj.getTime()) ? { stringValue: String(data[key]) } : { timestampValue: dateObj.toISOString() };
      } catch (e) {
        fields[key] = { stringValue: String(data[key]) };
      }
    } else {
      fields[key] = { stringValue: String(data[key]) };
    }
  }

  // Para adjuntos recibidos por Resend, usar una ruta estable por correo y adjunto.
  // La consulta anterior seguida de un POST con ID aleatorio permitía que dos
  // reintentos concurrentes pasaran el chequeo y crearan dos facturas.
  var esAdjuntoResend = data.resend_email_id && data.resend_attachment_id;
  var url;
  var metodo;
  if (esAdjuntoResend) {
    var claveAdjunto = String(data.resend_email_id) + "|" + String(data.resend_attachment_id);
    var hashAdjunto = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, claveAdjunto);
    var idAdjunto = Utilities.base64EncodeWebSafe(hashAdjunto).replace(/=+$/g, "");
    url = "https://firestore.googleapis.com/v1/projects/" + projectId + "/databases/(default)/documents/" + coleccion + "/resend_" + idAdjunto;
    metodo = "patch";
  } else {
    url = "https://firestore.googleapis.com/v1/projects/" + projectId + "/databases/(default)/documents/" + coleccion;
    metodo = "post";
  }
  var firestoreResponse = UrlFetchApp.fetch(url, {
    method: metodo, contentType: "application/json",
    headers: { Authorization: "Bearer " + tokenData.access_token },
    payload: JSON.stringify({ fields: fields }), muteHttpExceptions: true
  });

  if (firestoreResponse.getResponseCode() !== 200) {
    Logger.log("🚨 Error de Firestore: " + firestoreResponse.getContentText());
    throw new Error("Error al guardar en Firestore: " + firestoreResponse.getContentText());
  }
  
  return true;
}
function enviarCorreoConfirmacion(payload) {
  try {
    var resendApiKey = PropertiesService.getScriptProperties().getProperty('RESEND_API_KEY');
    if (!resendApiKey) throw new Error("Falta RESEND_API_KEY");

    var emailCrudo = payload.email || '';
    // Extrae solo el email si viene con formato "Nombre <email@dominio.com>"
    var match = emailCrudo.match(/<(.+)>/);
    var emailDestino = match ? match[1] : emailCrudo;
    
    if (!emailDestino || emailDestino.indexOf('@') === -1) {
      return responderJSON({ success: false, error: "Email de destino inválido: " + emailDestino });
    }

    var nFactura = payload.n_factura || 'S/N';
    var nombreProveedor = payload.proveedor || 'Proveedor';

    var htmlBody = `
      <div style="font-family: Arial, sans-serif; color: #0f172a; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #cbd5e1; border-radius: 8px;">
        <h2 style="color: #1e3a8a;">Recepción Exitosa de Comprobante</h2>
        <p>Hola,</p>
        <p>Te confirmamos que hemos recibido y procesado correctamente la siguiente factura en nuestro sistema:</p>
        <ul>
          <li><b>Proveedor:</b> ${nombreProveedor}</li>
          <li><b>Nro. Comprobante:</b> ${nFactura}</li>
        </ul>
        <p>Los datos ya han sido registrados en el sistema de <b>SICE S.A.</b></p>
        <br>
        <p style="font-size: 12px; color: #64748b;">Este es un correo automático, por favor no responder.</p>
      </div>
    `;

    var payloadResend = {
      from: "SICE S.A. <no-reply@gi-mo-sicesa.com.ar>",
      to: [emailDestino],
      subject: "Recepción Exitosa - Factura " + nFactura,
      html: htmlBody
    };

    var options = {
      method: 'post',
      contentType: 'application/json',
      headers: { 'Authorization': 'Bearer ' + resendApiKey },
      payload: JSON.stringify(payloadResend),
      muteHttpExceptions: true
    };

    var res = UrlFetchApp.fetch("https://api.resend.com/emails", options);
    var codigo = res.getResponseCode();
    var texto = res.getContentText();

    // 🔑 FIX: Aceptamos tanto 200 (OK) como 201 (Creado)
    if (codigo === 200 || codigo === 201) {
      return responderJSON({ success: true });
    } else {
      Logger.log("Error de Resend: Código " + codigo + " - " + texto);
      return responderJSON({ success: false, error: "Error de Resend (" + codigo + "): " + texto });
    }
  } catch (e) {
    return responderJSON({ success: false, error: e.toString() });
  }
}
function enviarFacturasAlContador(payload) {
  try {
    var resendApiKey = PropertiesService.getScriptProperties().getProperty('RESEND_API_KEY');
    if (!resendApiKey) return responderJSON({ success: false, error: "Falta RESEND_API_KEY" });

    var emailDestino = payload.email;
    if (!emailDestino || emailDestino.indexOf('@') === -1) {
      return responderJSON({ success: false, error: "Email de destino inválido." });
    }

    var facturas = payload.facturas || [];
    if (facturas.length === 0) {
      return responderJSON({ success: false, error: "No hay facturas en el período seleccionado." });
    }

    // 1. Crear un Google Sheet temporal
    var ss = SpreadsheetApp.create("Resumen_Facturas_" + new Date().getTime());
    var sheet = ss.getActiveSheet();
    sheet.setName("Resumen Contable");

    // 2. Armar los encabezados y filas
    var headers = ["Código Interno", "Fecha Factura", "Proveedor", "N° Factura", "Subtotal", "IVA 21%", "IVA 10.5%", "Percepciones", "Total"];
    sheet.appendRow(headers);

    var attachments = [];
    var htmlRows = ""; // Para armar una tabla linda en el cuerpo del mail también

    for (var i = 0; i < facturas.length; i++) {
      var f = facturas[i];
      
      var subtotal = Number(f.subtotal) || 0;
      var iva21 = Number(f.iva_21) || 0;
      var iva105 = Number(f.iva_10_5) || 0;
      var percepciones = (Number(f.persp_iibb_bs_as) || 0) + (Number(f.persp_iibb_caba) || 0) + (Number(f.otros_impuestos) || 0);
      var total = Number(f.total) || 0;
      var fechaMostrar = f.fecha ? f.fecha.split('-').reverse().join('/') : '---';

      // Agregar fila al Excel
      sheet.appendRow([
        f.codigo || '',
        fechaMostrar,
        f.proveedor || '',
        f.n_factura || '',
        subtotal,
        iva21,
        iva105,
        percepciones,
        total
      ]);

      // Agregar fila al HTML del mail
      htmlRows += `<tr>
        <td style="border: 1px solid #cbd5e1; padding: 8px;">${f.codigo || ''}</td>
        <td style="border: 1px solid #cbd5e1; padding: 8px;">${fechaMostrar}</td>
        <td style="border: 1px solid #cbd5e1; padding: 8px;">${f.proveedor || ''}</td>
        <td style="border: 1px solid #cbd5e1; padding: 8px;">${f.n_factura || ''}</td>
        <td style="border: 1px solid #cbd5e1; padding: 8px; text-align: right;">$ ${total.toLocaleString('es-AR')}</td>
      </tr>`;

      // Descargar el PDF de Drive para adjuntar
      if (f.archivo_url && f.archivo_url.indexOf('drive.google.com') !== -1) {
        try {
          var match = f.archivo_url.match(/\/d\/([a-zA-Z0-9-_]+)/);
          if (match && match[1]) {
            var fileId = match[1];
            var file = DriveApp.getFileById(fileId);
            var blob = file.getBlob();
            attachments.push({
              filename: "FC_" + (f.proveedor || '').substring(0,10).replace(/\s/g,'') + "_" + (f.n_factura || f.codigo) + ".pdf",
              content: Utilities.base64Encode(blob.getBytes())
            });
          }
        } catch (driveErr) {
          Logger.log("No se pudo descargar el PDF: " + driveErr.toString());
        }
      }
    }

    // 3. Darle formato visual al Excel
    var rangoHeaders = sheet.getRange(1, 1, 1, headers.length);
    rangoHeaders.setBackground("#1e3a8a").setFontColor("#ffffff").setFontWeight("bold").setHorizontalAlignment("center");
    
    var lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      var rangoDatos = sheet.getRange(2, 1, lastRow - 1, headers.length);
      rangoDatos.setBorder(true, true, true, true, true, true, "#cbd5e1", SpreadsheetApp.BorderStyle.SOLID);
      
      // Formatear columnas de moneda (E a I)
      var rangoMoneda = sheet.getRange(2, 5, lastRow - 1, 5);
      rangoMoneda.setNumberFormat("$ #,##0.00");
    }
    
    sheet.autoResizeColumns(1, headers.length);
    SpreadsheetApp.flush(); // Forzar guardado

    // 4. Exportar el archivo como XLSX y borrar el temporal
        // 🔑 CÓDIGO CORREGIDO: Exportar usando la URL oficial
    var fileTemporal = DriveApp.getFileById(ss.getId());
    var urlExport = "https://docs.google.com/spreadsheets/d/" + ss.getId() + "/export?format=xlsx";
    var xlsxBlob = UrlFetchApp.fetch(urlExport, {
      headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
      muteHttpExceptions: true
    }).getBlob();
    
    attachments.push({
      filename: 'Resumen_Facturas_' + (payload.fechaDesde || 'Inicio') + '.xlsx',
      content: Utilities.base64Encode(xlsxBlob.getBytes())
    });

    // Borrar el Google Sheet temporal para no ensuciar el Drive
    fileTemporal.setTrashed(true);

    // 5. Armar el HTML del correo
    var htmlBody = `
      <div style="font-family: Arial, sans-serif; color: #0f172a; max-width: 800px; margin: 0 auto;">
        <h2 style="color: #1e3a8a; border-bottom: 2px solid #e2e8f0; padding-bottom: 10px;">Envío de Facturas para Contabilidad</h2>
        <p>Hola,</p>
        <p>Adjunto encontrarás el listado en Excel con el resumen y los PDFs correspondientes a las facturas del período.</p>
        <ul style="background: #f8fafc; padding: 15px 30px; border-radius: 8px; border: 1px solid #e2e8f0;">
          <li><b>Período:</b> ${payload.fechaDesde || 'Inicio'} al ${payload.fechaHasta || 'Fin'}</li>
          <li><b>Cantidad de facturas:</b> ${facturas.length}</li>
        </ul>
        <h3 style="margin-top: 30px; color: #334155;">Vista previa del listado:</h3>
        <table style="width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 20px;">
          <thead>
            <tr style="background-color: #1e3a8a; color: white;">
              <th style="border: 1px solid #cbd5e1; padding: 8px; text-align: left;">Código</th>
              <th style="border: 1px solid #cbd5e1; padding: 8px; text-align: left;">Fecha</th>
              <th style="border: 1px solid #cbd5e1; padding: 8px; text-align: left;">Proveedor</th>
              <th style="border: 1px solid #cbd5e1; padding: 8px; text-align: left;">N° FC</th>
              <th style="border: 1px solid #cbd5e1; padding: 8px; text-align: right;">Total</th>
            </tr>
          </thead>
          <tbody>
            ${htmlRows}
          </tbody>
        </table>
        <p>Saludos,<br><b>SICE S.A.</b></p>
      </div>
    `;

    // 6. Enviar por Resend
    var payloadResend = {
      from: "SICE S.A. <no-reply@gi-mo-sicesa.com.ar>",
      to: [emailDestino],
      subject: "Facturas para Contabilidad - Período " + (payload.fechaDesde || '') + " al " + (payload.fechaHasta || ''),
      html: htmlBody,
      attachments: attachments
    };

    var options = {
      method: 'post',
      contentType: 'application/json',
      headers: { 'Authorization': 'Bearer ' + resendApiKey },
      payload: JSON.stringify(payloadResend),
      muteHttpExceptions: true
    };

    var res = UrlFetchApp.fetch("https://api.resend.com/emails", options);
    var codigo = res.getResponseCode();
    
    if (codigo === 200 || codigo === 201) {
      return responderJSON({ success: true });
    } else {
      return responderJSON({ success: false, error: "Error de Resend (" + codigo + "): " + res.getContentText() });
    }

  } catch (e) {
    return responderJSON({ success: false, error: e.toString() });
  }
}
function validarTokenFirebase(idToken) {
  var cache = CacheService.getScriptCache();
  var key = 'tok_' + String(idToken).substring(0, 60);
  var cached = cache.get(key);
  if (cached) return JSON.parse(cached);

  var apiKey = PropertiesService.getScriptProperties().getProperty('FIREBASE_WEB_API_KEY');
  if (!apiKey) return { ok: false, err: 'Falta FIREBASE_WEB_API_KEY en Propiedades del Script' };

  var url = "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + apiKey;
  try {
    var res = UrlFetchApp.fetch(url, {
      method: 'post', contentType: 'application/json',
      payload: JSON.stringify({ idToken: idToken }), muteHttpExceptions: true
    });
    
    if (res.getResponseCode() !== 200) {
      return { ok: false, err: 'HTTP ' + res.getResponseCode() };
    }

    var data = JSON.parse(res.getContentText());
    if (!data.users || !data.users[0]) {
      return { ok: false, err: 'Token no corresponde a un usuario' };
    }

    var result = { ok: true, uid: data.users[0].localId, email: data.users[0].email };
    cache.put(key, JSON.stringify(result), 300); // Guarda en caché por 5 minutos para no saturar
    return result;
  } catch (e) {
    return { ok: false, err: e.toString() };
  }
}
function asignarAdminClaim() {
  var uid = "Ez2A45g0cVSiPIqf8yhVlvHu4dB2"; // ⚠️ REEMPLAZAR CON TU UID
  var projectId = "gi-mo-sicesa";
  
  var props = PropertiesService.getScriptProperties();
  var clientEmail = props.getProperty('FIREBASE_CLIENT_EMAIL');
  var privateKey = props.getProperty('FIREBASE_PRIVATE_KEY').replace(/\\n/g, '\n');

  // 1. Generar token de acceso usando la Service Account
  var header = { alg: "RS256", typ: "JWT" };
  var now = Math.floor(Date.now() / 1000);
  var claimSet = {
    iss: clientEmail,
    scope: "https://www.googleapis.com/auth/identitytoolkit",
    aud: "https://oauth2.googleapis.com/token",
    exp: now + 3600,
    iat: now
  };
  var encodedHeader = Utilities.base64EncodeWebSafe(JSON.stringify(header));
  var encodedClaimSet = Utilities.base64EncodeWebSafe(JSON.stringify(claimSet));
  var signatureInput = encodedHeader + "." + encodedClaimSet;
  var signature = Utilities.computeRsaSha256Signature(signatureInput, privateKey);
  var jwt = signatureInput + "." + Utilities.base64EncodeWebSafe(signature);

  var tokenResponse = UrlFetchApp.fetch("https://oauth2.googleapis.com/token", {
    method: "post",
    payload: { grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt },
    muteHttpExceptions: true
  });
  var accessToken = JSON.parse(tokenResponse.getContentText()).access_token;

  // 2. Asignar el Custom Claim
  var url = "https://identitytoolkit.googleapis.com/v1/projects/" + projectId + "/accounts:update";
  var payload = {
    localId: uid,
    customAttributes: JSON.stringify({ admin: true })
  };

  var res = UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + accessToken },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  Logger.log("Resultado: " + res.getContentText());
}
function enviarRetencionesAlContador(payload) {
  try {
    var resendApiKey = PropertiesService.getScriptProperties().getProperty('RESEND_API_KEY');
    if (!resendApiKey) return responderJSON({ success: false, error: "Falta RESEND_API_KEY" });

    var emailDestino = payload.email;
    if (!emailDestino || emailDestino.indexOf('@') === -1) {
      return responderJSON({ success: false, error: "Email de destino inválido." });
    }

    var retenciones = payload.retenciones || [];
    if (retenciones.length === 0) {
      return responderJSON({ success: false, error: "No hay retenciones en el período seleccionado." });
    }

    // 1. Crear un Google Sheet temporal
    var ss = SpreadsheetApp.create("Resumen_Retenciones_" + new Date().getTime());
    var sheet = ss.getActiveSheet();
    sheet.setName("Resumen Retenciones");

    // 2. Armar encabezados y filas
    var headers = ["Fecha", "Tipo", "Cliente / Proveedor", "Comprobante Asociado", "Obra", "Presupuesto", "Monto", "Certificado"];
    sheet.appendRow(headers);

    var attachments = [];
    var htmlRows = "";
    var certificadosAdjuntos = 0;

    for (var i = 0; i < retenciones.length; i++) {
      var r = retenciones[i];
      var monto = Number(r.monto) || 0;
      var fechaMostrar = r.fecha ? String(r.fecha).split('-').reverse().join('/') : '---';
      var tieneCert = r.certificado_url && r.certificado_url.indexOf('drive.google.com') !== -1;

      sheet.appendRow([
        fechaMostrar,
        r.tipo || '',
        r.tercero_nombre || '---',
        r.comprobante_asociado || '---',
        r.obra_nombre || '---',
        r.presupuesto_nombre || '---',
        monto,
        tieneCert ? 'SI' : 'NO'
      ]);

      htmlRows += '<tr>' +
        '<td style="border: 1px solid #cbd5e1; padding: 8px;">' + fechaMostrar + '</td>' +
        '<td style="border: 1px solid #cbd5e1; padding: 8px;">' + (r.tipo || '') + '</td>' +
        '<td style="border: 1px solid #cbd5e1; padding: 8px;">' + (r.tercero_nombre || '') + '</td>' +
        '<td style="border: 1px solid #cbd5e1; padding: 8px;">' + (r.comprobante_asociado || '') + '</td>' +
        '<td style="border: 1px solid #cbd5e1; padding: 8px; text-align: right;">$ ' + monto.toLocaleString('es-AR') + '</td>' +
      '</tr>';

      // Adjuntar el certificado si existe
      if (tieneCert) {
        try {
          var match = r.certificado_url.match(/\/d\/([a-zA-Z0-9-_]+)/);
          if (match && match[1]) {
            var file = DriveApp.getFileById(match[1]);
            var blob = file.getBlob();
            var nombreCert = r.certificado_nombre || ('CERT_' + (r.tipo || '').replace(/\s/g,'') + '_' + (r.comprobante_asociado || '').replace(/[^a-zA-Z0-9-_]/g,'') + '.pdf');
            attachments.push({
              filename: nombreCert,
              content: Utilities.base64Encode(blob.getBytes())
            });
            certificadosAdjuntos++;
          }
        } catch (driveErr) {
          Logger.log("No se pudo descargar certificado de retención: " + driveErr.toString());
        }
      }
    }

    // 3. Formato visual al Excel
    var rangoHeaders = sheet.getRange(1, 1, 1, headers.length);
    rangoHeaders.setBackground("#7c2d12").setFontColor("#ffffff").setFontWeight("bold").setHorizontalAlignment("center");
    
    var lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      var rangoDatos = sheet.getRange(2, 1, lastRow - 1, headers.length);
      rangoDatos.setBorder(true, true, true, true, true, true, "#cbd5e1", SpreadsheetApp.BorderStyle.SOLID);
      var rangoMoneda = sheet.getRange(2, 7, lastRow - 1, 1);
      rangoMoneda.setNumberFormat("$ #,##0.00");
    }
    
    sheet.autoResizeColumns(1, headers.length);
    SpreadsheetApp.flush();

    // 4. Exportar a XLSX y borrar el temporal
    var fileTemporal = DriveApp.getFileById(ss.getId());
    var urlExport = "https://docs.google.com/spreadsheets/d/" + ss.getId() + "/export?format=xlsx";
    var xlsxBlob = UrlFetchApp.fetch(urlExport, {
      headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
      muteHttpExceptions: true
    }).getBlob();
    
    attachments.push({
      filename: 'Resumen_Retenciones_' + (payload.fechaDesde || 'Inicio') + '.xlsx',
      content: Utilities.base64Encode(xlsxBlob.getBytes())
    });

    fileTemporal.setTrashed(true);

    // 5. Armar el HTML del correo
    var htmlBody = '<div style="font-family: Arial, sans-serif; color: #0f172a; max-width: 800px; margin: 0 auto;">' +
      '<h2 style="color: #7c2d12; border-bottom: 2px solid #e2e8f0; padding-bottom: 10px;">Envío de Retenciones para Contabilidad</h2>' +
      '<p>Hola,</p>' +
      '<p>Adjunto encontrarás el listado en Excel con el resumen de retenciones del período, junto con los certificados disponibles.</p>' +
      '<ul style="background: #fef3c7; padding: 15px 30px; border-radius: 8px; border: 1px solid #fcd34d;">' +
        '<li><b>Período:</b> ' + (payload.fechaDesde || 'Inicio') + ' al ' + (payload.fechaHasta || 'Fin') + '</li>' +
        '<li><b>Cantidad de retenciones:</b> ' + retenciones.length + '</li>' +
        '<li><b>Certificados adjuntos:</b> ' + certificadosAdjuntos + '</li>' +
      '</ul>' +
      '<h3 style="margin-top: 30px; color: #334155;">Vista previa del listado:</h3>' +
      '<table style="width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 20px;">' +
        '<thead><tr style="background-color: #7c2d12; color: white;">' +
          '<th style="border: 1px solid #cbd5e1; padding: 8px; text-align: left;">Fecha</th>' +
          '<th style="border: 1px solid #cbd5e1; padding: 8px; text-align: left;">Tipo</th>' +
          '<th style="border: 1px solid #cbd5e1; padding: 8px; text-align: left;">Tercero</th>' +
          '<th style="border: 1px solid #cbd5e1; padding: 8px; text-align: left;">Comprobante</th>' +
          '<th style="border: 1px solid #cbd5e1; padding: 8px; text-align: right;">Monto</th>' +
        '</tr></thead>' +
        '<tbody>' + htmlRows + '</tbody>' +
      '</table>' +
      '<p>Saludos,<br><b>SICE S.A.</b></p>' +
    '</div>';

    // 6. Enviar por Resend
    var payloadResend = {
      from: "SICE S.A. <no-reply@gi-mo-sicesa.com.ar>",
      to: [emailDestino],
      subject: "Retenciones para Contabilidad - Período " + (payload.fechaDesde || '') + " al " + (payload.fechaHasta || ''),
      html: htmlBody,
      attachments: attachments
    };

    var res = UrlFetchApp.fetch("https://api.resend.com/emails", {
      method: 'post',
      contentType: 'application/json',
      headers: { 'Authorization': 'Bearer ' + resendApiKey },
      payload: JSON.stringify(payloadResend),
      muteHttpExceptions: true
    });
    var codigo = res.getResponseCode();
    
    if (codigo === 200 || codigo === 201) {
      return responderJSON({ success: true, certificadosAdjuntos: certificadosAdjuntos });
    } else {
      return responderJSON({ success: false, error: "Error de Resend (" + codigo + "): " + res.getContentText() });
    }

  } catch (e) {
    return responderJSON({ success: false, error: e.toString() });
  }
}
function testFirestore() {
  var resultado = guardarEnFirestore("facturas_compras", {
    proveedor: "PRUEBA_CONEXION_FIRESTORE",
    n_factura: "TEST-0001-00000001",
    total: 100,
    estado_pago: "a asignar",
    _creadoEn: new Date().toISOString()
  });
  Logger.log("Resultado final: " + resultado);
}
