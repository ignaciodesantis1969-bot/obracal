// src/components/reportes/ListadoInsumosTab.jsx
import React, { useState, useMemo } from 'react';
import toast from 'react-hot-toast';
import { GOOGLE_SCRIPT_URL } from '@/api';
import { Package, FileText, Filter, ArrowUpDown, FileSpreadsheet } from 'lucide-react';
import { useObraData } from '../../hooks/useObraData';
import { auth } from '@/firebase';

const ESTADOS_PRESUPUESTO_HABILITADOS = new Set([
  'borrador',
  'entregado',
  'aprobado',
  'aprobada'
]);

const formatearEtiquetaEstado = (estadoRaw) => {
  const est = String(estadoRaw || '').toLowerCase().trim();
  if (est === 'aprobado' || est === 'aprobada') return 'Aprobado';
  if (est === 'entregado') return 'Entregado';
  if (est === 'borrador') return 'Borrador';
  return est || 'Sin estado';
};

export default function ListadoInsumosTab({
  presupuestos = [],
  insumos: propInsumos = [],
  proveedores: propProveedores = []
}) {
  const [insumoPresupuestoId, setInsumoPresupuestoId] = useState('');
  const [vistaGeneralInsumos, setVistaGeneralInsumos] = useState(true);
  const [isSavingInsumosPdf, setIsSavingInsumosPdf] = useState(false);
  const [proveedorFiltro, setProveedorFiltro] = useState('');
  const [ordenPrecio, setOrdenPrecio] = useState('nombre');

  const { data: insumosSheet } = useObraData('Insumos');
  const { data: proveedoresSheet } = useObraData('Proveedores');

  const extraerArrayDatos = (fuente) => {
    if (Array.isArray(fuente)) return fuente;
    if (fuente && typeof fuente === 'object') {
      if (Array.isArray(fuente.data)) return fuente.data;
      if (Array.isArray(fuente.items)) return fuente.items;
      if (Array.isArray(fuente.result)) return fuente.result;
      if (Array.isArray(fuente.insumos)) return fuente.insumos;
      if (Array.isArray(fuente.proveedores)) return fuente.proveedores;
      const posibleArray = Object.values(fuente).find(val => Array.isArray(val));
      if (posibleArray) return posibleArray;
    }
    return [];
  };

  const limpiarTexto = (str) => {
    if (!str) return '';
    return String(str).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  };

  const resolverTipoInsumoOficial = (textoCompleto, tipoExplicito = '') => {
    const tipoExp = limpiarTexto(tipoExplicito);
    if (tipoExp.includes('mano de obra') || tipoExp.includes('rrhh') || tipoExp.includes('personal')) return 'Mano de Obra';
    if (tipoExp.includes('subcontrato') || tipoExp.includes('servicio') || tipoExp.includes('contratista')) return 'Subcontratos';
    if (tipoExp.includes('equipo') || tipoExp.includes('maquinaria') || tipoExp.includes('herramienta') || tipoExp.includes('alquiler')) return 'Equipos';
    if (tipoExp.includes('gasto') || tipoExp.includes('general') || tipoExp.includes('imprevisto') || tipoExp.includes('seguridad')) return 'Gastos Generales';
    if (tipoExp.includes('material') || tipoExp.includes('insumo')) return 'Materiales';

    const tc = limpiarTexto(textoCompleto);

    if (tc.includes('mano de obra') || tc.includes('sueldo') || tc.includes('viatico') || tc.includes('cargas sociales') || tc.includes('jornal') || tc.includes('oficial') || tc.includes('ayudante')) {
      return 'Mano de Obra';
    }

    if (tc.includes('subcontrato') || tc.includes('contratista') || tc.includes('servicio de terceros') || tc.includes('sub-contrato') || tc.includes('mano de obra subcontratada')) {
      return 'Subcontratos';
    }

    if (tc.includes('alquiler de equipo') || tc.includes('maquinaria pesada') || tc.includes('retroexcavadora') || tc.includes('hormigonera') || tc.includes('andamio') || tc.includes('guinche') || tc.includes('compactadora')) {
      return 'Equipos';
    }

    if (tc.includes('gasto general') || tc.includes('imprevisto') || tc.includes('seguridad e higiene') || tc.includes('epp')) return 'Gastos Generales';

    return 'Materiales';
  };

  const proveedoresList = useMemo(() => {
    const p1 = extraerArrayDatos(propProveedores);
    const p2 = extraerArrayDatos(proveedoresSheet);

    let extraGlobales = [];
    if (typeof window !== 'undefined' && window.globalData) {
      extraGlobales = extraerArrayDatos(window.globalData.proveedores);
    }

    const combinados = [...p1, ...p2, ...extraGlobales];
    const map = {};
    combinados.forEach(p => {
      if (!p) return;
      const pId = String(p.id || p.ID || p.codigo || '').trim();
      const pNombre = p.razon_social || p.nombre || p.nombre_proveedor || '';
      if (pId && pNombre) {
        map[pId] = pNombre;
        map[pId.toLowerCase()] = pNombre;
      }
    });
    return map;
  }, [propProveedores, proveedoresSheet]);

  const maestroInsumosMap = useMemo(() => {
    const i1 = extraerArrayDatos(propInsumos);
    const i2 = extraerArrayDatos(insumosSheet);

    let extraGlobales = [];
    if (typeof window !== 'undefined' && window.globalData) {
      extraGlobales = extraerArrayDatos(window.globalData.insumos);
    }

    const combinados = [...i1, ...i2, ...extraGlobales];
    const map = {};
    combinados.forEach(ins => {
      if (!ins) return;
      const codigo = String(ins.codigo || ins.Codigo || ins.id || '').trim().toLowerCase();
      const nombre = String(ins.nombre || ins.Nombre || '').trim().toLowerCase();

      const tipoOficial = resolverTipoInsumoOficial(ins.nombre || '', ins.tipo || ins.Tipo || ins.categoria || ins.rubro || '');

      const provId = String(ins.proveedor_id || ins.proveedorId || ins.proveedor || '').trim();
      const proveedorNombre = proveedoresList[provId] || proveedoresList[provId.toLowerCase()] || (isNaN(provId) && provId ? provId : 'Sin Proveedor');

      const costoUnitarioMaestro = Number(
        ins.costo_unitario || ins.costoUnitario || ins.precio_unitario || ins.precioUnitario || ins.precio || ins.costo || 0
      );

      const infoInsumo = {
        tipo: tipoOficial,
        proveedor: proveedorNombre,
        unidad: ins.unidad || ins.unid || 'un',
        costo_unitario: costoUnitarioMaestro
      };

      if (codigo) map[codigo] = infoInsumo;
      if (nombre) map[nombre] = infoInsumo;
    });
    return map;
  }, [propInsumos, insumosSheet, proveedoresList]);

  const ordenCategorias = useMemo(() => ['Materiales', 'Mano de Obra', 'Equipos', 'Subcontratos', 'Gastos Generales'], []);

  const presupuestosDisponibles = useMemo(() => {
    const list = Array.isArray(presupuestos) ? presupuestos : [];
    return list.filter(p => {
      const est = String(p?.estado_presupuesto || p?.estado || p?.Estado_presupuesto || '').toLowerCase().trim();
      return ESTADOS_PRESUPUESTO_HABILITADOS.has(est);
    });
  }, [presupuestos]);

  const presupuestoInsumosSeleccionado = useMemo(() => {
    if (!insumoPresupuestoId) return null;
    return presupuestosDisponibles.find(
      p => String(p?.id || p?.ID || p?.codigo || p?.Codigo) === String(insumoPresupuestoId)
    );
  }, [insumoPresupuestoId, presupuestosDisponibles]);

  const insumosPorRubro = useMemo(() => {
    if (!presupuestoInsumosSeleccionado) return {};

    let rawDetalle = presupuestoInsumosSeleccionado?.items_detalle ||
                     presupuestoInsumosSeleccionado?.itemsDetalle ||
                     presupuestoInsumosSeleccionado?.rubros ||
                     presupuestoInsumosSeleccionado?.detalles || {};

    if (typeof rawDetalle === 'string') {
      try { rawDetalle = JSON.parse(rawDetalle); } catch { rawDetalle = {}; }
    }

    const mapRubros = {};

    let rubrosList = rawDetalle?.rubros || (Array.isArray(rawDetalle) ? rawDetalle : []);
    if (typeof rubrosList === 'string') {
      try { rubrosList = JSON.parse(rubrosList); } catch { rubrosList = []; }
    }

    if (Array.isArray(rubrosList)) {
      rubrosList.forEach((r, rIdx) => {
        const nombreRubro = r?.rubro || r?.nombre || `Rubro ${rIdx + 1}`;

        let tareasList = r?.tareas || r?.items || r?.subitems || [];
        if (typeof tareasList === 'string') {
          try { tareasList = JSON.parse(tareasList); } catch { tareasList = []; }
        }

        const catsMap = {};
        ordenCategorias.forEach(c => catsMap[c] = []);

        if (Array.isArray(tareasList)) {
          tareasList.forEach(t => {
            let insumosList = t?.insumos || t?.materiales || t?.detalle_insumos || [];
            if (typeof insumosList === 'string') {
              try { insumosList = JSON.parse(insumosList); } catch { insumosList = []; }
            }

            const cantidadTarea = Number(t?.cantidad || t?.cant || t?.cantidad_total || 1);

            const costoUnitarioTarea = Number(
              t?.costo_unitario || t?.costoUnitario || t?.precio_unitario || t?.precioUnitario || t?.precio || t?.unitario || t?.costo || 0
            );

            const totalTareaDirecto = Number(t?.total || t?.subtotal || t?.monto || (cantidadTarea * costoUnitarioTarea) || 0);

            if (!Array.isArray(insumosList) || insumosList.length === 0) {
              const codigoT = String(t?.codigo || t?.Cod || '').trim().toLowerCase();
              const nombreT = String(t?.descripcion || t?.tarea || '').trim();
              const maestroInfo = maestroInsumosMap[codigoT.toLowerCase()] || maestroInsumosMap[nombreT.toLowerCase()] || {};

              const tipoExplicitT = t?.tipo || t?.categoria || t?.rubro || '';
              const catDestino = maestroInfo.tipo || resolverTipoInsumoOficial(nombreT, tipoExplicitT);
              const catFinal = ordenCategorias.includes(catDestino) ? catDestino : 'Materiales';

              const provItemRaw = String(t?.proveedor_id || t?.proveedor || '').trim();
              const provFinal = proveedoresList[provItemRaw] || proveedoresList[provItemRaw.toLowerCase()] || maestroInfo.proveedor || 'Sin Proveedor';

              const finalCostoU = costoUnitarioTarea || maestroInfo.costo_unitario || (cantidadTarea > 0 ? totalTareaDirecto / cantidadTarea : 0);
              const finalTotal = totalTareaDirecto > 0 ? totalTareaDirecto : (cantidadTarea * finalCostoU);

              catsMap[catFinal].push({
                tarea: t?.descripcion || t?.tarea || 'Labor general',
                nombre: nombreT || 'Ítem general',
                proveedor: provFinal,
                unidad: maestroInfo.unidad || t?.unidad || 'un',
                cantidad: cantidadTarea,
                costo_unitario: finalCostoU,
                total: finalTotal
              });
            } else {
              let sumaTotalInsumosTarea = 0;
              const insumosProcesadosTemp = insumosList.map(ins => {
                const codigoIns = String(ins?.codigo || ins?.Cod || '').trim().toLowerCase();
                const nombreIns = String(ins?.nombre || ins?.descripcion || '').trim();
                const maestroInfo = maestroInsumosMap[codigoIns.toLowerCase()] || maestroInsumosMap[nombreIns.toLowerCase()] || {};

                const tipoExplicitIns = ins?.tipo || ins?.categoria || ins?.rubro || t?.tipo || '';
                const catDestino = maestroInfo.tipo || resolverTipoInsumoOficial(nombreIns, tipoExplicitIns);
                const catFinal = ordenCategorias.includes(catDestino) ? catDestino : 'Materiales';

                const provInsRaw = String(ins?.proveedor_id || ins?.proveedor || '').trim();
                const provFinal = proveedoresList[provInsRaw] || proveedoresList[provInsRaw.toLowerCase()] || maestroInfo.proveedor || 'Sin Proveedor';

                const cantIns = Number(ins?.cantidad || ins?.cant || 1);
                const costoUIns = Number(
                  ins?.costo_unitario || ins?.costoUnitario || ins?.precio_unitario || ins?.precioUnitario || ins?.precio || ins?.unitario || ins?.costo || maestroInfo.costo_unitario || 0
                );
                const totalInsDirecto = Number(ins?.total || ins?.subtotal || ins?.monto || (cantIns * costoUIns) || 0);

                sumaTotalInsumosTarea += totalInsDirecto;

                return {
                  catFinal,
                  item: {
                    tarea: t?.descripcion || t?.tarea || 'Labor',
                    nombre: nombreIns || 'Insumo',
                    proveedor: provFinal,
                    unidad: maestroInfo.unidad || ins?.unidad || 'un',
                    cantidad: cantIns,
                    costo_unitario: costoUIns,
                    total: totalInsDirecto
                  }
                };
              });

              const factorAjuste = (totalTareaDirecto > 0 && sumaTotalInsumosTarea > 0 && totalTareaDirecto > sumaTotalInsumosTarea)
                ? totalTareaDirecto / sumaTotalInsumosTarea
                : 1;

              insumosProcesadosTemp.forEach(({ catFinal, item }) => {
                const itemAjustado = {
                  ...item,
                  costo_unitario: item.costo_unitario * factorAjuste,
                  total: item.total * factorAjuste
                };
                catsMap[catFinal].push(itemAjustado);
              });
            }
          });
        }
        mapRubros[nombreRubro] = catsMap;
      });
    }

    let comercialObj = rawDetalle?.comercial || presupuestoInsumosSeleccionado?.comercial || {};
    if (typeof comercialObj === 'string') {
      try { comercialObj = JSON.parse(comercialObj); } catch { comercialObj = {}; }
    }

    let gastosGeneralesArray = comercialObj?.gastos_generales_insumos ||
                               rawDetalle?.gastos_generales_insumos ||
                               rawDetalle?.gastos_generales || [];

    if (typeof gastosGeneralesArray === 'string') {
      try { gastosGeneralesArray = JSON.parse(gastosGeneralesArray); } catch { gastosGeneralesArray = []; }
    }

    const porcentajeImprevistos = Number(comercialObj?.porcentaje_imprevistos || rawDetalle?.porcentaje_imprevistos || 0);

    if ((Array.isArray(gastosGeneralesArray) && gastosGeneralesArray.length > 0) || porcentajeImprevistos > 0) {
      const nombreRubroGG = "Gastos Generales de Obra";
      if (!mapRubros[nombreRubroGG]) {
        const catsMapGG = {};
        ordenCategorias.forEach(c => catsMapGG[c] = []);
        mapRubros[nombreRubroGG] = catsMapGG;
      }

      if (Array.isArray(gastosGeneralesArray)) {
        gastosGeneralesArray.forEach(gg => {
          const concepto = String(gg?.concepto || gg?.nombre || gg?.descripcion || 'Gasto General').trim();
          const cantidad = Number(gg?.cantidad || gg?.cant || 1);
          const unitario = Number(gg?.unitario || gg?.costo_unitario || gg?.costoUnitario || gg?.precio || 0);
          const totalGG = Number(gg?.total || gg?.subtotal || (cantidad * unitario));

          const maestroGG = maestroInsumosMap[concepto.toLowerCase()] || {};

          mapRubros[nombreRubroGG]['Gastos Generales'].push({
            tarea: 'Gastos Generales',
            nombre: concepto,
            proveedor: maestroGG.proveedor || 'Sin Proveedor',
            unidad: maestroGG.unidad || 'gl',
            cantidad: cantidad,
            costo_unitario: unitario || maestroGG.costo_unitario || 0,
            total: totalGG || (cantidad * (unitario || maestroGG.costo_unitario || 0))
          });
        });
      }

      if (porcentajeImprevistos > 0) {
        let subtotalAcumulado = 0;
        Object.entries(mapRubros).forEach(([rName, cats]) => {
          if (rName === nombreRubroGG) return;
          Object.values(cats).forEach(lista => {
            lista.forEach(it => { subtotalAcumulado += Number(it?.total || 0); });
          });
        });

        const totalImprevistos = subtotalAcumulado > 0 ? (subtotalAcumulado * porcentajeImprevistos) / 100 : 0;

        mapRubros[nombreRubroGG]['Gastos Generales'].push({
          tarea: 'Imprevistos',
          nombre: `Fondo de Imprevistos (${porcentajeImprevistos}%)`,
          proveedor: 'Sin Proveedor',
          unidad: '%',
          cantidad: porcentajeImprevistos,
          costo_unitario: totalImprevistos,
          total: totalImprevistos
        });
      }
    }

    const presupuestoTotalGlobal = Number(
      presupuestoInsumosSeleccionado?.total_general ||
      presupuestoInsumosSeleccionado?.totalGeneral ||
      presupuestoInsumosSeleccionado?.monto_total ||
      presupuestoInsumosSeleccionado?.total || 0
    );

    let sumaActualCalculada = 0;
    Object.values(mapRubros).forEach(cats => {
      Object.values(cats).forEach(lista => {
        lista.forEach(it => { sumaActualCalculada += Number(it?.total || 0); });
      });
    });

    if (presupuestoTotalGlobal > 0 && sumaActualCalculada > 0 && presupuestoTotalGlobal > sumaActualCalculada) {
      const proporcionGlobal = presupuestoTotalGlobal / sumaActualCalculada;
      Object.values(mapRubros).forEach(cats => {
        Object.values(cats).forEach(lista => {
          lista.forEach(it => {
            it.costo_unitario *= proporcionGlobal;
            it.total *= proporcionGlobal;
          });
        });
      });
    }

    return mapRubros;
  }, [presupuestoInsumosSeleccionado, ordenCategorias, maestroInsumosMap, proveedoresList]);

  const insumosGenerales = useMemo(() => {
    const catsMap = {};
    ordenCategorias.forEach(c => catsMap[c] = []);
    Object.values(insumosPorRubro).forEach(rubroCats => {
      Object.entries(rubroCats).forEach(([cat, lista]) => {
        if (catsMap[cat]) {
          catsMap[cat].push(...lista);
        }
      });
    });
    return catsMap;
  }, [insumosPorRubro, ordenCategorias]);

  const listaProveedoresUnicos = useMemo(() => {
    const provSet = new Set();
    Object.values(insumosGenerales).forEach(lista => {
      lista.forEach(it => {
        const p = String(it?.proveedor || '').trim();
        if (p && p !== '' && p.toLowerCase() !== 'sin proveedor') {
          provSet.add(p);
        }
      });
    });
    return Array.from(provSet).sort((a, b) => a.localeCompare(b));
  }, [insumosGenerales]);

  const exportarInsumosPDF = async () => {
    if (!presupuestoInsumosSeleccionado) {
      toast.error('Seleccione un presupuesto para exportar insumos.');
      return;
    }
    setIsSavingInsumosPdf(true);
    const toastId = toast.loading('Generando PDF de Insumos en Drive...');
    try {
      let idToken = '';
      if (auth.currentUser) {
        idToken = await auth.currentUser.getIdToken();
      }

      const payload = {
        action: 'guardarYGenerarPDF',
        tipoReporte: 'insumos',
        tabla: 'InsumosPresupuesto',
        presupuesto_id: String(insumoPresupuestoId),
        obra: presupuestoInsumosSeleccionado?.nombre || presupuestoInsumosSeleccionado?.nombre_obra || 'Insumos Obra',
        insumos: insumosGenerales,
        idToken: idToken
      };

      const res = await fetch(GOOGLE_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload)
      });
      const resultado = await res.json();
      if (resultado?.success === false) {
        toast.error('Error al generar PDF: ' + (resultado?.error || ''), { id: toastId });
      } else {
        toast.success('¡PDF guardado en la carpeta Listados de insumos!', { id: toastId });
        const pdfUrlFinal = resultado?.pdfUrl || resultado?.pdf_url || resultado?.url || '';
        if (pdfUrlFinal) {
          window.open(pdfUrlFinal, '_blank');
        }
      }
    } catch (err) {
      toast.error('Error de conexión al exportar insumos.', { id: toastId });
    } finally {
      setIsSavingInsumosPdf(false);
    }
  };

  const exportarInsumosExcel = async () => {
    if (!presupuestoInsumosSeleccionado) {
      toast.error('Seleccione un presupuesto para exportar insumos.');
      return;
    }

    try {
      const toastId = toast.loading('Generando Excel...');
      // 🔑 Carga diferida: xlsx (~600 kB) solo se descarga al exportar.
      const XLSX = await import('xlsx');

      const wscols = [
        { wch: 20 },
        { wch: 50 },
        { wch: 30 },
        { wch: 10 },
        { wch: 15 },
        { wch: 20 },
        { wch: 20 }
      ];

      const datosExcel = [];
      const estadoEtiqueta = formatearEtiquetaEstado(
        presupuestoInsumosSeleccionado?.estado_presupuesto || presupuestoInsumosSeleccionado?.estado
      );

      datosExcel.push(['LISTADO DE INSUMOS POR PRESUPUESTO']);
      datosExcel.push([`Obra: ${presupuestoInsumosSeleccionado?.nombre || presupuestoInsumosSeleccionado?.nombre_obra || 'Insumos Obra'}`]);
      datosExcel.push([`Código Presupuesto: ${presupuestoInsumosSeleccionado?.codigo || insumoPresupuestoId} (${estadoEtiqueta})`]);
      datosExcel.push([`Fecha de Emisión: ${new Date().toLocaleDateString('es-AR')}`]);
      datosExcel.push([]);

      datosExcel.push(['Categoría', 'Insumo / Artículo', 'Proveedor', 'Unidad', 'Cant.', 'Costo Unitario ($)', 'Total ($)']);

      ordenCategorias.forEach(cat => {
        const itemsCat = insumosGenerales[cat] || [];

        const itemsFiltrados = proveedorFiltro
          ? itemsCat.filter(it => String(it?.proveedor).toLowerCase() === proveedorFiltro.toLowerCase())
          : itemsCat;

        if (itemsFiltrados.length === 0) return;

        const agrupadosMap = {};
        itemsFiltrados.forEach(it => {
          const nombreNorm = String(it?.nombre || 'Sin nombre').trim();
          const provNorm = String(it?.proveedor || 'Sin Proveedor').trim();
          const uniqueKey = `${nombreNorm.toLowerCase()}_${provNorm.toLowerCase()}`;

          if (!agrupadosMap[uniqueKey]) {
            agrupadosMap[uniqueKey] = {
              nombre: nombreNorm,
              proveedor: provNorm,
              unidad: String(it?.unidad || 'un').toLowerCase(),
              cantidad: 0,
              total: 0
            };
          }
          agrupadosMap[uniqueKey].cantidad += Number(it?.cantidad) || 0;
          agrupadosMap[uniqueKey].total += Number(it?.total) || 0;
        });

        let itemsAgrupados = Object.values(agrupadosMap);

        itemsAgrupados.sort((a, b) => {
          if (ordenPrecio === 'mayorPrecioTotal') return Number(b.total) - Number(a.total);
          if (ordenPrecio === 'menorPrecioTotal') return Number(a.total) - Number(b.total);
          return a.nombre.localeCompare(b.nombre);
        });

        itemsAgrupados.forEach(item => {
          const costoUnit = item.cantidad > 0 ? item.total / item.cantidad : 0;

          datosExcel.push([
            cat,
            item.nombre,
            item.proveedor,
            item.unidad,
            item.cantidad,
            costoUnit,
            item.total
          ]);
        });
      });

      const ws = XLSX.utils.aoa_to_sheet(datosExcel);
      ws['!cols'] = wscols;

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Insumos");

      const nombreArchivo = `Insumos_${presupuestoInsumosSeleccionado?.codigo || 'Obra'}_${new Date().getTime()}.xlsx`;
      XLSX.writeFile(wb, nombreArchivo);

      toast.success('¡Excel descargado correctamente!', { id: toastId });
    } catch (error) {
      console.error("Error al generar Excel:", error);
      toast.error('Error al generar el Excel.');
    }
  };

  return (
    <div id="printable-insumos-container" className="bg-white rounded-2xl border border-slate-300 shadow-sm p-6 space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-slate-200 print:hidden">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900 uppercase flex items-center gap-2">
            <Package className="w-4 h-4 text-amber-500" /> Listado de Insumos por Presupuesto
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">Seleccione un presupuesto (borrador, entregado o aprobado) para desglosar sus insumos discriminando proveedores.</p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <select
            value={insumoPresupuestoId}
            onChange={(e) => setInsumoPresupuestoId(e.target.value)}
            className="bg-slate-50 border border-slate-300 rounded-xl px-4 py-2 text-xs font-bold text-slate-800 outline-none focus:border-amber-500 cursor-pointer min-w-[260px]"
          >
            <option value="">-- Seleccionar Presupuesto ({presupuestosDisponibles.length} disp.) --</option>
            {presupuestosDisponibles.map(p => {
              const pId = p?.id || p?.ID || p?.codigo;
              const pCod = p?.codigo || pId;
              const pNom = p?.nombre || p?.nombre_obra || 'Presupuesto';
              const estLabel = formatearEtiquetaEstado(p?.estado_presupuesto || p?.estado || p?.Estado_presupuesto);
              return (
                <option key={pId} value={pId}>
                  [{pCod}] {pNom} ({estLabel})
                </option>
              );
            })}
          </select>

          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded-xl px-3 py-1.5">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={proveedorFiltro}
              onChange={(e) => setProveedorFiltro(e.target.value)}
              className="bg-transparent text-xs font-bold text-slate-800 outline-none cursor-pointer max-w-[180px]"
            >
              <option value="">-- Todos los Proveedores --</option>
              {listaProveedoresUnicos.map(prov => (
                <option key={prov} value={prov}>{prov}</option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded-xl px-3 py-1.5">
            <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={ordenPrecio}
              onChange={(e) => setOrdenPrecio(e.target.value)}
              className="bg-transparent text-xs font-bold text-slate-800 outline-none cursor-pointer"
            >
              <option value="nombre">Ordenar por Nombre</option>
              <option value="mayorPrecioTotal">Mayor Precio Total ($)</option>
              <option value="menorPrecioTotal">Menor Precio Total ($)</option>
            </select>
          </div>

          <button
            onClick={() => setVistaGeneralInsumos(!vistaGeneralInsumos)}
            className="px-4 py-2 bg-slate-900 text-white font-bold rounded-xl text-xs hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {vistaGeneralInsumos ? 'Ver por Rubros' : 'Ver Vista General'}
          </button>

          <button
            onClick={exportarInsumosExcel}
            className="px-4 py-2 bg-emerald-600 text-white font-bold rounded-xl text-xs hover:bg-emerald-700 transition-colors cursor-pointer flex items-center gap-1.5 shadow-xs"
          >
            <FileSpreadsheet className="w-4 h-4" /> Exportar Excel
          </button>

          <button
            onClick={exportarInsumosPDF}
            disabled={isSavingInsumosPdf}
            className={`px-4 py-2 bg-amber-500 text-slate-950 font-bold rounded-xl text-xs hover:bg-amber-600 transition-colors cursor-pointer flex items-center gap-1.5 shadow-xs ${isSavingInsumosPdf ? 'opacity-70 cursor-not-allowed' : ''}`}
          >
            {isSavingInsumosPdf ? (
              <><div className="w-3.5 h-3.5 border-2 border-slate-950 border-t-transparent rounded-full animate-spin"></div> Generando PDF...</>
            ) : (
              <><FileText className="w-4 h-4" /> Exportar PDF (Drive)</>
            )}
          </button>
        </div>
      </div>

      {!presupuestoInsumosSeleccionado ? (
        <div className="p-12 text-center text-slate-400 text-xs border-2 border-dashed border-slate-200 rounded-2xl">
          Por favor, seleccione un presupuesto para visualizar sus insumos.
        </div>
      ) : vistaGeneralInsumos ? (
        <div className="space-y-8">
          <div className="border-b border-slate-300 pb-2 flex justify-between items-center">
            <h4 className="text-sm font-black text-slate-900 uppercase">Consolidado General de Insumos</h4>
            {proveedorFiltro && (
              <span className="text-xs bg-amber-100 text-amber-900 font-bold px-3 py-1 rounded-full">
                Filtrado por proveedor: {proveedorFiltro} (<button onClick={() => setProveedorFiltro('')} className="underline ml-1">Quitar</button>)
              </span>
            )}
          </div>

          {ordenCategorias.map(cat => {
            const itemsCat = insumosGenerales[cat] || [];

            const itemsFiltrados = proveedorFiltro
              ? itemsCat.filter(it => String(it?.proveedor).toLowerCase() === proveedorFiltro.toLowerCase())
              : itemsCat;

            if (itemsFiltrados.length === 0) return null;

            const agrupadosMap = {};
            itemsFiltrados.forEach(it => {
              const nombreNorm = String(it?.nombre || 'Sin nombre').trim();
              const provNorm = String(it?.proveedor || 'Sin Proveedor').trim();
              const uniqueKey = `${nombreNorm.toLowerCase()}_${provNorm.toLowerCase()}`;

              if (!agrupadosMap[uniqueKey]) {
                agrupadosMap[uniqueKey] = {
                  nombre: nombreNorm,
                  proveedor: provNorm,
                  unidad: String(it?.unidad || 'un').toLowerCase(),
                  cantidad: 0,
                  costo_unitario: Number(it?.costo_unitario) || 0,
                  total: 0
                };
              }
              agrupadosMap[uniqueKey].cantidad += Number(it?.cantidad) || 0;
              agrupadosMap[uniqueKey].total += Number(it?.total) || 0;
            });

            let itemsAgrupados = Object.values(agrupadosMap).map(item => ({
              ...item,
              costo_unitario: item.cantidad > 0 ? item.total / item.cantidad : item.costo_unitario
            }));

            itemsAgrupados.sort((a, b) => {
              if (ordenPrecio === 'mayorPrecioTotal') return Number(b.total) - Number(a.total);
              if (ordenPrecio === 'menorPrecioTotal') return Number(a.total) - Number(b.total);
              return a.nombre.localeCompare(b.nombre);
            });

            const totalCat = itemsAgrupados.reduce((acc, i) => acc + (Number(i?.total) || 0), 0);

            return (
              <div key={cat} className="border border-slate-300 rounded-xl overflow-hidden bg-white shadow-sm space-y-0">
                <div className="flex justify-between items-center bg-slate-900 px-4 py-3 border-b border-slate-800">
                  <span className="font-black text-xs text-white uppercase tracking-wide">{cat}</span>
                  <span className="font-black text-xs text-amber-400">$ {totalCat.toLocaleString('es-AR', { maximumFractionDigits: 0 })}</span>
                </div>
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="text-slate-500 font-bold uppercase text-[10px] bg-white border-b border-slate-200">
                      <th className="py-2.5 px-4 w-[35%]">Insumo / Articulo</th>
                      <th className="py-2.5 px-4 w-[25%]">Proveedor</th>
                      <th className="py-2.5 px-4 text-center">Unidad</th>
                      <th className="py-2.5 px-4 text-right">Cant.</th>
                      <th className="py-2.5 px-4 text-right">C. Unit.</th>
                      <th className="py-2.5 px-4 text-right">Total ($)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {itemsAgrupados.map((it) => (
                      <tr key={`${cat}-${it.nombre}-${it.proveedor}`} className="hover:bg-slate-50 transition-colors">
                        <td className="py-3 px-4 font-bold text-slate-800 leading-tight">{it?.nombre}</td>
                        <td className="py-3 px-4 text-slate-600 font-medium leading-tight">{it?.proveedor}</td>
                        <td className="py-3 px-4 text-center text-slate-500">{it?.unidad}</td>
                        <td className="py-3 px-4 text-right font-semibold text-slate-700">{Number(it?.cantidad || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}</td>
                        <td className="py-3 px-4 text-right text-slate-600">$ {Number(it?.costo_unitario).toLocaleString('es-AR', { maximumFractionDigits: 0 })}</td>
                        <td className="py-3 px-4 text-right font-black text-slate-900">$ {Number(it?.total).toLocaleString('es-AR', { maximumFractionDigits: 0 })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-8">
          {Object.keys(insumosPorRubro).length === 0 ? (
            <div className="p-8 text-center text-slate-400 text-xs border-2 border-dashed border-slate-200 rounded-2xl">
              No se encontraron rubros con insumos detallados en este presupuesto.
            </div>
          ) : (
            Object.entries(insumosPorRubro).map(([nombreRubro, cats]) => (
              <div key={nombreRubro} className="border border-slate-300 rounded-xl overflow-hidden bg-white shadow-sm space-y-0">
                <div className="bg-slate-900 px-4 py-3 border-b border-slate-800">
                  <h4 className="font-black text-xs text-white uppercase tracking-wide">{nombreRubro}</h4>
                </div>

                {ordenCategorias.map(cat => {
                  let itemsCat = cats[cat] || [];
                  if (proveedorFiltro) {
                    itemsCat = itemsCat.filter(it => String(it?.proveedor).toLowerCase() === proveedorFiltro.toLowerCase());
                  }
                  if (itemsCat.length === 0) return null;

                  itemsCat.sort((a, b) => {
                    if (ordenPrecio === 'mayorPrecioTotal') return Number(b.total) - Number(a.total);
                    if (ordenPrecio === 'menorPrecioTotal') return Number(a.total) - Number(b.total);
                    return a.nombre.localeCompare(b.nombre);
                  });

                  const subCatTotal = itemsCat.reduce((acc, i) => acc + (Number(i?.total) || 0), 0);

                  return (
                    <div key={cat} className="border-b border-slate-200 last:border-0">
                      <div className="flex justify-between items-center bg-slate-800 text-white px-4 py-2 border-b border-slate-700">
                        <span className="font-bold text-[11px] uppercase tracking-wide flex items-center gap-2">
                          <div className="w-1.5 h-1.5 rounded-full bg-amber-400"></div> {cat}
                        </span>
                        <span className="font-black text-[11px] text-amber-400">$ {subCatTotal.toLocaleString('es-AR', { maximumFractionDigits: 0 })}</span>
                      </div>
                      <table className="w-full text-left text-xs bg-white">
                        <thead>
                          <tr className="text-slate-400 font-bold uppercase text-[9px] border-b border-slate-100">
                            <th className="py-2 px-4 w-[35%]">Insumo / Articulo</th>
                            <th className="py-2 px-4 w-[25%]">Proveedor</th>
                            <th className="py-2 px-4 text-center">Unidad</th>
                            <th className="py-2 px-4 text-right">Cant.</th>
                            <th className="py-2 px-4 text-right">C. Unit.</th>
                            <th className="py-2 px-4 text-right">Total ($)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-50">
                          {itemsCat.map((it, iIdx) => {
                            const costoU = it.cantidad > 0 ? it.total / it.cantidad : it.costo_unitario;
                            return (
                              <tr key={`${nombreRubro}-${cat}-${iIdx}`} className="hover:bg-slate-50 transition-colors">
                                <td className="py-2 px-4 font-bold text-slate-800 leading-tight">{it?.nombre}</td>
                                <td className="py-2 px-4 text-slate-600 font-medium leading-tight">{it?.proveedor}</td>
                                <td className="py-2 px-4 text-center text-slate-500">{it?.unidad}</td>
                                <td className="py-2 px-4 text-right font-semibold text-slate-700">{Number(it?.cantidad || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}</td>
                                <td className="py-2 px-4 text-right text-slate-600">$ {Number(costoU).toLocaleString('es-AR', { maximumFractionDigits: 0 })}</td>
                                <td className="py-2 px-4 text-right font-black text-slate-900">$ {Number(it?.total).toLocaleString('es-AR', { maximumFractionDigits: 0 })}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}